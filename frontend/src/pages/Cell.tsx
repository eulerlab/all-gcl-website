import { useEffect, useMemo, useRef, useState } from 'react'
import type { Data } from 'plotly.js'
import NaturalMovieView from '../components/NaturalMovieView'
import Plot from '../components/Plot'
import { ErrorBox, GroupBadge, Loading, Q } from '../components/ui'
import { b64ToU8, downloadCellJson, get, STATIC } from '../lib/api'
import { fmt, rad2deg, STIM_LABELS } from '../lib/format'
import { useAsync } from '../lib/hooks'
import { navigate } from '../lib/router'
import { useApp } from '../lib/state'
import { retinaLayout } from '../plots/charts'
import { BarDirections, BarPolar, KernelPlot, motionArrow, RFPlot, SnippetPlot, TracePlot, useStimPreview } from '../plots/responses'
import { hexA } from '../plots/theme'

type StimTab = 'chirp' | 'bar' | 'rf' | 'color' | 'chirpInt' | 'csl' | 'spots' | 'mc'

export default function Cell({ uid }: { uid: string }) {
  const { groups } = useApp()
  const res = useAsync<any>(() => get(`/api/cell/${encodeURIComponent(uid)}`), [uid])
  const c = res.data
  const [tab, setTab] = useState<StimTab>('chirp')
  useEffect(() => {
    if (c && /^\d+$/.test(uid)) navigate(`/cell/${encodeURIComponent(c.meta.uid)}`, true)
  }, [c, uid])
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!c || (e.target as HTMLElement)?.tagName === 'INPUT') return
      if (e.key === 'ArrowLeft' && c.field.prev) navigate(`/cell/${encodeURIComponent(c.field.prev)}`)
      if (e.key === 'ArrowRight' && c.field.next) navigate(`/cell/${encodeURIComponent(c.field.next)}`)
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [c])
  if (res.error) return <div className="page"><ErrorBox error={res.error} /><p><a href="#/explore?tab=cells">Back to the cell browser</a></p></div>
  if (!c) return <div className="page"><Loading text="Loading cell…" /></div>
  const m = c.meta
  const g = groups.get(c.group)
  const color = g?.color || '#1b2631'
  const st = c.stimuli
  const tabs: { key: StimTab; label: string; ok: boolean }[] = [
    { key: 'chirp', label: 'Chirp', ok: st.chirp },
    { key: 'bar', label: 'Moving bar', ok: st.bar },
    { key: 'rf', label: 'Receptive field', ok: st.noise || st.shifty_noise },
    { key: 'color', label: 'Colour centre–surround', ok: st.blue || st.green },
    { key: 'chirpInt', label: 'Interleaved chirp', ok: st.chirpInt },
    { key: 'csl', label: 'Contrast saturation', ok: st.csl },
    { key: 'spots', label: 'Spot sizes', ok: st.spots },
    { key: 'mc', label: 'Natural movie', ok: st.mc },
  ]
  const active = tabs.find((t) => t.key === tab && t.ok) ? tab : 'chirp'
  return (
    <div className="page">
      <div className="cell-head">
        <div>
          <div className="crumbs">
            <a href="#/explore?tab=cells">Cells</a> / {m.experimenter} · {m.date} · experiment {m.exp_num} ({m.region}) · field {m.field}
          </div>
          <h2 style={{ fontSize: '2.3rem' }}>ROI {m.roi_id} <span className="muted" style={{ fontSize: '1.2rem', fontWeight: 400 }}>· field {m.field}</span></h2>
          <div className="row" style={{ marginTop: 8, gap: 14 }}>
            <span style={{ fontSize: 15 }}><GroupBadge id={c.group} /></span>
            <span className="badge">{g?.classifier_supergroup ?? '–'} · {g?.cls ?? '–'}</span>
            <span className="badge" title="prob_group">confidence {fmt(m.prob_group, 2)}</span>
            {m.responsive ? <span className="badge" style={{ color: '#1f7a55' }}>responsive</span> : <span className="badge pill-warn">below quality criterion</span>}
          </div>
        </div>
        <span className="spacer" />
        <div className="row-tight">
          <button className="btn small" disabled={!c.field.prev} onClick={() => navigate(`/cell/${encodeURIComponent(c.field.prev)}`)} title="previous ROI in this field (←)">‹ ROI</button>
          <span className="xs muted">{c.field.index + 1} / {c.field.n}</span>
          <button className="btn small" disabled={!c.field.next} onClick={() => navigate(`/cell/${encodeURIComponent(c.field.next)}`)} title="next ROI in this field (→)">ROI ›</button>
          <button className="btn small" onClick={() => downloadCellJson(m.uid)} title="All metadata and response arrays of this cell as JSON">Download JSON</button>
        </div>
      </div>

      <div className="cell-layout">
        <aside>
          <Classification c={c} />
          <FieldView c={c} />
          <Metadata m={m} />
          <MiniRetina m={m} color={color} />
        </aside>
        <div>
          <div className="row" style={{ marginBottom: 6 }}>
            <Metric v={fmt(m.chirp_qidx, 2)} l="QI chirp" warn={m.chirp_qidx != null && m.chirp_qidx <= 0.35} />
            <Metric v={fmt(m.bar_qidx, 2)} l="QI bar" warn={m.bar_qidx != null && m.bar_qidx <= 0.6} />
            <Metric v={fmt(m.chirp_on_off_index, 2)} l="On-Off index" />
            <Metric v={fmt(m.chirp_transience_index, 2)} l="Transience" />
            <Metric v={fmt(m.bar_ds_index, 2)} l={`DSi${m.bar_ds_pvalue != null ? ` (p = ${fmt(m.bar_ds_pvalue, 3)})` : ''}`} />
            <Metric v={fmt(m.bar_os_index, 2)} l={`OSi${m.bar_os_pvalue != null ? ` (p = ${fmt(m.bar_os_pvalue, 3)})` : ''}`} />
            <Metric v={fmt(m.roi_size_um2, 0)} l="ROI area µm²" />
          </div>
          <div className="tabs">
            {tabs.map((t) => <button key={t.key} className={active === t.key ? 'on' : ''} disabled={!t.ok} title={t.ok ? undefined : 'not recorded for this cell'} onClick={() => setTab(t.key)}>{t.label}</button>)}
          </div>
          {active === 'chirp' && <RepeatedStim uid={m.uid} family="chirp" color={color} m={m} />}
          {active === 'bar' && <BarView uid={m.uid} color={color} />}
          {active === 'rf' && <RFView uid={m.uid} />}
          {active === 'color' && <ColorView uid={m.uid} />}
          {active === 'chirpInt' && <RepeatedStim uid={m.uid} family="chirpInt" color={color} m={m} />}
          {active === 'csl' && <RepeatedStim uid={m.uid} family="csl" color={color} m={m} />}
          {active === 'spots' && <RepeatedStim uid={m.uid} family="spots" color={color} m={m} />}
          {active === 'mc' && <MovieView uid={m.uid} color={color} />}
        </div>
      </div>
    </div>
  )
}

