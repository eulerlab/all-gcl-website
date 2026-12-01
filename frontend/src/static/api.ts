/**
 * Static edition of the explorer API: the same endpoints and response shapes as backend/allgcl/api.py,
 * computed in the browser from the exported data files (see export_static.py). Used when the site is
 * built with `npm run build:static` (VITE_STATIC=1), e.g. for GitHub Pages.
 */
import { b64Bytes, json, jsonOrNull } from './data'
import { applyFilters, CATEGORICAL_COLUMNS, count, indices, normalize, STIMULI, type Spec } from './filters'
import {
  BAR_DIR_ORDER_DEG, BAR_DIRS_SORTED_DEG, histogram, kdeOnGrid, linspace, median, meanSd, pearson, quantiles, ranks,
  round, roundArr, roundHalfEven, sample, vectorSumIndex,
} from './num'
import { getStore, Store, type DetailValue } from './store'

class HttpError extends Error {
  constructor(public status: number, msg: string) { super(msg) }
}

const HIST_SPECS: Record<string, [number, number, number]> = {
  chirp_qidx: [0, 1, 40], bar_qidx: [0, 1, 40], prob_group: [0, 1, 40], age_weeks: [0, 32, 32],
  bar_ds_index: [0, 1, 40], bar_os_index: [0, 1, 40], chirp_on_off_index: [-1, 1, 40],
  roi_size_um2: [0, 300, 40], chirp_transience_index: [0, 1, 40], noise_rf_cdia_um: [0, 600, 40],
  age_valid: [0, 224, 32],
}
const FEATURES = ['bar_ds_index', 'bar_os_index', 'chirp_on_off_index', 'chirp_transience_index', 'roi_size_um2',
  'noise_rf_cdia_um', 'chirp_qidx', 'bar_qidx', 'prob_group', 'age_valid']
const TABLE_COLUMNS = ['cell_id', 'uid', 'experimenter', 'date', 'exp_num', 'region', 'field', 'roi_id', 'eye', 'setupid',
  'group_id_int', 'cluster_id_int', 'prob_group', 'prob_class', 'chirp_qidx', 'bar_qidx',
  'bar_ds_index', 'bar_os_index', 'chirp_on_off_index', 'roi_size_um2', 'ventral_dorsal_pos_um',
  'temporal_nasal_pos_um', 'responsive', 'has_chirpInt', 'has_csl', 'has_spots', 'has_blue',
  'has_noise', 'has_shifty_noise', 'has_mc', 'noise_rf_cdia_um', 'age', 'animgender']
export const EXPORT_COLUMNS = TABLE_COLUMNS.filter((c) => !c.startsWith('has_')).concat([
  'supergroup', 'chirp_transience_index', 'bar_pref_dir', 'bar_pref_or', 'bar_ds_pvalue', 'bar_os_pvalue',
  'field_ventral_dorsal_pos_um', 'field_temporal_nasal_pos_um', 'prepwmorient', 'pixel_size_um', 'nxpix', 'nypix',
  'genline', 'noise_rf_gauss_qidx', 'shifty_noise_rf_cdia_um', 'shifty_noise_rf_gauss_qidx'])

async function ctx() {
  const S = await getStore()
  const sg: { key: string; groups: number[]; label: string; color: string }[] = S.meta.labels.supergroups
  return { S, sg, filt: (f: Spec, skip?: Set<string>) => applyFilters(S, f, skip, sg) }
}

function valueCounts(S: Store, col: string, idx: number[]): Record<string, number> {
  const c = new Map<string, number>()
  for (const i of idx) { const k = S.str(col, i); c.set(k, (c.get(k) || 0) + 1) }
  return Object.fromEntries([...c.entries()].sort((a, b) => b[1] - a[1]))
}

function intCounts(col: ArrayLike<number>, idx: number[]): Record<number, number> {
  const c = new Map<number, number>()
  for (const i of idx) c.set(col[i], (c.get(col[i]) || 0) + 1)
  return Object.fromEntries([...c.entries()].sort((a, b) => b[1] - a[1]))
}

function nunique(S: Store, col: string, idx: number[]) {
  const c = S.col(col)
  const s = new Set<number>()
  for (const i of idx) s.add(c[i])
  return s.size
}

function sel<T>(col: ArrayLike<T>, idx: number[]): T[] {
  return idx.map((i) => col[i])
}

// ------------------------------------------------------------------------------------------ meta
async function meta() {
  const S = await getStore()
  return S.meta
}

