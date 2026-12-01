import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useApp } from '../lib/state'
import { fmtInt } from '../lib/format'

export function Segmented<T extends string>({ value, options, onChange, size }: {
  value: T; options: { value: T; label: ReactNode; disabled?: boolean; title?: string }[]; onChange: (v: T) => void; size?: 'sm'
}) {
  return (
    <div className="seg" role="tablist" style={size ? { fontSize: 11 } : undefined}>
      {options.map((o) => (
        <button key={o.value} className={o.value === value ? 'on' : ''} disabled={o.disabled} title={o.title}
          onClick={() => onChange(o.value)} role="tab" aria-selected={o.value === value}>{o.label}</button>
      ))}
    </div>
  )
}

export function Chip({ on, dim, onClick, children, count, color, title, removable }: {
  on?: boolean; dim?: boolean; onClick?: () => void; children: ReactNode; count?: number | null; color?: string; title?: string; removable?: boolean
}) {
  return (
    <span className={`chip ${on ? 'on' : ''} ${dim ? 'dim' : ''} ${removable ? 'removable' : ''}`} onClick={onClick} title={title} role="button" tabIndex={0}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onClick?.()}>
      {color && <span className="dot" style={{ background: color }} />}
      {children}
      {count != null && <span className="n">{fmtInt(count)}</span>}
    </span>
  )
}

export function GroupBadge({ id, showName = true, small }: { id: number | null | undefined; showName?: boolean; small?: boolean }) {
  const { groups } = useApp()
  if (id == null || id < 1) return <span className="muted">unclassified</span>
  const g = groups.get(id)
  if (!g) return <span>G{id}</span>
  return (
    <span className="gbadge" title={`${g.label} · ${g.name} (${g.classifier_supergroup})`} style={small ? { fontSize: 12 } : undefined}>
      <span className="sw" style={{ background: g.color }} />
      <span className="gid">{g.label}</span>
      {showName && <span>{g.name}</span>}
    </span>
  )
}

export function Section({ title, desc, children, right, id }: { title: ReactNode; desc?: ReactNode; children: ReactNode; right?: ReactNode; id?: string }) {
  return (
    <section className="section" id={id}>
      <div className="section-head">
        <h3>{title}</h3>
        {desc && <span className="desc">{desc}</span>}
        <span className="spacer" />
        {right}
      </div>
      {children}
    </section>
  )
}

export function Fig({ title, sub, foot, children, right }: { title?: ReactNode; sub?: ReactNode; foot?: ReactNode; children: ReactNode; right?: ReactNode }) {
  return (
    <div className="fig">
      {(title || right) && (
        <div className="row" style={{ alignItems: 'baseline', marginBottom: 2 }}>
          {title && <div className="fig-title">{title}</div>}
          <span className="spacer" />
          {right}
        </div>
      )}
      {sub && <div className="fig-sub">{sub}</div>}
      {children}
      {foot && <div className="fig-foot">{foot}</div>}
    </div>
  )
}

export function Q({ tip }: { tip: string }) {
  return <span className="tooltip-q" title={tip}>?</span>
}

export function Loading({ text = 'Loading…' }: { text?: string }) {
  return <div className="loading">{text}</div>
}

export function ErrorBox({ error }: { error: string | null }) {
  if (!error) return null
  return <div className="err">Error: {error}</div>
}

