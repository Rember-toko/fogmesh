# FogMesh: writeup

> Paste-ready text for the submission form. Fill in the `<…>` links after deploying and uploading.
> Live site: https://u3z5npjnab.execute-api.ap-south-1.amazonaws.com · Video: `<YouTube URL>` · Repo: `<GitHub URL>`

## Problem
- Every winter, the Delhi–Agra corridor gets two hazards that look alike from the driver's seat:
  - **Radiation fog:** patchy, a few kilometres wide, forming and clearing within an hour.
  - **Smog:** regional and slow-moving, mainly a health exposure.
- Drivers on the Yamuna Expressway travel at expressway speed and often meet a fog bank with no warning.
- Weather and air-quality models give a useful regional picture. They work on a grid of several kilometres and update hourly, so they cannot say "dense fog at km 72, right now". The drivers already on the road can.
- **Who it's for:**
  - Drivers on the corridor, who need a warning before they reach the fog.
  - A corridor operations desk, who needs to see where the fog is now and how confident the picture is.

## What we built
FogMesh is a live digital twin of fog and smog for four real Delhi–Agra routes. It is indexed on 2,309 H3 hexagons (resolution 8, about 0.7 km²).

- **Driver PWA (Drive):** installable and mobile-first.
  - It follows your GPS position along the route.
  - It warns you, by voice and vibration, of fog or smog in the next 12 km. The advice depends on the hazard: slow down and use low beams for fog; recirculate air for smog.
  - One-tap reports: Fog, Smoke/smog or Clear. Each report shows its own tap-to-map time.
  - It ranks the four routes under a **Safety first** or **Health first** profile.
- **Route optimiser (Routes):** picks the route with the least fog and smog, now and for every departure over the next 6 hours.
  - Each cell is scored with the forecast *for the hour you would reach it* (visibility, plus a fog-formation signal from dew-point spread, humidity, calm wind and night), plus live crowd reports that fade with time to arrival.
  - It shows expected time, risk-km, low-visibility km, the worst stretch, PM2.5 exposure, road hazards and confidence per route, and when it is best to leave.
  - Whenever the recommendation changes, it says why, logs it, and can speak it.
- **On-device vision (Vision):** a DETR-family detector (D-FINE nano) runs in the browser on dashcam clips, the phone camera or an upload.
  - Boxes for cars, two-wheelers, buses, trucks, people, animals and potholes, at about 4–5 frames per second on a laptop, with no frame leaving the device.
  - The pothole model is our own fine-tune (D-FINE nano on 600 public pothole photos, with synthetic fog augmentation): mAP50 0.79 on 66 held-out photos, 0.76 under heavy synthetic fog. Not yet tested on real foggy roads.
  - Potholes, animals and people in the driving path that persist for 3 frames raise an alert and can be reported to the shared map, where the optimiser counts them.
  - A fog slider shows how detection degrades as visibility drops, which is why FogMesh also asks drivers what they see.
- **Operations dashboard:**
  - A live hex map coloured by severity, with opacity showing confidence. A hazard-type view is also available.
  - A vehicle layer, warning and observation feeds, and system health (feed age, queue depth, API latency).
  - **REAL / SIM / ENV filters.**
  - A deterministic one-click demo: ten simulated cars drive into a fog bank through the real pipeline.
- **Scenario control centre:** asks "what if FogMesh existed tonight?"
  - It runs seeds × fleet sizes of a synthetic night in parallel, using the same fusion code as production.
  - It compares *with FogMesh* against *weather model only*, with charts and a replay of the map against the synthetic truth.
  - If live compute is slow, a precomputed run is served as a fallback.

**How the fusion works:**
- Each hexagon keeps decaying evidence per source. Reports fade with a 20-minute time constant for fog and 3 hours for smog.
- Open-Meteo weather and CAMS PM2.5 for 40 sample points act as a weak prior. An 8-hour hourly forecast per point feeds the route optimiser.
- The map shows an estimate *and* a confidence for each cell.
- Hazard types come from transparent rules, not a trained classifier, and the UI says so.

