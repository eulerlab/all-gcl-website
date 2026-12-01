import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { get } from './api'
import type { FilterSpec, GroupInfo, Meta } from './types'

export const DEFAULT_FILTERS: FilterSpec = {
  quality: 'responsive',
  chirp_qi_min: 0.35,
  bar_qi_min: 0.6,
  quality_logic: 'or',
  field_criterion: true,
  groups: null,
  supergroups: null,
  min_prob_group: 0,
  categorical: {},
  ranges: {},
  stimuli: [],
  require_location: false,
  rf_quality: false,
  fields: null,
  search: null,
}

interface Ctx {
  meta: Meta
  groups: Map<number, GroupInfo>
  filters: FilterSpec
  setFilters: (f: FilterSpec | ((f: FilterSpec) => FilterSpec)) => void
  resetFilters: () => void
}

const C = createContext<Ctx | null>(null)

function encodeFilters(f: FilterSpec) {
  const diff: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(f)) {
    if (JSON.stringify(v) !== JSON.stringify((DEFAULT_FILTERS as any)[k])) diff[k] = v
  }
  return Object.keys(diff).length ? btoa(unescape(encodeURIComponent(JSON.stringify(diff)))) : ''
}

function decodeFilters(s: string | null): FilterSpec {
  if (!s) return DEFAULT_FILTERS
  try {
    return { ...DEFAULT_FILTERS, ...JSON.parse(decodeURIComponent(escape(atob(s)))) }
  } catch {
    return DEFAULT_FILTERS
  }
}

function hashFilters(): string | null {
  const q = window.location.hash.split('?')[1]
  return q ? new URLSearchParams(q).get('f') : null
}

export function AppState({ children }: { children: ReactNode }) {
  const [meta, setMeta] = useState<Meta | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filters, setF] = useState<FilterSpec>(() => decodeFilters(hashFilters()))

  useEffect(() => {
    get<Meta>('/api/meta').then(setMeta).catch((e) => setError(String(e.message || e)))
  }, [])

  // keep ?f= in the hash in sync (shareable explorer state)
  useEffect(() => {
    const [path, q] = window.location.hash.replace(/^#/, '').split('?')
    const params = new URLSearchParams(q || '')
    const enc = encodeFilters(filters)
    if (enc) params.set('f', enc)
    else params.delete('f')
    const qs = params.toString()
    const next = '#' + (path || '/') + (qs ? '?' + qs : '')
    if (next !== window.location.hash && (path || '/').match(/^\/(explore|types)/)) history.replaceState(null, '', next)
  }, [filters])

  const setFilters = useCallback((f: FilterSpec | ((f: FilterSpec) => FilterSpec)) => {
    setF((prev) => (typeof f === 'function' ? (f as any)(prev) : f))
  }, [])
  const resetFilters = useCallback(() => setF(DEFAULT_FILTERS), [])

  const groups = useMemo(() => new Map((meta?.labels.groups || []).map((g) => [g.id, g])), [meta])

  if (error)
    return (
      <div className="page">
        <h2>Backend not reachable</h2>
        <p className="err">{error}</p>
        <p className="muted">
          Start the API with <code>uv run allgcl serve</code>. If the cache has not been built yet, run{' '}
          <code>uv run allgcl build-cache</code> first (see README).
        </p>
      </div>
    )
  if (!meta) return <div className="page loading">Loading dataset…</div>
  return <C.Provider value={{ meta, groups, filters, setFilters, resetFilters }}>{children}</C.Provider>
}

export function useApp() {
  const c = useContext(C)
  if (!c) throw new Error('AppState missing')
  return c
}

export function filtersQuery(f: FilterSpec) {
  const enc = encodeFilters(f)
  return enc ? `?f=${enc}` : ''
}