function Metric({ v, l, warn }: { v: string; l: string; warn?: boolean }) {
  return <div className="metric"><span className={`v ${warn ? 'pill-warn' : ''}`}>{v}</span><span className="l">{l}</span></div>
}

function Classification({ c }: { c: any }) {
  const { groups } = useApp()
  const top = (c.top_groups as { id: number; p: number }[]).filter((t) => t.p > 0.005)
  return (
    <div>
      <div className="mini-head">Functional classification <Q tip="Random-forest classifier (gcl_classifier) trained on Baden et al. (2016) labels; probabilities are calibrated. A cell is assigned to the group with the largest summed probability. This is a mapping onto a reference taxonomy, not ground truth." /></div>
      {top.map((t) => {
        const gg = groups.get(t.id)!
        return (
          <div key={t.id} style={{ display: 'grid', gridTemplateColumns: '1fr 90px 38px', alignItems: 'center', gap: 8, fontSize: 12.5, padding: '2px 0' }}>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}><GroupBadge id={t.id} small /></span>
            <span className="nbar"><span style={{ width: `${t.p * 100}%`, background: gg.color }} /></span>
            <span className="num" style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{t.p.toFixed(2)}</span>
          </div>
        )
      })}
      <table className="kv" style={{ marginTop: 6 }}>
        <tbody>
          <tr><td>Cluster (75)</td><td>{c.cluster_name ?? '–'} <span className="muted">p = {fmt(c.meta.prob_cluster, 2)}</span></td></tr>
          <tr><td>Supergroup prob.</td><td>{fmt(c.meta.prob_supergroup, 2)} <span className="muted">({c.meta.supergroup})</span></td></tr>
          <tr><td>RGC / dAC class prob.</td><td>{fmt(c.meta.prob_class, 2)}</td></tr>
        </tbody>
      </table>
    </div>
  )
}

