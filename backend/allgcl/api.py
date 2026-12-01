"""FastAPI application: JSON API under /api and the built frontend under /."""
from __future__ import annotations

import functools
import hashlib
import io
import json
import math
from typing import Literal

import numpy as np
import orjson
import pandas as pd
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.routing import APIRoute
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import labels as L
from . import nwb, science
from . import stimuli as S
from .config import get_settings
from .filters import CATEGORICAL_COLUMNS, RANGE_COLUMNS, STIMULI, FilterSpec, apply_filters
from .store import CacheMissing, get_store


class ORJSON(Response):
    media_type = "application/json"

    def render(self, content) -> bytes:
        return orjson.dumps(content, default=_default,
                            option=orjson.OPT_SERIALIZE_NUMPY | orjson.OPT_NON_STR_KEYS)


def _default(o):
    if isinstance(o, np.ndarray):
        return np.ascontiguousarray(o).tolist()
    if isinstance(o, np.generic):
        return o.item()
    if isinstance(o, (pd.Timestamp,)):
        return o.isoformat()
    raise TypeError


class ORJSONRoute(APIRoute):
    """Serialise endpoint results with orjson (numpy-aware, NaN -> null) instead of jsonable_encoder."""

    def __init__(self, path, endpoint, **kw):
        @functools.wraps(endpoint)
        def wrapped(*a, **k):
            res = endpoint(*a, **k)
            return res if isinstance(res, Response) else ORJSON(res)

        super().__init__(path, wrapped, **kw)


app = FastAPI(title="ALL-GCL explorer API", default_response_class=ORJSON)
app.router.route_class = ORJSONRoute
app.add_middleware(GZipMiddleware, minimum_size=2048)
app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
                   allow_methods=["*"], allow_headers=["*"])


def store():
    try:
        return get_store()
    except CacheMissing as e:
        raise HTTPException(503, str(e))


def f32(a, nd: int = 4):
    """Round floats for compact JSON (NaN -> None via orjson)."""
    if a is None:
        return None
    a = np.asarray(a, dtype=np.float64)
    return np.round(a, nd)


def _nan2none(v):
    if v is None:
        return None
    if isinstance(v, (float, np.floating)):
        return None if not math.isfinite(float(v)) else float(v)
    if isinstance(v, (np.integer,)):
        return int(v)
    if isinstance(v, (np.bool_,)):
        return bool(v)
    return v


def _spec_hash(spec: FilterSpec, *extra) -> str:
    return hashlib.sha1((spec.model_dump_json() + json.dumps(extra, default=str)).encode()).hexdigest()


# ==============================================================================================
# Meta
# ==============================================================================================
@app.get("/api/health")
def health():
    st = get_settings()
    try:
        s = get_store()
        return dict(ok=True, cells=s.n, cache=str(s.cache_dir), stale=s.stale)
    except CacheMissing as e:
        return dict(ok=False, error=str(e), dataset=str(st.table_path), cache=str(st.cache_dir))


@app.get("/api/meta")
def meta():
    s = store()
    df = s.cells
    facets = {}
    for c in CATEGORICAL_COLUMNS:
        if c in df:
            vc = df[c].astype(str).value_counts()
            facets[c] = [dict(value=k, count=int(v)) for k, v in sorted(vc.items(), key=lambda kv: kv[0])]
    ranges = {}
    for c, (lab, unit) in RANGE_COLUMNS.items():
        if c in df:
            v = df[c].to_numpy(dtype=float)
            v = v[np.isfinite(v)]
            if len(v):
                ranges[c] = dict(label=lab, unit=unit, min=float(v.min()), max=float(v.max()),
                                 p1=float(np.quantile(v, 0.01)), p99=float(np.quantile(v, 0.99)), n=int(len(v)))
    stim = [dict(key=k, count=int(df[f"has_{k}"].sum())) for k in STIMULI if f"has_{k}" in df]
    resp = df["responsive"].to_numpy()
    sessions = df["session"].nunique()
    summary = dict(
        n_cells=s.n, n_responsive=int(resp.sum()), n_fields=int(df["field_key"].nunique()),
        n_sessions=int(sessions), n_retinas=int(df["eye_key"].nunique()),
        n_experimenters=int(df["experimenter"].nunique()), n_setups=int(df["setupid"].nunique()),
        n_with_location=int(df["has_location"].sum()),
        n_left_retinas=int(df.loc[df.eye == "left", "eye_key"].nunique()),
        n_right_retinas=int(df.loc[df.eye == "right", "eye_key"].nunique()),
        n_rgc=int(((df.group_id_int >= 1) & (df.group_id_int <= 32)).sum()),
        n_dac=int((df.group_id_int >= 33).sum()),
        n_groups_present=int(df.loc[df.group_id_int > 0, "group_id_int"].nunique()),
        date_min=str(df["date"].min()), date_max=str(df["date"].max()),
        age_min_days=_nan2none(df["age_valid"].min()), age_max_days=_nan2none(df["age_valid"].max()),
        n_age_missing=int(df["age_valid"].isna().sum()),
        n_rf_good=int(df["rf_good"].sum()),
    )
    return dict(
        summary=summary, labels=L.label_payload(), facets=facets, ranges=ranges, stimuli=stim,
        stimulus_registry=S.registry(),
        thresholds=dict(qi_chirp=science.QI_CHIRP_THRESHOLD, qi_bar=science.QI_BAR_THRESHOLD,
                        field_fraction=science.FIELD_BAR_FRACTION, rf_max_diameter=science.RF_MAX_DIAMETER_UM,
                        rf_min_gauss_qidx=science.RF_MIN_GAUSS_QIDX),
        derived=science.DERIVED, axes=s.manifest.get("axes", {}),
        cache=dict(created=s.manifest.get("created"), source=s.manifest.get("source"),
                   source_size=s.manifest.get("source_size"), stale=s.stale,
                   build_seconds=s.manifest.get("build_seconds"), version=s.manifest.get("cache_version")),
        range_columns={k: dict(label=v[0], unit=v[1]) for k, v in RANGE_COLUMNS.items()},
    )


