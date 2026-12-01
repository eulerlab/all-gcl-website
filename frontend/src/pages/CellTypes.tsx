import { useMemo } from 'react'
import type { Data } from 'plotly.js'
import Plot from '../components/Plot'
import { GroupBadge, Loading, Q, Segmented, Spark, StimSpark } from '../components/ui'
import { post } from '../lib/api'
import { fmt, fmtInt } from '../lib/format'
import { useAsync, useDebounced } from '../lib/hooks'
import { cellHref, navigate, useRoute } from '../lib/router'
import { filtersQuery, useApp } from '../lib/state'
import type { FilterSpec, GroupSummary } from '../lib/types'
import { DensityLegend, densityTrace, retinaLayout } from '../plots/charts'
import { alignStim, barCenterTrace, useStimPreview } from '../plots/responses'
import { ResponseStack, type StackRow } from '../plots/stack'
import { axis, band, baseLayout, hexA, SUPERGROUP_ORDER } from '../plots/theme'

const MAX_SEL = 6
const MIN_DENSITY_N = 30

export default function CellTypes() {
  const r = useRoute()
  const { meta, filters, setFilters } = useApp()
  const sel = (r.params.get('g') || '').split(',').map(Number).filter((x) => x >= 1 && x <= 46)
  const setSel = (s: number[]) => {
    const p = new URLSearchParams(r.params)
    if (s.length) p.set('g', s.join(','))
    else p.delete('g')
    navigate(`/types?${p.toString()}`, true)
  }
  const toggle = (g: number) => setSel(sel.includes(g) ? sel.filter((x) => x !== g) : [...sel, g].slice(-MAX_SEL))
  const base: FilterSpec = useDebounced({ ...filters, groups: null, supergroups: null }, 200)
  const key = JSON.stringify(base)
  const over = useAsync<any>(() => post('/api/groups', { filters: base }), [key])
  const total = over.data ? (over.data.groups as GroupSummary[]).reduce((a, g) => a + g.n, 0) : 0
  return (
    <div className="page">
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <div className="prose">
          <div className="eyebrow">Functional classification</div>
          <h2 style={{ marginTop: 6 }}>Cell types</h2>
          <p className="lede" style={{ marginTop: 12, fontSize: '1.25rem' }}>
            46 functional groups of the mouse ganglion cell layer — 32 RGC and 14 displaced amacrine cell groups — following Baden et al. (2016).
            Select up to {MAX_SEL} groups to compare their responses, properties and retinal distributions.
          </p>
        </div>
      </div>
      <div className="note" style={{ margin: '14px 0 18px' }}>
        <b>Interpretation.</b> Group labels are predictions of a random-forest classifier that maps each cell onto the reference taxonomy of Baden et al. (2016) using chirp and
        moving-bar responses, direction-selectivity p-value and soma size; the confidence is the classifier's calibrated probability. They are functional labels — not anatomical
        or molecular identities — and dACs (G33–G46) are amacrine cells whose somata lie in the GCL.
      </div>
      <div className="row" style={{ marginBottom: 14 }}>
        <span className="xs muted">Cells</span>
        <Segmented size="sm" value={filters.quality === 'all' ? 'all' : 'responsive'} onChange={(v) => setFilters((f) => ({ ...f, quality: v }))}
          options={[{ value: 'responsive', label: 'responsive' }, { value: 'all', label: 'all ROIs' }]} />
        <span className="xs muted" style={{ marginLeft: 8 }}>min. confidence {filters.min_prob_group.toFixed(2)}</span>
        <input type="range" min={0} max={0.9} step={0.05} value={filters.min_prob_group} onChange={(e) => setFilters((f) => ({ ...f, min_prob_group: +e.target.value }))} />
        {over.data && <span className="small muted">{fmtInt(total)} classified cells</span>}
        <span className="spacer" />
        <a className="btn small" href={`#/explore${filtersQuery({ ...filters, groups: sel.length ? sel : null })}`}>Open selection in Explore →</a>
        {sel.length > 0 && <button className="btn small" onClick={() => setSel([])}>Clear selection</button>}
      </div>
      {!over.data ? <Loading /> : <Overview gs={over.data.groups} sel={sel} toggle={toggle} total={total} chirpOffset={over.data.chirp_trigger_offset_s ?? 0} />}
      {sel.length > 0 && over.data && <Compare sel={sel} base={base} />}
      {sel.length === 0 && <div className="empty" style={{ marginTop: 26 }}>Click one or more groups above to compare them.</div>}
      <p className="xs muted" style={{ marginTop: 30 }}>Group names and the cluster → group → supergroup hierarchy are taken from the gcl_classifier repository. The publication groups G29–G32 as
        “Uncertain RGCs”; the classifier labels them “Unc. ON” (G29–30) and “Unc. SbC” (G31–32). {meta.labels.groups.length} groups.</p>
    </div>
  )
}

