import { STATIC } from './api'

/** Stimulus movies for the synchronised stimulus/response player (see backend stimuli.movie_file). */

export type Colour = 'gray' | 'uv' | 'green' | 'red'

export interface Movie {
  key: string
  variant: string
  source: string
  h: number
  w: number
  colour: Colour
  pixel_um: number
  /** time (s, relative to the first trigger) from which each source frame is shown */
  times: Float64Array
  /** unique-frame index for each source frame */
  index: Int32Array
  triggers: number[]
  frames: Uint8Array
  n_unique: number
  max_s: number | null
  total_s: number
}

const cache = new Map<string, Promise<Movie>>()

async function movieBytes(key: string, variant: string): Promise<ArrayBuffer> {
  if (STATIC) {
    const { bytes } = await import('../static/data')
    const b = await bytes(`movies/movie_${key}_${variant}.bin.gz`)
    return b.slice().buffer
  }
  const r = await fetch(`/api/stimuli/${key}/movie?variant=${encodeURIComponent(variant)}`)
  if (!r.ok) throw new Error(`stimulus movie ${key}/${variant}: HTTP ${r.status}`)
  return r.arrayBuffer()
}

export function loadMovie(key: string, variant: string): Promise<Movie> {
  const id = `${key}/${variant}`
  if (!cache.has(id)) {
    const p = movieBytes(key, variant).then((buf) => {
      const n = new DataView(buf).getUint32(0, true)
      const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)))
      return { ...header, times: Float64Array.from(header.times), index: Int32Array.from(header.index), frames: new Uint8Array(buf, 4 + n) } as Movie
    })
    p.catch(() => cache.delete(id))
    cache.set(id, p)
  }
  return cache.get(id)!
}

/** Index of the last element of a sorted array that is <= t (or -1). */
export function searchSorted(a: ArrayLike<number>, t: number) {
  let lo = 0, hi = a.length - 1, ans = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (a[mid] <= t) { ans = mid; lo = mid + 1 } else hi = mid - 1
  }
  return ans
}

/** Unique-frame index shown at stimulus time t (null before the first frame). */
export function movieFrameAt(m: Movie, t: number): number | null {
  const i = searchSorted(m.times, t)
  return i < 0 ? null : m.index[i]
}

/** Write one frame into an RGBA ImageData buffer. Single-channel movies are tinted by their LED colour. */
export function paintFrame(out: Uint8ClampedArray, src: Uint8Array | Uint8ClampedArray, offset: number, npx: number, colour: Colour | 'green+uv' | 'rgba') {
  if (colour === 'rgba') {
    out.set(src.subarray(offset, offset + 4 * npx))
    return
  }
  if (colour === 'green+uv') {
    for (let i = 0; i < npx; i++) {
      const g = src[offset + 2 * i], u = src[offset + 2 * i + 1]
      out[4 * i] = u * 0.5; out[4 * i + 1] = g; out[4 * i + 2] = u; out[4 * i + 3] = 255
    }
    return
  }
  const [r, g, b] = colour === 'uv' ? [0.55, 0.3, 1] : colour === 'green' ? [0.2, 1, 0.35] : [1, 1, 1]
  for (let i = 0; i < npx; i++) {
    const v = src[offset + i]
    out[4 * i] = v * r; out[4 * i + 1] = v * g; out[4 * i + 2] = v * b; out[4 * i + 3] = 255
  }
}

/** Piecewise-linear map from recording time to stimulus time using matched trigger pairs (slope 1 outside). */
export function triggerMap(recTriggers: number[], stimTriggers: number[]) {
  const n = Math.min(recTriggers.length, stimTriggers.length)
  const a = recTriggers.slice(0, n), b = stimTriggers.slice(0, n)
  return (t: number) => {
    if (!n) return t
    if (n === 1 || t <= a[0]) return b[0] + (t - a[0])
    if (t >= a[n - 1]) return b[n - 1] + (t - a[n - 1])
    const i = Math.max(0, searchSorted(a, t))
    const f = (t - a[i]) / (a[i + 1] - a[i] || 1)
    return b[i] + f * (b[i + 1] - b[i])
  }
}