@app.get("/api/validation")
def validation():
    from .validate import report
    return report(store().cells)


# ==============================================================================================
# Population summaries
# ==============================================================================================
HIST_SPECS = {
    "chirp_qidx": (0, 1, 40), "bar_qidx": (0, 1, 40), "prob_group": (0, 1, 40), "age_weeks": (0, 32, 32),
    "bar_ds_index": (0, 1, 40), "bar_os_index": (0, 1, 40), "chirp_on_off_index": (-1, 1, 40),
    "roi_size_um2": (0, 300, 40), "chirp_transience_index": (0, 1, 40), "noise_rf_cdia_um": (0, 600, 40),
    "age_valid": (0, 224, 32),
}


def _hist(v: np.ndarray, lo, hi, n):
    edges = np.linspace(lo, hi, n + 1)
    v = v[np.isfinite(v)]
    c, _ = np.histogram(np.clip(v, lo, hi), bins=edges)
    return edges, c


@app.post("/api/summary")
def summary(spec: FilterSpec):
    s = store()
    df = s.cells
    m = apply_filters(df, spec)
    sel = df[m]
    facets = {}
    for c in CATEGORICAL_COLUMNS:
        if c not in df or c == "session":
            continue
        mm = apply_filters(df, spec, skip={c})
        vc = df.loc[mm, c].astype(str).value_counts()
        facets[c] = {k: int(v) for k, v in vc.items()}
    mm = apply_filters(df, spec, skip={"groups", "supergroups"})
    gcounts = df.loc[mm, "group_id_int"].value_counts()
    facets["group"] = {int(k): int(v) for k, v in gcounts.items()}
    mm = apply_filters(df, spec, skip={"stimuli"})
    facets["stimuli"] = {k: int(df.loc[mm, f"has_{k}"].sum()) for k in STIMULI if f"has_{k}" in df}
    mq = apply_filters(df, spec, skip={"quality"})
    hist = {}
    for col, (lo, hi, n) in HIST_SPECS.items():
        if col not in df:
            continue
        e, c_all = _hist(df.loc[mq, col].to_numpy(float), lo, hi, n)
        _, c_sel = _hist(sel[col].to_numpy(float), lo, hi, n)
        hist[col] = dict(edges=f32(e), base=c_all, selected=c_sel, n_missing=int(sel[col].isna().sum()))
    sg = {}
    for s_ in L.SUPERGROUPS:
        sg[s_["key"]] = int(sel["group_id_int"].isin(s_["groups"]).sum())
    return dict(
        n_total=s.n, n_selected=int(m.sum()), n_quality_base=int(mq.sum()),
        n_fields=int(sel["field_key"].nunique()), n_sessions=int(sel["session"].nunique()),
        n_retinas=int(sel["eye_key"].nunique()),
        n_missing_location=int((~sel["has_location"]).sum()),
        n_unclassified=int((sel["group_id_int"] < 1).sum()),
        groups={int(k): int(v) for k, v in sel["group_id_int"].value_counts().items()},
        supergroups=sg, facets=facets, hist=hist,
        composition={c: {str(k): int(v) for k, v in sel[c].astype(str).value_counts().items()}
                     for c in ["eye", "animgender", "setupid", "experimenter", "region"]},
    )


class TableQuery(BaseModel):
    filters: FilterSpec = Field(default_factory=FilterSpec)
    sort: str = "cell_id"
    desc: bool = False
    offset: int = 0
    limit: int = 50


TABLE_COLUMNS = ["cell_id", "uid", "experimenter", "date", "exp_num", "region", "field", "roi_id", "eye", "setupid",
                 "group_id_int", "cluster_id_int", "prob_group", "prob_class", "chirp_qidx", "bar_qidx",
                 "bar_ds_index", "bar_os_index", "chirp_on_off_index", "roi_size_um2", "ventral_dorsal_pos_um",
                 "temporal_nasal_pos_um", "responsive", "has_chirpInt", "has_csl", "has_spots", "has_blue",
                 "has_noise", "has_shifty_noise", "has_mc", "noise_rf_cdia_um", "age", "animgender"]


