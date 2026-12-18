# Credits and licences

Everything in this repository was written during AWS x WeMakeDevs Winter Hacks (from 17 Dec 2026), except the
open-source libraries and data listed here, which we use unmodified as dependencies.

## Data
| Source | Use | Licence / terms |
|---|---|---|
| [Open-Meteo](https://open-meteo.com) Forecast API | temperature, humidity, visibility per corridor sample point | Data CC BY 4.0; free API for non-commercial use |
| [Open-Meteo](https://open-meteo.com/en/docs/air-quality-api) Air Quality API (CAMS) | PM2.5 per sample point (model estimate, not a station measurement) | Data CC BY 4.0 (see Open-Meteo licence page) |
| Amazon Location Service (Routes v2, Maps v2) | Delhi–Agra route alternatives (fetched once, `data/routes_raw.json`) and map tiles | AWS Service Terms |

## Libraries (runtime)
| Library | Licence |
|---|---|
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
`@rollup/wasm-node` (MIT).

## Ideas and references (no code copied)
- AWS Compute Blog, *Implementing geohashing at scale in serverless web applications*: SQS → Lambda → DynamoDB location pattern.
- He, Sun & Tang, *Single Image Haze Removal Using Dark Channel Prior* (CVPR 2009): basis for the planned camera visibility proxy.
- India National AQI PM2.5 bands (CPCB) for the smog thresholds in `backend/src/model.ts`.

## AI coding tools
Claude Code (Anthropic, Claude Opus 5.5) helped write code and documentation in this repository. All code was reviewed and
run by the team; design decisions are ours.
