"""Build a small *development* table from NWB files in the schema of all_GCL_table.parquet.

This script exists only so the website can be developed and tested on machines that do not hold
the 8.4 GB `all_GCL_table.parquet`. It is NOT used by the website itself.

Mapping rules follow `all_gcl_manuscript/read_nwb_table.py` (eulerlab/all-GCL-manuscript):
  * per-ROI tables (features, cell_types, receptive fields) are joined on `roi_id`;
  * time-series arrays are stacked in the order of the ROI segmentation ids;
  * only ROIs with a cell-type assignment are kept (as in the published table).
Columns that are not stored in the NWB export (e.g. `*_pp_trace`, natural-movie columns) are left empty.

Usage:
    python scripts/make_dev_subset.py <dataset_dir> <out.parquet> [field.nwb ...]
"""
from __future__ import annotations

import sys
from pathlib import Path

import h5py
import numpy as np
import pandas as pd


def _s(x):
    if isinstance(x, bytes):
        return x.decode()
    if isinstance(x, np.ndarray) and x.shape == ():
        return _s(x[()])
    return x


def _ts(cond, name):
    """Return (data, timestamps) of a TimeSeries group or (None, None)."""
    if name not in cond:
        return None, None
    g = cond[name]
    data = g["data"]
    ts = g["timestamps"][:] if "timestamps" in g else None
    return data, ts


