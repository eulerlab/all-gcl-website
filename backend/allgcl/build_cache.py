"""Build the explorer cache from `all_GCL_table.parquet` (one-time, a few minutes).

    uv run allgcl build-cache              # uses config.toml / defaults
    uv run allgcl build-cache --force      # rebuild even if the cache looks current

Outputs (in `cache_dir`, never inside the dataset folder):
  cells.parquet          all scalar columns of the table (+ flattened srf params) and a few derived columns
  arrays/*.npy           dense float32 matrices (one row per cell) used for population summaries
  detail/<family>/*.parquet  per-cell arrays (snippets, triggers, RFs, ...) re-chunked into small row
                         groups so that a single cell can be read in milliseconds
  manifest.json          provenance (source file size / mtime, schema, counts, checks)

The source parquet is read column-group by column-group in record batches to keep memory bounded.
Values are copied unchanged except for the float64 -> float32 cast of array data. Derived quantities
are documented in `allgcl.science.DERIVED`.
"""
from __future__ import annotations

import argparse
import json
import shutil
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq

from . import science
from .config import get_settings

CACHE_VERSION = 5
BATCH = 2048
SHARD_ROWS = 16384
ROW_GROUP = 256

# Per-cell arrays stored in the detail store, by family. Columns missing from the source are skipped.
DETAIL_FAMILIES: dict[str, list[str]] = {
    # chirp_8Hz_average_norm is read in this pass but only stored in arrays/chirp8.npy (see _collect_population)
    "chirp": ["chirp_snippets", "chirp_snippets_t0", "chirp_triggertimes_snippets", "chirp_60Hz_average_norm",
              "chirp_8Hz_average_norm"],
    "bar": ["bar_snippets", "bar_snippets_t0", "bar_triggertimes_snippets"],
    "chirpInt": ["chirpInt_snippets", "chirpInt_snippets_t0", "chirpInt_triggertimes_snippets",
                 "chirpInt_60Hz_average_norm", "chirpInt_8Hz_average_norm"],
    "csl": ["csl_snippets", "csl_snippets_t0", "csl_triggertimes_snippets", "csl_60Hz_average_norm",
            "csl_8Hz_average_norm"],
    "spots": ["spots_snippets", "spots_snippets_t0", "spots_triggertimes_snippets", "spots_60Hz_average_norm",
              "spots_8Hz_average_norm"],
    "color": ["blue_rf", "blue_rf_time", "green_rf", "green_rf_time"],
    "noise": ["noise_srf", "noise_trf", "noise_rf_time", "noise_trf_peak_idxs", "shifty_noise_srf",
              "shifty_noise_trf", "shifty_noise_rf_time", "shifty_noise_trf_peak_idxs"],
    "probs": ["probs_per_cluster"],
    "mc": ["mc_trace", "mc_cascade_spike_prob", "mc_triggertimes"],
}

# Stimulus presence is derived from scalar columns: a stimulus counts as recorded for a cell if any of the
# listed columns is non-null (sampling interval of the trace, or the stimulus' quality / SNR value).
STIM_PRESENCE = {
    "chirp": ["chirp_trace_dt", "chirp_qidx"], "bar": ["bar_trace_dt", "bar_qidx"],
    "chirpInt": ["chirpInt_trace_dt", "chirpInt_qidx"], "csl": ["csl_trace_dt", "csl_qidx"],
    "spots": ["spots_trace_dt", "spots_qidx"], "blue": ["blue_trace_dt", "blue_snr"],
    "green": ["green_trace_dt", "green_snr"], "noise": ["noise_trace_dt", "noise_snr"],
    "shifty_noise": ["shifty_noise_trace_dt", "shifty_noise_snr"], "mc": ["mc_trace_dt"],
}


def log(msg: str):
    print(f"[{datetime.now():%H:%M:%S}] {msg}", flush=True)


# ----------------------------------------------------------------------------------------------
# Arrow helpers
# ----------------------------------------------------------------------------------------------
def _is_nested(t: pa.DataType) -> bool:
    return pa.types.is_list(t) or pa.types.is_large_list(t) or pa.types.is_fixed_size_list(t)