// ------------------------------------------------------------------------------------------ natural movies
export interface NaturalMovieMeta {
  seq: string
  ref: string
  n: number
  fps: number
  t0: number
  h: number
  w: number
  pixel_um: number
  triggers: number[]
  test_segments: [number, number][]
  chunk: number
  lum_green: number[]
  lum_uv: number[]
  /** static edition: presentation frame -> reference frame, and frame atlases of the reference movie */
  frame_indices?: Uint16Array
  atlas?: number
  ref_stem?: string
}

export type FrameSource = { meta: NaturalMovieMeta; format: 'green+uv' | 'rgba'; frame(k: number): [Uint8Array | Uint8ClampedArray, number] | null; onLoad?: () => void }

export function naturalMovieFrames(meta: NaturalMovieMeta): FrameSource {
  return STATIC && meta.frame_indices ? new AtlasFrames(meta) : new NaturalMovieFrames(meta)
}

/** Static edition: frames from false-colour WebP atlases (150 reference frames stacked vertically). */
export class AtlasFrames {
  readonly format = 'rgba' as const
  onLoad?: () => void
  private atlases = new Map<number, Uint8ClampedArray>()
  private pending = new Set<number>()
  constructor(readonly meta: NaturalMovieMeta) {}

  private load(a: number) {
    if (this.atlases.has(a) || this.pending.has(a)) return
    this.pending.add(a)
    const url = `${import.meta.env.BASE_URL}data/mc/${this.meta.ref_stem}/${String(a).padStart(3, '0')}.webp`
    fetch(url)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((b) => createImageBitmap(b))
      .then((bmp) => {
        const cv = document.createElement('canvas')
        cv.width = bmp.width
        cv.height = bmp.height
        const ctx = cv.getContext('2d', { willReadFrequently: true })!
        ctx.drawImage(bmp, 0, 0)
        this.atlases.set(a, ctx.getImageData(0, 0, bmp.width, bmp.height).data)
        if (this.atlases.size > 12) this.atlases.delete(this.atlases.keys().next().value as number)
        this.onLoad?.()
      })
      .catch(() => undefined)
      .finally(() => this.pending.delete(a))
  }

  frame(k: number): [Uint8ClampedArray, number] | null {
    const fi = this.meta.frame_indices!
    if (k < 0 || k >= fi.length) return null
    const per = this.meta.atlas || 150
    const ref = fi[k]
    const a = Math.floor(ref / per)
    this.load(a)
    const nextRef = fi[Math.min(fi.length - 1, k + Math.round(this.meta.fps * 2))]
    this.load(Math.floor(nextRef / per))
    const buf = this.atlases.get(a)
    if (!buf) return null
    return [buf, (ref - a * per) * this.meta.w * this.meta.h * 4]
  }
}

/** Chunked loader for MouseCam frames (uint8, n x h x w x 2 [green, UV]). */
export class NaturalMovieFrames {
  readonly format = 'green+uv' as const
  private chunks = new Map<number, Uint8Array>()
  private pending = new Map<number, Promise<void>>()
  readonly frameBytes: number

  constructor(readonly meta: NaturalMovieMeta, public onLoad?: () => void) {
    this.frameBytes = meta.h * meta.w * 2
  }

  private load(c: number) {
    if (c < 0 || c * this.meta.chunk >= this.meta.n || this.chunks.has(c) || this.pending.has(c)) return
    const p = fetch(`/api/natural-movie/frames?file=${encodeURIComponent(this.meta.seq)}&start=${c * this.meta.chunk}&n=${this.meta.chunk}`)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((b) => {
        this.chunks.set(c, new Uint8Array(b))
        if (this.chunks.size > 8) {
          const far = [...this.chunks.keys()].sort((x, y) => Math.abs(y - c) - Math.abs(x - c))[0]
          this.chunks.delete(far)
        }
        this.onLoad?.()
      })
      .catch(() => undefined)
      .finally(() => this.pending.delete(c))
    this.pending.set(c, p)
  }

  /** Frame k as [buffer, byte offset], or null while its chunk is loading (prefetches the next chunk). */
  frame(k: number): [Uint8Array, number] | null {
    if (k < 0 || k >= this.meta.n) return null
    const c = Math.floor(k / this.meta.chunk)
    this.load(c)
    this.load(c + 1)
    const buf = this.chunks.get(c)
    if (!buf) return null
    const off = (k - c * this.meta.chunk) * this.frameBytes
    return off + this.frameBytes <= buf.length ? [buf, off] : null
  }
}
