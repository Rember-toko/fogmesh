# Credits and licences

Everything in this repository was written during AWS x WeMakeDevs Winter Hacks (from 17 Dec 2026), except the
open-source libraries and data listed here, which we use unmodified as dependencies.

## Data
| Source | Use | Licence / terms |
|---|---|---|
| [Open-Meteo](https://open-meteo.com) Forecast API | temperature, humidity, visibility per corridor sample point | Data CC BY 4.0; free API for non-commercial use |
| [Open-Meteo](https://open-meteo.com/en/docs/air-quality-api) Air Quality API (CAMS) | PM2.5 per sample point (model estimate, not a station measurement) | Data CC BY 4.0 (see Open-Meteo licence page) |
| [MakeML Potholes dataset](https://www.kaggle.com/datasets/andrewmvd/pothole-detection) (via Kaggle, andrewmvd) | fine-tuning the pothole detector; 12 held-out photos in `web/public/samples/potholes/` | Database Contents License (DbCL) v1.0 |
| [Multi-Weather Pothole Detection (MWPD)](https://www.kaggle.com/datasets/jocelyndumlao/multi-weather-pothole-detection-mwpd) (via Kaggle, jocelyndumlao) | train split: extra training data (normal, rain, twilight, night); test and valid splits: benchmark | CC0-1.0 |
| [DAWN: Detection in Adverse Weather Nature](https://www.kaggle.com/datasets/orvile/dawn-detection-in-adverse-weather-nature) (Kenk & Hassaballah, 2020) | benchmark only: road-user detection and visibility-meter calibration in real fog, rain, snow and sand. Images are not redistributed | CC BY-NC 4.0 (non-commercial evaluation) |
| ["Dashcam Recording (urban)"](https://commons.wikimedia.org/wiki/File:Dashcam_Recording_(urban).webm) by Fernost, Wikimedia Commons | `samples/city-dashcam.mp4` (trimmed 70–102 s, re-encoded) | CC0 |
| ["Dash cam footage on U.S. 97 at Lava Butte"](https://commons.wikimedia.org/wiki/File:Dash_cam_footage_on_U.S._97_at_Lava_Butte.webm) by Oregon DOT, via Flickr / Wikimedia Commons | `samples/highway-dashcam.mp4` (re-encoded) | CC BY 2.0 |
| ["Transmission Gully Motorway driving in fog"](https://commons.wikimedia.org/wiki/File:Transmission_Gully_Motorway_driving_in_fog.webm) by Panamitsu, Wikimedia Commons | `samples/motorway-fog.mp4` (re-encoded) | CC BY-SA 4.0 (the derived clip is shared under the same licence) |
| ["Hebbal Road, Bangalore (2025) 01"](https://commons.wikimedia.org/wiki/File:Hebbal_Road,_Bangalore_(2025)_01.webm) by Gpkp, Wikimedia Commons | `samples/blr-hebbal-day.mp4` (first 22 s, re-encoded, no audio) | CC BY-SA 4.0 (the derived clip is shared under the same licence) |
| ["Hebbal Road, Bangalore (2025) 03"](https://commons.wikimedia.org/wiki/File:Hebbal_Road,_Bangalore_(2025)_03.webm) by Gpkp, Wikimedia Commons | `samples/blr-hebbal-dusk.mp4` (8–30 s, re-encoded, no audio) | CC BY-SA 4.0 (the derived clip is shared under the same licence) |
| ["Banashankari traffic circle, Banashankari, Bangalore (2024) 01"](https://commons.wikimedia.org/wiki/File:Banashankari_traffic_circle,_Banashankari,_Bangalore_(2024)_01.ogg) by Gpkp, Wikimedia Commons | `samples/blr-banashankari-bus.mp4` (first 20 s, re-encoded, no audio) | CC BY-SA 4.0 (the derived clip is shared under the same licence) |
| ["Banashankari traffic circle, Banashankari, Bangalore (2024) 02"](https://commons.wikimedia.org/wiki/File:Banashankari_traffic_circle,_Banashankari,_Bangalore_(2024)_02.ogg) by Gpkp, Wikimedia Commons | `samples/blr-banashankari-junction.mp4` (2–24 s, re-encoded, no audio) | CC BY-SA 4.0 (the derived clip is shared under the same licence) |
| [OpenFreeMap](https://openfreemap.org) tiles, [OpenMapTiles](https://openmaptiles.org) schema, © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors | basemap in local mode only (the AWS site uses Amazon Location Maps) | ODbL (data), BSD/CC-BY (styles) |
| Amazon Location Service (Routes v2, Places v2, Maps v2) | live routes, turn-by-turn steps and place search for Navigate; the fixed corridor routes in `data/routes_raw.json`; map tiles | AWS Service Terms |

## Models
| Model | Use | Licence |
|---|---|---|
| [D-FINE](https://github.com/Peterande/D-FINE) nano (Peng et al., ICLR 2025), weights `ustc-community/dfine-nano-coco` on Hugging Face | road-user detector and the base for our pothole fine-tune | Apache-2.0 |
| ONNX export [`onnx-community/dfine_n_coco-ONNX`](https://huggingface.co/onnx-community/dfine_n_coco-ONNX) | COCO model shipped in `web/public/models/` (modified by `ml/tools/webgpu_fix.py`) | Apache-2.0 |

## Libraries (runtime)
| Library | Licence |
|---|---|
| [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) (WASM files loaded from jsDelivr) | MIT |
| [h3-js](https://github.com/uber/h3-js) (Uber H3) | Apache-2.0 |
| [deck.gl](https://github.com/visgl/deck.gl) | MIT |
| [MapLibre GL JS](https://github.com/maplibre/maplibre-gl-js) | BSD-3-Clause |
| [react-map-gl](https://github.com/visgl/react-map-gl) | MIT |
| [React](https://github.com/facebook/react), [React Router](https://github.com/remix-run/react-router) | MIT |
| [Recharts](https://github.com/recharts/recharts) | MIT |
| [Powertools for AWS Lambda (TypeScript)](https://github.com/aws-powertools/powertools-lambda-typescript) | MIT-0 |
| AWS SDK for JavaScript v3, AWS CDK | Apache-2.0 |

## Tooling (build/test only)
Vite (MIT), vite-plugin-pwa (MIT), Vitest (MIT), esbuild (MIT), TypeScript (Apache-2.0), tsx (MIT),
`@rollup/wasm-node` (MIT), `@fontsource-variable/inter` (OFL-1.1, the Inter typeface).
Training only: PyTorch (BSD-3), Hugging Face Transformers (Apache-2.0), torchmetrics (Apache-2.0), onnxruntime (MIT),
Pillow (HPND), ffmpeg (LGPL, to trim the sample clips).

## Ideas and references (no code copied)
- AWS Compute Blog, *Implementing geohashing at scale in serverless web applications*: SQS → Lambda → DynamoDB location pattern.
- He, Sun & Tang, *Single Image Haze Removal Using Dark Channel Prior* (CVPR 2009): one of the signals in the dashcam visibility meter.
- India National AQI PM2.5 bands (CPCB) for the smog thresholds in `backend/src/model.ts`.

## AI coding tools
Listed as the hackathon rules require: AI coding assistants (Claude Code and OpenAI Codex CLI) were used during
development. All code was reviewed and run by the team, and the design decisions are ours.
