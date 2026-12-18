"""Python reference of the WattShift optimizer.

Same rules as src/logic/energyModel.js and src/logic/optimizer.js, and the same
input file (src/data/sample.json), so the two can be compared. Run:

    python python/optimizer.py                    # partly cloudy, season from the JSON
    python python/optimizer.py clear summer       # scenario id, season
"""
import json
import math
import sys
from pathlib import Path

CFG = json.loads((Path(__file__).resolve().parent.parent / "src/data/sample.json").read_text())
HOURS = range(24)
OVER_SANCTIONED_PENALTY = 500
MIN_GAIN = 1


def peak_window():
    return CFG["tariff"]["peakWindows"][CFG["tariff"]["season"]]


def is_peak(h):
    s, e = peak_window()
    return s <= h < e


def tariff_by_hour():
    t = CFG["tariff"]
    return [t["peakRate"] if is_peak(h) else t["offPeakRate"] for h in HOURS]


def solar_by_hour(factor):
    s = CFG["solar"]
    out = []
    for h in HOURS:
        mid = h + 0.5
        if mid < s["sunrise"] or mid > s["sunset"]:
            out.append(0.0)
        else:
            out.append(s["capacityKw"] * factor * math.sin(math.pi * (mid - s["sunrise"]) / (s["sunset"] - s["sunrise"])))
    return out


def machine(mid):
    return next(m for m in CFG["machines"] if m["id"] == mid)


def machine_on(m, schedule):
    if m["flex"] == "follows":
        return machine_on(machine(m["follows"]), schedule)
    on = [False] * 24
    for length, start in zip(m["blocks"], schedule[m["id"]]):
        for h in range(max(start, 0), min(start + length, 24)):
            on[h] = True
    return on


def site_load(schedule, exclude=None):
    total = [float(CFG["site"]["auxLoadKw"])] * 24
    for m in CFG["machines"]:
        if m["id"] == exclude:
            continue
        for h, o in enumerate(machine_on(m, schedule)):
            if o:
                total[h] += m["ratedKw"]
    return total


def billing_demand(peak_kw):
    return max(peak_kw, CFG["tariff"]["minBillingDemandShare"] * CFG["site"]["sanctionedLoadKw"])


def evaluate(total, solar, tariff):
    grid_kwh = solar_kwh = cost = 0.0
    peak_grid = 0.0
    for h in HOURS:
        used = min(total[h], solar[h])
        g = total[h] - used
        grid_kwh += g
        solar_kwh += used
        cost += g * tariff[h]
        peak_grid = max(peak_grid, g)
    days = CFG["site"]["operatingDaysPerMonth"]
    demand = billing_demand(peak_grid) * CFG["tariff"]["demandChargePerKw"]
    return {"gridKwh": grid_kwh, "solarKwh": solar_kwh, "cost": cost, "peakGridKw": peak_grid,
            "demandChargeMonth": demand, "monthlyBill": cost * days + demand}


def objective(total, solar, tariff):
    cost = peak = 0.0
    sanctioned = CFG["site"]["sanctionedLoadKw"]
    for h in HOURS:
        g = max(0.0, total[h] - solar[h])
        cost += g * tariff[h]
        peak = max(peak, g)
        if g > sanctioned:
            cost += (g - sanctioned) * OVER_SANCTIONED_PENALTY
    return cost + billing_demand(peak) * CFG["tariff"]["demandChargePerKw"] / CFG["site"]["operatingDaysPerMonth"]


def placements(m, current):
    if m["flex"] == "fixed":
        return [current]
    ws, we = m["window"]
    out = []

    def rec(i, min_start, starts):
        if i == len(m["blocks"]):
            out.append(list(starts))
            return
        length = m["blocks"][i]
        s = max(ws, min_start)
        while s + length <= we:
            rec(i + 1, s + length, starts + [s])
            s += 1

    rec(0, ws, [])
    return out


def group_kw(m):
    return m["ratedKw"] + sum(x["ratedKw"] for x in CFG["machines"] if x["flex"] == "follows" and x["follows"] == m["id"])


def optimize(start, solar, tariff):
    schedule = {k: list(v) for k, v in start.items()}
    order = sorted((m for m in CFG["machines"] if m["flex"] == "shift"), key=lambda m: -group_kw(m))

    def score(s):
        return objective(site_load(s), solar, tariff)

    improved, passes = True, 0
    while improved and passes < 10:
        improved, passes = False, passes + 1
        for m in order:
            cur = score(schedule)
            best, best_obj = schedule[m["id"]], cur
            for p in placements(m, schedule[m["id"]]):
                o = score({**schedule, m["id"]: p})
                if o < best_obj - 1e-9:
                    best, best_obj = p, o
            if best_obj < cur - MIN_GAIN:
                schedule[m["id"]] = best
                improved = True
    return schedule


def main():
    scenario_id = sys.argv[1] if len(sys.argv) > 1 else CFG["solar"]["defaultScenario"]
    if len(sys.argv) > 2:
        CFG["tariff"]["season"] = sys.argv[2]
    factor = next(s["factor"] for s in CFG["solar"]["scenarios"] if s["id"] == scenario_id)
    solar, tariff = solar_by_hour(factor), tariff_by_hour()
    current = CFG["currentSchedule"]
    best = optimize(current, solar, tariff)
    a, b = evaluate(site_load(current), solar, tariff), evaluate(site_load(best), solar, tariff)
    saving = a["monthlyBill"] - b["monthlyBill"]
    print(json.dumps({
        "scenario": scenario_id,
        "season": CFG["tariff"]["season"],
        "currentSchedule": current,
        "optimizedSchedule": best,
        "dailyEnergyCost": [round(a["cost"], 2), round(b["cost"], 2)],
        "peakGridKw": [round(a["peakGridKw"], 2), round(b["peakGridKw"], 2)],
        "monthlyBill": [round(a["monthlyBill"], 2), round(b["monthlyBill"], 2)],
        "monthlySaving": round(saving, 2),
        "monthlySavingPct": round(saving / a["monthlyBill"] * 100, 2),
    }, indent=2))


if __name__ == "__main__":
    main()
