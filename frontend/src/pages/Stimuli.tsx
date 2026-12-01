import { useEffect, useMemo, useState, type ReactNode } from 'react'
import StimPlayer, { type PlayerScreen, type PlayerSegment, type PlayerTrack } from '../components/StimPlayer'
import { Loading, Segmented } from '../components/ui'
import { get, pdfUrl } from '../lib/api'
import { fmt, fmtInt } from '../lib/format'
import { useAsync } from '../lib/hooks'
import NaturalMovieView from '../components/NaturalMovieView'
import { loadMovie, triggerMap, type Movie } from '../lib/movie'
import { cellHref } from '../lib/router'
import { useApp } from '../lib/state'
import type { StimulusSpec } from '../lib/types'
import { KernelPlot, motionArrow, RFPlot, useStimPreview } from '../plots/responses'
import { INK } from '../plots/theme'

export default function Stimuli() {
  const { meta } = useApp()
  const reg = meta.stimulus_registry
  const count = (s: StimulusSpec) => meta.stimuli.find((x) => x.key === (s.key === 'color' ? 'blue' : s.key))?.count
  return (
    <div className="page">
      <div className="prose">
        <div className="eyebrow">Light stimulation</div>
        <h2 style={{ marginTop: 6 }}>Visual stimuli</h2>
        <p className="lede" style={{ marginTop: 12, fontSize: '1.25rem' }}>
          Stimuli were projected through the objective onto the photoreceptor layer by a DLP projector with two narrow LED bands (~385 nm “UV/blue” and ~575 nm “green”)
          that differentially drive S- and M-opsin. The chirp and moving bar were shown in every experiment; the other stimuli in subsets.
        </p>
        <p className="muted">Each player shows the stimulus as it was projected (frames of the stimulus files shipped with the dataset, at their recorded times) next to the
          response of a recorded cell. Press play to watch stimulus and response unfold together; click on the traces or drag the slider to jump in time.
          Example cells (one per supergroup) can be switched above each player.</p>
      </div>
      <div className="chips" style={{ margin: '18px 0 8px' }}>
        {reg.map((s) => <a key={s.key} className="chip" href={`#/stimuli`} onClick={(e) => { e.preventDefault(); document.getElementById(`stim-${s.key}`)?.scrollIntoView({ behavior: 'smooth' }) }}>
          {s.title} <span className="n">{fmtInt(count(s))}</span></a>)}
      </div>
      <div className="note" style={{ marginTop: 10 }}>
        <b>Setup differences.</b> Recordings come from setups 1, 2 and 3. Setup 1 uses a 16× and setup 3 a 20× objective (zoom adjusted to a ~100 × 100 µm field).
        The colour mapping differs (S1: RGB → [–, green, UV]; S3: RGB → [UV, green, –]) and so does the stimulus orientation relative to the chamber and retina
        (QDSpy documentation: a 0° test bar moves front→back on S1 but back→front on S3). The movies below are the setup-adjusted exports shipped with the dataset
        (<code>Stimuli/numpy</code>, 100 × 100 px at 10 µm/px unless stated; image axes: left↔right, front↔back).
      </div>
      {reg.map((s) => <StimSection key={s.key} s={s} n={count(s)} />)}
    </div>
  )
}

function StimSection({ s, n }: { s: StimulusSpec; n?: number }) {
  const pdfs = useAsync<string[]>(() => get(`/api/stimuli/${s.key}/pdfs`), [s.key])
  return (
    <section className="stim-section" id={`stim-${s.key}`}>
      <div>
        <div className="eyebrow">{s.core ? 'Core stimulus · all experiments' : 'Additional stimulus'}</div>
        <h3 style={{ margin: '4px 0 8px' }}>{s.title}</h3>
        <p>{s.summary}</p>
        <p className="muted small">{s.purpose}</p>
        <table className="params"><tbody>
          {s.parameters.map(([k, v]) => <tr key={k}><td>{k}</td><td>{v}</td></tr>)}
          <tr><td>Cells recorded</td><td><b>{fmtInt(n)}</b></td></tr>
        </tbody></table>
        {s.note && <div className="note warn small">{s.note}</div>}
        <div className="row-tight small" style={{ marginTop: 10 }}>
          <a href={s.doc} target="_blank" rel="noreferrer">QDSpy documentation ↗</a>
          {(pdfs.data || []).map((p) => <a key={p} href={pdfUrl(p)} target="_blank" rel="noreferrer">· {p}</a>)}
        </div>
      </div>
      <div><Preview s={s} /></div>
    </section>
  )
}