def read_field(path: Path, dataset_dir: Path) -> pd.DataFrame | None:
    rel = path.relative_to(dataset_dir)
    session, experiment, fname = rel.parts[-3:]
    _, experimenter_a, experimenter_b, date = session.split("_", 3)
    experimenter = f"{experimenter_a}_{experimenter_b}"
    _, exp_num, region = experiment.split("_", 2)
    field = fname.replace("field_", "").replace(".nwb", "")

    with h5py.File(path, "r") as f:
        conds = [k for k in f["processing"].keys() if k.startswith("Condition_")]
        if not conds:
            return None
        cond_name = conds[0]
        cond = f["processing"][cond_name]
        if "cell_types" not in cond:
            return None
        seg = f["processing/rois/ImageSegmentation/ROI masks"]
        seg_ids = [int(x) for x in seg["id"][:]]
        ts_idx = {rid: i for i, rid in enumerate(seg_ids)}
        roi_size = dict(zip(seg_ids, seg["roi_sizes_um2"][:]))
        nx = dict(zip(seg_ids, seg["nxpix"][:]))
        ny = dict(zip(seg_ids, seg["nypix"][:]))
        sp = f.get("processing/spatial/spatial_locations")
        spatial = {int(r): i for i, r in enumerate(sp["roi_id"][:])} if sp is not None else {}
        gen = f["general"]
        md = gen["experiment_metadata"]
        subj = gen["subject"]
        pixel = float(gen["optophysiology/ImagingPlane/grid_spacing"][0])

        ct = cond["cell_types"]
        roi_ids = [int(r) for r in ct["roi_id"][:]]
        rows = []
        for i, rid in enumerate(roi_ids):
            r = dict(
                experimenter=experimenter, date=pd.Timestamp(date).date(), exp_num=int(exp_num), field=field,
                region=region, roi_id=rid, genline=_s(subj["genotype"][()]), animgender=_s(subj["sex"][()]),
                eye=_s(md["eye"][()]), setupid=_s(md["setup_id"][()]),
                prepwmorient=int(_s(md["preparation_orientation"][()])), nxpix=int(nx[rid]), nypix=int(ny[rid]),
                pixel_size_um=pixel, roi_size_um2=float(roi_size[rid]), age=int(_s(subj["age"][()])),
                cond1=cond_name.replace("Condition_", ""),
            )
            j = spatial.get(rid)
            for k in ["ventral_dorsal_pos_um", "temporal_nasal_pos_um", "field_ventral_dorsal_pos_um",
                      "field_temporal_nasal_pos_um"]:
                r[k] = float(sp[k][j]) if j is not None else np.nan
            r["cluster_id"] = float(ct["cluster_id"][i])
            r["group_id"] = float(ct["group_id"][i])
            r["supergroup"] = _s(ct["supergroup"][i])
            for k in ["prob_cluster", "prob_group", "prob_supergroup", "prob_class"]:
                r[k] = float(ct[k][i])
            r["probs_per_cluster"] = ct["probs_per_cluster"][i].tolist()
            rows.append(r)
        df = pd.DataFrame(rows)

        def feat_table(tab_name, prefix_strip=""):
            if tab_name not in cond:
                return
            t = cond[tab_name]
            ids = [int(x) for x in t["roi_id"][:]]
            pos = {rid: k for k, rid in enumerate(ids)}
            for col in t.keys():
                if col in ("id", "roi_id", "roi_table_link", "condition"):
                    continue
                ds = t[col]
                if ds.ndim != 1:
                    continue
                vals = ds[:]
                df[col] = [float(vals[pos[rid]]) if rid in pos else np.nan for rid in df.roi_id]

        for tname in ["chirp_features", "movingbar_features", "chirpInt_features", "csl_features",
                      "spots_features", "blue_features", "green_features", "noise_features",
                      "shifty_noise_features"]:
            feat_table(tname)

        # repeated stimuli: snippets / averages / triggers / raw traces
        for stim, nwb_stim in [("chirp", "chirp"), ("bar", "movingbar"), ("chirpInt", "chirpInt"),
                               ("csl", "csl"), ("spots", "spots")]:
            sn, sn_ts = _ts(cond, f"{nwb_stim}_snippets")
            if sn is None:
                continue
            snd = sn[:]
            t0 = cond[f"{nwb_stim}_snippets_t0"]["snippets_t0_array"][0]  # (n_pres, n_rois)
            tt = cond[f"{nwb_stim}_triggertimes_snippets"]["data"][:]  # (n_trig, n_rois, n_pres)
            raw, raw_ts = _ts(cond, f"{nwb_stim}_raw_traces")
            rawd = raw[:] if raw is not None else None
            avg60, avg60_ts = _ts(cond, f"{nwb_stim}_60Hz_average")
            avg8, avg8_ts = _ts(cond, f"{nwb_stim}_8Hz_average")
            a60 = avg60[:] if avg60 is not None else None
            a8 = avg8[:] if avg8 is not None else None
            cols = {k: [] for k in ["snippets", "snippets_t0", "snippets_dt", "triggertimes_snippets", "trace",
                                    "trace_t0", "trace_dt", "60Hz_average_norm", "60Hz_average_dt",
                                    "8Hz_average_norm", "8Hz_average_dt"]}
            for rid in df.roi_id:
                c = ts_idx[rid]
                cols["snippets"].append(snd[:, c, :].astype(float).tolist())
                cols["snippets_t0"].append(t0[:, c].astype(float).tolist())
                cols["snippets_dt"].append(float(np.round(sn_ts[1] - sn_ts[0], 3)))
                cols["triggertimes_snippets"].append(tt[:, c, :].astype(float).tolist())
                if rawd is not None:
                    cols["trace"].append(rawd[:, c].astype(float).tolist())
                    cols["trace_t0"].append(float(raw_ts[0]))
                    cols["trace_dt"].append(float(np.round(raw_ts[1] - raw_ts[0], 3)))
                else:
                    cols["trace"].append(None); cols["trace_t0"].append(np.nan); cols["trace_dt"].append(np.nan)
                for key, arr, tsx in [("60Hz", a60, avg60_ts), ("8Hz", a8, avg8_ts)]:
                    if arr is not None:
                        cols[f"{key}_average_norm"].append(arr[:, c].astype(float).tolist())
                        cols[f"{key}_average_dt"].append(float(tsx[1] - tsx[0]))
                    else:
                        cols[f"{key}_average_norm"].append(None); cols[f"{key}_average_dt"].append(np.nan)
            for k, v in cols.items():
                if stim == "bar" and ("average" in k):
                    continue  # the published table has no bar averages
                df[f"{stim}_{k}"] = v

        # colour centre-surround STAs
        for c_ in ["blue", "green"]:
            if f"{c_}_sta" not in cond:
                continue
            sta = cond[f"{c_}_sta"]
            ids = [int(x) for x in sta["roi_id"][:]]
            pos = {rid: k for k, rid in enumerate(ids)}
            rf = sta["rf"][:]
            rft = cond[f"{c_}_sta_rf_time"]["data"][:]
            df[f"{c_}_rf"] = [rf[pos[r]].astype(float).tolist() if r in pos else None for r in df.roi_id]
            df[f"{c_}_rf_time"] = [rft.astype(float).tolist() if r in pos else None for r in df.roi_id]
            df[f"{c_}_triggertimes"] = [cond[f"{c_}_triggertimes"]["data"][:].astype(float).tolist()] * len(df)

        # dense / shifty noise receptive fields
        for sn in ["noise", "shifty_noise"]:
            if f"{sn}_receptive_fields" not in cond:
                continue
            t = cond[f"{sn}_receptive_fields"]
            ids = [int(x) for x in t["roi_id"][:]]
            pos = {rid: k for k, rid in enumerate(ids)}
            rft = cond[f"{sn}_sta_rf_time"]["data"][:]

            def g(name, rid, as_list=False):
                if rid not in pos or name not in t:
                    return None if as_list else np.nan
                v = t[name][pos[rid]]
                return np.asarray(v).astype(float).tolist() if as_list else float(v)

            df[f"{sn}_srf"] = [g("srf", r, True) for r in df.roi_id]
            df[f"{sn}_trf"] = [g("trf", r, True) for r in df.roi_id]
            df[f"{sn}_rf_time"] = [rft.astype(float).tolist() if r in pos else None for r in df.roi_id]
            df[f"{sn}_trf_peak_idxs"] = [
                [int(x) for x in np.asarray(t["trf_peak_idxs"][pos[r]]) if np.isfinite(x)] if r in pos else None
                for r in df.roi_id]
            df[f"{sn}_rf_polarity"] = [g("polarity", r) for r in df.roi_id]
            for k in ["split_qidx", "rf_cdia_um", "center_index", "surround_index", "rf_gauss_qidx", "tRF_tRI",
                      "tRF_width", "tRF_lag", "relx_rf_roi_um", "rely_rf_roi_um"]:
                df[f"{sn}_{k}"] = [g(k, r) for r in df.roi_id]
            df[f"{sn}_srf_params"] = [
                {k: g(f"srf_{k}", r) for k in ["amplitude", "theta", "x_mean", "x_stddev", "y_mean", "y_stddev"]}
                if r in pos else None for r in df.roi_id]

        # stimulus export names (dev approximation: derived from the external stimulus reference)
        pres = f.get("stimulus/presentation")
        if pres is not None:
            for key in pres.keys():
                if key.endswith("_stimulus") and "external_file" in pres[key]:
                    ref = _s(pres[key]["external_file"][0]).rsplit("/", 1)[-1].replace("_stimulus", "")
                    if key.startswith("chirp_"):
                        df["chirp_stim_export_name"] = f"{ref}_movie_and_trigger.npz"
                    if key.startswith("movingbar_"):
                        df["bar_stim_export_name"] = f"{ref}_movie_and_trigger.npz"
        df["mc_n_presentations"] = 0
    return df


def main(dataset_dir: str, out: str, files: list[str]):
    dataset_dir = Path(dataset_dir)
    paths = [Path(p) for p in files] if files else sorted(dataset_dir.glob("session_*/experiment_*/*.nwb"))
    dfs = []
    for p in paths:
        d = read_field(p, dataset_dir)
        if d is not None:
            print(f"{p.relative_to(dataset_dir)}: {len(d)} ROIs")
            dfs.append(d)
    df = pd.concat(dfs, ignore_index=True)
    df.to_parquet(out, index=False, row_group_size=200)
    print(df.shape, "->", out)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], sys.argv[3:])
