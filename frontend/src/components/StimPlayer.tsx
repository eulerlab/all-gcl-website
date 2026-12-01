import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { movieFrameAt, paintFrame, type FrameSource, type Movie } from '../lib/movie'

/**
 * Synchronised stimulus / response player.
 *
 * Left: the stimulus as it appeared on the stimulator screen (actual frames of the exported stimulus movie, shown
 * at their recorded times). Right: stimulus and response traces on a common time axis that build up while the
 * stimulus plays, with a cursor at the current time. All times are in seconds relative to the first trigger.
 */
export interface PlayerSeries {
  t: ArrayLike<number>
  y: ArrayLike<number | null>
  color: string
  width?: number
  opacity?: number
  step?: boolean
  fill?: boolean
}
export interface PlayerTrack { key: string; label: string; height: number; series: PlayerSeries[]; range?: [number, number] }
export interface PlayerSegment { t0: number; t1: number; label: string }
export type PlayerScreen = { kind: 'movie'; movie: Movie } | { kind: 'natural'; frames: FrameSource }

const SPEEDS = [0.25, 0.5, 1, 2, 4]
const TRACK_GAP = 8
const AXIS_H = 22
const SEG_H = 18
const LABEL_H = 14

function niceStep(span: number) {
  const raw = span / 7
  const p = 10 ** Math.floor(Math.log10(raw))
  return [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw) || raw
}

function extent(series: PlayerSeries[]): [number, number] {
  let lo = Infinity, hi = -Infinity
  for (const s of series) for (let i = 0; i < s.y.length; i++) { const v = s.y[i]; if (v != null && Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v } }
  if (!Number.isFinite(lo)) return [0, 1]
  const pad = (hi - lo || 1) * 0.06
  return [lo - pad, hi + pad]
}

function pathFor(s: PlayerSeries, x: (t: number) => number, y: (v: number) => number, w0: number, w1: number) {
  let d = ''
  let pen = false
  let prevY = 0
  const n = Math.min(s.t.length, s.y.length)
  for (let i = 0; i < n; i++) {
    const t = s.t[i]
    const next = i + 1 < n ? s.t[i + 1] : t
    if (next < w0 || t > w1) { pen = false; continue }
    const v = s.y[i]
    if (v == null || !Number.isFinite(v)) { pen = false; continue }
    const X = x(t).toFixed(1), Y = y(v).toFixed(1)
    if (!pen) d += `M${X},${Y}`
    else if (s.step) d += `H${X}V${Y}`
    else d += `L${X},${Y}`
    prevY = v
    pen = true
  }
  void prevY
  return d
}