// ---------------------------------------------------------------------------------------------- examples
interface Example { uid: string; label: string; color: string; group: number; value: number; column: string; setup?: string }

function useExamples(key: string) {
  const ex = useAsync<Example[]>(() => get(`/api/stimuli/${key}/examples`), [key])
  const [uid, setUid] = useState<string | null>(null)
  useEffect(() => { if (ex.data?.length && (!uid || !ex.data.some((e) => e.uid === uid))) setUid(ex.data[0].uid) }, [ex.data, uid])
  return { list: ex.data || [], loading: ex.loading, cur: ex.data?.find((e) => e.uid === uid) || null, setUid }
}

function ExamplePicker({ ex }: { ex: ReturnType<typeof useExamples> }) {
  if (!ex.list.length) return null
  return (
    <div className="examples">
      <span className="xs muted">Example cell</span>
      {ex.list.map((e) => (
        <span key={e.uid} className={`chip ${ex.cur?.uid === e.uid ? 'on' : ''}`} onClick={() => ex.setUid(e.uid)} role="button" tabIndex={0}
          title={`${e.uid} (${e.column} = ${fmt(e.value, 2)})`}>
          <span className="dot" style={{ background: e.color }} />{e.label}
        </span>
      ))}
    </div>
  )
}

function ExampleFoot({ cur, children }: { cur: Example | null; children?: ReactNode }) {
  const { groups } = useApp()
  if (!cur) return null
  const g = groups.get(cur.group)
  return (
    <div className="fig-foot">
      Cell <a href={cellHref(cur.uid)} className="mono">{cur.uid}</a>{g ? <> · <b style={{ color: g.color }}>{g.label}</b> {g.name}</> : null} ·
      {' '}{cur.column} = {fmt(cur.value, 2)} (cell closest to the 99th percentile within its supergroup). {children}
    </div>
  )
}

function Preview({ s }: { s: StimulusSpec }) {
  switch (s.key) {
    case 'chirp': case 'chirpInt': case 'csl': case 'spots': return <SnippetPlayer s={s} />
    case 'bar': return <BarPlayer />
    case 'color': return <ColorPlayer />
    case 'noise': case 'shifty_noise': return <NoisePlayer k={s.key} />
    case 'mc': return <NaturalMoviePlayer />
  }
  return null
}

function useMovie(key: string, variant: string | null) {
  return useAsync<Movie | null>(() => (variant ? loadMovie(key, variant) : Promise.resolve(null)), [key, variant])
}

/** Value of one pixel of every source frame (0–1), e.g. the stimulus at the centre of the field. */
function pixelTrace(m: Movie, row: number, col: number) {
  const n = m.w * m.h, off = row * m.w + col
  return Array.from(m.index, (k) => m.frames[k * n + off] / 255)
}

function meanOf(rows: (number | null)[][]) {
  const T = rows[0]?.length || 0
  return Array.from({ length: T }, (_, i) => {
    let s = 0, c = 0
    for (const r of rows) { const v = r[i]; if (v != null) { s += v; c++ } }
    return c ? s / c : null
  })
}

function zscore(y: number[]) {
  const ok = y.filter((v) => Number.isFinite(v))
  const mu = ok.reduce((a, b) => a + b, 0) / (ok.length || 1)
  const sd = Math.sqrt(ok.reduce((a, b) => a + (b - mu) ** 2, 0) / (ok.length || 1)) || 1
  return y.map((v) => (v - mu) / sd)
}

const STIM_COLOR = '#3b4754'
const CHIRP_SEGMENTS: PlayerSegment[] = [[0, 2, 'dark'], [2, 5, 'light step'], [5, 8, 'dark'], [8, 10, '50 %'], [10, 18, 'frequency 0→8 Hz'], [18, 20, '50 %'],
  [20, 28, 'contrast 0→100 %'], [28, 30, '50 %'], [30, 33, 'dark']].map(([a, b, l]) => ({ t0: a as number, t1: b as number, label: l as string }))

function segmentsFor(key: string, m: Movie, s?: StimulusSpec): PlayerSegment[] {
  const tr = m.triggers
  if (key === 'chirp') return CHIRP_SEGMENTS
  if (key === 'chirpInt') return [{ t0: tr[0], t1: tr[2], label: 'local chirp (100 µm spot)' }, { t0: tr[2], t1: tr[2] + 33, label: 'global chirp (1000 µm spot)' }]
  if (key === 'csl') return [10, 20, 40, 60, 80, 100].map((c, i) => ({ t0: tr[i], t1: tr[i + 1], label: `${c} %` })).concat([{ t0: tr[6], t1: tr[7], label: '50 %' }, { t0: tr[7], t1: tr[7] + 4, label: 'dark' }])
  if (key === 'spots') return (s?.spot_diameters_um || []).map((d, i) => ({ t0: tr[i], t1: tr[i] + 3, label: `${d}` }))
  return []
}

