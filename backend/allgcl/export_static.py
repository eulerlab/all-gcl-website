"""Export a static, server-free edition of the explorer for GitHub Pages.

    uv run allgcl export-static [--out static-data] [--no-fields] [--no-movies] [--tar static-data.tar]

The browser edition (frontend built with `npm run build:static`) reads these files instead of calling the
Python API and re-implements the API in TypeScript (frontend/src/static). Everything is derived from the
explorer cache (and, optionally, the dataset's Stimuli and NWB files); nothing here is new science.

Layout (all binary files are gzip-compressed):
    manifest.json             format version, cell count, shard size, column dtypes/dictionaries, inventory
    meta.json, validation.json, stimuli.json, pdfs.json, previews/<key>.json, examples/<key>.json
    cols/<column>.bin.gz      one scalar column of the cell table (f64 unless float32 is lossless, i32, u8,
                              categorical codes)
    arrays/<name>.bin.gz      population arrays (chirp8, bar_kernel, bar_tuning, temporal RFs: int8 per row;
                              probs_per_cluster: uint16)
    rows/<shard>.json.gz      all scalar columns of 256 cells (full precision; cell pages, downloads)
    detail/<family>/<shard>.bin.gz   per-cell arrays of 256 cells (responses int8 per array, times float32)
    movies/movie_<key>_<variant>.bin.gz   stimulus movies for the players (same format as the API)
    mc/<seq>.json, mc/<ref>/<k>.webp      natural-movie sequences and false-colour frame atlases (150 frames)
    fields/<field_key>.json   mean recording-field image and ROI labels (from NWB)
    raw/<uid>__<stim>.json    raw NWB traces of the example cells shown on the Stimuli page
    pdf/<name>.pdf            stimulus documentation shipped with the dataset

Precision: per-cell response arrays are stored as 8-bit integers with a linear scale per cell and array
(max. rounding error = range / 508, i.e. <= 0.2 % of the range); group means computed from them differ from
the full-precision values by < 0.5 % of the range (backend/scripts/static_parity.py). Scalar columns, the
moving-bar tuning curves and the classifier probabilities (16 bit) are stored at (near) full precision, so
filters, counts and statistics are identical to the local explorer.
"""
from __future__ import annotations

import base64
import gzip
import json
import math
import shutil
import struct
import tarfile
import time
from pathlib import Path

import numpy as np
import pyarrow.parquet as pq

from .config import get_settings
from .store import get_store

STATIC_VERSION = 1
SHARD = 256  # cells per shard (= row-group size of the cache's detail files)

# Scalar columns shipped as per-column files (everything the population views, filters and tables use).
CORE_COLUMNS = [
    "cell_id", "experimenter", "date", "exp_num", "region", "field", "roi_id", "field_key", "session", "eye_key",
    "eye", "setupid", "animgender", "genline", "supergroup", "group_id_int", "cluster_id_int", "prob_group",
    "prob_class", "responsive", "rf_good", "has_location", "has_field_location",
    "chirp_qidx", "bar_qidx", "bar_pres_qidx", "chirp_pres_qidx", "bar_ds_index", "bar_ds_pvalue", "bar_os_index",
    "bar_os_pvalue", "bar_pref_dir", "bar_pref_or", "chirp_on_off_index", "chirp_transience_index", "roi_size_um2",
    "age", "age_valid", "age_weeks", "ventral_dorsal_pos_um", "temporal_nasal_pos_um", "ecc_um", "retina_x_um",
    "retina_y_um", "field_ventral_dorsal_pos_um", "field_temporal_nasal_pos_um", "noise_rf_cdia_um",
    "noise_rf_gauss_qidx", "shifty_noise_rf_cdia_um", "shifty_noise_rf_gauss_qidx", "noise_snr", "blue_snr",
    "green_snr", "csl_qidx", "spots_qidx", "chirpInt_qidx", "chirp_trigger_offset_s", "prepwmorient",
    "pixel_size_um", "nxpix", "nypix",
    "has_chirp", "has_bar", "has_chirpInt", "has_csl", "has_spots", "has_blue", "has_green", "has_noise",
    "has_shifty_noise", "has_mc",
]

