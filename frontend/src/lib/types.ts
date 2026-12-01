export type Num = number | null

export interface GroupInfo {
  id: number
  name: string
  label: string
  supergroup: string
  classifier_supergroup: string
  color: string
  cls: 'RGC' | 'dAC'
  clusters: number[]
}
export interface SupergroupInfo {
  key: string
  label: string
  classifier: string[]
  groups: number[]
  cls: string
  color: string
}
export interface StimulusSpec {
  key: string
  family: string
  title: string
  core: boolean
  doc: string
  presence: string
  summary: string
  purpose: string
  parameters: [string, string][]
  note?: string
  files: string[]
  count?: number
  spot_diameters_um?: number[]
}

export interface Meta {
  summary: {
    n_cells: number; n_responsive: number; n_fields: number; n_sessions: number; n_retinas: number
    n_experimenters: number; n_setups: number; n_with_location: number; n_left_retinas: number; n_right_retinas: number
    n_rgc: number; n_dac: number; n_groups_present: number; date_min: string; date_max: string
    age_min_days: Num; age_max_days: Num; n_age_missing: number; n_rf_good: number
  }
  labels: { groups: GroupInfo[]; supergroups: SupergroupInfo[]; clusters: { id: number; name: string; group: number }[] }
  facets: Record<string, { value: string; count: number }[]>
  ranges: Record<string, { label: string; unit: string; min: number; max: number; p1: number; p99: number; n: number }>
  stimuli: { key: string; count: number }[]
  stimulus_registry: StimulusSpec[]
  thresholds: { qi_chirp: number; qi_bar: number; field_fraction: number; rf_max_diameter: number; rf_min_gauss_qidx: number }
  derived: Record<string, string>
  axes: Record<string, number[]>
  cache: { created: string; source: string; source_size: number; stale: boolean; build_seconds: number; version: number }
  /** present only in the static (GitHub Pages) edition */
  static?: { version: number; created: string; shard: number; precision: string }
  range_columns: Record<string, { label: string; unit: string }>
}

export interface FilterSpec {
  quality: 'responsive' | 'all' | 'custom'
  chirp_qi_min: number
  bar_qi_min: number
  quality_logic: 'or' | 'and' | 'chirp' | 'bar'
  field_criterion: boolean
  groups: number[] | null
  supergroups: string[] | null
  min_prob_group: number
  categorical: Record<string, string[]>
  ranges: Record<string, [Num, Num]>
  stimuli: string[]
  require_location: boolean
  rf_quality: boolean
  fields: string[] | null
  search: string | null
}

export interface Hist { edges: number[]; base: number[]; selected: number[]; n_missing: number }
export interface Summary {
  n_total: number; n_selected: number; n_quality_base: number; n_fields: number; n_sessions: number; n_retinas: number
  n_missing_location: number; n_unclassified: number
  groups: Record<string, number>; supergroups: Record<string, number>
  facets: Record<string, Record<string, number>>
  hist: Record<string, Hist>
  composition: Record<string, Record<string, number>>
}

export interface MeanSd { mean: Num[] | null; sd: Num[] | null; n: number }
export interface GroupSummary {
  id: number; n: number; n_fields: number; mean_prob_group: Num
  chirp8: MeanSd; bar_kernel: MeanSd
  noise_trf?: MeanSd; shifty_noise_trf?: MeanSd; blue_c_trf?: MeanSd; blue_s_trf?: MeanSd; green_c_trf?: MeanSd; green_s_trf?: MeanSd
  tuning_aligned?: MeanSd
  features?: Record<string, { edges: number[]; counts: number[]; n: number; q: number[] | null; mean: Num }>
  cells_per_field?: { mean: Num; sd: Num; q: number[] | null; n_fields_total: number }
  composition?: Record<string, Record<string, number>>
  cluster_counts?: Record<string, number>
  mean_group_probability?: number[]
}
