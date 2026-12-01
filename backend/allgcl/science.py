"""Scientific computations used by the explorer.

Everything here is either taken from, or validated against, the ALL-GCL reference code:
  * eulerlab/all-GCL-manuscript  (dataframe.filter_df, density.compute_normalized_kde_ratio, notebooks)
  * eulerlab/djimaging @ all-gcl-v0.1.0  (moving-bar direction analysis, as used for the published table)
  * eulerlab/QDSpy-stimuli-Documentation  (stimulus timing and direction order)

Derived quantities that are *not* columns of all_GCL_table.parquet are documented in DERIVED below and
shown in the "About" page of the website.
"""
from __future__ import annotations

import numpy as np

# ----------------------------------------------------------------------------------------------
# Constants taken from the stimulus scripts / publication
# ----------------------------------------------------------------------------------------------
#: Moving-bar directions in presentation order (QDSpy `DirList` in RGC_MovingBar.py and DS.py).
BAR_DIR_ORDER_DEG = np.array([0, 180, 45, 225, 90, 270, 135, 315])
BAR_DIRS_SORTED_DEG = np.sort(BAR_DIR_ORDER_DEG)
BAR_N_DIRS = 8

#: Quality thresholds (publication, Methods "Response quality"; manuscript `filter_df`).
QI_CHIRP_THRESHOLD = 0.35
QI_BAR_THRESHOLD = 0.6
FIELD_BAR_FRACTION = 1.0 / 3.0  # field responsive if > 1/3 of ROIs have QI_bar > 0.6 (bar_pres_qidx)
#: Receptive-field quality (manuscript `filter_df(rf_quality_filter=True)`).
RF_MAX_DIAMETER_UM = 600.0
RF_MIN_GAUSS_QIDX = 0.4
#: Classification confidence used for the "Resp.+Class." count of Fig. 2a (notebook uses prob_group > 0.3).
CLASS_CONFIDENCE_FIG2 = 0.3

DERIVED = {
    "bar_tuning": (
        "Direction tuning curve: first singular vector (direction component) of the trial-averaged "
        "time x direction moving-bar response matrix, directions sorted 0-315 deg, scaled to [0, 1] "
        "(Baden et al. 2016, as implemented in djimaging). The SVD sign follows the published table; with the "
        "Zar-corrected vector sum it reproduces bar_pref_dir, bar_ds_index, bar_pref_or and bar_os_index "
        "(checked on 15,877 cells: max. 4e-4 deg, 1.3e-6)."),
    "bar_kernel": (
        "Moving-bar time course: first singular vector (time component) of the same decomposition, first 32 "
        "samples (dt = 0.128 s), baseline-subtracted (mean of the first 7 samples) and normalised to max |x| = 1. "
        "Identical to the classifier input 'clf16_bar' stored in the NWB files (used for Fig. 3e) for all 478 "
        "cells checked in four recording fields."),
    "chirp_mean": (
        "Population chirp responses use chirp_8Hz_average_norm (trial average, baseline-subtracted, "
        "normalised to max |x| = 1, dt = 0.128 s). Group bands show mean +/- 1 SD across cells."),
    "retina_xy": (
        "Retinal maps use ventral_dorsal_pos_um (dorsal positive) and temporal_nasal_pos_um (nasal positive), "
        "relative to the optic disc, already expressed in anatomical retinal coordinates for both eyes. "
        "As in Fig. 4 of the publication the horizontal display axis is x = -temporal_nasal_pos_um, i.e. nasal "
        "left and temporal right."),
    "density": (
        "Relative density maps: Gaussian KDE (scipy gaussian_kde, bw_method = 1.0) of the selected group "
        "divided by the KDE of all selected cells, evaluated on a 51 x 51 grid within 2 mm of the optic disc "
        "and shown as log2 ratio clipped to [-1, 1] (= 50 % ... 200 %), exactly as in "
        "all_gcl_manuscript.density.compute_normalized_kde_ratio / Fig. 4."),
}