function FieldView({ c }: { c: any }) {
  const { groups } = useApp()
  const ref = useRef<HTMLCanvasElement>(null)
  const res = useAsync<any>(() => (c.nwb.available ? get(`/api/cell/${encodeURIComponent(c.meta.uid)}/field`) : Promise.resolve({ available: false })), [c.meta.uid])
  const d = res.data
  const byRoi = useMemo(() => new Map<number, any>((c.field.cells as any[]).map((x) => [x.roi_id, x])), [c])
  const S = 4
  useEffect(() => {
    if (!d?.available || !ref.current) return
    const { h, w } = d
    const img = b64ToU8(d.image)
    const lab: number[] = d.labels
    const cv = ref.current
    cv.width = w * S
    cv.height = h * S
    const ctx = cv.getContext('2d')!
    const id = ctx.createImageData(w, h)
    for (let i = 0; i < w * h; i++) { id.data[4 * i] = id.data[4 * i + 1] = id.data[4 * i + 2] = img[i]; id.data[4 * i + 3] = 255 }
    const tmp = document.createElement('canvas'); tmp.width = w; tmp.height = h; tmp.getContext('2d')!.putImageData(id, 0, 0)
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(tmp, 0, 0, w * S, h * S)
    const me = c.meta.roi_id
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const L = lab[y * w + x]
      if (!L) continue
      const gc = groups.get(byRoi.get(L)?.group)?.color || '#cccccc'
      if (L === me) { ctx.fillStyle = hexA('#ffffff', 0.35); ctx.fillRect(x * S, y * S, S, S) }
      ctx.fillStyle = L === me ? '#ffffff' : gc
      const edge = (xx: number, yy: number) => xx < 0 || yy < 0 || xx >= w || yy >= h || lab[yy * w + xx] !== L
      if (edge(x - 1, y)) ctx.fillRect(x * S, y * S, 1, S)
      if (edge(x + 1, y)) ctx.fillRect(x * S + S - 1, y * S, 1, S)
      if (edge(x, y - 1)) ctx.fillRect(x * S, y * S, S, 1)
      if (edge(x, y + 1)) ctx.fillRect(x * S, y * S + S - 1, S, 1)
    }
  }, [d, byRoi, groups, c])
  if (!c.nwb.available) return (
    <div><div className="mini-head">Recording field</div><div className="xs muted">{STATIC ? <>No recording-field image is available for this field in the web edition (expected NWB file: <span className="mono">{c.nwb.relpath}</span>).</> : <>The NWB file of this field was not found ({c.nwb.relpath}); field image and raw traces are unavailable.</>}</div></div>
  )
  return (
    <div>
      <div className="mini-head">Recording field · {c.field.n} ROIs</div>
      {res.loading && <Loading text="Reading NWB file…" />}
      {d?.available && (
        <>
          <canvas ref={ref} className="pix" style={{ width: 256, height: 256, cursor: 'pointer' }} onClick={(e) => {
            const r = (e.target as HTMLCanvasElement).getBoundingClientRect()
            const x = Math.floor(((e.clientX - r.left) / r.width) * d.w), y = Math.floor(((e.clientY - r.top) / r.height) * d.h)
            const L = d.labels[y * d.w + x]
            const cell = byRoi.get(L)
            if (cell) navigate(`/cell/${encodeURIComponent(cell.uid)}`)
          }} />
          <div className="xs muted" style={{ marginTop: 4 }}>Time-averaged scan ({d.w}×{d.h} px, {fmt(d.pixel_um, 2)} µm/px) with ROI outlines coloured by group; this ROI in white. Click an ROI to open it.
            Image shown in scan orientation as stored in the NWB file (not rotated to retinal coordinates).</div>
        </>
      )}
    </div>
  )
}