@app.post("/api/cells")
def cells(q: TableQuery):
    s = store()
    df = s.cells
    m = apply_filters(df, q.filters)
    sel = df.loc[m, TABLE_COLUMNS]
    if q.sort in sel.columns:
        sel = sel.sort_values(q.sort, ascending=not q.desc, na_position="last", kind="mergesort")
    page = sel.iloc[q.offset:q.offset + max(1, min(q.limit, 500))]
    rows = [{k: _nan2none(v) for k, v in r.items()} for r in page.to_dict(orient="records")]
    return dict(total=int(m.sum()), offset=q.offset, rows=rows)


class ScatterQuery(BaseModel):
    filters: FilterSpec = Field(default_factory=FilterSpec)
    x: str
    y: str
    max_points: int = 30000


@app.post("/api/scatter")
def scatter(q: ScatterQuery):
    s = store()
    df = s.cells
    for c in (q.x, q.y):
        if c not in df:
            raise HTTPException(400, f"unknown column {c}")
    m = apply_filters(df, q.filters)
    sel = df.loc[m, ["cell_id", q.x, q.y, "group_id_int"]]
    ok = np.isfinite(sel[q.x].to_numpy(float)) & np.isfinite(sel[q.y].to_numpy(float))
    n_missing = int((~ok).sum())
    sel = sel[ok]
    n = len(sel)
    sampled = False
    if n > q.max_points:
        sel = sel.sample(q.max_points, random_state=0)
        sampled = True
    x = sel[q.x].to_numpy(float)
    y = sel[q.y].to_numpy(float)
    stats = {}
    if n > 2:
        from scipy import stats as ss
        full = df.loc[m, [q.x, q.y]].dropna()
        r, p = ss.pearsonr(full[q.x], full[q.y])
        rho, _ = ss.spearmanr(full[q.x], full[q.y])
        stats = dict(pearson_r=float(r), pearson_p=float(p), spearman_rho=float(rho), n=int(len(full)))
    return dict(n=n, n_missing=n_missing, sampled=sampled, x=f32(x), y=f32(y), group=sel["group_id_int"].to_numpy(),
                cell_id=sel["cell_id"].to_numpy(), stats=stats)


# ==============================================================================================
# Retina
# ==============================================================================================
class RetinaQuery(BaseModel):
    filters: FilterSpec = Field(default_factory=FilterSpec)
    max_points: int = 90000


@app.post("/api/retina")
def retina(q: RetinaQuery):
    s = store()
    df = s.cells
    m = apply_filters(df, q.filters)
    sel = df.loc[m]
    loc = sel[sel["has_location"]]
    pts = loc if len(loc) <= q.max_points else loc.sample(q.max_points, random_state=0)
    # recording fields (centres) with counts
    fl = sel[sel["has_field_location"]].groupby("field_key").agg(
        x=("field_temporal_nasal_pos_um", "first"), y=("field_ventral_dorsal_pos_um", "first"),
        n=("cell_id", "size"), eye=("eye", "first"), setup=("setupid", "first"), experimenter=("experimenter", "first"))
    return dict(
        n_selected=int(m.sum()), n_with_location=int(len(loc)), n_missing_location=int(len(sel) - len(loc)),
        sampled=len(pts) < len(loc),
        points=dict(x=f32(pts["retina_x_um"].to_numpy(), 1), y=f32(pts["retina_y_um"].to_numpy(), 1),
                    group=pts["group_id_int"].to_numpy(), cell_id=pts["cell_id"].to_numpy(),
                    eye=(pts["eye"] == "right").to_numpy().astype(np.int8)),
        fields=dict(key=fl.index.tolist(), x=f32(-fl["x"].to_numpy(), 1), y=f32(fl["y"].to_numpy(), 1),
                    n=fl["n"].to_numpy(), eye=fl["eye"].tolist(), setup=fl["setup"].astype(str).tolist(),
                    experimenter=fl["experimenter"].tolist()),
    )


class DensityQuery(BaseModel):
    filters: FilterSpec = Field(default_factory=FilterSpec)
    groups: list[int] = Field(default_factory=list)
    supergroups: list[str] = Field(default_factory=list)


_density_cache: dict[str, dict] = {}


