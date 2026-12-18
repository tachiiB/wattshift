import { useMemo, useState } from 'react'
import { Section } from './ui.jsx'
import { useFactory, validateFactory, sampleFactory } from '../logic/factory.jsx'
import { fmt, hh } from '../logic/energyModel.js'
import { evaluateCurrent } from '../logic/optimizer.js'

const PALETTE = ['#4aa59b', '#c9824f', '#9a92d4', '#5b8fd0', '#d06a8c', '#7da34a', '#b59a3c', '#6b7f8c']
const num = (s) => (String(s).trim() === '' ? NaN : Number(s))
const list = (s) => String(s).split(/[\s,+]+/).filter(Boolean).map(Number)

function toForm(cfg) {
  const t = cfg.tariff
  return {
    siteName: cfg.site.name || '',
    sanctionedLoadKw: String(cfg.site.sanctionedLoadKw),
    auxLoadKw: String(cfg.site.auxLoadKw),
    operatingDaysPerMonth: String(cfg.site.operatingDaysPerMonth),
    solarKw: String(cfg.solar.capacityKw),
    peakRate: String(t.peakRate),
    offPeakRate: String(t.offPeakRate),
    demandChargePerKw: String(t.demandChargePerKw),
    season: t.season,
    winterStart: String(t.peakWindows.winter[0]), winterEnd: String(t.peakWindows.winter[1]),
    summerStart: String(t.peakWindows.summer[0]), summerEnd: String(t.peakWindows.summer[1]),
    billKwh: cfg.bill?.monthlyKwh == null ? '' : String(cfg.bill.monthlyKwh),
    billMdi: cfg.bill?.mdiKw == null ? '' : String(cfg.bill.mdiKw),
    machines: cfg.machines.map((m) => ({
      orig: m,
      id: m.id, name: m.name, role: m.role, note: m.note || '',
      ratedKw: String(m.ratedKw), flex: m.flex, follows: m.follows || '',
      blocks: (m.blocks || []).join('+'),
      winStart: String(m.window?.[0] ?? 0), winEnd: String(m.window?.[1] ?? 24),
      starts: (cfg.currentSchedule[m.id] || []).join(', '),
    })),
  }
}

function fromForm(f, base) {
  const machines = f.machines.map((r) => {
    const kw = num(r.ratedKw)
    const scaled = !r.orig || r.orig.ratedKw !== kw
    const m = {
      ...(r.orig || {}),
      id: r.id, name: r.name.trim() || r.id, role: r.role.trim() || 'Machine', note: r.note.trim(),
      ratedKw: kw, flex: r.flex,
      standbyKw: scaled ? +(kw * 0.03).toFixed(2) : r.orig.standbyKw,
      expectedRange: scaled ? [+(kw * 0.85).toFixed(1), +(kw * 1.1).toFixed(1)] : r.orig.expectedRange,
      color: r.orig?.color || PALETTE[f.machines.indexOf(r) % PALETTE.length],
    }
    if (r.flex === 'follows') {
      m.follows = r.follows
      delete m.blocks; delete m.window
    } else {
      delete m.follows
      m.blocks = list(r.blocks)
      m.window = [num(r.winStart), num(r.winEnd)]
    }
    return m
  })
  const currentSchedule = {}
  f.machines.forEach((r) => { if (r.flex !== 'follows') currentSchedule[r.id] = list(r.starts) })
  return {
    ...base,
    site: { ...base.site, name: f.siteName, sanctionedLoadKw: num(f.sanctionedLoadKw), auxLoadKw: num(f.auxLoadKw), operatingDaysPerMonth: num(f.operatingDaysPerMonth) },
    solar: { ...base.solar, capacityKw: num(f.solarKw) },
    tariff: {
      ...base.tariff,
      peakRate: num(f.peakRate), offPeakRate: num(f.offPeakRate), demandChargePerKw: num(f.demandChargePerKw), season: f.season,
      peakWindows: { winter: [num(f.winterStart), num(f.winterEnd)], summer: [num(f.summerStart), num(f.summerEnd)] },
    },
    bill: { monthlyKwh: f.billKwh === '' ? null : num(f.billKwh), mdiKw: f.billMdi === '' ? null : num(f.billMdi) },
    machines, currentSchedule,
  }
}