def flatten_rows_fast(col: pa.Array):
    """Like flatten_rows but computes shapes vectorised (rectangular rows assumed)."""
    if isinstance(col, pa.ChunkedArray):
        col = col.combine_chunks()
    n = len(col)
    valid = ~np.asarray(col.is_null().to_numpy(zero_copy_only=False), dtype=bool)
    level = col
    row_starts = np.arange(n + 1, dtype=np.int64)
    first_idx = np.arange(n, dtype=np.int64)  # index of each row's first element at the current level
    dims = []
    while _is_nested(level.type):
        lens = pc.list_value_length(level).fill_null(0).to_numpy(zero_copy_only=False).astype(np.int64)
        offs = np.concatenate([[0], np.cumsum(lens)])
        safe = np.clip(first_idx, 0, max(len(lens) - 1, 0))
        dims.append(np.where((first_idx < len(lens)) & (len(lens) > 0), lens[safe] if len(lens) else 0, 0))
        row_starts = offs[row_starts]
        first_idx = offs[np.clip(first_idx, 0, len(offs) - 1)]
        level = pc.list_flatten(level)
    values = level.cast(pa.float64()).fill_null(np.nan).to_numpy(zero_copy_only=False)
    dims = np.stack(dims, axis=1) if dims else np.zeros((n, 0), dtype=np.int64)
    return values, row_starts, valid, dims


def dense_matrix(col: pa.Array, width: int | None = None) -> tuple[np.ndarray, np.ndarray]:
    """Convert a list<double> column into a NaN-padded (n, width) float32 matrix and row lengths."""
    values, starts, valid, dims = flatten_rows_fast(col)
    lengths = np.diff(starts)
    lengths[~valid] = 0
    if width is None:
        width = int(lengths.max()) if len(lengths) else 0
    out = np.full((len(lengths), width), np.nan, dtype=np.float32)
    for i in np.nonzero(lengths)[0]:
        m = min(lengths[i], width)
        out[i, :m] = values[starts[i]:starts[i] + m]
    return out, lengths


# ----------------------------------------------------------------------------------------------
# Build steps
# ----------------------------------------------------------------------------------------------
def scalar_columns(schema: pa.Schema) -> tuple[list[str], list[str]]:
    scalars, structs = [], []
    for f in schema:
        if _is_nested(f.type):
            continue
        if pa.types.is_struct(f.type):
            structs.append(f.name)
        else:
            scalars.append(f.name)
    return scalars, structs


