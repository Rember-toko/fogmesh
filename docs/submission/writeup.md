# FogMesh: writeup

> Live site (AWS Amplify Hosting): https://main.d1rfgvkfz9rlof.amplifyapp.com · Video: `<YouTube URL>` · Repo: https://github.com/Rember-toko/fogmesh

## Problem
- Every winter, dense fog on North Indian highways and smog in the cities make ordinary drives dangerous.
- Radiation fog is patchy, a few kilometres wide, and forms and clears within an hour. Drivers on the Yamuna Expressway
  meet it at expressway speed, often with no warning.
- Navigation apps know the traffic, but they don't know that visibility on the stretch you'll reach in forty minutes
  will be 150 m.
- Weather models do see fog coming, but on a grid of several kilometres, updated hourly. The cars already on the road
  see the fog bank that formed ten minutes ago.
- **Who it's for:** a truck driver leaving Delhi for Agra at 5 AM; a family driving across Bengaluru through monsoon
  rain or winter smog.

## What we built
FogMesh is navigation for fog and smog, a PWA that installs on a phone.

**Navigate**
- Search any place in India and pick *Safest*, *Fastest* or *Cleanest air*.
- Get up to three Amazon Location routes. Each has its live-traffic ETA, the extra minutes of driving through fog or
  heavy rain at safe speeds, the hazards on it ("Dense fog for 2.1 km on Hosur Road"), and a one-sentence reason for the
  pick.
- *Start* gives full-screen turn-by-turn guidance: the next manoeuvre and a "then" step, spoken directions, and
  off-route detection with rerouting.
- Hazard warnings come about 4 minutes ahead, with a safe speed ("Dense fog in 2 km, keep under 25 km/h").
- The route is re-scored every minute against fresh alternatives. If the weather or drivers' reports make another
  route clearly safer, the driver is offered it, and it is taken automatically after 10 s unless they tap *Keep route*.
- One-tap *Fog / Smog / Clear* reports feed the shared map for everyone behind.

**Dashcam**
- Feed it any driving video (upload or drag and drop), the phone camera, or a sample clip. It analyses the video frame
  by frame at a chosen rate.
- Each frame runs through a visibility meter, then two on-device detectors (road users and our pothole model), then
  alert rules: a pedestrian or animal in the path, a pothole in our lane, a vehicle closing in, visibility turning poor
  or clearing.
- Each alert must hold for about 0.35 s of video, and repeats at most every 6 s.
- Alert mode: **Voice** (spoken plus an on-screen card), **Notifications only** (a system notification, no sound) or
  **Silent**. The video never leaves the device. Confirmed hazards can be shared with the map.

**Live map and What-if**
- The crowd-sensed H3 fog and smog map the routing uses, with REAL / SIM / ENV filters.
- A one-click scripted demo.
- A Step Functions simulation that compares detection *with* and *without* crowd reports (SIMULATED).

## How the routing decides
1. Amazon Location `CalculateRoutes`: live traffic, up to 3 alternatives, turn-by-turn steps.
2. Sample each route about every 1.5 km, and compute the minute the driver passes each point.
3. Get the Open-Meteo forecast for each point: visibility, rain, thunderstorms, humidity and dew point, PM2.5. Each
   value is interpolated to that minute.
4. Read fog reports from drivers and dashcams along the route, fused per H3 hex in DynamoDB. They override the forecast
   where they disagree.
5. Apply transparent rules. For example, visibility < 150 m is severe fog with a 25 km/h safe speed; PM2.5 ≥ 150 is
   high smog. Merge the results into stretches, and rank routes by ETA (including safe-speed minutes) plus a risk weight
   for the chosen priority.

## Benchmarks (on data the models never saw)
| What | Test set | Result |
|---|---|---|
| Pothole detector (ours: D-FINE nano fine-tuned on MakeML + MWPD train, 3,329 images) | MWPD test + valid, de-duplicated against all training images (232) | mAP50 0.71 (0.49 before the MWPD data) |
| Road users (D-FINE nano, COCO) | DAWN real fog, 300 images | mAP50 0.30 (precision 0.83) |
| Visibility meter | DAWN fog vs clear dashcam frames | 79 % of fog frames flagged, 0 of 136 clear frames |
| Report → map latency | deployed stack | p50 216 ms |

We also dropped one candidate test set after checking it: 572 of its 665 images were copies of our training data.
Method and full tables: `docs/BENCHMARKS.md`.

## Where AWS fits
Everything runs serverless in `ap-south-1` (Mumbai), deployed with one AWS CDK stack.

| Need | AWS service |
|---|---|
| Routes with live traffic, turn-by-turn, place search, map tiles | **Amazon Location Service** (Routes v2, Places v2, Maps v2) |
| Web app (PWA) with the COOP/COEP headers the on-device detector needs; `/api` rewrite | **AWS Amplify Hosting** |
| HTTPS API with throttling as a cost cap | **Amazon API Gateway** (HTTP API) |
| Navigation scoring, fusion, feeds, simulation workers | **AWS Lambda** (Node 22, arm64) |
| Crowd hazard map, vehicles, warnings, with TTLs for privacy | **Amazon DynamoDB** (single table) |
| Absorb bursts of reports | **Amazon SQS** + DLQ |
| Weather and air-quality feed every 30 min | **Amazon EventBridge Scheduler** |
| Parallel what-if simulations | **AWS Step Functions** (Map) + **Amazon S3** |
| Optional plain-language advisory | **Amazon Bedrock** (falls back to a labelled rule-based text; model access was still restricted on our new account) |
| Cost guard | **AWS Budgets** ($40/month) |

## Honesty and privacy
- **Source tags.** Every record is `real`, `sim` or `env`, and the UI shows the tag. Demo cars and sample clips are SIM.
- **Not a safety system.** Hazard rules are stated heuristics, and the visibility meter is a proxy, not metres. Scenario
  results are SIMULATED. PM2.5 is a model estimate (CAMS via Open-Meteo).
- **Retention.** Only a vehicle's latest position is stored (10-minute TTL), never a trajectory. Reports expire after
  1–6 hours. There are no accounts. Vehicle IDs are random per session. Road hazards are stored at about 100 m
  precision. Dashcam video never leaves the device.

## Team
- **Varun Ganekal** ([@Rember-toko](https://github.com/Rember-toko)): idea, architecture, AWS deployment, navigation and dashcam pipelines, ML, UI, writeup and video.
- **Salman Zaheer** ([@salmanzaheerabdics23-wq](https://github.com/salmanzaheerabdics23-wq)): local build and end-to-end testing before anything was pushed.

## AI tools used
- AI coding assistants (Claude Code and OpenAI Codex CLI) were used during development. We reviewed and ran everything.
- In the product, the only generative-model call is the optional Amazon Bedrock advisory.

## Third-party data and code
- **Data:** Open-Meteo (CC BY 4.0), Amazon Location Service, OpenStreetMap (ODbL), Wikimedia Commons clips (CC0, CC BY
  2.0, CC BY-SA 4.0), MakeML potholes (DbCL v1.0), MWPD (CC0), DAWN (CC BY-NC 4.0, evaluation only, not redistributed).
- **Models and libraries:** D-FINE nano (Apache-2.0); ONNX Runtime Web, MapLibre, deck.gl, h3-js, React and the AWS SDK
  and CDK (MIT, BSD or Apache-2.0).
- Full list: [CREDITS.md](../../CREDITS.md). Our code is MIT-licensed.
