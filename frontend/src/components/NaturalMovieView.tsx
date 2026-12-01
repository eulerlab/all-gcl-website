import { useMemo } from 'react'
import { get } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { naturalMovieFrames, triggerMap, type NaturalMovieMeta } from '../lib/movie'
import { INK } from '../plots/theme'
import StimPlayer, { type PlayerScreen, type PlayerSegment, type PlayerTrack } from './StimPlayer'
import { Loading } from './ui'

/** MouseCam movie of one cell's presentation, played together with its preprocessed trace and CASCADE spike probability. */
export default function NaturalMovieView({ uid, color = INK }: { uid: string; color?: string }) {
  const cell = useAsync<any>(() => get(`/api/cell/${encodeURIComponent(uid)}/stim/mc`), [uid])
  const file: string | null = cell.data?.stim_file || null
  const meta = useAsync<NaturalMovieMeta | null>(() => (file ? get(`/api/natural-movie/meta?file=${encodeURIComponent(file)}`) : Promise.resolve(null)), [file])
  const frames = useMemo(() => (meta.data ? naturalMovieFrames(meta.data) : null), [meta.data])
  const built = useMemo(() => {
    const mm = meta.data, d = cell.data
    if (!mm || !frames || !d?.available) return null
    const map = triggerMap(d.triggers, mm.triggers)
    const tt = (d.trace as number[]).map((_, i) => map(d.t0 + i * d.dt))
    const ft = mm.lum_green.map((_, k) => mm.t0 + k / mm.fps)
    const tracks: PlayerTrack[] = [
      { key: 'lum', label: 'stimulus · mean intensity (green, UV)', height: 52, range: [0, 1],
        series: [{ t: ft, y: mm.lum_green.map((v) => v / 255), color: '#2e8b57', width: 1.1 }, { t: ft, y: mm.lum_uv.map((v) => v / 255), color: '#6a3fb5', width: 1.1 }] },
      { key: 'resp', label: 'response · preprocessed trace', height: 120, series: [{ t: tt, y: d.trace, color, width: 1.4 }] },
      ...(d.spike_prob ? [{ key: 'sp', label: 'inferred spike probability (CASCADE)', height: 56, series: [{ t: tt, y: d.spike_prob, color, width: 1.1, fill: true }] }] : []),
    ]
    const segs: PlayerSegment[] = []
    let prev = mm.t0
    for (const [a, b] of mm.test_segments) {
      if (a > prev + 0.5) segs.push({ t0: prev, t1: a, label: '5-s clips' })
      segs.push({ t0: a, t1: b, label: 'test sequence (repeated)' })
      prev = b
    }
    const end = mm.t0 + mm.n / mm.fps
    if (end > prev + 0.5) segs.push({ t0: prev, t1: end, label: '5-s clips' })
    return { tracks, segs, t0: mm.t0, t1: end, screen: { kind: 'natural', frames } as PlayerScreen }
  }, [meta.data, frames, cell.data, color])
  if (built) {
    const m = meta.data!
    return (
      <StimPlayer screen={built.screen} t0={built.t0} t1={built.t1} tracks={built.tracks} segments={built.segs} window={20}
        screenCaption={<>MouseCam movie <span className="mono">{m.ref}</span>, sequence <span className="mono">{m.seq}</span> · {m.w} × {m.h} px at {m.pixel_um} µm · {m.fps} Hz ·
          green channel in green, UV channel in violet</>}
        note={<>Frames are taken from the reference movie in the order given by the sequence file shown to this cell. Recording and stimulus are aligned by the
          {' '}{m.triggers.length} recorded triggers (one per 5-s clip). 20 s are shown at a time.</>} />
    )
  }
  if (cell.loading || meta.loading) return <Loading />
  if (cell.data && !cell.data.available) return <div className="empty">No natural-movie recording for this cell.</div>
  return <div className="empty">The movie files for this recording ({file || 'unknown'}, and the matching MC*_ref_*.npz) were not found in Stimuli/numpy.</div>
}
