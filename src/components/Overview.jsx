import { useMemo } from 'react'
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, LineChart, Line, ReferenceArea } from 'recharts'
import { Section, Stat, Legend, tooltipProps, axisProps, COLORS } from './ui.jsx'
import { HOURS, hh, fmt, tariffByHour, solarByHour, scenarioById, scheduleLoads, evaluate, peakWindow, peakLabel } from '../logic/energyModel.js'
import { useFactory } from '../logic/factory.jsx'

const sum = (a) => a.reduce((x, y) => x + y, 0)
const two = (h) => String(h).padStart(2, '0')

export default function Overview({ onNavigate }) {
  const { cfg } = useFactory()
  const d = useMemo(() => {
    const now = cfg.meta.nowHour
    const tariff = tariffByHour(cfg)
    const solar = solarByHour(cfg, scenarioById(cfg, cfg.solar.defaultScenario).factor)
    const loads = scheduleLoads(cfg, cfg.currentSchedule)
    const day = evaluate(cfg, loads.total, solar, tariff)
    const upto = (arr) => arr.slice(0, now)

    const totalKwh = sum(upto(loads.total))
    const gridKwh = sum(upto(day.gridKw))
    const solarKwh = sum(upto(day.solarUsedKw))
    const cost = sum(upto(day.costHour))
    const peakKw = Math.max(...upto(day.gridKw))
    const peakHour = day.gridKw.indexOf(peakKw)
    const peakCost = day.costHour.reduce((s, c, h) => s + (tariff[h] === cfg.tariff.peakRate ? c : 0), 0)

    const machineRows = [
      ...cfg.machines.map((m) => ({ id: m.id, name: m.name, role: m.role, color: m.color, kwh: sum(upto(loads.byMachine[m.id])) })),
      { id: 'AUX', name: 'Rest of site', role: 'Lights, fans, offices', color: '#9aa39e', kwh: cfg.site.auxLoadKw * now },
    ]

    let run = 0
    const hourly = HOURS.map((h) => {
      run += loads.total[h]
      const past = h < now
      return {
        hour: two(h),
        solarA: past ? +day.solarUsedKw[h].toFixed(1) : null,
        gridA: past ? +day.gridKw[h].toFixed(1) : null,
        solarP: past ? null : +day.solarUsedKw[h].toFixed(1),
        gridP: past ? null : +day.gridKw[h].toFixed(1),
        cumA: past ? +run.toFixed(0) : null,
        cumP: h >= now - 1 ? +run.toFixed(0) : null,
      }
    })
    return { now, totalKwh, gridKwh, solarKwh, cost, peakKw, peakHour, peakCost, machineRows, hourly, day }
  }, [cfg])

  const [ps, pe] = peakWindow(cfg)
  const solarShare = d.totalKwh ? d.solarKwh / d.totalKwh : 0
  const maxKwh = Math.max(...d.machineRows.map((m) => m.kwh), 1)

  return (
    <div className="stack-lg">
      <div className="headline-block">
        <p className="headline">
          On today's schedule the plant spends <b>PKR {fmt(d.day.cost)}</b> on grid energy, <b>PKR {fmt(d.peakCost)}</b> of it in the {peakLabel(cfg)} peak. Its <b>{fmt(d.day.peakGridKw, 1)} kW</b> peak at {hh(d.day.peakGridHour)} sets a demand charge of <b>PKR {fmt(d.day.demandChargeMonth)}</b> this month.
        </p>
        <button className="btn primary" onClick={() => onNavigate('optimize')}>See how to cut this bill</button>
      </div>

      <div className="stats">
        <Stat label={`Energy used, 00:00 to ${hh(d.now)}`} value={fmt(d.totalKwh)} unit=" kWh" />
        <Stat label="Grid cost so far" value={fmt(d.cost)} unit=" PKR" sub={`PKR ${cfg.tariff.offPeakRate} off-peak, ${cfg.tariff.peakRate} peak`} />
        <Stat label="From the grid" value={fmt(d.gridKwh)} unit=" kWh" sub={`${fmt((1 - solarShare) * 100)}% of energy used`} />
        <Stat label="From solar" value={fmt(d.solarKwh)} unit=" kWh" sub={`${fmt(solarShare * 100)}% of energy used`} />
        <Stat label="Monthly bill at this pattern" value={fmt(d.day.monthlyBill / 1000)} unit="k PKR" sub={`energy ${fmt(d.day.energyCostMonth / 1000)}k + demand ${fmt(d.day.demandChargeMonth / 1000)}k`} />
      </div>

      <Section
        title="Grid vs solar, hour by hour"
        note={`Power supplied to the plant on a ${scenarioById(cfg, cfg.solar.defaultScenario).label.toLowerCase()} day. Faded bars are the rest of the day if nothing changes. The shaded band is the peak tariff.`}
        right={<Legend items={[[COLORS.solar, 'Solar'], [COLORS.grid, 'Grid'], ['#8a948f', 'Faded = projected', true], ['#f4c9c3', `Peak tariff ${peakLabel(cfg)}`]]} />}
      >
        <div className="chart xl">
          <ResponsiveContainer>
            <BarChart data={d.hourly} margin={{ top: 14, right: 8, left: -14, bottom: 0 }} barCategoryGap={3}>
              <CartesianGrid stroke="#e7eae6" vertical={false} />
              <ReferenceArea x1={two(ps)} x2={two(Math.min(pe, 24) - 1)} fill="#f4c9c3" fillOpacity={0.45} ifOverflow="extendDomain" />
              <XAxis dataKey="hour" {...axisProps} interval={1} />
              <YAxis {...axisProps} unit=" kW" />
              <Tooltip {...tooltipProps} formatter={(v, n) => (v == null ? null : [`${v} kW`, n.replace(/ \(.*\)/, '')])} labelFormatter={(l) => `${l}:00`} />
              <Bar dataKey="solarA" name="Solar" stackId="s" fill={COLORS.solar} />
              <Bar dataKey="gridA" name="Grid" stackId="s" fill={COLORS.grid} />
              <Bar dataKey="solarP" name="Solar (projected)" stackId="s" fill={COLORS.solar} fillOpacity={0.4} />
              <Bar dataKey="gridP" name="Grid (projected)" stackId="s" fill={COLORS.grid} fillOpacity={0.4} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Section>

      <div className="two-col">
        <Section title="Which machines use the energy" note="kWh so far today">
          <ul className="bars">
            {d.machineRows.map((m) => (
              <li key={m.id}>
                <div className="bar-label"><b>{m.name}</b><span>{m.role}</span></div>
                <div className="bar-track"><div className="bar-fill" style={{ width: `${(m.kwh / maxKwh) * 100}%`, background: m.color }} /></div>
                <div className="bar-num">{fmt(m.kwh)} kWh<span>{fmt(d.totalKwh ? (m.kwh / d.totalKwh) * 100 : 0)}%</span></div>
              </li>
            ))}
          </ul>
        </Section>

        <Section title="Energy used through the day" note="Cumulative kWh. Dashed is the projection.">
          <div className="chart">
            <ResponsiveContainer>
              <LineChart data={d.hourly} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                <CartesianGrid stroke="#e7eae6" vertical={false} />
                <XAxis dataKey="hour" {...axisProps} interval={3} />
                <YAxis {...axisProps} />
                <Tooltip {...tooltipProps} formatter={(v) => (v == null ? null : `${v} kWh`)} labelFormatter={(l) => `Up to ${l}:59`} />
                <Line type="monotone" dataKey="cumA" name="So far" stroke={COLORS.ink} strokeWidth={2.5} dot={false} />
                <Line type="monotone" dataKey="cumP" name="Projected" stroke={COLORS.muted} strokeWidth={2} strokeDasharray="5 4" dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Section>
      </div>
    </div>
  )
}