// ------------------------------------------------------------------------------------------ summary
async function summary(spec: Spec) {
  const { S, sg, filt } = await ctx()
  const f = normalize(spec)
  await S.ensure(['group_id_int', 'field_key', 'session', 'eye_key', 'has_location', ...Object.keys(HIST_SPECS),
    ...CATEGORICAL_COLUMNS, 'region', ...STIMULI.map((s) => `has_${s}`)])
  const m = await filt(f)
  const idx = indices(m)
  const facets: Record<string, any> = {}
  for (const c of CATEGORICAL_COLUMNS) {
    if (!S.has(c) || c === 'session') continue
    facets[c] = valueCounts(S, c, indices(await filt(f, new Set([c]))))
  }
  const g = S.col('group_id_int')
  facets.group = intCounts(g, indices(await filt(f, new Set(['groups', 'supergroups']))))
  const ms = indices(await filt(f, new Set(['stimuli'])))
  facets.stimuli = Object.fromEntries(STIMULI.filter((k) => S.has(`has_${k}`)).map((k) => {
    const c = S.col(`has_${k}`)
    return [k, ms.reduce((a, i) => a + c[i], 0)]
  }))
  const mq = await filt(f, new Set(['quality']))
  const iq = indices(mq)
  const hist: Record<string, any> = {}
  for (const [col, [lo, hi, n]] of Object.entries(HIST_SPECS)) {
    if (!S.has(col)) continue
    const c = S.col(col)
    const base = histogram(sel(c, iq), lo, hi, n)
    const selected = histogram(sel(c, idx), lo, hi, n)
    hist[col] = { edges: roundArr(base.edges), base: base.counts, selected: selected.counts,
      n_missing: idx.reduce((a, i) => a + (Number.isFinite(c[i]) ? 0 : 1), 0) }
  }
  const supergroups = Object.fromEntries(sg.map((s) => {
    const set = new Set(s.groups)
    return [s.key, idx.reduce((a, i) => a + (set.has(g[i]) ? 1 : 0), 0)]
  }))
  const loc = S.col('has_location')
  return {
    n_total: S.n, n_selected: idx.length, n_quality_base: count(mq),
    n_fields: nunique(S, 'field_key', idx), n_sessions: nunique(S, 'session', idx), n_retinas: nunique(S, 'eye_key', idx),
    n_missing_location: idx.reduce((a, i) => a + (loc[i] ? 0 : 1), 0),
    n_unclassified: idx.reduce((a, i) => a + (g[i] < 1 ? 1 : 0), 0),
    groups: intCounts(g, idx), supergroups, facets, hist,
    composition: Object.fromEntries(['eye', 'animgender', 'setupid', 'experimenter', 'region'].map((c) => [c, valueCounts(S, c, idx)])),
  }
}

// ------------------------------------------------------------------------------------------ cell table
function cmp(a: any, b: any) {
  const na = a == null || (typeof a === 'number' && !Number.isFinite(a))
  const nb = b == null || (typeof b === 'number' && !Number.isFinite(b))
  if (na || nb) return na === nb ? 0 : na ? 1 : -1
  return a < b ? -1 : a > b ? 1 : 0
}

async function cells(q: { filters?: Spec; sort?: string; desc?: boolean; offset?: number; limit?: number }) {
  const { S, filt } = await ctx()
  const cols = TABLE_COLUMNS.filter((c) => c !== 'uid' && S.has(c))
  await S.ensure(cols)
  const uids = await S.uidList()
  const idx = indices(await filt(q.filters || {}))
  const key = q.sort || 'cell_id'
  if (TABLE_COLUMNS.includes(key)) {
    const val = (i: number) => (key === 'uid' ? uids[i] : S.value(key, i))
    const keyed = idx.map((i) => [val(i), i] as [any, number])
    keyed.sort((a, b) => {
      const na = a[0] == null, nb = b[0] == null
      if (na || nb) return na === nb ? a[1] - b[1] : na ? 1 : -1
      const c = cmp(a[0], b[0])
      return (q.desc ? -c : c) || a[1] - b[1]
    })
    idx.splice(0, idx.length, ...keyed.map((k) => k[1]))
  }
  const off = q.offset || 0
  const lim = Math.max(1, Math.min(q.limit ?? 50, 500))
  const rows = idx.slice(off, off + lim).map((i) => Object.fromEntries(TABLE_COLUMNS.map((c) => [c, c === 'uid' ? uids[i] : S.has(c) ? S.value(c, i) : null])))
  return { total: idx.length, offset: off, rows }
}

// ------------------------------------------------------------------------------------------ scatter
async function scatter(q: { filters?: Spec; x: string; y: string; max_points?: number }) {
  const { S, filt } = await ctx()
  for (const c of [q.x, q.y]) if (!S.has(c)) throw new HttpError(400, `unknown column ${c}`)
  await S.ensure([q.x, q.y, 'group_id_int'])
  const idx = indices(await filt(q.filters || {}))
  const X = S.col(q.x), Y = S.col(q.y), g = S.col('group_id_int')
  const ok = idx.filter((i) => Number.isFinite(X[i]) && Number.isFinite(Y[i]))
  const pick = sample(ok, q.max_points ?? 30000, 0)
  let stats = {}
  if (ok.length > 2) {
    const xs = Float64Array.from(ok, (i) => X[i]), ys = Float64Array.from(ok, (i) => Y[i])
    stats = { pearson_r: pearson(xs, ys), pearson_p: null, spearman_rho: pearson(ranks(xs), ranks(ys)), n: ok.length }
  }
  return { n: ok.length, n_missing: idx.length - ok.length, sampled: pick.length < ok.length,
    x: pick.map((i) => round(X[i])), y: pick.map((i) => round(Y[i])), group: pick.map((i) => g[i]), cell_id: pick, stats }
}

