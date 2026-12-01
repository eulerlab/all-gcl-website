import { useMemo } from 'react'
import type { Data } from 'plotly.js'
import Plot from '../components/Plot'
import { get } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { axis, baseLayout, hexA, INK, MUTED } from './theme'

export interface CenterTrace { t: number[]; intensity: number[]; triggers: number[] }

export function useStimPreview(key: string) {
  return useAsync<any>(() => get(`/api/stimuli/${key}/preview`), [key])
}

/** Light at the field centre during the moving-bar sweeps (setup 1 export; all bar exports cover the centre 1.5–2.5 s after each trigger). */
export function barCenterTrace(preview: any): CenterTrace | null {
  const setups = preview?.setups ?? {}
  return setups['1']?.center ?? (Object.values(setups)[0] as any)?.center ?? null
}

/** Shift a stimulus centre trace so that its first trigger falls at `firstTrigger` (response time axis). */
export function alignStim(c: CenterTrace, firstTrigger: number, trigIndex = 0) {
  const shift = firstTrigger - c.triggers[trigIndex]
  return { t: c.t.map((x) => x + shift), y: c.intensity, triggers: c.triggers.map((x) => x + shift) }
}

const STIM_COLOR = '#4b5560'

/** Stimulus / trials / normalised average for repeated full-field stimuli (chirp, chirpInt, csl, spots). */
export function SnippetPlot({ d, stim, color = INK, height = 470, avgKind = '60', title }: {
  d: any; stim?: CenterTrace | null; color?: string; height?: number; avgKind?: '60' | '8'; title?: string
}) {
  const { data, layout } = useMemo(() => {
    const traces: Partial<Data>[] = []
    const t: number[] = d.t
    const trigs: number[] = (d.triggers_rel_mean || []).filter((x: number | null) => x != null)
    const hasStim = !!stim && trigs.length > 0
    if (hasStim) {
      const a = alignStim(stim!, trigs[0])
      traces.push({ x: a.t, y: a.y, type: 'scatter', mode: 'lines', line: { color: STIM_COLOR, width: 1, shape: 'hv' }, xaxis: 'x', yaxis: 'y3', hovertemplate: 'stimulus %{y:.2f}<extra></extra>' } as any)
    }
    const R = d.snippets.length
    const mean = t.map((_, i) => {
      let s = 0, n = 0
      for (let r = 0; r < R; r++) { const v = d.snippets[r][i]; if (v != null) { s += v; n++ } }
      return n ? s / n : null
    })
    for (let r = 0; r < R; r++) {
      traces.push({ x: t, y: d.snippets[r], type: 'scatter', mode: 'lines', line: { color: hexA(color, 0.35), width: 0.9 }, name: `trial ${r + 1}`, xaxis: 'x', yaxis: 'y2',
        hovertemplate: `trial ${r + 1}: %{y:.2f}<extra></extra>` } as any)
    }
    traces.push({ x: t, y: mean, type: 'scatter', mode: 'lines', line: { color, width: 1.6 }, name: 'mean of trials', xaxis: 'x', yaxis: 'y2', hovertemplate: 'mean %{y:.2f}<extra></extra>' } as any)
    const avg = avgKind === '60' ? d.avg60 || d.avg8 : d.avg8 || d.avg60
    if (avg) {
      traces.push({ x: avg.t, y: avg.y, type: 'scatter', mode: 'lines', line: { color, width: 1.5 }, fill: 'tozeroy', fillcolor: hexA(color, 0.12), xaxis: 'x', yaxis: 'y',
        name: 'normalised average', hovertemplate: 't = %{x:.2f} s<br>%{y:.3f}<extra>average</extra>' } as any)
    }
    const shapes = trigs.map((x) => ({ type: 'line', x0: x, x1: x, yref: 'paper', y0: 0, y1: 1, line: { color: 'rgba(192,57,43,0.35)', width: 1 } }))
    const lay = baseLayout({
      margin: { l: 56, r: 12, t: title ? 26 : 8, b: 40 },
      title: title ? { text: title, font: { size: 13 }, x: 0, xanchor: 'left' } : undefined,
      xaxis: axis({ title: { text: 'time relative to snippet start (s)' }, anchor: 'y' }),
      yaxis: axis({ domain: hasStim ? [0, 0.42] : [0, 0.48], title: { text: avg ? 'normalised<br>average' : '' } }),
      yaxis2: axis({ domain: hasStim ? [0.47, 0.84] : [0.54, 1], title: { text: 'trials<br>(a.u.)' } }),
      yaxis3: axis({ domain: [0.88, 1], showticklabels: false, ticks: '', showgrid: false, range: [-0.05, 1.05], title: { text: 'stim.' } }),
      shapes: shapes as any,
      showlegend: false,
    })
    return { data: traces, layout: lay }
  }, [d, stim, color, avgKind, title])
  return <Plot data={data} layout={layout} height={height} filename="allgcl-response" />
}

