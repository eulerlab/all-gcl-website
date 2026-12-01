"""Compare the static edition's API (TypeScript, run in Node) with the Python API on the same queries.

    uv run python backend/scripts/static_parity.py --data static-data [--cells 40]

Requires Node.js and the frontend dependencies (npm install). Builds frontend/scripts/static-api-node.ts with
esbuild, runs a set of queries through both implementations and reports, per endpoint, the largest
deviation. Counts must be identical; values from 8-bit display copies must agree within their
quantisation step; float32 scalars within ~1e-5 (relative).
"""
from __future__ import annotations

import argparse
import json
import math
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[2]


def build_node_bundle(out: Path):
    fe = ROOT / "frontend"
    esbuild = fe / "node_modules" / ".bin" / ("esbuild.cmd" if sys.platform == "win32" else "esbuild")
    subprocess.run([str(esbuild), "scripts/static-api-node.ts", "--bundle", "--platform=node", "--format=esm",
                    "--target=node20", f"--outfile={out}"], cwd=fe, check=True, capture_output=True)


def queries(store, n_cells: int, manifest: dict) -> list[dict]:
    from allgcl.labels import SUPERGROUPS
    q: list[dict] = []
    specs = [{}, {"quality": "all"}, {"quality": "custom", "chirp_qi_min": 0.5, "bar_qi_min": 0.7, "quality_logic": "and"},
             {"supergroups": ["off", "slowon"], "min_prob_group": 0.5}, {"categorical": {"eye": ["left"], "setupid": ["1"]}},
             {"ranges": {"bar_ds_index": [0.3, None], "roi_size_um2": [None, 150]}}, {"stimuli": ["noise"], "rf_quality": True},
             {"require_location": True, "groups": [1, 2, 24, 28]}, {"search": "gcl1_1"}]
    for s in specs:
        q.append(dict(kind="summary", method="POST", path="/api/summary", body=s))
    for sort, desc in [("cell_id", False), ("chirp_qidx", True), ("bar_ds_index", False), ("uid", True), ("prob_group", True)]:
        q.append(dict(kind="cells", method="POST", path="/api/cells", body=dict(filters={}, sort=sort, desc=desc, offset=20, limit=50)))
    for x, y in [("chirp_on_off_index", "bar_ds_index"), ("roi_size_um2", "noise_rf_cdia_um")]:
        q.append(dict(kind="scatter", method="POST", path="/api/scatter", body=dict(filters={}, x=x, y=y, max_points=10 ** 7)))
    q.append(dict(kind="retina", method="POST", path="/api/retina", body=dict(filters={}, max_points=10 ** 7)))
    q.append(dict(kind="density", method="POST", path="/api/density",
                  body=dict(filters={}, supergroups=[s["key"] for s in SUPERGROUPS], groups=[1, 24, 28])))
    q.append(dict(kind="groups", method="POST", path="/api/groups", body=dict(filters={})))
    q.append(dict(kind="groups_detail", method="POST", path="/api/groups", body=dict(filters={}, groups=[1, 5, 12, 24, 28, 42], detail=True)))
    q.append(dict(kind="groups_detail", method="POST", path="/api/groups", body=dict(filters={"quality": "all"}, groups=[2, 31], detail=True)))
    rng = np.random.default_rng(0)
    df = store.cells
    picks = set(rng.choice(len(df), size=min(n_cells, len(df)), replace=False).tolist())
    for col in ["has_chirpInt", "has_csl", "has_spots", "has_blue", "has_noise", "has_shifty_noise", "has_mc"]:
        if col in df:
            ids = np.nonzero(df[col].to_numpy())[0]
            picks.update(rng.choice(ids, size=min(4, len(ids)), replace=False).tolist() if len(ids) else [])
    for cid in sorted(picks):
        uid = df.at[cid, "uid"]
        q.append(dict(kind="cell", method="GET", path=f"/api/cell/{uid}"))
        for fam in ["chirp", "bar", "chirpInt", "csl", "spots", "color", "noise", "mc"]:
            q.append(dict(kind=f"stim_{fam}", method="GET", path=f"/api/cell/{uid}/stim/{fam}"))
    for f in manifest.get("fields", [])[:5]:
        uid = df.loc[df.field_key == f, "uid"].iloc[0]
        q.append(dict(kind="field", method="GET", path=f"/api/cell/{uid}/field"))
    for seq in manifest.get("natural_movies", {}).get("seqs", [])[:3]:
        q.append(dict(kind="natural_meta", method="GET", path=f"/api/natural-movie/meta?file={seq}"))
    return q


SKIP_KEYS = {"pearson_p", "avg60", "nwb", "ms", "cache", "stale", "sampled", "frame_indices", "frame_indices_u16",
             "lum_green_u8", "lum_uv_u8", "atlas", "ref_stem", "static", "reason"}