# Per-cell arrays: family -> [(column, kind)]; kind "q8" = int8 with per-array scale, "f32" = float32.
DETAIL = {
    "chirp": [("chirp_snippets", "q8"), ("chirp_snippets_t0", "f32"), ("chirp_triggertimes_snippets", "f32")],
    "bar": [("bar_snippets", "q8"), ("bar_snippets_t0", "f32"), ("bar_triggertimes_snippets", "f32")],
    "chirpInt": [("chirpInt_snippets", "q8"), ("chirpInt_snippets_t0", "f32"),
                 ("chirpInt_triggertimes_snippets", "f32"), ("chirpInt_8Hz_average_norm", "q8")],
    "csl": [("csl_snippets", "q8"), ("csl_snippets_t0", "f32"), ("csl_triggertimes_snippets", "f32"),
            ("csl_8Hz_average_norm", "q8")],
    "spots": [("spots_snippets", "q8"), ("spots_snippets_t0", "f32"), ("spots_triggertimes_snippets", "f32"),
              ("spots_8Hz_average_norm", "q8")],
    "color": [("blue_rf", "q8"), ("blue_rf_time", "f32"), ("green_rf", "q8"), ("green_rf_time", "f32")],
    "noise": [("noise_srf", "q8"), ("noise_trf", "q8"), ("noise_rf_time", "f32"), ("noise_trf_peak_idxs", "f32"),
              ("shifty_noise_srf", "q8"), ("shifty_noise_trf", "q8"), ("shifty_noise_rf_time", "f32"),
              ("shifty_noise_trf_peak_idxs", "f32")],
    "mc": [("mc_trace", "q8"), ("mc_cascade_spike_prob", "q8"), ("mc_triggertimes", "f32")],
}
F32_ARRAYS = ["bar_tuning"]  # small; kept exact so that DSi/OSi recomputed in the browser match the table
Q8_ARRAYS = ["chirp8", "bar_kernel", "noise_trf", "shifty_noise_trf", "blue_c_trf", "blue_s_trf",
             "green_c_trf", "green_s_trf"]
ATLAS = 150  # natural-movie frames per atlas image


def log(msg: str):
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


def _gz(data: bytes) -> bytes:
    return gzip.compress(data, compresslevel=9, mtime=0)


def _write(path: Path, data: bytes):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)


def _json_default(o):
    if isinstance(o, np.ndarray):
        return o.tolist()
    if isinstance(o, np.generic):
        return o.item()
    raise TypeError(type(o))


def _clean(o):
    """Recursively replace NaN/inf by None (strict JSON)."""
    if isinstance(o, float):
        return o if math.isfinite(o) else None
    if isinstance(o, dict):
        return {k: _clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_clean(v) for v in o]
    return o


def _write_json(path: Path, obj, gz: bool = False):
    txt = json.dumps(_clean(json.loads(json.dumps(obj, default=_json_default))), separators=(",", ":"))
    _write(path, _gz(txt.encode()) if gz else txt.encode())


def quantize(a: np.ndarray) -> tuple[np.ndarray, float, float]:
    """int8 codes (-127..127, NaN -> -128) with a linear scale: x = lo + (q + 127) / 254 * (hi - lo)."""
    a = np.asarray(a, dtype=np.float64)
    ok = np.isfinite(a)
    if not ok.any():
        return np.full(a.shape, -128, np.int8), float("nan"), float("nan")
    lo, hi = float(a[ok].min()), float(a[ok].max())
    span = hi - lo if hi > lo else 1.0
    q = np.full(a.shape, -128, np.int8)
    q[ok] = (np.rint((a[ok] - lo) / span * 254) - 127).astype(np.int8)
    return q, lo, (hi if hi > lo else lo + 1.0)


def quantize_rows(a: np.ndarray):
    """Row-wise `quantize` for a 2-D array: int8 codes and float32 lo/hi per row (NaN rows: lo = hi = NaN)."""
    a = np.asarray(a, dtype=np.float64)
    ok = np.isfinite(a)
    has = ok.any(axis=1)
    lo = np.where(has, np.min(np.where(ok, a, np.inf), axis=1), np.nan)
    hi = np.where(has, np.max(np.where(ok, a, -np.inf), axis=1), np.nan)
    span = np.where(has & (hi > lo), hi - lo, 1.0)
    q = np.rint((np.where(ok, a, 0) - np.nan_to_num(lo)[:, None]) / span[:, None] * 254) - 127
    q = np.where(ok, q, -128).astype(np.int8)
    hi = np.where(has & ~(hi > lo), lo + 1.0, hi)
    return q, lo.astype(np.float32), hi.astype(np.float32)


def _pack(header: dict, payload: bytes) -> bytes:
    hb = json.dumps(_clean(header), separators=(",", ":")).encode()
    return _gz(struct.pack("<I", len(hb)) + hb + payload)


