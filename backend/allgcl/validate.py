"""Reproduce published dataset statistics from the explorer cache.

Reference values are the printed outputs of the manuscript notebooks (eulerlab/all-GCL-manuscript):
Fig2_dataset_overview.ipynb and FigS1_Visual_Stimuli.ipynb, run on all_GCL_table.parquet. The selection
logic below re-implements `all_gcl_manuscript.dataframe.filter_df` and the notebook code verbatim.

    uv run allgcl validate
"""
from __future__ import annotations

import numpy as np
import pandas as pd

REFERENCE = {
    "table rows": 82173,
    "Fig. 2a  # ROIs (Bl6, sex known)": 81331,
    "Fig. 2a  # ROIs + location": 69639,
    "Fig. 2a  # responsive": 50453,
    "Fig. 2a  # responsive + location": 43974,
    "Fig. 2a  # responsive + classified (prob_group > 0.3)": 41713,
    "Fig. 2a  # responsive + classified + location": 36700,
    "Fig. 2a  # responsive + good RF": 4099,
    "Fig. 2b  ROIs male": 39740,
    "Fig. 2b  ROIs female": 41591,
    "Fig. 2   scan fields": 784,
    "Fig. 2   eyes (retinas)": 227,
    "Fig. 2   eyes left": 115,
    "Fig. 2   eyes right": 112,
    "Fig. S1  natural movies (mc_n_presentations == 1)": 10911,
    "Fig. S1  CSL": 16579,
    "Fig. S1  blue centre-surround": 15251,
    "Fig. S1  dense noise": 8382,
    "Fig. S1  shifty noise": 8737,
    "Fig. S1  spots": 7008,
    "Fig. S1  interleaved chirp": 13986,
}


def _quality(df):
    return ((df.chirp_qidx > 0.35) | (df.bar_qidx > 0.6)) & (df.bar_pres_qidx > 1. / 3)


def _location(df):
    return df.field_temporal_nasal_pos_um.notnull() & df.field_ventral_dorsal_pos_um.notnull()


def _rf(df):
    k1 = df.noise_rf_cdia_um.notnull() & (df.noise_rf_cdia_um < 600) & (df.noise_rf_gauss_qidx > 0.4)
    k2 = df.shifty_noise_rf_cdia_um.notnull() & (df.shifty_noise_rf_cdia_um < 600) & (df.shifty_noise_rf_gauss_qidx > 0.4)
    return k1 | k2


def _stim_count(df: pd.DataFrame, stim: str) -> int:
    """FigS1 notebook: a cell has a stimulus if any numeric column containing the stimulus name is non-null."""
    cols = [c for c in df.columns if stim.lower() in c.lower() and pd.api.types.is_numeric_dtype(df[c])
            and not c.startswith("has_")]
    if stim == "noise":
        cols = [c for c in cols if "shifty_noise" not in c.lower()]
    return int(df[cols].notnull().any(axis=1).sum()) if cols else 0


def compute(df: pd.DataFrame) -> dict[str, int]:
    nf = df[(df.genline == "Bl6") & df.animgender.isin(["male", "female"])]
    q = df[_quality(df)]
    ql = df[_quality(df) & _location(df)]
    eyes = nf[["experimenter", "date", "exp_num", "eye"]].drop_duplicates()
    return {
        "table rows": len(df),
        "Fig. 2a  # ROIs (Bl6, sex known)": len(nf),
        "Fig. 2a  # ROIs + location": int(_location(df).sum()),
        "Fig. 2a  # responsive": len(q),
        "Fig. 2a  # responsive + location": len(ql),
        "Fig. 2a  # responsive + classified (prob_group > 0.3)": int((q.prob_group > 0.3).sum()),
        "Fig. 2a  # responsive + classified + location": int((ql.prob_group > 0.3).sum()),
        "Fig. 2a  # responsive + good RF": int((_quality(df) & _rf(df)).sum()),
        "Fig. 2b  ROIs male": int((nf.animgender == "male").sum()),
        "Fig. 2b  ROIs female": int((nf.animgender == "female").sum()),
        "Fig. 2   scan fields": len(nf[["experimenter", "date", "exp_num", "field"]].drop_duplicates()),
        "Fig. 2   eyes (retinas)": len(eyes),
        "Fig. 2   eyes left": int((eyes.eye == "left").sum()),
        "Fig. 2   eyes right": int((eyes.eye == "right").sum()),
        "Fig. S1  natural movies (mc_n_presentations == 1)": int((df.mc_n_presentations == 1).sum()) if "mc_n_presentations" in df else 0,
        "Fig. S1  CSL": _stim_count(df, "csl"),
        "Fig. S1  blue centre-surround": _stim_count(df, "blue"),
        "Fig. S1  dense noise": _stim_count(df, "noise"),
        "Fig. S1  shifty noise": _stim_count(df, "shifty_noise"),
        "Fig. S1  spots": _stim_count(df, "spots"),
        "Fig. S1  interleaved chirp": _stim_count(df, "chirpInt"),
    }


def report(df: pd.DataFrame) -> list[dict]:
    got = compute(df)
    return [dict(check=k, reference=REFERENCE[k], value=v, match=(v == REFERENCE[k])) for k, v in got.items()]


def main():
    from .store import get_store
    rows = report(get_store().cells)
    w = max(len(r["check"]) for r in rows)
    for r in rows:
        flag = "OK " if r["match"] else "DIFF"
        print(f"{flag}  {r['check']:<{w}}  explorer {r['value']:>7,}   publication {r['reference']:>7,}")
    n = sum(r["match"] for r in rows)
    print(f"\n{n}/{len(rows)} statistics identical to the manuscript notebooks.")


if __name__ == "__main__":
    main()
