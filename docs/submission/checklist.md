# Pre-submit checklist (deadline Sun 20 Dec 2026, 23:59 IST; aim for 20:00)

## Deploy and verify (AWS)
- [x] `bash scripts/deploy.sh` finishes and prints SiteUrl (https://u3z5npjnab.execute-api.ap-south-1.amazonaws.com). No bootstrap, CloudFront or SSM needed.
- [ ] Optional, once CloudWatch is enabled on the account (`aws cloudwatch describe-alarms` works): re-run `bash scripts/deploy.sh` to add the alarms and the `FogMesh` dashboard.
- [ ] Open SiteUrl on a phone. The Amazon Location basemap loads, not the plain dark fallback.
- [ ] Ops → Env feed shows **OK**, updated within 15 minutes.
- [ ] Drive → tap **Fog** → the toast shows "On the shared map in … s" → the cell appears on Ops.
- [ ] Ops → **Run demo** → fog near km 72 within about 30 s, and SIM warnings appear in the feed.
- [ ] Routes → a recommended route with a "why" line and the When-to-leave chart; Safety/Health flip works.
- [ ] Vision → City clip shows boxes within about 20 s; Potholes source shows pothole boxes; the HUD shows WASM ×N or WebGPU.
- [ ] Scenarios → run 20 seeds × 4 fleets → SUCCEEDED, and the charts plus replay load from `/results/…`.
- [ ] If the dashboard was added: it shows data, and no alarms are in ALARM except feed alarms waiting for their first data.
- [x] Load test run against the deployed stack; table in the README under "Benchmarks". Run `POST /api/demo/reset` before recording.
- [ ] Check spend in Billing and the budget email. The expected total is a few dollars at most.

## Backup (Cloudflare, only if AWS fails on the day)
- [x] `cd cloudflare && npm run deploy` → https://fogmesh.shelf-inventory.workers.dev serves the same app (health, demo, scenarios, optimiser, vision checked).
- [ ] If used: say so in the writeup. The rules require AWS hosting, so the AWS URL stays the primary link.

## Repo
- [ ] Commit author is your real names or GitHub noreply emails, not the placeholder "FogMesh Team".
- [ ] Every commit is dated 17–20 Dec 2026. Check with `git log --format='%ad %an %s'`.
- [ ] README: live URL, video link and benchmark table filled in. Remove the "pending" notes.
- [ ] `git grep -n -i "secret\|password\|AKIA"` finds nothing. `web/public/config.json` is not committed.
- [ ] Public GitHub repo created and pushed, with the MIT licence visible.
- [ ] CREDITS.md lists the AI tools used: Claude Code with Claude Opus 5.5, and Codex CLI for review.

## Video and writeup
- [ ] Recorded from the deployed site, following `docs/submission/video-script.md`. Under 3:00.
- [ ] AWS console visible in the video: Step Functions, DynamoDB, and CloudWatch (dashboard if enabled, otherwise Lambda → Monitor or the fuse function's log group).
- [ ] YouTube **Unlisted**, and checked in a signed-out private window.
- [ ] Writeup pasted from `docs/submission/writeup.md`, with links filled in.
- [ ] No real-world statistic without a primary source. The writeup currently has none, so keep it that way.

## After submitting
- [ ] Leave the stack running until judging ends, then `cd infra && npx cdk destroy`.
- [ ] Recommended: stop using the root user. Create an IAM Identity Center user with MFA.
