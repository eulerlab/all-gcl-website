/** Static edition: the cell table (per-column files), population arrays and per-cell shards. */
import { b64Bytes, bytes, dq8, f32At, json, once, unpack } from './data'

export interface ColSpec { dtype: 'f64' | 'f32' | 'i32' | 'u8' | 'u16'; bool?: boolean; dict?: string[] }
export interface Manifest {
  version: number
  n: number
  shard: number
  created: string
  axes: Record<string, number[]>
  columns: Record<string, ColSpec>
  arrays: Record<string, { kind: string; n: number; m: number }>
  detail: Record<string, { fields: Record<string, 'q8' | 'f32'>; shards: number; present?: number[] }>
  movies: string[]
  examples: Record<string, string[]>
  raw: string[]
  fields: string[]
  natural_movies: { seqs: string[]; refs: Record<string, { frames: number; atlas: number; h: number; w: number }> }
}

export type Col = Float64Array | Float32Array | Int32Array | Uint8Array | Uint16Array

export interface Q8Rows { n: number; m: number; lo: Float32Array; hi: Float32Array; q: Int8Array; f32?: Float32Array }

export interface DetailValue { shape: number[]; data: Float64Array }

export class Store {
  manifest!: Manifest
  meta!: any
  n = 0
  private cols = new Map<string, Col>()
  private uids: string[] | null = null
  private uidMap: Map<string, number> | null = null

  async init() {
    this.manifest = await json<Manifest>('manifest.json')
    this.meta = await json('meta.json')
    this.n = this.manifest.n
    return this
  }

  has(name: string) {
    return name in this.manifest.columns
  }

  spec(name: string): ColSpec {
    const s = this.manifest.columns[name]
    if (!s) throw new Error(`column ${name} is not part of the static edition`)
    return s
  }

  async ensure(names: Iterable<string>) {
    await Promise.all([...new Set(names)].filter((c) => this.has(c) && !this.cols.has(c)).map((c) => this.load(c)))
  }

  private load(name: string) {
    return once(`col:${name}`, async () => {
      const b = await bytes(`cols/${name}.bin.gz`)
      const s = this.spec(name)
      const buf = b.slice().buffer
      const col: Col = s.dtype === 'f64' ? new Float64Array(buf) : s.dtype === 'f32' ? new Float32Array(buf) : s.dtype === 'i32' ? new Int32Array(buf) : s.dtype === 'u16' ? new Uint16Array(buf) : new Uint8Array(buf)
      this.cols.set(name, col)
      return col
    })
  }

  /** Raw column (numbers; booleans as 0/1; categoricals as codes). Must be `ensure`d first. */
  col(name: string): Col {
    const c = this.cols.get(name)
    if (!c) throw new Error(`column ${name} not loaded`)
    return c
  }

  isCat(name: string) {
    return !!this.spec(name).dict
  }

  dict(name: string): string[] {
    return this.spec(name).dict || []
  }

  /** JSON value of a cell as the API returns it (bool, number or null, string). */
  value(name: string, i: number): any {
    const s = this.spec(name)
    const v = this.col(name)[i]
    if (s.dict) return s.dict[v]
    if (s.bool) return v === 1
    if (s.dtype === 'f32' || s.dtype === 'f64') return Number.isFinite(v) ? v : null
    return v
  }

  str(name: string, i: number): string {
    const s = this.spec(name)
    const v = this.col(name)[i]
    if (s.dict) return s.dict[v]
    if (s.bool) return v === 1 ? 'True' : 'False'
    return String(v)
  }

  static UID_COLUMNS = ['experimenter', 'date', 'exp_num', 'region', 'field', 'roi_id']

  async uidList(): Promise<string[]> {
    if (!this.uids) {
      await this.ensure(Store.UID_COLUMNS)
      const out = new Array<string>(this.n)
      for (let i = 0; i < this.n; i++) out[i] = Store.UID_COLUMNS.map((c) => this.str(c, i)).join('_')
      this.uids = out
    }
    return this.uids
  }

  async cellId(uid: string): Promise<number> {
    if (/^\d+$/.test(uid)) {
      const i = +uid
      if (i >= 0 && i < this.n) return i
    }
    if (!this.uidMap) {
      const u = await this.uidList()
      this.uidMap = new Map(u.map((x, i) => [x, i]))
    }
    const i = this.uidMap.get(uid)
    if (i == null) throw Object.assign(new Error(`unknown cell ${uid}`), { status: 404 })
    return i
  }