def build_cells_table(pf: pq.ParquetFile) -> pd.DataFrame:
    schema = pf.schema_arrow
    scalars, structs = scalar_columns(schema)
    log(f"reading {len(scalars)} scalar + {len(structs)} struct columns")
    tab = pf.read(columns=scalars + structs)
    df = tab.select(scalars).to_pandas()
    for s in structs:
        st = tab.column(s).combine_chunks()
        for i, sub in enumerate(st.type):
            df[f"{s.replace('_params', '')}_{sub.name}"] = st.field(i).to_numpy(zero_copy_only=False)

    n = len(df)
    df.insert(0, "cell_id", np.arange(n, dtype=np.int64))
    date_str = pd.to_datetime(df["date"]).dt.strftime("%Y-%m-%d")
    df["date"] = date_str
    df["field_key"] = (df["experimenter"].astype(str) + "_" + date_str + "_" + df["exp_num"].astype(str) + "_"
                       + df["region"].astype(str) + "_" + df["field"].astype(str))
    df["uid"] = df["field_key"] + "_" + df["roi_id"].astype(str)
    df["session"] = df["experimenter"].astype(str) + "_" + date_str
    df["eye_key"] = df["session"] + "_" + df["exp_num"].astype(str)  # one retina per experiment number
    df["nwb_relpath"] = ("session_" + df["session"] + "/experiment_" + df["exp_num"].astype(str) + "_"
                         + df["region"].astype(str) + "/field_" + df["field"].astype(str) + ".nwb")
    for stim, cols in STIM_PRESENCE.items():
        has = np.zeros(len(df), bool)
        for col in cols:
            if col in df:
                has |= df[col].notna().to_numpy()
        df[f"has_{stim}"] = has
    if "mc_n_presentations" in df:
        df["has_mc"] = df["mc_n_presentations"].fillna(0) > 0
    df["has_location"] = df["ventral_dorsal_pos_um"].notna() & df["temporal_nasal_pos_um"].notna()
    df["has_field_location"] = df["field_ventral_dorsal_pos_um"].notna() & df["field_temporal_nasal_pos_um"].notna()
    df["retina_x_um"] = -df["temporal_nasal_pos_um"]  # display convention of Fig. 4 (nasal left)
    df["retina_y_um"] = df["ventral_dorsal_pos_um"]
    df["ecc_um"] = np.sqrt(df["temporal_nasal_pos_um"] ** 2 + df["ventral_dorsal_pos_um"] ** 2)
    # age <= 0 days cannot be a recording age (animals were P27-P212); treated as "not recorded"
    df["age_valid"] = df["age"].where(df["age"] > 0).astype(float)
    df["age_weeks"] = df["age_valid"] / 7.0
    df["group_id_int"] = df["group_id"].fillna(-1).astype(int)
    df["cluster_id_int"] = df["cluster_id"].fillna(-1).astype(int)
    # Responsiveness exactly as all_gcl_manuscript.dataframe.filter_df(quality_filter=True)
    df["responsive"] = (((df["chirp_qidx"] > science.QI_CHIRP_THRESHOLD) | (df["bar_qidx"] > science.QI_BAR_THRESHOLD))
                        & (df["bar_pres_qidx"] > science.FIELD_BAR_FRACTION))
    rf1 = df.get("noise_rf_cdia_um").notna() & (df["noise_rf_cdia_um"] < science.RF_MAX_DIAMETER_UM) & (
        df["noise_rf_gauss_qidx"] > science.RF_MIN_GAUSS_QIDX)
    rf2 = df.get("shifty_noise_rf_cdia_um").notna() & (df["shifty_noise_rf_cdia_um"] < science.RF_MAX_DIAMETER_UM) & (
        df["shifty_noise_rf_gauss_qidx"] > science.RF_MIN_GAUSS_QIDX)
    df["rf_good"] = rf1 | rf2
    # per-field ROI counts (all ROIs in the table)
    df["field_n_rois"] = df.groupby("field_key")["cell_id"].transform("size")
    return df


ARRAY_ONLY = {"chirp_8Hz_average_norm"}


def write_detail_column(pf: pq.ParquetFile, col: str, out_dir: Path, n_rows: int, arrays: dict) -> bool:
    """Stream one nested column from the source and write it re-chunked to detail/<col>/part-XXX.parquet.

    Columns are processed one at a time so that peak memory stays bounded even if the source parquet
    has very large row groups (the published v2.0 table has 165 row groups of ~500 rows).
    """
    store = col not in ARRAY_ONLY
    schema = pa.schema([pa.field("v", pa.list_(pa.float32())), pa.field("shape", pa.list_(pa.int32()))])
    col_dir = out_dir / col
    writers: dict[int, pq.ParquetWriter] = {}
    row = 0
    t0 = time.time()
    for batch in pf.iter_batches(batch_size=BATCH, columns=[col]):
        n = batch.num_rows
        arr = batch.column(0)
        _collect_population(col, arr, row, n, arrays)
        if store:
            values, starts, valid, dims = flatten_rows_fast(arr)
            lst = pa.LargeListArray.from_arrays(pa.array(starts.astype(np.int64)), pa.array(values.astype(np.float32)),
                                                mask=pa.array(~valid)).cast(pa.list_(pa.float32()))
            depth = max(dims.shape[1], 1)
            dim_vals = dims.astype(np.int32).ravel() if dims.shape[1] else np.zeros(n, np.int32)
            shp = pa.ListArray.from_arrays(pa.array(np.arange(0, n * depth + 1, depth, dtype=np.int32)),
                                           pa.array(dim_vals, type=pa.int32()), mask=pa.array(~valid))
            tbl = pa.table({"v": lst, "shape": shp}, schema=schema)
            start = 0
            while start < n:
                gidx = row + start
                shard = gidx // SHARD_ROWS
                take = min(n - start, (shard + 1) * SHARD_ROWS - gidx)
                if shard not in writers:
                    col_dir.mkdir(parents=True, exist_ok=True)
                    writers[shard] = pq.ParquetWriter(col_dir / f"part-{shard:03d}.parquet", schema,
                                                      compression="zstd", compression_level=3)
                writers[shard].write_table(tbl.slice(start, take), row_group_size=ROW_GROUP)
                start += take
        row += n
    for w in writers.values():
        w.close()
    log(f"  {col}: {row:,} rows, {time.time() - t0:.0f} s")
    if row != n_rows:
        raise RuntimeError(f"{col}: expected {n_rows} rows, read {row}")
    return store


