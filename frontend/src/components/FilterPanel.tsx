import { useMemo } from 'react'
import { useApp, DEFAULT_FILTERS } from '../lib/state'
import type { FilterSpec, Summary } from '../lib/types'
import { STIM_LABELS, fmtInt } from '../lib/format'
import { Chip, Q, RangeSlider, Segmented } from './ui'
import { SUPERGROUP_ORDER } from '../plots/theme'

const RANGE_UI: { col: string; min: number; max: number; step: number; label: string; fmt?: (v: number) => string }[] = [
  { col: 'prob_group', min: 0, max: 1, step: 0.01, label: 'Group confidence' },
  { col: 'bar_ds_index', min: 0, max: 1, step: 0.01, label: 'Direction selectivity (DSi)' },
  { col: 'bar_ds_pvalue', min: 0, max: 1, step: 0.01, label: 'DSi p-value' },
  { col: 'bar_os_index', min: 0, max: 1, step: 0.01, label: 'Orientation selectivity (OSi)' },
  { col: 'chirp_on_off_index', min: -1, max: 1, step: 0.02, label: 'On-Off index (OOi)' },
  { col: 'chirp_transience_index', min: 0, max: 1, step: 0.01, label: 'Transience index (RTi)' },
  { col: 'roi_size_um2', min: 0, max: 300, step: 2, label: 'ROI area (µm²)', fmt: (v) => v.toFixed(0) },
  { col: 'age_valid', min: 0, max: 240, step: 1, label: 'Age (days)', fmt: (v) => v.toFixed(0) },
  { col: 'ventral_dorsal_pos_um', min: -3000, max: 3000, step: 50, label: 'Ventral (−) … dorsal (+) (µm)', fmt: (v) => v.toFixed(0) },
  { col: 'temporal_nasal_pos_um', min: -3000, max: 3000, step: 50, label: 'Temporal (−) … nasal (+) (µm)', fmt: (v) => v.toFixed(0) },
  { col: 'ecc_um', min: 0, max: 3500, step: 50, label: 'Distance from optic disc (µm)', fmt: (v) => v.toFixed(0) },
  { col: 'noise_rf_cdia_um', min: 0, max: 600, step: 5, label: 'Dense-noise RF diameter (µm)', fmt: (v) => v.toFixed(0) },
]

const CAT_LABELS: Record<string, string> = { experimenter: 'Experimenter', setupid: 'Setup', eye: 'Eye', region: 'Retina / piece', animgender: 'Sex', genline: 'Genetic line' }
const REGION_LABELS: Record<string, string> = { LR: 'left retina', RR: 'right retina', RRN: 'right, nasal piece', RRT: 'right, temporal piece' }

