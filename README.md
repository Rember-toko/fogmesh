# FogMesh: see the fog before you drive into it

**A crowd-sensed fog and smog digital twin for Bengaluru and the Delhi–Agra highway, built serverless on AWS.**

Every winter night, families drive home on North Indian expressways through fog banks that appear in minutes and
smog that hangs for days. Weather models see the smog, but they can't see a 3 km fog bank that formed ten minutes ago.
The car that just drove through it can.

FogMesh turns every car into a sensor. One-tap driver reports (and, later, a camera visibility proxy) are fused with live
weather and air-quality feeds into a shared H3 hazard map with confidence scores. Drivers get hazard-specific voice
warnings for the next 12 km and routes scored for **Safety first** or **Health first**. A scenario engine replays
synthetic nights across many random seeds to compare *with* vs *without* FogMesh.

Two regions, one switch in the top bar:
- **Bengaluru** (default): small H3 hexes (resolution 9, about 0.1 km², 3,868 cells) across the city, two fixed key trips
  (MG Road ↔ Kempegowda Airport, Electronic City ↔ Whitefield) with 3–4 Amazon Location routes each, and a 5 km warning look-ahead.
  The scripted demo puts lake fog over Bellandur on the Outer Ring Road; the safety pick moves to Koramangala + Old Airport Road.
- **Delhi–Agra**: the highway corridor (resolution 8, about 0.7 km²), four routes, a 12 km look-ahead, and the scenario engine.

> **Live on AWS (Amplify Hosting):** https://main.d1rfgvkfz9rlof.amplifyapp.com · Demo video: `<YouTube link>`

