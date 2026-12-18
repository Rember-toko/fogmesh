# FogMesh: see the fog before you drive into it

**A crowd-sensed fog and smog digital twin of the Delhi–Agra highway corridor, built serverless on AWS.**

Every winter night, families drive home on North Indian expressways through fog banks that appear in minutes and
smog that hangs for days. Weather models see the smog, but they can't see a 3 km fog bank that formed ten minutes ago.
The car that just drove through it can.

FogMesh turns every car into a sensor. One-tap driver reports (and, later, a camera visibility proxy) are fused with live
weather and air-quality feeds into a shared H3 hazard map with confidence scores. Drivers get hazard-specific voice
warnings for the next 12 km and routes scored for **Safety first** or **Health first**. A scenario engine replays
synthetic nights across many random seeds to compare *with* vs *without* FogMesh.

> Live: `https://<your-cloudfront-domain>` · Demo video: `<YouTube link>`

## What you can do
| Screen | For | What it shows |
|---|---|---|
| **Drive** (`/drive`, installable PWA) | the driver | full-screen warning banner + voice, one-tap *Fog / Smog / Clear* reports (with measured tap-to-map latency), route alternatives scored live |
| **Operations** (`/ops`) | highway operator / judge | live H3 map coloured by severity (opacity = confidence), vehicles, REAL/SIM/ENV filters, system health, warning + observation feeds, one-click demo |
| **Scenarios** (`/scenarios`) | planner | knobs → Step Functions fans out N seeds × fleet sizes → with-vs-without charts (mean ± sd) and a replay vs synthetic truth |

## Architecture

```mermaid
flowchart LR
  subgraph Clients
    PWA[Driver PWA]
    OPS[Ops dashboard]
  end
  CF[CloudFront] --> S3[(S3: web app + results)]
  PWA & OPS --> CF
  CF -- /api/* --> APIGW[API Gateway HTTP API]
  APIGW --> API[Lambda: api]
  API -- observations --> SQS[[SQS + DLQ]]
  SQS --> FUSE[Lambda: fuse]
  FUSE --> DDB[(DynamoDB single table, TTL)]
  API <--> DDB
  SCHED[EventBridge Scheduler 15 min] --> FEEDS[Lambda: feeds] --> OM[(Open-Meteo weather + air quality)]
  FEEDS --> DDB
  API -- start --> SFN[Step Functions Map: seeds × fleets]
  SFN --> WORK[Lambda: scenario worker] --> S3
  SFN --> AGG[Lambda: aggregate] --> S3
  API -- async --> DEMO[Lambda: demo pump] --> SQS
  LOC[Amazon Location Service] -. map tiles .-> PWA & OPS
  LOC -. routes, fetched once .-> REPO[(data/routes_raw.json)]
  CW[CloudWatch dashboard, alarms, X-Ray] -.- API & FUSE & FEEDS & SFN
```