const ARROW: Record<string, string> = { '1,0': '→', '-1,0': '←', '0,1': '↓', '0,-1': '↑', '1,1': '↘', '1,-1': '↗', '-1,1': '↙', '-1,-1': '↖' }
export function motionArrow(m: { dx: number; dy: number } | null | undefined) {
  if (!m) return ''
  const s = Math.max(Math.abs(m.dx), Math.abs(m.dy)) || 1
  return ARROW[`${Math.round(m.dx / s)},${Math.round(m.dy / s)}`] || '?'
}

/** Polar direction tuning (script angles) + stored preferred direction. */
export function BarPolar({ d, color = INK, height = 300 }: { d: any; color?: string; height?: number }) {
  const dirs: number[] = d.dirs_deg
  const tun: number[] = d.tuning
  const mx = Math.max(...tun.map((v) => v ?? 0)) || 1
  const r = tun.map((v) => (v ?? 0) / mx)
  const pd = d.stored.pref_dir != null ? (d.stored.pref_dir * 180) / Math.PI : null
  const dsi = d.stored.dsi ?? 0
  const data: Partial<Data>[] = [
    { type: 'scatterpolar', r: [...r, r[0]], theta: [...dirs, dirs[0]], mode: 'lines+markers', fill: 'toself', fillcolor: hexA(color, 0.12), line: { color, width: 1.6 }, marker: { size: 5 },
      hovertemplate: '%{theta}°: %{r:.2f}<extra>tuning (norm.)</extra>' } as any,
  ]
  if (pd != null) data.push({ type: 'scatterpolar', r: [0, Math.max(0.05, dsi)], theta: [pd, pd], mode: 'lines+markers', line: { color: '#c0392b', width: 2.4 }, marker: { size: [0, 7], symbol: 'triangle-up' },
    hovertemplate: `preferred direction ${pd.toFixed(1)}°<br>DSi = ${dsi.toFixed(2)}<extra></extra>` } as any)
  const layout = baseLayout({
    margin: { l: 30, r: 30, t: 20, b: 20 },
    polar: { bgcolor: 'rgba(0,0,0,0)', radialaxis: { range: [0, 1.05], showticklabels: false, ticks: '', gridcolor: '#eceff2', linecolor: '#eceff2' },
      angularaxis: { direction: 'counterclockwise', rotation: 0, tickvals: dirs, ticktext: dirs.map((x) => `${x}°`), gridcolor: '#eceff2', linecolor: '#d8dde3', tickfont: { size: 10 } } } as any,
  })
  return <Plot data={data} layout={layout} height={height} filename="allgcl-bar-tuning" />
}