// ---------------------------------------------------------------------------------------------- full-field (snippets)
function SnippetPlayer({ s }: { s: StimulusSpec }) {
  const ex = useExamples(s.key)
  const cell = useAsync<any>(() => (ex.cur ? get(`/api/cell/${encodeURIComponent(ex.cur.uid)}/stim/${s.key}`) : Promise.resolve(null)), [ex.cur?.uid, s.key])
  const variant = cell.data ? (cell.data.movie_variant || 'any') : null
  const movie = useMovie(s.key, variant)
  const built = useMemo(() => {
    const m = movie.data, d = cell.data
    if (!m || !d?.available) return null
    const trig0 = ((d.triggers_rel_mean || []) as (number | null)[]).find((x) => x != null) ?? 0
    const tr = (d.t as number[]).map((x) => x - trig0)
    const color = ex.cur?.color || INK
    const snippets = d.snippets as (number | null)[][]
    const tracks: PlayerTrack[] = [
      { key: 'stim', label: 'stimulus · light intensity at the field centre', height: 56, range: [-0.06, 1.1],
        series: [{ t: m.times, y: pixelTrace(m, m.h >> 1, m.w >> 1), color: STIM_COLOR, step: true, width: 1.3 }] },
      { key: 'resp', label: `response · ${snippets.length} trials (thin) and mean`, height: 150,
        series: [...snippets.map((y) => ({ t: tr, y, color, width: 0.8, opacity: 0.35 })), { t: tr, y: meanOf(snippets), color, width: 2 }] },
    ]
    const t0 = Math.max(m.times[0], tr[0]), t1 = Math.min(m.times[m.times.length - 1] + 0.02, tr[tr.length - 1] + d.dt)
    return { tracks, t0, t1, screen: { kind: 'movie', movie: m } as PlayerScreen, segs: segmentsFor(s.key, m, s) }
  }, [movie.data, cell.data, ex.cur, s])
  return (
    <div>
      <ExamplePicker ex={ex} />
      {built ? (
        <StimPlayer screen={built.screen} t0={built.t0} t1={built.t1} tracks={built.tracks} segments={built.segs}
          screenCaption={<>Stimulus movie <span className="mono">{movie.data!.source}</span> · 1 × 1 mm</>}
          note={<>Time relative to the first trigger. {s.key === 'spots' && 'Segment labels: spot diameter (µm). '}Response: preprocessed (detrended) traces of the example cell, one snippet per trial.</>} />
      ) : (ex.loading || cell.loading || movie.loading) ? <Loading /> : <div className="empty">{movie.error ? 'Stimulus file not found in Stimuli/numpy.' : 'No example cell available.'}</div>}
      <ExampleFoot cur={ex.cur} />
    </div>
  )
}

// ---------------------------------------------------------------------------------------------- moving bar
const BAR_ORDER = [0, 180, 45, 225, 90, 270, 135, 315]

