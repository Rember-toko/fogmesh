# Pre-submit checklist (deadline Sun 20 Dec 2026, 23:59 IST; aim for 20:00)

## Deploy and verify (AWS)
- [x] `bash scripts/deploy.sh` deploys the stack and the Amplify site: https://main.d1rfgvkfz9rlof.amplifyapp.com (API Gateway URL https://u3z5npjnab.execute-api.ap-south-1.amazonaws.com still works). No bootstrap, CloudFront or SSM needed.
- [ ] Bedrock: `aws bedrock-runtime converse --region ap-south-1 --model-id in.anthropic.claude-haiku-5-5 ...` works (on 19 Dec it returned "Operation not allowed"). Then Routes shows "Written by Amazon Bedrock".
- [ ] Optional, once CloudWatch is enabled on the account (`aws cloudwatch describe-alarms` works; on 19 Dec it still said `OptInRequired`): re-run `bash scripts/deploy.sh` to add the alarms and the `FogMesh` dashboard.
- [ ] Open SiteUrl on a phone. The Amazon Location basemap loads, not the plain dark fallback.
- [ ] Live map → Env feed shows **OK**, updated within 30 minutes. Check both cities with the top-bar switch.
- [ ] Drive → tap **Fog** → the toast shows "On the shared map in … s" → the cell appears on Ops.
- [x] Live map → **Run demo** (Delhi–Agra) → fog near km 72 within about 30 s, and SIM warnings appear in the feed. (19 Dec: 41 live cells; a car at km 60 got "Dense fog ahead, high, 9.7 km".)
- [x] Bengaluru → Live map → **Run demo** → fog over Bellandur on the ORR; Plan → Electronic City ↔ Whitefield switches to Koramangala + Old Airport Road within about 2 min. (19 Dec, recorded in `docs/media/demo.gif`.)
- [ ] Plan (Routes) → fits one screen on a laptop; trip picker, Avoid fog / Avoid smog, advisory, route bars and When to leave all show.
- [ ] Cameras → a Bengaluru camera feed shows boxes within about 20 s; Potholes source shows pothole boxes; the HUD shows WASM ×N or WebGPU.
- [x] Scenarios → run 20 seeds × 4 fleets → SUCCEEDED, and the charts plus replay load from `/results/…`. (19 Dec: 80 runs in 7 s; 40 cars → 97% of fog banks detected vs 0% without.)
- [ ] If the dashboard was added: it shows data, and no alarms are in ALARM except feed alarms waiting for their first data.
- [x] Load test run against the deployed stack; table in the README under "Benchmarks". Run `POST /api/demo/reset` before recording.
- [x] Check spend in Billing and the budget email. (19 Dec: $0.00 so far, about $160 of Free-plan credits left.)

## Backup (Cloudflare, only if AWS fails on the day)
- [x] `cd cloudflare && npm run deploy` → https://fogmesh.shelf-inventory.workers.dev serves the same app (health, demo, scenarios, optimiser, vision checked).
- [ ] If used: say so in the writeup. The rules require AWS hosting, so the AWS URL stays the primary link.

## Video
- [ ] Record with the team script in [video-script.md](video-script.md): Salman shots 1, 2, 4; Varun 3, 8, 9; teammate 3 shots 5–7.
- [ ] Upload to YouTube with `docs/media/thumbnail.png`; put the link in the README and writeup.

## Repo
- [x] Commits authored as Varun Ganekal (GitHub noreply); local build and testing credited to @salmanzaheerabdics23-wq (README Team section and a Co-authored-by trailer).
- [ ] Each teammate makes at least one commit from their own GitHub account (the rules ask for visible teamwork). Add the third teammate to the README Team table.
- [ ] Every commit is dated 17–20 Dec 2026. Check with `git log --format='%ad %an %s'`.
- [ ] README: live URL, video link and benchmark table filled in. Remove the "pending" notes.
- [ ] `git grep -n -i "secret\|password\|AKIA"` finds nothing. `web/public/config.json` is not committed.
- [x] Public GitHub repo created and pushed, with the MIT licence visible: https://github.com/Rember-toko/fogmesh
- [x] CREDITS.md and the writeup list the AI tools used, as the rules require.

## Video and writeup
- [ ] Recorded from the deployed site, following `docs/submission/video-script.md`. Under 3:00.
- [ ] AWS console visible in the video: Step Functions, DynamoDB, and CloudWatch (dashboard if enabled, otherwise Lambda → Monitor or the fuse function's log group).
- [ ] YouTube **Unlisted**, and checked in a signed-out private window.
- [ ] Writeup pasted from `docs/submission/writeup.md`, with links filled in.
- [ ] No real-world statistic without a primary source. The writeup currently has none, so keep it that way.

## After submitting
- [ ] Leave the stack running until judging ends, then `cd infra && npx cdk destroy`.
- [ ] Recommended: stop using the root user. Create an IAM Identity Center user with MFA.
