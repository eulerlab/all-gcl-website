export const fmtInt = (n: number | null | undefined) => (n == null ? '–' : n.toLocaleString('en-US'))

export function fmt(v: number | null | undefined, d = 2): string {
  if (v == null || Number.isNaN(v)) return '–'
  if (Math.abs(v) >= 1000) return Math.round(v).toLocaleString('en-US')
  return v.toFixed(d)
}

export const pct = (a: number, b: number, d = 1) => (b ? `${((100 * a) / b).toFixed(d)} %` : '–')

export const rad2deg = (r: number | null | undefined) => (r == null ? null : (r * 180) / Math.PI)

export const COLUMN_LABELS: Record<string, string> = {
  chirp_qidx: 'QI chirp',
  bar_qidx: 'QI moving bar',
  bar_ds_index: 'DSi',
  bar_os_index: 'OSi',
  bar_ds_pvalue: 'DSi p-value',
  bar_os_pvalue: 'OSi p-value',
  chirp_on_off_index: 'On-Off index (OOi)',
  chirp_transience_index: 'Transience index (RTi)',
  roi_size_um2: 'ROI area (µm²)',
  prob_group: 'Group confidence',
  prob_class: 'Class confidence (RGC/dAC)',
  prob_cluster: 'Cluster probability',
  age_valid: 'Age (days)',
  age_weeks: 'Age (weeks)',
  ventral_dorsal_pos_um: 'Ventral–dorsal position (µm)',
  temporal_nasal_pos_um: 'Temporal–nasal position (µm)',
  ecc_um: 'Distance from optic disc (µm)',
  noise_rf_cdia_um: 'Dense-noise RF diameter (µm)',
  shifty_noise_rf_cdia_um: 'Shifty-noise RF diameter (µm)',
  noise_rf_gauss_qidx: 'RF Gaussian-fit quality',
  noise_snr: 'Dense-noise STA SNR',
  chirp_pres_qidx: 'Field fraction QI chirp > 0.35',
  bar_pres_qidx: 'Field fraction QI bar > 0.6',
  blue_snr: 'UV flicker STA SNR',
  green_snr: 'Green flicker STA SNR',
  csl_qidx: 'QI contrast saturation',
  spots_qidx: 'QI spot size',
  chirpInt_qidx: 'QI interleaved chirp',
}

export const STIM_LABELS: Record<string, string> = {
  chirp: 'Chirp',
  bar: 'Moving bar',
  chirpInt: 'Interleaved chirp',
  csl: 'Contrast saturation',
  spots: 'Spot sizes',
  blue: 'UV centre–surround',
  green: 'Green centre–surround',
  noise: 'Dense noise',
  shifty_noise: 'Shifty noise',
  mc: 'Natural movies',
}