export default function FilterPanel({ summary }: { summary: Summary | null }) {
  const { meta, filters, setFilters, resetFilters } = useApp()
  const f = filters
  const set = (patch: Partial<FilterSpec>) => setFilters((p) => ({ ...p, ...patch }))
  const facets = summary?.facets || {}
  const sgCounts = useMemo(() => {
    const out: Record<string, number> = {}
    const g = facets.group || {}
    for (const s of meta.labels.supergroups) out[s.key] = s.groups.reduce((a, id) => a + (g[id] || 0), 0)
    return out
  }, [facets, meta])

  const toggleList = <T,>(list: T[] | null, v: T): T[] | null => {
    const l = list ? [...list] : []
    const i = l.indexOf(v)
    if (i >= 0) l.splice(i, 1)
    else l.push(v)
    return l.length ? l : null
  }
  const toggleCat = (col: string, v: string) => {
    const cur = f.categorical[col] || []
    const next = cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v]
    const cat = { ...f.categorical, [col]: next }
    if (!next.length) delete cat[col]
    set({ categorical: cat })
  }
  const nActive = JSON.stringify(f) === JSON.stringify(DEFAULT_FILTERS) ? 0 : 1

  return (
    <aside className="filters" aria-label="Filters">
      <div className="row" style={{ justifyContent: 'space-between', paddingBottom: 6 }}>
        <span className="eyebrow">Filters</span>
        <button className="linkbtn small" onClick={resetFilters} disabled={!nActive}>Reset all</button>
      </div>

      <details className="fgroup" open>
        <summary>Response quality</summary>
        <div className="fbody">
          <Segmented value={f.quality} onChange={(v) => set({ quality: v })} options={[
            { value: 'responsive', label: 'Responsive', title: 'Publication criterion' },
            { value: 'all', label: 'All ROIs' },
            { value: 'custom', label: 'Custom' },
          ]} />
          {f.quality === 'responsive' && (
            <div className="xs muted">
              QI<sub>chirp</sub> &gt; {meta.thresholds.qi_chirp} or QI<sub>bar</sub> &gt; {meta.thresholds.qi_bar}, in fields where &gt; ⅓ of ROIs have QI<sub>bar</sub> &gt; 0.6
              (publication, Methods; <code>filter_df</code>).
            </div>
          )}
          {f.quality === 'all' && <div className="xs muted">All {fmtInt(meta.summary.n_cells)} ROIs of the published table, including non-responsive ones.</div>}
          {f.quality === 'custom' && (
            <>
              <div>
                <span className="field-label">QI chirp &gt; {f.chirp_qi_min.toFixed(2)}</span>
                <input type="range" min={0} max={1} step={0.01} value={f.chirp_qi_min} style={{ width: '100%' }} onChange={(e) => set({ chirp_qi_min: +e.target.value })} />
              </div>
              <div>
                <span className="field-label">QI moving bar &gt; {f.bar_qi_min.toFixed(2)}</span>
                <input type="range" min={0} max={1} step={0.01} value={f.bar_qi_min} style={{ width: '100%' }} onChange={(e) => set({ bar_qi_min: +e.target.value })} />
              </div>
              <div>
                <span className="field-label">Combine</span>
                <Segmented value={f.quality_logic} onChange={(v) => set({ quality_logic: v })} options={[
                  { value: 'or', label: 'either' }, { value: 'and', label: 'both' }, { value: 'chirp', label: 'chirp' }, { value: 'bar', label: 'bar' }]} />
              </div>
              <label className="check"><input type="checkbox" checked={f.field_criterion} onChange={(e) => set({ field_criterion: e.target.checked })} />
                field criterion (&gt; ⅓ of ROIs with QI<sub>bar</sub> &gt; 0.6)</label>
            </>
          )}
        </div>
      </details>

      <details className="fgroup" open>
        <summary>Functional type</summary>
        <div className="fbody">
          <div className="chips">
            {SUPERGROUP_ORDER.map((k) => {
              const s = meta.labels.supergroups.find((x) => x.key === k)!
              return <Chip key={k} on={!!f.supergroups?.includes(k)} color={s.color} count={sgCounts[k]} onClick={() => set({ supergroups: toggleList(f.supergroups, k) })}
                title={`Groups G${s.groups[0]}–G${s.groups[s.groups.length - 1]} (classifier: ${s.classifier.join(', ')})`}>{s.label}</Chip>
            })}
          </div>
          <div>
            <span className="field-label">Groups G1–G46</span>
            <div className="gchips">
              {meta.labels.groups.map((g) => {
                const n = facets.group?.[g.id] ?? null
                const on = !!f.groups?.includes(g.id)
                return (
                  <div key={g.id} className={`gchip ${on ? 'on' : ''} ${n === 0 ? 'zero' : ''}`} style={on ? { background: g.color, borderColor: g.color } : undefined}
                    title={`${g.label} · ${g.name}${n != null ? ` — ${n.toLocaleString()} cells` : ''}`} onClick={() => set({ groups: toggleList(f.groups, g.id) })}>
                    {g.id}<span className="bar" style={{ background: g.color, width: on ? 0 : '100%', opacity: 0.8 }} />
                  </div>
                )
              })}
            </div>
          </div>
          <div>
            <span className="field-label">Min. group confidence {f.min_prob_group.toFixed(2)}
              <Q tip="prob_group: summed calibrated classifier probability of the clusters of the assigned group (Methods). The publication's Fig. 2a 'classified' count uses prob_group > 0.3." /></span>
            <input type="range" min={0} max={1} step={0.01} value={f.min_prob_group} style={{ width: '100%' }} onChange={(e) => set({ min_prob_group: +e.target.value })} />
          </div>
        </div>
      </details>

      <details className="fgroup" open>
        <summary>Recording</summary>
        <div className="fbody">
          {['eye', 'setupid', 'region', 'animgender', 'experimenter', 'genline'].map((col) => {
            const opts = meta.facets[col] || []
            if (opts.length < 2 && col === 'genline') return null
            return (
              <div key={col}>
                <span className="field-label">{CAT_LABELS[col]}</span>
                <div className="chips">
                  {opts.map((o) => {
                    const n = facets[col]?.[o.value] ?? 0
                    const on = (f.categorical[col] || []).includes(o.value)
                    const label = col === 'experimenter' ? o.value.replace('Experimenter_', 'E') : col === 'setupid' ? `Setup ${o.value}` : o.value || '(missing)'
                    return <Chip key={o.value} on={on} dim={!on && n === 0} count={n} onClick={() => toggleCat(col, o.value)}
                      title={col === 'region' ? REGION_LABELS[o.value] : col === 'experimenter' ? o.value : undefined}>{label}</Chip>
                  })}
                </div>
              </div>
            )
          })}
        </div>
      </details>

      <details className="fgroup">
        <summary>Stimuli recorded</summary>
        <div className="fbody">
          <div className="xs muted">Show only cells that were recorded with all selected stimuli.</div>
          <div className="chips">
            {['chirpInt', 'csl', 'spots', 'blue', 'green', 'noise', 'shifty_noise', 'mc'].map((k) => (
              <Chip key={k} on={f.stimuli.includes(k)} count={facets.stimuli?.[k] ?? null} dim={(facets.stimuli?.[k] ?? 1) === 0}
                onClick={() => set({ stimuli: f.stimuli.includes(k) ? f.stimuli.filter((x) => x !== k) : [...f.stimuli, k] })}>{STIM_LABELS[k]}</Chip>
            ))}
          </div>
        </div>
      </details>

      <details className="fgroup">
        <summary>Location &amp; receptive field</summary>
        <div className="fbody">
          <label className="check"><input type="checkbox" checked={f.require_location} onChange={(e) => set({ require_location: e.target.checked })} />
            only cells with retinal position</label>
          <label className="check"><input type="checkbox" checked={f.rf_quality} onChange={(e) => set({ rf_quality: e.target.checked })} />
            good spatial RF<Q tip={`Dense or shifty noise RF with diameter < ${meta.thresholds.rf_max_diameter} µm and Gaussian-fit quality > ${meta.thresholds.rf_min_gauss_qidx} (manuscript filter_df rf_quality_filter).`} /></label>
        </div>
      </details>

      <details className="fgroup">
        <summary>Response properties</summary>
        <div className="fbody">
          {RANGE_UI.map((r) => (
            <div key={r.col}>
              <span className="field-label">{r.label}{f.ranges[r.col] && <button className="linkbtn" style={{ marginLeft: 6, textTransform: 'none', letterSpacing: 0 }}
                onClick={() => { const rr = { ...f.ranges }; delete rr[r.col]; set({ ranges: rr }) }}>clear</button>}</span>
              <RangeSlider min={r.min} max={r.max} step={r.step} value={f.ranges[r.col] || [null, null]} fmt={r.fmt}
                onChange={(v) => { const rr = { ...f.ranges }; if (v[0] == null && v[1] == null) delete rr[r.col]; else rr[r.col] = v; set({ ranges: rr }) }} />
            </div>
          ))}
          <div className="xs muted">Ranges exclude cells without a value for that property.</div>
        </div>
      </details>
    </aside>
  )
}

