"""Optional access to the per-field NWB files (only used for the single-cell view).

Provides (i) the time-averaged recording field with the ROI segmentation and (ii) raw fluorescence traces
of a whole presentation. Mapping rules follow all_gcl_manuscript/read_nwb_table.py: per-ROI time series are
stacked in the order of the ROI-segmentation ids. Every request cross-checks one scalar (ROI area) against
the published table and reports a mismatch instead of silently showing data of a different ROI.
"""
from __future__ import annotations

from pathlib import Path

import numpy as np

from .config import get_settings

NWB_STIM = {"chirp": "chirp", "bar": "movingbar", "chirpInt": "chirpInt", "csl": "csl", "spots": "spots",
            "blue": "blue", "green": "green", "noise": "noise", "shifty_noise": "shifty_noise"}


def nwb_path(relpath: str) -> Path:
    return get_settings().dataset_dir / relpath


def available(relpath: str) -> bool:
    return nwb_path(relpath).exists()


def _h5():
    import h5py  # optional dependency
    return h5py


def field_image(relpath: str, field_key: str) -> dict | None:
    p = nwb_path(relpath)
    if not p.exists():
        return None
    cache = get_settings().cache_dir / "fields"
    cache.mkdir(parents=True, exist_ok=True)
    cp = cache / f"{field_key}.npz"
    if cp.exists():
        z = np.load(cp)
        return dict(image=z["image"], labels=z["labels"], pixel_um=float(z["pixel_um"]), source=str(z["source"]))
    h5py = _h5()
    with h5py.File(p, "r") as f:
        acq = f.get("acquisition")
        series = [k for k in acq.keys()] if acq is not None else []
        pick = next((k for k in series if "_chirp_" in k), series[0] if series else None)
        img = None
        if pick is not None:
            data = acq[pick]["data"]
            step = max(1, data.shape[0] // 400)
            img = data[::step].astype(np.float32).mean(axis=0)
        seg = f["processing/rois/ImageSegmentation/ROI masks"]
        masks = seg["image_mask"][:]
        ids = seg["id"][:]
        labels = np.zeros(masks.shape[1:], dtype=np.int32)
        for rid, m in zip(ids, masks):
            labels[m] = int(rid)
        pixel = float(f["general/optophysiology/ImagingPlane/grid_spacing"][0])
        if img is None:
            img = np.zeros(masks.shape[1:], np.float32)
    lo, hi = np.percentile(img, [1, 99.7])
    img8 = np.clip((img - lo) / max(hi - lo, 1e-9) * 255, 0, 255).astype(np.uint8)
    np.savez_compressed(cp, image=img8, labels=labels, pixel_um=pixel, source=pick or "")
    return dict(image=img8, labels=labels, pixel_um=pixel, source=pick or "")


def raw_trace(relpath: str, roi_id: int, stim: str, expected_area: float | None = None) -> dict | None:
    """Raw fluorescence trace of one ROI for one stimulus presentation (+ consistency check)."""
    p = nwb_path(relpath)
    if not p.exists() or stim not in NWB_STIM:
        return None
    h5py = _h5()
    name = NWB_STIM[stim]
    with h5py.File(p, "r") as f:
        conds = [k for k in f["processing"].keys() if k.startswith("Condition_")]
        if not conds:
            return None
        cond = f["processing"][conds[0]]
        key = f"{name}_raw_traces"
        if key not in cond:
            return None
        seg = f["processing/rois/ImageSegmentation/ROI masks"]
        ids = [int(x) for x in seg["id"][:]]
        if roi_id not in ids:
            return None
        col = ids.index(roi_id)
        area = float(seg["roi_sizes_um2"][col])
        ts = cond[key]["timestamps"][:]
        tr = cond[key]["data"][:, col]
        trig = None
        for tk in (f"{name}_triggertimes_snippets", f"{name}_triggertimes"):
            if tk in cond:
                d = cond[tk]["data"]
                trig = (d[:, col, :].ravel() if d.ndim == 3 else d[:]).astype(float)
                break
    ok = expected_area is None or abs(area - expected_area) < 1e-3 * max(1.0, abs(expected_area))
    return dict(t=ts.astype(float), trace=tr.astype(float), triggers=np.sort(trig) if trig is not None else None,
                roi_area_um2=area, consistent=bool(ok), source=f"{relpath}:{conds[0]}/{key}")
