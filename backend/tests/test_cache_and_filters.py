"""Cache integrity, filters and API behaviour."""
import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq
import pytest

from allgcl import science
from allgcl.build_cache import flatten_rows_fast
from allgcl.filters import FilterSpec, apply_filters


def test_flatten_rows_handles_nesting_and_nulls():
    col = pa.array([[[1.0, 2.0], [3.0, 4.0], [5.0, 6.0]], None, [[7.0, 8.0]], []], type=pa.list_(pa.list_(pa.float64())))
    values, starts, valid, dims = flatten_rows_fast(col.slice(0))
    assert valid.tolist() == [True, False, True, True]
    assert values[starts[0]:starts[1]].tolist() == [1, 2, 3, 4, 5, 6]
    assert starts[1] == starts[2]  # null row is empty
    assert values[starts[2]:starts[3]].tolist() == [7, 8]
    assert dims[0].tolist() == [3, 2] and dims[2].tolist() == [1, 2]
    # sliced arrays (as produced by record batches) keep the right offsets
    v2, s2, ok2, d2 = flatten_rows_fast(col.slice(2, 2))
    assert v2[s2[0]:s2[1]].tolist() == [7, 8] and ok2.tolist() == [True, True]


def test_uids_unique_and_ids_contiguous(store):
    df = store.cells
    assert df["uid"].is_unique
    assert (df["cell_id"].to_numpy() == np.arange(len(df))).all()
    assert store.manifest["duplicated_uids"] == 0
    assert store.manifest["n_cells"] == store.manifest["source_rows"]


def test_detail_store_round_trip(store, settings):
    """Per-cell arrays in the cache equal the source parquet (float32 precision)."""
    pf = pq.ParquetFile(settings.table_path)
    cols = ["chirp_snippets", "bar_snippets", "chirp_triggertimes_snippets", "chirp_8Hz_average_norm"]
    # one column at a time keeps memory low (each read decodes a whole row group of that column)
    first = {c: next(pf.iter_batches(batch_size=40, columns=[c])).column(0).to_pylist() for c in cols}
    for i in range(40):
        src = {c: first[c][i] for c in cols}
        d = {**store.detail(i, "chirp"), **store.detail(i, "bar")}
        for c in ["chirp_snippets", "bar_snippets", "chirp_triggertimes_snippets"]:
            if src[c] is None:
                assert d[c] is None
            else:
                np.testing.assert_allclose(d[c], np.asarray(src[c], dtype=np.float32), rtol=1e-6, atol=1e-6)
        if src["chirp_8Hz_average_norm"] is not None:
            a = np.asarray(src["chirp_8Hz_average_norm"], dtype=np.float32)
            np.testing.assert_allclose(store.arrays["chirp8"][i, :len(a)], a, rtol=1e-6, atol=1e-6)


def test_scalar_columns_round_trip(store, settings):
    pf = pq.ParquetFile(settings.table_path)
    cols = ["roi_id", "chirp_qidx", "bar_qidx", "group_id", "prob_group", "ventral_dorsal_pos_um", "field"]
    batch = next(pf.iter_batches(batch_size=200, columns=cols)).to_pandas()
    df = store.cells.iloc[:len(batch)]
    for c in cols:
        a, b = batch[c].to_numpy(), df[c].to_numpy()
        if a.dtype.kind == "f":
            np.testing.assert_array_equal(np.isnan(a), np.isnan(b.astype(float)))
            np.testing.assert_allclose(a[~np.isnan(a)], b.astype(float)[~np.isnan(a)])
        else:
            assert (a == b).all(), c


def test_responsive_equals_manuscript_filter(store):
    """Reproduces all_gcl_manuscript.dataframe.filter_df(quality_filter=True)."""
    df = store.cells
    keep = ((df.chirp_qidx > 0.35) | (df.bar_qidx > 0.6)) & (df.bar_pres_qidx > 1. / 3)
    m = apply_filters(df, FilterSpec())
    assert (m == keep.to_numpy()).all()
    assert apply_filters(df, FilterSpec(quality="all")).all()
    custom = apply_filters(df, FilterSpec(quality="custom", chirp_qi_min=0.35, bar_qi_min=0.6))
    assert (custom == keep.to_numpy()).all()


def test_filter_combinations(store):
    df = store.cells
    f = FilterSpec(quality="all", groups=[24], categorical={"eye": ["left"]}, ranges={"bar_ds_index": (0.2, None)})
    m = apply_filters(df, f)
    exp = (df.group_id_int == 24) & (df.eye == "left") & (df.bar_ds_index >= 0.2)
    assert (m == exp.to_numpy()).all()
    sg = apply_filters(df, FilterSpec(quality="all", supergroups=["dac"]))
    assert (sg == (df.group_id_int >= 33).to_numpy()).all()


def test_api_counts_consistent(client, store):
    spec = {"quality": "responsive", "categorical": {"setupid": ["1"]}}
    s = client.post("/api/summary", json=spec).json()
    t = client.post("/api/cells", json={"filters": spec, "limit": 5}).json()
    assert s["n_selected"] == t["total"]
    assert sum(s["groups"].values()) == s["n_selected"]
    assert sum(s["supergroups"].values()) == s["n_selected"] - s["n_unclassified"]
    df = store.cells
    assert s["n_selected"] == int((df.responsive & (df.setupid.astype(str) == "1")).sum())


