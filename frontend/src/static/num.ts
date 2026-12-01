/** Numerical helpers that mirror numpy / scipy / allgcl.science behaviour for the static edition. */

export function linspace(a: number, b: number, n: number): number[] {
  if (n === 1) return [a]
  const step = (b - a) / (n - 1)
  const out = Array.from({ length: n }, (_, i) => a + i * step)
  out[n - 1] = b
  return out
}

/** np.histogram(np.clip(v, lo, hi), bins=linspace(lo, hi, n + 1)) for finite values (numpy's edge rules). */
export function histogram(values: Iterable<number>, lo: number, hi: number, n: number) {
  const edges = linspace(lo, hi, n + 1)
  const counts = new Array<number>(n).fill(0)
  const norm = n / (hi - lo)
  for (let v of values) {
    if (!Number.isFinite(v)) continue
    v = Math.min(hi, Math.max(lo, v))
    let k = Math.floor((v - lo) * norm)
    if (k === n) k = n - 1
    if (k > 0 && v < edges[k]) k -= 1
    else if (k < n - 1 && v >= edges[k + 1]) k += 1
    counts[k]++
  }
  return { edges, counts }
}

/** np.quantile(v, q) with linear interpolation (v: finite values). */
export function quantiles(v: number[], qs: number[]): number[] {
  const s = Float64Array.from(v).sort()
  const n = s.length
  return qs.map((q) => {
    const pos = (n - 1) * q
    const lo = Math.floor(pos), hi = Math.min(n - 1, lo + 1)
    return s[lo] + (s[hi] - s[lo]) * (pos - lo)
  })
}

export function median(v: number[]) {
  return v.length ? quantiles(v, [0.5])[0] : null
}

/** science.mean_sd: column-wise nanmean / nanstd (ddof 0) over rows that are not entirely NaN. */
export function meanSd(rows: (ArrayLike<number> | null)[], m: number) {
  const ok = rows.filter((r): r is ArrayLike<number> => !!r && Array.prototype.some.call(r, (x: number) => Number.isFinite(x)))
  if (!ok.length) return { mean: null, sd: null, n: 0 }
  const mean = new Array<number | null>(m), sd = new Array<number | null>(m)
  for (let j = 0; j < m; j++) {
    let s = 0, c = 0
    for (const r of ok) { const v = r[j]; if (Number.isFinite(v)) { s += v; c++ } }
    if (!c) { mean[j] = null; sd[j] = null; continue }
    const mu = s / c
    let ss = 0
    for (const r of ok) { const v = r[j]; if (Number.isFinite(v)) ss += (v - mu) ** 2 }
    mean[j] = mu
    sd[j] = Math.sqrt(ss / c)
  }
  return { mean, sd, n: ok.length }
}

export function round(v: number | null | undefined, nd = 4): number | null {
  if (v == null || !Number.isFinite(v)) return null
  const f = 10 ** nd
  return Math.round(v * f) / f
}

export function roundArr(a: ArrayLike<number | null> | null | undefined, nd = 4): (number | null)[] | null {
  if (!a) return null
  return Array.from(a as ArrayLike<number | null>, (v) => round(v as number, nd))
}

/** numpy's round-half-to-even. */
export function roundHalfEven(x: number) {
  const r = Math.round(x)
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r
}

export const BAR_DIRS_SORTED_DEG = [0, 45, 90, 135, 180, 225, 270, 315]
export const BAR_DIR_ORDER_DEG = [0, 180, 45, 225, 90, 270, 135, 315]