@app.post("/api/density")
def density(q: DensityQuery):
    """Relative density maps (Fig. 4 method) for the requested groups / supergroups."""
    s = store()
    df = s.cells
    base = q.filters.model_copy(update=dict(groups=None, supergroups=None))
    m = apply_filters(df, base) & df["has_location"].to_numpy()
    sel = df.loc[m]
    x = sel["retina_x_um"].to_numpy(float)
    y = sel["retina_y_um"].to_numpy(float)
    xx, yy = science.kde_grid()
    key_all = _spec_hash(base)
    if key_all not in _density_cache:
        _density_cache[key_all] = dict(all=science.kde_on_grid(x, y, xx, yy))
        if len(_density_cache) > 32:
            _density_cache.pop(next(iter(_density_cache)))
    cache = _density_cache[key_all]
    dens_all = cache["all"]
    out = {}
    targets = [("g", g, [g]) for g in q.groups] + [
        ("s", sg["key"], sg["groups"]) for sg in L.SUPERGROUPS if sg["key"] in q.supergroups]
    for kind, key, gids in targets:
        ck = f"{kind}:{key}"
        if ck not in cache:
            gm = sel["group_id_int"].isin(gids).to_numpy()
            dg = science.kde_on_grid(x[gm], y[gm], xx, yy)
            ratio = science.relative_density(dg, dens_all, xx, yy)
            with np.errstate(divide="ignore", invalid="ignore"):
                cache[ck] = dict(log2=np.clip(np.log2(ratio), -1, 1), n=int(gm.sum()))
        out[ck] = dict(log2=f32(cache[ck]["log2"], 3), n=cache[ck]["n"])
    return dict(grid=f32(xx[0], 1), n_all=int(len(x)), maps=out, r_max=2000,
                method=science.DERIVED["density"])


# ==============================================================================================
# Groups
# ==============================================================================================
class GroupQuery(BaseModel):
    filters: FilterSpec = Field(default_factory=FilterSpec)
    groups: list[int] | None = None  # None -> all 46
    detail: bool = False


FEATURES = ["bar_ds_index", "bar_os_index", "chirp_on_off_index", "chirp_transience_index", "roi_size_um2",
            "noise_rf_cdia_um", "chirp_qidx", "bar_qidx", "prob_group", "age_valid"]


def _align_tuning(tun: np.ndarray, pref: np.ndarray) -> np.ndarray:
    """Rotate tuning curves (8 directions, 45 deg steps) so that each cell's preferred direction is at 0."""
    out = np.full_like(tun, np.nan)
    k = np.round(np.mod(pref, 2 * np.pi) / (np.pi / 4)).astype(int) % 8
    for i in range(len(tun)):
        out[i] = np.roll(tun[i], -k[i])
    mx = np.nanmax(out, axis=1, keepdims=True)
    return out / np.where(mx > 0, mx, np.nan)


@app.post("/api/groups")
def groups(q: GroupQuery):
    s = store()
    df = s.cells
    base = q.filters.model_copy(update=dict(groups=None, supergroups=None))
    m = apply_filters(df, base)
    gid = df["group_id_int"].to_numpy()
    want = q.groups or list(range(1, 47))
    A = s.arrays
    out = []
    feat_edges = {c: np.linspace(*HIST_SPECS.get(c, (0, 1, 30))[:2], 31) for c in FEATURES}
    for g in want:
        gm = m & (gid == g)
        idx = np.nonzero(gm)[0]
        rec = dict(id=g, n=int(len(idx)))
        sub = df.iloc[idx]
        rec["n_fields"] = int(sub["field_key"].nunique()) if len(idx) else 0
        rec["mean_prob_group"] = _nan2none(float(sub["prob_group"].mean())) if len(idx) else None
        for key in ["chirp8", "bar_kernel"]:
            mu, sd, n = science.mean_sd(A[key][idx]) if len(idx) else (None, None, 0)
            rec[key] = dict(mean=f32(mu), sd=f32(sd), n=n)
        if q.detail:
            for key in ["noise_trf", "shifty_noise_trf", "blue_c_trf", "blue_s_trf", "green_c_trf", "green_s_trf"]:
                mu, sd, n = science.mean_sd(A[key][idx]) if len(idx) else (None, None, 0)
                rec[key] = dict(mean=f32(mu), sd=f32(sd), n=n)
            tun = A["bar_tuning"][idx]
            ok = np.all(np.isfinite(tun), axis=1)
            al = _align_tuning(tun[ok], sub["bar_pref_dir"].to_numpy(float)[ok]) if ok.any() else np.zeros((0, 8))
            mu, sd, n = science.mean_sd(al) if len(al) else (None, None, 0)
            rec["tuning_aligned"] = dict(mean=f32(mu), sd=f32(sd), n=n)
            feats = {}
            for c in FEATURES:
                v = sub[c].to_numpy(float)
                v = v[np.isfinite(v)]
                e = feat_edges[c]
                h, _ = np.histogram(np.clip(v, e[0], e[-1]), bins=e)
                feats[c] = dict(edges=f32(e), counts=h, n=int(len(v)),
                                q=f32(np.quantile(v, [0.1, 0.25, 0.5, 0.75, 0.9])) if len(v) else None,
                                mean=_nan2none(float(v.mean())) if len(v) else None)
            rec["features"] = feats
            per_field = sub.groupby("field_key").size()
            all_fields = df.loc[m, "field_key"].unique()
            pf = per_field.reindex(all_fields, fill_value=0).to_numpy()
            rec["cells_per_field"] = dict(mean=_nan2none(float(pf.mean())) if len(pf) else None,
                                          sd=_nan2none(float(pf.std())) if len(pf) else None,
                                          q=f32(np.quantile(pf, [0.1, 0.25, 0.5, 0.75, 0.9])) if len(pf) else None,
                                          n_fields_total=int(len(pf)))
            rec["composition"] = {c: {str(k): int(v) for k, v in sub[c].astype(str).value_counts().items()}
                                  for c in ["experimenter", "animgender", "eye", "setupid"]}
            rec["cluster_counts"] = {int(k): int(v) for k, v in sub["cluster_id_int"].value_counts().items()}
            probs = A["probs_per_cluster"][idx]
            if len(idx):
                # mean probability mass per group (which groups compete for these cells)
                gmass = np.zeros(46)
                for cid, _, gg, _ in L.BADEN_CLUSTER_INFO:
                    gmass[gg - 1] += np.nanmean(probs[:, cid - 1])
                rec["mean_group_probability"] = f32(gmass, 4)
        out.append(rec)
    off = df.loc[m, "chirp_trigger_offset_s"].to_numpy(float) if "chirp_trigger_offset_s" in df else np.array([])
    off = off[np.isfinite(off)]
    return dict(n_selected=int(m.sum()), groups=out, dt_chirp=0.128, dt_bar=0.128,
                chirp_trigger_offset_s=float(np.median(off)) if len(off) else None,
                rf_time=s.manifest.get("axes", {}).get("noise_rf_time"))


