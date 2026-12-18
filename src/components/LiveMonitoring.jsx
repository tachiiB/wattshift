import { ResponsiveContainer, LineChart, Line, YAxis, XAxis, ReferenceArea, Tooltip } from 'recharts'
import { tooltipProps, axisProps, COLORS } from './ui.jsx'
import { fmt } from '../logic/energyModel.js'
import { simClock, faultMachineId } from '../logic/liveSim.js'
import { useFactory } from '../logic/factory.jsx'

const STATUS = {
  normal: { label: 'Normal', color: COLORS.good },
  above: { label: 'Above range', color: COLORS.bad },
  below: { label: 'Below range', color: '#b7791f' },
  idle: { label: 'Standby', color: '#8a948f' },
}

// Half-circle gauge. f is a 0..1 fraction of the scale.
const pt = (f, r) => {
  const a = Math.PI * (1 - f)
  return [100 + r * Math.cos(a), 100 - r * Math.sin(a)]
}
const arc = (f1, f2, r) => {
  const [x1, y1] = pt(f1, r), [x2, y2] = pt(f2, r)
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`
}

function Gauge({ mc, st }) {
  const max = mc.ratedKw * 1.5
  const [lo, hi] = mc.expectedRange
  const f = Math.min(1, st.power / max)
  const color = STATUS[st.status].color
  return (
    <svg viewBox="0 0 200 118" className="gauge" role="img" aria-label={`${fmt(st.power, 1)} kilowatts`}>
      <path d={arc(0, 1, 80)} stroke="#e7eae6" strokeWidth="14" fill="none" strokeLinecap="round" />
      <path d={arc(lo / max, hi / max, 80)} stroke="#bfe3cf" strokeWidth="14" fill="none" />
      {f > 0.004 && <path d={arc(0, f, 80)} stroke={color} strokeWidth="5" fill="none" strokeLinecap="round" style={{ transition: 'stroke .4s' }} />}
      <text x="100" y="88" textAnchor="middle" className="gauge-num">{fmt(st.power, 1)}</text>
      <text x="100" y="108" textAnchor="middle" className="gauge-unit">kW</text>
    </svg>
  )
}

function MachineCard({ mc, st, onToggle }) {
  const s = STATUS[st.status]
  const [lo, hi] = mc.expectedRange
  return (
    <article className={'machine' + (st.status === 'above' ? ' alerting' : '')}>
      <header>
        <div>
          <h3><i style={{ background: mc.color }} />{mc.name}</h3>
          <p className="note">{mc.role}, rated {mc.ratedKw} kW</p>
        </div>
        <span className={'state ' + (st.on ? 'run' : 'off')}>{st.on ? 'Running' : 'Idle'}</span>
      </header>
      <Gauge mc={mc} st={st} />
      <p className="gauge-cap">Demo range {lo} to {hi} kW (green)</p>
      <div className="machine-meta">
        <div><span>Status</span><b style={{ color: s.color }}>{s.label}</b></div>
        <div><span>Energy today</span><b>{fmt(st.energy, 1)} kWh</b></div>
      </div>
      <div className="chart spark">
        <ResponsiveContainer>
          <LineChart data={st.hist} margin={{ top: 4, right: 4, left: -30, bottom: 0 }}>
            <XAxis dataKey="t" hide />
            <YAxis {...axisProps} domain={[0, Math.ceil(mc.ratedKw * 1.5)]} tickCount={3} />
            <ReferenceArea y1={lo} y2={hi} fill="#bfe3cf" fillOpacity={0.55} />
            <Tooltip {...tooltipProps} formatter={(v) => `${v} kW`} />
            <Line type="monotone" dataKey="p" stroke={mc.color} strokeWidth={2} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <button className="btn ghost" onClick={onToggle}>{st.on ? 'Stop machine' : 'Start machine'}</button>
    </article>
  )
}

export default function LiveMonitoring({ live }) {
  const { sim, toggleFault, togglePause, reset } = live
  const { cfg } = useFactory()
  const faultM = cfg.machines.find((m) => m.id === faultMachineId(cfg))
  const faultName = faultM.role.toLowerCase()
  const open = sim.alerts.filter((a) => a.open)
  const log = sim.alerts.filter((a) => !a.open)

  return (
    <div className="stack-lg">
      <div className="headline-block">
        <p className="headline">
          {open.length ? (
            <><b>{open[0].name}</b> is drawing more power than its demo range allows. Inspect it before it wastes energy.</>
          ) : (
            <>All running machines are inside their demo power range at <b>{simClock(sim.t)}</b>.</>
          )}
        </p>
        <div className="actions">
          <button className={'btn ' + (sim.fault ? 'danger-on' : 'danger')} onClick={toggleFault}>
            {sim.fault ? `Clear ${faultName} fault` : `Simulate ${faultName} fault`}
          </button>
          <button className="btn ghost" onClick={togglePause}>{sim.paused ? 'Resume' : 'Pause'}</button>
          <button className="btn ghost" onClick={reset}>Reset</button>
        </div>
      </div>

      {open.length > 0 && (
        <div className="alert-banner" role="alert">
          <span className="alert-dot" />
          <div>
            <b>{open[0].name}</b> at {open[0].at}. {open[0].text}
            {/compressor/i.test(cfg.machines.find((m) => m.id === open[0].machine)?.role || '') && <span className="note"> Things to check (illustrative): air leaks, a clogged intake filter, a worn valve. Leaks waste power around the clock, peak hours included.</span>}
          </div>
        </div>
      )}

      <div className="machines">
        {cfg.machines.map((mc) => (
          <MachineCard key={mc.id} mc={mc} st={sim.machines[mc.id]} onToggle={() => live.toggleMachine(mc.id)} />
        ))}
      </div>

      <p className="fineprint">
        Readings come from a simulator, where 1 second equals 1 simulated minute. Expected ranges are illustrative demo thresholds, not real industrial standards. In a real plant these readings would come from clamp-on current sensors or the meter's Modbus output; this screen shows what that would look like.
      </p>

      {log.length > 0 && (
        <section className="section">
          <div className="section-head"><h2>Resolved alerts</h2></div>
          <ul className="log-list">
            {log.map((a) => (
              <li key={a.key}><b>{a.name}</b><span>Raised {a.at}, cleared {a.clearedAt}</span></li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