function TuningBuild({ t, trig, dirs, tuning, prefDir, dsi, color, size = 200 }: {
  t: number; trig: number[]; dirs: number[]; tuning: number[]; prefDir: number | null; dsi: number | null; color: string; size?: number
}) {
  const c = size / 2, R = size / 2 - 22
  const mx = Math.max(...tuning.map((v) => v ?? 0)) || 1
  const end = (k: number) => (k + 1 < trig.length ? trig[k + 1] : trig[k] + (trig[1] - trig[0]))
  const done = BAR_ORDER.map((_, k) => t >= end(k))
  const cur = BAR_ORDER.findIndex((_, k) => t >= trig[k] && t < end(k))
  const pt = (deg: number, r: number) => [c + r * Math.cos((deg * Math.PI) / 180), c - r * Math.sin((deg * Math.PI) / 180)]
  const shown = dirs.map((deg, j) => ({ deg, r: (tuning[j] ?? 0) / mx, on: done[BAR_ORDER.indexOf(deg)] }))
  const allDone = done.every(Boolean)
  const poly = shown.filter((x) => x.on).map((x) => pt(x.deg, x.r * R).map((v) => v.toFixed(1)).join(',')).join(' ')
  return (
    <svg width={size} height={size} style={{ display: 'block' }}>
      {[0.5, 1].map((f) => <circle key={f} cx={c} cy={c} r={R * f} fill="none" stroke="#e6e9ed" />)}
      {dirs.map((deg) => {
        const [x, y] = pt(deg, R), [lx, ly] = pt(deg, R + 12)
        const k = BAR_ORDER.indexOf(deg)
        return (
          <g key={deg}>
            <line x1={c} y1={c} x2={x} y2={y} stroke={k === cur ? '#c0392b' : '#e6e9ed'} strokeWidth={k === cur ? 2 : 1} />
            <text x={lx} y={ly + 3} textAnchor="middle" fontSize={9.5} fill={k === cur ? '#c0392b' : '#8a939d'} fontWeight={k === cur ? 600 : 400}>{deg}°</text>
          </g>
        )
      })}
      {allDone ? <polygon points={poly} fill={color} fillOpacity={0.15} stroke={color} strokeWidth={1.6} />
        : <polyline points={poly} fill="none" stroke={color} strokeOpacity={0.5} strokeWidth={1} />}
      {shown.filter((x) => x.on).map((x) => { const [px, py] = pt(x.deg, x.r * R); return <circle key={x.deg} cx={px} cy={py} r={3.2} fill={color} /> })}
      {allDone && prefDir != null && (() => {
        const deg = (prefDir * 180) / Math.PI, [px, py] = pt(deg, Math.max(0.08, dsi ?? 0) * R)
        return <line x1={c} y1={c} x2={px} y2={py} stroke="#c0392b" strokeWidth={2.4} markerEnd="" />
      })()}
      <text x={4} y={size - 4} fontSize={9.5} fill="#6b7682">{allDone ? `DSi ${fmt(dsi, 2)} · pref. ${fmt(prefDir != null ? (prefDir * 180) / Math.PI : null, 0)}°` : 'tuning builds up per direction'}</text>
    </svg>
  )
}

