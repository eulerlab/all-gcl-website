"""Filter specification shared by all population endpoints.

The default (`quality="responsive"`) reproduces the response criterion of the publication and of
`all_gcl_manuscript.dataframe.filter_df(quality_filter=True)`:
    (QI_chirp > 0.35  OR  QI_bar > 0.6)  AND  bar_pres_qidx > 1/3   (field criterion)
All thresholds can be changed; `quality="all"` keeps every ROI of the published table.
"""
from __future__ import annotations

from typing import Literal

import numpy as np
import pandas as pd
from pydantic import BaseModel, Field

from . import science

# numeric columns that may be range-filtered from the UI (column -> label, unit)
RANGE_COLUMNS: dict[str, tuple[str, str]] = {
    "prob_group": ("Group confidence (prob_group)", ""),
    "prob_class": ("RGC/dAC class confidence", ""),
    "chirp_qidx": ("QI chirp", ""),
    "bar_qidx": ("QI moving bar", ""),
    "bar_ds_index": ("Direction selectivity (DSi)", ""),
    "bar_ds_pvalue": ("DSi p-value", ""),
    "bar_os_index": ("Orientation selectivity (OSi)", ""),
    "bar_os_pvalue": ("OSi p-value", ""),
    "chirp_on_off_index": ("On-Off index (OOi)", ""),
    "chirp_transience_index": ("Transience index (RTi)", ""),
    "roi_size_um2": ("ROI area", "µm²"),
    "age_valid": ("Age", "days"),
    "ventral_dorsal_pos_um": ("Ventral–dorsal position", "µm"),
    "temporal_nasal_pos_um": ("Temporal–nasal position", "µm"),
    "ecc_um": ("Distance from optic disc", "µm"),
    "noise_rf_cdia_um": ("Dense-noise RF diameter", "µm"),
    "shifty_noise_rf_cdia_um": ("Shifty-noise RF diameter", "µm"),
}

CATEGORICAL_COLUMNS = ["experimenter", "setupid", "eye", "region", "animgender", "genline", "session"]

STIMULI = ["chirp", "bar", "chirpInt", "csl", "spots", "blue", "green", "noise", "shifty_noise", "mc"]


class FilterSpec(BaseModel):
    quality: Literal["responsive", "all", "custom"] = "responsive"
    chirp_qi_min: float = science.QI_CHIRP_THRESHOLD
    bar_qi_min: float = science.QI_BAR_THRESHOLD
    quality_logic: Literal["or", "and", "chirp", "bar"] = "or"
    field_criterion: bool = True
    groups: list[int] | None = None
    supergroups: list[str] | None = None
    min_prob_group: float = 0.0
    categorical: dict[str, list[str]] = Field(default_factory=dict)
    ranges: dict[str, tuple[float | None, float | None]] = Field(default_factory=dict)
    stimuli: list[str] = Field(default_factory=list)  # all must be present
    require_location: bool = False
    rf_quality: bool = False
    fields: list[str] | None = None
    search: str | None = None


def quality_mask(df: pd.DataFrame, f: FilterSpec) -> np.ndarray:
    if f.quality == "all":
        return np.ones(len(df), bool)
    if f.quality == "responsive":
        return df["responsive"].to_numpy()
    c = (df["chirp_qidx"] > f.chirp_qi_min).to_numpy()
    b = (df["bar_qidx"] > f.bar_qi_min).to_numpy()
    m = {"or": c | b, "and": c & b, "chirp": c, "bar": b}[f.quality_logic]
    if f.field_criterion:
        m &= (df["bar_pres_qidx"] > science.FIELD_BAR_FRACTION).to_numpy()
    return m


def apply_filters(df: pd.DataFrame, f: FilterSpec, skip: set[str] | None = None) -> np.ndarray:
    """Boolean mask of cells passing `f`. `skip` lists filter keys to ignore (used for facet counts)."""
    skip = skip or set()
    m = np.ones(len(df), bool)
    if "quality" not in skip:
        m &= quality_mask(df, f)
    if f.groups and "groups" not in skip:
        m &= df["group_id_int"].isin(f.groups).to_numpy()
    if f.supergroups and "supergroups" not in skip:
        from .labels import SUPERGROUPS
        gids = [g for s in SUPERGROUPS if s["key"] in f.supergroups for g in s["groups"]]
        m &= df["group_id_int"].isin(gids).to_numpy()
    if f.min_prob_group > 0 and "min_prob_group" not in skip:
        m &= (df["prob_group"] >= f.min_prob_group).to_numpy()
    for col, vals in f.categorical.items():
        if col in skip or col not in df or not vals:
            continue
        m &= df[col].astype(str).isin([str(v) for v in vals]).to_numpy()
    for col, (lo, hi) in f.ranges.items():
        if col in skip or col not in df:
            continue
        v = df[col].to_numpy(dtype=float)
        mm = np.isfinite(v)
        if lo is not None:
            mm &= v >= lo
        if hi is not None:
            mm &= v <= hi
        m &= mm
    for s in f.stimuli:
        if f"has_{s}" in df and "stimuli" not in skip:
            m &= df[f"has_{s}"].to_numpy()
    if f.require_location and "require_location" not in skip:
        m &= df["has_location"].to_numpy()
    if f.rf_quality and "rf_quality" not in skip:
        m &= df["rf_good"].to_numpy()
    if f.fields and "fields" not in skip:
        m &= df["field_key"].isin(f.fields).to_numpy()
    if f.search and "search" not in skip:
        q = f.search.strip().lower()
        if q:
            m &= df["uid"].str.lower().str.contains(q, regex=False).to_numpy()
    return m
