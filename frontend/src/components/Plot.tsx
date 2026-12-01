import { useEffect, useRef } from 'react'
import Plotly from 'plotly.js-dist-min'
import type { Config, Data, Layout, PlotMouseEvent } from 'plotly.js'

export interface PlotProps {
  data: Partial<Data>[]
  layout?: Partial<Layout>
  config?: Partial<Config>
  height?: number
  className?: string
  onClick?: (e: PlotMouseEvent) => void
  onRelayout?: (e: any) => void
  filename?: string
}

const BASE_CONFIG: Partial<Config> = {
  displaylogo: false,
  responsive: true,
  modeBarButtonsToRemove: ['lasso2d', 'select2d', 'autoScale2d', 'toggleSpikelines', 'hoverCompareCartesian', 'hoverClosestCartesian'],
}

/** Thin React wrapper around Plotly.react (keeps the bundle free of react-plotly.js). */
export default function Plot({ data, layout, config, height = 320, className, onClick, onRelayout, filename }: PlotProps) {
  const el = useRef<HTMLDivElement>(null)
  const handlers = useRef({ onClick, onRelayout })
  handlers.current = { onClick, onRelayout }

  useEffect(() => {
    const node = el.current
    if (!node) return
    const lay = { height, ...layout } as Partial<Layout>
    const cfg = { ...BASE_CONFIG, toImageButtonOptions: { format: 'svg', filename: filename || 'allgcl-figure' }, ...config } as Partial<Config>
    Plotly.react(node, data as Data[], lay, cfg).then(() => {
      const n = node as any
      n.removeAllListeners?.('plotly_click')
      n.removeAllListeners?.('plotly_relayout')
      n.on?.('plotly_click', (e: PlotMouseEvent) => handlers.current.onClick?.(e))
      n.on?.('plotly_relayout', (e: any) => handlers.current.onRelayout?.(e))
    })
  }, [data, layout, config, height, filename])

  useEffect(() => {
    const node = el.current
    if (!node) return
    const ro = new ResizeObserver(() => {
      if ((node as any)._fullLayout) Plotly.Plots.resize(node)
    })
    ro.observe(node)
    return () => {
      ro.disconnect()
      Plotly.purge(node)
    }
  }, [])

  return <div ref={el} className={className} style={{ width: '100%', minHeight: height }} />
}