# ==============================================================================================
# Single cell
# ==============================================================================================
def _cell(uid: str):
    s = store()
    try:
        cid = s.cell_id(uid)
    except KeyError:
        raise HTTPException(404, f"unknown cell {uid}")
    return s, cid, s.row(cid)


@app.get("/api/cell/{uid}")
def cell(uid: str):
    s, cid, r = _cell(uid)
    df = s.cells
    meta = {k: _nan2none(v) for k, v in r.items()}
    same_field = df[df["field_key"] == r["field_key"]].sort_values("roi_id")
    ids = same_field["cell_id"].tolist()
    i = ids.index(cid)
    g = int(r["group_id_int"])
    probs = s.arrays["probs_per_cluster"][cid]
    gprob = np.zeros(46)
    for c_id, _, gg, _ in L.BADEN_CLUSTER_INFO:
        if np.isfinite(probs[c_id - 1]):
            gprob[gg - 1] += probs[c_id - 1]
    top = np.argsort(gprob)[::-1][:5]
    return dict(
        meta=meta, group=g, cluster_name=L.cluster_name(int(r["cluster_id_int"])) if r["cluster_id_int"] > 0 else None,
        group_probabilities=f32(gprob, 4), top_groups=[dict(id=int(k + 1), p=float(gprob[k])) for k in top],
        cluster_probabilities=f32(probs, 4),
        field=dict(key=r["field_key"], n=len(ids), index=i,
                   prev=df.loc[ids[i - 1], "uid"] if i > 0 else None,
                   next=df.loc[ids[i + 1], "uid"] if i + 1 < len(ids) else None,
                   cells=[dict(uid=u, roi_id=int(rr), group=int(gg), responsive=bool(rs)) for u, rr, gg, rs in
                          zip(same_field["uid"], same_field["roi_id"], same_field["group_id_int"],
                              same_field["responsive"])]),
        nwb=dict(available=nwb.available(r["nwb_relpath"]), relpath=r["nwb_relpath"]),
        stimuli={k: bool(r.get(f"has_{k}", False)) for k in STIMULI},
    )


def _snippet_payload(r, d: dict, prefix: str, avg8: np.ndarray | None = None):
    sn = d.get(f"{prefix}_snippets")
    if sn is None:
        return None
    t0 = d.get(f"{prefix}_snippets_t0")
    tt = d.get(f"{prefix}_triggertimes_snippets")
    dt = float(r[f"{prefix}_snippets_dt"])
    T, R = sn.shape
    rel_trig = (tt - t0[None, :]) if tt is not None and t0 is not None else None
    out = dict(dt=dt, t=f32(np.arange(T) * dt, 4), snippets=f32(sn.T, 4), t0=f32(t0, 4),
               triggers_abs=f32(tt.T if tt is not None else None, 4),
               triggers_rel_mean=f32(np.nanmean(rel_trig, axis=1), 4) if rel_trig is not None else None,
               n_trials=int(R), qidx=_nan2none(r.get(f"{prefix}_qidx")))
    a60 = d.get(f"{prefix}_60Hz_average_norm")
    if a60 is not None:
        dt60 = float(r[f"{prefix}_60Hz_average_dt"])
        out["avg60"] = dict(dt=dt60, t=f32(np.arange(len(a60)) * dt60, 4), y=f32(a60, 4))
    a8 = avg8 if avg8 is not None else d.get(f"{prefix}_8Hz_average_norm")
    if a8 is not None and np.isfinite(a8).any():
        dt8 = float(r[f"{prefix}_8Hz_average_dt"])
        out["avg8"] = dict(dt=dt8, t=f32(np.arange(len(a8)) * dt8, 4), y=f32(a8, 4))
    return out