/** Sampling interval of chirp_8Hz_average_norm and of the moving-bar time course (s). */
const DT8 = 0.128
const SPARK_H = 52

function Overview({ gs, sel, toggle, total, chirpOffset }: { gs: GroupSummary[]; sel: number[]; toggle: (g: number) => void; total: number; chirpOffset: number }) {
  const { meta, groups } = useApp()
  const maxN = Math.max(...gs.map((g) => g.n), 1)
  const byId = new Map(gs.map((g) => [g.id, g]))
  const chirpPrev = useStimPreview('chirp')
  const barPrev = useStimPreview('bar')
  const nChirp = gs.find((g) => g.chirp8?.mean?.length)?.chirp8.mean!.length ?? 260
  const nBar = gs.find((g) => g.bar_kernel?.mean?.length)?.bar_kernel.mean!.length ?? 32
  // chirp: first trigger at the median trigger offset of the selected cells (as in the comparison figure)
  const chirpStim = chirpPrev.data?.center ? alignStim(chirpPrev.data.center, chirpOffset) : null
  // bar: light at the field centre during one sweep; the time course starts snippet_offset after the direction trigger
  const barCenter = barCenterTrace(barPrev.data)
  const barOff = barPrev.data?.snippet_offset?.median_s
  const barStim = barCenter && barOff != null ? alignStim(barCenter, -barOff) : null
  return (
    <div className="typegrid">
      <div className="hdr">Group</div><div className="hdr c-name">Name</div><div className="hdr c-cells">Cells</div><div className="hdr">Mean chirp response ± SD (33 s)</div>
      <div className="hdr">Bar time course</div><div className="hdr" title="mean prob_group">Conf.</div>
      <div className="stimrow" />
      <div className="stimrow c-name xs muted">Stimulus (light intensity at the field centre)</div>
      <div className="stimrow c-cells" />
      <div className="stimrow">{chirpStim ? <StimSpark t={chirpStim.t} y={chirpStim.y} tMax={(nChirp - 1) * DT8} width={300} height={30} /> : null}</div>
      <div className="stimrow" title={barOff != null ? `bar covers the field centre; time course starts ${barOff.toFixed(2)} s after each direction trigger (median over cells)` : undefined}>
        {barStim ? <StimSpark t={barStim.t} y={barStim.y} tMax={(nBar - 1) * DT8} width={110} height={30} /> : null}</div>
      <div className="stimrow" />
      {SUPERGROUP_ORDER.map((k) => {
        const sg = meta.labels.supergroups.find((s) => s.key === k)!
        const n = sg.groups.reduce((a, id) => a + (byId.get(id)?.n || 0), 0)
        return [
          <div key={`h${k}`} className="sg-head"><span className="sw" style={{ background: sg.color }} />{sg.label}
            <span className="small muted" style={{ fontFamily: 'var(--font-body)', fontWeight: 400 }}>G{sg.groups[0]}–G{sg.groups[sg.groups.length - 1]} · {fmtInt(n)} cells · {((100 * n) / (total || 1)).toFixed(1)} %</span></div>,
          ...sg.groups.map((id) => {
            const g = byId.get(id)!
            const gi = groups.get(id)!
            const on = sel.includes(id)
            return (
              <div key={id} className={`typerow ${on ? 'sel' : ''}`} onClick={() => toggle(id)} title="click to select for comparison">
                <div><b style={{ color: gi.color }}>{gi.label}</b></div>
                <div className="small c-name" style={{ paddingRight: 8 }}>{gi.name}</div>
                <div className="small c-cells" style={{ fontVariantNumeric: 'tabular-nums', flexDirection: 'column', alignItems: 'flex-start', justifyContent: 'center' }}>
                  {fmtInt(g?.n)}<span className="nbar" style={{ width: 60, flex: 'none', height: 4 }}><span style={{ width: `${(100 * (g?.n || 0)) / maxN}%`, background: gi.color }} /></span>
                </div>
                <div>{g?.n ? <Spark y={g.chirp8.mean} sd={g.chirp8.sd} color={gi.color} width={300} height={SPARK_H} /> : <span className="xs muted">no cells</span>}</div>
                <div>{g?.n ? <Spark y={g.bar_kernel.mean} sd={g.bar_kernel.sd} color={gi.color} width={110} height={SPARK_H} /> : null}</div>
                <div className="small" style={{ fontVariantNumeric: 'tabular-nums' }}>{fmt(g?.mean_prob_group, 2)}</div>
              </div>
            )
          }),
        ]
      })}
    </div>
  )
}

