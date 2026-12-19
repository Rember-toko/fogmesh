# Benchmarks

Every model number here is measured:
- on the **shipped ONNX files** in `web/public/models/`;
- with the **browser's own pre- and post-processing**: stretch to S×S, RGB 0..1, sigmoid scores, and the worker's
  duplicate suppression;
- on images **the models never saw**: any test image with a near-duplicate (perceptual hash) in the training data is
  left out.

The runs use ONNX Runtime on a laptop CPU (Intel Core i7, 11th gen). In the browser, WebGPU is usually faster.

Reproduce (datasets from Kaggle; DAWN is CC BY-NC 4.0, so its images are not redistributed here):

```bash
py ml/benchmarks/run.py --dawn <DAWN> --mwpd <MWPD> --exclude <MakeML>/images <MWPD>/train/images
py ml/benchmarks/visibility.py --fog <DAWN>/Fog/Fog <frames of a foggy clip> --clear <frames of clear clips> --threshold 0.45
```

Raw results: [`ml/benchmarks/results.json`](../ml/benchmarks/results.json).

## 1. Pothole detector (ours)

D-FINE nano (Apache-2.0) fine-tuned by FogMesh, 640×640.

| Model | Training data | MWPD test + valid, unseen (232 images, 592 potholes) | | | |
|---|---|---|---|---|---|
| | | **mAP50** | mAP50-95 | Recall @ 0.5 | Precision @ 0.5 |
| v1 | MakeML, 599 images, 40 epochs | 0.49 | 0.20 | 0.55 | 0.48 |
| **v2 (shipped)** | MakeML + MWPD train, 3,329 images (normal, rain, twilight, night), 12 epochs | **0.71** | 0.34 | 0.68 | 0.69 |

- **The test set.** MWPD's test and valid splits are 357 images. 125 of them were left out as near-duplicates of a
  training image, which leaves 232.
- **A test set we dropped.** We also tried `chitholian/annotated-potholes-dataset` as a second test set and dropped it:
  572 of its 665 images are MakeML images, which v1 was trained on, and it scored a meaningless mAP50 of 0.92.
- **The MakeML split.** On the original MakeML held-out split (66 images), v1 scores mAP50 0.79, and 0.76 under heavy
  synthetic fog (`ml/pothole/results.json`). We don't use that split to compare v1 with v2: 18 of its 66 images have
  near-copies in the MWPD training data.

## 2. Road users in real bad weather (DAWN)

D-FINE nano, COCO weights (Apache-2.0). The classes are car, truck, bus, two-wheeler and person. "Near" means objects
at least 15 % of the frame height, the ones an alert is about. The dashcam runs this model at 512 px.

| Weather | Images | Objects | mAP50 | mAP50-95 | Precision @ 0.4 | Recall, near objects @ 0.4 | Recall, near @ 0.25 (low-visibility mode) | CPU ms / frame |
|---|---|---|---|---|---|---|---|---|
| Fog | 300 | 1951 | 0.30 | 0.14 | 0.83 | 0.25 | 0.58 (precision 0.49) | 63 |
| Rain | 200 | 1588 | 0.21 | 0.10 | 0.77 | 0.21 | 0.57 (precision 0.47) | 63 |
| Snow | 204 | 2071 | 0.31 | 0.16 | 0.78 | 0.16 | 0.56 (precision 0.47) | 63 |
| Sand | 323 | 2235 | 0.22 | 0.11 | 0.71 | 0.23 | 0.52 (precision 0.39) | 64 |

**What we changed because of this.** Fog lowers the detector's confidence on objects it still boxes correctly. A car
right in front can come out at 0.1–0.4. So when the visibility meter reads *reduced* or *poor*, the dashcam lowers its
threshold from 0.4 to 0.25. In DAWN fog that raises near-object recall from 0.25 to 0.58, at lower precision.
Alerts still need about 0.35 s of agreement across frames, so a one-frame false box does not raise an alert.

At 640 px the fog mAP50 is 0.36 (82 ms a frame), against 0.30 at 512 px.

## 3. Dashcam visibility meter (no model)

Edges, contrast and dark channel on a 96×54 copy, about 1 ms a frame (`web/src/vision/visibility.ts`). "Poor" means
the score is below 0.45, judged against the clearest frame from the same camera but never against less than a fixed
floor of 0.9.

| Set | Frames | Flagged poor |
|---|---|---|
| DAWN fog (real fog photos) | 300 | **79 %** |
| Motorway-in-fog sample clip (1 fps) | 5 | 100 % |
| Clear daytime dashcam clips (city, highway, Bengaluru; 1 fps) | 114 | **0 %** |
| Dusk dashcam clip (1 fps) | 22 | 0 % |
| DAWN sandstorm / rain / snow | 323 / 200 / 204 | 75 % / 32 % / 35 % |

The meter says "visibility dropping". It does not give a distance in metres. It is switched off at night (mean
brightness < 0.13), where darkness would look like fog. Sandstorms also cut visibility and read low. About a third of
the rain and snow photos read low too, since spray and snowfall wash out contrast. Raw numbers:
[`ml/benchmarks/visibility-results.json`](../ml/benchmarks/visibility-results.json).

## 4. System, on the deployed AWS stack (ap-south-1, 19 Dec 2026)

| What | Result |
|---|---|
| `POST /api/navigate`, Delhi → Agra (3 routes, 230 km, 122 weather samples) | 3.6 s end to end from India |
| Report → visible on the map (API Gateway → SQS → fuse Lambda → DynamoDB) | under load: 10/10, p50 216 ms, max 278 ms; idle queue: 0.2–0.5 s (was ~20 s before the batching-window fix) |
| `POST /api/position`, 20 virtual users × 30 s | p50 136 ms, p95 240 ms, 0 errors |
| `GET /api/hazards`, same load | p50 120 ms, p95 357 ms, 0 errors |
| Hazard map polling during the Bengaluru demo, 15 polls | 36.8 KB instead of 2,192 KB naive (−98 %) |

The latency numbers are client-measured round trips, so they include network time. Load test:
`npx tsx scripts/loadtest.mts <site> --users 20 --seconds 30`.

## 5. Crowd reports versus weather models only (SIMULATED)

Same fusion code as production, synthetic fog banks, 20 seeds per fleet size (`backend/src/sim.ts`). These results
are valid only inside the simulation. The weather-only baseline cannot resolve banks this patchy by construction.

| Cars reporting | Fog banks detected (with / without) | Median time to detect | Unwarned high-speed low-visibility minutes (with / without) |
|---|---|---|---|
| 10 | 80 % / 0 % | 27 min | 5.2 / 10.2 |
| 20 | 92 % / 0 % | 20 min | 7.1 / 22.6 |
| 40 | 97 % / 0 % | 15 min | 7.4 / 45.5 |
| 80 | 97 % / 0 % | 10 min | 10.5 / 90.1 |

## Limitations

- **DAWN is a set of web photos, not dashcam footage from India.** The road-user numbers show the trend in fog. They
  are not a measure of field accuracy.
- **No Indian highway fog footage with labels** was available to us. The visibility-meter calibration uses 5 frames
  from one real foggy clip plus DAWN.
- **Unit tests cover the routing rules.** `npm test` runs 43 tests, including the fog, rain and smog thresholds,
  interpolation to arrival time, and that *Safest* avoids a foggy shortcut. Nobody has driven it on a real foggy road
  yet.