@app.get("/api/cell/{uid}/stim/{family}")
def cell_stim(uid: str, family: Literal["chirp", "bar", "chirpInt", "csl", "spots", "color", "noise", "mc"]):
    s, cid, r = _cell(uid)
    d = s.detail(cid, family)
    if not d:
        return dict(available=False)
    if family in ("chirp", "chirpInt", "csl", "spots"):
        avg8 = s.arrays["chirp8"][cid] if family == "chirp" else None
        p = _snippet_payload(r, d, family, avg8)
        if p is None:
            return dict(available=False)
        p["available"] = True
        p["stim_file"] = _nan2none(r.get(f"{family}_stim_export_name")) if family == "chirp" else None
        p["movie_variant"] = S.movie_variant_for_file(family, p["stim_file"]) if p["stim_file"] else None
        return p
    if family == "bar":
        sn = d.get("bar_snippets")
        if sn is None:
            return dict(available=False)
        dt = float(r["bar_snippets_dt"])
        t0 = d["bar_snippets_t0"]
        tt = d["bar_triggertimes_snippets"].reshape(-1)
        x = science.bar_trial_direction_matrix(sn)  # T x trials x 8 (presentation order)
        order = np.argsort(science.BAR_DIR_ORDER_DEG)
        x = x[..., order]
        tuning, kernel, avg = science.bar_tuning_and_kernel(sn, ref_pref_dir=r["bar_pref_dir"])
        # time of each snippet relative to its direction trigger
        offs = (t0 - tt).reshape(-1, 8)[:, order]
        dsi, pdir = science.vector_sum_index(tuning, 1)
        osi, por = science.vector_sum_index(tuning, 2)
        return dict(
            available=True, dt=dt, t=f32(np.arange(sn.shape[0]) * dt, 4), dirs_deg=science.BAR_DIRS_SORTED_DEG,
            trials=f32(np.transpose(x, (2, 1, 0)), 4),  # dir x trial x T
            mean=f32(avg.T, 4), tuning=f32(tuning, 4), kernel=f32(kernel, 4),
            snippet_offset_s=f32(np.nanmean(offs, axis=0), 3),
            recomputed=dict(dsi=_nan2none(float(dsi)), pref_dir=_nan2none(float(pdir)),
                            osi=_nan2none(float(osi)), pref_or=_nan2none(float(por))),
            stored=dict(dsi=_nan2none(r["bar_ds_index"]), pref_dir=_nan2none(r["bar_pref_dir"]),
                        osi=_nan2none(r["bar_os_index"]), pref_or=_nan2none(r["bar_pref_or"]),
                        ds_p=_nan2none(r["bar_ds_pvalue"]), os_p=_nan2none(r["bar_os_pvalue"]),
                        qidx=_nan2none(r["bar_qidx"])),
            stim_file=_nan2none(r.get("bar_stim_export_name")), setup=str(r["setupid"]),
            movie_variant=S.movie_variant_for_file("bar", r.get("bar_stim_export_name")),
        )
    if family == "noise":
        out = dict(available=False)
        for pre in ("noise", "shifty_noise"):
            srf = d.get(f"{pre}_srf")
            if srf is None:
                continue
            out["available"] = True
            out[pre] = dict(
                srf=f32(srf, 5), trf=f32(d.get(f"{pre}_trf"), 4), rf_time=f32(d.get(f"{pre}_rf_time"), 4),
                peak_idxs=d.get(f"{pre}_trf_peak_idxs"),
                params={k: _nan2none(r.get(f"{pre}_srf_{k}")) for k in
                        ["amplitude", "theta", "x_mean", "x_stddev", "y_mean", "y_stddev"]},
                stats={k: _nan2none(r.get(f"{pre}_{k}")) for k in
                       ["snr", "rf_polarity", "split_qidx", "rf_cdia_um", "center_index", "surround_index",
                        "rf_gauss_qidx", "tRF_tRI", "tRF_width", "tRF_lag", "relx_rf_roi_um", "rely_rf_roi_um"]},
                # Pixel size of the stored spatial RF: 40 µm checkers for dense noise; the shifty-noise RF is
                # estimated on the 10 µm jitter grid. Both verified via rf_cdia_um = 4*sqrt(sx*sy)*pixel.
                checker_um=40.0 if pre == "noise" else 10.0)
        return out
    if family == "color":
        out = dict(available=False)
        for c in ("blue", "green"):
            rf = d.get(f"{c}_rf")
            if rf is None:
                continue
            out["available"] = True
            rf = rf.reshape(rf.shape[0], -1)
            out[c] = dict(rf_time=f32(d.get(f"{c}_rf_time"), 4), centre=f32(rf[:, 0], 4), surround=f32(rf[:, 1], 4),
                          stats={k: _nan2none(r.get(f"{c}_{k}")) for k in
                                 ["snr", "c_polarity_idx", "c_transience_idx", "c_half_amp_width", "c_main_peak_lag",
                                  "s_polarity_idx", "s_transience_idx", "s_half_amp_width", "s_main_peak_lag"]})
        return out
    if family == "mc":
        tr = d.get("mc_trace")
        if tr is None:
            return dict(available=False)
        dt = float(r["mc_trace_dt"])
        t0 = float(r["mc_trace_t0"])
        return dict(available=True, dt=dt, t0=t0, trace=f32(tr, 4), spike_prob=f32(d.get("mc_cascade_spike_prob"), 4),
                    triggers=f32(d.get("mc_triggertimes"), 4), stim_file=_nan2none(r.get("mc_stim_export_name")))
    return dict(available=False)


