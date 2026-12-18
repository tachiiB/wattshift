// Simulated sensor stream. One real second equals one simulated minute.
// All readings are generated here; nothing is read from real equipment.
import { useEffect, useRef, useState } from 'react'
import { scheduleLoads } from './energyModel.js'

const HIST = 60
const clock = (t) => `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
export const simClock = clock

// Energy each machine has already used today at the simulated start time (from the current schedule).
function startingEnergy(cfg) {
  const now = cfg.meta.nowHour
  const loads = scheduleLoads(cfg, cfg.currentSchedule)
  const e = {}
  cfg.machines.forEach((m) => (e[m.id] = loads.byMachine[m.id].slice(0, now).reduce((a, b) => a + b, 0)))
  return e
}

function initial(cfg) {
  const now = cfg.meta.nowHour
  const e = startingEnergy(cfg)
  const loads = scheduleLoads(cfg, cfg.currentSchedule)
  const m = {}
  cfg.machines.forEach((mc) => {
    const running = loads.byMachine[mc.id][now] > 0
    const p = running ? mc.ratedKw : mc.standbyKw
    m[mc.id] = { on: running, power: p, energy: e[mc.id], hist: [], status: running ? 'normal' : 'idle', phase: Math.random() * 6 }
  })
  return { t: now * 60, machines: m, alerts: [], fault: false, faultLevel: 0, paused: false, tick: 0 }
}

function classify(mc, st) {
  if (!st.on) return 'idle'
  const [lo, hi] = mc.expectedRange
  if (st.power > hi) return 'above'
  if (st.power < lo) return 'below'
  return 'normal'
}

// The fault button affects the first air compressor, or else the largest machine.
export const faultMachineId = (cfg) =>
  (cfg.machines.find((m) => /compressor/i.test(m.role)) || [...cfg.machines].sort((a, b) => b.ratedKw - a.ratedKw)[0]).id

function advance(cfg, s) {
  const faultId = faultMachineId(cfg)
  const t = s.t + 1
  const tick = s.tick + 1
  const faultLevel = s.fault ? Math.min(1, s.faultLevel + 0.12) : Math.max(0, s.faultLevel - 0.25)
  const next = { ...s, t, tick, faultLevel, machines: {}, alerts: s.alerts.slice() }
  cfg.machines.forEach((mc) => {
    const st = s.machines[mc.id]
    let target
    if (st.on) {
      const wobble = 0.035 * Math.sin(t / 6 + st.phase) + (Math.random() - 0.5) * 0.04
      target = mc.ratedKw * (1 + wobble)
      if (mc.id === faultId) target *= 1 + 0.32 * faultLevel
    } else {
      target = mc.standbyKw * (1 + (Math.random() - 0.5) * 0.2)
    }
    const power = st.power + 0.55 * (target - st.power)
    const upd = { ...st, power, energy: st.energy + power / 60 }
    upd.hist = [...st.hist, { t: clock(t), p: +power.toFixed(2) }].slice(-HIST)
    upd.status = classify(mc, upd)
    const wasAbove = st.status === 'above'
    const isAbove = upd.status === 'above'
    if (isAbove && !wasAbove) {
      next.alerts.unshift({
        key: `${mc.id}-${t}`, machine: mc.id, name: `${mc.name} (${mc.role})`, at: clock(t), open: true,
        text: `Drew ${power.toFixed(2)} kW, above the demo range of ${mc.expectedRange[0]} to ${mc.expectedRange[1]} kW.`,
      })
    }
    if (!isAbove && wasAbove) {
      const a = next.alerts.find((x) => x.machine === mc.id && x.open)
      if (a) {
        const i = next.alerts.indexOf(a)
        next.alerts[i] = { ...a, open: false, clearedAt: clock(t) }
      }
    }
    next.machines[mc.id] = upd
  })
  next.alerts = next.alerts.slice(0, 10)
  return next
}

export function useLiveSim(cfg) {
  const ref = useRef(null)
  const cfgRef = useRef(cfg)
  if (!ref.current) ref.current = initial(cfg)
  const [snap, setSnap] = useState(ref.current)

  // Restart the simulation when the factory changes, keeping the clock running.
  useEffect(() => {
    if (cfgRef.current === cfg) return
    cfgRef.current = cfg
    ref.current = initial(cfg)
    setSnap(ref.current)
  }, [cfg])

  useEffect(() => {
    const id = setInterval(() => {
      if (ref.current.paused) return
      ref.current = advance(cfgRef.current, ref.current)
      setSnap(ref.current)
    }, 1000)
    return () => clearInterval(id)
  }, [])

  const update = (fn) => {
    ref.current = fn(ref.current)
    setSnap(ref.current)
  }
  return {
    sim: snap,
    toggleFault: () => update((s) => ({ ...s, fault: !s.fault })),
    togglePause: () => update((s) => ({ ...s, paused: !s.paused })),
    toggleMachine: (id) =>
      update((s) => ({ ...s, machines: { ...s.machines, [id]: { ...s.machines[id], on: !s.machines[id].on } } })),
    reset: () => { ref.current = initial(cfgRef.current); setSnap(ref.current) },
  }
}