function Field({ label, value, onChange, unit, wide, type = 'number', hint }) {
  return (
    <label className={'field' + (wide ? ' wide' : '')}>
      <span>{label}</span>
      <div className="field-in">
        <input type={type} value={value} onChange={(e) => onChange(e.target.value)} />
        {unit && <em>{unit}</em>}
      </div>
      {hint && <small>{hint}</small>}
    </label>
  )
}

export default function Setup() {
  const { cfg, setCfg, isSample } = useFactory()
  const [form, setForm] = useState(() => toForm(cfg))
  const [saved, setSaved] = useState(false)

  const draft = useMemo(() => fromForm(form, cfg), [form, cfg])
  const errors = useMemo(() => validateFactory(draft), [draft])
  const dirty = JSON.stringify(draft) !== JSON.stringify(cfg)

  const set = (k) => (v) => { setForm((f) => ({ ...f, [k]: v })); setSaved(false) }
  const setM = (i, k) => (v) => {
    setForm((f) => ({ ...f, machines: f.machines.map((r, j) => (j === i ? { ...r, [k]: v } : r)) }))
    setSaved(false)
  }
  const addMachine = () => {
    const used = new Set(form.machines.map((m) => m.id))
    const id = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').find((c) => !used.has(c))
    if (!id) return
    setForm((f) => ({
      ...f,
      machines: [...f.machines, { orig: null, id, name: `Machine ${id}`, role: 'New machine', note: '', ratedKw: '10', flex: 'shift', follows: '', blocks: '4', winStart: '8', winEnd: '20', starts: '8' }],
    }))
  }
  const removeMachine = (i) => setForm((f) => {
    const gone = f.machines[i].id
    return { ...f, machines: f.machines.filter((_, j) => j !== i).map((r) => (r.follows === gone ? { ...r, flex: 'shift', follows: '' } : r)) }
  })

  const apply = () => { if (!errors.length) { setCfg(draft); setSaved(true) } }
  const loadSample = () => { const s = sampleFactory(); setCfg(s); setForm(toForm(s)); setSaved(false) }

  // Compare the model with the factory's own bill, when one is entered.
  const check = useMemo(() => {
    if (errors.length) return null
    const ev = evaluateCurrent(draft, draft.solar.defaultScenario).eval
    return { kwh: ev.gridKwh * draft.site.operatingDaysPerMonth, mdi: ev.peakGridKw }
  }, [draft, errors])
  const gap = (model, bill) => (bill ? ((model - bill) / bill) * 100 : null)
  const kwhGap = check && draft.bill.monthlyKwh ? gap(check.kwh, draft.bill.monthlyKwh) : null
  const mdiGap = check && draft.bill.mdiKw ? gap(check.mdi, draft.bill.mdiKw) : null

  return (
    <div className="stack-lg">
      <div className="headline-block">
        <p className="headline">Describe your own factory and every screen recalculates from it. You only need the electricity bill and a list of the big machines.</p>
        <p className="note">{isSample ? 'Showing the sample factory.' : 'Showing your saved factory.'} Changes are kept in this browser only and are not sent anywhere.</p>
      </div>

      <Section title="Site, solar and tariff" note="Tariff values are pre-filled with NEPRA's February 2026 industrial B-2 rates. Check them against the bill.">
        <div className="form-grid">
          <Field label="Site name" type="text" value={form.siteName} onChange={set('siteName')} wide />
          <Field label="Sanctioned load" unit="kW" value={form.sanctionedLoadKw} onChange={set('sanctionedLoadKw')} hint="Printed on the bill" />
          <Field label="Other site load (lights, fans, offices)" unit="kW" value={form.auxLoadKw} onChange={set('auxLoadKw')} hint="Runs all day" />
          <Field label="Operating days a month" value={form.operatingDaysPerMonth} onChange={set('operatingDaysPerMonth')} />
          <Field label="Rooftop solar" unit="kW" value={form.solarKw} onChange={set('solarKw')} hint="0 if none" />
          <Field label="Peak rate" unit="PKR/kWh" value={form.peakRate} onChange={set('peakRate')} />
          <Field label="Off-peak rate" unit="PKR/kWh" value={form.offPeakRate} onChange={set('offPeakRate')} />
          <Field label="Demand (MDI) charge" unit="PKR/kW/month" value={form.demandChargePerKw} onChange={set('demandChargePerKw')} />
          <label className="field">
            <span>Season</span>
            <div className="field-in">
              <select value={form.season} onChange={(e) => set('season')(e.target.value)}>
                <option value="winter">Winter</option>
                <option value="summer">Summer</option>
              </select>
            </div>
          </label>
          <div className="field">
            <span>Winter peak hours</span>
            <div className="field-in pair">
              <input type="number" value={form.winterStart} onChange={(e) => set('winterStart')(e.target.value)} aria-label="Winter peak start hour" />
              <em>to</em>
              <input type="number" value={form.winterEnd} onChange={(e) => set('winterEnd')(e.target.value)} aria-label="Winter peak end hour" />
            </div>
          </div>
          <div className="field">
            <span>Summer peak hours</span>
            <div className="field-in pair">
              <input type="number" value={form.summerStart} onChange={(e) => set('summerStart')(e.target.value)} aria-label="Summer peak start hour" />
              <em>to</em>
              <input type="number" value={form.summerEnd} onChange={(e) => set('summerEnd')(e.target.value)} aria-label="Summer peak end hour" />
            </div>
            <small>Peak hours differ by DISCO. Copy them from the bill.</small>
          </div>
        </div>
      </Section>

      <Section title="Machines" note="List the machines that use the most power. Say honestly whether each one can move: the plan never moves a fixed machine, and moves linked machines together.">
        <div className="mtable-wrap">
          <table className="mtable">
            <thead>
              <tr>
                <th>Name</th><th>What it is</th><th>Power (kW)</th><th>Can its timing change?</th>
                <th>Run hours</th><th>Allowed hours</th><th>Starts today at</th><th>Why (shown in the plan)</th><th />
              </tr>
            </thead>
            <tbody>
              {form.machines.map((r, i) => {
                const others = form.machines.filter((x) => x.id !== r.id && x.flex !== 'follows')
                const follows = r.flex === 'follows'
                return (
                  <tr key={r.id}>
                    <td><input className="nm" value={r.name} onChange={(e) => setM(i, 'name')(e.target.value)} aria-label="Machine name" /></td>
                    <td><input className="rl" value={r.role} onChange={(e) => setM(i, 'role')(e.target.value)} aria-label="Machine type" /></td>
                    <td><input type="number" className="n" value={r.ratedKw} onChange={(e) => setM(i, 'ratedKw')(e.target.value)} aria-label="Power in kW" /></td>
                    <td>
                      <select value={follows ? 'follows:' + r.follows : r.flex} aria-label="Timing flexibility"
                        onChange={(e) => {
                          const v = e.target.value
                          if (v.startsWith('follows:')) { setM(i, 'flex')('follows'); setM(i, 'follows')(v.slice(8)) }
                          else {
                            setM(i, 'flex')(v)
                            if (follows) { setM(i, 'blocks')(r.blocks || '4'); setM(i, 'starts')(r.starts || '8') }
                          }
                        }}>
                        <option value="shift">Can move within allowed hours</option>
                        <option value="fixed">Fixed time, never move</option>
                        {others.map((o) => <option key={o.id} value={'follows:' + o.id}>Runs with {o.name} ({o.role})</option>)}
                      </select>
                    </td>
                    {follows ? (
                      <td colSpan={3} className="muted-cell">Same hours as the machine it runs with</td>
                    ) : (
                      <>
                        <td><input className="s" value={r.blocks} onChange={(e) => setM(i, 'blocks')(e.target.value)} aria-label="Run hours, for example 6 or 2+2" placeholder="6 or 2+2" /></td>
                        <td className="nowrap">
                          <input type="number" className="h" value={r.winStart} onChange={(e) => setM(i, 'winStart')(e.target.value)} aria-label="Earliest hour" disabled={r.flex === 'fixed'} />
                          <span className="to">to</span>
                          <input type="number" className="h" value={r.winEnd} onChange={(e) => setM(i, 'winEnd')(e.target.value)} aria-label="Latest hour" disabled={r.flex === 'fixed'} />
                        </td>
                        <td><input className="s" value={r.starts} onChange={(e) => setM(i, 'starts')(e.target.value)} aria-label="Start hours today, for example 6, 17" placeholder="9 or 6, 17" /></td>
                      </>
                    )}
                    <td><input className="why" value={r.note} onChange={(e) => setM(i, 'note')(e.target.value)} aria-label="Reason" placeholder="e.g. tank stores water" /></td>
                    <td><button className="btn ghost sm" onClick={() => removeMachine(i)} disabled={form.machines.length < 2} aria-label={`Remove ${r.name}`}>Remove</button></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <button className="btn ghost" onClick={addMachine} disabled={form.machines.length >= 8} style={{ marginTop: 12 }}>Add a machine</button>
        <p className="note" style={{ marginTop: 10 }}>Run hours: one number for one run (6), or several for separate runs (2+2). Hours use the 24-hour clock, so 17 means 17:00.</p>
      </Section>

      <Section title="Check the model against your bill" note="Enter last month's figures from the bill. If the model is far off, adjust machine power or hours until it matches.">
        <div className="form-grid">
          <Field label="Units billed last month" unit="kWh" value={form.billKwh} onChange={set('billKwh')} />
          <Field label="MDI on the bill" unit="kW" value={form.billMdi} onChange={set('billMdi')} />
        </div>
        {check && (
          <table className="cmp calib">
            <thead><tr><th /><th>Model ({draft.solar.scenarios.find((s) => s.id === draft.solar.defaultScenario)?.label.toLowerCase()} days)</th><th>Your bill</th><th>Difference</th></tr></thead>
            <tbody>
              <tr><td>Grid units a month</td><td>{fmt(check.kwh)} kWh</td><td>{draft.bill.monthlyKwh ? `${fmt(draft.bill.monthlyKwh)} kWh` : '–'}</td><td className={kwhGap != null && Math.abs(kwhGap) <= 15 ? 'pos' : ''}>{kwhGap == null ? '–' : `${kwhGap > 0 ? '+' : ''}${fmt(kwhGap)}%`}</td></tr>
              <tr><td>Maximum demand</td><td>{fmt(check.mdi, 1)} kW</td><td>{draft.bill.mdiKw ? `${fmt(draft.bill.mdiKw, 1)} kW` : '–'}</td><td className={mdiGap != null && Math.abs(mdiGap) <= 15 ? 'pos' : ''}>{mdiGap == null ? '–' : `${mdiGap > 0 ? '+' : ''}${fmt(mdiGap)}%`}</td></tr>
            </tbody>
          </table>
        )}
      </Section>

      {errors.length > 0 && (
        <div className="error-box" role="alert">
          <b>Fix these before saving:</b>
          <ul>{errors.map((e) => <li key={e}>{e}</li>)}</ul>
        </div>
      )}

      <div className="actions sticky-actions">
        <button className="btn primary big" onClick={apply} disabled={!dirty || errors.length > 0}>Save and recalculate</button>
        <button className="btn ghost" onClick={() => { setForm(toForm(cfg)); setSaved(false) }} disabled={!dirty}>Discard changes</button>
        <button className="btn ghost" onClick={loadSample}>Load the sample factory</button>
        {saved && !dirty && <span className="saved">Saved. Overview, Live and Optimize now use this factory.</span>}
      </div>
      <p className="fineprint">Current schedule times must be inside the day (00 to 24). The sample's peak hours ({hh(17)} to {hh(21)} in winter, {hh(18)} to {hh(22)} in summer) are a starting point, not an official schedule.</p>
    </div>
  )
}