function BarPlayer() {
  const ex = useExamples('bar')
  const cell = useAsync<any>(() => (ex.cur ? get(`/api/cell/${encodeURIComponent(ex.cur.uid)}/stim/bar`) : Promise.resolve(null)), [ex.cur?.uid])
  const d = cell.data
  const variant = d?.available ? (d.movie_variant || (d.setup === '3' ? '3' : '1')) : null
  const movie = useMovie('bar', variant)
  const pv = useStimPreview('bar')
  const built = useMemo(() => {
    const m = movie.data
    if (!m || !d?.available) return null
    const color = ex.cur?.color || INK
    const dirs: number[] = d.dirs_deg
    const trig = m.triggers.slice(0, 8)
    const motion = pv.data?.motion_by_file?.[m.source] as ({ dx: number; dy: number } | null)[] | undefined
    const series: PlayerTrack['series'] = []
    BAR_ORDER.forEach((deg, k) => {
      const j = dirs.indexOf(deg)
      const t = (d.t as number[]).map((x) => trig[k] + (d.snippet_offset_s?.[j] ?? 0) + x)
      for (const tr of d.trials[j] as number[][]) series.push({ t, y: tr, color, width: 0.8, opacity: 0.35 })
      series.push({ t, y: d.mean[j], color, width: 2 })
    })
    const tracks: PlayerTrack[] = [
      { key: 'stim', label: 'stimulus · light at the field centre (bar passing)', height: 44, range: [-0.06, 1.1],
        series: [{ t: m.times, y: pixelTrace(m, m.h >> 1, m.w >> 1), color: STIM_COLOR, step: true, width: 1.2 }] },
      { key: 'resp', label: 'response · 3 trials (thin) and mean per direction', height: 140, series },
    ]
    const step = trig[1] - trig[0]
    const segs = BAR_ORDER.map((deg, k) => ({ t0: trig[k], t1: k + 1 < trig.length ? trig[k + 1] : trig[k] + step, label: `${deg}° ${motion ? motionArrow(motion[k]) : ''}` }))
    return { tracks, segs, t0: -0.5, t1: trig[7] + step + 0.3, trig, color, screen: { kind: 'movie', movie: m } as PlayerScreen }
  }, [movie.data, d, ex.cur, pv.data])
  return (
    <div>
      <ExamplePicker ex={ex} />
      {built ? (
        <StimPlayer screen={built.screen} t0={built.t0} t1={built.t1} tracks={built.tracks} segments={built.segs}
          screenCaption={<>Stimulus movie <span className="mono">{movie.data!.source}</span>{!d.movie_variant && ` (stimulus file not recorded for this cell; setup-${variant} export shown)`}</>}
          overlay={(t) => <TuningBuild t={t} trig={built.trig} dirs={d.dirs_deg} tuning={d.tuning} prefDir={d.stored.pref_dir} dsi={d.stored.dsi} color={built.color} />}
          note={<>Directions in presentation order (script angle; arrow: bar motion on the stimulus screen measured from the movie). Each response snippet is placed at its direction’s trigger;
            the polar plot adds each direction’s tuning value (SVD direction component, as in the dataset) once its sweep has finished.</>} />
      ) : (ex.loading || cell.loading || movie.loading) ? <Loading /> : <div className="empty">Stimulus file or example cell not available.</div>}
      <ExampleFoot cur={ex.cur}>{d?.stored && <>Stored DSi {fmt(d.stored.dsi, 2)} (p = {fmt(d.stored.ds_p, 3)}).</>}</ExampleFoot>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------- noise (raw NWB trace)
function useRaw(uid: string | undefined, stim: string) {
  return useAsync<any>(() => (uid ? get(`/api/cell/${encodeURIComponent(uid)}/raw/${stim}`) : Promise.resolve(null)), [uid, stim])
}

function rawTrack(raw: any, m: Movie, color: string, label: string, t1: number): PlayerTrack | null {
  if (!raw?.available || !raw.triggers?.length) return null
  const map = triggerMap(raw.triggers, m.triggers)
  const t: number[] = [], y: number[] = []
  for (let i = 0; i < raw.t.length; i++) { const tau = map(raw.t[i]); if (tau >= -2 && tau <= t1 + 1) { t.push(tau); y.push(raw.trace[i]) } }
  return { key: 'resp', label, height: 140, series: [{ t, y: zscore(y), color, width: 1.4 }] }
}

function NoisePlayer({ k }: { k: 'noise' | 'shifty_noise' }) {
  const ex = useExamples(k)
  const variant = ex.cur ? (ex.cur.setup === '3' ? '3' : '1') : null
  const movie = useMovie(k, variant)
  const raw = useRaw(ex.cur?.uid, k)
  const rf = useAsync<any>(() => (ex.cur ? get(`/api/cell/${encodeURIComponent(ex.cur.uid)}/stim/noise`) : Promise.resolve(null)), [ex.cur?.uid])
  const built = useMemo(() => {
    const m = movie.data
    if (!m) return null
    const t1 = Math.min(60, m.max_s ?? 60)
    const color = ex.cur?.color || INK
    const resp = rawTrack(raw.data, m, color, 'response · raw fluorescence of the example cell (z-scored)', t1)
    const tracks: PlayerTrack[] = [
      { key: 'stim', label: 'stimulus · one pixel at the field centre', height: 34, range: [-0.1, 1.15],
        series: [{ t: m.times, y: pixelTrace(m, m.h >> 1, m.w >> 1), color: STIM_COLOR, step: true, width: 1 }] },
      ...(resp ? [resp] : []),
    ]
    return { tracks, t0: -0.5, t1, screen: { kind: 'movie', movie: m } as PlayerScreen, hasResp: !!resp }
  }, [movie.data, raw.data, ex.cur])
  return (
    <div>
      <ExamplePicker ex={ex} />
      {built ? (
        <StimPlayer screen={built.screen} t0={built.t0} t1={built.t1} tracks={built.tracks} window={15}
          screenCaption={<>Stimulus movie <span className="mono">{movie.data!.source}</span> (first 60 s of 5 min)</>}
          note={<>The checkerboard is updated at 5 Hz{k === 'shifty_noise' && ' and shifted on a 10 µm grid'}; 15 s are shown at a time.
            {built.hasResp ? ' Response: raw fluorescence from the NWB file (not detrended), aligned to the stimulus by the recorded triggers.' : ' Raw trace not available (NWB file missing).'}</>} />
      ) : (ex.loading || movie.loading) ? <Loading /> : <div className="empty">Stimulus file not found in Stimuli/numpy.</div>}
      <ExampleFoot cur={ex.cur} />
      <div className="fig-title" style={{ fontSize: '1rem', marginTop: 16 }}>Receptive field of this cell</div>
      {rf.data?.[k] ? <div style={{ maxWidth: 720 }}><RFPlot rf={rf.data[k]} title={k === 'noise' ? 'Dense noise' : 'Shifty noise'} /></div> : rf.loading ? <Loading /> : <div className="empty">No receptive field stored.</div>}
      <div className="fig-foot">The receptive field is the response-weighted average of the stimulus frames preceding the response (reverse correlation), split into a spatial and a temporal component.</div>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------- chromatic centre/surround
function ColorPlayer() {
  const ex = useExamples('color')
  const [ch, setCh] = useState<'blue' | 'green'>('blue')
  const movie = useMovie('color', ch)
  const raw = useRaw(ex.cur?.uid, ch)
  const kern = useAsync<any>(() => (ex.cur ? get(`/api/cell/${encodeURIComponent(ex.cur.uid)}/stim/color`) : Promise.resolve(null)), [ex.cur?.uid])
  const built = useMemo(() => {
    const m = movie.data
    if (!m) return null
    const t1 = Math.min(60, m.max_s ?? 60)
    const led = ch === 'blue' ? '#6a3fb5' : '#2e8b57'
    const resp = rawTrack(raw.data, m, ex.cur?.color || INK, 'response · raw fluorescence of the example cell (z-scored)', t1)
    const cy = m.h >> 1, cx = m.w >> 1
    const tracks: PlayerTrack[] = [
      { key: 'c', label: 'stimulus · centre (250 µm spot)', height: 30, range: [-0.1, 1.15], series: [{ t: m.times, y: pixelTrace(m, cy, cx), color: led, step: true, width: 1.2 }] },
      { key: 's', label: 'stimulus · surround (annulus)', height: 30, range: [-0.1, 1.15], series: [{ t: m.times, y: pixelTrace(m, cy + 25, cx), color: led, step: true, width: 1.2 }] },
      ...(resp ? [resp] : []),
    ]
    return { tracks, t0: -0.5, t1, screen: { kind: 'movie', movie: m } as PlayerScreen, hasResp: !!resp }
  }, [movie.data, raw.data, ex.cur, ch])
  const series: any[] = []
  const d = kern.data
  if (d?.blue) series.push({ x: d.blue.rf_time, y: d.blue.centre, name: 'UV centre', color: '#6a3fb5' }, { x: d.blue.rf_time, y: d.blue.surround, name: 'UV surround', color: '#6a3fb5', dash: 'dot' })
  if (d?.green) series.push({ x: d.green.rf_time, y: d.green.centre, name: 'green centre', color: '#2e8b57' }, { x: d.green.rf_time, y: d.green.surround, name: 'green surround', color: '#2e8b57', dash: 'dot' })
  return (
    <div>
      <ExamplePicker ex={ex} />
      <div className="row" style={{ marginBottom: 8 }}>
        <span className="xs muted">LED</span>
        <Segmented size="sm" value={ch} onChange={setCh} options={[{ value: 'blue', label: 'UV (“blue”)' }, { value: 'green', label: 'green' }]} />
      </div>
      {built ? (
        <StimPlayer screen={built.screen} t0={built.t0} t1={built.t1} tracks={built.tracks} window={15}
          screenCaption={<>Stimulus movie <span className="mono">{movie.data!.source}</span> (first 60 s), shown in the LED colour</>}
          note={<>Centre and surround flicker independently (binary, 5 Hz). {built.hasResp ? 'Response: raw fluorescence from the NWB file (not detrended), aligned by the recorded triggers.' : `This cell has no ${ch === 'blue' ? 'UV' : 'green'} recording in an available NWB file.`}</>} />
      ) : movie.loading ? <Loading /> : <div className="empty">Stimulus file not found in Stimuli/numpy.</div>}
      <ExampleFoot cur={ex.cur} />
      <div className="fig-title" style={{ fontSize: '1rem', marginTop: 16 }}>Centre/surround kernels of this cell</div>
      {series.length ? <div style={{ maxWidth: 640 }}><KernelPlot series={series} height={250} yTitle="temporal RF (STA)" /></div> : kern.loading ? <Loading /> : <div className="empty">No kernels stored.</div>}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------- natural movies
function NaturalMoviePlayer() {
  const ex = useExamples('mc')
  return (
    <div>
      <ExamplePicker ex={ex} />
      {ex.cur ? <NaturalMovieView uid={ex.cur.uid} color={ex.cur.color} /> : ex.loading ? <Loading /> : <div className="empty">No natural-movie recordings with available movie files.</div>}
      <ExampleFoot cur={ex.cur}>Movie clips: Qiu et al. 2021; processing: Höfling et al. 2024.</ExampleFoot>
    </div>
  )
}
