import { useMemo } from 'react'
import type { Data } from 'plotly.js'
import Plot from '../components/Plot'
import { alignStim, type CenterTrace } from './responses'
import { axis, band, baseLayout } from './theme'

export interface StackRow {
  label: string
  color: string
  chirp?: { mean: (number | null)[] | null; sd?: (number | null)[] | null } | null
  bar?: { mean: (number | null)[] | null; sd?: (number | null)[] | null } | null
  hover?: string
}

const DT = 0.128 // chirp_8Hz_average_norm and bar kernel sampling interval (s)

/**
 * Small multiples of mean ± SD chirp responses (left) and moving-bar time courses (right), one row per group,
 * with the chirp stimulus above and aligned to the responses. Fixed panel proportions keep traces readable.
 */
export function ResponseStack({ rows, stim, triggerOffset = 0, barStim, barOffset, rowHeight = 64, maxWidth = 800, filename = 'allgcl-responses' }: {
  rows: StackRow[]
  stim?: CenterTrace | null
  triggerOffset?: number
  /** light at the field centre during the moving-bar sweeps, and the start of the bar time course after each direction trigger (s) */
  barStim?: CenterTrace | null
  barOffset?: number | null
  rowHeight?: number
  maxWidth?: number
  filename?: string
}) {
  const fig = useMemo(() => {
    const n = rows.length
    const stimH = stim ? 58 : 0
    const top = 26, bottom = 44, gap = 8
    const height = top + stimH + (stim ? gap : 0) + n * rowHeight + bottom
    const inner = height - top - bottom
    const frac = (px: number) => px / inner
    const traces: Partial<Data>[] = []
    const lay: any = baseLayout({
      margin: { l: 112, r: 12, t: top, b: bottom },
      xaxis: axis({ domain: [0, 0.73], title: { text: 'chirp: time (s)', standoff: 6 }, anchor: `y${n + 1}`, range: [0, 33.2] }),
      xaxis2: axis({ domain: [0.79, 1], title: { text: 'bar: time (s)', standoff: 6 }, anchor: `y${n + 1}`, range: [0, 32 * DT] }),
      showlegend: false,
      annotations: [
        { xref: 'paper', yref: 'paper', x: 0, y: 1, yanchor: 'bottom', xanchor: 'left', showarrow: false, text: 'Chirp response (mean ± SD)', font: { size: 11, color: '#6b7682' } },
        { xref: 'paper', yref: 'paper', x: 0.79, y: 1, yanchor: 'bottom', xanchor: 'left', showarrow: false, text: 'Moving-bar time course', font: { size: 11, color: '#6b7682' } },
      ],
    })
    let y1 = 1
    if (stim) {
      const a = alignStim(stim, triggerOffset)
      traces.push({ x: a.t, y: a.y, type: 'scatter', mode: 'lines', line: { color: '#3b4754', width: 1.3, shape: 'hv' }, fill: 'tozeroy', fillcolor: 'rgba(59,71,84,0.07)',
        xaxis: 'x', yaxis: 'y', hovertemplate: 'stimulus %{y:.2f}<extra></extra>' } as any)
      if (barStim && barOffset != null) {
        const b = alignStim(barStim, -barOffset)
        const keep = b.t.map((x) => x >= -0.2 && x <= 32 * DT + 0.2)
        traces.push({ x: b.t.filter((_, i) => keep[i]), y: b.y.filter((_, i) => keep[i]), type: 'scatter', mode: 'lines', line: { color: '#3b4754', width: 1.3, shape: 'hv' },
          fill: 'tozeroy', fillcolor: 'rgba(59,71,84,0.07)', xaxis: 'x2', yaxis: 'y', hovertemplate: 'bar at the field centre %{y:.2f}<extra></extra>' } as any)
      }
      lay.yaxis = axis({ domain: [1 - frac(stimH), 1], range: [-0.05, 1.08], showticklabels: false, ticks: '', showgrid: false, zeroline: false })
      lay.annotations.push({ xref: 'paper', yref: 'paper', x: -0.012, y: 1 - frac(stimH) / 2, xanchor: 'right', yanchor: 'middle', showarrow: false, text: 'stimulus', font: { size: 11, color: '#3b4754' } })
      y1 = 1 - frac(stimH + gap)
    } else {
      lay.yaxis = axis({ visible: false })
    }
    rows.forEach((r, i) => {
      const yname = `y${i + 2}`
      const dom = [y1 - frac((i + 1) * rowHeight) + frac(6), y1 - frac(i * rowHeight)]
      lay[`yaxis${i + 2}`] = axis({ domain: dom, range: [-1.12, 1.12], showticklabels: false, ticks: '', showline: false, zeroline: true, zerolinecolor: '#e3e7eb', showgrid: false, fixedrange: true })
      lay.annotations.push({ xref: 'paper', yref: 'paper', x: -0.012, y: (dom[0] + dom[1]) / 2, xanchor: 'right', yanchor: 'middle', showarrow: false, text: r.label, font: { size: 11.5, color: r.color } })
      if (r.chirp?.mean) {
        const t = r.chirp.mean.map((_, j) => j * DT)
        for (const tr of band(t, r.chirp.mean, r.chirp.sd || r.chirp.mean.map(() => 0), r.color, r.hover || r.label, { width: 1.6 })) traces.push({ ...tr, xaxis: 'x', yaxis: yname })
      }
      if (r.bar?.mean) {
        const t = r.bar.mean.map((_, j) => j * DT)
        for (const tr of band(t, r.bar.mean, r.bar.sd || r.bar.mean.map(() => 0), r.color, r.hover || r.label, { width: 1.6 })) traces.push({ ...tr, xaxis: 'x2', yaxis: yname })
      }
    })
    // the x axes are anchored to the last row
    lay.xaxis.anchor = `y${n + 1}`
    lay.xaxis2.anchor = `y${n + 1}`
    return { traces, lay, height }
  }, [rows, stim, triggerOffset, barStim, barOffset, rowHeight])
  return (
    <div style={{ maxWidth }}>
      <Plot data={fig.traces} layout={fig.lay} height={fig.height} filename={filename} />
    </div>
  )
}
