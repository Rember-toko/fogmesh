# Operations runbook and deployment log

Everything needed to run FogMesh entirely on AWS, redeploy it, or move off the Cloudflare backup.
Region: `ap-south-1` (Mumbai). One CDK stack: `FogMesh`.

## What is deployed

| Piece | Where | Notes |
|---|---|---|
| Web app (submission URL) | **AWS Amplify Hosting**, app `d1rfgvkfz9rlof`, branch `main`: https://main.d1rfgvkfz9rlof.amplifyapp.com | Manual zip deployment from `scripts/deploy.sh`, no Git connection. Rewrites `/api/*` and `/results/*` to API Gateway; sets COOP/COEP |
| API and fallback front door | **API Gateway HTTP API**: https://u3z5npjnab.execute-api.ap-south-1.amazonaws.com | `/api/*` goes to the API Lambda; other paths go to a static Lambda serving the same build from private S3 |
| Compute | Lambda (Node 22, arm64): api, fuse, feeds, demo, scenario worker, aggregate, static | API Lambda env: `API_GZIP=on`, `ADVISORY_MODEL_ID=in.anthropic.claude-haiku-5-5` |
| State | DynamoDB table `FogMesh` (on-demand, TTL) | Single table; positions expire after 10 min, evidence after 6 h, advisories after 10 min |
| Ingest | SQS `ObservationsQueue` + DLQ | Partial-batch retries |
| Schedules | EventBridge Scheduler, feeds every 30 min | Open-Meteo weather and air quality for 56 points |
| Scenarios | Step Functions (Map, concurrency 3), results in S3 | 14-day lifecycle on results |
| Maps and routes | Amazon Location: API key `fogmesh-maps-v2` (used by the app); routes fetched once | `fogmesh-maps` (v1) is kept unchanged on purpose; see the log below |
| AI advisory | Amazon Bedrock Converse (Claude Haiku, `in.` inference profile) | Blocked on the account at the moment; the app shows a labelled rule-based summary |
| Logs and traces | CloudWatch Logs (EMF metrics), X-Ray | Alarms and the dashboard deploy automatically once CloudWatch metrics are enabled on the account |
| Backup (not the submission) | Cloudflare Workers free plan: https://fogmesh.shelf-inventory.workers.dev | Same handlers inside one Durable Object; hourly feed cron; no Bedrock |

Live IDs and URLs are written to `cdk-outputs.json` by every deploy. That file is git-ignored because it contains the
account number.

## Deploy, redeploy, verify
```bash
aws login                      # or any credentials for the account; check with: aws sts get-caller-identity
bash scripts/deploy.sh         # tests, web build, CDK deploy, prime the feed, Amplify zip deployment
node scripts/bench-polling.mjs https://main.d1rfgvkfz9rlof.amplifyapp.com 20 3000   # efficiency check
```

Then follow `docs/submission/checklist.md` to verify. Quick checks:
```bash
A=https://main.d1rfgvkfz9rlof.amplifyapp.com
curl -s $A/api/health                                    # feed ok, points 56, cache stats
curl -s "$A/api/optimise?region=bangalore&trip=wf&profile=safety" | head -c 300
curl -sI $A/ | grep -i cross-origin                      # COOP/COEP present (needed by the detector)
```

Cloudflare backup: `cd cloudflare && npx wrangler deploy` (after `npm run build -w web`).

## Moving fully to AWS (dropping Cloudflare)
1. Use only the Amplify URL in the README, writeup and video. It already is the primary link.
2. Delete the Worker with `cd cloudflare && npx wrangler delete`, or leave it; it costs nothing and is labelled as a backup.
3. Nothing in the AWS stack depends on Cloudflare.

## Deployment log

| Date (IST) | Event | Outcome / fix |
|---|---|---|
| 18 Dec | First deploy | CloudFront, SSM and CloudWatch alarms/metrics returned `OptInRequired` on the new account. The stack fronts S3 with API Gateway plus a static Lambda; `deploy.sh` skips alarms until CloudWatch is enabled |
| 18 Dec | Lambda concurrency | The account limit is 10, so Step Functions Map concurrency is capped at 3 |
| 19 Dec | Cloudflare backup | Powertools needs `console.Console`, which Workers lack; aliased to small shims. Open-Meteo timeouts, so `getJson` retries 3× with a 15 s timeout |
| 19 Dec | Bengaluru + Amplify deploy | Amazon Location refused to change the in-use map key's referers (*"used in the last 7 days, set ForceUpdate"*), even with `forceUpdate` in CloudFormation. Left `fogmesh-maps` unchanged and added `fogmesh-maps-v2` |
| 19 Dec | Amplify zip upload | The Windows AWS CLI added `\r` to the upload URL (curl exit 3). `deploy.sh` strips it. The failed job had to be stopped (`aws amplify stop-job`) before the next deployment |
| 19 Dec | Bedrock | `Converse` returned "Operation not allowed" for every model (Claude and Amazon Nova). The advisory falls back to rules with a visible label. To retry: `aws bedrock-runtime converse --region ap-south-1 --model-id in.anthropic.claude-haiku-5-5 --messages '[{"role":"user","content":[{"text":"OK"}]}]'` |
| 19 Dec | Efficiency | Two-layer map, ETag/304, shared 1 s snapshot, adaptive polling. Bengaluru polling traffic is down 98.7% during the demo (see `docs/EFFICIENCY.md`) |
| 19 Dec | Demo assets | Full flow re-checked on AWS (Delhi–Agra demo and warning, Bengaluru reroute, 80-run scenario on Step Functions). README demo GIF (`docs/media/demo.gif`) and YouTube thumbnail recorded from the live site; team video script in `docs/submission/video-script.md` |
| 19 Dec | Simplification | Drive and Plan now share one route ranking (they disagreed on Electronic City ↔ Whitefield); `/api/routes` is removed. One hex layer and legend everywhere; the unused CloudFront option is removed; tabs are renamed Plan, Drive, Live map, Cameras, What-if. "Dense fog" is only used for high or severe fog. Line endings normalised to LF (`.gitattributes`) |
| 19 Dec | Feeds schedule | Moved from 15 to 30 min (AWS) and hourly (Cloudflare) to stay inside Open-Meteo's free quota with 56 points |

## Cost guard
- AWS Budgets: $40/month with email alerts.
- API Gateway stage throttling: 50 rps, burst 100.
- Everything is on-demand or serverless; idle cost is close to zero.

## Tear down (after judging)
```bash
cd infra && npx cdk destroy FogMesh        # removes the stack, including the Amplify app
cd ../cloudflare && npx wrangler delete     # optional
```