function Metadata({ m }: { m: any }) {
  const rows: [string, any][] = [
    ['Cell ID', <span className="mono" style={{ fontSize: 11 }}>{m.uid}</span>],
    ['Experimenter', m.experimenter], ['Date', m.date], ['Experiment', `${m.exp_num} (${m.region})`], ['Field / ROI', `${m.field} / ${m.roi_id}`],
    ['Eye', m.eye], ['Setup', m.setupid], ['Preparation orientation', m.prepwmorient === -1 ? 'unknown (−1)' : `${m.prepwmorient}°`],
    ['Animal', `${m.genline}, ${m.animgender || 'sex n/a'}, ${m.age_valid == null ? `age not recorded (${m.age})` : m.age < 27 ? `P${m.age} (outside the published range P27–P212)` : `P${m.age}`}`],
    ['Position (V–D, T–N)', m.ventral_dorsal_pos_um != null ? `${fmt(m.ventral_dorsal_pos_um, 0)}, ${fmt(m.temporal_nasal_pos_um, 0)} µm` : 'not available'],
    ['Field centre (V–D, T–N)', m.field_ventral_dorsal_pos_um != null ? `${fmt(m.field_ventral_dorsal_pos_um, 0)}, ${fmt(m.field_temporal_nasal_pos_um, 0)} µm` : 'not available'],
    ['Field size', `${m.nxpix} × ${m.nypix} px · ${fmt(m.pixel_size_um, 3)} µm/px`],
    ['ROI area', `${fmt(m.roi_size_um2, 1)} µm²`],
    ['Field QI fractions', `chirp ${fmt(m.chirp_pres_qidx, 2)} · bar ${fmt(m.bar_pres_qidx, 2)}`],
    ['Condition label', m.cond1],
    ['Chirp stimulus file', <span className="xs">{m.chirp_stim_export_name || '–'}</span>],
    ['Bar stimulus file', <span className="xs">{m.bar_stim_export_name || '–'}</span>],
  ]
  return (
    <div>
      <div className="mini-head">Recording metadata</div>
      <table className="kv"><tbody>{rows.map(([k, v]) => <tr key={k}><td>{k}</td><td>{v ?? '–'}</td></tr>)}</tbody></table>
    </div>
  )
}

function MiniRetina({ m, color }: { m: any; color: string }) {
  if (m.ventral_dorsal_pos_um == null) return null
  const lay = retinaLayout({ margin: { l: 4, r: 4, t: 4, b: 4 } }) as any
  lay.xaxis = { ...lay.xaxis, visible: false }
  lay.yaxis = { ...lay.yaxis, visible: false }
  const data: Partial<Data>[] = [
    { type: 'scatter', x: [0], y: [0], mode: 'markers', marker: { size: 9, color: '#1b2631' }, hovertemplate: 'optic disc<extra></extra>' } as any,
    { type: 'scatter', x: [-m.temporal_nasal_pos_um / 1000], y: [m.ventral_dorsal_pos_um / 1000], mode: 'markers', marker: { size: 12, color, line: { color: '#fff', width: 1.5 } },
      hovertemplate: 'this cell<extra></extra>' } as any,
  ]
  return (
    <div>
      <div className="mini-head">Retinal position</div>
      <Plot data={data} layout={lay} height={220} config={{ displayModeBar: false }} />
      <div className="xs muted">Nasal left, dorsal up; circles at 1 and 2 mm from the optic disc.</div>
    </div>
  )
}

