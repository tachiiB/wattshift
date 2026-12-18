import { useMemo, useState } from 'react'
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine } from 'recharts'
import { Section, Legend, tooltipProps, axisProps, COLORS } from './ui.jsx'
import { HOURS, hh, fmt, rangesText, machineOn, peakLabel, isPeakHourFn } from '../logic/energyModel.js'
import { buildPlan, evaluateCurrent } from '../logic/optimizer.js'
import { useFactory } from '../logic/factory.jsx'

function Timeline({ cfg, plan }) {
  const maxSolar = Math.max(...plan.solar, 1)
  const peak = isPeakHourFn(cfg)
  return (
    <div className="tl-wrap">
      <div className="tl">
        <div />
        {HOURS.map((h) => <div key={h} className="tl-hour">{h % 3 === 0 ? String(h).padStart(2, '0') : ''}</div>)}

        <div className="tl-label muted-label">Tariff</div>
        {HOURS.map((h) => <div key={h} className={'tl-cell ' + (peak(h) ? 'peak' : 'offpeak')} title={`${hh(h)}: PKR ${plan.tariff[h]}/kWh`} />)}
        <div className="tl-label muted-label">Solar</div>
        {HOURS.map((h) => <div key={h} className="tl-cell sol" style={{ opacity: 0.1 + 0.9 * (plan.solar[h] / maxSolar) }} title={`${hh(h)}: ${fmt(plan.solar[h], 1)} kW`} />)}

        {cfg.machines.map((m) => ['current', 'optimized'].map((which) => {
          const on = machineOn(cfg, m, plan[which].schedule)
          return [
            <div key={m.id + which} className="tl-label">
              {which === 'current' ? <><i className="sw" style={{ background: m.color }} />{m.name}<span className="tag">today</span></> : <span className="tl-prop">Proposed</span>}
            </div>,
            ...HOURS.map((h) => (
              <div key={m.id + which + h} className={'tl-cell ' + (on[h] ? (which === 'optimized' ? 'on' : 'on-old') : 'off')}
                style={on[h] ? { background: m.color, opacity: which === 'optimized' ? 1 : 0.3 } : undefined} />
            )),
          ]
        }))}
      </div>
      <Legend items={[['#e3e6e1', `Off-peak PKR ${cfg.tariff.offPeakRate}/kWh`], ['#f4c9c3', `Peak PKR ${cfg.tariff.peakRate}/kWh (${peakLabel(cfg)})`], [COLORS.solar, 'Solar available']]} />
    </div>
  )
}

