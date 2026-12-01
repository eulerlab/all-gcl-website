"""Visual stimulus registry and previews.

Descriptions and parameters are taken from the publication (Methods, "Light stimulation"), the dataset
FIELDS_DESCRIPTION.md and the QDSpy scripts in eulerlab/QDSpy-stimuli-Documentation. Previews are computed
from the stimulus exports shipped with the dataset (`Stimuli/numpy/*_movie_and_trigger.npz`, 100 x 100 px,
10 µm per pixel, 60 Hz unless stated otherwise) and cached in `<cache>/stimuli/`.
"""
from __future__ import annotations

import base64
import gzip
import json
import os
import re
import struct
import threading
from pathlib import Path

import numpy as np

from .config import get_settings

DOCS = "https://github.com/eulerlab/QDSpy-stimuli-Documentation/tree/main/stimuli"

STIMULI: list[dict] = [
    dict(
        key="chirp", family="chirp", title="Full-field chirp", core=True, files={"any": "chirp1000_movie_and_trigger.npz",
                                                                                "800um": "chirp800_movie_and_trigger.npz"},
        doc=f"{DOCS}/Chirp", presence="has_chirp",
        summary="Full-field light steps followed by a frequency and a contrast modulation.",
        purpose=("Core 'fingerprinting' stimulus (Baden et al. 2016). Reveals response polarity (On/Off), kinetics "
                 "(transient/sustained), temporal frequency and contrast tuning; it is the main input of the "
                 "functional cell-type classifier."),
        parameters=[("Spot diameter", "1000 µm (some recordings 800 µm)"), ("Trials", "5"),
                    ("Sequence", "2 s dark · 3 s light step (100 %) · 3 s dark · 2 s at 50 % · 8 s frequency chirp "
                                 "0–8 Hz · 2 s at 50 % · 8 s contrast ramp 0–100 % at 2 Hz · 2 s at 50 % · 3 s dark"),
                    ("Duration per trial", "33 s"), ("Triggers per trial", "2 (stimulus onset at 0 s, end of the light step at 5 s)"),
                    ("Frame rate", "60 Hz")],
    ),
    dict(
        key="bar", family="bar", title="Moving bar", core=True,
        files={"1": "RGC_MovingBar_setup1_movie_and_trigger.npz", "3": "RGC_MovingBar_setup3_movie_and_trigger.npz"},
        alt_files={"1": "DS_setup1_movie_and_trigger.npz", "3": "DS_setup3_movie_and_trigger.npz"},
        doc=f"{DOCS}/MovingBar", presence="has_bar",
        summary="A bright bar moving along its long axis in eight directions.",
        purpose="Core stimulus to measure direction (DSi) and orientation (OSi) selectivity.",
        parameters=[("Bar", "300 × 1000 µm, 100 % on 0 % background"), ("Speed", "1 mm/s, 4 s per direction"),
                    ("Directions (script order)", "0°, 180°, 45°, 225°, 90°, 270°, 135°, 315°"),
                    ("Trials", "3 (all eight directions per trial)"), ("Triggers", "1 per direction"),
                    ("Orientation on the retina", "depends on setup and script version (see note)")],
        note=("The direction in which the bar moves on the retina differs between setups (and between the "
              "RGC_MovingBar and DS script versions). bar_pref_dir and bar_pref_or are given in the stimulus-script "
              "angle convention and are not corrected for setup geometry or eye."),
    ),
    dict(
        key="chirpInt", family="chirpInt", title="Interleaved local / global chirp", core=False,
        files={"any": "chirpInt_movie_and_trigger.npz"}, doc=f"{DOCS}/ChirpInterleaved", presence="has_chirpInt",
        summary="The chirp sequence shown alternately in a small and a large spot.",
        purpose="Probes how stimulus size (surround recruitment) changes chirp responses.",
        parameters=[("Spot diameters", "100 µm (local), then 1000 µm (global)"), ("Trials", "3 (local + global each)"),
                    ("Duration per trial", "2 × 33 s"), ("Triggers", "2 per chirp (4 per trial)")],
    ),
    dict(
        key="csl", family="csl", title="Local contrast saturation", core=False,
        files={"any": "csl_movie_and_trigger.npz"}, doc=f"{DOCS}/ContrastSaturationLocal", presence="has_csl",
        summary="A small central spot modulated sinusoidally at increasing contrast within a mean-grey surround.",
        purpose="Measures contrast-response saturation of the receptive-field centre.",
        parameters=[("Centre", "100 µm spot, 2 Hz sine"), ("Surround", "annulus to 1000 µm at 50 %"),
                    ("Contrasts", "10, 20, 40, 60, 80, 100 % (6 s each, preceded by 3 s at 50 %)"),
                    ("Trials", "3"), ("Duration per trial", "60 s")],
    ),
    dict(
        key="spots", family="spots", title="Spot size series", core=False, files={"any": "SpotsSize_movie_and_trigger.npz"},
        doc=f"{DOCS}/SpotsSize", presence="has_spots",
        summary="Bright spots of increasing diameter flashed on a dark background.",
        purpose="Area-response function: receptive-field size and surround suppression.",
        parameters=[("Diameters", "20, 40, 60, 80, 100, 150, 200, 300, 400, 500 µm"),
                    ("Timing", "1 s on, 2 s off"), ("Trials", "3"), ("Triggers", "1 per spot")],
        spot_diameters_um=[20, 40, 60, 80, 100, 150, 200, 300, 400, 500],
    ),
    dict(
        key="color", family="color", title="Chromatic centre–surround flicker", core=False,
        files={"blue": "blue_movie_and_trigger.npz", "green": "green_movie_and_trigger.npz"},
        doc=f"{DOCS}/CenterSurroundBlueOrGreen", presence="has_blue",
        summary="Independent binary flicker in a central spot and a surrounding annulus, for UV or green light.",
        purpose=("Temporal receptive fields of centre and surround for each cone-opsin channel (UV ≈385 nm, "
                 "'blue'; green ≈575 nm) by stimulus-triggered averaging."),
        parameters=[("Centre", "250 µm spot"), ("Surround", "annulus 250–700 µm"), ("Update rate", "5 Hz (binary)"),
                    ("Frames", "1500 (5 min); some recordings 900"), ("Triggers", "1 Hz"),
                    ("Colours", "presented separately with the UV and the green LED")],
    ),
    dict(
        key="noise", family="noise", title="Binary dense noise", core=False,
        files={"1": "noise_setup1_movie_and_trigger.npz", "3": "noise_setup3_movie_and_trigger.npz"},
        doc=f"{DOCS}/DenseNoiseAndShiftyNoise", presence="has_noise",
        summary="Random black/white checkerboard used to map spatio-temporal receptive fields.",
        purpose="Receptive-field mapping by reverse correlation (STA), split into spatial and temporal components.",
        parameters=[("Checkerboard", "20 × 15 checkers of 40 × 40 µm"), ("Update rate", "5 Hz"),
                    ("Frames", "1500 (5 min)"), ("Note", "pattern offset by half a checker in x and y")],
    ),
    dict(
        key="shifty_noise", family="noise", title="Shifted ('shifty') dense noise", core=False,
        files={"1": "shifty_setup1_movie_and_trigger.npz", "3": "shifty_setup3_movie_and_trigger.npz"},
        doc=f"{DOCS}/DenseNoiseAndShiftyNoise", presence="has_shifty_noise",
        summary="The same checkerboard, randomly displaced on a 10 µm grid (Pamplona et al. 2022).",
        purpose="Higher effective spatial resolution for receptive-field estimates.",
        parameters=[("Checkerboard", "40 µm checkers, jitter on a 10 µm grid"), ("Update rate", "5 Hz"),
                    ("Known issue", "the jitter is applied only during the last 3/4 of each frame (trigger low)")],
    ),
    dict(
        key="mc", family="mc", title="Natural movies (MouseCam)", core=False, files={},
        doc=f"{DOCS}/MouseCam", presence="has_mc",
        summary="UV/green natural movie clips recorded from a mouse's perspective (Qiu et al. 2021).",
        purpose="Responses to natural scenes; spike probabilities inferred with CASCADE are included.",
        parameters=[("Frame rate", "30 Hz"), ("Versions", "v1, v2, v2-new, v3 (see documentation)"),
                    ("Data", "preprocessed trace, CASCADE spike probability, triggers")],
    ),
]


