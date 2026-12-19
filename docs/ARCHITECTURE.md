# Architecture

FogMesh is serverless on AWS in `ap-south-1` (Mumbai), deployed as one CDK stack (`infra/lib/fogmesh-stack.ts`).
The browser does the heavy per-driver work (turn-by-turn, dashcam vision). AWS does what has to be shared: routing,
weather lookups, the crowd hazard map and the simulations.

## System

```mermaid
flowchart LR
  subgraph Phone["Driver's phone or laptop (PWA)"]
    NAV[Navigate: turn-by-turn, voice]
    CAM[Dashcam: ONNX Runtime Web, on-device]
  end
  NAV & CAM --> AMP[AWS Amplify Hosting]
  AMP -- /api/* --> APIGW[Amazon API Gateway HTTP API]
  APIGW --> API[AWS Lambda: api router]
  API -- CalculateRoutes, SearchText --> LOC[Amazon Location Service Routes + Places]
  API -- forecast at arrival time --> OM[(Open-Meteo weather + air quality)]
  API -- reports --> SQS[[Amazon SQS + DLQ]] --> FUSE[Lambda: fuse] --> DDB[(Amazon DynamoDB, single table, TTL)]
  API <--> DDB
  EB[Amazon EventBridge Scheduler, 30 min] --> FEEDS[Lambda: feeds] --> DDB
  API -- start --> SFN[AWS Step Functions Map] --> WORK[Lambda: scenario worker] --> S3[(Amazon S3 results)]
  API -. advisory .-> BR[Amazon Bedrock]
  LOC -. map tiles .-> NAV
```

## The navigation pipeline (`POST /api/navigate`, `backend/src/nav.ts`)

1. **Routes.** Amazon Location `CalculateRoutes`: car, live traffic for "now", up to 3 alternatives, turn-by-turn steps
   in English.
2. **Sample.** Each route is sampled about every 1.5 km (at most 40 points per route) and given the minute the driver
   reaches each point.
3. **Weather at arrival time.** Open-Meteo hourly visibility, precipitation, weather code, humidity, dew point and
   PM2.5 for every sample, in one batched call per 50 points (cached 10 min on a ~1 km grid). Values are interpolated to
   the minute you reach each point, so fog forecast for 06:00 matters only if you get there around 06:00.
4. **Crowd evidence.** H3 cells along each route (resolutions 8 and 9, every 150 m) are batch-read from DynamoDB. Where
   drivers or dashcams have reported fog, that replaces the weather model.
5. **Rules.** Transparent thresholds give each sample a hazard and a safe speed:

   | Hazard | Rule | Level | Safe speed |
   |---|---|---|---|
   | Fog | forecast visibility < 1000 / 700 / 400 / 150 m | low / moderate / high / severe | – / 60 / 40 / 25 km/h |
   | Likely fog | fog weather code, or humidity ≥ 96 % with dew-point spread ≤ 1 °C | low | – |
   | Storm | weather code ≥ 95 | high | 40 km/h |
   | Heavy rain | ≥ 2.5 / 7.5 mm/h | moderate / high | 60 / 40 km/h |
   | Smog | PM2.5 ≥ 90 / 150 / 250 µg/m³ | moderate / high / severe | – |
   | Crowd fog | fused severity ≥ 0.35 and confidence ≥ 0.3 | from severity | 50 / 30 km/h |

6. **Score.** Samples merge into stretches. `etaMin` = traffic time + the extra minutes of driving each stretch at its
   safe speed. Cost per priority: **Fastest** = ETA; **Safest** = ETA + 2 × risk + 0.2 × smog; **Cleanest air** =
   ETA + 1.5 × risk + 2 × smog (risk = km × level weight).
7. **Explain.** The best route gets a one-sentence reason ("…is quicker in traffic but has dense fog for 2.1 km…").
8. **While driving** the phone re-sends the rest of its route every 60 s (`current`). If a fresh alternative is better
   by more than max(2 min, 6 % of the ETA) and really different (< 85 % overlap), the driver is offered the switch, and it
   is taken automatically after 10 s unless they tap *Keep route*.

Turn-by-turn guidance, off-route detection (3 fixes > 80 m away), spoken directions and hazard warnings ahead (about
4 minutes, at least 2 km) run in the browser (`web/src/pages/Navigate.tsx`, `web/src/lib/navigation.ts`).

## The dashcam pipeline (`web/src/pages/Dashcam.tsx`)

Every frame of any driving video (upload, phone camera or a sample clip) goes through:

1. **Visibility meter** (`web/src/vision/visibility.ts`): edges, contrast and the dark channel on a 96×54 copy, about
   1 ms. Compared with the clearest frame from the same camera, never below a fixed floor. Night is detected and skipped.
2. **Detector** in a Web Worker: D-FINE nano (COCO road users) and the FogMesh pothole model, ONNX Runtime Web on
   WebGPU or multi-threaded WASM, whichever is faster on the device.