/** Dual-thumb range slider. value [lo, hi] with null meaning unbounded. */
export function RangeSlider({ min, max, step, value, onChange, fmt = (v: number) => v.toFixed(2) }: {
  min: number; max: number; step: number; value: [number | null, number | null]; onChange: (v: [number | null, number | null]) => void; fmt?: (v: number) => string
}) {
  const [lo, setLo] = useState(value[0] ?? min)
  const [hi, setHi] = useState(value[1] ?? max)
  useEffect(() => { setLo(value[0] ?? min); setHi(value[1] ?? max) }, [value[0], value[1], min, max])
  const commit = (l: number, h: number) => onChange([l <= min + 1e-12 ? null : l, h >= max - 1e-12 ? null : h])
  const pos = (v: number) => ((v - min) / (max - min)) * 100
  return (
    <div>
      <div className="range">
        <div className="track" />
        <div className="fill" style={{ left: `${pos(lo)}%`, width: `${pos(hi) - pos(lo)}%` }} />
        <input type="range" min={min} max={max} step={step} value={lo} aria-label="minimum"
          onChange={(e) => setLo(Math.min(+e.target.value, hi))} onMouseUp={() => commit(lo, hi)} onTouchEnd={() => commit(lo, hi)} onKeyUp={() => commit(lo, hi)} />
        <input type="range" min={min} max={max} step={step} value={hi} aria-label="maximum"
          onChange={(e) => setHi(Math.max(+e.target.value, lo))} onMouseUp={() => commit(lo, hi)} onTouchEnd={() => commit(lo, hi)} onKeyUp={() => commit(lo, hi)} />
      </div>
      <div className="range-vals"><span>{fmt(lo)}</span><span>{fmt(hi)}</span></div>
    </div>
  )
}

/** Small SVG line with optional ±SD band (for dense small multiples where Plotly would be too heavy). */
export function Spark({ y, sd, color = '#1b2631', width = 220, height = 34, yMin = -1, yMax = 1, band = true, strokeWidth = 1.3, markers }: {
  y: (number | null)[] | null | undefined; sd?: (number | null)[] | null; color?: string; width?: number; height?: number; yMin?: number; yMax?: number; band?: boolean; strokeWidth?: number
  markers?: number[]
}) {
  if (!y || !y.length) return <svg width={width} height={height} />
  const n = y.length
  const X = (i: number) => (i / (n - 1)) * (width - 2) + 1
  const Y = (v: number) => height - 1 - ((v - yMin) / (yMax - yMin)) * (height - 2)
  let d = ''
  y.forEach((v, i) => { if (v != null) d += `${d && y[i - 1] != null ? 'L' : 'M'}${X(i).toFixed(1)},${Y(Math.max(yMin, Math.min(yMax, v))).toFixed(1)}` })
  let area = ''
  if (band && sd) {
    const up = y.map((v, i) => (v == null || sd[i] == null ? null : Math.min(yMax, v + (sd[i] as number))))
    const lo = y.map((v, i) => (v == null || sd[i] == null ? null : Math.max(yMin, v - (sd[i] as number))))
    const pts = up.map((v, i) => (v == null ? null : `${X(i).toFixed(1)},${Y(v).toFixed(1)}`)).filter(Boolean)
    const pts2 = lo.map((v, i) => (v == null ? null : `${X(i).toFixed(1)},${Y(v).toFixed(1)}`)).filter(Boolean).reverse()
    if (pts.length) area = `M${pts.join('L')}L${pts2.join('L')}Z`
  }
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" style={{ display: 'block', overflow: 'visible', maxWidth: '100%' }}>
      <line x1={0} x2={width} y1={Y(0)} y2={Y(0)} stroke="#e3e7eb" strokeWidth={1} vectorEffect="non-scaling-stroke" />
      {markers?.map((m, i) => <line key={i} x1={X(m)} x2={X(m)} y1={0} y2={height} stroke="#e3e7eb" strokeWidth={1} />)}
      {area && <path d={area} fill={color} opacity={0.15} />}
      <path d={d} fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

/** Stimulus intensity (step function) resampled onto [0, tMax] so that it aligns with Spark traces of the same width. */
export function StimSpark({ t, y, tMax, width, height }: { t: number[]; y: number[]; tMax: number; width: number; height: number }) {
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
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" style={{ display: 'block', maxWidth: '100%' }}>
      <path d={d} fill="none" stroke="#3b4754" strokeWidth={1.3} vectorEffect="non-scaling-stroke" />
    </svg>
  )
}