def test_api_cell_views(client, store):
    uid = store.cells.loc[store.cells.has_bar & store.cells.has_chirp, "uid"].iloc[0]
    c = client.get(f"/api/cell/{uid}").json()
    assert c["meta"]["uid"] == uid
    ch = client.get(f"/api/cell/{uid}/stim/chirp").json()
    assert ch["available"] and len(ch["snippets"]) == ch["n_trials"]
    bar = client.get(f"/api/cell/{uid}/stim/bar").json()
    assert bar["available"] and len(bar["trials"]) == 8 and len(bar["trials"][0]) == 3
    assert abs(np.angle(np.exp(1j * (bar["recomputed"]["pref_dir"] - bar["stored"]["pref_dir"])))) < 1e-3
    assert client.get("/api/cell/does_not_exist").status_code == 404


def test_api_groups_mean_matches_numpy(client, store):
    df = store.cells
    g = int(df.loc[df.responsive, "group_id_int"].value_counts().index[0])
    r = client.post("/api/groups", json={"filters": {}, "groups": [g]}).json()["groups"][0]
    idx = np.nonzero((df.responsive & (df.group_id_int == g)).to_numpy())[0]
    mu = np.nanmean(store.arrays["chirp8"][idx], axis=0)
    np.testing.assert_allclose(np.array(r["chirp8"]["mean"], dtype=float), mu, atol=1e-3)
    assert r["n"] == len(idx)


def test_density_endpoint(client):
    r = client.post("/api/density", json={"filters": {}, "supergroups": ["off"]}).json()
    m = r["maps"]["s:off"]
    assert len(r["grid"]) == 51 and len(m["log2"]) == 51
    vals = np.array([[np.nan if v is None else v for v in row] for row in m["log2"]], dtype=float)
    assert np.nanmax(vals) <= 1 and np.nanmin(vals) >= -1


def test_export_csv(client):
    r = client.get("/api/export/cells.csv", params={"spec": '{"quality":"all","groups":[1]}'})
    assert r.status_code == 200 and r.text.startswith("# ALL-GCL")


def test_validation_consistent_with_cache(client, store):
    from allgcl.validate import REFERENCE, compute
    df = store.cells
    v = compute(df)
    assert set(v) == set(REFERENCE)
    assert v["Fig. 2a  # responsive"] == int(df.responsive.sum())
    assert v["Fig. 2a  # responsive + good RF"] == int((df.responsive & df.rf_good).sum())
    rows = client.get("/api/validation").json()
    assert len(rows) == len(REFERENCE)


def test_validation_full_dataset(store):
    """Only meaningful on the full table: every published count must be reproduced exactly."""
    import pytest
    from allgcl.validate import REFERENCE, compute
    if len(store.cells) != REFERENCE["table rows"]:
        pytest.skip("cache built from a subset")
    v = compute(store.cells)
    diffs = {k: (REFERENCE[k], v[k]) for k in REFERENCE if REFERENCE[k] != v[k]}
    assert not diffs, diffs


def _decode_movie(body: bytes):
    import json
    import struct
    n = struct.unpack("<I", body[:4])[0]
    header = json.loads(body[4:4 + n])
    frames = np.frombuffer(body[4 + n:], np.uint8)
    return header, frames


@pytest.mark.parametrize("key,variant", [("chirp", "any"), ("bar", "1"), ("noise", "1"), ("color", "blue")])
def test_stimulus_movie(client, settings, key, variant):
    """Player movies reproduce the stimulus files frame by frame (deduplicated) on a trigger-relative time axis."""
    from allgcl import stimuli as S
    name = S._movie_sources(key)[variant]
    src = settings.stimuli_dir / name
    if not src.exists():
        pytest.skip(f"{name} not available")
    r = client.get(f"/api/stimuli/{key}/movie", params={"variant": variant})
    assert r.status_code == 200
    h, frames = _decode_movie(r.content)  # httpx transparently gunzips
    frames = frames.reshape(h["n_unique"], h["h"], h["w"])
    z = np.load(src)
    s, t, trig = z["stimulus"], z["time"].astype(float), S._rising(z["trigger"])
    assert h["triggers"][0] == 0.0 and len(h["triggers"]) == len(trig)
    rel = t - t[trig[0]]
    times = np.array(h["times"])
    idx = np.array(h["index"])
    assert len(times) == len(idx) and np.all(np.diff(times) > 0)
    for k in np.linspace(0, len(times) - 1, 25).astype(int):
        i = int(np.argmin(np.abs(rel - times[k])))
        ref = s[i] if s.ndim == 3 else s[i].max(axis=-1)
        np.testing.assert_array_equal(frames[idx[k]], ref)


def test_stimulus_examples(client, store):
    ex = client.get("/api/stimuli/chirp/examples").json()
    assert ex and all(store.cells.loc[store.uid_to_id[e["uid"]], "responsive"] for e in ex)
    assert len({e["label"] for e in ex}) == len(ex)


def test_natural_movie(client, settings, store):
    """Natural-movie frames follow the sequence file's frame indices into the reference movie."""
    from allgcl import stimuli as S
    seqs = sorted(p.name for p in settings.stimuli_dir.glob("MC*_seq*_*.npz") if S.mc_available(p.name))
    if not seqs:
        pytest.skip("no natural-movie files")
    seq = seqs[0]
    meta = client.get("/api/natural-movie/meta", params={"file": seq}).json()
    z = np.load(settings.stimuli_dir / seq)
    assert meta["n"] == len(z["frame_indices"]) and len(meta["triggers"]) == int(z["trigger"].sum())
    r = client.get("/api/natural-movie/frames", params={"file": seq, "start": 100, "n": 5})
    fr = np.frombuffer(r.content, np.uint8).reshape(5, meta["h"], meta["w"], 2)
    ref = np.load(settings.stimuli_dir / S.mc_ref_name(seq))["stimulus"]
    np.testing.assert_array_equal(fr, ref[z["frame_indices"][100:105]][..., 1:3])
    assert client.get("/api/natural-movie/meta", params={"file": "../x.npz"}).status_code == 404