def registry() -> list[dict]:
    return [{k: v for k, v in s.items() if k not in ("files", "alt_files")} | {
        "files": list(s.get("files", {}).values())} for s in STIMULI]


def _npz(name: str):
    p = get_settings().stimuli_dir / name
    if not p.exists():
        return None
    return np.load(p)


def _rising(trigger: np.ndarray) -> np.ndarray:
    idx = np.nonzero(trigger)[0]
    if len(idx) == 0:
        return idx
    return idx[np.r_[True, np.diff(idx) > 1]]


def _b64(a: np.ndarray) -> str:
    return base64.b64encode(np.ascontiguousarray(a).tobytes()).decode()


def _center_trace(d, step: int = 1):
    s = d["stimulus"]
    c = s[:, s.shape[1] // 2, s.shape[2] // 2]
    if c.ndim == 2:
        c = c.max(axis=1)
    t = d["time"].astype(float)
    trig = t[_rising(d["trigger"])]
    return dict(t=t[::step].round(4).tolist(), intensity=(c[::step] / 255.0).round(4).tolist(),
                triggers=trig.round(4).tolist())


def _bar_motion(d):
    """Measured bar motion per direction segment from the exported movie (image coordinates)."""
    s = d["stimulus"].astype(np.float32)
    t = d["time"].astype(float)
    trig = _rising(d["trigger"])
    h, w = s.shape[1:3]
    yy, xx = np.mgrid[0:h, 0:w]
    out = []
    for k, i0 in enumerate(trig):
        i1 = trig[k + 1] if k + 1 < len(trig) else len(t)
        frames = s[i0:i1]
        lum = frames.reshape(len(frames), -1).sum(1)
        ok = np.nonzero(lum > 0.02 * lum.max())[0] if lum.max() > 0 else []
        if len(ok) < 2:
            out.append(None)
            continue
        a, b = frames[ok[0] + 1], frames[ok[-1] - 1]
        ca = np.array([(a * xx).sum() / a.sum(), (a * yy).sum() / a.sum()])
        cb = np.array([(b * xx).sum() / b.sum(), (b * yy).sum() / b.sum()])
        v = cb - ca
        # angle in image coordinates: x to the right ("left->right"), y downwards ("front->back")
        out.append(dict(dx=float(v[0]), dy=float(v[1])))
    return out


def bar_snippet_offset() -> dict | None:
    """Start of the moving-bar snippets relative to their direction trigger, over all cells of the cache.

    Per cell: mean over its snippets of (bar_snippets_t0 - bar_triggertimes_snippets); returned are the median,
    5th and 95th percentile across cells (s). Used to place the bar stimulus on the time axis of the bar time
    course (bar_kernel), whose first sample is the first snippet sample.
    """
    import pyarrow.parquet as pq

    from .store import get_store
    s = get_store()
    d0, d1 = s.cache_dir / "detail" / "bar_snippets_t0", s.cache_dir / "detail" / "bar_triggertimes_snippets"
    per_cell: list[float] = []
    for p0 in sorted(d0.glob("part-*.parquet")):
        p1 = d1 / p0.name
        if not p1.exists():
            continue
        a = pq.read_table(p0, columns=["v"]).column("v").combine_chunks()
        b = pq.read_table(p1, columns=["v"]).column("v").combine_chunks()
        oa, ob = a.offsets.to_numpy(), b.offsets.to_numpy()
        va = a.values.to_numpy(zero_copy_only=False).astype(np.float64)
        vb = b.values.to_numpy(zero_copy_only=False).astype(np.float64)
        ok = (a.is_valid().to_numpy(zero_copy_only=False) & b.is_valid().to_numpy(zero_copy_only=False)
              & (np.diff(oa) == np.diff(ob)) & (np.diff(oa) > 0))
        for i in np.nonzero(ok)[0]:
            dif = va[oa[i]:oa[i + 1]] - vb[ob[i]:ob[i + 1]]
            if np.isfinite(dif).any():
                per_cell.append(float(np.nanmean(dif)))
    if not per_cell:
        return None
    x = np.array(per_cell)
    return dict(median_s=round(float(np.median(x)), 4), p5_s=round(float(np.percentile(x, 5)), 4),
                p95_s=round(float(np.percentile(x, 95)), 4), n_cells=len(x),
                definition="per cell: mean(bar_snippets_t0 - bar_triggertimes_snippets); median across cells")


def preview(key: str) -> dict:
    """JSON-serialisable preview for one stimulus (cached on disk)."""
    st = get_settings()
    cache = st.cache_dir / "stimuli"
    cache.mkdir(parents=True, exist_ok=True)
    cp = cache / f"{key}.json"
    if cp.exists():
        out = json.loads(cp.read_text())
        if key == "bar" and out.get("available") and "snippet_offset" not in out:  # previews cached before v5.1
            out["snippet_offset"] = bar_snippet_offset()
            cp.write_text(json.dumps(out))
        return out
    spec = next(s for s in STIMULI if s["key"] == key)
    out: dict = dict(key=key, available=False)
    files = spec.get("files", {})
    if key in ("chirp", "chirpInt", "csl", "spots"):
        d = _npz(files["any"])
        if d is not None:
            out.update(available=True, source=files["any"], center=_center_trace(d, step=1 if key != "spots" else 2))
            s = d["stimulus"]
            if key == "spots":
                trig = _rising(d["trigger"])
                frames = [s[i + 10] for i in trig]  # a frame during each spot
                out["frames"] = dict(n=len(frames), h=s.shape[1], w=s.shape[2],
                                     data=_b64(np.stack(frames).astype(np.uint8)))
            elif key == "chirpInt":
                trig = _rising(d["trigger"])
                out["frames"] = dict(n=2, h=s.shape[1], w=s.shape[2],
                                     data=_b64(np.stack([s[trig[0] + 150], s[trig[2] + 150]]).astype(np.uint8)))
            elif key == "csl":
                i = _rising(d["trigger"])[1] + 200
                out["frames"] = dict(n=1, h=s.shape[1], w=s.shape[2], data=_b64(s[i:i + 1].astype(np.uint8)))
            else:
                trig = _rising(d["trigger"])
                out["frames"] = dict(n=1, h=s.shape[1], w=s.shape[2], data=_b64(s[trig[0] + 150:trig[0] + 151]))
    elif key == "bar":
        out["setups"] = {}
        out["motion_by_file"] = {}
        for name in list(spec.get("alt_files", {}).values()):
            d = _npz(name)
            if d is not None:
                out["motion_by_file"][name] = _bar_motion(d)
        for setup, name in files.items():
            d = _npz(name)
            if d is None:
                continue
            s = d["stimulus"]
            trig = _rising(d["trigger"])
            # 8 directions x 12 frames, 50 x 50 px (2 x 2 block mean), sampled across each 4 s sweep
            frames = []
            for i0 in trig:
                for j in np.linspace(0, 240, 12).astype(int):
                    f = s[min(i0 + j, len(s) - 1)].astype(np.float32)
                    frames.append(f.reshape(50, 2, 50, 2).mean((1, 3)))
            out["motion_by_file"][name] = _bar_motion(d)
            out["setups"][setup] = dict(
                source=name, motion=out["motion_by_file"][name],
                frames=dict(n=len(frames), h=50, w=50, per_direction=12,
                            data=_b64(np.stack(frames).round().astype(np.uint8))),
                center=_center_trace(d, step=2))
            out["available"] = True
        out["script_order_deg"] = [0, 180, 45, 225, 90, 270, 135, 315]
        if out["available"]:
            out["snippet_offset"] = bar_snippet_offset()
    elif key in ("noise", "shifty_noise"):
        out["setups"] = {}
        for setup, name in files.items():
            d = _npz(name)
            if d is None:
                continue
            s = d["stimulus"]
            trig = _rising(d["trigger"])
            fr = np.stack([s[i] for i in trig[:16]])
            out["setups"][setup] = dict(source=name, frames=dict(n=len(fr), h=s.shape[1], w=s.shape[2],
                                                                 data=_b64(fr.astype(np.uint8))),
                                        frame_rate_hz=5, n_frames=int(len(trig)))
            out["available"] = True
    elif key == "color":
        out["channels"] = {}
        for ch, name in files.items():
            d = _npz(name)
            if d is None:
                continue
            s = d["stimulus"]
            t = d["time"].astype(float)
            cy, cx = s.shape[1] // 2, s.shape[2] // 2
            centre = s[:, cy, cx].max(axis=-1) / 255.0
            # surround annulus (inner radius 125 µm, outer 350 µm; 10 µm px) -> sample at r = 25 px, lower half
            ys, xs = cy + 25, cx
            surround = s[:, ys, xs].max(axis=-1) / 255.0
            n = min(len(t), 150)  # first 30 s
            out["channels"][ch] = dict(source=name, t=t[:n].round(3).tolist(), centre=centre[:n].round(3).tolist(),
                                       surround=surround[:n].round(3).tolist(),
                                       frame=dict(n=1, h=s.shape[1], w=s.shape[2],
                                                  data=_b64(s[1].max(axis=-1).astype(np.uint8))))
            out["available"] = True
    cp.write_text(json.dumps(out))
    return out


# ----------------------------------------------------------------------------------------------
# Stimulus movies for the synchronised stimulus/response player
# ----------------------------------------------------------------------------------------------
#: Seconds after the first trigger that are exported for the player (None: the whole file).
MOVIE_MAX_S = {"chirp": None, "chirpInt": None, "csl": None, "spots": None, "bar": None,
               "noise": 60.0, "shifty_noise": 60.0, "color": 60.0}
#: Channel layout of the colour exports, established from blue_/green_movie_and_trigger.npz (UV in channel 2,
#: green in channel 1, channel 0 unused) -- the same layout is assumed for the MouseCam reference movies.
CHANNEL_NAMES = {0: "red", 1: "green", 2: "uv"}
_lock = threading.Lock()


def _movie_sources(key: str) -> dict[str, str]:
    """variant -> stimulus file; the DS versions of the moving bar are available as variants 'DS_1' / 'DS_3'."""
    spec = next((x for x in STIMULI if x["key"] == key), None)
    if not spec or key not in MOVIE_MAX_S:
        return {}
    out = dict(spec.get("files", {}))
    out.update({f"DS_{k}": v for k, v in spec.get("alt_files", {}).items()})
    return out


def movie_variants(key: str) -> list[str]:
    return list(_movie_sources(key))


def movie_variant_for_file(key: str, stim_file: str | None) -> str | None:
    """Movie variant that corresponds to a recorded stimulus export name (e.g. bar_stim_export_name)."""
    if not isinstance(stim_file, str) or not stim_file:
        return None
    for v, name in _movie_sources(key).items():
        if name.replace("_movie_and_trigger.npz", "") in stim_file:
            return v
    return None


def _atomic_write(path: Path, data: bytes):
    tmp = path.with_name(path.name + f".{os.getpid()}.tmp")
    tmp.write_bytes(data)
    os.replace(tmp, path)


def _pack(header: dict, frames: np.ndarray, level: int = 6) -> bytes:
    hb = json.dumps(header, separators=(",", ":")).encode()
    return gzip.compress(struct.pack("<I", len(hb)) + hb + np.ascontiguousarray(frames, dtype=np.uint8).tobytes(),
                         compresslevel=level)


def movie_file(key: str, variant: str) -> Path | None:
    """Gzipped binary movie: uint32 header length, JSON header, unique frames (uint8, n x h x w x c).

    Times are relative to the first trigger of the exported stimulus file. Consecutive identical frames are
    stored once; `index[i]` gives the unique frame shown from `times[i]` on.
    """
    if key not in MOVIE_MAX_S:
        return None
    name = _movie_sources(key).get(variant)
    if not name:
        return None
    out = get_settings().cache_dir / "stimuli" / f"movie_{key}_{variant}.bin.gz"
    if out.exists():
        return out
    d = _npz(name)
    if d is None:
        return None
    s = d["stimulus"]
    t = d["time"].astype(float)
    trig = _rising(d["trigger"])
    if not len(trig):
        return None
    t_first = float(t[trig[0]])
    rel = t - t_first
    max_s = MOVIE_MAX_S[key]
    keep = rel >= -2.0
    if max_s is not None:
        keep &= rel <= max_s
    frames = s[keep]
    colour = "gray"
    if frames.ndim == 4:
        used = [c for c in range(frames.shape[-1]) if frames[..., c].any()]
        if len(used) == 1:
            colour = CHANNEL_NAMES.get(used[0], "gray")
            frames = frames[..., used[0]]
        else:
            frames = frames.max(axis=-1)
    flat = frames.reshape(len(frames), -1)
    change = np.r_[True, np.any(flat[1:] != flat[:-1], axis=1)]
    uniq = frames[change]
    index = np.cumsum(change) - 1
    pixel = float(d["pixel_size_um"]) if "pixel_size_um" in d.files else 10.0
    header = dict(key=key, variant=variant, source=name, h=int(s.shape[1]), w=int(s.shape[2]), c=1, colour=colour,
                  pixel_um=pixel, n_unique=int(len(uniq)), times=np.round(rel[keep], 4).tolist(),
                  index=index.astype(int).tolist(), triggers=np.round(t[trig] - t_first, 4).tolist(),
                  max_s=max_s, total_s=float(rel[-1]))
    out.parent.mkdir(parents=True, exist_ok=True)
    _atomic_write(out, _pack(header, uniq))
    return out


# MouseCam natural movies --------------------------------------------------------------------------
_MC_RE = re.compile(r"^(MC[0-9A-Za-z]*)_seq(\d+)_(left|right)\.npz$")
MC_CHUNK = 300  # frames (10 s at 30 Hz)
_mc_open: dict[str, tuple] = {}


def mc_ref_name(seq_file: str) -> str | None:
    m = _MC_RE.match(seq_file or "")
    return f"{m.group(1)}_ref_{m.group(3)}.npz" if m else None


def _mc_ref(ref: str):
    """Memory-mapped (N, h, w, 2) uint8 array [green, UV] of a reference movie (converted once from the npz)."""
    cdir = get_settings().cache_dir / "stimuli" / "mc"
    npy = cdir / ref.replace(".npz", ".npy")
    means = cdir / ref.replace(".npz", "_means.npy")
    with _lock:
        if not npy.exists():
            p = get_settings().stimuli_dir / ref
            if not p.exists():
                return None, None, None
            cdir.mkdir(parents=True, exist_ok=True)
            z = np.load(p)
            st = z["stimulus"]
            arr = np.ascontiguousarray(st[..., 1:3])  # channel 1 = green, channel 2 = UV (see CHANNEL_NAMES)
            tmp = npy.with_name(npy.stem + f".{os.getpid()}.tmp.npy")
            np.save(tmp, arr)
            os.replace(tmp, npy)
            np.save(means, arr.reshape(len(arr), -1, 2).mean(axis=1).astype(np.float32))
            info = dict(framerate=float(z["framerate"]), pixel_um=float(z["pixel_size"]),
                        n_test_frames=int(z["n_test_frames"]))
            (cdir / ref.replace(".npz", ".json")).write_text(json.dumps(info))
    if ref not in _mc_open:
        info = json.loads((cdir / ref.replace(".npz", ".json")).read_text())
        _mc_open[ref] = (np.load(npy, mmap_mode="r"), np.load(means), info)
    return _mc_open[ref]


def mc_available(seq_file: str) -> bool:
    ref = mc_ref_name(seq_file)
    d = get_settings().stimuli_dir
    return bool(ref) and (d / seq_file).exists() and (d / ref).exists()


def mc_meta(seq_file: str) -> dict | None:
    ref = mc_ref_name(seq_file)
    if ref is None:
        return None
    cp = get_settings().cache_dir / "stimuli" / "mc" / (seq_file.replace(".npz", "_meta.json"))
    if cp.exists():
        return json.loads(cp.read_text())
    sp = get_settings().stimuli_dir / seq_file
    if not sp.exists():
        return None
    arr, means, info = _mc_ref(ref)
    if arr is None:
        return None
    z = np.load(sp)
    fi = z["frame_indices"].astype(int)
    tt = z["time"].astype(float)
    trig = np.nonzero(z["trigger"])[0]
    test = z["is_test_set"].astype(bool)
    edges = np.flatnonzero(np.diff(np.r_[0, test.astype(int), 0]))
    segs = [[round(float(tt[a]), 3), round(float(tt[min(b, len(tt) - 1)]), 3)] for a, b in zip(edges[::2], edges[1::2])]
    m = means[fi]
    out = dict(seq=seq_file, ref=ref, n=int(len(fi)), fps=float(z["framerate"]), t0=float(tt[0]),
               h=int(arr.shape[1]), w=int(arr.shape[2]), channels=["green", "uv"], pixel_um=info["pixel_um"],
               triggers=np.round(tt[trig], 4).tolist(), test_segments=segs, chunk=MC_CHUNK,
               lum_green=np.round(m[:, 0], 1).tolist(), lum_uv=np.round(m[:, 1], 1).tolist())
    cp.write_text(json.dumps(out))
    return out


def mc_frames(seq_file: str, start: int, n: int) -> bytes | None:
    """gzip(uint8 frames (n, h, w, 2) [green, UV]) for presentation frames start..start+n of a sequence."""
    ref = mc_ref_name(seq_file)
    sp = get_settings().stimuli_dir / seq_file
    if ref is None or not sp.exists():
        return None
    arr, _, _ = _mc_ref(ref)
    if arr is None:
        return None
    fi = np.load(sp)["frame_indices"].astype(int)
    idx = fi[max(0, start):max(0, start) + max(0, min(n, 3 * MC_CHUNK))]
    return gzip.compress(np.ascontiguousarray(arr[idx]).tobytes(), compresslevel=1)