3. **Rules**: a pedestrian or animal in the driving-path wedge, a pothole ahead in our lane, a vehicle ahead that is near
   and growing (closing in), visibility turning poor, or clearing. Each must hold for about 0.35 s of video. One alert per
   kind every 6 s.
4. **Alert** (`web/src/lib/alerts.ts`): **Voice** (speech plus an on-screen card), **Notifications only** (a system
   notification, no sound) or **Silent** (on-screen only). Optionally the confirmed hazard (a few bytes, never video) is
   posted to the hazard map.

## Data model: one DynamoDB table

Table `pk` (S) + `sk` (S), on-demand, TTL attribute `ttl` (epoch seconds). Access is all by partition key, so there are
no indexes.

| Entity | pk | sk | Main attributes | TTL |
|---|---|---|---|---|
| Cell evidence | `CELL#live` | H3 cell | `ev`: decayed sums per source (real / sim / camera), `ver` for optimistic writes | 6 h |
| Weather / air point | `ENV` | sample point id | `visM`, `pm25`, `rh`, `tempC`, `t`, `stale` | – (overwritten every 30 min) |
| Forecast | `FORECAST` | `open-meteo` | hourly forecast per sample point | – |
| Feed status | `FEED` | `open-meteo` | last run, points, errors | – |
| Vehicle | `VEH` | vehicle id (random per session) | latest `lat`, `lng`, `source`, `routeId`, `speedKmh` | 10 min |
| Warning | `WARN` | `vehicleId#hazardType` | `level`, `distanceKm`, `cell` | 2 h |
| Activity log | `LOG` | `t#id` | observation summary | 1 h |
| Road hazard | `ROAD` | `t#cell#kind#source` | `kind`, `lat`/`lng` (3 decimals), `confidence` | 6 h |
| Scenario run | `SCEN` | scenario id | `status`, `params`, `runs`, `executionArn` | 14 days |
| Optimiser state / changes | `OPT`, `OPTCHG` | `last#profile`, `t#profile` | last recommended route, change log | – / 6 h |
| Advisory cache | `ADV` | situation key | `text`, `model` | 10 min |

**Fusion** (`backend/src/model.ts`): per cell and source, `S = Σ wᵢ·vᵢ·e^(−Δt/τ)` and `W = Σ wᵢ·e^(−Δt/τ)`; visibility
index = `S/W`, confidence = `1 − e^(−W/1.5)`, τ = 20 min for fog. A tap weighs 1.0; a camera reading 0.3 by day and 0.1
at night. Weather models enter with weight 0.35, PM2.5 decays with τ = 3 h.

The API is described in [`docs/api/openapi.yaml`](api/openapi.yaml) (OpenAPI 3.1).

## AWS services

| Service | Role |
|---|---|
| AWS Amplify Hosting | Serves the PWA; rewrites `/api/*` to API Gateway; sets the COOP/COEP headers the on-device detector needs |
| Amazon API Gateway (HTTP API) | One HTTPS API; stage throttling (50 rps, burst 100) as a cost cap |
| AWS Lambda (Node 22, arm64) | `api` router, `fuse`, `feeds`, `demo`, scenario `worker` and `aggregate`, `static` |
| Amazon Location Service | Routes v2 (live traffic, alternatives, turn-by-turn), Places v2 (search, reverse geocode), Maps v2 tiles |
| Amazon DynamoDB | The single table above; TTL deletes positions after 10 min and evidence after 6 h |
| Amazon SQS + DLQ | Decouples reports from fusion; partial-batch retries |
| Amazon EventBridge Scheduler | Weather and air-quality feed every 30 min |
| AWS Step Functions (Map) | Fans scenario runs out over seeds × fleet sizes |
| Amazon S3 | Scenario results and the web build (private) |
| Amazon Bedrock | Optional two-sentence advisory; falls back to a labelled rule-based text when unavailable |
| AWS Budgets | $40/month budget with alerts |

## Efficiency

The live hazard map moves about 99 % less data than naive polling (36.8 KB instead of 2,192 KB for 15 polls during the
Bengaluru demo, deployed stack, 19 Dec 2026). It does this by:
- Splitting the map into two layers: a weather base that rarely changes, plus a live crowd layer of tens of cells.
- Using conditional GETs whose ETag ignores the clock.
- Gzipping responses.
- Sharing a one-second DynamoDB snapshot per warm Lambda.
- Polling adaptively, and pausing while the tab is hidden.

Navigation caches routes for 60 s per origin, destination and priority, and weather for 10 min per ~1 km grid point.
Measure the map yourself with `node scripts/bench-polling.mjs <site> 20 3000`.

## Privacy

- Only each vehicle's latest position is kept (10-minute TTL). There are no trajectories.
- Vehicle ids are random per browser session.
- Road hazards are stored at about 100 m and one-minute precision.
- Dashcam video never leaves the device.
