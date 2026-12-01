"""Path configuration.

Resolution order (first hit wins):
  1. environment variables ALLGCL_DATASET_DIR / ALLGCL_CACHE_DIR
  2. `config.toml` in the repository root (see `config.example.toml`)
  3. defaults: <repo>/data/all-gcl and <repo>/cache

`dataset_dir` is the folder downloaded from huggingface.co/datasets/eulerlab/all-gcl; it must contain
`all_GCL_table.parquet` (and optionally the session folders with NWB files and `Stimuli/`).
The dataset is only ever read, never written.
"""
from __future__ import annotations

import os
import tomllib
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

REPO_DIR = Path(__file__).resolve().parents[2]


@dataclass(frozen=True)
class Settings:
    dataset_dir: Path
    cache_dir: Path
    table_name: str = "all_GCL_table.parquet"

    @property
    def table_path(self) -> Path:
        return self.dataset_dir / self.table_name

    @property
    def stimuli_dir(self) -> Path:
        return self.dataset_dir / "Stimuli" / "numpy"

    @property
    def frontend_dist(self) -> Path:
        return REPO_DIR / "frontend" / "dist"


def _resolve(p: str | os.PathLike, base: Path) -> Path:
    p = Path(os.path.expandvars(os.path.expanduser(str(p))))
    return p if p.is_absolute() else (base / p).resolve()


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    cfg: dict = {}
    cfg_file = Path(os.environ.get("ALLGCL_CONFIG", REPO_DIR / "config.toml"))
    if cfg_file.exists():
        with open(cfg_file, "rb") as f:
            cfg = tomllib.load(f)
    dataset_dir = os.environ.get("ALLGCL_DATASET_DIR") or cfg.get("dataset_dir") or "data/all-gcl"
    cache_dir = os.environ.get("ALLGCL_CACHE_DIR") or cfg.get("cache_dir") or "cache"
    return Settings(
        dataset_dir=_resolve(dataset_dir, REPO_DIR),
        cache_dir=_resolve(cache_dir, REPO_DIR),
        table_name=cfg.get("table_name", "all_GCL_table.parquet"),
    )