  // ------------------------------------------------------------------ population arrays
  q8rows(name: string): Promise<Q8Rows | null> {
    return once(`arr:${name}`, async () => {
      if (!this.manifest.arrays[name]) return null
      const { header, payload } = unpack(await bytes(`arrays/${name}.bin.gz`))
      const { n, m } = header
      if (header.kind === 'f32rows') return { n, m, f32: f32At(payload, 0, n * m), lo: new Float32Array(0), hi: new Float32Array(0), q: new Int8Array(0) }
      const lo = f32At(payload, 0, n)
      const hi = f32At(payload, 4 * n, n)
      const q = new Int8Array(payload.slice(8 * n, 8 * n + n * m).buffer)
      return { n, m, lo, hi, q }
    })
  }

  /** Dequantised row i of a q8 population array (all-NaN rows -> null). */
  static row(a: Q8Rows, i: number): Float64Array | null {
    if (a.f32) {
      const r = Float64Array.from(a.f32.subarray(i * a.m, (i + 1) * a.m))
      return r.some(Number.isFinite) ? r : null
    }
    if (!Number.isFinite(a.lo[i])) return null
    return dq8(a.q.subarray(i * a.m, (i + 1) * a.m), a.lo[i], a.hi[i])
  }

  probs(): Promise<{ n: number; m: number; u: Uint16Array } | null> {
    return once('arr:probs', async () => {
      if (!this.manifest.arrays.probs_per_cluster) return null
      const { header, payload } = unpack(await bytes('arrays/probs_per_cluster.bin.gz'))
      return { n: header.n, m: header.m, u: new Uint16Array(payload.slice().buffer) }
    })
  }

  static prob(p: { m: number; u: Uint16Array }, i: number, j: number) {
    const v = p.u[i * p.m + j]
    return v === 65535 ? NaN : v / 65534
  }

  // ------------------------------------------------------------------ per-cell data
  rows(shard: number): Promise<any[]> {
    return json(`rows/${String(shard).padStart(4, '0')}.json.gz`)
  }

  async row(i: number): Promise<Record<string, any>> {
    const s = this.manifest.shard
    return (await this.rows(Math.floor(i / s)))[i % s]
  }

  private shard(family: string, s: number) {
    return once(`detail:${family}:${s}`, async () => {
      try {
        return unpack(await bytes(`detail/${family}/${String(s).padStart(4, '0')}.bin.gz`))
      } catch {
        return null
      }
    })
  }

  /** Per-cell arrays of one family: field -> {shape, data} or null (as the cache's detail()). */
  async detail(family: string, i: number): Promise<Record<string, DetailValue | null> | null> {
    const fam = this.manifest.detail[family]
    if (!fam) return null
    const s = Math.floor(i / this.manifest.shard)
    const out: Record<string, DetailValue | null> = {}
    for (const f of Object.keys(fam.fields)) out[f] = null
    // Shards without any data of this family are not exported: skip the request when the manifest lists the
    // exported shards (format >= 1.1) or, for older exports, when the cell's has_* flags show the stimulus was
    // not recorded (has_* = False implies no arrays in the cache).
    if (Array.isArray(fam.present) && !fam.present.includes(s)) return out
    const flags = HAS_FLAGS[family]
    if (flags) {
      const r = await this.row(i)
      if (flags.every((h) => h in r && !r[h])) return out
    }
    const sh = await this.shard(family, s)
    if (!sh) return out
    const k = i - sh.header.start
    for (const [f, kind] of Object.entries(sh.header.fields as Record<string, string>)) {
      const e = sh.header.entries[f]?.[k]
      if (!e) continue
      const shape: number[] = e[1]
      const size = shape.reduce((a: number, b: number) => a * b, 1)
      if (kind === 'q8') {
        const codes = new Int8Array(sh.payload.slice(e[0], e[0] + size).buffer)
        out[f] = { shape, data: dq8(codes, e[2], e[3]) }
      } else {
        out[f] = { shape, data: Float64Array.from(f32At(sh.payload, e[0], size)) }
      }
    }
    return out
  }
}

/** has_* columns that tell whether a cell has any arrays of a detail family. */
const HAS_FLAGS: Record<string, string[]> = {
  chirp: ['has_chirp'], bar: ['has_bar'], chirpInt: ['has_chirpInt'], csl: ['has_csl'], spots: ['has_spots'],
  noise: ['has_noise', 'has_shifty_noise'], color: ['has_blue', 'has_green'], mc: ['has_mc'],
}

let current: Promise<Store> | null = null

export function getStore(): Promise<Store> {
  if (!current) current = new Store().init()
  return current
}

export function resetStore() {
  current = null
}

export { b64Bytes }
