"""Read-only access to the explorer cache (built by `allgcl.build_cache`)."""
from __future__ import annotations

import json
import threading
from collections import OrderedDict
from functools import cached_property
from pathlib import Path

import numpy as np
import pandas as pd
import pyarrow.parquet as pq

from .config import Settings, get_settings


class CacheMissing(RuntimeError):
    pass


class DataStore:
    def __init__(self, settings: Settings | None = None):
        self.settings = settings or get_settings()
        self.cache_dir = self.settings.cache_dir
        mf = self.cache_dir / "manifest.json"
        if not mf.exists():
            raise CacheMissing(
                f"No cache found in {self.cache_dir}. Run `uv run allgcl build-cache` first "
                f"(dataset: {self.settings.table_path}).")
        self.manifest = json.loads(mf.read_text())
        from .build_cache import CACHE_VERSION
        if self.manifest.get("cache_version") != CACHE_VERSION:
            raise CacheMissing(
                f"The cache in {self.cache_dir} was built by an older version of the explorer "
                f"(cache version {self.manifest.get('cache_version')}, expected {CACHE_VERSION}). "
                f"Rebuild it with `uv run allgcl build-cache --force`.")
        self.cells: pd.DataFrame = pd.read_parquet(self.cache_dir / "cells.parquet")
        self.n = len(self.cells)
        self.uid_to_id = pd.Series(self.cells["cell_id"].values, index=self.cells["uid"].values)
        self.arrays: dict[str, np.ndarray] = {}
        for k in self.manifest["arrays"]:
            p = self.cache_dir / "arrays" / f"{k}.npy"
            if p.exists():
                self.arrays[k] = np.load(p)  # small enough (~250 MB total) to hold in RAM
        self._pf_cache: OrderedDict[Path, pq.ParquetFile] = OrderedDict()
        self._lock = threading.Lock()

    # ------------------------------------------------------------------ provenance
    @cached_property
    def stale(self) -> bool:
        src = self.settings.table_path
        try:
            return src.stat().st_size != self.manifest.get("source_size")
        except OSError:
            return False

    # ------------------------------------------------------------------ lookups
    def cell_id(self, uid_or_id: str | int) -> int:
        if isinstance(uid_or_id, int) or (isinstance(uid_or_id, str) and uid_or_id.isdigit()):
            cid = int(uid_or_id)
            if 0 <= cid < self.n:
                return cid
            raise KeyError(uid_or_id)
        return int(self.uid_to_id[uid_or_id])

    def row(self, cid: int) -> pd.Series:
        return self.cells.iloc[cid]

    # ------------------------------------------------------------------ detail store
    def _parquet(self, path: Path) -> pq.ParquetFile:
        with self._lock:
            pf = self._pf_cache.get(path)
            if pf is None:
                pf = pq.ParquetFile(path)
                self._pf_cache[path] = pf
                if len(self._pf_cache) > 256:
                    self._pf_cache.popitem(last=False)
            else:
                self._pf_cache.move_to_end(path)
            return pf

    def detail(self, cid: int, family: str) -> dict[str, np.ndarray | None]:
        cols = self.manifest["detail_families"].get(family)
        if not cols:
            return {}
        shard_rows = self.manifest["shard_rows"]
        rg_rows = self.manifest["row_group"]
        shard, within = divmod(cid, shard_rows)
        rg, off = divmod(within, rg_rows)
        out = {}
        for c in cols:
            path = self.cache_dir / "detail" / c / f"part-{shard:03d}.parquet"
            if not path.exists():
                out[c] = None
                continue
            pf = self._parquet(path)
            with self._lock:
                tbl = pf.read_row_group(rg)
            v = tbl.column("v")[off]
            if not v.is_valid:
                out[c] = None
                continue
            arr = np.asarray(v.values.to_numpy(zero_copy_only=False), dtype=np.float32)
            shp = tbl.column("shape")[off].as_py()
            if shp and int(np.prod(shp)) == arr.size:
                arr = arr.reshape(shp)
            out[c] = arr
        return out


_store: DataStore | None = None
_store_lock = threading.Lock()


def get_store() -> DataStore:
    global _store
    with _store_lock:
        if _store is None:
            _store = DataStore()
        return _store


def reset_store(store: DataStore | None = None):
    global _store
    with _store_lock:
        _store = store
