"""Unit tests of the scientific helpers (no data needed) and validation against the published table."""
import numpy as np
import pytest

from allgcl import labels, science


def test_taxonomy_matches_classifier():
    info = labels.BADEN_CLUSTER_INFO
    assert len(info) == 75
    assert sorted({g for _, _, g, _ in info}) == list(range(1, 47))
    assert len(labels.GROUP_NAMES) == 46
    # supergroup ranges of the display hierarchy agree with the classifier's cluster table
    for sg in labels.SUPERGROUPS:
        cls = {s for _, _, g, s in info if g in sg["groups"]}
        assert cls == set(sg["classifier"]), sg["label"]
    assert sum(len(sg["groups"]) for sg in labels.SUPERGROUPS) == 46
    assert labels.group_supergroup_key(24) == "slowon" and labels.group_supergroup_key(20) == "faston"


def test_group_colors_unique():
    c = labels.group_colors()
    assert len(c) == 46 and len(set(c.values())) == 46


def test_quality_index_formula():
    rng = np.random.default_rng(0)
    signal = np.sin(np.linspace(0, 6, 100))[:, None]
    perfect = np.repeat(signal, 5, axis=1)
    assert science.quality_index(perfect) == pytest.approx(1.0)
    noise = rng.normal(size=(100, 5))
    assert science.quality_index(noise) < 0.4


def _synthetic_bar(pref_deg: float, dsi_strength: float = 0.8, T: int = 33):
    t = np.arange(T)
    kernel = np.exp(-0.5 * ((t - 15) / 3) ** 2)
    order = science.BAR_DIR_ORDER_DEG
    amp = 1 + dsi_strength * np.cos(np.deg2rad(order - pref_deg))
    snip = np.zeros((T, 24))
    for trial in range(3):
        for k in range(8):
            snip[:, trial * 8 + k] = amp[k] * kernel
    return snip, kernel


@pytest.mark.parametrize("pref", [0, 45, 135, 225, 315])
def test_bar_direction_order_and_preferred_direction(pref):
    snip, kernel = _synthetic_bar(pref)
    tuning, k, avg = science.bar_tuning_and_kernel(snip)
    dsi, ang = science.vector_sum_index(tuning, 1)
    assert np.rad2deg(ang) % 360 == pytest.approx(pref, abs=1e-6)
    assert dsi > 0.3
    # kernel has the shape of the (baseline-subtracted) time course with positive peak
    assert np.argmax(k) == 15 and k.max() == pytest.approx(1.0)


def test_trial_direction_reshape_is_trial_major():
    snip = np.arange(24, dtype=float)[None, :].repeat(2, axis=0)
    x = science.bar_trial_direction_matrix(snip)
    assert x.shape == (2, 3, 8)
    assert x[0, 1, 0] == 8  # second trial, first direction


def test_relative_density_mask_and_ratio():
    xx, yy = science.kde_grid(2000, 51)
    rng = np.random.default_rng(1)
    x, y = rng.normal(0, 800, 2000), rng.normal(0, 800, 2000)
    all_ = science.kde_on_grid(x, y, xx, yy)
    same = science.relative_density(all_, all_, xx, yy)
    inside = np.sqrt(xx ** 2 + yy ** 2) <= 2000
    # identical to all_gcl_manuscript.density.normalize_density (epsilon = 1e-10 in units of 1/µm²)
    assert np.allclose(same[inside], (all_ / (all_ + 1e-10))[inside])
    assert np.all(same[inside] > 0.95)
    assert np.all(np.isnan(same[~inside]))


# ---------------------------------------------------------------------------------- data validation
def test_bar_preferred_direction_reproduces_table(store):
    """Direction ordering, SVD sign convention and Zar-corrected vector sums reproduce the published
    bar_pref_dir / bar_ds_index / bar_pref_or / bar_os_index (without using the stored values)."""
    df = store.cells
    rng = np.random.default_rng(0)
    cand = df.index[np.isfinite(df["bar_pref_dir"])].to_numpy()
    pick = rng.choice(cand, size=min(300, len(cand)), replace=False)
    for cid in pick:
        sn = store.detail(int(cid), "bar")["bar_snippets"]
        tun, _, _ = science.bar_tuning_and_kernel(sn)
        dsi, ang = science.vector_sum_index(tun, 1)
        osi, ori = science.vector_sum_index(tun, 2)
        assert np.rad2deg(abs(np.angle(np.exp(1j * (ang - df.at[cid, "bar_pref_dir"]))))) < 0.01, cid
        assert np.rad2deg(abs(np.angle(np.exp(2j * (ori - df.at[cid, "bar_pref_or"]))))) / 2 < 0.01, cid
        assert dsi == pytest.approx(df.at[cid, "bar_ds_index"], abs=1e-5)
        assert osi == pytest.approx(df.at[cid, "bar_os_index"], abs=1e-5)


def test_bar_population_arrays_use_published_sign(store):
    """Cached tuning curves peak where the published preferred direction points."""
    df = store.cells
    tun = store.arrays["bar_tuning"]
    ok = np.isfinite(df["bar_pref_dir"].to_numpy()) & np.all(np.isfinite(tun), axis=1)
    _, ang = science.vector_sum_index(tun[ok], 1)
    err = np.abs(np.angle(np.exp(1j * (ang - df["bar_pref_dir"].to_numpy()[ok]))))
    assert np.rad2deg(err).max() < 0.01


def test_quality_index_reproduces_table(store):
    """QI formula of the publication applied to the stored snippets reproduces chirp_qidx / bar_qidx."""
    df = store.cells
    for cid in np.linspace(0, len(df) - 1, 60).astype(int):
        sn = store.detail(int(cid), "chirp")["chirp_snippets"]
        if sn is not None and np.isfinite(df.at[cid, "chirp_qidx"]):
            assert science.quality_index(sn) == pytest.approx(df.at[cid, "chirp_qidx"], abs=1e-4)
        b = store.detail(int(cid), "bar")["bar_snippets"]
        if b is not None and np.isfinite(df.at[cid, "bar_qidx"]):
            x = science.bar_trial_direction_matrix(b)
            qi = max(science.quality_index(x[:, :, k]) for k in range(8))
            assert qi == pytest.approx(df.at[cid, "bar_qidx"], abs=1e-4)


def test_bar_snippet_offset(store):
    """The bar time course starts a fixed delay after each direction trigger (used to place the bar stimulus)."""
    from allgcl import stimuli as S
    res = S.bar_snippet_offset()
    if res is None:
        pytest.skip("no bar snippets in this cache")
    assert res["p5_s"] <= res["median_s"] <= res["p95_s"]
    assert 0 < res["median_s"] < 1.0
    assert res["n_cells"] > 0