@app.get("/api/cell/{uid}/field")
def cell_field(uid: str):
    s, cid, r = _cell(uid)
    if not nwb.available(r["nwb_relpath"]):
        return dict(available=False, reason="NWB file not found in dataset_dir")
    fi = nwb.field_image(r["nwb_relpath"], r["field_key"])
    if fi is None:
        return dict(available=False)
    import base64
    return dict(available=True, h=int(fi["image"].shape[0]), w=int(fi["image"].shape[1]),
                image=base64.b64encode(fi["image"].tobytes()).decode(), labels=fi["labels"].ravel(),
                pixel_um=fi["pixel_um"], source=fi["source"], roi_id=int(r["roi_id"]))


@app.get("/api/cell/{uid}/raw/{stim}")
def cell_raw(uid: str, stim: str):
    s, cid, r = _cell(uid)
    res = nwb.raw_trace(r["nwb_relpath"], int(r["roi_id"]), stim, expected_area=float(r["roi_size_um2"]))
    if res is None:
        return dict(available=False)
    return dict(available=True, t=f32(res["t"], 3), trace=f32(res["trace"], 3), triggers=f32(res["triggers"], 3),
                consistent=res["consistent"], roi_area_um2=res["roi_area_um2"], source=res["source"])


@app.get("/api/cell/{uid}/download")
def cell_download(uid: str):
    s, cid, r = _cell(uid)
    out = dict(cell={k: _nan2none(v) for k, v in r.items()},
               note="Arrays from all_GCL_table.parquet (float32 copy). Derived quantities: see 'derived'.",
               derived=science.DERIVED)
    for fam in s.manifest["detail_families"]:
        d = s.detail(cid, fam)
        out[fam] = {k: (v.tolist() if v is not None else None) for k, v in d.items()}
    out["chirp_8Hz_average_norm"] = s.arrays["chirp8"][cid].tolist()
    out["derived_bar_tuning"] = s.arrays["bar_tuning"][cid].tolist()
    out["derived_bar_kernel"] = s.arrays["bar_kernel"][cid].tolist()
    data = orjson.dumps(out, option=orjson.OPT_SERIALIZE_NUMPY)
    return Response(data, media_type="application/json",
                    headers={"Content-Disposition": f'attachment; filename="allgcl_{r["uid"]}.json"'})


EXPORT_COLUMNS = [c for c in TABLE_COLUMNS if not c.startswith("has_")] + [
    "supergroup", "chirp_transience_index", "bar_pref_dir", "bar_pref_or", "bar_ds_pvalue", "bar_os_pvalue",
    "field_ventral_dorsal_pos_um", "field_temporal_nasal_pos_um", "prepwmorient", "pixel_size_um", "nxpix", "nypix",
    "genline", "noise_rf_gauss_qidx", "shifty_noise_rf_cdia_um", "shifty_noise_rf_gauss_qidx"]


@app.get("/api/export/cells.csv")
def export_csv(spec: str = Query("{}")):
    s = store()
    f = FilterSpec.model_validate_json(spec)
    m = apply_filters(s.cells, f)
    cols = [c for c in EXPORT_COLUMNS if c in s.cells]
    sel = s.cells.loc[m, cols].rename(columns={"group_id_int": "group_id", "cluster_id_int": "cluster_id"})
    buf = io.StringIO()
    buf.write(f"# ALL-GCL explorer export; filters: {f.model_dump_json()}\n")
    sel.to_csv(buf, index=False)
    buf.seek(0)
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": 'attachment; filename="allgcl_cells.csv"'})


# ==============================================================================================
# Stimuli
# ==============================================================================================
@app.get("/api/stimuli")
def stimuli_list():
    s = store()
    reg = S.registry()
    for st in reg:
        col = st.get("presence")
        st["count"] = int(s.cells[col].sum()) if col and col in s.cells else None
    return reg


@app.get("/api/stimuli/{key}/preview")
def stimulus_preview(key: str):
    if key not in {x["key"] for x in S.STIMULI}:
        raise HTTPException(404)
    return S.preview(key)


PDF_PREFIX = {"chirp": ["chirp1000", "chirp800"], "bar": ["RGC_MovingBar", "DS_"], "chirpInt": ["chirpInt"], "csl": ["csl"],
              "spots": ["SpotsSize"], "color": ["blue", "green"], "noise": ["noise_"], "shifty_noise": ["shifty_"], "mc": ["mcv"]}


@app.get("/api/stimuli/{key}/pdfs")
def stimulus_pdfs(key: str):
    d = get_settings().dataset_dir / "Stimuli" / "pdf"
    if not d.exists():
        return []
    names = sorted(p.name for p in d.glob("*.pdf"))
    return [n for n in names if any(n.startswith(pre) for pre in PDF_PREFIX.get(key, []))]


