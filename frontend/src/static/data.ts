/**
 * Static edition: loading and decoding of the exported data files (see backend/allgcl/export_static.py).
 * Works in the browser (fetch relative to the site) and in Node (parity tests, via setLoader).
 */

export type Loader = (path: string) => Promise<Uint8Array>

function baseUrl(): string {
  const env = (import.meta as any).env
  return (env && env.BASE_URL) || './'
}

export function dataUrl(path: string) {
  return `${baseUrl()}data/${path}`
}

let loader: Loader = async (path) => {
  const r = await fetch(dataUrl(path))
  if (!r.ok) throw new Error(`data/${path}: HTTP ${r.status}`)
  return new Uint8Array(await r.arrayBuffer())
}

export function setLoader(l: Loader) {
  loader = l
}

/** gunzip if the bytes start with the gzip magic (servers may already have decoded them). */
export async function gunzipIfNeeded(b: Uint8Array): Promise<Uint8Array> {
  if (b.length > 2 && b[0] === 0x1f && b[1] === 0x8b) {
    const stream = new Blob([b as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'))
    return new Uint8Array(await new Response(stream).arrayBuffer())
  }
  return b
}

const memo = new Map<string, Promise<any>>()

export function once<T>(key: string, f: () => Promise<T>): Promise<T> {
  let p = memo.get(key)
  if (!p) {
    p = f()
    p.catch(() => memo.delete(key))
    memo.set(key, p)
  }
  return p
}

export function forget(prefix: string) {
  for (const k of [...memo.keys()]) if (k.startsWith(prefix)) memo.delete(k)
}

export async function bytes(path: string): Promise<Uint8Array> {
  return gunzipIfNeeded(await loader(path))
}

const td = new TextDecoder()

export function json<T = any>(path: string): Promise<T> {
  return once(`json:${path}`, async () => JSON.parse(td.decode(await bytes(path))))
}

/** Try to load optional JSON; resolves to null if the file does not exist. */
export async function jsonOrNull<T = any>(path: string): Promise<T | null> {
  try {
    return await json<T>(path)
  } catch {
    return null
  }
}

/** Split a packed container: uint32 header length, JSON header, binary payload. */
export function unpack(b: Uint8Array): { header: any; payload: Uint8Array } {
  const n = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(0, true)
  return { header: JSON.parse(td.decode(b.subarray(4, 4 + n))), payload: b.subarray(4 + n) }
}

/** Copy `n` little-endian float32 values starting at byte `off` (alignment-safe). */
export function f32At(buf: Uint8Array, off: number, n: number): Float32Array {
  return new Float32Array(buf.slice(off, off + 4 * n).buffer)
}

/** Dequantise int8 codes (-128 = missing) with the export's linear scale. */
export function dq8(codes: Int8Array, lo: number, hi: number): Float64Array {
  const out = new Float64Array(codes.length)
  const s = (hi - lo) / 254
  for (let i = 0; i < codes.length; i++) {
    const q = codes[i]
    out[i] = q === -128 ? NaN : lo + (q + 127) * s
  }
  return out
}

export function b64Bytes(b64: string): Uint8Array {
  if (typeof atob === 'function') {
    const s = atob(b64)
    const out = new Uint8Array(s.length)
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
    return out
  }
  return new Uint8Array((globalThis as any).Buffer.from(b64, 'base64'))
}
