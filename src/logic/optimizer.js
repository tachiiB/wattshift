// Schedule optimizer, kept separate from the UI on purpose.
//
// Rule-based coordinate descent over machine start times:
//   1. Start from the factory's current schedule.
//   2. Take one movable machine at a time (largest load first, counting any
//      machines that follow it), try every legal placement of its run blocks
//      inside its allowed window, and keep the placement with the lowest cost.
//   3. Repeat passes until nothing improves by more than PKR 1.
//
// Daily cost scored by the search =
//     grid kWh x that hour's time-of-use rate
//   + the demand charge for the day's peak grid import, spread over the month's
//     operating days (PKR per kW per month / operating days)
//   + a large penalty for any hour above the sanctioned load.
// Solar is used first and has no marginal cost. Machines marked "fixed" never
// move; machines that "follow" another run exactly when it runs.
// This is a transparent heuristic, not a proven global optimum.
import {
  HOURS, scheduleLoads, evaluate, machineOn, machineById, runHours, rangesText, hh,
  tariffByHour, solarByHour, scenarioById, isPeakHourFn, peakLabel, billingDemandKw, fmt,
} from './energyModel.js'

const OVER_SANCTIONED_PENALTY = 500
const MIN_IMPROVEMENT = 1

export function objective(cfg, total, solar, tariff) {
  let cost = 0, peak = 0
  for (const h of HOURS) {
    const g = Math.max(0, total[h] - solar[h])
    cost += g * tariff[h]
    if (g > peak) peak = g
    if (g > cfg.site.sanctionedLoadKw) cost += (g - cfg.site.sanctionedLoadKw) * OVER_SANCTIONED_PENALTY
  }
  return cost + (billingDemandKw(cfg, peak) * cfg.tariff.demandChargePerKw) / cfg.site.operatingDaysPerMonth
}

// All ways to place a machine's blocks in order, without overlap, inside its window.
export function placements(m, current) {
  if (m.flex === 'fixed') return [current]
  const [ws, we] = m.window
  const out = []
  const rec = (i, minStart, starts) => {
    if (i === m.blocks.length) { out.push(starts.slice()); return }
    const len = m.blocks[i]
    for (let s = Math.max(ws, minStart); s + len <= we; s++) {
      starts.push(s)
      rec(i + 1, s + len, starts)
      starts.pop()
    }
  }
  rec(0, ws, [])
  return out
}

const groupKw = (cfg, m) =>
  m.ratedKw + cfg.machines.filter((x) => x.flex === 'follows' && x.follows === m.id).reduce((s, x) => s + x.ratedKw, 0)

export function optimize(cfg, startSchedule, solar, tariff) {
  const schedule = JSON.parse(JSON.stringify(startSchedule))
  const order = cfg.machines.filter((m) => m.flex === 'shift').sort((a, b) => groupKw(cfg, b) - groupKw(cfg, a))
  const score = (s) => objective(cfg, scheduleLoads(cfg, s).total, solar, tariff)
  const log = []
  let passes = 0
  let improved = true
  while (improved && passes < 10) {
    improved = false
    passes += 1
    for (const m of order) {
      const currentObj = score(schedule)
      let best = schedule[m.id], bestObj = currentObj, tried = 0
      for (const p of placements(m, schedule[m.id])) {
        tried += 1
        const o = score({ ...schedule, [m.id]: p })
        if (o < bestObj - 1e-9) { best = p; bestObj = o }
      }
      if (bestObj < currentObj - MIN_IMPROVEMENT) {
        log.push({
          pass: passes, machine: m.id, tried,
          from: rangesText(machineOn(cfg, m, schedule)), to: rangesText(machineOn(cfg, m, { ...schedule, [m.id]: best })),
          gain: currentObj - bestObj,
        })
        schedule[m.id] = best
        improved = true
      } else {
        log.push({ pass: passes, machine: m.id, tried, kept: true })
      }
    }
  }
  return { schedule, passes, log }
}

export function evaluateCurrent(cfg, scenarioId) {
  const sc = scenarioById(cfg, scenarioId)
  const solar = solarByHour(cfg, sc.factor)
  const tariff = tariffByHour(cfg)
  const loads = scheduleLoads(cfg, cfg.currentSchedule)
  return { solar, tariff, loads, eval: evaluate(cfg, loads.total, solar, tariff), schedule: cfg.currentSchedule }
}

// Per-machine marginal figures: how much grid energy would disappear if this machine were off.
function machineMetrics(cfg, m, schedule, solar, tariff) {
  const peak = isPeakHourFn(cfg)
  const gridWith = evaluate(cfg, scheduleLoads(cfg, schedule).total, solar, tariff).gridKwh
  const gridWithout = evaluate(cfg, scheduleLoads(cfg, schedule, m.id).total, solar, tariff).gridKwh
  const on = machineOn(cfg, m, schedule)
  const kwh = on.filter(Boolean).length * m.ratedKw
  const marginalGrid = gridWith - gridWithout
  const peakBandKwh = on.reduce((s, o, h) => s + (o && peak(h) ? m.ratedKw : 0), 0)
  return { on, kwh, marginalGrid, solarCover: kwh ? 1 - marginalGrid / kwh : 0, peakBandKwh }
}

const pct = (x) => `${Math.round(x * 100)}%`