**Results (SIMULATED, 20 seeds per fleet size):**
- With 40 cars, FogMesh flagged 97% of synthetic fog banks before they cleared, with a median detection time of 15 minutes. The weather-model-only baseline flagged none of them.
- Unwarned high-speed minutes in low visibility fell from 45.5 to 7.4.
- These numbers are only valid inside the simulation. The baseline detects 0% *by construction*: in the synthetic world, the fog banks are too patchy for a model grid to resolve. The scenario screen says this next to every chart.

## Where AWS fits
Everything runs serverless in `ap-south-1` (Mumbai) and is deployed with one AWS CDK stack (TypeScript).

| Need | AWS service | Why this one |
|---|---|---|
| Phone → backend | **Amazon API Gateway** (HTTP API) | Cheap and fast; stage throttling at 50 rps (burst 100) protects the budget |
| Absorb bursts of reports | **Amazon SQS** + DLQ | Decouples ingest from fusion; partial-batch failure; DLQ alarm |
| Compute | **AWS Lambda** (Node 22, arm64) | API, fusion consumer, feed puller, scenario workers, demo pump |
| Live twin state | **Amazon DynamoDB** (single table, TTL) | Per-cell evidence with optimistic concurrency; TTLs enforce privacy |
| Scheduled weather and air-quality pulls | **Amazon EventBridge Scheduler** | Every 15 minutes, within Open-Meteo's limits |
| Scenario fan-out | **AWS Step Functions** (Map, concurrency 3) | Visible, retryable parallel simulation with a failure path |
| Routes and basemap | **Amazon Location Service** | Real alternative routes Delhi → Agra; map tiles through an API key restricted to our domain |
| Hosting and results | **Amazon API Gateway** + **AWS Lambda** + **Amazon S3** | One HTTPS domain: `/api/*` to the API, every other path to a static Lambda that gzips the PWA and `/results/*` from a private bucket (CloudFront is an optional switch) |
| Observability | **Amazon CloudWatch** (Logs, EMF metrics; dashboard and alarms when enabled) + **AWS X-Ray** | Ingest-to-fused latency, warnings issued, feed health, DLQ depth |
| Cost guard | **AWS Budgets** | $40 monthly budget with email alerts |

## Honesty and privacy
- **Source tags:** every record is tagged `source = real | sim | env`. The UI badges each one, and the map can filter by them.
- **No measurement claims:** we make no claims about measured visibility accuracy, pollution concentration or accident reduction.
- **Labelled simulation:** scenario results are labelled SIMULATED.
- **PM2.5 is a model estimate.** It comes from CAMS via Open-Meteo, not from ground stations.
- **Privacy through short retention:**
  - Only a vehicle's *latest* position is stored (TTL 10 minutes), never a trajectory.
  - Report logs expire after 1 hour, warnings after 2 hours and cell evidence after 6 hours.
  - No accounts and no personal data. The vehicle ID is a random ID generated on the device.

## AI tools used
- **Claude Code** (Anthropic, model Claude Opus 5.5) helped with planning, code, tests, infrastructure and docs. We reviewed and ran everything it produced.
- **OpenAI Codex CLI** gave a second-opinion code review.
- The product itself does not call an LLM.

## Third-party data and libraries
- **Data:**
  - Open-Meteo weather and air quality, licensed CC BY 4.0, used non-commercially and credited on the map.
  - Routes and map tiles from Amazon Location Service.
  - Pothole photos: MakeML Potholes dataset (DbCL v1.0). Sample dashcam clips from Wikimedia Commons (CC0, CC BY 2.0, CC BY-SA 4.0), credited on screen.
- **Models:** D-FINE nano (Apache-2.0) and its ONNX export by onnx-community; ONNX Runtime Web (MIT).
- **Libraries:** ONNX Runtime Web, h3-js, MapLibre GL JS, deck.gl, React, Recharts, Vite and AWS Powertools for Lambda. All are open source.
- Full list and licences: [CREDITS.md](../../CREDITS.md). Our code is MIT-licensed.