export function ActiveFilters() {
  const { meta, filters: f, setFilters } = useApp()
  const set = (patch: Partial<FilterSpec>) => setFilters((p) => ({ ...p, ...patch }))
  const chips: { label: string; clear: () => void }[] = []
  if (f.quality !== 'responsive') chips.push({ label: f.quality === 'all' ? 'all ROIs (no quality filter)' : `QI chirp > ${f.chirp_qi_min} ${f.quality_logic} QI bar > ${f.bar_qi_min}`, clear: () => set({ quality: 'responsive' }) })
  for (const s of f.supergroups || []) chips.push({ label: meta.labels.supergroups.find((x) => x.key === s)?.label || s, clear: () => set({ supergroups: (f.supergroups || []).filter((x) => x !== s) || null }) })
  for (const g of f.groups || []) chips.push({ label: `G${g}`, clear: () => { const l = (f.groups || []).filter((x) => x !== g); set({ groups: l.length ? l : null }) } })
  if (f.min_prob_group > 0) chips.push({ label: `confidence ≥ ${f.min_prob_group.toFixed(2)}`, clear: () => set({ min_prob_group: 0 }) })
  for (const [c, vals] of Object.entries(f.categorical)) for (const v of vals) chips.push({ label: `${CAT_LABELS[c] || c}: ${v}`, clear: () => { const cat = { ...f.categorical, [c]: vals.filter((x) => x !== v) }; if (!cat[c].length) delete cat[c]; set({ categorical: cat }) } })
  for (const s of f.stimuli) chips.push({ label: `with ${STIM_LABELS[s]}`, clear: () => set({ stimuli: f.stimuli.filter((x) => x !== s) }) })
  if (f.require_location) chips.push({ label: 'with position', clear: () => set({ require_location: false }) })
  if (f.rf_quality) chips.push({ label: 'good RF', clear: () => set({ rf_quality: false }) })
  for (const [c, [lo, hi]] of Object.entries(f.ranges)) chips.push({ label: `${meta.range_columns[c]?.label || c} ${lo != null ? '≥ ' + lo : ''}${lo != null && hi != null ? ', ' : ''}${hi != null ? '≤ ' + hi : ''}`, clear: () => { const r = { ...f.ranges }; delete r[c]; set({ ranges: r }) } })
  if (f.fields) chips.push({ label: `${f.fields.length} field(s)`, clear: () => set({ fields: null }) })
  if (f.search) chips.push({ label: `ID contains “${f.search}”`, clear: () => set({ search: null }) })
  if (!chips.length) return null
  return <div className="chips">{chips.map((c, i) => <Chip key={i} on removable onClick={c.clear}>{c.label}</Chip>)}</div>
}
