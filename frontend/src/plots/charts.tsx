import { useMemo } from 'react'
import type { Data, Layout } from 'plotly.js'
import Plot from '../components/Plot'
import { useApp } from '../lib/state'
import type { Hist } from '../lib/types'
import { axis, baseLayout, hexA, INK, LINE, MUTED, SUPERGROUP_ORDER } from './theme'

/** Counts per functional group (G1–G46), coloured by group; click toggles a group filter. */
export function GroupBars({ counts, base, height = 230, selected, onToggle, normalize }: {
  counts: Record<string, number>; base?: Record<string, number>; height?: number; selected?: number[] | null
  onToggle?: (g: number) => void; normalize?: boolean
}) {
  const { meta } = useApp()
  const groups = meta.labels.groups
  const data = useMemo(() => {
    const tot = Object.values(counts).reduce((a, b) => a + b, 0) || 1
    const y = groups.map((g) => (normalize ? (100 * (counts[g.id] || 0)) / tot : counts[g.id] || 0))
    const sel = selected && selected.length ? new Set(selected) : null
    const traces: Partial<Data>[] = []
    if (base) {
      const btot = Object.values(base).reduce((a, b) => a + b, 0) || 1
      traces.push({
        type: 'bar', x: groups.map((g) => g.label), y: groups.map((g) => (normalize ? (100 * (base[g.id] || 0)) / btot : base[g.id] || 0)),
        marker: { color: 'rgba(0,0,0,0)', line: { color: '#b8c0c8', width: 1 } }, hoverinfo: 'skip', name: 'all',
      } as any)
    }
    traces.push({
      type: 'bar', x: groups.map((g) => g.label), y,
      marker: { color: groups.map((g) => (sel && !sel.has(g.id) ? hexA(g.color, 0.25) : g.color)) },
      customdata: groups.map((g) => [g.name, counts[g.id] || 0, g.classifier_supergroup]),
      hovertemplate: normalize
        ? '<b>%{x}</b> %{customdata[0]}<br>%{y:.2f} % of selected cells (n = %{customdata[1]:,})<br>%{customdata[2]}<extra></extra>'
        : '<b>%{x}</b> %{customdata[0]}<br>n = %{y:,}<br>%{customdata[2]}<extra></extra>',
    } as any)
    return traces
  }, [counts, base, groups, selected, normalize])
  const layout = useMemo(() => baseLayout({
    barmode: 'overlay', bargap: 0.18, margin: { l: 48, r: 6, t: 6, b: 48 },
    xaxis: axis({ tickangle: -90, tickfont: { size: 9.5 }, showgrid: false, fixedrange: true }),
    yaxis: axis({ title: { text: normalize ? '% of cells' : 'cells' }, fixedrange: true }),
  }), [normalize])
  return <Plot data={data} layout={layout} height={height} filename="allgcl-groups"
    onClick={(e) => { const p = e.points[0]; if (onToggle && p) onToggle(parseInt(String(p.x).slice(1))) }} />
}

/** Stacked horizontal bar of the six supergroups. */
export function SupergroupBar({ counts, height = 64 }: { counts: Record<string, number>; height?: number }) {
  const { meta } = useApp()
  const tot = Object.values(counts).reduce((a, b) => a + b, 0) || 1
  const sgs = SUPERGROUP_ORDER.map((k) => meta.labels.supergroups.find((s) => s.key === k)!)
  return (
    <div>
      <div style={{ display: 'flex', height: 14, borderRadius: 3, overflow: 'hidden' }}>
        {sgs.map((s) => <div key={s.key} title={`${s.label}: ${(counts[s.key] || 0).toLocaleString()} (${((100 * (counts[s.key] || 0)) / tot).toFixed(1)} %)`}
          style={{ width: `${(100 * (counts[s.key] || 0)) / tot}%`, background: s.color }} />)}
      </div>
      <div className="row" style={{ gap: 14, marginTop: 8, height: height - 22, alignItems: 'flex-start' }}>
        {sgs.map((s) => (
          <span key={s.key} className="small" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
            <span style={{ width: 9, height: 9, borderRadius: 2, background: s.color }} />
            {s.label} <span className="muted">{((100 * (counts[s.key] || 0)) / tot).toFixed(1)} %</span>
          </span>
        ))}
      </div>
    </div>
  )
}

/** Histogram: selected cells (solid) over the same population without the quality filter (outline). */
export function HistPlot({ h, xTitle, threshold, height = 200, color = INK, logY, hideBase }: {
  h: Hist; xTitle: string; threshold?: number | null; height?: number; color?: string; logY?: boolean; hideBase?: boolean
}) {
  const data = useMemo(() => {
    const centers = h.edges.slice(0, -1).map((e, i) => (e + h.edges[i + 1]) / 2)
    const w = h.edges[1] - h.edges[0]
    const t: Partial<Data>[] = []
    if (!hideBase) t.push({ type: 'bar', x: centers, y: h.base, width: w, marker: { color: 'rgba(0,0,0,0)', line: { color: '#aeb6bf', width: 1 } }, name: 'before quality filter',
      hovertemplate: '%{x:.2f}: %{y:,} (before quality filter)<extra></extra>' } as any)
    t.push({ type: 'bar', x: centers, y: h.selected, width: w, marker: { color: hexA(color, 0.85) }, name: 'selected',
      hovertemplate: '%{x:.2f}: %{y:,} cells<extra></extra>' } as any)
    return t
  }, [h, color, hideBase])
  const layout = useMemo(() => {
    const shapes: any[] = threshold != null ? [{ type: 'line', x0: threshold, x1: threshold, yref: 'paper', y0: 0, y1: 1, line: { color: '#c0392b', width: 1.2, dash: 'dash' } }] : []
    return baseLayout({
      barmode: 'overlay', bargap: 0, margin: { l: 50, r: 8, t: 6, b: 38 }, shapes,
      xaxis: axis({ title: { text: xTitle }, range: [h.edges[0], h.edges[h.edges.length - 1]] }),
      yaxis: axis({ title: { text: 'cells' }, type: logY ? 'log' : 'linear' }),
    })
  }, [threshold, xTitle, h, logY])
  return <Plot data={data} layout={layout} height={height} />
}

