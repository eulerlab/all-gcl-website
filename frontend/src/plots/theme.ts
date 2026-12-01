import type { Layout } from 'plotly.js'

export const INK = '#1b2631'
export const INK2 = '#3b4754'
export const MUTED = '#6b7682'
export const GRID = '#eceff2'
export const LINE = '#d8dde3'
export const ACCENT = '#1f5f8b'
export const FONT = 'Inter Variable, Inter, -apple-system, Segoe UI, Roboto, Arial, sans-serif'

export function baseLayout(extra: Partial<Layout> = {}): Partial<Layout> {
  return {
    font: { family: FONT, size: 11.5, color: INK2 },
    margin: { l: 52, r: 14, t: 10, b: 42 },
    paper_bgcolor: 'rgba(0,0,0,0)',
    plot_bgcolor: 'rgba(0,0,0,0)',
    hoverlabel: { bgcolor: '#fff', bordercolor: LINE, font: { family: FONT, size: 12, color: INK } },
    showlegend: false,
    xaxis: axis(),
    yaxis: axis(),
    ...extra,
  }
}

export function axis(extra: Record<string, unknown> = {}) {
  return {
    gridcolor: GRID,
    zerolinecolor: LINE,
    linecolor: LINE,
    tickcolor: LINE,
    ticks: 'outside',
    ticklen: 3,
    showline: true,
    zeroline: false,
    automargin: true,
    title: { font: { size: 11.5, color: MUTED }, standoff: 6 },
    ...extra,
  } as any
}

export function hexA(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`
}

/** Mean +/- SD band traces (fill between) for Plotly. */
export function band(x: number[], mean: (number | null)[], sd: (number | null)[], color: string, name: string, opts: { showlegend?: boolean; width?: number; dash?: string; legendgroup?: string } = {}) {
  const up = mean.map((m, i) => (m == null || sd[i] == null ? null : m + (sd[i] as number)))
  const lo = mean.map((m, i) => (m == null || sd[i] == null ? null : m - (sd[i] as number)))
  const lg = opts.legendgroup || name
  return [
    { x, y: lo, type: 'scatter', mode: 'lines', line: { width: 0 }, hoverinfo: 'skip', showlegend: false, legendgroup: lg },
    { x, y: up, type: 'scatter', mode: 'lines', line: { width: 0 }, fill: 'tonexty', fillcolor: hexA(color, 0.16), hoverinfo: 'skip', showlegend: false, legendgroup: lg },
    { x, y: mean, type: 'scatter', mode: 'lines', line: { color, width: opts.width ?? 1.8, dash: opts.dash }, name, showlegend: opts.showlegend ?? false, legendgroup: lg,
      hovertemplate: `${name}<br>t = %{x:.2f} s<br>%{y:.3f}<extra></extra>` },
  ] as any[]
}

export const SUPERGROUP_ORDER = ['off', 'onoff', 'faston', 'slowon', 'unc', 'dac']
