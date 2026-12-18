// Energy model: turns a factory's schedule into hourly loads, splits each hour
// between solar and grid, and prices the grid part with a time-of-use energy
// rate plus a monthly demand (MDI) charge. Pure functions only: every function
// takes the factory config `cfg` (see src/data/sample.json) as input.

export const HOURS = Array.from({ length: 24 }, (_, i) => i)
export const hh = (h) => (h === 24 ? '24:00' : String(h).padStart(2, '0') + ':00')

export const fmt = (n, d = 0) =>
  Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })

// ---------- tariff ----------

export function peakWindow(cfg) {
  return cfg.tariff.peakWindows[cfg.tariff.season] || [17, 21]
}

export function isPeakHourFn(cfg) {
  const [s, e] = peakWindow(cfg)
  return (h) => h >= s && h < e
}

export function tariffByHour(cfg) {
  const peak = isPeakHourFn(cfg)
  return HOURS.map((h) => (peak(h) ? cfg.tariff.peakRate : cfg.tariff.offPeakRate))
}

export const peakLabel = (cfg) => {
  const [s, e] = peakWindow(cfg)
  return `${hh(s)} to ${hh(e)}`
}

// ---------- solar ----------

export function scenarioById(cfg, id) {
  return cfg.solar.scenarios.find((s) => s.id === id) || cfg.solar.scenarios[0]
}

// Half-sine solar curve between sunrise and sunset, scaled by a cloud factor.
export function solarByHour(cfg, factor) {
  const { capacityKw, sunrise, sunset } = cfg.solar
  return HOURS.map((h) => {
    const mid = h + 0.5
    if (mid < sunrise || mid > sunset) return 0
    return capacityKw * factor * Math.sin((Math.PI * (mid - sunrise)) / (sunset - sunrise))
  })
}

// ---------- machines and schedules ----------

export const machineById = (cfg, id) => cfg.machines.find((m) => m.id === id)

// A schedule is { A: [startHour], D: [start1, start2], ... } for machines that
// have their own run blocks. A machine with flex "follows" has no entry: it is
// on exactly when the machine it follows is on.
export function machineOn(cfg, m, schedule) {
  if (m.flex === 'follows') {
    const lead = machineById(cfg, m.follows)
    return lead ? machineOn(cfg, lead, schedule) : Array(24).fill(false)
  }
  const on = Array(24).fill(false)
  const starts = schedule[m.id] || []
  m.blocks.forEach((len, i) => {
    for (let h = starts[i]; h < starts[i] + len && h < 24; h++) if (h >= 0) on[h] = true
  })
  return on
}

export const runHours = (cfg, m) =>
  m.flex === 'follows' ? runHours(cfg, machineById(cfg, m.follows)) : m.blocks.reduce((a, b) => a + b, 0)

export function scheduleLoads(cfg, schedule, exclude = null) {
  const byMachine = {}
  const total = Array(24).fill(cfg.site.auxLoadKw)
  cfg.machines.forEach((m) => {
    if (m.id === exclude) {
      byMachine[m.id] = Array(24).fill(0)
      return
    }
    byMachine[m.id] = machineOn(cfg, m, schedule).map((o) => (o ? m.ratedKw : 0))
    byMachine[m.id].forEach((kw, h) => (total[h] += kw))
  })
  return { total, byMachine }
}

// ---------- evaluation ----------

// The DISCO bills demand on the higher of the month's maximum demand (MDI) and
// a share of the sanctioned load. Here the day's highest hourly grid import
// stands in for the MDI, assuming every operating day looks like this one.
export function billingDemandKw(cfg, peakGridKw) {
  return Math.max(peakGridKw, cfg.tariff.minBillingDemandShare * cfg.site.sanctionedLoadKw)
}

// Solar is used first; anything above the load is curtailed (no export modelled).
export function evaluate(cfg, total, solar, tariff) {
  const peak = isPeakHourFn(cfg)
  const gridKw = [], solarUsedKw = [], curtailedKw = [], costHour = []
  let energy = 0, gridKwh = 0, solarKwh = 0, curtailedKwh = 0, cost = 0
  let peakBandGridKwh = 0, peakGridKw = 0, peakGridHour = 0, peakSiteKw = 0, peakSiteHour = 0
  let overSanctionedHours = 0
  HOURS.forEach((h) => {
    const used = Math.min(total[h], solar[h])
    const g = total[h] - used
    solarUsedKw.push(used)
    gridKw.push(g)
    curtailedKw.push(solar[h] - used)
    costHour.push(g * tariff[h])
    energy += total[h]
    gridKwh += g
    solarKwh += used
    curtailedKwh += solar[h] - used
    cost += g * tariff[h]
    if (peak(h)) peakBandGridKwh += g
    if (g > peakGridKw) { peakGridKw = g; peakGridHour = h }
    if (total[h] > peakSiteKw) { peakSiteKw = total[h]; peakSiteHour = h }
    if (g > cfg.site.sanctionedLoadKw + 1e-9) overSanctionedHours += 1
  })
  const days = cfg.site.operatingDaysPerMonth
  const billDemand = billingDemandKw(cfg, peakGridKw)
  const demandChargeMonth = billDemand * cfg.tariff.demandChargePerKw
  const energyCostMonth = cost * days
  return {
    total, gridKw, solarUsedKw, curtailedKw, costHour,
    energy, gridKwh, solarKwh, curtailedKwh, cost,
    peakBandGridKwh, peakGridKw, peakGridHour, peakSiteKw, peakSiteHour, overSanctionedHours,
    billDemand, demandChargeMonth, energyCostMonth,
    monthlyBill: energyCostMonth + demandChargeMonth,
  }
}

// ---------- text helpers ----------

// Consecutive on-hours collapsed to [start, end) ranges.
export function ranges(on) {
  const out = []
  let s = null
  on.forEach((o, h) => {
    if (o && s === null) s = h
    if (!o && s !== null) { out.push([s, h]); s = null }
  })
  if (s !== null) out.push([s, 24])
  return out
}

export const rangesText = (on) => ranges(on).map(([s, e]) => `${hh(s)} to ${hh(e)}`).join(' and ') || 'not running'
