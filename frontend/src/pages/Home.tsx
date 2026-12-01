import { useMemo } from 'react'
import type { Data } from 'plotly.js'
import Plot from '../components/Plot'
import { CODE_URL, DATA_URL, PAPER_URL } from '../components/Nav'
import { Loading, Spark } from '../components/ui'
import { asset, post } from '../lib/api'
import { fmtInt, STIM_LABELS } from '../lib/format'
import { useAsync } from '../lib/hooks'
import { navigate } from '../lib/router'
import { DEFAULT_FILTERS, useApp } from '../lib/state'
import type { GroupSummary, Summary } from '../lib/types'
import { GroupBars, HistPlot, retinaLayout, SupergroupBar } from '../plots/charts'
import { alignStim, useStimPreview } from '../plots/responses'
import { axis, baseLayout } from '../plots/theme'

const ALL = { ...DEFAULT_FILTERS, quality: 'all' as const }

const FP_W = 420

/** Stimulus intensity (step function) resampled onto [0, tMax] so that it aligns with Spark traces of the same width. */
function StimSpark({ t, y, tMax, width, height }: { t: number[]; y: number[]; tMax: number; width: number; height: number }) {
  const d = useMemo(() => {
    const X = (v: number) => (v / tMax) * width
    const Y = (v: number) => height - 2 - v * (height - 4)
    let p = ''
    let last: number | null = null
    for (let i = 0; i < t.length; i++) {
      if (t[i] < 0 || t[i] > tMax) continue
      const x = X(t[i]).toFixed(1), yy = Y(y[i]).toFixed(1)
      p += last == null ? `M${x},${yy}` : `H${x}V${yy}`
      last = y[i]
    }
    return p
  }, [t, y, tMax, width, height])
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} style={{ display: 'block', maxWidth: '100%' }}>
      <path d={d} fill="none" stroke="#3b4754" strokeWidth={1.3} />
    </svg>
  )
}

