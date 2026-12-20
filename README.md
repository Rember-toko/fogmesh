# FogMesh

**Navigation for drivers in fog and smog.** FogMesh routes you around the fog, rain and smog you'll meet *when you get
there*, talks you through every turn, and watches the road through your dashcam for what you can't see.

Every winter, dense fog on North Indian highways and smog in the cities turn routine drives into the most dangerous
hours of the year. A truck driver leaving Delhi for Agra at 5 AM has a map that knows the traffic, but not that
visibility near Mathura will be 150 m in forty minutes. FogMesh does: it reads the forecast for each stretch at the time
the driver reaches it. Drivers' own reports override the forecast where they disagree, because a fog bank that formed
ten minutes ago is something the car that just drove through it can see.

> **Live on AWS:** https://main.d1rfgvkfz9rlof.amplifyapp.com · Demo video: https://youtu.be/0TNC6o0jGkg
> Built for AWS × WeMakeDevs Winter Hacks 2026 · Runs on Amplify, API Gateway, Lambda, DynamoDB, SQS, EventBridge,
> Step Functions and Amazon Location Service.

| Plan a trip | Drive with voice guidance | Dashcam alerts |
|---|---|---|
| ![Route options scored for fog, rain and air quality](docs/media/navigate.png) | ![Turn-by-turn with a fog warning and a safer-route offer](docs/media/driving.png) | ![Frame-by-frame dashcam analysis](docs/media/dashcam.png) |

## What it does

- **Navigate** (`/`): search any place in India, choose *Safest*, *Fastest* or *Cleanest air*, and get up to three
  routes. Each route has its ETA in live traffic plus the time lost driving fog at safe speeds, and a plain reason for the
  pick. While you drive you get turn-by-turn directions (spoken or silent) and warnings about 4 minutes before each fog
  bank. The route is re-checked every minute, and you're offered a safer one if the weather changes.
- **Dashcam** (`/dashcam`): feed it any driving video, or your phone camera. Each frame is checked on the device for
  pedestrians, animals, potholes, vehicles closing in and falling visibility. Alerts come as **Voice**, **Notifications
  only** or **Silent**, as you choose. No video leaves the device.
- **Live map** (`/ops`): the crowd-sensed H3 fog and smog map that routing uses, with every report tagged REAL, SIM or ENV.
- **What-if** (`/scenarios`): simulated nights on Step Functions, comparing hazard detection *with* and *without*
  crowd reports (results are SIMULATED).

## How it works

```mermaid
flowchart LR
  D[Driver PWA] --> AMP[Amplify Hosting] --> APIGW[API Gateway] --> API[Lambda]
  API -- routes, turn-by-turn, places --> LOC[Amazon Location Service]
  API -- forecast at arrival time --> OM[(Open-Meteo)]
  API <--> DDB[(DynamoDB: H3 hazard map)]
  D -- fog / smog reports --> APIGW
  API --> SQS[[SQS]] --> FUSE[Lambda: fuse] --> DDB
  EB[EventBridge 30 min] --> FEEDS[Lambda: feeds] --> DDB
  API --> SFN[Step Functions] --> S3[(S3)]
```

1. **Amazon Location Routes** gives up to three routes with live traffic and turn-by-turn steps.
2. Each route is sampled every ~1.5 km. The weather and PM2.5 forecast is read **for the minute you'll pass each point**.
3. Fog reports from drivers and dashcams, fused per H3 hex in DynamoDB, override the forecast where they disagree.
4. Transparent rules turn this into stretches, such as "dense fog for 2.1 km on the Yamuna Expressway, keep under 25 km/h". Routes are
   ranked by ETA, including those safe-speed minutes, plus a risk weight for your chosen priority.

Details: [Architecture and data model](docs/ARCHITECTURE.md) · [API (OpenAPI 3.1)](docs/api/openapi.yaml) · [Operations](docs/OPERATIONS.md)

## Benchmarks

All numbers below are on data the models never saw during training. The models are the shipped ONNX files, run with the
browser's own pre-processing. Full tables and the method are in [docs/BENCHMARKS.md](docs/BENCHMARKS.md).

| What | Test set | Result |
|---|---|---|
| Pothole detector (ours, fine-tuned D-FINE nano) | MWPD test + valid, multi-weather, de-duplicated (232 images) | mAP50 **0.71** (was 0.49 before adding MWPD training data) |
| Road-user detector (D-FINE nano, COCO) | DAWN, real fog (300 images) | mAP50 **0.30**, precision 0.83 |
| Visibility meter (no model, ~1 ms a frame) | DAWN fog vs clear dashcam frames | **79 %** of fog frames flagged, **0** false alarms on 136 clear frames |
| Report to map (API → SQS → Lambda → DynamoDB) | deployed stack, 10 reports | p50 **216 ms** |
| Hazard map polling | deployed stack, Bengaluru demo | **98 %** less data than naive polling |

## Try it

Open the live site, or run it locally with Node 20+:

```bash
git clone https://github.com/Rember-toko/fogmesh.git && cd fogmesh
npm install
npm run start:aws        # web app on http://localhost:5173, using the AWS API
npm test                 # unit tests
npm run deploy           # your own AWS deployment (ap-south-1)
```

Full guide, including installing the PWA on a phone: [docs/INSTALL.md](docs/INSTALL.md).

## Honesty and privacy

- Every record is tagged `real`, `sim` or `env`, and the UI shows the tag. Demo cars and sample-clip reports are `sim`.
- Hazard rules are stated heuristics, not validated safety systems. FogMesh is an aid: the driver stays responsible.
- Only each vehicle's latest position is kept (10-minute TTL), with no trajectories. Dashcam video stays on the device.

## Team

| Member | GitHub | Role |
|---|---|---|
| Varun Ganekal | [@Rember-toko](https://github.com/Rember-toko) | Idea, architecture, AWS deployment, navigation and dashcam pipelines, ML, UI |
| Salman Zaheer | [@salmanzaheerabdics23-wq](https://github.com/salmanzaheerabdics23-wq) | Local build and end-to-end testing of every flow before it was pushed |

**AI tools used:** AI coding assistants were used during development, as the hackathon rules allow; see
[CREDITS.md](CREDITS.md#ai-coding-tools). We reviewed and ran everything.

**Third-party data and code:** Open-Meteo (CC BY 4.0), Amazon Location Service, OpenStreetMap (ODbL), Wikimedia Commons
clips (CC0 / CC BY / CC BY-SA), MakeML potholes (DbCL 1.0), MWPD (CC0), DAWN (CC BY-NC 4.0, evaluation only), D-FINE
(Apache-2.0), plus MIT / BSD / Apache-2.0 libraries. The full list with links is in [CREDITS.md](CREDITS.md).
Licence: [MIT](LICENSE).
