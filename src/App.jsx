import { useState } from 'react'
import Overview from './components/Overview.jsx'
import LiveMonitoring from './components/LiveMonitoring.jsx'
import Optimization from './components/Optimization.jsx'
import Setup from './components/Setup.jsx'
import { useLiveSim } from './logic/liveSim.js'
import { useFactory } from './logic/factory.jsx'

const TABS = [
  ['overview', 'Overview'],
  ['live', <>Live<span className="hide-sm"> machines</span></>],
  ['optimize', 'Optimize'],
  ['setup', <><span className="hide-sm">Your </span>factory</>],
]

export default function App() {
  const [page, setPage] = useState('overview')
  const { cfg, isSample } = useFactory()
  const live = useLiveSim(cfg)
  const openAlerts = live.sim.alerts.filter((a) => a.open).length

  return (
    <div className="app">
      <header className="topnav">
        <div className="topnav-inner">
          <div className="brand">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="#f0a30a" stroke="#15201c" strokeWidth="1.6" strokeLinejoin="round"><path d="M13 2 4 14h7l-1 8 9-12h-7z" /></svg>
            <span>WattShift</span>
          </div>
          <nav className="tabs" aria-label="Main">
            {TABS.map(([id, label]) => (
              <button key={id} className={'tab' + (page === id ? ' active' : '')} onClick={() => setPage(id)} aria-current={page === id ? 'page' : undefined}>
                {label}
                {id === 'live' && openAlerts > 0 && <span className="tab-badge">{openAlerts}</span>}
              </button>
            ))}
          </nav>
          <div className="sim-tag" title="Machine readings are simulated. No real equipment is connected.">
            {isSample ? <>Sample factory<span className="hide-sm">, simulated</span></> : <>{cfg.site.name || 'Your factory'}<span className="hide-sm">, modelled</span></>}
          </div>
        </div>
      </header>
      <main className="page">
        {page === 'overview' && <Overview onNavigate={setPage} />}
        {page === 'live' && <LiveMonitoring live={live} />}
        {page === 'optimize' && <Optimization />}
        {page === 'setup' && <Setup />}
      </main>
    </div>
  )
}
