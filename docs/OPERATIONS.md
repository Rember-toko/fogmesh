# Operations

Region `ap-south-1` (Mumbai), one CDK stack `FogMesh`. Live IDs and URLs are written to `cdk-outputs.json` on every
deploy. That file is git-ignored because it contains the account number.

## Deployed

| Piece | Where |
|---|---|
| Web app | AWS Amplify Hosting, branch `main`: https://main.d1rfgvkfz9rlof.amplifyapp.com (zip deployment from `scripts/deploy.sh`) |
| API | Amazon API Gateway HTTP API: https://u3z5npjnab.execute-api.ap-south-1.amazonaws.com |
| Compute | AWS Lambda, Node 22 arm64: api, fuse, feeds, demo, scenario worker, aggregate, static |
| Routing and search | Amazon Location Service Routes v2 and Places v2 (IAM, from the api Lambda); Maps v2 key `fogmesh-maps-v2` |
| State | Amazon DynamoDB table `FogMesh` (on-demand, TTL), see [ARCHITECTURE.md](ARCHITECTURE.md#data-model-one-dynamodb-table) |
| Ingest | Amazon SQS `ObservationsQueue` + DLQ |
| Schedules | Amazon EventBridge Scheduler: weather and air-quality feed every 30 min |
| Scenarios | AWS Step Functions (Map, concurrency 3), results in Amazon S3 (14-day lifecycle) |
| Advisory | Rule-based text built from the optimiser's numbers, in the api Lambda (no model call, no cost) |
| Cost guard | AWS Budgets $40/month with alerts; API Gateway throttling 50 rps, burst 100 |

## Deploy and verify

```bash
aws sts get-caller-identity      # signed in?
npm run deploy                   # tests, web build, CDK deploy, feed prime, Amplify deployment
A=https://main.d1rfgvkfz9rlof.amplifyapp.com
curl -s $A/api/health
curl -s "$A/api/places?q=Whitefield&lat=12.97&lng=77.6" | head -c 200
curl -s -X POST $A/api/navigate -H 'content-type: application/json' \
  -d '{"from":[77.6701,12.8452],"to":[77.7499,12.9698],"priority":"safety"}' | head -c 300
curl -sI $A/ | grep -i cross-origin   # COOP/COEP, needed by the on-device detector
```

Tear down: `cd infra && npx cdk destroy FogMesh` (every data resource uses `RemovalPolicy.DESTROY`).

## Deployment log

| Date (IST) | Event | Outcome |
|---|---|---|
| 18 Dec | First deploy | CloudFront, SSM and CloudWatch returned `OptInRequired` on the new account. API Gateway plus a static Lambda front S3; alarms are skipped until CloudWatch is enabled |
| 18 Dec | Lambda concurrency | The account limit is 10, so the Step Functions Map concurrency is 3 |
| 19 Dec | Amplify Hosting | The web app moved to Amplify (zip deployment). The Windows AWS CLI added `\r` to the upload URL; `deploy.sh` strips it |
| 19 Dec | Map key | Amazon Location would not change an in-use key's referers, so `fogmesh-maps-v2` was added |
| 19 Dec | Bedrock | `Converse` returned "Operation not allowed" for every model; the advisory falls back to labelled rules |
| 19 Dec | Efficiency | Two-layer map, ETag/304, shared 1 s snapshot: polling traffic down about 99 % ([ARCHITECTURE.md](ARCHITECTURE.md#efficiency)) |
| 19 Dec | Navigation | `POST /api/navigate` and `GET /api/places` added: Amazon Location Routes v2 and Places v2 with live weather scoring. The IAM policy is scoped to `geo-routes:CalculateRoutes`, `geo-places:SearchText` and `geo-places:ReverseGeocode` |
| 19 Dec | Report latency | On an idle queue, the SQS event source took about 20 s to hand reports to the fuse Lambda (batch size 25 requires a batching window). Now batch size 10 with no window: 66–328 ms to DynamoDB, 0.2–0.5 s to the map |
| 19 Dec | Pothole model v2 | Retrained on MakeML + MWPD (3,329 images): mAP50 0.49 → 0.71 on unseen multi-weather images |
| 19 Dec | Dashcam | Frame-by-frame analysis of any driving video, with voice, notification or silent alerts; the visibility meter is calibrated on DAWN |
| 20 Dec | Advisory | Bedrock removed (it is paid on this account); the advisory is now rule-based only |
| 20 Dec | Places | `SearchText` without a position returned 500; it now biases to the centre of India and filters to India |