export default function StimPlayer({ screen, t0, t1, tracks, segments, window: win, overlay, screenCaption, width = 540, screenSize = 210, note }: {
  screen: PlayerScreen | null
  t0: number
  t1: number
  tracks: PlayerTrack[]
  segments?: PlayerSegment[]
  window?: number
  overlay?: (t: number) => ReactNode
  screenCaption?: ReactNode
  width?: number
  screenSize?: number
  note?: ReactNode
}) {
  const [t, setT] = useState(t0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [, setLoaded] = useState(0)
  const tRef = useRef(t0)
  const speedRef = useRef(speed)
  speedRef.current = speed
  const canvas = useRef<HTMLCanvasElement>(null)
  const img = useRef<ImageData | null>(null)
  const lastFrame = useRef<string>('')
  const clipId = useId().replace(/:/g, '')

  // reset when the content changes
  useEffect(() => { tRef.current = t0; setT(t0); lastFrame.current = '' }, [t0, t1, screen, tracks])

  // animation clock
  useEffect(() => {
    if (!playing) return
    let raf = 0
    let last = performance.now()
    const step = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      let nt = tRef.current + dt * speedRef.current
      if (nt >= t1) nt = t1
      tRef.current = nt
      setT(nt)
      if (nt >= t1) setPlaying(false)
      else raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [playing, t1])

  // natural-movie chunks trigger a redraw when they arrive
  useEffect(() => {
    if (screen?.kind !== 'natural') return
    const f = screen.frames
    const prev = f.onLoad
    f.onLoad = () => { lastFrame.current = ''; setLoaded((x) => x + 1) }
    return () => { f.onLoad = prev }
  }, [screen])

  // draw the stimulus frame
  let loading = false
  if (screen?.kind === 'natural') {
    const k = Math.floor((t - screen.frames.meta.t0) * screen.frames.meta.fps)
    loading = screen.frames.frame(Math.max(0, Math.min(screen.frames.meta.n - 1, k))) == null
  }
  useEffect(() => {
    const cv = canvas.current
    if (!cv || !screen) return
    const ctx = cv.getContext('2d')!
    if (screen.kind === 'movie') {
      const m = screen.movie
      if (cv.width !== m.w || cv.height !== m.h) { cv.width = m.w; cv.height = m.h; img.current = null }
      if (!img.current) img.current = ctx.createImageData(m.w, m.h)
      const k = movieFrameAt(m, t)
      const id = `m${m.key}${m.variant}${k}`
      if (id === lastFrame.current) return
      lastFrame.current = id
      if (k == null) img.current.data.fill(0)
      else paintFrame(img.current.data, m.frames, k * m.w * m.h, m.w * m.h, m.colour)
      ctx.putImageData(img.current, 0, 0)
    } else {
      const meta = screen.frames.meta
      if (cv.width !== meta.w || cv.height !== meta.h) { cv.width = meta.w; cv.height = meta.h; img.current = null }
      if (!img.current) img.current = ctx.createImageData(meta.w, meta.h)
      const k = Math.max(0, Math.min(meta.n - 1, Math.floor((t - meta.t0) * meta.fps)))
      const id = `n${meta.seq}${k}`
      if (id === lastFrame.current) return
      const f = screen.frames.frame(k)
      if (!f) return
      lastFrame.current = id
      paintFrame(img.current.data, f[0], f[1], meta.w * meta.h, screen.frames.format)
      ctx.putImageData(img.current, 0, 0)
    }
  })

  // time window and scales
  const span = win && win < t1 - t0 ? win : t1 - t0
  const w0 = win && win < t1 - t0 ? Math.min(t1 - span, t0 + Math.floor((t - t0) / span) * span) : t0
  const w1 = w0 + span
  const W = width
  const heights = tracks.map((tr) => tr.height)
  const segH = segments?.length ? SEG_H : 0
  const H = segH + heights.reduce((a, b) => a + b + LABEL_H, 0) + TRACK_GAP * Math.max(0, tracks.length - 1) + AXIS_H
  const x = (v: number) => ((v - w0) / span) * W

  const ranges = useMemo(() => tracks.map((tr) => tr.range || extent(tr.series)), [tracks])
  const paths = useMemo(() => {
    let top = segH
    return tracks.map((tr, i) => {
      const [lo, hi] = ranges[i]
      top += LABEL_H
      const y = (v: number) => top + tr.height - ((v - lo) / (hi - lo || 1)) * tr.height
      const xs = (v: number) => ((v - w0) / span) * W
      const out = { top, height: tr.height, label: tr.label, zero: lo < 0 && hi > 0 ? y(0) : null,
        items: tr.series.map((s) => ({ d: pathFor(s, xs, y, w0, w1), s, base: y(Math.max(lo, Math.min(hi, 0))) })) }
      top += tr.height + TRACK_GAP
      return out
    })
  }, [tracks, ranges, w0, w1, span, W, segH])

  const xc = Math.max(0, Math.min(W, x(t)))
  const ticks: number[] = []
  const st = niceStep(span)
  for (let v = Math.ceil(w0 / st) * st; v <= w1 + 1e-9; v += st) ticks.push(+v.toFixed(6))
  const tracksBottom = H - AXIS_H
  const seek = (v: number) => { tRef.current = v; setT(v) }
  const atEnd = t >= t1 - 1e-6

  return (
    <div className="player">
      <div className="player-main">
        <div className="player-screen" style={{ width: screenSize }}>
          <div style={{ position: 'relative', width: screenSize, height: screenSize }}>
            <canvas ref={canvas} className="pix" style={{ width: screenSize, height: screenSize }} />
            {!playing && (
              <button className="player-big" onClick={() => { if (atEnd) seek(t0); setPlaying(true) }} aria-label="play">
                {atEnd ? '↺' : '▶'}
              </button>
            )}
            {loading && <div className="player-loading">loading frames…</div>}
            {screen && (() => {
              const [w, um] = screen.kind === 'movie' ? [screen.movie.w, screen.movie.pixel_um] : [screen.frames.meta.w, screen.frames.meta.pixel_um]
              const L = 200, px = (L / (w * um)) * screenSize
              return <div className="player-scale" style={{ width: px }}><span>{L} µm</span></div>
            })()}
          </div>
          {screenCaption && <div className="xs muted" style={{ marginTop: 4 }}>{screenCaption}</div>}
          {overlay && <div style={{ marginTop: 8 }}>{overlay(t)}</div>}
        </div>
        <div className="player-tracks" style={{ maxWidth: W }}>
          <svg viewBox={`-2 0 ${W + 4} ${H}`} width="100%" style={{ display: 'block', maxWidth: W + 4, overflow: 'visible' }}
            onClick={(e) => {
              const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect()
              const v = w0 + ((e.clientX - r.left) / r.width) * span
              seek(Math.max(t0, Math.min(t1, v)))
            }}>
            <defs><clipPath id={clipId}><rect x={-2} y={0} width={xc + 2} height={H} /></clipPath></defs>
            {segments?.filter((s) => s.t1 > w0 && s.t0 < w1).map((s, i) => {
              const a = Math.max(0, x(s.t0)), b = Math.min(W, x(s.t1))
              const on = t >= s.t0 && t < s.t1
              return (
                <g key={i}>
                  <line x1={a} x2={a} y1={4} y2={tracksBottom} stroke="#e6e9ed" strokeWidth={1} />
                  {b - a > 18 && <text x={(a + b) / 2} y={11} textAnchor="middle" fontSize={10} fill={on ? '#1b2631' : '#8a939d'} fontWeight={on ? 600 : 400}>{s.label}</text>}
                </g>
              )
            })}
            {paths.map((p, i) => (
              <g key={i}>
                <rect x={0} y={p.top} width={W} height={p.height} fill="#fafbfc" />
                {p.zero != null && <line x1={0} x2={W} y1={p.zero} y2={p.zero} stroke="#e3e7eb" strokeWidth={1} />}
                <text x={0} y={p.top - 4} fontSize={10} fill="#6b7682">{p.label}</text>
                <g clipPath={`url(#${clipId})`}>
                  {p.items.map((it, j) => (
                    <g key={j}>
                      {it.s.fill && it.d && <path d={`${it.d}V${it.base}H${x(w0)}Z`} fill={it.s.color} opacity={0.12} />}
                      <path d={it.d} fill="none" stroke={it.s.color} strokeWidth={it.s.width ?? 1.4} opacity={it.s.opacity ?? 1} strokeLinejoin="round" />
                    </g>
                  ))}
                </g>
              </g>
            ))}
            <line x1={xc} x2={xc} y1={segH ? 2 : 0} y2={tracksBottom} stroke="#c0392b" strokeWidth={1.2} />
            <line x1={0} x2={W} y1={tracksBottom + 2} y2={tracksBottom + 2} stroke="#c8ced5" strokeWidth={1} />
            {ticks.map((v) => (
              <g key={v}>
                <line x1={x(v)} x2={x(v)} y1={tracksBottom + 2} y2={tracksBottom + 6} stroke="#9aa3ad" strokeWidth={1} />
                <text x={x(v)} y={tracksBottom + 17} textAnchor="middle" fontSize={10} fill="#6b7682">{Number.isInteger(v) ? v : v.toFixed(1)}</text>
              </g>
            ))}
          </svg>
          <div className="player-controls">
            <button className="btn small" onClick={() => { if (playing) setPlaying(false); else { if (atEnd) seek(t0); setPlaying(true) } }} style={{ minWidth: 64 }}>
              {playing ? '❚❚ Pause' : atEnd ? '↺ Replay' : '▶ Play'}
            </button>
            <input type="range" min={t0} max={t1} step={0.01} value={t} onChange={(e) => seek(+e.target.value)} aria-label="time" />
            <span className="xs mono" style={{ minWidth: 92, textAlign: 'right' }}>{t.toFixed(1)} / {t1.toFixed(1)} s</span>
            <div className="seg" style={{ fontSize: 11 }}>
              {SPEEDS.map((s) => <button key={s} className={s === speed ? 'on' : ''} onClick={() => setSpeed(s)}>{s}×</button>)}
            </div>
          </div>
          {note && <div className="xs muted" style={{ marginTop: 4 }}>{note}</div>}
        </div>
      </div>
    </div>
  )
}
