# ALL-GCL — interactive dataset explorer

A local website for exploring the ALL-GCL dataset (Gonschorek et al. 2026, *Scientific Data* 13:1170,
[doi:10.1038/s41597-026-08026-0](https://doi.org/10.1038/s41597-026-08026-0)): functional two-photon Ca²⁺
recordings of 82,173 cells in the ganglion cell layer (GCL) of the mouse retina, functionally assigned to
46 groups (32 RGC groups, 14 displaced amacrine cell groups).

| | |
|---|---|
| **Backend** | Python ≥ 3.11 (managed with uv) — FastAPI, pandas/numpy, pyarrow, scipy (`backend/allgcl/`) |
| **Frontend** | React 19 + TypeScript + Vite + Plotly (`frontend/`); a production build is included in `frontend/dist/` |
| **Data** | the Hugging Face download in `data/all-gcl/` — read only, never modified |
| **Cache** | `cache/` — generated once from `all_GCL_table.parquet`; not under version control |

Nothing in this repository is deployed or published; the website runs on your own computer only.

---

## 1. Quick start (Windows, PowerShell)

Requirements: [uv](https://docs.astral.sh/uv/) (it installs the right Python by itself), about 3.5 GB of
free disk space for the cache (the cache builder streams the 8.4 GB table one column at a time, so it
needs little memory). Node.js is **not** needed to run the website.

Install uv once, if you don't have it (then open a new terminal):

```powershell
winget install --id=astral-sh.uv -e
# or: powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"
```

Then:

```powershell
cd "C:\Users\Dominic Gonschorek\Documents\Postdoc\projects\all-gcl-website"

# 1. Create .venv with Python 3.12 and the locked dependencies (once; again after pulling new code)
uv sync

# 2. Check the configured paths (defaults: data\all-gcl and cache\)
uv run allgcl info

# 3. Build the cache (once; about 2–3 minutes)
uv run allgcl build-cache

# 4. Start the website — opens http://127.0.0.1:8000
uv run allgcl serve --open
```

Stop the server with `Ctrl+C`. Next time only step 4 is needed. `uv run` always uses the project's
`.venv`, so there is nothing to activate. (If you prefer, `.\.venv\Scripts\activate` and then plain
`allgcl …` work as well.) The same steps are wrapped in `scripts\setup.ps1`, `scripts\build-cache.ps1` and
`scripts\start.ps1`.

### Commands

| Command | Purpose |
|---|---|
| `uv run allgcl info` | show the dataset, cache and frontend paths and whether they exist |
| `uv run allgcl build-cache [--force]` | build the cache; `--force` rebuilds an existing or outdated cache |
| `uv run allgcl serve [--port 8000] [--host 127.0.0.1] [--open] [--reload]` | run the website (API + built frontend) |
| `uv run allgcl validate` | reproduce 21 published dataset statistics from the cache (see §4) |
| `uv run pytest` | run the test suite (see §4) |
| `uv run allgcl export-static [--out DIR] [--tar FILE] [--no-fields] [--no-movies]` | export the data of the web edition (see §6) |
| `uv run allgcl preview-static [--port 8080] [--open]` | serve the built web edition locally (see §6) |

## 2. Configuration

Defaults work if the dataset lives in `data\all-gcl\` inside this folder. Otherwise:

```powershell
Copy-Item config.example.toml config.toml   # then edit dataset_dir / cache_dir
```

Relative paths are resolved against the repository root. Environment variables `ALLGCL_DATASET_DIR` and
`ALLGCL_CACHE_DIR` override the file. `dataset_dir` must contain `all_GCL_table.parquet`; the NWB session
folders and `Stimuli\` are optional but enable field images, raw traces and stimulus previews.

## 3. The cache

`build-cache` reads `all_GCL_table.parquet` once and writes (≈ 3.2 GB for the full table):

* `cache\cells.parquet` — every scalar column plus derived per-cell fields (identifiers, responsiveness,
  RF quality, retinal coordinates, stimulus presence, …), used for filtering and population plots;
* `cache\arrays\*.npy` — population matrices kept in memory (8 Hz chirp averages, moving-bar tuning and
  kernels, temporal RFs, classifier probability vectors);
* `cache\detail\<column>\part-*.parquet` — per-cell arrays (snippets, triggers, RFs …) in small row
  groups, so a single cell loads in milliseconds without reading the 8.4 GB table;
* `cache\stimuli\`, `cache\fields\` — stimulus previews and field images, created lazily on first use;
* `cache\manifest.json` — cache version, source size/modification time, row counts and derived-field documentation.

The website warns (About → Licence & versions) when the source table has changed since the cache was built.
After updating the dataset or this code to a new cache version, **stop the server first** (Windows locks
open files) and run `uv run allgcl build-cache --force`.

## 4. Testing and validation

```powershell
uv run pytest -q             # 26 tests: science functions, cache round-trip, filters, API
uv run allgcl validate       # explorer vs. publication counts
```

* `pytest` runs against the configured cache. It checks, among other things, that cached arrays equal the
  source table, that the default quality filter equals `filter_df` of the manuscript code, that moving-bar
  preferred directions and quality indices recomputed from snippets equal the stored values, and that API
  group means equal direct numpy computations.
* `validate` re-implements the selections of `Fig2_dataset_overview.ipynb` and `FigS1_Visual_Stimuli.ipynb`
  and compares 21 counts (ROIs, responsive cells, classified cells, located cells, good RFs, sex, scan
  fields, eyes, per-stimulus counts) with the printed notebook outputs. The same table is shown on the
  About page. With the full table all counts should be identical; `test_validation_full_dataset` fails otherwise.

## 5. Frontend development (optional)

Only needed to change the user interface. Requires Node.js ≥ 20.19 (or ≥ 22.12).

```powershell
cd frontend
npm install
npm run dev                  # http://localhost:5173, proxies /api to port 8000
# in a second terminal (repository root):
uv run allgcl serve --reload
```

`npm run build` type-checks and writes `frontend\dist\`, which `allgcl serve` then serves on port 8000.

## 6. Web edition (GitHub Pages)

Besides the local explorer (Python server + browser), the same website can be built as a **static web
edition** that runs entirely in the browser — no server, so it can be hosted for free on GitHub Pages.
The browser re-implements the API (`frontend/src/static/`) on data files exported from the cache.

What is the same and what differs:

* Filters, counts, statistics, scatter plots, retina maps and densities, cell-type summaries and the
  classifier tables are computed from the full-precision table columns and agree with the local explorer
  (checked query by query with `backend/scripts/static_parity.py`; densities use 20-µm pre-binning of the
  KDE input, log₂ error ≤ 0.001).
* Per-cell arrays (traces, snippets, receptive fields, spike probabilities) are stored as 8-bit integers
  with a linear scale per cell and array (rounding error ≤ 0.2 % of the range); moving-bar tuning curves
  are float32 so DSi/OSi/preferred direction recompute exactly. The About page says so.
* Raw NWB traces are only included for the example cells of the Stimuli page; recording-field images are
  included if the NWB files are present during the export. Natural-movie frames are WebP atlases.
* Total size ≈ 0.45–0.5 GB (GitHub Pages limit: 1 GB per site, ~100 GB traffic per month).

### Build and test it locally

```powershell
uv sync                                   # once (adds pillow for the movie atlases)
uv run allgcl export-static               # writes static-data\ (a few minutes; prints size and file count)
cd frontend
npm install                               # once
npm run build:static                      # writes frontend\dist-static\
cd ..
uv run allgcl preview-static --open       # http://127.0.0.1:8080 — the web edition with the exported data
```

`static-data\`, `static-data*.tar` and `frontend\dist-static\` are git-ignored.

### Publish on GitHub Pages

The data are **not** committed to git: they are uploaded once as a release asset, and a manual GitHub
Actions workflow (`.github/workflows/pages.yml`) builds the frontend, adds the data and deploys both.
Requires [git](https://git-scm.com/download/win) and the GitHub CLI (`winget install GitHub.cli`, then
`gh auth login`).

```powershell
# 1. Put the source code on GitHub (once). Check `git status` first: only source files should be listed.
git init -b main
git add .
git commit -m "ALL-GCL explorer"
gh repo create all-gcl-website --public --source . --push      # or --private (Pages on private repos needs a paid plan)

# 2. Export the data as one archive and attach it to a release
uv run allgcl export-static --tar static-data.tar
gh release create data-v1 static-data.tar --title "Web edition data v1" --notes "Data files for the static web edition"

# 3. Enable Pages (once): repository Settings → Pages → Source: "GitHub Actions"

# 4. Deploy
gh workflow run pages.yml -f data_tag=data-v1      # or: Actions tab → "Deploy web edition" → Run workflow
gh run watch
```

The site is then available at `https://<user-or-org>.github.io/all-gcl-website/`. After code changes,
push and run step 4 again; after a new cache/export, upload a new release (e.g. `data-v2`) and deploy with
that tag. Before making the site public, check the dataset licence (see *Citation and licences*): the web
edition redistributes derived, re-quantised data.

## 7. What the website contains

* **Home** — dataset overview with live counts, recording locations, group composition and example
  group-average chirp responses.
* **Explore** — shared filter panel (quality, groups/supergroups, classifier confidence, metadata,
  stimuli, recording location, RF quality, free-text search); filters are encoded in the URL.
  *Population*: group/supergroup composition, metadata distributions, configurable scatter plot of any two
  numeric features, supergroup chirp responses. *Retina*: recording locations on a flattened retina
  (both eyes in one convention) and kernel-density maps. *Cells*: searchable, sortable, paginated table
  with CSV export.
* **Cell page** (`#/cell/<uid>`) — metadata and classification (probability vectors), scan-field image with
  the ROI outline (from NWB), location on the retina, responses to every stimulus the cell was recorded
  with (single trials, mean, stimulus aligned to the triggers), moving-bar polar tuning and kernel, receptive
  fields, raw NWB trace, JSON download, and previous/next ROI navigation within the scan field (← / → keys).
* **Cell Types** — overview of the 46 groups; comparison of up to six groups: chirp mean ± SD with the
  stimulus, bar kernels, aligned direction tuning, temporal RFs, feature distributions, relative density maps,
  classifier confusion, composition by metadata, and example cells. Caveats on classifier labels and dACs.
* **Stimuli** — description, parameters and previews generated from the actual stimulus files in
  `Stimuli\` and the QDSpy scripts (chirp, moving bar, noise, coloured stimuli, …), example responses and links.
* **About** — methods, dataset structure, processing pipeline, classification, technical validation,
  reproduced statistics, derived quantities and their definitions, downloads, citation, authors, licences,
  versions and known discrepancies between sources.

## 8. Scientific provenance

All values shown are read from the dataset; nothing is simulated. Derived quantities re-use the
definitions of the publication and the reference code:

| Quantity | Definition / source |
|---|---|
| responsive cell | `(chirp_qidx > 0.35 or bar_qidx > 0.6) and bar_pres_qidx > 1/3` — `all_gcl_manuscript.dataframe.filter_df` |
| good receptive field | `cdia < 600 µm and gauss_qidx > 0.4` (dense or shifty noise) — Fig. 2 notebook |
| quality index | `Var_t[mean_r C] / mean_r[Var_t C]` (Baden et al. 2016) |
| moving-bar tuning and kernel | SVD of the direction × time matrix and vector sum with Zar's correction (djimaging); reproduces the stored DSi, OSi, preferred direction/orientation and the classifier input `clf16_bar` |
| retinal coordinates | x = −`temporal_nasal_pos_um`, y = `ventral_dorsal_pos_um`: nasal left, temporal right, dorsal up (Fig. 4 convention, both eyes mapped together) |
| relative density maps | Gaussian KDE (bandwidth 1.0) of a group vs. all cells on a 51 × 51 grid, log₂ ratio clipped to ±1 (Fig. 4 notebook) |
| group names, supergroups, colours | `gcl_classifier` (labels) and the Fig. 3 colour families |

Reference sources (kept unmodified in this folder): `all-GCL-manuscript` (figure notebooks, `dataframe.py`,
`labels.py`), `gcl_classifier`, `QDSpy-stimuli-Documentation`, and the publication PDF. The complete list
of derived fields is in `backend/allgcl/science.py` and on the About page.

## 9. Known limitations

* Moving-bar directions are in stimulus-script coordinates; they are not corrected for recording setup or
  eye (as in the dataset).
* Natural-movie (mouse-cam) responses are shown, but the movie frames are not.
* `noise_rf_polarity` / `shifty_noise_rf_polarity` are +1 for every cell and are not shown; polarity is
  reflected in the sign of the spatial RF (see About → Known discrepancies).
* The manuscript's density formula adds ε = 10⁻¹⁰ to the denominator; the explorer reproduces it (on the full data this changes log₂ ratios by < 0.01).
* Sources disagree in a few places (licence statement, Zenodo DOI, supergroup boundaries G19/G20,
  responsive "≥" vs ">", classified threshold 0.3 vs 0.5); see About → Known discrepancies. The explorer
  follows the code.
* Field images and raw traces need the NWB files and `h5py`; without them those panels report that the data are unavailable.

## 10. Repository layout

```
pyproject.toml       uv workspace root (dev tools, pytest settings); uv.lock pins all versions; .python-version = 3.12
backend/pyproject.toml  the `allgcl` Python package and its dependencies
backend/allgcl/      config, cache builder, data store, filters, science, stimuli, NWB access, API, CLI, validation
backend/tests/       pytest suite
backend/scripts/     make_dev_subset.py (small development table from NWB files), static_parity.py (local vs web edition)
frontend/src/        pages/, components/, plots/, lib/ (API client, router, state)
frontend/dist/       production build served by the backend
frontend/src/static/ browser implementation of the API for the web edition (data loading, filters, statistics)
frontend/dist-static/ build of the web edition (`npm run build:static`)
static-data/         exported data of the web edition (`allgcl export-static`)
.github/workflows/pages.yml  manual GitHub Pages deployment of the web edition
scripts/             PowerShell helpers (setup, build-cache, start)
config.example.toml  path configuration template
```

`data/`, `cache/`, the reference repositories, the PDF, `node_modules/`, `frontend/dist/` and `config.toml`
are excluded by `.gitignore`, as are `static-data/` and `frontend/dist-static/`; `git add .` only picks up the source files
(see §6 for putting the repository on GitHub).

## 11. Troubleshooting

| Problem | Fix |
|---|---|
| `uv` is not recognised | install uv (§1) and open a new terminal |
| `The explorer cache is missing or outdated` | `uv run allgcl build-cache --force` (stop the server first) |
| `table exists: False` in `uv run allgcl info` | set `dataset_dir` in `config.toml` to the folder containing `all_GCL_table.parquet` |
| Port 8000 in use | `uv run allgcl serve --port 8010 --open` |
| `running scripts is disabled on this system` | run the helper with `powershell -ExecutionPolicy Bypass -File scripts\…` |
| `MemoryError` during `build-cache` | close other programs and run it again |
| Blank page | check that `frontend\dist\index.html` exists (`uv run allgcl info`), or rebuild it with `npm run build` |
| No field image / raw trace | NWB files missing in `dataset_dir`, or `h5py` not installed |

## Citation and licences

Gonschorek D., Oesterle J., Zenkel T., D'Agostino F. *et al.* A large-scale dataset of functional mouse
ganglion cell layer responses. *Scientific Data* 13, 1170 (2026). The dataset licence is stated differently
by the Hugging Face card (CC BY 4.0) and the manuscript repository (CC BY-NC-ND 4.0) — check the dataset
record before reuse. Analysis code of the manuscript repository: MIT.
