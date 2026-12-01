/** Static edition: port of backend/allgcl/filters.py (same FilterSpec, same semantics). */
import type { Store } from './store'

export interface Spec {
  quality?: 'responsive' | 'all' | 'custom'
  chirp_qi_min?: number
  bar_qi_min?: number
  quality_logic?: 'or' | 'and' | 'chirp' | 'bar'
  field_criterion?: boolean
  groups?: number[] | null
  supergroups?: string[] | null
  min_prob_group?: number
  categorical?: Record<string, string[]>
  ranges?: Record<string, [number | null, number | null]>
  stimuli?: string[]
  require_location?: boolean
  rf_quality?: boolean
  fields?: string[] | null
  search?: string | null
}

export const CATEGORICAL_COLUMNS = ['experimenter', 'setupid', 'eye', 'region', 'animgender', 'genline', 'session']
export const STIMULI = ['chirp', 'bar', 'chirpInt', 'csl', 'spots', 'blue', 'green', 'noise', 'shifty_noise', 'mc']

export function normalize(f: Spec | null | undefined): Required<Spec> {
  const thr = { qi_chirp: 0.35, qi_bar: 0.6 }
  return {
    quality: f?.quality ?? 'responsive',
    chirp_qi_min: f?.chirp_qi_min ?? thr.qi_chirp,
    bar_qi_min: f?.bar_qi_min ?? thr.qi_bar,
    quality_logic: f?.quality_logic ?? 'or',
    field_criterion: f?.field_criterion ?? true,
    groups: f?.groups ?? null,
    supergroups: f?.supergroups ?? null,
    min_prob_group: f?.min_prob_group ?? 0,
    categorical: f?.categorical ?? {},
    ranges: f?.ranges ?? {},
    stimuli: f?.stimuli ?? [],
    require_location: f?.require_location ?? false,
    rf_quality: f?.rf_quality ?? false,
    fields: f?.fields ?? null,
    search: f?.search ?? null,
  }
}

/** Columns needed to evaluate a spec. */
export function filterColumns(f: Required<Spec>): string[] {
  const c = ['responsive', 'group_id_int']
  if (f.quality === 'custom') c.push('chirp_qidx', 'bar_qidx', 'bar_pres_qidx')
  if (f.min_prob_group > 0) c.push('prob_group')
  c.push(...Object.keys(f.categorical), ...Object.keys(f.ranges))
  c.push(...f.stimuli.map((s) => `has_${s}`))
  if (f.require_location) c.push('has_location')
  if (f.rf_quality) c.push('rf_good')
  if (f.fields?.length) c.push('field_key')
  return c
}

export async function applyFilters(S: Store, spec: Spec | Required<Spec>, skip: Set<string> = new Set(), supergroups: { key: string; groups: number[] }[]): Promise<Uint8Array> {
  const f = normalize(spec)
  await S.ensure(filterColumns(f))
  const n = S.n
  const m = new Uint8Array(n).fill(1)
  const and = (pred: (i: number) => boolean) => { for (let i = 0; i < n; i++) if (m[i] && !pred(i)) m[i] = 0 }
  if (!skip.has('quality') && f.quality !== 'all') {
    if (f.quality === 'responsive') {
      const r = S.col('responsive')
      and((i) => r[i] === 1)
    } else {
      const cq = S.col('chirp_qidx'), bq = S.col('bar_qidx'), bp = S.col('bar_pres_qidx')
      const ok = (i: number) => {
        const c = cq[i] > f.chirp_qi_min, b = bq[i] > f.bar_qi_min
        const q = f.quality_logic === 'or' ? c || b : f.quality_logic === 'and' ? c && b : f.quality_logic === 'chirp' ? c : b
        return q && (!f.field_criterion || bp[i] > 1 / 3)
      }
      and(ok)
    }
  }
  const g = S.col('group_id_int')
  if (f.groups?.length && !skip.has('groups')) {
    const set = new Set(f.groups)
    and((i) => set.has(g[i]))
  }
  if (f.supergroups?.length && !skip.has('supergroups')) {
    const set = new Set(supergroups.filter((s) => f.supergroups!.includes(s.key)).flatMap((s) => s.groups))
    and((i) => set.has(g[i]))
  }
  if (f.min_prob_group > 0 && !skip.has('min_prob_group')) {
    const p = S.col('prob_group')
    and((i) => p[i] >= f.min_prob_group)
  }
  for (const [col, vals] of Object.entries(f.categorical)) {
    if (skip.has(col) || !S.has(col) || !vals?.length) continue
    const want = new Set(vals.map(String))
    const c = S.col(col)
    if (S.isCat(col)) {
      const d = S.dict(col)
      const codes = new Set(d.map((v, k) => (want.has(v) ? k : -1)).filter((k) => k >= 0))
      and((i) => codes.has(c[i]))
    } else {
      and((i) => want.has(S.str(col, i)))
    }
  }
  for (const [col, [lo, hi]] of Object.entries(f.ranges)) {
    if (skip.has(col) || !S.has(col)) continue
    const c = S.col(col)
    and((i) => Number.isFinite(c[i]) && (lo == null || c[i] >= lo) && (hi == null || c[i] <= hi))
  }
  if (!skip.has('stimuli')) {
    for (const s of f.stimuli) {
      if (!S.has(`has_${s}`)) continue
      const c = S.col(`has_${s}`)
      and((i) => c[i] === 1)
    }
  }
  if (f.require_location && !skip.has('require_location')) {
    const c = S.col('has_location')
    and((i) => c[i] === 1)
  }
  if (f.rf_quality && !skip.has('rf_quality')) {
    const c = S.col('rf_good')
    and((i) => c[i] === 1)
  }
  if (f.fields?.length && !skip.has('fields')) {
    const want = new Set(f.fields)
    const d = S.dict('field_key'), c = S.col('field_key')
    and((i) => want.has(d[c[i]]))
  }
  if (f.search && !skip.has('search')) {
    const q = f.search.trim().toLowerCase()
    if (q) {
      const u = await S.uidList()
      and((i) => u[i].toLowerCase().includes(q))
    }
  }
  return m
}

export function indices(m: Uint8Array): number[] {
  const out: number[] = []
  for (let i = 0; i < m.length; i++) if (m[i]) out.push(i)
  return out
}

export function count(m: Uint8Array) {
  let c = 0
  for (let i = 0; i < m.length; i++) c += m[i]
  return c
}