// ------------------------------------------------------------------------------------------- stimuli
function RepeatedStim({ uid, family, color, m }: { uid: string; family: 'chirp' | 'chirpInt' | 'csl' | 'spots'; color: string; m: any }) {
  const res = useAsync<any>(() => get(`/api/cell/${encodeURIComponent(uid)}/stim/${family}`), [uid, family])
  const prev = useStimPreview(family)
  const [avg, setAvg] = useState<'60' | '8'>('60')
  const [raw, setRaw] = useState(false)
  const d = res.data
  if (res.loading) return <Loading />
  if (!d?.available) return <div className="empty">No {STIM_LABELS[family]} responses for this cell.</div>
  const stim = prev.data?.center
  const qi = family === 'chirp' ? m.chirp_qidx : d.qidx
  return (
    <div>
      <div className="row" style={{ marginBottom: 6 }}>
        <span className="small muted">{d.n_trials} trials · dt = {d.dt} s · QI = {fmt(qi, 2)}</span>
        <span className="spacer" />
        {d.avg60 && d.avg8 && (
          <span className="seg">
            <button className={avg === '60' ? 'on' : ''} onClick={() => setAvg('60')} title="average resampled to 60 Hz">avg. 60 Hz</button>
            <button className={avg === '8' ? 'on' : ''} onClick={() => setAvg('8')} title="average at 7.8125 Hz (classifier format)">avg. 7.8 Hz</button>
          </span>
        )}
        {family === 'chirp' && !STATIC && <label className="check xs"><input type="checkbox" checked={raw} onChange={(e) => setRaw(e.target.checked)} /> full raw recording (NWB)</label>}
      </div>
      <div style={{ maxWidth: 820 }}><SnippetPlot d={d} stim={stim} color={color} avgKind={avg} height={500} /></div>
      <div className="fig-foot">
        Top: stimulus intensity at the centre of the stimulus movie ({prev.data?.source || 'Stimuli/numpy'}), aligned to the first trigger. Middle: preprocessed (detrended) single trials
        and their mean; trials use a local baseline estimate. Bottom: trial average from the dataset, baseline-subtracted and normalised to max |x| = 1. Red lines: triggers (mean over trials).
        {family === 'spots' && ' Spot diameters in trigger order: 20, 40, 60, 80, 100, 150, 200, 300, 400, 500 µm.'}
        {family === 'chirpInt' && ' First half: local chirp (100 µm), second half: global chirp (1000 µm).'}
        {family === 'csl' && ' Centre contrast steps: 10, 20, 40, 60, 80, 100 %.'}
      </div>
      {raw && <RawTrace uid={uid} stim={family} />}
    </div>
  )
}

function RawTrace({ uid, stim }: { uid: string; stim: string }) {
  const res = useAsync<any>(() => get(`/api/cell/${encodeURIComponent(uid)}/raw/${stim}`), [uid, stim])
  const d = res.data
  if (res.loading) return <Loading text="Reading raw trace from NWB…" />
  if (!d?.available) return <div className="note warn">Raw trace not available (NWB file missing or stimulus not in file).</div>
  return (
    <div style={{ marginTop: 14 }}>
      {!d.consistent && <div className="note warn">ROI area in the NWB file ({fmt(d.roi_area_um2, 2)} µm²) differs from the table — the raw trace may belong to a different ROI.</div>}
      <TracePlot t={d.t} y={d.trace} triggers={d.triggers} title="Raw fluorescence (whole presentation)" yTitle="fluorescence (a.u.)" height={260} />
      <div className="fig-foot">Source: <span className="mono">{d.source}</span>. Raw, not detrended; red lines are stimulus triggers.</div>
    </div>
  )
}