// ------------------------------------------------------------------------------------------ retina
async function retina(q: { filters?: Spec; max_points?: number }) {
  const { S, filt } = await ctx()
  await S.ensure(['has_location', 'has_field_location', 'retina_x_um', 'retina_y_um', 'group_id_int', 'eye', 'field_key',
    'field_temporal_nasal_pos_um', 'field_ventral_dorsal_pos_um', 'setupid', 'experimenter'])
  const idx = indices(await filt(q.filters || {}))
  const hl = S.col('has_location'), hf = S.col('has_field_location')
  const loc = idx.filter((i) => hl[i] === 1)
  const pts = sample(loc, q.max_points ?? 90000, 0)
  const X = S.col('retina_x_um'), Y = S.col('retina_y_um'), g = S.col('group_id_int')
  const fk = S.col('field_key'), fx = S.col('field_temporal_nasal_pos_um'), fy = S.col('field_ventral_dorsal_pos_um')
  const fields = new Map<number, { i: number; n: number }>()
  for (const i of idx) {
    if (hf[i] !== 1) continue
    const e = fields.get(fk[i])
    if (e) e.n++
    else fields.set(fk[i], { i, n: 1 })
  }
  const fl = [...fields.entries()].sort((a, b) => (S.dict('field_key')[a[0]] < S.dict('field_key')[b[0]] ? -1 : 1))
  return {
    n_selected: idx.length, n_with_location: loc.length, n_missing_location: idx.length - loc.length,
    sampled: pts.length < loc.length,
    points: { x: pts.map((i) => round(X[i], 1)), y: pts.map((i) => round(Y[i], 1)), group: pts.map((i) => g[i]), cell_id: pts,
      eye: pts.map((i) => (S.str('eye', i) === 'right' ? 1 : 0)) },
    fields: { key: fl.map(([k]) => S.dict('field_key')[k]), x: fl.map(([, e]) => round(-fx[e.i], 1)), y: fl.map(([, e]) => round(fy[e.i], 1)),
      n: fl.map(([, e]) => e.n), eye: fl.map(([, e]) => S.str('eye', e.i)), setup: fl.map(([, e]) => S.str('setupid', e.i)),
      experimenter: fl.map(([, e]) => S.str('experimenter', e.i)) },
  }
}

// ------------------------------------------------------------------------------------------ density
const densityCache = new Map<string, any>()

async function density(q: { filters?: Spec; groups?: number[]; supergroups?: string[] }) {
  const { S, sg, filt } = await ctx()
  await S.ensure(['has_location', 'retina_x_um', 'retina_y_um', 'group_id_int'])
  const base = { ...normalize(q.filters), groups: null, supergroups: null }
  const m = await filt(base)
  const hl = S.col('has_location')
  const idx = indices(m).filter((i) => hl[i] === 1)
  const X = Float64Array.from(idx, (i) => S.col('retina_x_um')[i]), Y = Float64Array.from(idx, (i) => S.col('retina_y_um')[i])
  const g = S.col('group_id_int')
  const grid = linspace(-2000, 2000, 51)
  const key = JSON.stringify(base)
  if (!densityCache.has(key)) {
    densityCache.set(key, { all: kdeOnGrid(X, Y, grid) })
    if (densityCache.size > 16) densityCache.delete(densityCache.keys().next().value as string)
  }
  const cache = densityCache.get(key)
  const all: (number | null)[][] = cache.all
  const targets: [string, string | number, number[]][] = [
    ...(q.groups || []).map((gg) => ['g', gg, [gg]] as [string, number, number[]]),
    ...sg.filter((s) => (q.supergroups || []).includes(s.key)).map((s) => ['s', s.key, s.groups] as [string, string, number[]]),
  ]
  const maps: Record<string, any> = {}
  for (const [kind, k, gids] of targets) {
    const ck = `${kind}:${k}`
    if (!cache[ck]) {
      const set = new Set(gids)
      const sub: number[] = []
      for (let j = 0; j < idx.length; j++) if (set.has(g[idx[j]])) sub.push(j)
      const dg = kdeOnGrid(sub.map((j) => X[j]), sub.map((j) => Y[j]), grid)
      const log2 = dg.map((row, r) => row.map((v, c) => {
        if (Math.hypot(grid[c], grid[r]) > 2000 || v == null || all[r][c] == null) return null
        const ratio = v / ((all[r][c] as number) + 1e-10)
        const l = Math.log2(ratio)
        return Number.isFinite(l) ? round(Math.max(-1, Math.min(1, l)), 3) : l === -Infinity ? -1 : null
      }))
      cache[ck] = { log2, n: sub.length }
    }
    maps[ck] = cache[ck]
  }
  return { grid: roundArr(grid, 1), n_all: idx.length, maps, r_max: 2000, method: S.meta.derived?.density }
}

