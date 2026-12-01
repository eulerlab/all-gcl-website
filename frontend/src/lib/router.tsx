import { useEffect, useState } from 'react'

// Minimal hash router: #/explore?tab=retina  ->  { path: '/explore', params: { tab: 'retina' } }
export interface Route { path: string; parts: string[]; params: URLSearchParams }

function parse(): Route {
  const h = window.location.hash.replace(/^#/, '') || '/'
  const [p, q] = h.split('?')
  const path = p.startsWith('/') ? p : '/' + p
  return { path, parts: path.split('/').filter(Boolean).map(decodeURIComponent), params: new URLSearchParams(q || '') }
}

export function useRoute(): Route {
  const [r, setR] = useState<Route>(parse)
  useEffect(() => {
    const on = () => setR(parse())
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return r
}

export function navigate(to: string, replace = false) {
  const h = to.startsWith('#') ? to : '#' + to
  if (replace) history.replaceState(null, '', h)
  else window.location.hash = h
  if (replace) window.dispatchEvent(new HashChangeEvent('hashchange'))
}

export function cellHref(uid: string) {
  return `#/cell/${encodeURIComponent(uid)}`
}
