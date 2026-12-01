import { asset } from '../lib/api'
import { useState } from 'react'
import { navigate, useRoute } from '../lib/router'

const LINKS = [
  ['/', 'Home'],
  ['/explore', 'Explore'],
  ['/types', 'Cell Types'],
  ['/stimuli', 'Stimuli'],
  ['/about', 'About'],
] as const

export const PAPER_URL = 'https://www.nature.com/articles/s41597-026-08026-0'
export const DATA_URL = 'https://huggingface.co/datasets/eulerlab/all-gcl'
export const CODE_URL = 'https://github.com/eulerlab/all-GCL-manuscript'

export default function Nav() {
  const r = useRoute()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const active = (p: string) => (p === '/' ? r.path === '/' : r.path.startsWith(p) || (p === '/explore' && r.path.startsWith('/cell')))
  return (
    <header className="nav">
      <div className="nav-inner">
        <a className="brand" href="#/">
          <img src={asset('logo-64.png')} alt="" />
          ALL-GCL <em>explorer</em>
        </a>
        <nav className={`nav-links ${open ? 'open' : ''}`} onClick={() => setOpen(false)}>
          {LINKS.map(([p, l]) => (
            <a key={p} href={`#${p}`} className={active(p) ? 'active' : ''}>{l}</a>
          ))}
        </nav>
        <button className="nav-toggle" onClick={() => setOpen(!open)} aria-label="menu">☰</button>
        <div className="nav-right">
          <form className="nav-search" onSubmit={(e) => {
            e.preventDefault()
            const s = q.trim()
            if (s) navigate(`/explore?tab=cells&q=${encodeURIComponent(s)}`)
          }}>
            <input type="search" placeholder="Find a cell (e.g. GCL0_12)" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a cell" />
          </form>
          <a className="ext" href={PAPER_URL} target="_blank" rel="noreferrer">Paper</a>
          <a className="ext" href={DATA_URL} target="_blank" rel="noreferrer">Data</a>
          <a className="ext" href={CODE_URL} target="_blank" rel="noreferrer">Code</a>
        </div>
      </div>
      <div className="spectrum-rule" />
    </header>
  )
}

export function Footer() {
  return (
    <footer className="footer">
      <div className="footer-inner">
        <span>ALL-GCL · Gonschorek, Oesterle, Zenkel, D'Agostino et al., <i>Scientific Data</i> 13:1170 (2026)</span>
        <a href={PAPER_URL} target="_blank" rel="noreferrer">Publication</a>
        <a href={DATA_URL} target="_blank" rel="noreferrer">Dataset (Hugging Face)</a>
        <a href={CODE_URL} target="_blank" rel="noreferrer">Analysis code</a>
        <a href="https://github.com/eulerlab/gcl_classifier" target="_blank" rel="noreferrer">GCL classifier</a>
        <a href="https://github.com/eulerlab/QDSpy-stimuli-Documentation" target="_blank" rel="noreferrer">Stimulus documentation</a>
        <span className="spacer" />
        <span>Euler lab · University of Tübingen</span>
      </div>
    </footer>
  )
}