// ------------------------------------------------------------------------------------------ groups
function alignTuning(t: Float64Array, pref: number) {
  const k = ((roundHalfEven((((pref % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) / (Math.PI / 4)) % 8) + 8) % 8
  const out = new Float64Array(8)
  for (let j = 0; j < 8; j++) out[j] = t[(j + k) % 8]
  let mx = -Infinity
  for (const v of out) if (v > mx) mx = v
  for (let j = 0; j < 8; j++) out[j] = mx > 0 ? out[j] / mx : NaN
  return out
}

function stat(rows: (Float64Array | null)[], m: number) {
  const r = meanSd(rows, m)
  return { mean: roundArr(r.mean), sd: roundArr(r.sd), n: r.n }
}

/** science.mean_sd over rows `idx` of a population array, without materialising the rows. */
function statRows(a: import('./store').Q8Rows | null, idx: number[]) {
  if (!a || !idx.length) return { mean: null, sd: null, n: 0 }
  if (a.f32) return stat(idx.map((i) => Store.row(a, i)), a.m)
  const m = a.m
  const sum = new Float64Array(m), sq = new Float64Array(m), cnt = new Float64Array(m)
  let n = 0
  for (const i of idx) {
    const lo = a.lo[i]
    if (!Number.isFinite(lo)) continue
    n++
    const sc = (a.hi[i] - lo) / 254, base = i * m
    for (let j = 0; j < m; j++) {
      const q = a.q[base + j]
      if (q === -128) continue
      const v = lo + (q + 127) * sc
      sum[j] += v; sq[j] += v * v; cnt[j]++
    }
  }
  if (!n) return { mean: null, sd: null, n: 0 }
  const mean = Array.from(sum, (v, j) => (cnt[j] ? v / cnt[j] : NaN))
  const sd = Array.from(sq, (v, j) => (cnt[j] ? Math.sqrt(Math.max(0, v / cnt[j] - mean[j] ** 2)) : NaN))
  return { mean: roundArr(mean), sd: roundArr(sd), n }
}

async function groups(q: { filters?: Spec; groups?: number[] | null; detail?: boolean }) {
  const { S, filt } = await ctx()
  const cols = ['group_id_int', 'field_key', 'prob_group', 'chirp_trigger_offset_s']
  if (q.detail) cols.push(...FEATURES, 'bar_pref_dir', 'experimenter', 'animgender', 'eye', 'setupid', 'cluster_id_int')
  await S.ensure(cols)
  const base = { ...normalize(q.filters), groups: null, supergroups: null }
  const m = await filt(base)
  const gid = S.col('group_id_int')
  const want = q.groups?.length ? q.groups : Array.from({ length: 46 }, (_, i) => i + 1)
  const chirp8 = await S.q8rows('chirp8'), barK = await S.q8rows('bar_kernel')
  const detailArrays = q.detail ? await Promise.all(['noise_trf', 'shifty_noise_trf', 'blue_c_trf', 'blue_s_trf', 'green_c_trf', 'green_s_trf'].map(async (k) => [k, await S.q8rows(k)] as const)) : []
  const tuning = q.detail ? await S.q8rows('bar_tuning') : null
  const probs = q.detail ? await S.probs() : null
  const allIdx = indices(m)
  const fieldsAll = new Set(allIdx.map((i) => S.col('field_key')[i]))
  const clusters: { id: number; group: number }[] = S.meta.labels.clusters
  const out: any[] = []
  for (const g of want) {
    const idx = allIdx.filter((i) => gid[i] === g)
    const rec: any = { id: g, n: idx.length }
    rec.n_fields = nunique(S, 'field_key', idx)
    const pg = S.col('prob_group')
    rec.mean_prob_group = idx.length ? round(idx.reduce((a, i) => a + pg[i], 0) / idx.length, 12) : null
    for (const [key, arr] of [['chirp8', chirp8], ['bar_kernel', barK]] as const) {
      rec[key] = statRows(arr, idx)
    }
    if (q.detail) {
      for (const [key, arr] of detailArrays) rec[key] = statRows(arr, idx)
      const pref = S.col('bar_pref_dir')
      const al: Float64Array[] = []
      if (tuning) for (const i of idx) { const t = Store.row(tuning, i); if (t && t.every(Number.isFinite)) al.push(alignTuning(t, pref[i])) }
      rec.tuning_aligned = al.length ? stat(al, 8) : { mean: null, sd: null, n: 0 }
      const feats: Record<string, any> = {}
      for (const c of FEATURES) {
        const col = S.col(c)
        const v = idx.map((i) => col[i]).filter(Number.isFinite)
        const [lo, hi] = HIST_SPECS[c] || [0, 1]
        const h = histogram(v, lo, hi, 30)
        feats[c] = { edges: roundArr(h.edges), counts: h.counts, n: v.length,
          q: v.length ? roundArr(quantiles(v, [0.1, 0.25, 0.5, 0.75, 0.9])) : null,
          mean: v.length ? v.reduce((a, b) => a + b, 0) / v.length : null }
      }
      rec.features = feats
      const per = new Map<number, number>()
      for (const k of fieldsAll) per.set(k, 0)
      const fk = S.col('field_key')
      for (const i of idx) per.set(fk[i], (per.get(fk[i]) || 0) + 1)
      const pf = [...per.values()]
      const mu = pf.length ? pf.reduce((a, b) => a + b, 0) / pf.length : null
      rec.cells_per_field = { mean: mu, sd: pf.length ? Math.sqrt(pf.reduce((a, b) => a + (b - (mu as number)) ** 2, 0) / pf.length) : null,
        q: pf.length ? roundArr(quantiles(pf, [0.1, 0.25, 0.5, 0.75, 0.9])) : null, n_fields_total: pf.length }
      rec.composition = Object.fromEntries(['experimenter', 'animgender', 'eye', 'setupid'].map((c) => [c, valueCounts(S, c, idx)]))
      rec.cluster_counts = intCounts(S.col('cluster_id_int'), idx)
      if (idx.length && probs) {
        const gmass = new Array(46).fill(0)
        for (const cl of clusters) {
          let s = 0, c = 0
          for (const i of idx) { const v = Store.prob(probs, i, cl.id - 1); if (Number.isFinite(v)) { s += v; c++ } }
          if (c) gmass[cl.group - 1] += s / c
        }
        rec.mean_group_probability = roundArr(gmass)
      }
    }
    out.push(rec)
  }
  const off = S.col('chirp_trigger_offset_s')
  const offs = allIdx.map((i) => off[i]).filter(Number.isFinite)
  return { n_selected: allIdx.length, groups: out, dt_chirp: 0.128, dt_bar: 0.128, chirp_trigger_offset_s: median(offs),
    rf_time: S.manifest.axes?.noise_rf_time ?? null }
}

// ------------------------------------------------------------------------------------------ single cell
async function cell(uid: string) {
  const S = await getStore()
  const cid = await S.cellId(uid)
  const meta = await S.row(cid)
  await S.ensure(['field_key', 'roi_id', 'group_id_int', 'responsive'])
  const fk = S.col('field_key'), roi = S.col('roi_id'), g = S.col('group_id_int'), resp = S.col('responsive')
  const uids = await S.uidList()
  const same: number[] = []
  for (let i = 0; i < S.n; i++) if (fk[i] === fk[cid]) same.push(i)
  same.sort((a, b) => roi[a] - roi[b] || a - b)
  const k = same.indexOf(cid)
  const probs = await S.probs()
  const cprob = probs ? Array.from({ length: probs.m }, (_, j) => Store.prob(probs, cid, j)) : []
  const gprob = new Array(46).fill(0)
  for (const cl of S.meta.labels.clusters as { id: number; group: number }[]) {
    const v = cprob[cl.id - 1]
    if (Number.isFinite(v)) gprob[cl.group - 1] += v
  }
  const top = gprob.map((p, j) => [p, j] as [number, number]).sort((a, b) => b[0] - a[0] || b[1] - a[1]).slice(0, 5)
  const clusterId = meta.cluster_id_int
  const cname = (S.meta.labels.clusters as { id: number; name: string }[]).find((c) => c.id === clusterId)?.name
  return {
    meta, group: meta.group_id_int, cluster_name: clusterId > 0 ? cname ?? 'Unknown' : null,
    group_probabilities: roundArr(gprob), top_groups: top.map(([p, j]) => ({ id: j + 1, p })),
    cluster_probabilities: roundArr(cprob),
    field: { key: meta.field_key, n: same.length, index: k, prev: k > 0 ? uids[same[k - 1]] : null, next: k + 1 < same.length ? uids[same[k + 1]] : null,
      cells: same.map((i) => ({ uid: uids[i], roi_id: roi[i], group: g[i], responsive: resp[i] === 1 })) },
    nwb: { available: S.manifest.fields.includes(meta.field_key), relpath: meta.nwb_relpath, static: true },
    stimuli: Object.fromEntries(STIMULI.map((s) => [s, !!meta[`has_${s}`]])),
  }
}

const arr = (v: DetailValue | null | undefined) => (v ? v.data : null)

/** Reshape a flat C-order array of shape [a, b] into rows. */
function rows2(v: DetailValue): Float64Array[] {
  const [a, b] = v.shape.length === 2 ? v.shape : [v.shape[0], 1]
  return Array.from({ length: a }, (_, i) => v.data.subarray(i * b, (i + 1) * b))
}

function movieVariantForFile(key: string, file: string | null | undefined): string | null {
  const sources: Record<string, Record<string, string>> = {
    chirp: { any: 'chirp1000_movie_and_trigger.npz', '800um': 'chirp800_movie_and_trigger.npz' },
    bar: { '1': 'RGC_MovingBar_setup1_movie_and_trigger.npz', '3': 'RGC_MovingBar_setup3_movie_and_trigger.npz',
      DS_1: 'DS_setup1_movie_and_trigger.npz', DS_3: 'DS_setup3_movie_and_trigger.npz' },
  }
  if (!file) return null
  for (const [v, name] of Object.entries(sources[key] || {})) if (file.includes(name.replace('_movie_and_trigger.npz', ''))) return v
  return null
}

async function snippetPayload(S: Store, cid: number, r: any, d: Record<string, DetailValue | null>, prefix: string) {
  const sn = d[`${prefix}_snippets`]
  if (!sn) return null
  const t0 = arr(d[`${prefix}_snippets_t0`])
  const tt = d[`${prefix}_triggertimes_snippets`]
  const dt = r[`${prefix}_snippets_dt`]
  const [T, R] = sn.shape
  const trials = Array.from({ length: R }, (_, j) => Array.from({ length: T }, (_, i) => round(sn.data[i * R + j])))
  let trigAbs: (number | null)[][] | null = null, relMean: (number | null)[] | null = null
  if (tt && t0) {
    const [nt, nr] = tt.shape.length === 2 ? tt.shape : [tt.shape[0], 1]
    trigAbs = Array.from({ length: nr }, (_, j) => Array.from({ length: nt }, (_, i) => round(tt.data[i * nr + j])))
    relMean = Array.from({ length: nt }, (_, i) => {
      let s = 0, c = 0
      for (let j = 0; j < nr; j++) { const v = tt.data[i * nr + j] - t0[j]; if (Number.isFinite(v)) { s += v; c++ } }
      return c ? round(s / c) : null
    })
  }
  const out: any = { dt, t: Array.from({ length: T }, (_, i) => round(i * dt)), snippets: trials, t0: roundArr(t0),
    triggers_abs: trigAbs, triggers_rel_mean: relMean, n_trials: R, qidx: r[`${prefix}_qidx`] ?? null }
  let a8: Float64Array | null = null
  if (prefix === 'chirp') {
    const c8 = await S.q8rows('chirp8')
    a8 = c8 ? Store.row(c8, cid) : null
  } else a8 = arr(d[`${prefix}_8Hz_average_norm`])
  if (a8 && a8.some(Number.isFinite)) {
    const dt8 = r[`${prefix}_8Hz_average_dt`]
    out.avg8 = { dt: dt8, t: Array.from(a8, (_, i) => round(i * dt8)), y: roundArr(a8) }
  }
  return out
}

async function cellStim(uid: string, family: string) {
  const S = await getStore()
  const cid = await S.cellId(uid)
  const r = await S.row(cid)
  if (['chirp', 'chirpInt', 'csl', 'spots'].includes(family)) {
    const d = await S.detail(family, cid)
    if (!d) return { available: false }
    const p = await snippetPayload(S, cid, r, d, family)
    if (!p) return { available: false }
    p.available = true
    p.stim_file = family === 'chirp' ? r.chirp_stim_export_name ?? null : null
    p.movie_variant = p.stim_file ? movieVariantForFile(family, p.stim_file) : null
    return p
  }
  if (family === 'bar') {
    const d = await S.detail('bar', cid)
    const sn = d?.bar_snippets
    if (!d || !sn) return { available: false }
    const [T, N] = sn.shape
    const nTr = N / 8
    const dt = r.bar_snippets_dt
    const order = BAR_DIRS_SORTED_DEG.map((deg) => BAR_DIR_ORDER_DEG.indexOf(deg))  // sorted position -> script column
    // trials: dir x trial x T (directions sorted), column j = trial * 8 + script index
    const trials = order.map((k) => Array.from({ length: nTr }, (_, tr) => Array.from({ length: T }, (_, i) => round(sn.data[i * N + tr * 8 + k]))))
    const mean = order.map((_, dj) => Array.from({ length: T }, (_, i) => {
      let s = 0, c = 0
      for (let tr = 0; tr < nTr; tr++) { const v = trials[dj][tr][i]; if (v != null) { s += v; c++ } }
      return c ? round(s / c) : null
    }))
    const tun = await S.q8rows('bar_tuning'), ker = await S.q8rows('bar_kernel')
    const tuning = tun ? Store.row(tun, cid) : null
    const kernel = ker ? Store.row(ker, cid) : null
    const t0 = arr(d.bar_snippets_t0), tt = arr(d.bar_triggertimes_snippets)
    let offs: (number | null)[] = order.map(() => null)
    if (t0 && tt) {
      offs = order.map((k) => {
        let s = 0, c = 0
        for (let tr = 0; tr < nTr; tr++) { const v = t0[tr * 8 + k] - tt[tr * 8 + k]; if (Number.isFinite(v)) { s += v; c++ } }
        return c ? round(s / c, 3) : null
      })
    }
    const ds = tuning ? vectorSumIndex(tuning, 1) : null, os = tuning ? vectorSumIndex(tuning, 2) : null
    return {
      available: true, dt, t: Array.from({ length: T }, (_, i) => round(i * dt)), dirs_deg: BAR_DIRS_SORTED_DEG,
      trials, mean, tuning: roundArr(tuning), kernel: roundArr(kernel), snippet_offset_s: offs,
      recomputed: { dsi: ds ? round(ds.idx, 12) : null, pref_dir: ds ? ds.ang : null, osi: os ? round(os.idx, 12) : null, pref_or: os ? os.ang : null },
      stored: { dsi: r.bar_ds_index ?? null, pref_dir: r.bar_pref_dir ?? null, osi: r.bar_os_index ?? null, pref_or: r.bar_pref_or ?? null,
        ds_p: r.bar_ds_pvalue ?? null, os_p: r.bar_os_pvalue ?? null, qidx: r.bar_qidx ?? null },
      stim_file: r.bar_stim_export_name ?? null, setup: String(r.setupid), movie_variant: movieVariantForFile('bar', r.bar_stim_export_name),
    }
  }
  if (family === 'noise') {
    const d = await S.detail('noise', cid)
    const out: any = { available: false }
    if (!d) return out
    for (const pre of ['noise', 'shifty_noise']) {
      const srf = d[`${pre}_srf`]
      if (!srf) continue
      out.available = true
      out[pre] = {
        srf: rows2(srf).map((row) => roundArr(row, 5)), trf: roundArr(arr(d[`${pre}_trf`])), rf_time: roundArr(arr(d[`${pre}_rf_time`])),
        peak_idxs: d[`${pre}_trf_peak_idxs`] ? Array.from(d[`${pre}_trf_peak_idxs`]!.data) : null,
        params: Object.fromEntries(['amplitude', 'theta', 'x_mean', 'x_stddev', 'y_mean', 'y_stddev'].map((k) => [k, r[`${pre}_srf_${k}`] ?? null])),
        stats: Object.fromEntries(['snr', 'rf_polarity', 'split_qidx', 'rf_cdia_um', 'center_index', 'surround_index', 'rf_gauss_qidx',
          'tRF_tRI', 'tRF_width', 'tRF_lag', 'relx_rf_roi_um', 'rely_rf_roi_um'].map((k) => [k, r[`${pre}_${k}`] ?? null])),
        checker_um: pre === 'noise' ? 40 : 10,
      }
    }
    return out
  }
  if (family === 'color') {
    const d = await S.detail('color', cid)
    const out: any = { available: false }
    if (!d) return out
    for (const c of ['blue', 'green']) {
      const rf = d[`${c}_rf`]
      if (!rf) continue
      out.available = true
      const n0 = rf.shape[0], w = rf.data.length / n0
      out[c] = { rf_time: roundArr(arr(d[`${c}_rf_time`])),
        centre: Array.from({ length: n0 }, (_, i) => round(rf.data[i * w])), surround: Array.from({ length: n0 }, (_, i) => round(rf.data[i * w + 1])),
        stats: Object.fromEntries(['snr', 'c_polarity_idx', 'c_transience_idx', 'c_half_amp_width', 'c_main_peak_lag', 's_polarity_idx',
          's_transience_idx', 's_half_amp_width', 's_main_peak_lag'].map((k) => [k, r[`${c}_${k}`] ?? null])) }
    }
    return out
  }
  if (family === 'mc') {
    const d = await S.detail('mc', cid)
    const tr = d?.mc_trace
    if (!d || !tr) return { available: false }
    return { available: true, dt: r.mc_trace_dt, t0: r.mc_trace_t0, trace: roundArr(tr.data), spike_prob: roundArr(arr(d.mc_cascade_spike_prob)),
      triggers: roundArr(arr(d.mc_triggertimes)), stim_file: r.mc_stim_export_name ?? null }
  }
  return { available: false }
}

async function cellField(uid: string) {
  const S = await getStore()
  const cid = await S.cellId(uid)
  const r = await S.row(cid)
  if (!S.manifest.fields.includes(r.field_key)) return { available: false, reason: 'no NWB file for this field was available when the web edition was exported' }
  const f = await json(`fields/${r.field_key}.json`)
  const lb = b64Bytes(f.labels)
  const labels = f.labels_dtype === 'u16' ? Array.from(new Uint16Array(lb.slice().buffer)) : Array.from(lb)
  return { available: true, h: f.h, w: f.w, image: f.image, labels, pixel_um: f.pixel_um, source: f.source, roi_id: r.roi_id }
}

async function cellRaw(uid: string, stim: string) {
  const S = await getStore()
  const cid = await S.cellId(uid)
  const u = (await S.uidList())[cid]
  if (!S.manifest.raw.includes(`${u}__${stim}`)) return { available: false, static: true }
  return json(`raw/${u}__${stim}.json`)
}

// ------------------------------------------------------------------------------------------ stimuli
async function naturalMovieMeta(file: string) {
  const m = await jsonOrNull(`mc/${file.replace('.npz', '.json')}`)
  if (!m) throw new HttpError(404, `natural movie ${file} not included`)
  const fi = b64Bytes(m.frame_indices_u16)
  return { ...m, frame_indices: new Uint16Array(fi.slice().buffer), lum_green: Array.from(b64Bytes(m.lum_green_u8)), lum_uv: Array.from(b64Bytes(m.lum_uv_u8)) }
}

// ------------------------------------------------------------------------------------------ router
export async function handle(method: 'GET' | 'POST', path: string, body?: any): Promise<any> {
  const [p, qs] = path.split('?')
  const q = new URLSearchParams(qs || '')
  let m: RegExpMatchArray | null
  if (p === '/api/health') return { ok: true, static: true }
  if (p === '/api/meta') return meta()
  if (p === '/api/validation') return json('validation.json')
  if (p === '/api/summary') return summary(body || {})
  if (p === '/api/cells') return cells(body || {})
  if (p === '/api/scatter') return scatter(body)
  if (p === '/api/retina') return retina(body || {})
  if (p === '/api/density') return density(body || {})
  if (p === '/api/groups') return groups(body || {})
  if (p === '/api/stimuli') return json('stimuli.json')
  if (p === '/api/natural-movie/meta') return naturalMovieMeta(q.get('file') || '')
  if ((m = p.match(/^\/api\/stimuli\/([^/]+)\/preview$/))) return json(`previews/${m[1]}.json`)
  if ((m = p.match(/^\/api\/stimuli\/([^/]+)\/pdfs$/))) return (await json('pdfs.json'))[m[1]] || []
  if ((m = p.match(/^\/api\/stimuli\/([^/]+)\/examples$/))) return (await jsonOrNull(`examples/${m[1]}.json`)) || []
  if ((m = p.match(/^\/api\/cell\/([^/]+)\/stim\/([^/]+)$/))) return cellStim(decodeURIComponent(m[1]), m[2])
  if ((m = p.match(/^\/api\/cell\/([^/]+)\/field$/))) return cellField(decodeURIComponent(m[1]))
  if ((m = p.match(/^\/api\/cell\/([^/]+)\/raw\/([^/]+)$/))) return cellRaw(decodeURIComponent(m[1]), m[2])
  if ((m = p.match(/^\/api\/cell\/([^/]+)$/))) return cell(decodeURIComponent(m[1]))
  throw new HttpError(404, `${method} ${p} is not available in the static edition`)
}

// ------------------------------------------------------------------------------------------ downloads
function csvCell(v: any) {
  if (v == null) return ''
  const s = String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export async function exportCsv(f: Spec): Promise<string> {
  const { S, filt } = await ctx()
  const cols = EXPORT_COLUMNS.filter((c) => c === 'uid' || S.has(c))
  await S.ensure(cols.filter((c) => c !== 'uid'))
  const uids = await S.uidList()
  const idx = indices(await filt(f))
  const header = cols.map((c) => (c === 'group_id_int' ? 'group_id' : c === 'cluster_id_int' ? 'cluster_id' : c))
  const lines = [`# ALL-GCL explorer export (static edition); filters: ${JSON.stringify(normalize(f))}`, header.join(',')]
  for (const i of idx) lines.push(cols.map((c) => csvCell(c === 'uid' ? uids[i] : S.value(c, i))).join(','))
  return lines.join('\n') + '\n'
}

export async function cellJson(uid: string): Promise<any> {
  const S = await getStore()
  const cid = await S.cellId(uid)
  const out: any = { cell: await S.row(cid),
    note: 'ALL-GCL explorer, static edition: response arrays are display copies stored with 8-bit precision. '
      + 'Use the dataset (https://huggingface.co/datasets/eulerlab/all-gcl) for analyses.' }
  for (const fam of Object.keys(S.manifest.detail)) {
    const d = await S.detail(fam, cid)
    if (d) out[fam] = Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v ? { shape: v.shape, values: roundArr(v.data, 5) } : null]))
  }
  const c8 = await S.q8rows('chirp8')
  out.chirp_8Hz_average_norm = c8 ? roundArr(Store.row(c8, cid), 5) : null
  return out
}