# ----------------------------------------------------------------------------------------------
# Moving bar
# ----------------------------------------------------------------------------------------------
def bar_trial_direction_matrix(snippets: np.ndarray) -> np.ndarray:
    """Reshape bar snippets (..., T, 24) into (..., T, n_trials, 8) in *presentation* order.

    Column j of `bar_snippets` is trial j // 8 and direction BAR_DIR_ORDER_DEG[j % 8]; snippets are stored
    in temporal order (cf. bar_triggertimes_snippets) and the QDSpy script loops over all eight directions
    per trial. Verified: this ordering reproduces the stored bar_pref_dir to < 1e-3 deg.
    """
    snippets = np.asarray(snippets, dtype=float)
    t, n = snippets.shape[-2:]
    if n % BAR_N_DIRS != 0:
        raise ValueError(f"expected a multiple of 8 bar snippets, got {n}")
    return snippets.reshape(*snippets.shape[:-1], n // BAR_N_DIRS, BAR_N_DIRS)


def bar_direction_means(snippets: np.ndarray) -> np.ndarray:
    """Trial-averaged responses per direction, directions sorted ascending: (..., T, 8)."""
    x = bar_trial_direction_matrix(snippets).mean(axis=-2)
    order = np.argsort(BAR_DIR_ORDER_DEG)
    return x[..., order]


def _bar_svd_sign(v: np.ndarray) -> np.ndarray:
    """Sign applied to the raw first singular vectors (numpy/LAPACK output).

    Keep the SVD output if most direction weights are positive (mean(sign v) > 0); otherwise flip it so
    that sum(v) >= 0. Determined empirically: together with `bar_svd` and `vector_sum_index` this
    reproduces bar_pref_dir, bar_ds_index, bar_pref_or and bar_os_index of the published table for all
    15,877 cells with moving-bar data among the first 16,384 rows (max. deviation 4e-4 deg / 1.3e-6).
    The rule depends on the arbitrary sign returned by LAPACK, so callers that know the published
    preferred direction should pass it to `bar_svd(ref_pref_dir=...)`, which makes the result independent
    of the linear-algebra backend.
    """
    mean_sign = np.mean(np.sign(v), axis=-1)
    return np.where(mean_sign > 0, 1.0, np.where(np.sum(v, axis=-1) >= 0, 1.0, -1.0))


def bar_svd(avg_sorted: np.ndarray, ref_pref_dir=None):
    """Rank-1 decomposition of (..., T, 8) direction-sorted averages (djimaging, Baden et al. 2016).

    Returns time component u (..., T) and direction component v (..., 8) with the sign convention of the
    published DS table (`_bar_svd_sign`). If `ref_pref_dir` (rad; scalar or (...,)) is given, the sign is
    chosen such that the preferred direction of v agrees with it wherever it is finite.
    """
    u_, _, vt = np.linalg.svd(avg_sorted, full_matrices=False)
    u = u_[..., :, 0]
    v = vt[..., 0, :]
    s = _bar_svd_sign(v)
    if ref_pref_dir is not None:
        ref = np.broadcast_to(np.asarray(ref_pref_dir, dtype=float), s.shape)
        w = v * s[..., None]
        w = w - w.min(axis=-1, keepdims=True)
        ang = np.angle(np.sum(w * np.exp(1j * np.deg2rad(BAR_DIRS_SORTED_DEG)), axis=-1))
        flip = np.isfinite(ref) & (np.abs(np.angle(np.exp(1j * (ang - np.nan_to_num(ref))))) > np.pi / 2)
        s = np.where(flip, -s, s)
    return u * s[..., None], v * s[..., None]


BAR_KERNEL_BASELINE_SAMPLES = 7


def bar_tuning_and_kernel(snippets: np.ndarray, n_kernel: int = 32, ref_pref_dir=None):
    """Direction tuning and time kernel from bar snippets. Works on (T, 24) or (N, T, 24).

    Tuning = direction component v shifted and scaled to [0, 1] (djimaging `get_time_dir_kernels`).
    Kernel = u[:32] - mean(u[:7]) (first second at the bar snippet rate), divided by max |.|.
    Both share the sign of `bar_svd`; pass the published `bar_pref_dir` as `ref_pref_dir` to fix it.
    """
    avg = bar_direction_means(snippets)
    u, v = bar_svd(avg, ref_pref_dir)
    tuning = v - v.min(axis=-1, keepdims=True)
    tmax = tuning.max(axis=-1, keepdims=True)
    tuning = np.divide(tuning, tmax, out=np.zeros_like(tuning), where=tmax > 0)
    k = u[..., :n_kernel] - np.mean(u[..., :BAR_KERNEL_BASELINE_SAMPLES], axis=-1, keepdims=True)
    kmax = np.max(np.abs(k), axis=-1, keepdims=True)
    k = np.divide(k, kmax, out=np.zeros_like(k), where=kmax > 0)
    return tuning, k, avg


def vector_sum_index(tuning: np.ndarray, per: int = 1, zar_correction: bool = True):
    """Vector-sum selectivity index and preferred angle (rad, in [0, 2pi/per)) on BAR_DIRS_SORTED_DEG.

    per=1: direction selectivity (DSi, preferred direction); per=2: orientation selectivity (OSi).
    As in djimaging, the index is multiplied by the correction for grouped angular data,
    c = d / (2 sin(d/2)) with bin spacing d = per * 45 deg (Zar 1999, eq. 26.16): 1.026 for DSi, 1.111 for OSi.
    """
    d = np.deg2rad(BAR_DIRS_SORTED_DEG)
    vs = np.sum(tuning * np.exp(1j * per * d), axis=-1)
    norm = np.sum(np.abs(tuning), axis=-1)
    idx = np.divide(np.abs(vs), norm, out=np.full(np.shape(norm), np.nan), where=norm > 0)
    if zar_correction:
        spacing = per * 2 * np.pi / BAR_N_DIRS
        idx = idx * spacing / (2 * np.sin(spacing / 2))
    ang = np.mod(np.angle(vs), 2 * np.pi) / per
    return idx, ang


# ----------------------------------------------------------------------------------------------
# Quality index (publication Methods)
# ----------------------------------------------------------------------------------------------
def quality_index(snippets: np.ndarray) -> float:
    """QI = Var_t[ mean_r C ] / mean_r[ Var_t C ] for a T x R response matrix C (Baden et al. 2016)."""
    c = np.asarray(snippets, dtype=float)
    return float(np.var(np.mean(c, axis=1)) / np.mean(np.var(c, axis=0)))


# ----------------------------------------------------------------------------------------------
# Topography (copied logic from all_gcl_manuscript/density.py, MIT licence)
# ----------------------------------------------------------------------------------------------
def kde_grid(r_max: float = 2000.0, grid_size: int = 51):
    xx, yy = np.meshgrid(np.linspace(-r_max, r_max, grid_size), np.linspace(-r_max, r_max, grid_size))
    return xx, yy


def kde_on_grid(x: np.ndarray, y: np.ndarray, xx: np.ndarray, yy: np.ndarray, bw_method: float = 1.0):
    from scipy.stats import gaussian_kde

    if len(x) < 3:
        return np.full(xx.shape, np.nan)
    kde = gaussian_kde(np.vstack([x, y]), bw_method=bw_method)
    return kde(np.vstack([xx.ravel(), yy.ravel()])).reshape(xx.shape)


def relative_density(dens_group: np.ndarray, dens_all: np.ndarray, xx, yy, r_max: float = 2000.0,
                     epsilon: float = 1e-10) -> np.ndarray:
    ratio = dens_group / (dens_all + epsilon)
    ratio[np.sqrt(xx ** 2 + yy ** 2) > r_max] = np.nan
    return ratio


# ----------------------------------------------------------------------------------------------
# Summary statistics helpers
# ----------------------------------------------------------------------------------------------
def mean_sd(arr: np.ndarray):
    """Column-wise mean and SD across rows, ignoring NaN rows. Returns (mean, sd, n)."""
    if arr.size == 0:
        return None, None, 0
    ok = ~np.all(np.isnan(arr), axis=1)
    a = arr[ok]
    if len(a) == 0:
        return None, None, 0
    with np.errstate(invalid="ignore"):
        return np.nanmean(a, axis=0), np.nanstd(a, axis=0), int(len(a))


def quantiles(arr: np.ndarray, qs=(0.1, 0.25, 0.5, 0.75, 0.9)):
    ok = ~np.all(np.isnan(arr), axis=1)
    if ok.sum() == 0:
        return None
    return np.nanquantile(arr[ok], qs, axis=0)