QUANT_KEYS = {"snippets", "trials", "mean", "sd", "y", "kernel", "tuning", "srf", "trf", "centre", "surround",
              "trace", "spike_prob", "log2", "chirp8", "bar_kernel", "tuning_aligned", "noise_trf", "shifty_noise_trf",
              "blue_c_trf", "blue_s_trf", "green_c_trf", "green_s_trf", "mean_group_probability",
              "group_probabilities", "cluster_probabilities", "lum_green", "lum_uv"}


class Diff:
    def __init__(self):
        self.max_abs = 0.0
        self.max_rel = 0.0
        self.max_quant = 0.0
        self.count_mismatch: list[str] = []
        self.struct: list[str] = []

    def num(self, a, b, path: str, quant: bool):
        if a is None or b is None:
            if (a is None) != (b is None) and not (isinstance(a, float) and math.isnan(a)):
                if not quant:
                    self.struct.append(f"{path}: {a!r} vs {b!r}")
            return
        if isinstance(a, bool) or isinstance(b, bool):
            if bool(a) != bool(b):
                self.struct.append(f"{path}: {a} vs {b}")
            return
        if isinstance(a, int) and isinstance(b, int) and not quant:
            if a != b:
                self.count_mismatch.append(f"{path}: {a} vs {b}")
            return
        d = abs(float(a) - float(b))
        if quant:
            self.max_quant = max(self.max_quant, d)
        else:
            self.max_abs = max(self.max_abs, d)
            self.max_rel = max(self.max_rel, d / max(1e-9, abs(float(a))))


def compare(a, b, d: Diff, path="", quant=False):
    if isinstance(a, dict) and isinstance(b, dict):
        for k in a:
            if k in SKIP_KEYS:
                continue
            if k not in b:
                d.struct.append(f"{path}.{k}: missing in static")
                continue
            compare(a[k], b[k], d, f"{path}.{k}", quant or k in QUANT_KEYS)
        return
    if isinstance(a, list) and isinstance(b, list):
        if len(a) != len(b):
            d.struct.append(f"{path}: length {len(a)} vs {len(b)}")
            return
        for i, (x, y) in enumerate(zip(a, b)):
            compare(x, y, d, f"{path}[{i}]", quant)
        return
    if isinstance(a, str) or isinstance(b, str):
        if str(a) != str(b):
            d.struct.append(f"{path}: {a!r} vs {b!r}")
        return
    if isinstance(a, (list, dict)) or isinstance(b, (list, dict)):
        d.struct.append(f"{path}: type {type(a).__name__} vs {type(b).__name__}")
        return
    d.num(a, b, path, quant)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default=str(ROOT / "static-data"))
    ap.add_argument("--cells", type=int, default=40)
    a = ap.parse_args()
    data = Path(a.data)
    from allgcl.api import app
    from allgcl.store import get_store
    store = get_store()
    manifest = json.loads((data / "manifest.json").read_text())
    qs = queries(store, a.cells, manifest)
    client = TestClient(app)
    py = []
    for q in qs:
        r = client.get(q["path"]) if q["method"] == "GET" else client.post(q["path"], json=q["body"])
        py.append(r.json() if r.status_code == 200 else {"__status": r.status_code})
    with tempfile.TemporaryDirectory() as tmp:
        bundle = Path(tmp) / "static-api-node.mjs"
        build_node_bundle(bundle)
        qf, of = Path(tmp) / "q.json", Path(tmp) / "o.json"
        qf.write_text(json.dumps([dict(method=q["method"], path=q["path"], body=q.get("body")) for q in qs]))
        subprocess.run(["node", str(bundle), str(data), str(qf), str(of)], check=True)
        js = json.loads(of.read_text())
    per: dict[str, Diff] = {}
    times: dict[str, list[float]] = {}
    errors = []
    for q, p, s in zip(qs, py, js):
        d = per.setdefault(q["kind"], Diff())
        if not s["ok"]:
            if "__status" not in p:
                errors.append(f"{q['path']}: {s['error']}")
            continue
        times.setdefault(q["kind"], []).append(s["ms"])
        if q["kind"] in ("scatter", "retina"):
            p, sres = dict(p), dict(s["res"])
            for k in ("x", "y", "group", "cell_id", "points"):
                p.pop(k, None), sres.pop(k, None)
            compare(p, sres, d, q["kind"])
        else:
            compare(p, s["res"], d, q["kind"])
    ok = True
    print(f"{'endpoint':16s} {'n':>4s} {'max |Δ| scalar':>15s} {'max rel':>9s} {'max |Δ| 8-bit':>14s} {'counts':>7s} {'struct':>7s} {'ms':>7s}")
    for k, d in per.items():
        n = sum(1 for q in qs if q["kind"] == k)
        t = np.median(times.get(k, [0]))
        print(f"{k:16s} {n:4d} {d.max_abs:15.2e} {d.max_rel:9.1e} {d.max_quant:14.2e} {len(d.count_mismatch):7d} {len(d.struct):7d} {t:7.1f}")
        for m in (d.count_mismatch + d.struct)[:4]:
            print(f"    {m}")
        ok &= not d.struct
    for e in errors[:10]:
        print("ERROR", e)
    sys.exit(0 if ok and not errors else 1)


if __name__ == "__main__":
    main()
