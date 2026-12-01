import type { FilterSpec } from './types'

/** True in the static (server-free) build used for GitHub Pages (`npm run build:static`). */
export const STATIC = import.meta.env.VITE_STATIC === '1'

const staticApi = () => import('../static/api')

/** URL of a file shipped with the site (logos etc.), independent of where the site is hosted. */
export function asset(name: string) {
  return `${import.meta.env.BASE_URL}${name}`
}

const cache = new Map<string, Promise<any>>()
const MAX = 120

function remember<T>(key: string, p: () => Promise<T>): Promise<T> {
  const hit = cache.get(key)
  if (hit) {
    cache.delete(key)
    cache.set(key, hit)
    return hit
  }
  const pr = p().catch((e) => {
    cache.delete(key)
    throw e
  })
  cache.set(key, pr)
  if (cache.size > MAX) cache.delete(cache.keys().next().value as string)
  return pr
}

async function handle(r: Response) {
  if (!r.ok) {
    let msg = `${r.status} ${r.statusText}`
    try {
      const j = await r.json()
      if (j.detail) msg = typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail)
    } catch {}
    throw new Error(msg)
  }
  return r.json()
}

export function get<T = any>(path: string): Promise<T> {
  if (STATIC) return remember(path, () => staticApi().then((m) => m.handle('GET', path)))
  return remember(path, () => fetch(path).then(handle))
}

export function post<T = any>(path: string, body: unknown): Promise<T> {
  const b = JSON.stringify(body)
  if (STATIC) return remember(path + b, () => staticApi().then((m) => m.handle('POST', path, JSON.parse(b))))
  return remember(path + b, () =>
    fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: b }).then(handle),
  )
}

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

/** Download the metadata of the selected cells as CSV. */
export async function downloadCsv(f: FilterSpec) {
  if (!STATIC) {
    window.location.href = `/api/export/cells.csv?spec=${encodeURIComponent(JSON.stringify(f))}`
    return
  }
  const csv = await (await staticApi()).exportCsv(f as any)
  saveBlob(new Blob([csv], { type: 'text/csv' }), 'allgcl_cells.csv')
}

/** Download all metadata and arrays of one cell as JSON. */
export async function downloadCellJson(uid: string) {
  if (!STATIC) {
    window.location.href = `/api/cell/${encodeURIComponent(uid)}/download`
    return
  }
  const obj = await (await staticApi()).cellJson(uid)
  saveBlob(new Blob([JSON.stringify(obj)], { type: 'application/json' }), `allgcl_${uid}.json`)
}

/** Link to a stimulus documentation PDF from the dataset. */
export function pdfUrl(name: string) {
  return STATIC ? `${import.meta.env.BASE_URL}data/pdf/${name}` : `/api/stimuli/pdf/${name}`
}

export function b64ToU8(b64: string): Uint8Array {
  const s = atob(b64)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}