export default function Home() {
  const { meta, groups } = useApp()
  const S = meta.summary
  const sumAll = useAsync<Summary>(() => post('/api/summary', ALL), ['all'])
  const sumResp = useAsync<Summary>(() => post('/api/summary', DEFAULT_FILTERS), ['resp'])
  const retina = useAsync<any>(() => post('/api/retina', { filters: ALL, max_points: 40000 }), ['ret'])
  const grp = useAsync<any>(() => post('/api/groups', { filters: DEFAULT_FILTERS }), ['grp'])
  const chirp = useStimPreview('chirp')

  const retinaPlot = useMemo(() => {
    const d = retina.data
    if (!d) return null
    const sg = new Map<number, string>()
    for (const s of meta.labels.supergroups) for (const g of s.groups) sg.set(g, s.color)
    const data: Partial<Data>[] = [
      { type: 'scattergl', mode: 'markers', x: (d.points.x as number[]).map((v) => v / 1000), y: (d.points.y as number[]).map((v) => v / 1000),
        marker: { size: 2.6, color: (d.points.group as number[]).map((g) => sg.get(g) || '#9aa3ad'), opacity: 0.5 }, hoverinfo: 'skip' } as any,
      { type: 'scatter', mode: 'markers', x: [0], y: [0], marker: { size: 10, color: '#1b2631' }, hovertemplate: 'optic disc<extra></extra>' } as any,
    ]
    return { data, layout: retinaLayout({ margin: { l: 40, r: 6, t: 4, b: 36 } }) }
  }, [retina.data, meta])

  const fingerprints = useMemo(() => {
    if (!grp.data) return null
    const gs: GroupSummary[] = grp.data.groups
    const picks = [1, 5, 8, 12, 24, 28, 31, 42].filter((id) => (gs.find((g) => g.id === id)?.n || 0) > 0)
    return { picks, gs, off: grp.data.chirp_trigger_offset_s ?? 0 }
  }, [grp.data])

  const stimTrace = chirp.data?.center ? alignStim(chirp.data.center, fingerprints?.off ?? 0.06) : null

  return (
    <div className="page">
      <section className="hero">
        <div>
          <div className="eyebrow">Scientific Data · 2026 · dataset v2.0</div>
          <h1 style={{ marginTop: 8 }}>ALL-GCL</h1>
          <div className="sub">A large-scale dataset of functional mouse ganglion cell layer responses</div>
          <p className="lede" style={{ marginTop: 18 }}>
            Two-photon Ca²⁺ recordings of light responses from <b>{fmtInt(S.n_cells)}</b> cells in the ganglion cell layer of the
            ex vivo mouse retina — collected over nine years with a shared set of stimuli, annotated with retinal position and assigned to 46 functional groups.
          </p>
          <div className="row" style={{ marginTop: 18 }}>
            <a className="btn primary" href="#/explore">Explore the data →</a>
            <a className="btn" href="#/types">Browse cell types</a>
            <a className="btn" href="#/stimuli">Stimuli</a>
          </div>
          <p className="authors">
            Gonschorek, Oesterle, Zenkel, D'Agostino, Cai, Dyszkant, Szatko, Deja, Schwerd-Kleine, Arlinghaus, Franke, Zhao, Schubert, Berens &amp; Euler ·{' '}
            <a href={PAPER_URL} target="_blank" rel="noreferrer">Publication</a> · <a href={DATA_URL} target="_blank" rel="noreferrer">Dataset</a> · <a href={CODE_URL} target="_blank" rel="noreferrer">Code</a>
          </p>
        </div>
        <img className="logo" src={asset('logo-512.png')} alt="ALL-GCL logo" />
      </section>

      <div className="stats">
        <Stat v={fmtInt(S.n_cells)} l="cells (ROIs) in the table" />
        <Stat v={fmtInt(S.n_responsive)} l="responsive (paper criterion)" />
        <Stat v={fmtInt(S.n_fields)} l="recording fields" />
        <Stat v={fmtInt(S.n_retinas)} l={`retinas (${S.n_left_retinas} left, ${S.n_right_retinas} right)`} />
        <Stat v={fmtInt(S.n_sessions)} l="sessions (one animal each)" />
        <Stat v={String(S.n_groups_present)} l="functional groups present" />
        <Stat v={String(meta.stimuli.filter((s) => s.count > 0).length)} l="stimulus types" />
      </div>
      {S.n_cells === 82173 && <p className="xs muted" style={{ marginTop: 8 }}>Counts cover every row of the table. The publication (Fig. 2, Methods) reports 155 animals, 227 retinas and
        784 fields because one session without recorded sex (842 ROIs) is excluded there.</p>}

      <div className="section">
        <div className="figblock">
          <div>
            <div className="num">View 1</div>
            <h3>Who is in the dataset?</h3>
            <p className="muted">Every cell is assigned to one of 46 functional groups — 32 retinal ganglion cell (RGC) groups and 14 displaced amacrine cell (dAC) groups — by a
              classifier trained on the reference taxonomy of Baden et al. (2016). Shown here for the {sumResp.data ? fmtInt(sumResp.data.n_selected) : '…'} responsive cells.</p>
            <a href="#/types">Compare cell types →</a>
          </div>
          <div>
            {sumResp.data ? <><SupergroupBar counts={sumResp.data.supergroups} /><GroupBars counts={sumResp.data.groups} height={220} normalize onToggle={(g) => navigate(`/types?g=${g}`)} /></> : <Loading />}
          </div>
        </div>

        <div className="figblock">
          <div>
            <div className="num">View 2</div>
            <h3>Functional fingerprints</h3>
            <p className="muted">The full-field “chirp” (top) and a moving bar were shown in every experiment. Mean chirp responses (± SD) of a few groups illustrate
              how polarity, kinetics and frequency preference differ between types.</p>
            <a href="#/types">All 46 group averages →</a>
          </div>
          <div>
            {!fingerprints ? <Loading /> : (
              <div className="fingerprints">
                <div className="fp-row">
                  {stimTrace ? <StimSpark t={stimTrace.t} y={stimTrace.y} tMax={259 * 0.128} width={FP_W} height={34} /> : <div style={{ width: FP_W }} />}
                  <span className="xs muted">stimulus (light intensity)</span>
                </div>
                {fingerprints.picks.map((id) => {
                  const g = fingerprints.gs.find((x) => x.id === id)!
                  const gi = groups.get(id)!
                  return (
                    <div key={id} className="fp-row" style={{ cursor: 'pointer' }} onClick={() => navigate(`/types?g=${id}`)}>
                      <Spark y={g.chirp8.mean} sd={g.chirp8.sd} color={gi.color} width={FP_W} height={44} />
                      <span className="small"><b style={{ color: gi.color }}>{gi.label}</b> {gi.name} <span className="muted">n = {fmtInt(g.n)}</span></span>
                    </div>
                  )
                })}
                <div className="fp-row"><div className="fp-axis" style={{ width: FP_W }}>{[0, 5, 10, 15, 20, 25, 30].map((v) => <span key={v} style={{ left: `${(100 * v) / (259 * 0.128)}%` }}>{v}</span>)}</div><span className="xs muted">s</span></div>
                <div className="xs muted" style={{ marginTop: 6 }}>Normalised trial averages (chirp_8Hz_average_norm), 33 s, responsive cells.</div>
              </div>
            )}
          </div>
        </div>

        <div className="figblock">
          <div>
            <div className="num">View 3</div>
            <h3>Across the whole retina</h3>
            <p className="muted">{fmtInt(S.n_with_location)} cells ({Math.round((100 * S.n_with_location) / S.n_cells)} %) have a known position relative to the optic disc, covering almost the entire retina with a slight
              ventral bias. Left and right eyes are pooled in anatomical coordinates.</p>
            <a href="#/explore?tab=retina">Explore topography →</a>
          </div>
          <div style={{ maxWidth: 520 }}>
            {retinaPlot ? <Plot data={retinaPlot.data} layout={retinaPlot.layout} height={470} config={{ displayModeBar: false }} /> : <Loading />}
            <div className="xs muted">Colour: supergroup. Nasal left, dorsal up; dotted circles at 1 and 2 mm. {retina.data?.sampled && 'Random sample of cells shown.'}</div>
          </div>
        </div>

        <div className="figblock">
          <div>
            <div className="num">View 4</div>
            <h3>Response quality</h3>
            <p className="muted">A quality index (QI) measures how reproducible responses are across repetitions. Cells with QI<sub>chirp</sub> &gt; 0.35 or QI<sub>bar</sub> &gt; 0.6
              count as responsive ({fmtInt(S.n_responsive)} of {fmtInt(S.n_cells)}). All cells are included in the dataset, so other thresholds can be applied.</p>
          </div>
          <div className="grid-2" style={{ gap: 16 }}>
            {sumAll.data ? <>
              <HistPlot h={sumAll.data.hist.chirp_qidx} hideBase xTitle="QI chirp" threshold={0.35} height={210} />
              <HistPlot h={sumAll.data.hist.bar_qidx} hideBase xTitle="QI moving bar" threshold={0.6} height={210} />
            </> : <Loading />}
          </div>
        </div>

        <div className="figblock">
          <div>
            <div className="num">View 5</div>
            <h3>The stimulus battery</h3>
            <p className="muted">Chirp and moving bar were shown in all experiments; subsets of experiments add local/global chirps, contrast and size series,
              chromatic centre–surround flicker, dense noise for receptive fields, and natural movies.</p>
            <a href="#/stimuli">Stimulus details →</a>
          </div>
          <StimulusCounts />
        </div>
      </div>

      <div className="section">
        <div className="entry">
          <a href="#/explore"><b>Explore</b><span>Filter {fmtInt(S.n_cells)} cells: population plots, retina maps and a searchable cell table.</span></a>
          <a href="#/types"><b>Cell types</b><span>Average responses and properties of the 46 functional groups.</span></a>
          <a href="#/stimuli"><b>Stimuli</b><span>What was shown, with previews from the stimulus files.</span></a>
          <a href="#/about"><b>About</b><span>Methods, data structure, processing, downloads and citation.</span></a>
        </div>
      </div>

      <div className="section prose">
        <div className="eyebrow">How to cite</div>
        <div className="cite" style={{ marginTop: 8 }}>Gonschorek, D., Oesterle, J., Zenkel, T., D’Agostino, F., Cai, C., Dyszkant, N., Szatko, K. P., Deja, F., Schwerd-Kleine, T., Arlinghaus, R., Franke, K., Zhao, Z., Schubert, T., Berens, P. &amp; Euler, T.
A large-scale dataset of functional mouse ganglion cell layer responses. Scientific Data 13, 1170 (2026). https://doi.org/10.1038/s41597-026-08026-0</div>
      </div>
    </div>
  )
}

function Stat({ v, l }: { v: string; l: string }) {
  return <div className="stat"><div className="v">{v}</div><div className="l">{l}</div></div>
}

function StimulusCounts() {
  const { meta } = useApp()
  const order = ['chirp', 'bar', 'chirpInt', 'csl', 'spots', 'blue', 'green', 'noise', 'shifty_noise', 'mc']
  const counts = order.map((k) => meta.stimuli.find((s) => s.key === k)?.count ?? 0)
  const data: Partial<Data>[] = [{ type: 'bar', orientation: 'h', y: order.map((k) => STIM_LABELS[k]), x: counts, marker: { color: order.map((_, i) => (i < 2 ? '#1b2631' : '#7d8995')) },
    hovertemplate: '%{y}: %{x:,} cells<extra></extra>' } as any]
  const layout = baseLayout({ margin: { l: 150, r: 20, t: 4, b: 34 }, xaxis: axis({ title: { text: 'cells recorded' }, fixedrange: true }), yaxis: axis({ autorange: 'reversed', fixedrange: true, showgrid: false }), bargap: 0.35 })
  return <Plot data={data} layout={layout} height={300} config={{ displayModeBar: false }} onClick={() => navigate('/stimuli')} />
}


