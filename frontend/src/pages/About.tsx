import { CODE_URL, DATA_URL, PAPER_URL } from '../components/Nav'
import { Loading } from '../components/ui'
import { get, STATIC } from '../lib/api'
import { fmtInt } from '../lib/format'
import { useAsync } from '../lib/hooks'
import { useApp } from '../lib/state'

const REPO_URL: string | undefined = import.meta.env.VITE_REPO_URL || undefined

function ValidationTable() {
  const res = useAsync<{ check: string; reference: number; value: number; match: boolean }[]>(() => get('/api/validation'), [])
  if (!res.data) return <Loading />
  const n = res.data.filter((r) => r.match).length
  const rows = res.data.find((r) => r.check === 'table rows')
  const subset = rows && rows.value !== rows.reference
  return (
    <div>
      {subset && <p className="note warn">This server is running on a cache with {fmtInt(rows!.value)} of the {fmtInt(rows!.reference)} published rows
        (e.g. a development subset), so the counts below are not expected to match.</p>}
      <table className="data" style={{ marginTop: 8 }}>
        <thead><tr><th>Statistic (manuscript notebook)</th><th className="num">Publication</th><th className="num">This explorer</th><th></th></tr></thead>
        <tbody>{res.data.map((r) => (
          <tr key={r.check}><td className="small">{r.check}</td><td className="num">{fmtInt(r.reference)}</td><td className="num">{fmtInt(r.value)}</td>
            <td className="small" style={{ color: r.match ? '#1f7a55' : '#8f6412' }}>{r.match ? '✓ identical' : 'differs'}</td></tr>))}</tbody>
      </table>
      <p className="xs muted" style={{ marginTop: 6 }}>{n} of {res.data.length} statistics identical. Reference values are the printed outputs of Fig2_dataset_overview.ipynb and FigS1_Visual_Stimuli.ipynb;
        the selections re-implement <code>filter_df</code> and the notebook code. Run <code>uv run allgcl validate</code> to repeat this check.</p>
    </div>
  )
}

const SECTIONS = [
  ['overview', 'Overview'], ['acquisition', 'Data acquisition'], ['structure', 'Dataset structure'], ['processing', 'Processing'],
  ['classification', 'Functional classification'], ['validation', 'Technical validation'], ['explorer', 'Using this explorer'],
  ['derived', 'Derived quantities'], ['download', 'Download & code'], ['cite', 'Citation'], ['people', 'Authors'], ['license', 'Licence & versions'],
  ['notes', 'Known discrepancies'],
]