# ---------------------------------------------------------------------------------------------------
def export_columns(s, out: Path) -> dict:
    df = s.cells
    cols = {}
    for c in CORE_COLUMNS:
        if c not in df:
            continue
        v = df[c]
        kind = str(v.dtype)
        if v.dtype == bool:
            arr, spec = v.to_numpy().astype(np.uint8), dict(dtype="u8", bool=True)
        elif kind.startswith(("int", "uint")):
            arr, spec = v.to_numpy().astype(np.int32), dict(dtype="i32")
        elif kind.startswith("float"):
            a64 = v.to_numpy().astype(np.float64)
            fin = np.isfinite(a64)
            if np.array_equal(a64[fin], a64[fin].astype(np.float32).astype(np.float64)):
                arr, spec = a64.astype(np.float32), dict(dtype="f32")  # lossless in float32
            else:
                arr, spec = a64, dict(dtype="f64")  # keep full precision (exact thresholds and histograms)
        else:
            sv = v.astype(str).where(v.notna(), "")
            values = sorted(sv.unique().tolist())
            lut = {k: i for i, k in enumerate(values)}
            codes = sv.map(lut).to_numpy()
            dt = np.uint8 if len(values) < 256 else np.uint16
            arr, spec = codes.astype(dt), dict(dtype="u8" if dt == np.uint8 else "u16", dict=values)
        _write(out / "cols" / f"{c}.bin.gz", _gz(np.ascontiguousarray(arr).tobytes()))
        cols[c] = spec
    log(f"  {len(cols)} columns")
    return cols


def export_arrays(s, out: Path) -> dict:
    inv = {}
    for name in Q8_ARRAYS:
        a = s.arrays.get(name)
        if a is None:
            continue
        n, m = a.shape
        q, lo, hi = quantize_rows(a)
        _write(out / "arrays" / f"{name}.bin.gz", _pack(dict(kind="q8rows", n=n, m=m),
                                                        lo.tobytes() + hi.tobytes() + q.tobytes()))
        inv[name] = dict(kind="q8rows", n=n, m=m)
    for name in F32_ARRAYS:
        a = s.arrays.get(name)
        if a is None:
            continue
        n, m = a.shape
        _write(out / "arrays" / f"{name}.bin.gz", _pack(dict(kind="f32rows", n=n, m=m), a.astype(np.float32).tobytes()))
        inv[name] = dict(kind="f32rows", n=n, m=m)
    p = s.arrays.get("probs_per_cluster")
    if p is not None:
        u = np.where(np.isfinite(p), np.rint(np.clip(p, 0, 1) * 65534), 65535).astype(np.uint16)
        _write(out / "arrays" / "probs_per_cluster.bin.gz", _pack(dict(kind="u16prob", n=p.shape[0], m=p.shape[1]),
                                                                  u.tobytes()))
        inv["probs_per_cluster"] = dict(kind="u16prob", n=int(p.shape[0]), m=int(p.shape[1]))
    log(f"  arrays: {', '.join(inv)}")
    return inv


def export_rows(s, out: Path):
    df = s.cells.copy()
    for c in df.columns:
        if df[c].dtype == bool:
            df[c] = df[c].astype(object)
    for k in range(0, len(df), SHARD):
        part = df.iloc[k:k + SHARD]
        recs = json.loads(part.to_json(orient="records", double_precision=15, date_format="iso"))
        _write_json(out / "rows" / f"{k // SHARD:04d}.json.gz", recs, gz=True)
    log(f"  rows: {math.ceil(len(df) / SHARD)} shards")


def export_detail(s, out: Path) -> dict:
    """Re-pack the cache's detail shards (16,384 rows, 256-row row groups) into 256-cell static shards."""
    n = s.n
    n_shards = math.ceil(n / SHARD)
    cache_shard = s.manifest["shard_rows"]
    rg_rows = s.manifest["row_group"]
    assert cache_shard % SHARD == 0 and rg_rows == SHARD, "static shards must align with the cache row groups"
    inv = {}
    missing = 0
    for fam, cols in DETAIL.items():
        cols = [(c, k) for c, k in cols if (s.cache_dir / "detail" / c).exists()]
        if not cols:
            continue
        written: list[int] = []
        for sh in range(n_shards):
            part, rg = divmod(sh * SHARD, cache_shard)
            rg //= rg_rows
            n_here = min(SHARD, n - sh * SHARD)
            header = dict(family=fam, start=sh * SHARD, n=n_here, fields={c: k for c, k in cols}, entries={})
            chunks: list[bytes] = []
            pos = 0
            any_value = False
            for c, kind in cols:
                path = s.cache_dir / "detail" / c / f"part-{part:03d}.parquet"
                ent = [None] * n_here
                if not path.exists():
                    missing += 1
                    header["entries"][c] = ent
                    continue
                tbl = pq.ParquetFile(path).read_row_group(rg)
                vs, shapes = tbl.column("v"), tbl.column("shape")
                for i in range(n_here):
                    v = vs[i]
                    if not v.is_valid:
                        continue
                    arr = np.asarray(v.values.to_numpy(zero_copy_only=False), dtype=np.float32)
                    shp = shapes[i].as_py() or [len(arr)]
                    if kind == "q8":
                        q, lo, hi = quantize(arr)
                        b = q.tobytes()
                        ent[i] = [pos, shp, lo, hi]
                    else:
                        b = arr.astype(np.float32).tobytes()
                        ent[i] = [pos, shp]
                    chunks.append(b)
                    pos += len(b)
                    any_value = True
                header["entries"][c] = ent
            if any_value:
                _write(out / "detail" / fam / f"{sh:04d}.bin.gz", _pack(header, b"".join(chunks)))
                written.append(sh)
        inv[fam] = dict(fields={c: k for c, k in cols}, shards=len(written), present=written)
        log(f"  detail/{fam}: {len(written)} of {n_shards} shards")
    if missing:
        log(f"  WARNING: {missing} source shard files were missing in the cache (incomplete cache?)")
    return inv