function BarView({ uid, color }: { uid: string; color: string }) {
  const res = useAsync<any>(() => get(`/api/cell/${encodeURIComponent(uid)}/stim/bar`), [uid])
  const prev = useStimPreview('bar')
  const d = res.data
  if (res.loading) return <Loading />
  if (!d?.available) return <div className="empty">No moving-bar responses for this cell.</div>
  const motion = prev.data?.motion_by_file?.[d.stim_file]
  // motion is in presentation order; map to sorted directions
  const order = [0, 180, 45, 225, 90, 270, 135, 315]
  const arrows = motion ? (d.dirs_deg as number[]).map((deg) => motionArrow(motion[order.indexOf(deg)])) : null
  const kt = (d.kernel as number[]).map((_, i) => i * d.dt)
  return (
    <div>
      <div className="grid-2" style={{ gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.05fr)', alignItems: 'start' }}>
        <div>
          <div className="fig-title" style={{ fontSize: '1rem' }}>Responses per direction</div>
          <BarDirections d={d} arrows={arrows} color={color} />
          <div className="fig-foot">Thin lines: 3 trials; bold: mean. Panels are placed at the script direction angle. {arrows ? 'Arrows: measured bar motion on the stimulator screen for this stimulus file (left↔right, front↔back).' : 'No stimulus file available to show the on-screen motion.'}</div>
        </div>
        <div>
          <div className="fig-title" style={{ fontSize: '1rem' }}>Direction tuning</div>
          <BarPolar d={d} color={color} />
          <table className="kv">
            <tbody>
              <tr><td>DSi (stored)</td><td>{fmt(d.stored.dsi, 3)} <span className="muted">p = {fmt(d.stored.ds_p, 3)}</span></td></tr>
              <tr><td>Preferred direction (stored)</td><td>{fmt(rad2deg(d.stored.pref_dir), 1)}° <span className="muted">script angle</span></td></tr>
              <tr><td>OSi (stored)</td><td>{fmt(d.stored.osi, 3)} <span className="muted">p = {fmt(d.stored.os_p, 3)}</span></td></tr>
              <tr><td>Preferred orientation (stored)</td><td>{fmt(rad2deg(d.stored.pref_or), 1)}°</td></tr>
              <tr><td title="From the snippets shown here: SVD direction component, vector sum with Zar correction (djimaging)">DSi / OSi recomputed</td><td>{fmt(d.recomputed.dsi, 3)} / {fmt(d.recomputed.osi, 3)}</td></tr>
            </tbody>
          </table>
        </div>
      </div>
      <div className="grid-2" style={{ marginTop: 18 }}>
        <div>
          <KernelPlot series={[{ x: kt, y: d.kernel, name: 'time course (SVD)', color }]} xTitle="time (s)" yTitle="normalised" height={220} />
          <div className="fig-foot">Bar time course: SVD time component of the trial-averaged time × direction matrix (equals the classifier input <code>clf16_bar</code>).</div>
        </div>
        <div className="note" style={{ alignSelf: 'start' }}>
          <b>Direction conventions.</b> Angles are in the stimulus-script convention (QDSpy <code>DirList</code>, 0–315° in 45° steps). The direction in which the bar actually
          moves on the retina depends on the setup and script version ({d.stim_file || 'unknown file'}, setup {d.setup}); the stored preferred direction/orientation are
          <i> not</i> corrected for setup geometry or eye (FIELDS_DESCRIPTION). The polar curve is the SVD direction component scaled to [0, 1] (djimaging); its Zar-corrected vector sum reproduces the stored DSi, OSi and preferred direction/orientation.
        </div>
      </div>
    </div>
  )
}

function RFView({ uid }: { uid: string }) {
  const res = useAsync<any>(() => get(`/api/cell/${encodeURIComponent(uid)}/stim/noise`), [uid])
  const d = res.data
  if (res.loading) return <Loading />
  if (!d?.available) return <div className="empty">No noise receptive field for this cell.</div>
  return (
    <div className="stack">
      {(['noise', 'shifty_noise'] as const).map((k) => d[k] && (
        <div key={k}>
          <RFPlot rf={d[k]} title={k === 'noise' ? 'Dense noise' : 'Shifty noise'} />
          <div className="row small" style={{ gap: 18, marginTop: 4 }}>
            <span>RF diameter <b>{fmt(d[k].stats.rf_cdia_um, 0)} µm</b></span>
            <span>Gaussian-fit quality <b>{fmt(d[k].stats.rf_gauss_qidx, 2)}</b></span>
            <span>split QI <b>{fmt(d[k].stats.split_qidx, 2)}</b></span>
            <span>SNR <b>{fmt(d[k].stats.snr, 2)}</b></span>
            <span>tRF lag <b>{fmt(d[k].stats.tRF_lag, 2)} s</b></span>
            <span>tRF transience <b>{fmt(d[k].stats.tRF_tRI, 2)}</b></span>
            <span>centre / surround index <b>{fmt(d[k].stats.center_index, 2)} / {fmt(d[k].stats.surround_index, 2)}</b></span>
          </div>
          {(d[k].stats.rf_gauss_qidx ?? 0) <= 0.4 && <div className="note warn" style={{ marginTop: 6 }}>Gaussian-fit quality ≤ 0.4: the publication only used spatial RFs with QI<sub>RF</sub> &gt; 0.4.</div>}
        </div>
      ))}
      <div className="fig-foot">Spatial RF: SVD spatial component of the gradient-triggered average (dense noise: 40 µm checkers; shifty noise: 10 µm grid), shown in stimulus coordinates
        (not corrected for setup orientation or eye). Dotted ellipse: 2 SD of the 2D Gaussian fit, whose area defines the RF diameter. The temporal component is scaled to a maximum absolute value of 1
        and can have either sign; the STA is the product of both components, so the colour of the spatial RF must be read together with the temporal kernel.
        The stored <code>rf_polarity</code> is +1 for every cell in the dataset and is therefore not shown. Red dots: detected peaks.</div>
    </div>
  )
}

function ColorView({ uid }: { uid: string }) {
  const res = useAsync<any>(() => get(`/api/cell/${encodeURIComponent(uid)}/stim/color`), [uid])
  const d = res.data
  if (res.loading) return <Loading />
  if (!d?.available) return <div className="empty">No chromatic centre–surround data for this cell.</div>
  const series: any[] = []
  if (d.blue) { series.push({ x: d.blue.rf_time, y: d.blue.centre, name: 'UV centre', color: '#6a3fb5' }); series.push({ x: d.blue.rf_time, y: d.blue.surround, name: 'UV surround', color: '#6a3fb5', dash: 'dot' }) }
  if (d.green) { series.push({ x: d.green.rf_time, y: d.green.centre, name: 'green centre', color: '#2e8b57' }); series.push({ x: d.green.rf_time, y: d.green.surround, name: 'green surround', color: '#2e8b57', dash: 'dot' }) }
  const st = (k: 'blue' | 'green') => d[k] && (
    <table className="kv" style={{ marginTop: 6 }}><tbody>
      <tr><td>STA SNR</td><td>{fmt(d[k].stats.snr, 2)}</td></tr>
      <tr><td>centre polarity / transience</td><td>{fmt(d[k].stats.c_polarity_idx, 2)} / {fmt(d[k].stats.c_transience_idx, 2)}</td></tr>
      <tr><td>centre peak lag / half width</td><td>{fmt(d[k].stats.c_main_peak_lag, 3)} s / {fmt(d[k].stats.c_half_amp_width, 3)} s</td></tr>
      <tr><td>surround polarity / transience</td><td>{fmt(d[k].stats.s_polarity_idx, 2)} / {fmt(d[k].stats.s_transience_idx, 2)}</td></tr>
      <tr><td>surround peak lag / half width</td><td>{fmt(d[k].stats.s_main_peak_lag, 3)} s / {fmt(d[k].stats.s_half_amp_width, 3)} s</td></tr>
    </tbody></table>)
  return (
    <div>
      <KernelPlot series={series} height={300} yTitle="temporal RF (STA)" />
      <div className="grid-2">{d.blue && <div><div className="eyebrow">UV (≈385 nm, "blue")</div>{st('blue')}</div>}{d.green && <div><div className="eyebrow">green (≈575 nm)</div>{st('green')}</div>}</div>
      <div className="fig-foot">Temporal receptive fields of the centre (250 µm spot) and surround (250–700 µm annulus) from independent 5 Hz binary flicker, estimated by gradient-triggered averaging.</div>
    </div>
  )
}

function MovieView({ uid, color }: { uid: string; color: string }) {
  const res = useAsync<any>(() => get(`/api/cell/${encodeURIComponent(uid)}/stim/mc`), [uid])
  const d = res.data
  if (res.loading) return <Loading />
  if (!d?.available) return <div className="empty">No natural-movie responses for this cell.</div>
  const t = (d.trace as number[]).map((_, i) => d.t0 + i * d.dt)
  return (
    <div>
      <div className="fig-title" style={{ fontSize: '1rem' }}>Movie and response</div>
      <NaturalMovieView uid={uid} color={color} />
      <div className="fig-title" style={{ fontSize: '1rem', marginTop: 18 }}>Whole presentation</div>
      <TracePlot t={t} y={d.trace} y2={d.spike_prob} triggers={d.triggers} height={340} yTitle="preprocessed trace" />
      <div className="fig-foot">Natural movie {d.stim_file ? <span className="mono">{d.stim_file}</span> : ''}: preprocessed trace (top) and CASCADE spike probability (bottom). Red lines: triggers. Zoom with the mouse.</div>
    </div>
  )
}