| AWS service | Why it's here | Rejected alternative |
|---|---|---|
| CloudFront + S3 (OAC) | One HTTPS origin for the app, `/api/*` and `/results/*`, so no CORS; 2–5 s edge caching on hazard reads | Amplify Hosting (fine, but one more moving part) |
| API Gateway HTTP API | Cheapest managed HTTPS front door; stage throttling (50 rps, burst 100) as a cost cap | REST API (more features we don't need), WebSocket (polling at 3 s is enough for the demo) |
| SQS + DLQ | Decouples ingest from fusion; absorbs bursts; partial-batch retries | Kinesis (overkill, hourly shard cost) |
| Lambda (Node 22, arm64) | All compute is bursty and short | ECS/Fargate (always-on cost) |
| DynamoDB on-demand + TTL | Key-value per H3 cell; TTL deletes positions after 10 min and evidence after 6 h | RDS/Aurora (always-on cost), Timestream |
| EventBridge Scheduler | 15-min feed pulls with retries | cron on a server |
| Step Functions (Map) | Parallel fan-out of seeds × fleet sizes, retries, a visible execution graph | one big Lambda (timeouts, no parallelism) |
| Amazon Location Service | Map tiles (API key restricted to our domain) and real route alternatives (Routes v2) | third-party map vendors (not allowed) |
| CloudWatch + X-Ray | p50/p95 ingest→fused latency (EMF metrics), queue depth, alarms, traces | – |
| AWS Budgets | $40/month budget with 25/50/80/100 % alerts | – |
| *Not used:* SageMaker, Rekognition, Kinesis, WAF, Cognito (yet) | Not needed for the core loop; avoided cost and setup time | |

**Region:** `ap-south-1` (Mumbai), close to the users, with data kept in India.

## How the fusion works (`backend/src/model.ts`)
- **Grid:** H3 resolution 8 (about 0.74 km² per hex). The corridor is 1,550 cells: the three route alternatives plus a one-hex ribbon on each side.
- **Vehicle evidence** is stored per cell and per source as exponentially decayed accumulators, `S = Σ wᵢ·vᵢ·e^(−Δt/τ)` and `W = Σ wᵢ·e^(−Δt/τ)`.
  - The visibility estimate is `S/W`, and the confidence is `1 − e^(−W/1.5)`.
  - Fog uses `τ = 20 min`.
  - Weights: a one-tap report counts 1.0. A camera proxy counts 0.3 by day and **0.1 at night**, because cameras are unreliable in the dark.
- **Environmental readings** are Open-Meteo per sample point, with 27 points about 15 km apart.
  - Regional PM2.5 decays with `τ = 3 h`, because smog is regional and lasts for hours.
  - Model visibility enters the fusion with a low weight (0.35).
- **Read-time fusion** combines whichever sources are selected (REAL, SIM or ENV), so the dashboard filter re-fuses the map instead of just hiding dots.
- **Hazard type** comes from transparent rules, not a validated classifier:
  - **Fog:** visibility index below 0.45.
  - **Smog:** PM2.5 ≥ 121 µg/m³, the Very Poor band of India's AQI.
  - **Mixed:** both of the above, with high humidity or fog-type reports.
  - **Haze:** moderate visibility, or PM2.5 in the 61–120 bands.
- **Routing:** `cost = travel_min + λ₁·visibility_risk_km + λ₂·exposure_index`.
  - Safety first uses λ₁ = 10, λ₂ = 0.5. Health first uses λ₁ = 3, λ₂ = 3. With λ₁ = 10, about 4 km of confirmed severe fog adds roughly 40 minutes, so Safety first avoids a known fog bank even when that road is 15 minutes faster.
  - The exposure index is relative. It is not a health outcome.

## Scenario engine (`backend/src/sim.ts`), SIMULATED
- **Synthetic world:** patchy fog banks that grow, hold and fade (random position, width and density per seed), plus a regional smog field.
- **Simulated cars** drive the Yamuna Expressway and send noisy visibility probes and occasional fog taps.
- **Same code as production:** the run uses the same `fuse()` and `readCell()` as the live pipeline.
- **Two arms per seed:**
  - *With FogMesh:* vehicle reports plus weather models.
  - *Without:* weather models only. The model is assumed to resolve fog only at about 30 km scale, which is a stated design assumption.
- **Metrics,** valid only inside the simulation:
  - Share of fog banks detected, and time to detect.
  - Map error against synthetic truth in fog-affected cells.
  - Unwarned vehicle-minutes at more than 60 km/h in low visibility.
- **Precomputed run:** 20 seeds × {10, 20, 40, 80} cars.

| Cars | Banks detected (with / without) | Median time to detect | Unwarned high-speed low-vis min (with / without) | Map error in fog cells (with / without) |
|---|---|---|---|---|
| 10 | 80 % / 0 % | 27 min | 5.2 / 10.2 | 0.33 / 0.44 |
| 20 | 92 % / 0 % | 20 min | 7.1 / 22.6 | 0.28 / 0.44 |
| 40 | 97 % / 0 % | 15 min | 7.4 / 45.5 | 0.23 / 0.44 |
| 80 | 97 % / 0 % | 10 min | 10.5 / 90.1 | 0.19 / 0.44 |

## Honesty
- Every record is tagged `source = real | sim | env`, and the UI shows the tag everywhere. The live demo's cars are `sim`.
- We make no claims about measured visibility accuracy, pollution concentration or accident reduction. PM2.5 is the CAMS model estimate from Open-Meteo, not a station reading.
- Fog-versus-smog classification is a heuristic, and the UI says so.

## Privacy
- Only each vehicle's **latest** position is kept, with a 10-minute TTL. No trajectories are stored.
- Vehicle IDs are random per browser session.
- Observations are deleted after 6 hours (cell evidence) or 1 hour (activity log).

## Run it
**Prerequisites:** Node 22+, AWS CLI v2 signed in (`aws login`), and an account bootstrapped for CDK in `ap-south-1`.

```bash
npm install
npm test                      # fusion, routing, warnings, simulator (vitest)
npx cdk bootstrap -a "npx tsx infra/bin/app.ts" aws://<account>/ap-south-1   # once
bash scripts/deploy.sh        # build web → cdk deploy → prime feed → print URLs
```

### Local mode (no AWS account needed)
```bash
npm run local                                            # backend on http://localhost:8787
FOGMESH_URL=http://localhost:8787 npm run dev -w web     # UI on http://localhost:5173
```
- The real Lambda handlers run unchanged. Only the AWS services are swapped for in-process stand-ins (`backend/local/fakes.ts`):
  - **DynamoDB:** in-memory, with the same keys, TTLs and conditional writes.
  - **SQS:** drained into the fuse handler in batches of 25.
  - **Step Functions:** Map with concurrency 5, then aggregate.
  - **Lambda async invoke:** runs the demo pump.
  - **S3:** results kept in memory.
- Open-Meteo is still called for real. Set `FOGMESH_OFFLINE=1` to skip it.
- Local mode is for development and as a demo fallback. Latency numbers from it are not AWS numbers.

### Load and latency benchmark
```bash
npx tsx scripts/loadtest.mts https://<cloudfront-domain> --users 20 --seconds 60
```
- Each virtual user is a phone on the Yamuna Expressway: position every 3 s, hazards every 6 s and a report now and then. All traffic is tagged `source=sim`.
- The report gives p50, p95 and p99 per route, then **tap-to-map**: the time from a report being accepted to its cell showing fog in `GET /api/hazards`.
- Clean up afterwards with `POST /api/demo/reset`.

- **Local UI against the deployed API:** `FOGMESH_URL=https://<cloudfront-domain> npm run dev -w web`.
- **Regenerate data:**
  - `bash scripts/fetch-routes.sh` refetches the routes from Amazon Location.
  - `node scripts/build-corridor.mjs` rebuilds the H3 corridor.
  - `npx tsx scripts/precompute.ts` reruns the fallback scenario.
- **Teardown:** `cd infra && npx cdk destroy`. Every data resource uses `RemovalPolicy.DESTROY`.

## Repository layout
```
backend/src/model.ts      fusion, decay, confidence, hazard rules (pure)
backend/src/corridor.ts   corridor geometry + route scoring
backend/src/warnings.ts   hazard-specific warnings ahead of a driver
backend/src/sim.ts        scenario engine + aggregation
backend/src/handlers/     Lambda entry points (api, fuse, feeds, scenario, demo)
backend/local/            local mode: same handlers, in-process AWS stand-ins
infra/                    AWS CDK (TypeScript) stack
web/                      React + MapLibre + deck.gl PWA
scripts/                  data prep, precompute, deploy, load test
```

Submission material: [writeup](docs/submission/writeup.md), [video script](docs/submission/video-script.md), [checklist](docs/submission/checklist.md).

See [CREDITS.md](CREDITS.md) for third-party data, libraries and the AI tools used. Licence: [MIT](LICENSE).