/** science.vector_sum_index with Zar's correction (as djimaging): index and angle in [0, 2pi/per). */
export function vectorSumIndex(tuning: ArrayLike<number>, per: number) {
  let re = 0, im = 0, norm = 0
  for (let j = 0; j < 8; j++) {
    const a = (per * BAR_DIRS_SORTED_DEG[j] * Math.PI) / 180
    re += tuning[j] * Math.cos(a)
    im += tuning[j] * Math.sin(a)
    norm += Math.abs(tuning[j])
  }
  const spacing = (per * 2 * Math.PI) / 8
  const idx = norm > 0 ? (Math.hypot(re, im) / norm) * (spacing / (2 * Math.sin(spacing / 2))) : NaN
  let ang = Math.atan2(im, re)
  ang = ((ang % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
  return { idx, ang: ang / per }
}

export function pearson(x: ArrayLike<number>, y: ArrayLike<number>) {
  const n = x.length
  let mx = 0, my = 0
  for (let i = 0; i < n; i++) { mx += x[i]; my += y[i] }
  mx /= n; my /= n
  let sxy = 0, sxx = 0, syy = 0
  for (let i = 0; i < n; i++) { const a = x[i] - mx, b = y[i] - my; sxy += a * b; sxx += a * a; syy += b * b }
  return sxy / Math.sqrt(sxx * syy)
}

/** Average ranks (ties get the mean rank), as scipy.stats.rankdata. */
export function ranks(x: ArrayLike<number>): Float64Array {
  const n = x.length
  const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => x[a] - x[b])
  const r = new Float64Array(n)
  let i = 0
  while (i < n) {
    let j = i
    while (j + 1 < n && x[idx[j + 1]] === x[idx[i]]) j++
    const avg = (i + j) / 2 + 1
    for (let k = i; k <= j; k++) r[idx[k]] = avg
    i = j + 1
  }
  return r
}

/** Deterministic pseudo-random generator (mulberry32). */
export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Random subset of k indices (sorted), reproducible. */
export function sample(idx: number[], k: number, seed = 0): number[] {
  if (idx.length <= k) return idx
  const r = rng(seed)
  const a = idx.slice()
  for (let i = 0; i < k; i++) {
    const j = i + Math.floor(r() * (a.length - i))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a.slice(0, k).sort((p, q) => p - q)
}

// ------------------------------------------------------------------------------------------- KDE
/**
 * scipy.stats.gaussian_kde(points, bw_method=1.0) evaluated on a grid, as science.kde_on_grid.
 * The kernel covariance is the data covariance (factor 1). Points are pooled into BIN_UM bins for speed:
 * with kernel standard deviations of several hundred µm the resulting error is < 1e-3 (relative).
 */
const BIN_UM = 20

export function kdeOnGrid(x: ArrayLike<number>, y: ArrayLike<number>, grid: number[]): (number | null)[][] {
  const n = x.length
  const G = grid.length
  if (n < 3) return grid.map(() => grid.map(() => null))
  let mx = 0, my = 0
  for (let i = 0; i < n; i++) { mx += x[i]; my += y[i] }
  mx /= n; my /= n
  let cxx = 0, cyy = 0, cxy = 0
  for (let i = 0; i < n; i++) { const a = x[i] - mx, b = y[i] - my; cxx += a * a; cyy += b * b; cxy += a * b }
  cxx /= n - 1; cyy /= n - 1; cxy /= n - 1
  const det = cxx * cyy - cxy * cxy
  const ia = cyy / det, ib = -cxy / det, ic = cxx / det
  const norm = 1 / (2 * Math.PI * Math.sqrt(det) * n)
  // pool points into bins
  const bins = new Map<string, [number, number, number]>()
  for (let i = 0; i < n; i++) {
    const bx = Math.round(x[i] / BIN_UM), by = Math.round(y[i] / BIN_UM)
    const k = `${bx},${by}`
    const e = bins.get(k)
    if (e) { e[0] += x[i]; e[1] += y[i]; e[2] += 1 } else bins.set(k, [x[i], y[i], 1])
  }
  const px: number[] = [], py: number[] = [], pw: number[] = []
  for (const [sx, sy, w] of bins.values()) { px.push(sx / w); py.push(sy / w); pw.push(w) }
  const out: (number | null)[][] = []
  for (let r = 0; r < G; r++) {
    const row: number[] = []
    const gy = grid[r]
    for (let c = 0; c < G; c++) {
      const gx = grid[c]
      let s = 0
      for (let k = 0; k < px.length; k++) {
        const dx = gx - px[k], dy = gy - py[k]
        s += pw[k] * Math.exp(-0.5 * (ia * dx * dx + 2 * ib * dx * dy + ic * dy * dy))
      }
      row.push(s * norm)
    }
    out.push(row)
  }
  return out
}
