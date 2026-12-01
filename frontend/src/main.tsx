import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import './fonts.css'
import './styles.css'
import { AppState } from './lib/state'
import { useRoute } from './lib/router'
import Nav, { Footer } from './components/Nav'
import { Loading } from './components/ui'

const Home = lazy(() => import('./pages/Home'))
const Explore = lazy(() => import('./pages/Explore'))
const Cell = lazy(() => import('./pages/Cell'))
const CellTypes = lazy(() => import('./pages/CellTypes'))
const Stimuli = lazy(() => import('./pages/Stimuli'))
const About = lazy(() => import('./pages/About'))

function Router() {
  const r = useRoute()
  let page
  if (r.path === '/' || r.path === '') page = <Home />
  else if (r.path.startsWith('/explore')) page = <Explore />
  else if (r.path.startsWith('/cell/')) page = <Cell uid={r.parts[1]} />
  else if (r.path.startsWith('/types')) page = <CellTypes />
  else if (r.path.startsWith('/stimuli')) page = <Stimuli />
  else if (r.path.startsWith('/about')) page = <About />
  else page = <div className="page"><h2>Not found</h2><p><a href="#/">Back to the start page</a></p></div>
  return <Suspense fallback={<div className="page"><Loading /></div>}>{page}</Suspense>
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppState>
      <Nav />
      <main><Router /></main>
      <Footer />
    </AppState>
  </StrictMode>,
)
