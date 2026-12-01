import { useEffect, useRef, useState } from 'react'

export function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}

/** Run an async loader whenever `key` changes; returns {data, loading, error}. Stale responses are ignored. */
export function useAsync<T>(fn: () => Promise<T>, key: unknown[]): { data: T | null; loading: boolean; error: string | null } {
  const [state, setState] = useState<{ data: T | null; loading: boolean; error: string | null }>({ data: null, loading: true, error: null })
  const seq = useRef(0)
  useEffect(() => {
    const my = ++seq.current
    setState((s) => ({ ...s, loading: true, error: null }))
    fn()
      .then((d) => my === seq.current && setState({ data: d, loading: false, error: null }))
      .catch((e) => my === seq.current && setState({ data: null, loading: false, error: String(e?.message || e) }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, key)
  return state
}