def _collect_population(col: str, arr: pa.Array, row: int, n: int, arrays: dict):
    """Fill dense population matrices (float32, NaN for missing) while streaming detail columns."""
    sl = slice(row, row + n)
    if col == "chirp_8Hz_average_norm":
        m, _ = dense_matrix(arr, arrays["chirp8"].shape[1])
        arrays["chirp8"][sl] = m
    elif col == "bar_snippets":
        values, starts, valid, dims = flatten_rows_fast(arr)
        if dims.shape[1] != 2:
            return
        ok = valid & (dims[:, 1] == 24) & (dims[:, 0] >= 32)
        for t_len in np.unique(dims[ok, 0]):
            idx = np.nonzero(ok & (dims[:, 0] == t_len))[0]
            sn = np.stack([values[starts[i]:starts[i + 1]].reshape(int(t_len), 24) for i in idx])
            ref = arrays["_bar_pref_dir"][row + idx]  # published preferred direction fixes the SVD sign
            tuning, kernel, _ = science.bar_tuning_and_kernel(sn, ref_pref_dir=ref)
            arrays["bar_tuning"][row + idx] = tuning
            arrays["bar_kernel"][row + idx] = kernel
    elif col in ("noise_trf", "shifty_noise_trf"):
        key = col
        m, _ = dense_matrix(arr, arrays[key].shape[1])
        arrays[key][sl] = m
    elif col in ("blue_rf", "green_rf"):
        values, starts, valid, dims = flatten_rows_fast(arr)
        for i in np.nonzero(valid)[0]:
            v = values[starts[i]:starts[i + 1]]
            shp = tuple(int(d) for d in dims[i])
            if len(shp) == 3 and shp[1] == 2:
                v = v.reshape(shp)
                t = min(shp[0], arrays[f"{col[:-3]}_c_trf"].shape[1])
                arrays[f"{col[:-3]}_c_trf"][row + i, :t] = v[:t, 0, 0]
                arrays[f"{col[:-3]}_s_trf"][row + i, :t] = v[:t, 1, 0]
    elif col == "chirp_snippets_t0":
        m, _ = dense_matrix(arr, 5)
        arrays["_chirp_t0"][sl] = m
    elif col == "chirp_triggertimes_snippets":
        values, starts, valid, dims = flatten_rows_fast(arr)
        for i in np.nonzero(valid)[0]:
            shp = tuple(int(d) for d in dims[i])
            if len(shp) == 2 and shp[0] >= 1:
                tt = values[starts[i]:starts[i + 1]].reshape(shp)
                t0 = arrays["_chirp_t0"][row + i, :shp[1]]
                # offset of the first trigger (light-step onset) relative to snippet start, mean over trials
                arrays["chirp_trigger_offset"][row + i] = np.nanmean(tt[0] - t0)
    elif col == "probs_per_cluster":
        m, _ = dense_matrix(arr, 75)
        arrays["probs_per_cluster"][sl] = m