export default function About() {
  const { meta } = useApp()
  const S = meta.summary
  return (
    <div className="page">
      <div className="doc">
        <nav className="toc">
          <div className="eyebrow" style={{ marginBottom: 8 }}>On this page</div>
          {SECTIONS.map(([id, l]) => <a key={id} href="#/about" onClick={(e) => { e.preventDefault(); document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' }) }}>{l}</a>)}
        </nav>
        <article className="prose" style={{ maxWidth: 780 }}>
          <h2>About ALL-GCL</h2>
          <p className="lede" style={{ marginTop: 10 }}>A standardised resource of light responses from the ganglion cell layer (GCL) of the mouse retina, for studying retinal computation at scale,
            benchmarking models and developing machine-learning methods for biological time series.</p>

          <section id="overview">
            <h3>Overview</h3>
            <p>The retina transforms the visual input into parallel output channels carried by retinal ganglion cells (RGCs); in the mouse, up to ~45 functional RGC types have been described.
              ALL-GCL pools two-photon Ca²⁺-imaging recordings collected over nine years in several studies of the Euler lab that all used the same “fingerprinting” stimuli — a full-field
              chirp and a moving bar — so that responses can be compared across recordings. The table used by this explorer contains <b>{fmtInt(S.n_cells)}</b> ROIs from <b>{fmtInt(S.n_fields)}</b> recording
              fields, <b>{fmtInt(S.n_retinas)}</b> retinas and <b>{fmtInt(S.n_sessions)}</b> sessions (one animal per session), recorded by {S.n_experimenters} experimenters between {S.date_min.slice(0, 4)} and {S.date_max.slice(0, 4)}.</p>
            <p>Source studies: colour vision (Szatko et al. 2020), natural-scene processing (Höfling et al. 2024), nitric-oxide modulation (Gonschorek et al. 2025), rd10 controls (Dyszkant et al. 2025)
              and unpublished work on natural scenes, object–background segregation and suppressed-by-contrast RGCs.</p>
          </section>

          <section id="acquisition">
            <h3>Data acquisition</h3>
            <ul>
              <li><b>Animals.</b> C57BL/6J mice of either sex, P27–P212 (publication); dark-adapted &gt; 1 h, retinae dissected under dim red light with a dorsal orientation cut.</li>
              <li><b>Indicator.</b> Bulk electroporation with Oregon-Green BAPTA-1 (OGB-1); SR101 in the bath to reveal blood vessels and damaged cells.</li>
              <li><b>Imaging.</b> MOM-type two-photon microscope, 927 nm excitation; 64 × 64 px scans (~100 × 100 µm) at 7.8125 Hz. The optic-disc and field positions were recorded to compute retinal coordinates.</li>
              <li><b>Light stimulation.</b> DLP projector focused on the photoreceptors, two narrow LED bands (~385 nm, ~575 nm) driving S- and M-opsin; ~0.5–20 × 10³ P*/s per cone, plus ~10⁴ P*/s background from the laser. Stimulus and scan-field centres aligned; ≥ 10 s of baseline before each stimulus. See <a href="#/stimuli">Stimuli</a>.</li>
              <li><b>Setups.</b> Recordings stem from setups 1, 2 and 3, which differ in objective, LED colour mapping and stimulus orientation (QDSpy documentation).</li>
            </ul>
          </section>

          <section id="structure">
            <h3>Dataset structure</h3>
            <p>The Hugging Face repository contains one folder per session (<code>session_&lt;Experimenter&gt;_&lt;date&gt;</code>), one sub-folder per experiment/retina
              (<code>experiment_&lt;n&gt;_&lt;region&gt;</code>, e.g. <code>LR</code> = left retina) and one NWB file per recording field (<code>field_GCL1.nwb</code>), a shared <code>Stimuli/</code>
              folder and the aggregated table <code>all_GCL_table.parquet</code> (one row per ROI, 204 columns). Each NWB file holds the raw imaging movies, ROI masks, retinal positions, the
              chronological stimulus sequence, classifier outputs, quality indices, traces, snippets, averages and receptive fields; <code>FIELDS_DESCRIPTION.md</code> documents every column.</p>
            <p><b>Cell identifiers.</b> The explorer identifies a cell by <code>experimenter_date_expnum_region_field_roiid</code> (e.g. <code>Experimenter_1_2022-05-31_1_LR_GCL0_1</code>), which is unique in the
              table ({meta.cache && 'checked when the cache is built'}) and maps directly to the NWB file <code>session_…/experiment_…/field_….nwb</code> and its <code>roi_id</code>.</p>
          </section>

          <section id="processing">
            <h3>Processing</h3>
            <ul>
              <li><b>ROIs</b> were drawn manually on high-resolution images; missing cells were added from Cellpose 3 masks (IoU &lt; 0.1 with existing ROIs).</li>
              <li><b>Preprocessing.</b> Traces are detrended by subtracting a Savitzky–Golay-smoothed copy (3rd order; 60 s window for chirp and bar, 120 s otherwise). Averages over repetitions are
                baseline-subtracted (first second before stimulus onset) and normalised to max |x| = 1, per ROI and stimulus. Snippets (single trials) use a local baseline estimate.</li>
              <li><b>Quality index</b> QI = Var<sub>t</sub>[mean<sub>r</sub> C] / mean<sub>r</sub>[Var<sub>t</sub> C] for the time × repetition matrix C; for the bar the best direction is used.
                Responsive: QI<sub>bar</sub> &gt; {meta.thresholds.qi_bar} or QI<sub>chirp</sub> &gt; {meta.thresholds.qi_chirp}; a field is responsive if more than a third of its ROIs have QI<sub>bar</sub> &gt; 0.6.
                All ROIs are kept in the dataset.</li>
              <li><b>Features.</b> DSi and OSi from the moving bar with a permutation test, On-Off index and transience from the chirp (Baden et al. 2016).</li>
              <li><b>Receptive fields</b> were estimated with RFEst from clipped temporal gradients of the detrended traces (gradient-triggered average, lags −1.35 … +0.45 s), smoothed and split by SVD into
                spatial and temporal components; quality: space–time separability QI<sub>RF</sub> (analyses use QI<sub>RF</sub> &gt; 0.4) and a size-corrected SNR. RF size: area of 2 SD of a 2D Gaussian fit.</li>
              <li><b>Natural movies:</b> spike probabilities inferred with CASCADE.</li>
            </ul>
          </section>

          <section id="classification">
            <h3>Functional classification</h3>
            <p>A scikit-learn random forest (<a href="https://github.com/eulerlab/gcl_classifier" target="_blank" rel="noreferrer">gcl_classifier</a>) trained on the labelled data of Baden et al. (2016)
              predicts one of 75 clusters from 20 chirp features, 8 bar features (sparse-PCA projections), the DSi p-value and the ROI size. Probabilities are calibrated (5-fold, logistic) and summed into the
              46 groups G1–G46 and six supergroups; the largest group probability is the classification confidence (<code>prob_group</code>). Held-out accuracy on the reference data was 0.764 (chance 0.013).
              New chirp responses were time-warped to the original chirp timing for classification only.</p>
            <div className="note"><b>Caveats.</b> The labels map cells onto an existing reference taxonomy; they are not ground truth and not anatomical or molecular identities. G33–G46 are displaced
              amacrine cells. Low-confidence assignments are common for some groups — use the confidence filter and inspect the probability vector of individual cells.</div>
          </section>

          <section id="validation">
            <h3>Technical validation</h3>
            <p><b>Topography.</b> Relative density maps of the 46 groups reproduce known patterns: dorsal enrichment of Off groups, ventral enrichment of Fast/Slow On groups, temporo-ventral enrichment of the
              On alpha sustained group (G24) and a naso-temporal bias of On contrast-suppressed cells (G28).</p>
            <p><b>Batch effects.</b> Random-forest classifiers predicting metadata from responses were near chance for sex, scan-field ID and retinal location; the recording setup (59.6 ± 4.6 %, chance 33 %),
              some experimenter pairs (up to ~66 %) and recording sessions (~55–70 %) were detectable. Age was slightly predictable when pooled (59.0 ± 3.7 %) but not across experimenters.
              Consider setup, experimenter and session as potential confounds in downstream analyses.</p>
            <h4 style={{ marginTop: 18 }}>Reproduced dataset statistics</h4>
            <ValidationTable />
          </section>

          <section id="explorer">
            <h3>Using this explorer</h3>
            <ul>
              <li><b>Explore</b>: filter by quality, functional type, recording metadata, recorded stimuli, location and response properties; the population plots, retina maps and the cell table update together.
                The filter state is stored in the URL, so views can be bookmarked. <i>Export CSV</i> downloads the metadata of all selected cells.</li>
              <li><b>Cell pages</b> show all available responses (trials, averages, stimulus alignment), tuning, receptive fields, classification probabilities and — if the NWB files are present — the recording
                field with ROI masks and raw traces. <i>Download JSON</i> exports all arrays of a cell. Use ← / → to step through the ROIs of a field.</li>
              <li><b>Cell types</b> compares up to six groups (mean ± SD responses, property distributions, retinal density, classifier confusion).</li>
              <li><b>Stimuli</b> plays each stimulus from the files shipped with the dataset (<code>Stimuli/numpy</code>) together with the response of an example cell on a common time axis.
                Snippet-based responses are placed at their triggers; raw NWB traces (noise, chromatic flicker) and natural-movie traces are aligned by matching the recorded triggers to the
                stimulus triggers. Natural-movie frames are read from <code>MC*_ref_*.npz</code> in the order of the sequence file shown to the cell; the channel layout (channel 1 green,
                channel 2 UV) is inferred from the chromatic flicker exports.</li>
              <li>Plots are interactive (zoom, pan, hover); the camera icon exports SVG.</li>
            </ul>
            {STATIC && <div className="note"><b>Web edition.</b> This version runs entirely in your browser on data files exported from the published table — there is no server.
              Filters, statistics, densities and classification summaries are computed from the full-precision table values and agree with the local explorer. To keep the download small,
              response traces, receptive fields and other per-cell arrays are stored as 8-bit integers with a linear scale per cell and array (rounding error ≤ 0.2 % of that array's range).
              The per-cell <i>Download JSON</i> therefore contains 8-bit-precision arrays, and raw NWB traces are only included for the example cells of the Stimuli page.
              For full-precision arrays and raw traces, use the <a href={DATA_URL} target="_blank" rel="noreferrer">dataset</a> or run the explorer locally
              {REPO_URL ? <> (<a href={REPO_URL} target="_blank" rel="noreferrer">source code</a>)</> : null}.</div>}
          </section>

          <section id="derived">
            <h3>Derived quantities</h3>
            <p>All values come from <code>all_GCL_table.parquet</code> unless listed here. Array data are stored as float32 in the explorer cache.</p>
            <ul>
              {Object.entries(meta.derived).map(([k, v]) => <li key={k}><b>{k}</b>: {v}</li>)}
              <li><b>Responsive</b>: exactly <code>filter_df(quality_filter=True)</code> of the manuscript repository.</li>
              <li><b>Age</b>: entries with age = 0 days are shown as “not recorded”, because recordings were made at P27–P212 (see Known discrepancies).</li>
              <li><b>Supergroup pooling</b> (Explore): supergroup mean and SD are pooled exactly from group means and SDs.</li>
            </ul>
          </section>

          <section id="download">
            <h3>Download &amp; code</h3>
            <div className="cite">pip install huggingface_hub{'\n'}hf download --repo-type dataset eulerlab/all-gcl --local-dir ./all-gcl</div>
            <ul style={{ marginTop: 12 }}>
              <li>Dataset: <a href={DATA_URL} target="_blank" rel="noreferrer">huggingface.co/datasets/eulerlab/all-gcl</a> (persistent DOI via Zenodo)</li>
              <li>Figures, tutorials and loaders: <a href={CODE_URL} target="_blank" rel="noreferrer">github.com/eulerlab/all-GCL-manuscript</a></li>
              <li>Classifier: <a href="https://github.com/eulerlab/gcl_classifier" target="_blank" rel="noreferrer">github.com/eulerlab/gcl_classifier</a> (<code>pip install gcl_classifier</code>)</li>
              <li>Stimuli: <a href="https://github.com/eulerlab/QDSpy-stimuli-Documentation" target="_blank" rel="noreferrer">github.com/eulerlab/QDSpy-stimuli-Documentation</a></li>
              <li>Pipeline: <a href="https://github.com/eulerlab/djimaging/releases/tag/all-gcl-v0.1.0" target="_blank" rel="noreferrer">djimaging @ all-gcl-v0.1.0</a></li>
            </ul>
            <p className="small muted">Loading the table in Python: <code>pd.read_parquet("all_GCL_table.parquet")</code>, then <code>all_gcl_manuscript.utils.restore_numpy_arrays(df)</code> to restore nested arrays.</p>
          </section>

          <section id="cite">
            <h3>Citation</h3>
            <div className="cite">{`@article{gonschorek2026allgcl,
  title   = {A large-scale dataset of functional mouse ganglion cell layer responses},
  author  = {Gonschorek, Dominic and Oesterle, Jonathan and Zenkel, Thomas and D'Agostino, Federico and
             Cai, Chenchen and Dyszkant, Nadine and Szatko, Klaudia P. and Deja, Florentyna and
             Schwerd-Kleine, Tom and Arlinghaus, Ryan and Franke, Katrin and Zhao, Zhijian and
             Schubert, Timm and Berens, Philipp and Euler, Thomas},
  journal = {Scientific Data}, volume = {13}, pages = {1170}, year = {2026},
  doi     = {10.1038/s41597-026-08026-0}
}`}</div>
            <p className="small muted" style={{ marginTop: 8 }}>If you use data from the original studies, please also cite them (Szatko et al. 2020; Höfling et al. 2024; Gonschorek et al. 2025; Dyszkant et al. 2025).
              Publication: <a href={PAPER_URL} target="_blank" rel="noreferrer">doi.org/10.1038/s41597-026-08026-0</a>.</p>
          </section>

          <section id="people">
            <h3>Authors &amp; acknowledgements</h3>
            <p>Dominic Gonschorek, Jonathan Oesterle, Thomas Zenkel, Federico D’Agostino (equal contribution), Chenchen Cai, Nadine Dyszkant, Klaudia P. Szatko, Florentyna Deja, Tom Schwerd-Kleine,
              Ryan Arlinghaus, Katrin Franke, Zhijian Zhao, Timm Schubert, Philipp Berens and Thomas Euler (corresponding author) — Institute for Ophthalmic Research and Werner Reichardt Centre for
              Integrative Neuroscience, University of Tübingen; Hertie Institute for AI in Brain Health; Tübingen AI Center; Stanford University.</p>
            <p className="small muted">The authors thank Gordon Eske and Merle Harrer for technical support. Funding: DFG (CRC 1233, GRK 2381, Heisenberg Professorship, EXC 2064 and others), Max Planck Society,
              Hertie Foundation, ERC (“NextMechMod”) and the Tistou &amp; Charlotte Kerstan Stiftung (see the publication for details).</p>
          </section>

          <section id="license">
            <h3>Licence &amp; versions</h3>
            <ul>
              <li>Publication: open access, CC BY 4.0.</li>
              <li>Dataset v2.0. The Hugging Face dataset card declares <b>CC BY 4.0</b>, whereas the manuscript repository README states <b>CC BY-NC-ND 4.0</b> — please check the dataset record before reuse.</li>
              <li>Analysis code (all-GCL-manuscript): MIT licence. The ALL-GCL logo is taken from that repository.</li>
              <li>Explorer cache: built {meta.cache.created} from <code>{meta.cache.source}</code> ({(meta.cache.source_size / 1e9).toFixed(2)} GB) in {meta.cache.build_seconds} s.
                {meta.cache.stale && <b className="pill-warn"> The source table has changed since the cache was built — rebuild with <code>uv run allgcl build-cache --force</code>.</b>}</li>
              {meta.static && <li>Web edition: data exported {meta.static.created.slice(0, 10)} (format v{meta.static.version}).</li>}
            </ul>
          </section>

          <section id="notes">
            <h3>Known discrepancies</h3>
            <ul className="small">
              <li>Zenodo DOI: the dataset README cites 10.5281/zenodo.20305942, the publication and manuscript repository 10.5281/zenodo.21789286.</li>
              <li>Group names differ slightly between gcl_classifier (used here) and the manuscript's <code>labels.py</code> (e.g. G10 “On-Off local-edge ‘W3’” vs “On-Off ‘W3’”).</li>
              <li>The publication text assigns G15–G19 to Fast On and G20–G28 to Slow On; the classifier hierarchy (used here) assigns G15–G20 to Fast ON and G21–G28 to Slow ON.</li>
              <li>The responsive criterion is written as “≥” in one place of the publication and “&gt;” in the Methods and code; the explorer uses “&gt;” (code).</li>
              <li>Fig. 2a labels the classified count “&gt; 0.5” while the notebook uses <code>prob_group &gt; 0.3</code>.</li>
              <li><code>chirp_stim_export_name</code> refers to e.g. <code>chirp1000_setup1_movie_and_trigger.npz</code>, while the dataset ships <code>chirp1000_movie_and_trigger.npz</code>; the explorer matches by stimulus.</li>
              <li>Moving-bar preferred direction/orientation are in script coordinates and not corrected for setup or eye.</li>
              <li><code>noise_rf_polarity</code> and <code>shifty_noise_rf_polarity</code> are +1 for all 8,382 / 8,737 cells with noise data, so they are not shown. The stored temporal RFs are
                scaled to a maximum absolute value of 1 with either sign; polarity is reflected in the spatial RF (cells with good dense-noise RFs: the largest-magnitude sRF pixel is negative for
                97 % of Off cells and positive for 90 % of Slow On cells).</li>
              <li>DSi and OSi in the table include the correction for grouped angular data of Zar (1999; factor 1.026 and 1.111), so OSi can slightly exceed 1.</li>
              <li>Age: one session (Experimenter_2, 2022-12-22; 402 ROIs) has age = 0 days (shown as not recorded); one session (Experimenter_8, 2020-07-07; 666 ROIs) has age = 5 days,
                outside the published range P27–P212. Both values are shown as stored.</li>
              <li>One session (Experimenter_8, 2021-09-30; 842 ROIs, 2 retinas, 8 fields) has no recorded sex. Fig. 2 and the Methods exclude it (155 animals, 227 retinas, 784 fields,
                81,331 ROIs); counts in this explorer include it unless filtered.</li>
            </ul>
          </section>
        </article>
      </div>
    </div>
  )
}