function explain(cfg, m, before, after, changed) {
  const lines = []
  if (m.flex === 'follows') {
    const lead = machineById(cfg, m.follows)
    lines.push(changed
      ? `Moves together with ${lead.name} (${lead.role}), because it runs whenever that machine runs.`
      : `Stays as it is, because ${lead.name} (${lead.role}) stays as it is and this machine runs with it.`)
  } else if (m.flex === 'fixed') {
    lines.push('Marked as fixed time in Setup, so the plan does not move it.')
    return lines
  } else if (!changed) {
    lines.push(`No cheaper placement exists inside its allowed window (${hh(m.window[0])} to ${hh(m.window[1])}) once the other machines are moved, so it stays as scheduled.`)
    return lines
  }
  if (!changed) return lines
  if (after.solarCover - before.solarCover >= 0.05) {
    lines.push(`Runs in hours with more solar: solar now covers ${pct(after.solarCover)} of its energy, up from ${pct(before.solarCover)}, which cuts grid use by ${fmt(before.marginalGrid - after.marginalGrid, 1)} kWh a day.`)
  } else if (before.marginalGrid - after.marginalGrid > 0.5) {
    lines.push(`Cuts the grid energy this machine needs by ${fmt(before.marginalGrid - after.marginalGrid, 1)} kWh a day.`)
  }
  if (before.peakBandKwh - after.peakBandKwh > 0.5) {
    lines.push(`Takes ${fmt(before.peakBandKwh - after.peakBandKwh)} kWh out of the ${peakLabel(cfg)} peak tariff (PKR ${cfg.tariff.peakRate} instead of PKR ${cfg.tariff.offPeakRate} per kWh).`)
  }
  if (lines.length === (m.flex === 'follows' ? 1 : 0)) lines.push('Small gain from fitting around the other machines\' new times, which lowers the site\'s peak demand.')
  return lines
}

export function buildPlan(cfg, scenarioId) {
  const sc = scenarioById(cfg, scenarioId)
  const solar = solarByHour(cfg, sc.factor)
  const tariff = tariffByHour(cfg)
  const currentSchedule = cfg.currentSchedule

  const { schedule: optimizedSchedule, passes, log } = optimize(cfg, currentSchedule, solar, tariff)

  const curLoads = scheduleLoads(cfg, currentSchedule)
  const optLoads = scheduleLoads(cfg, optimizedSchedule)
  const cur = evaluate(cfg, curLoads.total, solar, tariff)
  const opt = evaluate(cfg, optLoads.total, solar, tariff)

  const dailyEnergySaving = cur.cost - opt.cost
  const monthlyEnergySaving = cur.energyCostMonth - opt.energyCostMonth
  const monthlyDemandSaving = cur.demandChargeMonth - opt.demandChargeMonth
  const monthlySaving = monthlyEnergySaving + monthlyDemandSaving
  const savingsPct = cur.monthlyBill ? (monthlySaving / cur.monthlyBill) * 100 : 0

  const perMachine = cfg.machines.map((m) => {
    const before = machineMetrics(cfg, m, currentSchedule, solar, tariff)
    const after = machineMetrics(cfg, m, optimizedSchedule, solar, tariff)
    const changed = JSON.stringify(before.on) !== JSON.stringify(after.on)
    return { machine: m, before, after, changed, lines: explain(cfg, m, before, after, changed) }
  })

  const followers = cfg.machines.filter((m) => m.flex === 'follows')
  const machineKwh = perMachine.reduce((s, p) => s + p.after.kwh, 0)
  const constraints = [
    {
      label: 'Every machine gets the same run hours as today',
      ok: perMachine.every((p) => p.before.on.filter(Boolean).length === p.after.on.filter(Boolean).length && p.after.on.filter(Boolean).length === runHours(cfg, p.machine)),
      detail: `${fmt(machineKwh)} kWh of machine energy in both schedules, so production is unchanged`,
    },
    {
      label: 'Every movable machine stays inside its allowed hours',
      ok: perMachine.every((p) => p.machine.flex !== 'shift' || p.after.on.every((o, h) => !o || (h >= p.machine.window[0] && h < p.machine.window[1]))),
      detail: 'Allowed hours come from Setup (shift times, staff, storage)',
    },
    ...(followers.length
      ? [{
          label: followers.map((f) => `${f.role} runs whenever ${machineById(cfg, f.follows)?.role || f.follows} runs`).join('; '),
          ok: followers.every((f) => JSON.stringify(machineOn(cfg, f, optimizedSchedule)) === JSON.stringify(machineOn(cfg, machineById(cfg, f.follows), optimizedSchedule))),
          detail: 'Linked machines are moved together, never apart',
        }]
      : []),
    {
      label: `Grid import stays within the ${fmt(cfg.site.sanctionedLoadKw)} kW sanctioned load`,
      ok: opt.overSanctionedHours === 0,
      detail: `Peak grid import ${fmt(opt.peakGridKw, 1)} kW at ${hh(opt.peakGridHour)} (today: ${fmt(cur.peakGridKw, 1)} kW at ${hh(cur.peakGridHour)})`,
    },
  ]

  return {
    scenario: sc, solar, tariff, passes, log,
    current: { schedule: currentSchedule, loads: curLoads, eval: cur },
    optimized: { schedule: optimizedSchedule, loads: optLoads, eval: opt },
    dailyEnergySaving, monthlyEnergySaving, monthlyDemandSaving, monthlySaving, savingsPct,
    perMachine, constraints,
    changedCount: perMachine.filter((p) => p.changed).length,
  }
}