def build(force: bool = False, families: list[str] | None = None):
    st = get_settings()
    src = st.table_path
    if not src.exists():
        sys.exit(f"Dataset table not found: {src}\nSet dataset_dir in config.toml (see config.example.toml).")
    cache = st.cache_dir
    manifest_path = cache / "manifest.json"
    src_stat = src.stat()
    if manifest_path.exists() and not force:
        m = json.loads(manifest_path.read_text())
        if m.get("source_size") == src_stat.st_size and m.get("cache_version") == CACHE_VERSION:
            log(f"cache is up to date ({cache}); use --force to rebuild")
            return
    t_start = time.time()
    tmp = cache.with_name(cache.name + ".building")
    if tmp.exists():
        shutil.rmtree(tmp)
    (tmp / "arrays").mkdir(parents=True)
    (tmp / "detail").mkdir(parents=True)

    pf = pq.ParquetFile(src, memory_map=False, buffer_size=1 << 22)
    md = pf.metadata
    log(f"source: {src} ({src_stat.st_size / 1e9:.2f} GB, {md.num_rows:,} rows, {md.num_columns} columns, "
        f"{md.num_row_groups} row groups)")

    cells = build_cells_table(pf)
    n = len(cells)
    dup = int(cells["uid"].duplicated().sum())
    log(f"cells: {n:,}; duplicated uids: {dup}")

    arrays = {
        "chirp8": np.full((n, 259), np.nan, np.float32),
        "bar_kernel": np.full((n, 32), np.nan, np.float32),
        "bar_tuning": np.full((n, 8), np.nan, np.float32),
        "noise_trf": np.full((n, 37), np.nan, np.float32),
        "shifty_noise_trf": np.full((n, 37), np.nan, np.float32),
        "blue_c_trf": np.full((n, 37), np.nan, np.float32),
        "blue_s_trf": np.full((n, 37), np.nan, np.float32),
        "green_c_trf": np.full((n, 37), np.nan, np.float32),
        "green_s_trf": np.full((n, 37), np.nan, np.float32),
        "probs_per_cluster": np.full((n, 75), np.nan, np.float32),
        "_chirp_t0": np.full((n, 5), np.nan, np.float32),
        "chirp_trigger_offset": np.full(n, np.nan, np.float32),
        "_bar_pref_dir": cells["bar_pref_dir"].to_numpy(float) if "bar_pref_dir" in cells else np.full(n, np.nan),
    }
    fam_written = {}
    names = set(pf.schema_arrow.names)
    for fam, cols in DETAIL_FAMILIES.items():
        if families and fam not in families:
            continue
        log(f"detail family '{fam}'")
        stored = [c for c in cols if c in names and write_detail_column(pf, c, tmp / "detail", n, arrays)]
        if stored:
            fam_written[fam] = stored

    cells["chirp_trigger_offset_s"] = arrays.pop("chirp_trigger_offset")
    arrays.pop("_chirp_t0")
    arrays.pop("_bar_pref_dir")
    for k, a in arrays.items():
        np.save(tmp / "arrays" / f"{k}.npy", a)

    # time axes shared by all cells (taken from the data, checked for consistency)
    axes = {}
    for k, c in [("noise_rf_time", "noise_rf_time"), ("shifty_noise_rf_time", "shifty_noise_rf_time"),
                 ("blue_rf_time", "blue_rf_time"), ("green_rf_time", "green_rf_time")]:
        if c in pf.schema_arrow.names:
            for b in pf.iter_batches(batch_size=4096, columns=[c]):
                col = b.column(0)
                nn = col.drop_null()
                if len(nn):
                    axes[k] = [float(x) for x in nn[0].as_py()]
                    break

    cells.to_parquet(tmp / "cells.parquet", index=False)
    manifest = dict(
        cache_version=CACHE_VERSION,
        created=datetime.now(timezone.utc).isoformat(timespec="seconds"),
        source=str(src), source_size=src_stat.st_size, source_mtime=src_stat.st_mtime,
        source_rows=md.num_rows, source_columns=md.num_columns, source_row_groups=md.num_row_groups,
        n_cells=n, duplicated_uids=dup, shard_rows=SHARD_ROWS, row_group=ROW_GROUP,
        detail_families=fam_written, arrays={k: list(v.shape) for k, v in arrays.items()},
        axes=axes, build_seconds=round(time.time() - t_start, 1),
        derived=science.DERIVED,
    )
    (tmp / "manifest.json").write_text(json.dumps(manifest, indent=2))
    if cache.exists():
        shutil.rmtree(cache)
    tmp.rename(cache)
    log(f"cache written to {cache} in {time.time() - t_start:.0f} s")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--force", action="store_true", help="rebuild even if the cache looks current")
    ap.add_argument("--families", nargs="*", help="only build these detail families (debugging)")
    a = ap.parse_args(argv)
    build(force=a.force, families=a.families)


if __name__ == "__main__":
    main()