@app.get("/api/stimuli/pdf/{name}")
def stimulus_pdf(name: str):
    d = get_settings().dataset_dir / "Stimuli" / "pdf"
    p = d / name
    if "/" in name or "\\" in name or not name.endswith(".pdf") or not p.is_file():
        raise HTTPException(404)
    return FileResponse(p, media_type="application/pdf")


@app.get("/api/stimuli/{key}/movie")
def stimulus_movie(key: str, variant: str = "any"):
    """Binary stimulus movie for the player (see stimuli.movie_file)."""
    if variant not in S.movie_variants(key):
        raise HTTPException(404, f"no movie for {key}/{variant}")
    p = S.movie_file(key, variant)
    if p is None:
        raise HTTPException(404, "stimulus file not found in Stimuli/numpy")
    return Response(p.read_bytes(), media_type="application/octet-stream",
                    headers={"Content-Encoding": "gzip", "Cache-Control": "max-age=86400"})


@app.get("/api/natural-movie/meta")
def natural_movie_meta(file: str):
    m = S.mc_meta(file)
    if m is None:
        raise HTTPException(404, f"natural movie {file} not found in Stimuli/numpy")
    return m


@app.get("/api/natural-movie/frames")
def natural_movie_frames(file: str, start: int = 0, n: int = S.MC_CHUNK):
    b = S.mc_frames(file, start, n)
    if b is None:
        raise HTTPException(404)
    return Response(b, media_type="application/octet-stream",
                    headers={"Content-Encoding": "gzip", "Cache-Control": "max-age=86400"})


EXAMPLE_COLUMN = {"chirp": "chirp_qidx", "bar": "bar_qidx", "chirpInt": "chirpInt_qidx", "csl": "csl_qidx",
                  "spots": "spots_qidx", "color": "blue_snr", "noise": "noise_snr", "shifty_noise": "shifty_noise_snr",
                  "mc": "chirp_qidx"}
NEEDS_NWB = {"color", "noise", "shifty_noise"}


@app.get("/api/stimuli/{key}/examples")
def stimulus_examples(key: str):
    """One representative responsive cell per supergroup (the cell closest to the 99th percentile of the
    stimulus' quality measure), plus a direction-selective cell for the moving bar. For stimuli whose
    response is only available as a raw NWB trace, only cells whose NWB file exists are considered."""
    s = store()
    df = s.cells
    col = EXAMPLE_COLUMN.get(key)
    pres = next((x["presence"] for x in S.STIMULI if x["key"] == key), None)
    if col is None or col not in df or pres not in df:
        return []
    cand = df[df[pres] & df["responsive"] & np.isfinite(df[col])]
    if key in ("noise", "shifty_noise"):
        cand = cand[cand["rf_good"]]
    need_nwb = key in NEEDS_NWB

    def pick(sub, column, label, color):
        if not len(sub):
            return None
        v = sub[column].to_numpy(float)
        order = np.argsort(np.abs(v - np.quantile(v, 0.99)))
        for i in order[:200]:
            r = sub.iloc[int(i)]
            if need_nwb and not nwb.available(r["nwb_relpath"]):
                continue
            if key == "mc" and not S.mc_available(str(r.get("mc_stim_export_name") or "")):
                continue
            return dict(uid=r["uid"], label=label, color=color, group=int(r["group_id_int"]), value=float(v[i]),
                        column=column, setup=str(r["setupid"]))
        return None

    out = []
    for sg in L.label_payload()["supergroups"]:
        ex = pick(cand[cand["group_id_int"].isin(sg["groups"])], col, sg["label"], sg["color"])
        if ex:
            out.append(ex)
    if key == "bar":
        ds = cand[(cand["bar_ds_pvalue"] < 0.01) & (cand["bar_qidx"] > 0.6)]
        ex = pick(ds, "bar_ds_index", "direction-selective", "#1b2631")
        if ex:
            out.insert(0, ex)
    return out


@app.get("/api/stimuli/{key}/example")
def stimulus_example(key: str):
    """A representative high-quality cell for a stimulus (highest QI / SNR among responsive cells)."""
    s = store()
    df = s.cells
    col = EXAMPLE_COLUMN.get(key)
    pres = next((x["presence"] for x in S.STIMULI if x["key"] == key), None)
    if col is None or col not in df:
        return dict(uid=None)
    cand = df[df[pres]] if pres in df else df
    cand = cand[np.isfinite(cand[col])]
    if key in ("noise", "shifty_noise"):
        cand = cand[cand["rf_good"]]
    if not len(cand):
        return dict(uid=None)
    # deterministic: the 99th-percentile cell (robust 'very good' example rather than an outlier)
    v = cand[col].to_numpy(float)
    i = int(np.argmin(np.abs(v - np.quantile(v, 0.99))))
    return dict(uid=cand.iloc[i]["uid"], value=float(v[i]), column=col)


# ==============================================================================================
# Frontend
# ==============================================================================================
def mount_frontend():
    dist = get_settings().frontend_dist
    if dist.exists():
        app.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")

        @app.get("/{path:path}", include_in_schema=False)
        def spa(path: str):
            p = dist / path
            if path and p.is_file():
                return FileResponse(p)
            return FileResponse(dist / "index.html")


mount_frontend()
