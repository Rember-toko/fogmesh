# Install and run

There are three ways in, from no setup at all to your own AWS deployment.

## 1. Use it now (no install)

Open **https://main.d1rfgvkfz9rlof.amplifyapp.com** in Chrome, Edge or Safari.

To install it as an app, use the browser's *Install app* / *Add to Home Screen*. It runs full-screen, like a native
navigation app. Allow location for live navigation and notifications for *Notifications only* alerts.

## 2. Run it on your computer

**You need** Node.js 20 or newer and Git. Python is only needed for the ML scripts.

```bash
git clone https://github.com/Rember-toko/fogmesh.git
cd fogmesh
npm install
npm run start:aws     # the web app on http://localhost:5173, using the deployed AWS API
```

That is all you need to try every screen locally. To run the backend on your machine as well:

```bash
npm start             # API on http://localhost:8787 + web app on http://localhost:5173
```

`npm start` runs the real Lambda handlers with in-memory stand-ins for DynamoDB, SQS, Step Functions and S3
(`backend/local/`). Weather comes from Open-Meteo, live. **Navigate** calls Amazon Location Service, so it needs AWS
credentials: run `aws login` first, or use `npm run start:aws`. Everything else works without an AWS account.

| Command | What it does |
|---|---|
| `npm run start:aws` | Web app against the deployed AWS API (no credentials needed) |
| `npm start` | Local API and web app |
| `npm test` | Backend unit tests (vitest) |
| `npm run build` | Production build of the web app (`web/dist`) |
| `npm run deploy` | Deploy everything to your AWS account (below) |

Set `FOGMESH_OFFLINE=1` to skip the weather feed (no internet).

## 3. Deploy to your own AWS account

**You need:**
- AWS CLI v2, signed in (`aws login` or an IAM user with administrator rights).
- Bash: Git Bash on Windows works.
- Python 3, used to zip the site for Amplify.

```bash
npm install
npm run deploy        # tests -> web build -> cdk deploy (ap-south-1) -> Amplify deployment -> prints the URLs
```

- **Bootstrapping.** You don't need `cdk bootstrap`. The script creates a private asset bucket on its first run.
- **What it creates.** The whole stack in `ap-south-1`:
  - Amplify Hosting and an API Gateway HTTP API.
  - Seven Lambda functions.
  - A DynamoDB table, an SQS queue with a DLQ, an EventBridge schedule and a Step Functions state machine.
  - An S3 bucket and Amazon Location API keys.
  - A $40/month budget with alerts.
- **Cost.** Idle cost is close to zero: everything is on-demand.
- **Bedrock.** Optional. Enable model access for Claude Haiku in the Bedrock console to get AI-written advisories.
  Without it, a labelled rule-based summary is shown.
- **Remove everything.** `cd infra && npx cdk destroy`.

## ML (optional)

The two ONNX models ship in `web/public/models/`. To reproduce the pothole model or the benchmarks:

```bash
py -m pip install torch transformers onnx onnxruntime torchmetrics pycocotools pillow numpy kaggle
py -m kaggle datasets download -p data/makeml --unzip andrewmvd/pothole-detection
py -m kaggle datasets download -p data/mwpd --unzip jocelyndumlao/multi-weather-pothole-detection-mwpd
DATA=data/makeml EXTRA_YOLO="data/mwpd/Multi-Weather Pothole Detection (MWPD)/MWPD" EPOCHS=12 BATCH=4 OUT=ml/pothole/out py ml/pothole/train.py
py ml/tools/webgpu_fix.py ml/pothole/out/pothole.onnx web/public/models/pothole-dfine-n.onnx
```

Benchmarks: see [BENCHMARKS.md](BENCHMARKS.md).