/** Simple categorical bar chart (composition). */
export function CategoryBars({ counts, height = 170, color = '#7d8995', order, labels, horizontal }: {
  counts: Record<string, number>; height?: number; color?: string; order?: string[]; labels?: Record<string, string>; horizontal?: boolean
}) {
  const keys = order ? order.filter((k) => k in counts) : Object.keys(counts).sort()
  const tot = keys.reduce((a, k) => a + (counts[k] || 0), 0) || 1
  const lab = keys.map((k) => labels?.[k] ?? k.replace('Experimenter_', 'Exp. '))
  const vals = keys.map((k) => counts[k] || 0)
  const data = [{
    type: 'bar', orientation: horizontal ? 'h' : 'v', x: horizontal ? vals : lab, y: horizontal ? lab : vals, marker: { color },
    customdata: vals.map((v) => ((100 * v) / tot).toFixed(1)),
    hovertemplate: horizontal ? '%{y}: %{x:,} (%{customdata} %)<extra></extra>' : '%{x}: %{y:,} (%{customdata} %)<extra></extra>',
  }] as Partial<Data>[]
  const layout = baseLayout({
    margin: horizontal ? { l: 90, r: 10, t: 4, b: 30 } : { l: 46, r: 6, t: 4, b: 40 }, bargap: 0.3,
    xaxis: axis({ fixedrange: true, showgrid: !!horizontal }), yaxis: axis({ fixedrange: true, showgrid: !horizontal, autorange: horizontal ? 'reversed' : true }),
  })
  return <Plot data={data} layout={layout} height={height} />
}

export const RETINA_RANGE = 2750

/** Retina map layout: x = -temporal_nasal (nasal left, temporal right; Fig. 4 convention), y = dorsal up. Units mm. */
export function retinaLayout(extra: Partial<Layout> = {}): Partial<Layout> {
  const R = RETINA_RANGE / 1000
  const circle = (r: number, dash = 'dot') => ({ type: 'circle', xref: 'x', yref: 'y', x0: -r, y0: -r, x1: r, y1: r, line: { color: LINE, width: 1, dash } })
  return baseLayout({
    margin: { l: 44, r: 10, t: 10, b: 40 },
    xaxis: axis({ range: [-R, R], title: { text: '← nasal · temporal → (mm)' }, zeroline: true, zerolinecolor: '#e3e7eb', scaleanchor: 'y', scaleratio: 1, showgrid: false }),
    yaxis: axis({ range: [-R, R], title: { text: '← ventral · dorsal → (mm)' }, zeroline: true, zerolinecolor: '#e3e7eb', showgrid: false }),
    shapes: [circle(1), circle(2) as any],
    annotations: [
      { x: 0, y: R * 0.97, text: 'D', showarrow: false, font: { size: 12, color: MUTED } },
      { x: 0, y: -R * 0.97, text: 'V', showarrow: false, font: { size: 12, color: MUTED } },
      { x: -R * 0.97, y: 0, text: 'N', showarrow: false, font: { size: 12, color: MUTED } },
      { x: R * 0.97, y: 0, text: 'T', showarrow: false, font: { size: 12, color: MUTED } },
      { x: 2 * 0.7071, y: -2 * 0.7071, text: '2 mm', showarrow: false, font: { size: 10, color: MUTED }, xanchor: 'left', yanchor: 'top' },
    ] as any,
    dragmode: 'pan',
    ...extra,
  })
}

/** log2 relative density (Fig. 4 method) as a heatmap inside the 2-mm disc. */
export function densityTrace(grid: number[], z: (number | null)[][], showscale = true): Partial<Data> {
  const g = grid.map((v) => v / 1000)
  return {
    type: 'heatmap', x: g, y: g, z, zmin: -1, zmax: 1, zsmooth: 'best',
    colorscale: [[0, '#3b4cc0'], [0.25, '#8db0fe'], [0.5, '#f2f2f2'], [0.75, '#f49a7b'], [1, '#b40426']],
    showscale,
    colorbar: { title: { text: 'relative<br>density', side: 'top', font: { size: 10.5 } }, tickvals: [-1, 0, 1], ticktext: ['50 %', '100 %', '200 %'], thickness: 9, len: 0.6, outlinewidth: 0, tickfont: { size: 10 } },
    hovertemplate: 'x %{x:.2f} mm, y %{y:.2f} mm<br>log₂ ratio %{z:.2f}<extra></extra>',
  } as any
}

/** HTML colour legend for relative-density maps (keeps all small maps the same size). */
export function DensityLegend() {
  return (
    <div className="row-tight xs muted" style={{ gap: 6 }}>
      <span>50 %</span>
      <span style={{ width: 120, height: 8, borderRadius: 2, background: 'linear-gradient(90deg, #3b4cc0, #8db0fe, #f2f2f2, #f49a7b, #b40426)' }} />
      <span>200 %</span>
      <span>relative density (log scale; 100 % = same proportion as all cells)</span>
    </div>
  )
}
