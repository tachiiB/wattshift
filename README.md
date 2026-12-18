# WattShift Industrial (hackathon prototype)

WattShift tells a factory **when** to run each flexible machine so that it avoids the peak tariff, keeps its maximum demand (MDI) down and uses its own solar first, without changing how much it produces.

Prices use NEPRA's February 2026 industrial B-2 time-of-use rates and demand charge. The sample factory and its machine readings are simulated: nothing connects to real equipment. The **Your factory** screen replaces the sample with a real factory's bill figures and machine list.

## Run it

You need Node 18 or newer.

```
npm install
npm run dev
```

Open the address Vite prints (usually http://localhost:5173). For a production build use `npm run build` and `npm run preview`.

No backend, API keys or paid services are involved. A factory entered on the Your factory screen is saved in the browser only.

## Three-minute demo path

1. **Overview.** The headline says the sample factory spends PKR 7,713 on grid energy today, PKR 4,163 of it in the 17:00 to 21:00 peak, and that its 49 kW peak at 18:00 sets a PKR 61,250 demand charge this month. The shaded band on the chart is the peak tariff.
2. **Live machines.** Press "Simulate air compressor fault". The compressor climbs above its demo range and an alert appears. Clear it to see the alert close.
3. **Optimize.** Press "Generate Optimization Plan". The plan cuts the monthly bill by PKR 74,785 (28.6%): PKR 43,212 from energy and PKR 31,573 from the demand charge. Walk through the timeline, the per-machine reasons and the "Production is protected" checks. Then show **What if a machine cannot move?**: if the production line's shift cannot move, the saving falls to 16.2%. Switch to Overcast to see the saving shrink to 18.8%.
4. **Your factory.** Change a machine to "Fixed time, never move", save and regenerate the plan. Enter last month's units and MDI from a bill to see how close the model is.

## Project layout

```
src/data/sample.json         the sample factory: tariff, solar, machines, today's schedule
src/logic/energyModel.js     hourly load, solar and grid split, energy cost and demand charge
src/logic/optimizer.js       the optimizer and the plan builder
src/logic/factory.jsx        the factory being modelled (sample or user-entered) and its validation
src/logic/liveSim.js         simulated sensor stream and alert rules
src/components/              Overview, LiveMonitoring, Optimization, Setup (Your factory), shared ui
python/optimizer.py          the same optimizer in Python, reading the same JSON
```

The model and optimizer are pure functions with no UI code. The Python file is a reference port. For all six cases (winter and summer, each with clear, partly cloudy and overcast) the two produce the same schedules and the same bills. Run it with `python python/optimizer.py [scenario] [season]`.

## Sample factory

| Machine | Power | Run need | Can it move? | Today |
|---|---|---|---|---|
| A Production line | 12 kW | 10 h in one run | Shift may start 07:00 to 09:00 | 09:00 to 19:00 |
| B Air compressor | 18.5 kW | runs with the line | Only together with A | 09:00 to 19:00 |
| C Packaging unit | 8 kW | 6 h in one run | Any 6 h between 08:00 and 22:00 (staff on site) | 16:00 to 22:00 |
| D Water pump | 7.5 kW | two 2 h runs | Any hour (overhead tanks store water) | 06:00 to 08:00 and 17:00 to 19:00 |

The rest of the site (lights, fans, offices) takes 3 kW all day. Solar capacity is 30 kW. Sanctioned load is 60 kW, which falls in the B-2 range of 25 to 500 kW. The factory operates 26 days a month.

Results by solar forecast and season:

| Season | Forecast | Monthly bill today | Proposed | Saving |
|---|---|---|---|---|
| Winter | Clear | PKR 243,327 | PKR 164,726 | 32.3% |
| Winter | Partly cloudy | PKR 261,779 | PKR 186,994 | 28.6% |
| Winter | Overcast | PKR 318,882 | PKR 258,968 | 18.8% |
| Summer | Clear | PKR 231,939 | PKR 165,728 | 28.5% |
| Summer | Partly cloudy | PKR 250,195 | PKR 187,996 | 24.9% |
| Summer | Overcast | PKR 306,709 | PKR 259,492 | 15.4% |

## How the bill and the plan are calculated

For every hour of the day:

1. Load = rated kW of each machine running that hour, plus the rest-of-site load.
2. Solar = capacity x forecast factor x a half-sine curve between 06:00 and 18:00. It is used first. Surplus is curtailed.
3. Grid energy = load minus solar used. Energy cost = grid kWh x PKR 35.68 in peak hours or PKR 22.83 off-peak.

For the month:

4. Energy cost = daily cost x operating days.
5. Demand charge = PKR 1,250 x billing demand. Billing demand is the higher of the day's highest hourly grid import and 25% of the sanctioned load.

The optimizer starts from today's schedule. It takes one movable machine at a time, biggest first (counting any machine that runs with it), tries every legal start time inside its allowed hours, and keeps the cheapest. Its score is the day's energy cost plus the demand charge spread over the operating days, with a large penalty for any hour above the sanctioned load. Fixed machines never move. Linked machines (the compressor) always move with the machine they follow. It repeats until a full pass gains less than PKR 1.

The "What if a machine cannot move?" table reruns the whole plan once per machine with that machine fixed, which shows how much of the saving depends on each assumption.

This is a heuristic. It is fast and easy to explain, but it is not proven to find the best possible schedule.

## Sources

- **Energy rates.** B-2 peak PKR 35.68/kWh and off-peak PKR 22.83/kWh, from NEPRA's decision of 11 February 2026, notified as SRO 279(I)/2026. Reported by [Dawn](https://www.dawn.com/news/1973828) and [Profit](https://profit.pakistantoday.com.pk/2026/02/17/govt-notifies-cuts-in-industrial-electricity-tariffs-by-up-to-rs4-58-unit-providing-relief-to-businesses).
- **Demand charge.** PKR 1,250 per kW per month, unchanged in that notification ([Geo](https://www.geo.tv/latest/651287-govt-slashes-industrial-power-tariffs-by-around-rs4-per-unit)). The minimum of 25% of sanctioned load follows [IESCO's tariff guide](https://iesco.com.pk/tariff-guide).
- **Peak hours.** 17:00 to 21:00 in winter and 18:00 to 22:00 in summer are a starting point. They differ by DISCO and season, so they are editable on the Your factory screen and should be copied from the bill.

## Assumptions an industrial energy expert should validate

- Machines draw their rated power while running, and a fixed load covers everything else on site.
- The rates exclude taxes, fuel price adjustments, quarterly adjustments and other surcharges. The real bill is higher, and the saving in rupees is higher too, because most of those charges scale with units.
- The day's highest hourly grid import stands in for the meter's MDI, which is usually measured over 15 to 30 minute intervals. Some DISCOs record MDI only during peak hours, in which case the demand saving differs.
- The monthly figures assume every operating day looks like the modelled day.
- Solar output follows a smooth curve scaled by one cloud factor. Real output needs measured or forecast irradiance. Net billing and batteries are not modelled.
- Allowed hours (shift start, packing staff, tank storage) are inputs, not facts. Labour rules, night-shift supervision, startup energy and changeover time are not modelled.
- Monitoring ranges are illustrative demo thresholds. In a real plant, readings would come from clamp-on current sensors or the meter's Modbus output.

## Deploy to GitHub Pages

The app is fully static, so GitHub Pages hosts it for free. The workflow in `.github/workflows/deploy.yml` builds it and publishes it on every push to `main`.

1. Create a GitHub repository and push this folder to the `main` branch.
2. In the repository, open Settings, then Pages, and set Source to GitHub Actions.
3. Open the Actions tab and wait for "Deploy to GitHub Pages" to turn green. The link appears in the run summary and under Settings, Pages.

`vite.config.js` uses a relative base path, so the site works under any repository name.