def export_stimuli(s, out: Path, movies: bool) -> dict:
    from . import api
    from . import stimuli as S
    reg = api.stimuli_list()
    _write_json(out / "stimuli.json", reg)
    pdfs = {}
    for st in S.STIMULI:
        k = st["key"]
        _write_json(out / "previews" / f"{k}.json", S.preview(k))
        pdfs[k] = api.stimulus_pdfs(k)
    _write_json(out / "pdfs.json", pdfs)
    pdir = get_settings().dataset_dir / "Stimuli" / "pdf"
    for names in pdfs.values():
        for name in names:
            src = pdir / name
            if src.exists() and not (out / "pdf" / name).exists():
                _write(out / "pdf" / name, src.read_bytes())
    inv = dict(movies=[], examples={})
    for k in api.EXAMPLE_COLUMN:
        ex = api.stimulus_examples(k)
        _write_json(out / "examples" / f"{k}.json", ex)
        inv["examples"][k] = [e["uid"] for e in ex]
    if movies:
        for key in S.MOVIE_MAX_S:
            for variant in S.movie_variants(key):
                p = S.movie_file(key, variant)
                if p is not None:
                    _write(out / "movies" / p.name, p.read_bytes())
                    inv["movies"].append(p.name)
    log(f"  stimuli: {len(reg)} entries, {len(inv['movies'])} movies, {sum(len(v) for v in pdfs.values())} pdf links")
    return inv


def export_raw_examples(s, out: Path, examples: dict) -> list[str]:
    from . import nwb
    done = []
    for key, stims in (("noise", ["noise"]), ("shifty_noise", ["shifty_noise"]), ("color", ["blue", "green"])):
        for uid in examples.get(key, []):
            r = s.row(s.cell_id(uid))
            for stim in stims:
                res = nwb.raw_trace(r["nwb_relpath"], int(r["roi_id"]), stim, expected_area=float(r["roi_size_um2"]))
                if res is None:
                    continue
                _write_json(out / "raw" / f"{uid}__{stim}.json", dict(
                    available=True, t=np.round(res["t"], 3), trace=np.round(res["trace"], 3),
                    triggers=np.round(res["triggers"], 3) if res["triggers"] is not None else None,
                    consistent=res["consistent"], roi_area_um2=res["roi_area_um2"], source=res["source"]))
                done.append(f"{uid}__{stim}")
    log(f"  raw example traces: {len(done)}")
    return done


def export_fields(s, out: Path) -> list[str]:
    from . import nwb
    df = s.cells.drop_duplicates("field_key")
    done = []
    t0 = time.time()
    for i, (_, r) in enumerate(df.iterrows()):
        if not nwb.available(r["nwb_relpath"]):
            continue
        fi = nwb.field_image(r["nwb_relpath"], r["field_key"])
        if fi is None:
            continue
        lab = fi["labels"]
        dt = np.uint8 if lab.max() < 256 else np.uint16
        _write_json(out / "fields" / f"{r['field_key']}.json", dict(
            h=int(fi["image"].shape[0]), w=int(fi["image"].shape[1]),
            image=base64.b64encode(fi["image"].astype(np.uint8).tobytes()).decode(),
            labels=base64.b64encode(lab.astype(dt).tobytes()).decode(), labels_dtype="u8" if dt == np.uint8 else "u16",
            pixel_um=fi["pixel_um"], source=fi["source"]))
        done.append(r["field_key"])
        if (i + 1) % 50 == 0:
            log(f"  fields: {i + 1}/{len(df)} ({time.time() - t0:.0f} s)")
    log(f"  fields: {len(done)} of {len(df)} with NWB files")
    return done