const FEATS: { key: string; label: string; unit?: string }[] = [
  { key: 'bar_ds_index', label: 'DSi' }, { key: 'bar_os_index', label: 'OSi' }, { key: 'chirp_on_off_index', label: 'On-Off index' },
  { key: 'chirp_transience_index', label: 'Transience index' }, { key: 'roi_size_um2', label: 'ROI area', unit: 'µm²' },
  { key: 'noise_rf_cdia_um', label: 'RF diameter', unit: 'µm' }, { key: 'chirp_qidx', label: 'QI chirp' }, { key: 'bar_qidx', label: 'QI bar' },
  { key: 'prob_group', label: 'Group confidence' }, { key: 'age_valid', label: 'Age', unit: 'days' },
]

function Compare({ sel, base }: { sel: number[]; base: FilterSpec }) {
  const { meta, groups } = useApp()
  const key = JSON.stringify(base)
  const det = useAsync<any>(() => post('/api/groups', { filters: base, groups: sel, detail: true }), [key, sel.join(',')])
  const dens = useAsync<any>(() => post('/api/density', { filters: base, groups: sel }), [key, sel.join(',')])
  const chirp = useStimPreview('chirp')
  const bar = useStimPreview('bar')
  const barCenter = barCenterTrace(bar.data)
  const d = det.data
  const gs: GroupSummary[] = d?.groups || []

  const stackRows = useMemo<StackRow[]>(() => gs.map((g) => {
    const gi = groups.get(g.id)!
    return { label: `${gi.label}`, color: gi.color, chirp: g.chirp8, bar: g.bar_kernel, hover: `${gi.label} ${gi.name} (n = ${g.n.toLocaleString()})` }
  }), [gs, groups])

  const smallPlots = useMemo(() => {
    if (!d) return null
    const trf: Partial<Data>[] = [], pol: Partial<Data>[] = []
    for (const g of gs) {
      const gi = groups.get(g.id)!
      if (g.noise_trf?.mean && g.noise_trf.n > 0 && d.rf_time) trf.push(...band(d.rf_time, g.noise_trf.mean, g.noise_trf.sd!, gi.color, `${gi.label} (n = ${g.noise_trf.n})`))
      if (g.tuning_aligned?.mean) {
        const th = [0, 45, 90, 135, 180, 225, 270, 315, 0]
        const r = [...g.tuning_aligned.mean, g.tuning_aligned.mean[0]]
        pol.push({ type: 'scatterpolar', theta: th, r, mode: 'lines', line: { color: gi.color, width: 1.8 }, fill: 'toself', fillcolor: hexA(gi.color, 0.06), name: gi.label,
          hovertemplate: `${gi.label} %{theta}°: %{r:.2f}<extra></extra>` } as any)
      }
    }
    const lay = (x: string, y: string) => baseLayout({ margin: { l: 50, r: 8, t: 6, b: 40 }, xaxis: axis({ title: { text: x } }), yaxis: axis({ title: { text: y } }) })
    const polLay = baseLayout({ margin: { l: 30, r: 30, t: 20, b: 20 }, polar: { radialaxis: { range: [0, 1.05], showticklabels: false, gridcolor: '#eceff2' },
      angularaxis: { direction: 'counterclockwise', rotation: 0, tickvals: [0, 90, 180, 270], ticktext: ['pref.', '+90°', '180°', '−90°'], gridcolor: '#eceff2' } } as any })
    return { trf, pol, trfLay: lay('time relative to response (s)', 'temporal RF'), polLay }
  }, [d, gs, groups])

  const featPlot = (fk: string, label: string, unit?: string) => {
    const traces: Partial<Data>[] = gs.filter((g) => g.features?.[fk]?.q).map((g) => {
      const gi = groups.get(g.id)!
      const q = g.features![fk].q!
      return { type: 'box', name: gi.label, x: [gi.label], q1: [q[1]], median: [q[2]], q3: [q[3]], lowerfence: [q[0]], upperfence: [q[4]], mean: [g.features![fk].mean],
        marker: { color: gi.color }, line: { color: gi.color, width: 1.3 }, fillcolor: hexA(gi.color, 0.2), boxpoints: false, hoverinfo: 'y' } as any
    })
    const lay = baseLayout({ margin: { l: 44, r: 6, t: 22, b: 26 }, title: { text: `${label}${unit ? ` (${unit})` : ''}`, font: { size: 12 }, x: 0.02, xanchor: 'left' } as any,
      xaxis: axis({ fixedrange: true, showgrid: false }), yaxis: axis({ fixedrange: true }) })
    return <Plot data={traces} layout={lay} height={190} config={{ displayModeBar: false }} />
  }

  if (det.loading && !d) return <Loading text="Computing group summaries…" />
  return (
    <div className="section">
      <div className="section-head">
        <h3>Comparison</h3>
        <span className="desc">{gs.map((g) => <span key={g.id} style={{ marginRight: 12 }}><GroupBadge id={g.id} showName={false} /> n = {fmtInt(g.n)}</span>)}</span>
      </div>
      {gs.some((g) => g.n < 20) && <div className="note warn" style={{ marginBottom: 12 }}>Some selected groups contain fewer than 20 cells; averages and distributions are unreliable.</div>}
      {gs.length > 0 && <><div className="fig-title">Chirp and moving-bar responses</div>
        <div className="fig-sub">Mean ± 1 SD of the normalised chirp trial averages (chirp_8Hz_average_norm) and of the moving-bar time course. Chirp stimulus aligned to the first trigger (median offset of the selected cells); bar stimulus = light at the field centre during one sweep, placed by the median start of the bar snippets after their direction trigger (all cells).</div>
        <ResponseStack rows={stackRows} stim={chirp.data?.center} triggerOffset={d?.chirp_trigger_offset_s ?? 0} barStim={barCenter}
          barOffset={bar.data?.snippet_offset?.median_s} rowHeight={68} filename="allgcl-group-responses" />
        <div className="xs muted" style={{ marginTop: 2 }}>{gs.map((g) => `${groups.get(g.id)!.label} ${groups.get(g.id)!.name}: n = ${fmtInt(g.n)}`).join(' · ')}</div></>}
      {smallPlots && (
        <div className="grid-2" style={{ marginTop: 18, maxWidth: 800 }}>
          <div><div className="fig-title" style={{ fontSize: '1rem' }}>Direction tuning <Q tip="Each cell's tuning curve is rotated so that its stored preferred direction lies at 0° (nearest 45° bin) and normalised to max 1, then averaged. Rotating removes the dependence on absolute direction (which differs between setups) but makes even untuned cells look slightly peaked at 0°." /></div>
            <Plot data={smallPlots.pol} layout={smallPlots.polLay} height={240} />
            <div className="fig-foot">Mean tuning aligned to each cell's preferred direction.</div></div>
          <div><div className="fig-title" style={{ fontSize: '1rem' }}>Temporal RF (dense noise)</div>
            {smallPlots.trf.length ? <Plot data={smallPlots.trf} layout={smallPlots.trfLay} height={240} /> : <div className="empty">No dense-noise RFs for these groups.</div>}
            <div className="fig-foot">Only cells recorded with dense noise ({gs.map((g) => `${groups.get(g.id)!.label}: ${g.noise_trf?.n ?? 0}`).join(', ')}). Stored temporal RFs are scaled to
              max |x| = 1 and their sign is not tied to polarity (which is carried by the spatial RF; see About), so averages mainly show kinetics.</div></div>
        </div>
      )}
      <div className="fig-title" style={{ marginTop: 24 }}>Functional and experimental properties</div>
      <div className="fig-sub">Boxes: 25th–75th percentile with median; whiskers: 10th–90th percentile (cf. Fig. 3f).</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 10 }}>
        {FEATS.map((f) => <div key={f.key}>{featPlot(f.key, f.label, f.unit)}</div>)}
        <div>{(() => {
          const traces = gs.filter((g) => g.cells_per_field?.q).map((g) => {
            const gi = groups.get(g.id)!, q = g.cells_per_field!.q!
            return { type: 'box', name: gi.label, x: [gi.label], q1: [q[1]], median: [q[2]], q3: [q[3]], lowerfence: [q[0]], upperfence: [q[4]], mean: [g.cells_per_field!.mean],
              marker: { color: gi.color }, line: { color: gi.color, width: 1.3 }, fillcolor: hexA(gi.color, 0.2), boxpoints: false } as any
          })
          return <Plot data={traces} layout={baseLayout({ margin: { l: 44, r: 6, t: 22, b: 26 }, title: { text: 'Cells per field', font: { size: 12 }, x: 0.02, xanchor: 'left' } as any, xaxis: axis({ fixedrange: true }), yaxis: axis({ fixedrange: true }) })} height={190} config={{ displayModeBar: false }} />
        })()}</div>
      </div>

      <div className="grid-2" style={{ marginTop: 24 }}>
        <div>
          <div className="fig-title">Retinal distribution</div>
          <div className="fig-sub">Relative density vs. all selected cells (Fig. 4 method; log₂ ratio, 50–200 %). Nasal left, dorsal up.</div>
          {dens.loading && !dens.data && <Loading text="Computing density maps…" />}
          {dens.data && <DensityLegend />}
          {dens.data && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: 8 }}>
              {sel.map((g) => {
                const m = dens.data.maps[`g:${g}`]
                if (!m) return null
                if (m.n < MIN_DENSITY_N) return <div key={g}><div className="xs"><GroupBadge id={g} showName={false} /> <span className="muted">n = {fmtInt(m.n)} with position</span></div>
                  <div className="empty" style={{ height: 150, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>fewer than {MIN_DENSITY_N} cells — no density estimate</div></div>
                const lay = retinaLayout({ margin: { l: 2, r: 2, t: 2, b: 2 } }) as any
                lay.xaxis = { ...lay.xaxis, range: [-2.1, 2.1], visible: false }
                lay.yaxis = { ...lay.yaxis, range: [-2.1, 2.1], visible: false }
                lay.annotations = lay.annotations.slice(0, 4).map((a: any) => ({ ...a, x: a.x * 0.74, y: a.y * 0.74 }))
                return <div key={g}><div className="xs"><GroupBadge id={g} showName={false} /> <span className="muted">n = {fmtInt(m.n)} with position</span></div>
                  <Plot data={[densityTrace(dens.data.grid, m.log2, false) as any]} layout={lay} height={170} config={{ displayModeBar: false }} /></div>
              })}
            </div>
          )}
        </div>
        <div>
          <div className="fig-title">Classification certainty</div>
          <div className="fig-sub">Mean classifier probability that cells of each selected group assign to other groups — which groups they are most often confused with.</div>
          <table className="data">
            <thead><tr><th>Group</th><th className="num">mean conf.</th><th>Most competing groups (mean probability)</th></tr></thead>
            <tbody>{gs.map((g) => {
              const mp = g.mean_group_probability || []
              const comp = mp.map((p, i) => ({ id: i + 1, p })).filter((x) => x.id !== g.id).sort((a, b) => b.p - a.p).slice(0, 3)
              return <tr key={g.id}><td><GroupBadge id={g.id} showName={false} /></td><td className="num">{fmt(mp[g.id - 1], 2)}</td>
                <td className="small">{comp.map((c) => <span key={c.id} style={{ marginRight: 10 }}>{groups.get(c.id)!.label} <span className="muted">{c.p.toFixed(2)}</span></span>)}</td></tr>
            })}</tbody>
          </table>
          <div className="fig-title" style={{ marginTop: 18 }}>Recording composition</div>
          <table className="data">
            <thead><tr><th>Group</th><th>Eye L / R</th><th>Sex F / M</th><th>Setups</th><th className="num">Fields</th></tr></thead>
            <tbody>{gs.map((g) => {
              const c = g.composition || {}
              const pc = (o: Record<string, number> | undefined, k: string) => { const t = Object.values(o || {}).reduce((a, b) => a + b, 0); return t ? `${Math.round((100 * ((o || {})[k] || 0)) / t)}` : '–' }
              return <tr key={g.id}><td><GroupBadge id={g.id} showName={false} /></td><td className="small">{pc(c.eye, 'left')} / {pc(c.eye, 'right')} %</td>
                <td className="small">{pc(c.animgender, 'female')} / {pc(c.animgender, 'male')} %</td>
                <td className="small">{Object.entries(c.setupid || {}).map(([k, v]) => `S${k}: ${v}`).join(', ')}</td><td className="num">{fmtInt(g.n_fields)}</td></tr>
            })}</tbody>
          </table>
          <ExampleCells sel={sel} base={base} />
        </div>
      </div>
      <p className="xs muted" style={{ marginTop: 10 }}>{meta.derived.chirp_mean}</p>
    </div>
  )
}

function ExampleCells({ sel, base }: { sel: number[]; base: FilterSpec }) {
  const res = useAsync<any[]>(() => Promise.all(sel.map((g) => post('/api/cells', { filters: { ...base, groups: [g] }, sort: 'prob_group', desc: true, limit: 4 }))), [JSON.stringify(base), sel.join(',')])
  if (!res.data) return null
  return (
    <div>
      <div className="fig-title" style={{ marginTop: 18 }}>Example cells</div>
      <div className="fig-sub">Highest-confidence cells of each group.</div>
      {res.data.map((d, i) => (
        <div key={sel[i]} className="row-tight small" style={{ marginBottom: 4 }}>
          <GroupBadge id={sel[i]} showName={false} />
          {d.rows.map((r: any) => <a key={r.cell_id} href={cellHref(r.uid)} className="mono" style={{ fontSize: 11 }}>{r.field}/ROI {r.roi_id} ({fmt(r.prob_group, 2)})</a>)}
        </div>
      ))}
    </div>
  )
}