/** Eight direction panels (trials + mean) arranged by script angle around a compass. */
export function BarDirections({ d, arrows, color = INK }: { d: any; arrows?: string[] | null; color?: string }) {
  const dirs: number[] = d.dirs_deg
  const pos: Record<number, [number, number]> = { 0: [1, 2], 45: [0, 2], 90: [0, 1], 135: [0, 0], 180: [1, 0], 225: [2, 0], 270: [2, 1], 315: [2, 2] }
  const all = (d.trials as number[][][]).flat(2).filter((v) => v != null)
  const lo = Math.min(...all), hi = Math.max(...all)
  const W = 150, H = 70
  return (
    <div style={{ display: 'grid', gridTemplateColumns: `repeat(3, ${W}px)`, gridTemplateRows: `repeat(3, ${H + 20}px)`, gap: 4 }}>
      {dirs.map((deg, k) => {
        const [row, col] = pos[deg]
        const T = d.t.length
        const X = (i: number) => (i / (T - 1)) * (W - 4) + 2
        const Y = (v: number) => H - 2 - ((v - lo) / (hi - lo || 1)) * (H - 4)
        const path = (ys: number[]) => ys.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v ?? 0).toFixed(1)}`).join('')
        return (
          <div key={deg} style={{ gridRow: row + 1, gridColumn: col + 1 }}>
            <div className="xs muted" style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>{deg}°</span>{arrows && <span title="bar motion on the setup screen (from the stimulus file)">{arrows[k]}</span>}
            </div>
            <svg width={W} height={H} style={{ background: '#fafbfc', borderRadius: 3 }}>
              {(d.trials[k] as number[][]).map((tr, j) => <path key={j} d={path(tr)} fill="none" stroke={hexA(color, 0.3)} strokeWidth={0.9} />)}
              <path d={path(d.mean[k])} fill="none" stroke={color} strokeWidth={1.6} />
            </svg>
          </div>
        )
      })}
      <div style={{ gridRow: 2, gridColumn: 2, display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center' }} className="xs muted">
        script<br />directions<br />{(d.t[d.t.length - 1] + d.dt).toFixed(1)} s / panel
      </div>
    </div>
  )
}

/** Spatial RF heatmap (µm) with the 2-SD Gaussian-fit ellipse, and the temporal RF. */
export function RFPlot({ rf, title }: { rf: any; title: string }) {
  const { data, layout, tdata, tlayout } = useMemo(() => {
    const srf: number[][] = rf.srf
    const ny = srf.length, nx = srf[0].length
    const c = rf.checker_um
    const xs = Array.from({ length: nx }, (_, j) => (j - (nx - 1) / 2) * c)
    const ys = Array.from({ length: ny }, (_, i) => (i - (ny - 1) / 2) * c)
    const vmax = Math.max(...srf.flat().map((v) => Math.abs(v ?? 0))) || 1
    const data: Partial<Data>[] = [{
      type: 'heatmap', x: xs, y: ys, z: srf, zmin: -vmax, zmax: vmax,
      colorscale: [[0, '#2166ac'], [0.25, '#92c5de'], [0.5, '#f7f7f7'], [0.75, '#f4a582'], [1, '#b2182b']],
      colorbar: { thickness: 8, len: 0.7, outlinewidth: 0, tickfont: { size: 9 }, title: { text: 'STA', side: 'top', font: { size: 10 } } },
      hovertemplate: 'x %{x} µm, y %{y} µm<br>%{z:.4f}<extra></extra>',
    } as any]
    const p = rf.params
    if (p && p.x_mean != null && p.x_stddev != null) {
      const cx = (p.x_mean - (nx - 1) / 2) * c, cy = (p.y_mean - (ny - 1) / 2) * c
      const th = p.theta || 0
      const ex: number[] = [], ey: number[] = []
      for (let k = 0; k <= 72; k++) {
        const a = (k / 72) * 2 * Math.PI
        const u = 2 * p.x_stddev * c * Math.cos(a), v = 2 * p.y_stddev * c * Math.sin(a)
        ex.push(cx + u * Math.cos(th) - v * Math.sin(th)); ey.push(cy + u * Math.sin(th) + v * Math.cos(th))
      }
      data.push({ type: 'scatter', x: ex, y: ey, mode: 'lines', line: { color: INK, width: 1.3, dash: 'dot' }, hoverinfo: 'skip' } as any)
    }
    const layout = baseLayout({
      margin: { l: 50, r: 6, t: 8, b: 40 },
      xaxis: axis({ title: { text: 'x (µm)' }, showgrid: false, constrain: 'domain' }),
      yaxis: axis({ title: { text: 'y (µm)' }, showgrid: false, scaleanchor: 'x', scaleratio: 1 }),
    })
    const tt = rf.rf_time as number[]
    const pk = (rf.peak_idxs || []) as number[]
    const tdata: Partial<Data>[] = [
      { type: 'scatter', x: tt, y: rf.trf, mode: 'lines', line: { color: INK, width: 1.6 }, hovertemplate: '%{x:.2f} s: %{y:.2f}<extra>tRF</extra>' } as any,
      { type: 'scatter', x: pk.map((i) => tt[i]), y: pk.map((i) => rf.trf[i]), mode: 'markers', marker: { color: '#c0392b', size: 6 }, hovertemplate: 'peak %{x:.2f} s<extra></extra>' } as any,
    ]
    const tlayout = baseLayout({
      margin: { l: 48, r: 8, t: 8, b: 40 },
      xaxis: axis({ title: { text: 'time relative to response (s)' } }), yaxis: axis({ title: { text: 'temporal RF (norm.)' } }),
      shapes: [{ type: 'line', x0: 0, x1: 0, yref: 'paper', y0: 0, y1: 1, line: { color: '#c8ced5', width: 1, dash: 'dot' } }] as any,
    })
    return { data, layout, tdata, tlayout }
  }, [rf])
  return (
    <div className="grid-2" style={{ gap: 18 }}>
      <div><div className="fig-title" style={{ fontSize: '1rem' }}>{title}: spatial RF</div><Plot data={data} layout={layout} height={300} filename="allgcl-srf" /></div>
      <div><div className="fig-title" style={{ fontSize: '1rem' }}>{title}: temporal RF</div><Plot data={tdata} layout={tlayout} height={300} filename="allgcl-trf" /></div>
    </div>
  )
}

export function KernelPlot({ series, height = 240, xTitle = 'time relative to response (s)', yTitle = 'kernel (a.u.)' }: {
  series: { x: number[]; y: (number | null)[]; name: string; color: string; dash?: string }[]; height?: number; xTitle?: string; yTitle?: string
}) {
  const data = series.map((s) => ({ type: 'scatter', x: s.x, y: s.y, mode: 'lines', name: s.name, line: { color: s.color, width: 1.7, dash: s.dash },
    hovertemplate: `${s.name}<br>%{x:.2f} s: %{y:.3f}<extra></extra>` })) as Partial<Data>[]
  const layout = baseLayout({
    showlegend: series.length > 1, legend: { orientation: 'h', y: 1.12, x: 0, font: { size: 11 } }, margin: { l: 50, r: 8, t: series.length > 1 ? 26 : 8, b: 40 },
    xaxis: axis({ title: { text: xTitle } }), yaxis: axis({ title: { text: yTitle } }),
    shapes: [{ type: 'line', x0: 0, x1: 0, yref: 'paper', y0: 0, y1: 1, line: { color: '#c8ced5', width: 1, dash: 'dot' } }] as any,
  })
  return <Plot data={data} layout={layout} height={height} />
}

export function TracePlot({ t, y, y2, triggers, height = 300, yTitle = 'preprocessed trace', y2Title = 'spike probability', title }: {
  t: number[]; y: (number | null)[]; y2?: (number | null)[] | null; triggers?: number[] | null; height?: number; yTitle?: string; y2Title?: string; title?: string
}) {
  const data: Partial<Data>[] = [{ type: 'scattergl', x: t, y, mode: 'lines', line: { color: INK, width: 1 }, hovertemplate: '%{x:.2f} s: %{y:.3f}<extra></extra>' } as any]
  if (y2) data.push({ type: 'scattergl', x: t, y: y2, mode: 'lines', line: { color: '#c0392b', width: 0.9 }, yaxis: 'y2', hovertemplate: '%{x:.2f} s: %{y:.3f}<extra>spike prob.</extra>' } as any)
  const shapes = (triggers || []).slice(0, 400).map((x) => ({ type: 'line', x0: x, x1: x, yref: 'paper', y0: 0, y1: 1, line: { color: 'rgba(192,57,43,0.18)', width: 1 } }))
  const layout = baseLayout({
    margin: { l: 56, r: 10, t: title ? 26 : 8, b: 40 }, title: title ? { text: title, font: { size: 13 }, x: 0, xanchor: 'left' } : undefined,
    xaxis: axis({ title: { text: 'time (s)' } }),
    yaxis: axis({ domain: y2 ? [0.42, 1] : [0, 1], title: { text: yTitle } }),
    yaxis2: axis({ domain: [0, 0.34], title: { text: y2Title } }),
    shapes: shapes as any, dragmode: 'zoom',
  })
  return <Plot data={data} layout={layout} height={height} />
}

export const MUTED_COLOR = MUTED