def export_natural_movies(s, out: Path) -> dict:
    from PIL import Image

    from . import stimuli as S
    inv = dict(seqs=[], refs={})
    if "mc_stim_export_name" not in s.cells:
        return inv
    seqs = sorted({x for x in s.cells["mc_stim_export_name"].dropna().astype(str) if x})
    for seq in seqs:
        if not S.mc_available(seq):
            continue
        meta = S.mc_meta(seq)
        fi = np.load(get_settings().stimuli_dir / seq)["frame_indices"].astype(np.int64)
        ref = meta["ref"]
        arr, _, _ = S._mc_ref(ref)
        stem = ref.replace(".npz", "")
        if stem not in inv["refs"]:
            n_atlas = math.ceil(len(arr) / ATLAS)
            for a in range(n_atlas):
                fr = np.asarray(arr[a * ATLAS:(a + 1) * ATLAS], dtype=np.float32)  # (k, h, w, 2) [green, UV]
                g, u = fr[..., 0], fr[..., 1]
                rgb = np.stack([0.5 * u, g, u], axis=-1).clip(0, 255).astype(np.uint8)
                img = Image.fromarray(rgb.reshape(-1, rgb.shape[2], 3))  # frames stacked vertically
                p = out / "mc" / stem / f"{a:03d}.webp"
                p.parent.mkdir(parents=True, exist_ok=True)
                img.save(p, "WEBP", quality=88, method=6)
            inv["refs"][stem] = dict(frames=int(len(arr)), atlas=ATLAS, h=int(arr.shape[1]), w=int(arr.shape[2]))
            log(f"  natural movie {stem}: {n_atlas} atlases")
        m = dict(meta)
        m["frame_indices_u16"] = base64.b64encode(fi.astype(np.uint16).tobytes()).decode()
        m["lum_green_u8"] = base64.b64encode(np.rint(np.asarray(m.pop("lum_green"))).astype(np.uint8).tobytes()).decode()
        m["lum_uv_u8"] = base64.b64encode(np.rint(np.asarray(m.pop("lum_uv"))).astype(np.uint8).tobytes()).decode()
        m["atlas"] = ATLAS
        m["ref_stem"] = stem
        _write_json(out / "mc" / seq.replace(".npz", ".json"), m)
        inv["seqs"].append(seq)
    log(f"  natural-movie sequences: {len(inv['seqs'])}")
    return inv


def _dir_size(p: Path) -> int:
    return sum(f.stat().st_size for f in p.rglob("*") if f.is_file())


def export(out: Path, fields: bool = True, movies: bool = True, tar: Path | None = None):
    from . import api
    s = get_store()
    t0 = time.time()
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    log(f"exporting the static edition to {out}")
    meta = api.meta()
    meta["static"] = dict(version=STATIC_VERSION, created=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                          shard=SHARD, precision="responses stored as 8-bit integers with a per-array linear scale")
    _write_json(out / "meta.json", meta)
    _write_json(out / "validation.json", api.validation())
    manifest = dict(version=STATIC_VERSION, n=s.n, shard=SHARD, created=meta["static"]["created"],
                    axes=s.manifest.get("axes", {}))
    log("cell table")
    manifest["columns"] = export_columns(s, out)
    export_rows(s, out)
    log("population arrays")
    manifest["arrays"] = export_arrays(s, out)
    log("per-cell arrays")
    manifest["detail"] = export_detail(s, out)
    log("stimuli")
    st = export_stimuli(s, out, movies)
    manifest["movies"] = st["movies"]
    manifest["examples"] = st["examples"]
    manifest["raw"] = export_raw_examples(s, out, st["examples"])
    manifest["fields"] = export_fields(s, out) if fields else []
    manifest["natural_movies"] = export_natural_movies(s, out) if movies else dict(seqs=[], refs={})
    _write_json(out / "manifest.json", manifest)
    size = _dir_size(out)
    n_files = sum(1 for f in out.rglob("*") if f.is_file())
    log(f"done in {time.time() - t0:.0f} s: {n_files:,} files, {size / 1e6:.0f} MB")
    if size > 950e6:
        log("WARNING: larger than ~950 MB; GitHub Pages sites are limited to 1 GB")
    if tar:
        with tarfile.open(tar, "w") as tf:
            tf.add(out, arcname="data")
        log(f"wrote {tar} ({tar.stat().st_size / 1e6:.0f} MB)")
    return manifest