function SupplyChart({ title, ev, yMax }) {
  const rows = HOURS.map((h) => ({ hour: String(h).padStart(2, '0'), solar: +ev.solarUsedKw[h].toFixed(1), grid: +ev.gridKw[h].toFixed(1) }))
  return (
    <div>
      <h3 className="mini-title">{title}</h3>
      <div className="chart">
        <ResponsiveContainer>
          <BarChart data={rows} margin={{ top: 14, right: 8, left: -14, bottom: 0 }} barCategoryGap={3}>
            <CartesianGrid stroke="#e7eae6" vertical={false} />
            <XAxis dataKey="hour" {...axisProps} interval={2} />
            <YAxis {...axisProps} domain={[0, yMax]} />
            <Tooltip {...tooltipProps} formatter={(v) => `${v} kW`} labelFormatter={(l) => `${l}:00`} />
            <ReferenceLine y={ev.peakGridKw} stroke={COLORS.bad} strokeDasharray="4 4" label={{ value: `Grid peak ${fmt(ev.peakGridKw, 1)} kW`, fill: COLORS.bad, fontSize: 11, position: 'insideTopLeft' }} />
            <Bar dataKey="solar" name="Solar" stackId="a" fill={COLORS.solar} />
            <Bar dataKey="grid" name="Grid" stackId="a" fill={COLORS.grid} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

// How much of the saving depends on each machine being movable.
function sensitivity(cfg, scenarioId, full) {
  return cfg.machines.filter((m) => m.flex === 'shift').map((m) => {
    const fixed = { ...cfg, machines: cfg.machines.map((x) => (x.id === m.id ? { ...x, flex: 'fixed' } : x)) }
    const p = buildPlan(fixed, scenarioId)
    return { machine: m, saving: p.monthlySaving, pct: p.savingsPct, lost: full - p.monthlySaving }
  }).sort((a, b) => b.lost - a.lost)
}

export default function Optimization() {
  const { cfg, setCfg } = useFactory()
  const [scenarioId, setScenarioId] = useState(cfg.solar.defaultScenario)
  const [plan, setPlan] = useState(null)
  const [planKey, setPlanKey] = useState(null)
  const [busy, setBusy] = useState(false)

  const key = JSON.stringify([cfg, scenarioId])
  const baseline = useMemo(() => evaluateCurrent(cfg, scenarioId), [cfg, scenarioId])
  const stale = plan && planKey !== key

  const generate = () => {
    setBusy(true)
    setTimeout(() => {
      const p = buildPlan(cfg, scenarioId)
      p.sensitivity = sensitivity(cfg, scenarioId, p.monthlySaving)
      setPlan(p); setPlanKey(key); setBusy(false)
    }, 250)
  }
  const setSeason = (season) => setCfg({ ...cfg, tariff: { ...cfg.tariff, season } })

  const cur = plan ? plan.current.eval : baseline.eval
  const opt = plan ? plan.optimized.eval : null
  const curShare = cur.energy ? cur.solarKwh / cur.energy : 0
  const optShare = opt && opt.energy ? opt.solarKwh / opt.energy : 0
  const yMax = opt ? Math.ceil(Math.max(...cur.total, ...opt.total) / 5) * 5 + 5 : 50

  return (
    <div className="stack-lg">
      <div className="headline-block">
        <p className="headline">
          {plan ? (
            plan.monthlySaving < 1 ? (
              <>Today's schedule is already the cheapest one the plan can find for these machines.</>
            ) : (
              <>Moving {plan.changedCount} machine{plan.changedCount === 1 ? '' : 's'} cuts the monthly bill by <b>PKR {fmt(plan.monthlySaving)}</b> (<b>{fmt(plan.savingsPct, 1)}%</b>): PKR {fmt(plan.monthlyEnergySaving)} on energy and PKR {fmt(plan.monthlyDemandSaving)} on the demand charge. Production is unchanged.</>
            )
          ) : (
            <>Today's schedule costs about <b>PKR {fmt(cur.monthlyBill)}</b> a month in energy and demand charges. Generate a plan to see what a better schedule saves.</>
          )}
        </p>
        <div className="controls">
          <label>Solar forecast
            <select value={scenarioId} onChange={(e) => setScenarioId(e.target.value)}>
              {cfg.solar.scenarios.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </label>
          <label>Season (sets peak hours)
            <select value={cfg.tariff.season} onChange={(e) => setSeason(e.target.value)}>
              <option value="winter">Winter, peak {hh(cfg.tariff.peakWindows.winter[0])} to {hh(cfg.tariff.peakWindows.winter[1])}</option>
              <option value="summer">Summer, peak {hh(cfg.tariff.peakWindows.summer[0])} to {hh(cfg.tariff.peakWindows.summer[1])}</option>
            </select>
          </label>
          <button className="btn primary big" onClick={generate} disabled={busy}>
            {busy ? 'Generating...' : plan ? 'Regenerate Optimization Plan' : 'Generate Optimization Plan'}
          </button>
        </div>
        {stale && <p className="warn-line">Inputs changed. Regenerate to update the plan.</p>}
      </div>

      {plan && (
        <>
          <section className="result">
            <div className="result-bars">
              <div className="rb">
                <div className="rb-top"><span>Today's schedule, per month</span><b>PKR {fmt(cur.monthlyBill)}</b></div>
                <div className="rb-track"><div className="rb-fill old" style={{ width: '100%' }} /></div>
              </div>
              <div className="rb">
                <div className="rb-top"><span>Proposed schedule, per month</span><b>PKR {fmt(opt.monthlyBill)}</b></div>
                <div className="rb-track"><div className="rb-fill new" style={{ width: `${cur.monthlyBill ? (opt.monthlyBill / cur.monthlyBill) * 100 : 0}%` }} /></div>
              </div>
              <p className="note">Energy charges plus the demand (MDI) charge at NEPRA's industrial B-2 rates. Taxes and fuel adjustments are not included.</p>
            </div>
            <div className="result-save">
              <div className="save-num">{fmt(plan.monthlySaving)}<span> PKR saved per month</span></div>
              <p>PKR {fmt(plan.dailyEnergySaving)} a day on energy over {cfg.site.operatingDaysPerMonth} operating days, plus PKR {fmt(plan.monthlyDemandSaving)} from a lower peak demand. Assumes every operating day looks like this one.</p>
            </div>
            <div className="result-facts">
              <div><b>{fmt(cur.peakGridKw, 1)} → {fmt(opt.peakGridKw, 1)} kW</b><span>peak grid demand (billed at PKR {fmt(cfg.tariff.demandChargePerKw)}/kW)</span></div>
              <div><b>{fmt(cur.peakBandGridKwh)} → {fmt(opt.peakBandGridKwh)} kWh</b><span>grid energy bought at the peak rate each day</span></div>
              <div><b>{fmt(curShare * 100)}% → {fmt(optShare * 100)}%</b><span>of energy from solar</span></div>
            </div>
          </section>

          <Section title="When each machine should run" note="Solid bars are the proposal. Faded bars are today's schedule.">
            <Timeline cfg={cfg} plan={plan} />
          </Section>

          <Section title="What changes and why">
            <ul className="recs">
              {plan.perMachine.map((p) => (
                <li key={p.machine.id} className={p.changed ? 'changed' : ''}>
                  <div className="rec-head">
                    <h3><i className="sw" style={{ background: p.machine.color }} />{p.machine.name}, {p.machine.role}</h3>
                    <span className={'chip ' + (p.changed ? 'move' : 'stay')}>{p.changed ? 'Move' : 'Keep'}</span>
                  </div>
                  <p className="rec-times">
                    <span className="from">{rangesText(p.before.on)}</span>
                    {p.changed && <><span className="arr">to</span><b>{rangesText(p.after.on)}</b></>}
                  </p>
                  {p.lines.map((l, i) => <p key={i}>{l}</p>)}
                  {p.machine.note && <p className="note">{p.machine.note}</p>}
                </li>
              ))}
            </ul>
          </Section>

          {plan.sensitivity.length > 0 && plan.monthlySaving >= 1 && (
            <Section title="What if a machine cannot move?" note="Not every factory can change every timing. This shows what is left of the saving if one machine has to stay exactly as it is today.">
              <table className="cmp sens">
                <thead><tr><th>If this machine stays as today</th><th>Monthly saving left</th><th>Share of bill</th><th>Saving lost</th></tr></thead>
                <tbody>
                  {plan.sensitivity.map((s) => (
                    <tr key={s.machine.id}>
                      <td><i className="sw" style={{ background: s.machine.color }} />{s.machine.name}, {s.machine.role}</td>
                      <td>PKR {fmt(s.saving)}</td>
                      <td>{fmt(s.pct, 1)}%</td>
                      <td>PKR {fmt(s.lost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
          )}

          <Section title="Grid and solar allocation" note={`${plan.scenario.label} forecast. The dashed line marks each schedule's grid peak, which sets the demand charge.`}
            right={<Legend items={[[COLORS.solar, 'Solar'], [COLORS.grid, 'Grid']]} />}>
            <div className="two-col">
              <SupplyChart title="Today's schedule" ev={plan.current.eval} yMax={yMax} />
              <SupplyChart title="Proposed schedule" ev={plan.optimized.eval} yMax={yMax} />
            </div>
            <table className="cmp">
              <thead><tr><th /><th>Today</th><th>Proposed</th><th>Change</th></tr></thead>
              <tbody>
                {[
                  ['Solar used (kWh/day)', 'solarKwh', 0, true],
                  ['Grid energy (kWh/day)', 'gridKwh', 0, false],
                  ['Solar wasted (kWh/day)', 'curtailedKwh', 0, false],
                  ['Peak grid demand (kW)', 'peakGridKw', 1, false],
                  ['Energy cost (PKR/month)', 'energyCostMonth', 0, false],
                  ['Demand charge (PKR/month)', 'demandChargeMonth', 0, false],
                  ['Monthly bill (PKR)', 'monthlyBill', 0, false],
                ].map(([label, k, dp, upGood]) => {
                  const a = plan.current.eval[k], b = plan.optimized.eval[k], diff = b - a
                  const good = upGood ? diff > 0.05 : diff < -0.05
                  return (
                    <tr key={k}>
                      <td>{label}</td><td>{fmt(a, dp)}</td><td>{fmt(b, dp)}</td>
                      <td className={good ? 'pos' : ''}>{diff > 0 ? '+' : ''}{fmt(diff, dp)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </Section>

          <Section title="Production is protected">
            <ul className="checks">
              {plan.constraints.map((c) => (
                <li key={c.label} className={c.ok ? 'ok' : 'bad'}>
                  <span className="tick">{c.ok ? '✓' : '!'}</span>
                  <div>{c.label}<p className="note">{c.detail}</p></div>
                </li>
              ))}
            </ul>
          </Section>

          <details className="how">
            <summary>How this plan was calculated</summary>
            <ol>
              <li>Load per hour is each running machine's rated kW plus {fmt(cfg.site.auxLoadKw, 1)} kW for the rest of the site.</li>
              <li>Solar per hour is {fmt(cfg.solar.capacityKw)} kW x the forecast factor x a half-sine curve from {hh(cfg.solar.sunrise)} to {hh(cfg.solar.sunset)}. It is used first and treated as free. Surplus is not exported.</li>
              <li>Grid energy is load minus solar used. Energy cost is grid kWh x PKR {cfg.tariff.peakRate} in the {peakLabel(cfg)} peak and PKR {cfg.tariff.offPeakRate} at other hours ({cfg.tariff.name}).</li>
              <li>The demand charge is PKR {fmt(cfg.tariff.demandChargePerKw)} per kW of the month's highest grid demand, or {fmt(cfg.tariff.minBillingDemandShare * 100)}% of the {fmt(cfg.site.sanctionedLoadKw)} kW sanctioned load if that is higher. The day's highest hourly grid import stands in for the meter's MDI.</li>
              <li>The optimizer takes one movable machine at a time, biggest first, tries every start time inside its allowed hours, and keeps the cheapest. Fixed machines never move; linked machines move with the machine they follow. It repeats until a full pass gains nothing ({plan.passes} passes here).</li>
              <li>It is a heuristic, not a proven optimum. Source for the rates: {cfg.tariff.source}</li>
            </ol>
            <table className="cmp log">
              <thead><tr><th>Pass</th><th>Machine</th><th>Placements tried</th><th>Result</th></tr></thead>
              <tbody>
                {plan.log.map((l, i) => (
                  <tr key={i}><td>{l.pass}</td><td>{l.machine}</td><td>{l.tried}</td><td>{l.kept ? 'Kept' : `${l.from} to ${l.to}`}</td></tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}
    </div>
  )
}
