import { useEffect, useMemo, useState } from 'react'
import type { Data } from 'plotly.js'
import FilterPanel, { ActiveFilters } from '../components/FilterPanel'
import Plot from '../components/Plot'
import { ErrorBox, Fig, GroupBadge, Loading, Segmented } from '../components/ui'
import { downloadCsv, post } from '../lib/api'
import { COLUMN_LABELS, fmt, fmtInt, pct } from '../lib/format'
import { useAsync, useDebounced } from '../lib/hooks'
import { cellHref, navigate, useRoute } from '../lib/router'
import { useApp } from '../lib/state'
import type { FilterSpec, GroupSummary, Summary } from '../lib/types'
import { CategoryBars, DensityLegend, densityTrace, GroupBars, HistPlot, retinaLayout, SupergroupBar } from '../plots/charts'
import { axis, baseLayout, hexA, SUPERGROUP_ORDER } from '../plots/theme'
import { barCenterTrace, useStimPreview } from '../plots/responses'
import { ResponseStack, type StackRow } from '../plots/stack'

type Tab = 'population' | 'retina' | 'cells'

export default function Explore() {
  const r = useRoute()
  const { meta, filters, setFilters } = useApp()
  const tab = (r.params.get('tab') as Tab) || 'population'
  const qParam = r.params.get('q')
  useEffect(() => {
    if (qParam != null && qParam !== filters.search) setFilters((f) => ({ ...f, search: qParam || null, quality: qParam ? 'all' : f.quality }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qParam])
  const f = useDebounced(filters, 200)
  const sum = useAsync<Summary>(() => post('/api/summary', f), [JSON.stringify(f)])
  const s = sum.data
  const setTab = (t: Tab) => {
    const p = new URLSearchParams(r.params)
    p.set('tab', t)
    p.delete('q')
    navigate(`/explore?${p.toString()}`, true)
  }
  return (
    <div className="page">
      <div className="explore">
        <FilterPanel summary={s} />
        <div>
          <div className="summary-strip">
            <span className="big">{s ? fmtInt(s.n_selected) : '…'}</span>
            <span className="muted">of {fmtInt(meta.summary.n_cells)} cells</span>
            {s && <span className="small muted">· {fmtInt(s.n_fields)} fields · {fmtInt(s.n_retinas)} retinas · {fmtInt(s.n_sessions)} sessions
              {s.n_missing_location > 0 && <> · {fmtInt(s.n_missing_location)} without retinal position</>}</span>}
            <span className="spacer" />
            <button className="btn small" onClick={() => downloadCsv(filters)} title="Download the metadata of the selected cells as CSV">Export CSV</button>
          </div>
          <div style={{ marginBottom: 14 }}><ActiveFilters /></div>
          <div className="tabs">
            <button className={tab === 'population' ? 'on' : ''} onClick={() => setTab('population')}>Population</button>
            <button className={tab === 'retina' ? 'on' : ''} onClick={() => setTab('retina')}>Retina</button>
            <button className={tab === 'cells' ? 'on' : ''} onClick={() => setTab('cells')}>Cells{s && <span className="n">{fmtInt(s.n_selected)}</span>}</button>
          </div>
          <ErrorBox error={sum.error} />
          {tab === 'population' && <Population s={s} f={f} />}
          {tab === 'retina' && <Retina f={f} />}
          {tab === 'cells' && <Cells f={f} />}
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------- population
function Population({ s, f }: { s: Summary | null; f: FilterSpec }) {
  const { meta, filters, setFilters } = useApp()
  const [norm, setNorm] = useState(false)
  if (!s) return <Loading />
  if (s.n_selected === 0) return <div className="empty">No cells match the current filters.</div>
  const toggleGroup = (g: number) => setFilters((p) => {
    const l = new Set(p.groups || [])
    l.has(g) ? l.delete(g) : l.add(g)
    return { ...p, groups: l.size ? [...l].sort((a, b) => a - b) : null }
  })
  const exps = meta.facets.experimenter.map((x) => x.value)
  return (
    <div className="stack">
      <Fig title="Functional groups" sub="Classifier assignment to the 46 groups of Baden et al. (2016). Click a bar to filter by that group; outlines show the counts without the group filter."
        right={<Segmented size="sm" value={norm ? 'p' : 'n'} onChange={(v) => setNorm(v === 'p')} options={[{ value: 'n', label: 'counts' }, { value: 'p', label: '%' }]} />}
        foot={<>n = <b>{fmtInt(s.n_selected)}</b>{s.n_unclassified > 0 && <> · {fmtInt(s.n_unclassified)} without group label</>} · RGCs G1–G32, displaced amacrine cells (dACs) G33–G46.
          Group labels are classifier predictions, not anatomical or molecular identities.</>}>
        <SupergroupBar counts={s.supergroups} />
        <GroupBars counts={s.groups} base={filters.groups ? s.facets.group : undefined} selected={filters.groups} onToggle={toggleGroup} normalize={norm} />
      </Fig>

      <div className="grid-2" style={{ marginTop: 26 }}>
        <Fig title="Chirp response quality" foot={<>Dashed line: QI threshold {meta.thresholds.qi_chirp}. Outline: same filters without the quality criterion (n = {fmtInt(s.n_quality_base)}).</>}>
          <HistPlot h={s.hist.chirp_qidx} xTitle="QI chirp" threshold={meta.thresholds.qi_chirp} />
        </Fig>
        <Fig title="Moving-bar response quality" foot={<>Dashed line: QI threshold {meta.thresholds.qi_bar} (preferred direction). {s.hist.bar_qidx.n_missing > 0 && `${fmtInt(s.hist.bar_qidx.n_missing)} selected cells lack a value.`}</>}>
          <HistPlot h={s.hist.bar_qidx} xTitle="QI moving bar" threshold={meta.thresholds.qi_bar} />
        </Fig>
      </div>

      <ScatterExplorer f={f} />

      <SupergroupResponses f={f} />

      <div style={{ marginTop: 26 }}>
        <div className="fig-title">Recording composition</div>
        <div className="fig-sub">Selected cells by experimenter, setup, eye and sex, and the age distribution of the animals.</div>
        <div className="grid-3" style={{ gap: 18 }}>
          <div><div className="eyebrow">Experimenter</div><CategoryBars counts={s.composition.experimenter} order={exps} height={200} /></div>
          <div className="grid-2" style={{ gap: 10 }}>
            <div><div className="eyebrow">Setup</div><CategoryBars counts={s.composition.setupid} height={200} labels={{ '1': 'S1', '2': 'S2', '3': 'S3' }} /></div>
            <div><div className="eyebrow">Eye</div><CategoryBars counts={s.composition.eye} height={200} /></div>
          </div>
          <div className="grid-2" style={{ gap: 10 }}>
            <div><div className="eyebrow">Sex</div><CategoryBars counts={s.composition.animgender} height={200} labels={{ '': 'n/a' }} /></div>
            <div><div className="eyebrow">Region</div><CategoryBars counts={s.composition.region} height={200} /></div>
          </div>
        </div>
        <div className="grid-2" style={{ marginTop: 10 }}>
          <Fig title="Age" foot={<>{s.hist.age_valid?.n_missing ? `${fmtInt(s.hist.age_valid.n_missing)} selected cells without a recorded age (age = 0 in the table).` : 'Age at recording.'}</>}>
            {s.hist.age_valid && <HistPlot h={s.hist.age_valid} xTitle="age (days)" color="#7d8995" />}
          </Fig>
          <Fig title="Group confidence" foot="prob_group: calibrated probability of the assigned group. Fig. 2a of the publication counts cells with prob_group > 0.3.">
            <HistPlot h={s.hist.prob_group} xTitle="prob_group" threshold={0.3} color="#57389a" />
          </Fig>
        </div>
      </div>
    </div>
  )
}

const SCATTER_COLS = ['bar_ds_index', 'bar_os_index', 'chirp_on_off_index', 'chirp_transience_index', 'chirp_qidx', 'bar_qidx', 'prob_group', 'roi_size_um2',
  'bar_ds_pvalue', 'noise_rf_cdia_um', 'ventral_dorsal_pos_um', 'temporal_nasal_pos_um', 'ecc_um', 'age_valid', 'prob_class', 'noise_snr', 'blue_snr', 'green_snr',
  'csl_qidx', 'spots_qidx', 'chirpInt_qidx']

function ScatterExplorer({ f }: { f: FilterSpec }) {
  const { groups } = useApp()
  const [x, setX] = useState('chirp_on_off_index')
  const [y, setY] = useState('bar_ds_index')
  const res = useAsync<any>(() => post('/api/scatter', { filters: f, x, y, max_points: 40000 }), [JSON.stringify(f), x, y])
  const d = res.data
  const plot = useMemo(() => {
    if (!d) return null
    const data: Partial<Data>[] = [{
      type: 'scattergl', mode: 'markers', x: d.x, y: d.y, customdata: d.cell_id,
      text: (d.group as number[]).map((g) => (g > 0 ? `G${g} ${groups.get(g)?.name}` : 'unclassified')),
      marker: { size: 4, color: (d.group as number[]).map((g) => hexA(groups.get(g)?.color || '#8a939c', 0.6)) },
      hovertemplate: `%{text}<br>${COLUMN_LABELS[x] || x}: %{x:.3f}<br>${COLUMN_LABELS[y] || y}: %{y:.3f}<extra>click to open</extra>`,
    } as any]
    return { data, layout: baseLayout({ margin: { l: 56, r: 10, t: 8, b: 44 }, xaxis: axis({ title: { text: COLUMN_LABELS[x] || x } }), yaxis: axis({ title: { text: COLUMN_LABELS[y] || y } }), dragmode: 'zoom' }) }
  }, [d, x, y, groups])
  const opt = SCATTER_COLS.map((c) => <option key={c} value={c}>{COLUMN_LABELS[c] || c}</option>)
  return (
    <div style={{ marginTop: 26 }}>
      <div className="row" style={{ alignItems: 'baseline' }}>
        <div className="fig-title">Functional properties</div>
        <span className="spacer" />
        <label className="xs muted">X <select value={x} onChange={(e) => setX(e.target.value)}>{opt}</select></label>
        <button className="btn small" title="swap axes" onClick={() => { setX(y); setY(x) }}>⇄</button>
        <label className="xs muted">Y <select value={y} onChange={(e) => setY(e.target.value)}>{opt}</select></label>
      </div>
      <div className="fig-sub">Each point is one cell, coloured by functional group. Zoom with the mouse; click a point to open the cell.</div>
      {res.loading && !d && <Loading />}
      {plot && <Plot data={plot.data} layout={plot.layout} height={420} filename="allgcl-scatter" onClick={(e) => { const p = e.points[0] as any; if (p?.customdata != null) navigate(`/cell/${p.customdata}`) }} />}
      {d && (
        <div className="fig-foot">
          n = <b>{fmtInt(d.stats?.n ?? d.n)}</b>{d.n_missing > 0 && <> ({fmtInt(d.n_missing)} selected cells lack a value)</>}
          {d.stats?.pearson_r != null && <> · Pearson r = <b>{d.stats.pearson_r.toFixed(3)}</b> · Spearman ρ = <b>{d.stats.spearman_rho.toFixed(3)}</b></>}
          {d.sampled && <> · showing a random sample of {fmtInt(d.x.length)} points (statistics use all cells)</>}
        </div>
      )}
    </div>
  )
}

/** Mean chirp and bar responses per supergroup, pooled exactly from group means / SDs. */
function pool(gs: GroupSummary[], key: 'chirp8' | 'bar_kernel') {
  const valid = gs.filter((g) => g[key].mean && g[key].n > 0)
  const N = valid.reduce((a, g) => a + g[key].n, 0)
  if (!N) return null
  const T = valid[0][key].mean!.length
  const mean = new Array(T).fill(0), m2 = new Array(T).fill(0)
  for (const g of valid) for (let i = 0; i < T; i++) mean[i] += (g[key].n * ((g[key].mean![i] as number) ?? 0)) / N
  for (const g of valid) for (let i = 0; i < T; i++) {
    const mu = (g[key].mean![i] as number) ?? 0, sd = (g[key].sd![i] as number) ?? 0
    m2[i] += (g[key].n * (sd * sd + (mu - mean[i]) ** 2)) / N
  }
  return { mean, sd: m2.map(Math.sqrt), n: N }
}

function SupergroupResponses({ f }: { f: FilterSpec }) {
  const { meta } = useApp()
  const res = useAsync<any>(() => post('/api/groups', { filters: f }), [JSON.stringify({ ...f, groups: null, supergroups: null })])
  const chirp = useStimPreview('chirp')
  const bar = useStimPreview('bar')
  const barCenter = barCenterTrace(bar.data)
  const rows = useMemo<StackRow[] | null>(() => {
    if (!res.data) return null
    const gs: GroupSummary[] = res.data.groups
    return SUPERGROUP_ORDER.map((k) => meta.labels.supergroups.find((s) => s.key === k)!).map((sg) => {
      const sub = gs.filter((g) => sg.groups.includes(g.id))
      const p = pool(sub, 'chirp8'), pb = pool(sub, 'bar_kernel')
      return { label: sg.label, color: sg.color, chirp: p, bar: pb, hover: `${sg.label} (n = ${(p?.n ?? 0).toLocaleString()})` }
    })
  }, [res.data, meta])
  return (
    <div style={{ marginTop: 26 }}>
      <div className="fig-title">Response fingerprints by supergroup</div>
      <div className="fig-sub">Mean ± 1 SD across selected cells of normalised chirp averages (left; stimulus above, aligned to the first trigger) and of the moving-bar time course (right).</div>
      {res.loading && !rows && <Loading />}
      {rows && <ResponseStack rows={rows} stim={chirp.data?.center} triggerOffset={res.data?.chirp_trigger_offset_s ?? 0} barStim={barCenter}
        barOffset={bar.data?.snippet_offset?.median_s} filename="allgcl-supergroup-responses" />}
      <div className="fig-foot">Supergroup statistics are pooled from per-group means and SDs. Bar time course: SVD time component of the direction-resolved bar responses (reproduces the classifier input; see About).</div>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------- retina
function Retina({ f }: { f: FilterSpec }) {
  const { meta, groups } = useApp()
  const [colorBy, setColorBy] = useState<'supergroup' | 'group' | 'eye'>('supergroup')
  const [showFields, setShowFields] = useState(true)
  const res = useAsync<any>(() => post('/api/retina', { filters: f }), [JSON.stringify(f)])
  const targets = f.groups && f.groups.length ? { groups: f.groups.slice(0, 12), supergroups: [] } : { groups: [], supergroups: f.supergroups?.length ? f.supergroups : SUPERGROUP_ORDER }
  const dens = useAsync<any>(() => post('/api/density', { filters: f, ...targets }), [JSON.stringify(f)])
  const sgColor = useMemo(() => {
    const m = new Map<number, string>()
    for (const s of meta.labels.supergroups) for (const g of s.groups) m.set(g, s.color)
    return m
  }, [meta])
  const plot = useMemo(() => {
    const d = res.data
    if (!d) return null
    const P = d.points
    const col = (P.group as number[]).map((g, i) => colorBy === 'eye' ? (P.eye[i] ? '#c0392b' : '#1f5f8b') : colorBy === 'group' ? (groups.get(g)?.color || '#9aa3ad') : (sgColor.get(g) || '#9aa3ad'))
    const traces: Partial<Data>[] = [{
      type: 'scattergl', mode: 'markers', x: (P.x as number[]).map((v) => v / 1000), y: (P.y as number[]).map((v) => v / 1000), customdata: P.cell_id,
      text: (P.group as number[]).map((g) => (g > 0 ? `G${g} ${groups.get(g)?.name}` : 'unclassified')),
      marker: { size: 3, color: col, opacity: 0.55 }, hovertemplate: '%{text}<br>(%{x:.2f}, %{y:.2f}) mm<extra>click to open</extra>',
    } as any]
    if (showFields) {
      const F = d.fields
      traces.push({ type: 'scatter', mode: 'markers', x: (F.x as number[]).map((v) => v / 1000), y: (F.y as number[]).map((v) => v / 1000), text: F.key,
        marker: { size: 9, symbol: 'square-open', color: 'rgba(27,38,49,0.55)', line: { width: 1 } },
        customdata: (F.n as number[]).map((n, i) => [n, F.eye[i], F.setup[i]]),
        hovertemplate: '%{text}<br>%{customdata[0]} selected cells · %{customdata[1]} eye · setup %{customdata[2]}<extra>recording field</extra>' } as any)
    }
    traces.push({ type: 'scatter', mode: 'markers', x: [0], y: [0], marker: { size: 11, color: '#1b2631' }, hovertemplate: 'optic disc<extra></extra>' } as any)
    return { traces, layout: retinaLayout() }
  }, [res.data, colorBy, showFields, groups, sgColor])
  const d = res.data
  return (
    <div>
      <div className="row" style={{ marginBottom: 6 }}>
        <span className="xs muted">Colour</span>
        <Segmented size="sm" value={colorBy} onChange={setColorBy} options={[{ value: 'supergroup', label: 'supergroup' }, { value: 'group', label: 'group' }, { value: 'eye', label: 'eye' }]} />
        <label className="check xs"><input type="checkbox" checked={showFields} onChange={(e) => setShowFields(e.target.checked)} /> recording fields</label>
      </div>
      <div className="grid-2" style={{ gridTemplateColumns: 'minmax(0, 1.15fr) minmax(0, 1fr)' }}>
        <Fig foot={d && <>n = <b>{fmtInt(d.n_with_location)}</b> cells with retinal position ({pct(d.n_with_location, d.n_selected)} of selected); {fmtInt(d.n_missing_location)} without position are not shown.
          {colorBy === 'eye' && <> Blue: left eye, red: right eye.</>}</>}>
          {!plot ? <Loading /> : <Plot data={plot.traces} layout={plot.layout} height={560} filename="allgcl-retina"
            onClick={(e) => { const p = e.points[0] as any; if (p && p.curveNumber === 0 && p.customdata != null) navigate(`/cell/${p.customdata}`) }} />}
        </Fig>
        <div>
          <div className="fig-title">Relative density</div>
          <div className="fig-sub">{targets.groups.length ? 'Selected groups' : 'Supergroups'} relative to all selected cells with position — Gaussian KDE ratio within 2 mm of the optic disc (method of Fig. 4).</div>
          {dens.loading && !dens.data && <Loading text="Computing density maps…" />}
          {dens.data && <DensityGrid d={dens.data} targets={targets} />}
        </div>
      </div>
      <div className="note" style={{ marginTop: 18 }}>
        <b>Coordinates.</b> Positions are given relative to the optic disc in retinal coordinates (dorsal up). Left and right eyes are pooled in anatomical
        coordinates, as in the publication; following Fig. 4, nasal is plotted to the left and temporal to the right (x = −temporal_nasal_pos_um).
        Cells of the same recording field share nearly the same position (field ≈ 100 × 100 µm).
      </div>
    </div>
  )
}

function DensityGrid({ d, targets }: { d: any; targets: { groups: number[]; supergroups: string[] } }) {
  const { meta, groups } = useApp()
  const items = [
    ...targets.groups.map((g) => ({ key: `g:${g}`, label: `G${g} ${groups.get(g)?.name}`, color: groups.get(g)?.color })),
    ...targets.supergroups.map((s) => { const sg = meta.labels.supergroups.find((x) => x.key === s)!; return { key: `s:${s}`, label: sg.label, color: sg.color } }),
  ]
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: 10 }}>
      {items.map((it) => {
        const m = d.maps[it.key]
        if (!m) return null
        if (m.n < 30) return <div key={it.key}><div className="xs"><b style={{ fontWeight: 600 }}>{it.label}</b> <span className="muted">n = {fmtInt(m.n)}</span></div>
          <div className="empty" style={{ height: 150, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>fewer than 30 cells — no density estimate</div></div>
        const R = 2.1
        const lay = retinaLayout({ margin: { l: 4, r: 4, t: 4, b: 4 } })
        ;(lay as any).xaxis = { ...(lay as any).xaxis, range: [-R, R], visible: false }
        ;(lay as any).yaxis = { ...(lay as any).yaxis, range: [-R, R], visible: false }
        ;(lay as any).annotations = (lay as any).annotations.slice(0, 4).map((a: any) => ({ ...a, x: a.x * 0.74, y: a.y * 0.74 }))
        return (
          <div key={it.key}>
            <div className="xs" style={{ display: 'flex', gap: 6, alignItems: 'center' }}><span style={{ width: 8, height: 8, background: it.color, borderRadius: 2 }} />
              <b style={{ fontWeight: 600 }}>{it.label}</b><span className="muted">n = {fmtInt(m.n)}</span></div>
            <Plot data={[densityTrace(d.grid, m.log2, false) as any]} layout={lay} height={170} config={{ displayModeBar: false }} />
          </div>
        )
      })}
      <div style={{ gridColumn: '1 / -1' }}><DensityLegend /><div className="xs muted" style={{ marginTop: 4 }}>log₂ density ratio clipped to 50–200 % (blue: under-, red: over-represented). n = {fmtInt(d.n_all)} cells with position.</div></div>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------- cells
const COLS: { key: string; label: string; num?: boolean; fmt?: (v: any, r: any) => any; title?: string }[] = [
  { key: 'uid', label: 'Cell', fmt: (_v, r) => (
    <span style={{ whiteSpace: 'nowrap', display: 'block', lineHeight: 1.3 }}>
      <b style={{ fontWeight: 600 }}>ROI {r.roi_id}</b> <span className="muted">· {r.field}</span><br />
      <span className="xs muted">{r.experimenter.replace('Experimenter_', 'Exp. ')} · {r.date} · {r.exp_num} {r.region}</span>
    </span>) },
  { key: 'group_id_int', label: 'Group', fmt: (v) => <GroupBadge id={v} small /> },
  { key: 'prob_group', label: 'Conf.', num: true, fmt: (v) => fmt(v, 2), title: 'prob_group' },
  { key: 'chirp_qidx', label: 'QI chirp', num: true, fmt: (v) => fmt(v, 2) },
  { key: 'bar_qidx', label: 'QI bar', num: true, fmt: (v) => fmt(v, 2) },
  { key: 'bar_ds_index', label: 'DSi', num: true, fmt: (v) => fmt(v, 2) },
  { key: 'bar_os_index', label: 'OSi', num: true, fmt: (v) => fmt(v, 2) },
  { key: 'chirp_on_off_index', label: 'OOi', num: true, fmt: (v) => fmt(v, 2) },
  { key: 'roi_size_um2', label: 'Area', num: true, fmt: (v) => fmt(v, 0), title: 'ROI area (µm²)' },
  { key: 'ventral_dorsal_pos_um', label: 'V–D', num: true, fmt: (v) => fmt(v, 0), title: 'ventral–dorsal position (µm)' },
  { key: 'temporal_nasal_pos_um', label: 'T–N', num: true, fmt: (v) => fmt(v, 0), title: 'temporal–nasal position (µm)' },
  { key: 'eye', label: 'Eye' },
  { key: 'stim', label: 'Extra stimuli', fmt: (_v, r) => <span className="xs muted">{[r.has_chirpInt && 'chirpInt', r.has_csl && 'CSL', r.has_spots && 'spots', r.has_blue && 'colour', r.has_noise && 'noise', r.has_shifty_noise && 'shifty', r.has_mc && 'movie'].filter(Boolean).join(' · ')}</span> },
]

function Cells({ f }: { f: FilterSpec }) {
  const { filters, setFilters } = useApp()
  const [sort, setSort] = useState('cell_id')
  const [desc, setDesc] = useState(false)
  const [page, setPage] = useState(0)
  const [q, setQ] = useState(filters.search || '')
  const per = 50
  useEffect(() => setPage(0), [JSON.stringify(f), sort, desc])
  useEffect(() => { const t = setTimeout(() => { if ((q || null) !== filters.search) setFilters((p) => ({ ...p, search: q || null })) }, 300); return () => clearTimeout(t) }, [q])
  const res = useAsync<any>(() => post('/api/cells', { filters: f, sort, desc, offset: page * per, limit: per }), [JSON.stringify(f), sort, desc, page])
  const d = res.data
  const pages = d ? Math.ceil(d.total / per) : 0
  const clickSort = (k: string) => { if (k === 'stim' || k === 'uid') k = 'cell_id'; if (k === sort) setDesc(!desc); else { setSort(k); setDesc(true) } }
  return (
    <div>
      <div className="row" style={{ marginBottom: 10 }}>
        <input type="search" placeholder="Search cell ID, e.g. Experimenter_4_2021-11-25 or GCL2_39" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 380 }} />
        <span className="spacer" />
        {d && <span className="small muted">{fmtInt(d.total)} cells · page {page + 1} / {Math.max(1, pages)}</span>}
        <button className="btn small" disabled={page === 0} onClick={() => setPage(page - 1)}>‹ Prev</button>
        <button className="btn small" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next ›</button>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table className="data">
          <thead><tr>{COLS.map((c) => (
            <th key={c.key} className={`sortable ${c.num ? 'num' : ''}`} title={c.title} onClick={() => clickSort(c.key)}>
              {c.label}{sort === c.key ? (desc ? ' ↓' : ' ↑') : ''}
            </th>))}</tr></thead>
          <tbody>
            {d?.rows.map((r: any) => (
              <tr key={r.cell_id} className="click" onClick={() => (window.location.hash = cellHref(r.uid))}>
                {COLS.map((c) => <td key={c.key} className={c.num ? 'num' : ''}>{c.fmt ? c.fmt(r[c.key], r) : r[c.key] ?? '–'}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {res.loading && <Loading />}
      {d && d.total === 0 && <div className="empty">No cells match.</div>}
      <div className="fig-foot">Click a row to open the cell. Sorting uses all selected cells; missing values are listed last.</div>
    </div>
  )
}
