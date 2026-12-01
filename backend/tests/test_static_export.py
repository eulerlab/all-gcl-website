"""Static (GitHub Pages) edition: the exported files decode back to the cache values.

The full browser-side parity check (Python API vs. the TypeScript re-implementation, query by query) needs
Node.js and is run with `uv run python backend/scripts/static_parity.py --data static-data`.
"""
import gzip
import json
import struct

import numpy as np
import pytest


def _unpack(path):
    raw = gzip.decompress(path.read_bytes())
    (n,) = struct.unpack("<I", raw[:4])
    return json.loads(raw[4:4 + n]), raw[4 + n:]


@pytest.fixture(scope="module")
def exported(client, store, tmp_path_factory):
    from allgcl.export_static import export
    out = tmp_path_factory.mktemp("static") / "data"
    manifest = export(out, fields=False, movies=False)
    return out, manifest


def test_quantize_roundtrip():
    from allgcl.export_static import quantize, quantize_rows
    rng = np.random.default_rng(0)
    a = rng.normal(size=(50, 40))
    a[3, 5] = np.nan
    a[7] = np.nan
    a[9] = 2.5  # constant row
    q, lo, hi = quantize_rows(a)
    x = np.where(q == -128, np.nan, lo[:, None] + (q.astype(float) + 127) / 254 * (hi - lo)[:, None])
    ok = np.isfinite(a)
    assert np.array_equal(ok, np.isfinite(x))
    rows = ok.any(axis=1)
    span = np.nanmax(a[rows], axis=1) - np.nanmin(a[rows], axis=1)
    err = np.abs(np.where(ok, x - a, 0)).max(axis=1)[rows]
    assert np.all(err <= span / 508 * (1 + 1e-5) + 1e-6)
    q1, lo1, hi1 = quantize(a[0])
    assert np.array_equal(q1, q[0])


def test_manifest(exported, store):
    out, m = exported
    on_disk = json.loads((out / "manifest.json").read_text())
    assert on_disk["n"] == store.n and on_disk["shard"] == 256
    assert {"prob_group", "supergroup", "responsive", "chirp_qidx"} <= set(on_disk["columns"])
    assert (out / "meta.json").exists() and (out / "validation.json").exists()


def test_columns_decode(exported, store):
    out, m = exported
    df = store.cells
    dtypes = {"f64": np.float64, "f32": np.float32, "i32": np.int32, "u8": np.uint8, "u16": np.uint16}
    for name, spec in m["columns"].items():
        arr = np.frombuffer(gzip.decompress((out / "cols" / f"{name}.bin.gz").read_bytes()), dtypes[spec["dtype"]])
        assert len(arr) == store.n, name
        src = df[name]
        if "dict" in spec:
            vals = np.array(spec["dict"], dtype=object)[arr]
            ref = src.astype(str).where(src.notna(), "").to_numpy()
            assert np.array_equal(vals, ref), name
        elif spec.get("bool"):
            assert np.array_equal(arr.astype(bool), src.to_numpy(bool)), name
        else:
            ref = src.to_numpy(np.float64)
            assert np.array_equal(arr.astype(np.float64), ref, equal_nan=True), name  # lossless


def test_rows_match_cell_table(exported, store):
    out, _ = exported
    rows = json.loads(gzip.decompress((out / "rows" / "0000.json.gz").read_bytes()))
    assert len(rows) == min(256, store.n)
    r0 = store.row(0)
    for k in ("cell_id", "field_key", "supergroup", "prob_group", "chirp_qidx"):
        a, b = rows[0][k], r0[k]
        if isinstance(b, float):
            assert (a is None and not np.isfinite(b)) or a == pytest.approx(b, rel=1e-12), k
        else:
            assert a == b, k


def test_detail_decode(exported, store):
    out, m = exported
    fam = next((f for f, inv in m["detail"].items() if inv["shards"]), None)
    if fam is None:
        pytest.skip("no per-cell arrays in this cache")
    path = sorted((out / "detail" / fam).glob("*.bin.gz"))[0]
    header, payload = _unpack(path)
    checked = 0
    for col, kind in header["fields"].items():
        for i, e in enumerate(header["entries"][col]):
            if e is None:
                continue
            cache_fam = next(f for f, cs in store.manifest["detail_families"].items() if col in cs)
            ref = store.detail(header["start"] + i, cache_fam)[col]
            n = int(np.prod(e[1]))
            if kind == "q8":
                q = np.frombuffer(payload, np.int8, n, e[0]).astype(float)
                x = np.where(q == -128, np.nan, e[2] + (q + 127) / 254 * (e[3] - e[2]))
            else:
                x = np.frombuffer(payload, np.float32, n, e[0]).astype(float)
            assert np.isfinite(x).any()
            if ref is not None:
                ref = np.asarray(ref, float).ravel()
                tol = (np.nanmax(ref) - np.nanmin(ref)) / 508 + 1e-6 if kind == "q8" else 1e-6 * (1 + np.nanmax(np.abs(ref)))
                assert np.nanmax(np.abs(x - ref)) <= tol, col
            checked += 1
            break
    assert checked
