# End-to-end testing

How each FogMesh flow is checked by hand before a change is pushed: on the local build and against the deployed AWS
API. Run the automated tests first, then the flows below, in Chrome or Edge.

## 0. Setup
```bash
npm install
npm test              # backend unit tests (vitest): all must pass
npm start             # local API on :8787 + web app on :5173 (Navigate needs `aws login`)
npm run start:aws     # or: web app on :5173 against the deployed AWS API
```
- Open http://localhost:5173. The browser console must show no errors on any page.
- Repeat the flows once on a narrow window (or DevTools phone mode) to check the mobile layout.

## 1. Navigate: planning
| Step | Expected |
|---|---|
| Type **Delhi** in *From* and **Agra** in *To*, pick the suggestions | Suggestions appear within about a second; up to three route cards; smog lines on the cards when PM2.5 is high |
| Switch **Safest / Fastest / Cleanest air** | Routes re-rank; the *Recommended* badge and the reason line change to match |
| Clear both boxes; under *Try a trip*, click **Electronic City ↔ Whitefield** | Both boxes fill and routes load; the map frames all routes |
| Deny location, then type a place | Search still returns places in India (no empty list) |
| Pick a place with no road to it | A clear "No driving route found" message, no blank screen |

## 2. Navigate: driving
| Step | Expected |
|---|---|
| **Start** with a typed origin | Simulated drive along the route; next manoeuvre and a "then" step at the top |
| Set **20×** | The car moves faster; spoken directions keep up |
| **Simulate fog reports ahead** | Fog hexes appear ahead; a spoken *Dense fog in …* warning with a safe speed |
| Wait | **Safer route found** with a 10 s countdown; it switches on its own, or stays on **Keep route** |
| Tap **Fog / Smog / Clear** | The report is accepted and shows on the Live map, tagged with its source |
| **Start** from *Your location* (location allowed) | Uses GPS; walking off the route triggers *Rerouting* |
| **End** | Back to the plan screen; speech stops |

## 3. Dashcam
| Step | Expected |
|---|---|
| **Motorway in fog** → **Analyse** | Boxes on vehicles; visibility reads **Poor**; a spoken *Visibility dropping* alert |
| The city sample clip | Visibility stays **Clear**; no false pothole alerts |
| Upload or drag in your own driving video | It plays and is analysed frame by frame at the chosen rate |
| Alert mode **Notifications only** | A system notification, nothing spoken |
| Alert mode **Silent** | Cards only, no sound or notification |

## 4. Live map and What-if
| Step | Expected |
|---|---|
| **Live map**, toggle **REAL / SIM / ENV** | Hexes filter by source; colour by severity, opacity by confidence |
| **Reset** | Simulated fog is cleared |
| **What-if** → run a scenario | The run reaches SUCCEEDED; *with* vs *without* crowd reports charts appear, labelled SIMULATED |

## 5. Before pushing
- `npm test` passes and `npm run build` succeeds.
- The flows above still work against `npm run start:aws` (the deployed API), not only the local one.
- `git status` shows no secrets, `.scratch/` or `cdk-outputs.json`.