![FogMesh on AWS: simulated cars report a fog bank on Bengaluru's Outer Ring Road, the hazard map fills in, Plan picks the route around it and Drive offers a one-tap switch](docs/media/demo.gif)

*Recorded on the live AWS deployment (map part at 6× speed). Cars, fog and reports in this clip are simulated and labelled SIM.*
<!-- After the YouTube upload, add the clickable thumbnail here:
[![Watch the FogMesh demo (3 min)](docs/media/thumbnail.png)](https://youtu.be/VIDEO_ID) -->
> Same stack through API Gateway directly: https://u3z5npjnab.execute-api.ap-south-1.amazonaws.com
> Labelled backup on Cloudflare's free plan (not the submission): https://fogmesh.shelf-inventory.workers.dev

## What you can do
| Screen | For | What it shows |
|---|---|---|
| **Drive** (`/drive`, installable PWA) | the driver | full-screen warning banner + voice, one-tap *Fog / Smog / Clear* reports (with measured tap-to-map latency), your route with a one-tap switch when a safer one appears (same ranking as Plan) |
| **Plan** (`/routes`) | driver / planner | one-screen routing dashboard: pick a trip and *Avoid fog* or *Avoid smog*; a small-hex fog/smog map, the route to take with a two-sentence plain-language advisory (Amazon Bedrock, or a labelled rule-based summary), every route compared by minutes, fog and smog, and the best time to leave in the next 6 h |
| **Cameras** (`/vision`) | driver / operator | on-device object detection (D-FINE, a DETR-family detector) on switchable example camera feeds (Bengaluru traffic cameras at Hebbal and Banashankari, replayed as a live-camera prototype and labelled SAMPLE FEED), the phone camera or an upload: boxes for vehicles, people, animals and potholes, a synthetic fog slider, and confirmed hazards reported to the map at the camera's position |
| **Live map** (`/ops`) | highway operator / judge | live H3 map (colour = fog, smog or both; stronger = worse, the same legend on every map), vehicles, REAL/SIM/ENV filters, system health, warning + observation feeds, one-click demo |
| **What-if** (`/scenarios`) | planner | knobs → Step Functions fans out N seeds × fleet sizes → with-vs-without charts (mean ± sd) and a replay vs synthetic truth |

## Architecture

```mermaid
flowchart LR
  subgraph Clients
    PWA[Driver PWA]
    OPS[Ops dashboard]
  end
  PWA & OPS --> AMP[Amplify Hosting: web app + rewrites]
  AMP -- /api/* , /results/* --> APIGW[API Gateway HTTP API]
  APIGW -- /api/* --> API[Lambda: api]
  APIGW -- everything else --> STATIC[Lambda: static, gzip] --> S3[(S3: web app + results, private)]
  API -- observations --> SQS[[SQS + DLQ]]
  SQS --> FUSE[Lambda: fuse]
  FUSE --> DDB[(DynamoDB single table, TTL)]
  API <--> DDB
  SCHED[EventBridge Scheduler 30 min] --> FEEDS[Lambda: feeds] --> OM[(Open-Meteo weather + air quality)]
  API -- advisory --> BR[Amazon Bedrock: Claude Haiku, Converse]
  FEEDS --> DDB
  API -- start --> SFN[Step Functions Map: seeds × fleets]
  SFN --> WORK[Lambda: scenario worker] --> S3
  SFN --> AGG[Lambda: aggregate] --> S3
  API -- async --> DEMO[Lambda: demo pump] --> SQS
  LOC[Amazon Location Service] -. map tiles .-> PWA & OPS
  LOC -. routes, fetched once .-> REPO[(data/routes_raw.json)]
  CW[CloudWatch Logs + EMF metrics, X-Ray] -.- API & FUSE & FEEDS & SFN
```

| AWS service | Why it's here | Rejected alternative |
|---|---|---|
| API Gateway HTTP API | The single HTTPS front door: `/api/*` to the API Lambda, every other path to a small static Lambda that gzips files from a private S3 bucket. One origin, so no CORS. Stage throttling (50 rps, burst 100) doubles as a cost cap | REST API (more features we don't need), WebSocket (polling at 3 s is enough for the demo) |
| S3 (private) | Web app build and scenario results (`/results/*`, 14-day lifecycle) | public website bucket (no HTTPS) |
| SQS + DLQ | Decouples ingest from fusion; absorbs bursts; partial-batch retries | Kinesis (overkill, hourly shard cost) |
| Lambda (Node 22, arm64) | All compute is bursty and short | ECS/Fargate (always-on cost) |
| DynamoDB on-demand + TTL | Key-value per H3 cell; TTL deletes positions after 10 min and evidence after 6 h | RDS/Aurora (always-on cost), Timestream |
| EventBridge Scheduler | Feed pulls every 30 min with retries (56 weather/air points stay inside Open-Meteo's free daily quota) | cron on a server |
| Amplify Hosting | Serves the web app (manual zip deployment from `scripts/deploy.sh`, no Git build needed), rewrites `/api/*` to API Gateway, sets the COOP/COEP headers the in-browser detector needs | S3 website (no HTTPS), CloudFront (not enabled on our account) |
| Amazon Bedrock (Converse, Claude Haiku via the `in.` inference profile) | Turns the optimiser's numbers into a two-sentence advisory. Only the computed facts are sent, the prompt forbids new numbers, answers are cached for 10 min per situation, and any failure falls back to a rule-based text that is labelled as such | free-text generation in the browser |
| Step Functions (Map) | Parallel fan-out of seeds × fleet sizes, retries, a visible execution graph | one big Lambda (timeouts, no parallelism) |
| Amazon Location Service | Map tiles (API key restricted to our domain) and real route alternatives (Routes v2) | third-party map vendors (not allowed) |
| CloudWatch + X-Ray | Logs with EMF metrics (p50/p95 ingest→fused latency, warnings, feed health), traces. Alarms and the `FogMesh` dashboard are deployed automatically once the account's CloudWatch API is enabled | – |
| AWS Budgets | $40/month budget with 25/50/80/100 % alerts | – |
| *Not used:* SageMaker, Rekognition, Kinesis, WAF, Cognito (yet) | Not needed for the core loop; avoided cost and setup time | |

**Region:** `ap-south-1` (Mumbai), close to the users, with data kept in India.

## How the fusion works (`backend/src/model.ts`)
- **Grid:** H3 resolution 8 (about 0.74 km² per hex). The corridor is 2,309 cells: the four route alternatives plus a one-hex ribbon on each side.
- **Vehicle evidence** is stored per cell and per source as exponentially decayed accumulators, `S = Σ wᵢ·vᵢ·e^(−Δt/τ)` and `W = Σ wᵢ·e^(−Δt/τ)`.
  - The visibility estimate is `S/W`, and the confidence is `1 − e^(−W/1.5)`.
  - Fog uses `τ = 20 min`.
  - Weights: a one-tap report counts 1.0. A camera proxy counts 0.3 by day and **0.1 at night**, because cameras are unreliable in the dark.
- **Environmental readings** are Open-Meteo per sample point, with 40 points about 15 km apart, plus an 8-hour hourly forecast per point for the route optimiser.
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

## Route optimiser (`backend/src/optimiser.ts`)
For each of the four routes and each departure time from now to +6 h, the optimiser walks the route cell by cell and
looks up the forecast **at the hour the car would reach that cell**:
- **Fog risk per cell** = max(forecast visibility risk, 0.8 × fog-formation likelihood). Fog formation combines a small
  dew-point spread, high humidity, calm wind and night-time (19:00–09:00 IST), so it can flag fog before visibility drops.
- **Live crowd risk** from the fused hazard map, decayed with time to arrival (e^(−minutes/20)): a fog bank reported now
  matters for a car arriving in 10 minutes, much less for one arriving in 2 hours.
- **Cost** = expected minutes (slowed to 45 km/h in risky stretches) + λ₁ × risk-km + λ₂ × PM2.5 exposure + road hazards
  from the Vision page. *Safety first* weights fog (λ₁ 10, λ₂ 0.5); *Health first* weights smog (λ₁ 3, λ₂ 3).
- The best route and best departure are recomputed on every request (the page refreshes every 30 s). When the
  recommendation changes it is logged with the reason, shown, and optionally spoken.

The scoring is a transparent heuristic, not a trained model. Every metric is shown so a driver can disagree with it.

## On-device vision (`web/src/vision/`)
- **Models:** [D-FINE](https://github.com/Peterande/D-FINE) nano (Apache-2.0), a real-time DETR-family detector,
  exported to ONNX: the COCO model for road users, and a pothole model fine-tuned by us (`ml/pothole/train.py`).
- **Runtime:** ONNX Runtime Web in a Web Worker. It benchmarks WebGPU and multi-threaded WASM on the device and keeps
  the faster one. The page is cross-origin isolated (COOP/COEP headers) so WASM can use threads. No frame leaves the device.
- **Speed** (laptop, Edge, integrated GPU, 512 px "Balanced"): about 220 ms per frame, 4–5 fps. "Fast" (416 px) is quicker; "Sharp" (640 px) is more accurate.
- **Hazards:** potholes, animals and people inside the driving-path wedge must persist for 3 frames before an alert.
  With *Report to hazard map* on, confirmed hazards are posted to `POST /api/road-hazards` (6-hour TTL), shown on
  Operations and Routes, and counted by the optimiser. Reports are `real` only from the live camera with GPS; sample clips report `sim`.
- **WebGPU fixes:** `ml/tools/webgpu_fix.py` rewrites two ops that ONNX Runtime's WebGPU backend rejects (MaxPool
  `ceil_mode` and a 1-D MatMul), checked against the original model (max output difference 5e-6).

**Pothole model** (fine-tuned D-FINE nano, 40 epochs on an RTX 3050 laptop GPU, 600 train / 65 held-out images from
the MakeML Potholes dataset, synthetic fog augmentation):

| Held-out set (66 images) | mAP50 | mAP50-95 |
|---|---|---|
| Clear | 0.79 | 0.54 |
| Synthetic fog, light (0.3) | 0.79 | 0.53 |
| Synthetic fog, heavy (0.5) | 0.76 | 0.51 |

Scored on the exported ONNX file with the browser's own preprocessing (`ml/pothole/eval_onnx.py`, matching PyTorch within 0.002).
Full numbers: [`ml/pothole/results.json`](ml/pothole/results.json). Synthetic fog only, not yet tested on real foggy roads.

Reproduce: download the Kaggle dataset, then `DATA=<dir> EPOCHS=40 BATCH=4 py ml/pothole/train.py` (about 47 min on a 4 GB laptop GPU),
`py ml/tools/webgpu_fix.py ml/pothole/out/pothole.onnx web/public/models/pothole-dfine-n.onnx`, and check it with
`DATA=<dir> py ml/pothole/eval_onnx.py web/public/models/pothole-dfine-n.onnx`.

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
**Prerequisites:** Node 22+ and AWS CLI v2 signed in (`aws login`). No `cdk bootstrap` is needed: the stack uses CDK's `CliCredentialsStackSynthesizer`, and `deploy.sh` creates a private asset bucket on first run (so it also works on new accounts where SSM is not yet enabled).

```bash
npm install
npm test                      # fusion, routing, warnings, simulator (vitest)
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
  - **Step Functions:** Map with concurrency 3, then aggregate.
  - **Lambda async invoke:** runs the demo pump.
  - **S3:** results kept in memory.
- Open-Meteo is still called for real. Set `FOGMESH_OFFLINE=1` to skip it.
- Local mode is for development and as a demo fallback. Latency numbers from it are not AWS numbers.

### Backup deployment on Cloudflare (free plan)
In case the AWS account is not fully active on demo day, the same app also runs on Cloudflare's free plan:
https://fogmesh.shelf-inventory.workers.dev
```bash
cd cloudflare && npm run deploy     # builds web/, then wrangler deploy
```
- The web build is served as static assets. `/api/*` goes to one SQLite-backed **Durable Object** (`cloudflare/src/twin.ts`)
  that runs the **same Lambda handlers** with the local-mode stand-ins, persisting the table to Durable Object storage.
- A Workers cron pulls Open-Meteo every 15 minutes. Scenarios run in Durable Object alarms, two runs per alarm.
- The map falls back to OpenFreeMap tiles (no Amazon Location key), and the routes are still the Amazon Location ones in `data/`.
- **The AWS deployment is the submission.** The hackathon requires AWS hosting, so this mirror exists only as a fallback and is labelled as such.

### Load and latency benchmark
```bash
npx tsx scripts/loadtest.mts <SiteUrl> --users 20 --seconds 60
```
- Each virtual user is a phone on the Yamuna Expressway: position every 3 s, hazards every 6 s and a report now and then. All traffic is tagged `source=sim`.
- The report gives p50, p95 and p99 per route, then **tap-to-map**: the time from a report being accepted to its cell showing fog in `GET /api/hazards`.
- Clean up afterwards with `POST /api/demo/reset`.

**Benchmarks** (deployed stack in `ap-south-1`, 19 Dec 2026, client in India, 20 users × 30 s, all traffic `source=sim`):

| Route | Requests | Errors | p50 | p95 | p99 |
|---|---|---|---|---|---|
| POST /api/position | 183 | 0 | 136 ms | 240 ms | 355 ms |
| GET /api/hazards | 100 | 0 | 120 ms | 357 ms | 556 ms |
| POST /api/observations | 40 | 0 | 84 ms | 162 ms | 264 ms |

Tap-to-map (report accepted → visible in `GET /api/hazards`, through SQS → fuse Lambda → DynamoDB): **10/10, p50 216 ms, max 278 ms**. Client-measured round trips, so they include network time.

- **Local UI against the deployed API:** `FOGMESH_URL=<SiteUrl> npm run dev -w web`.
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
backend/src/handlers/     Lambda entry points (api, fuse, feeds, scenario, demo, static)
backend/src/optimiser.ts  departure-time route optimiser (pure)
backend/local/            local mode: same handlers, in-process AWS stand-ins
cloudflare/               backup deployment: Worker + Durable Object running the same handlers
ml/                       pothole fine-tuning + ONNX WebGPU fixes
web/src/vision/           on-device detector (ONNX Runtime Web worker)
infra/                    AWS CDK (TypeScript) stack
web/                      React + MapLibre + deck.gl PWA
scripts/                  data prep, precompute, deploy, load test
```

Submission material: [writeup](docs/submission/writeup.md), [video script](docs/submission/video-script.md), [checklist](docs/submission/checklist.md).

## Efficiency
The live city map stays live while moving about 99% less data than naive polling (39.8 KB instead of 2,982 KB for 20
polls during the Bengaluru demo). It does this with a two-layer map (static weather prior and live crowd layer),
conditional GETs whose ETag ignores the clock, gzip, a shared one-second DynamoDB snapshot per warm Lambda, adaptive
polling, and a Bedrock advisory cached per *situation* rather than per user. Details, numbers and the benchmark script
are in [docs/EFFICIENCY.md](docs/EFFICIENCY.md). The runbook and deployment log are in [docs/OPERATIONS.md](docs/OPERATIONS.md).

## Team
| Member | GitHub | Role |
|---|---|---|
| Varun Ganekal | [@Rember-toko](https://github.com/Rember-toko) | Idea, architecture, AWS deployment (account, CDK stack, Amplify, Location, Bedrock), data and route sourcing, product and UI decisions, writeup and demo |
| Salman Zaheer | [@salmanzaheerabdics23-wq](https://github.com/salmanzaheerabdics23-wq) | Local build and testing: running the full stack locally (`npm run local` plus the web app), checking the Bengaluru and Delhi–Agra flows end to end before anything was pushed |

## How we built it
We built and tested everything locally first (`npm run local` runs every Lambda handler against in-memory stand-ins),
then deployed to AWS and pushed to this repository only what worked end to end.

**AI tools used** (listed as the hackathon rules require): AI coding assistants, Claude Code and OpenAI Codex CLI, were
used during development. We reviewed and ran everything.

**Third-party code and data** (full table with links and licences in [CREDITS.md](CREDITS.md); every licence allows this use):
- Data: Open-Meteo forecast and air-quality APIs (CC BY 4.0); OpenStreetMap via OpenFreeMap/OpenMapTiles (ODbL);
  Amazon Location Service routes and maps; Wikimedia Commons road videos (CC0, CC BY 2.0, CC BY-SA 4.0; credited on screen);
  MakeML potholes dataset via Kaggle (DbCL v1.0).
- Model: D-FINE nano object detector and its ONNX export (Apache-2.0).
- Libraries: React, React Router, deck.gl, react-map-gl, MapLibre GL JS, h3-js, Recharts, ONNX Runtime Web,
  Powertools for AWS Lambda, AWS SDK v3 and AWS CDK (MIT, BSD-3-Clause or Apache-2.0).

Bedrock status at submission time: the advisory code, IAM policy and inference-profile ID are deployed, but our new
account was still restricted for model invocation (`Operation not allowed`), so the live site shows the rule-based
summary, labelled "Rule-based summary" in the UI. It switches to Bedrock automatically once access is granted.

See [CREDITS.md](CREDITS.md) for third-party data, libraries and the AI tools used. Licence: [MIT](LICENSE).
