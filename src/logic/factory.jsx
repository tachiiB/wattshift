// The factory being modelled. Starts as the sample in src/data/sample.json and
// can be replaced from the Setup screen; the browser keeps it between visits.
import { createContext, useContext, useEffect, useState } from 'react'
import sample from '../data/sample.json'

const KEY = 'wattshift-factory-v2'
const Ctx = createContext(null)

export const sampleFactory = () => JSON.parse(JSON.stringify(sample))

function load() {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) {
      const cfg = JSON.parse(raw)
      if (validateFactory(cfg).length === 0) return cfg
    }
  } catch { /* fall back to the sample */ }
  return sampleFactory()
}

export function FactoryProvider({ children }) {
  const [cfg, setCfg] = useState(load)
  useEffect(() => {
    try { localStorage.setItem(KEY, JSON.stringify(cfg)) } catch { /* storage may be blocked */ }
  }, [cfg])
  const isSample = JSON.stringify({ ...cfg, tariff: { ...cfg.tariff, season: sample.tariff.season } }) === JSON.stringify(sample)
  return <Ctx.Provider value={{ cfg, setCfg, isSample, reset: () => setCfg(sampleFactory()) }}>{children}</Ctx.Provider>
}

export const useFactory = () => useContext(Ctx)

const isNum = (x) => typeof x === 'number' && Number.isFinite(x)
const isHour = (x) => Number.isInteger(x) && x >= 0 && x <= 24

// Returns a list of problems in plain words; an empty list means the factory can be modelled.
export function validateFactory(cfg) {
  const errs = []
  if (!cfg || !Array.isArray(cfg.machines)) return ['No machines defined.']
  const { site, tariff, solar } = cfg
  if (!site || !isNum(site.sanctionedLoadKw) || site.sanctionedLoadKw <= 0) errs.push('Sanctioned load must be a positive number.')
  if (!site || !isNum(site.auxLoadKw) || site.auxLoadKw < 0) errs.push('Other site load must be zero or more.')
  if (!site || !Number.isInteger(site.operatingDaysPerMonth) || site.operatingDaysPerMonth < 1 || site.operatingDaysPerMonth > 31) errs.push('Operating days must be a whole number from 1 to 31.')
  if (!tariff || !isNum(tariff.peakRate) || !isNum(tariff.offPeakRate) || !isNum(tariff.demandChargePerKw)) errs.push('Tariff rates must be numbers.')
  if (tariff && tariff.peakWindows) {
    Object.entries(tariff.peakWindows).forEach(([season, w]) => {
      if (!Array.isArray(w) || !isHour(w[0]) || !isHour(w[1]) || w[0] >= w[1]) errs.push(`The ${season} peak hours must start before they end, within 00 to 24.`)
    })
  }
  if (!solar || !isNum(solar.capacityKw) || solar.capacityKw < 0) errs.push('Solar capacity must be zero or more.')
  if (cfg.machines.length === 0) errs.push('Add at least one machine.')
  const ids = new Set(cfg.machines.map((m) => m.id))
  cfg.machines.forEach((m) => {
    const who = `${m.name || m.id} (${m.role || 'machine'})`
    if (!isNum(m.ratedKw) || m.ratedKw <= 0) errs.push(`${who}: power must be more than 0 kW.`)
    if (m.flex === 'follows') {
      const lead = cfg.machines.find((x) => x.id === m.follows)
      if (!lead) errs.push(`${who}: choose which machine it runs with.`)
      else if (lead.flex === 'follows') errs.push(`${who}: it must follow a machine that has its own schedule.`)
      return
    }
    const blocks = m.blocks || []
    if (!blocks.length || blocks.some((b) => !Number.isInteger(b) || b < 1)) {
      errs.push(`${who}: run hours must be whole hours, for example 6, or 2+2 for two runs.`)
      return
    }
    const total = blocks.reduce((a, b) => a + b, 0)
    if (total > 24) errs.push(`${who}: more than 24 run hours a day.`)
    const w = m.window || []
    if (!isHour(w[0]) || !isHour(w[1]) || w[0] >= w[1]) errs.push(`${who}: allowed hours must start before they end.`)
    else if (m.flex === 'shift' && total > w[1] - w[0]) errs.push(`${who}: ${total} run hours do not fit between ${w[0]}:00 and ${w[1]}:00.`)
    const starts = cfg.currentSchedule?.[m.id]
    if (!Array.isArray(starts) || starts.length !== blocks.length) {
      errs.push(`${who}: give one start time for each run (${blocks.length}).`)
    } else {
      let prevEnd = -1
      starts.forEach((s, i) => {
        if (!Number.isInteger(s) || s < 0 || s + blocks[i] > 24) errs.push(`${who}: run ${i + 1} must start and finish within the day.`)
        else if (s < prevEnd) errs.push(`${who}: runs overlap or are out of order.`)
        else prevEnd = s + blocks[i]
      })
    }
  })
  if (ids.size !== cfg.machines.length) errs.push('Two machines share the same id.')
  return errs
}
