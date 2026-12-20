# Pre-submit checklist (deadline Sun 20 Dec 2026, 23:59 IST; aim for 20:00)

## Deploy and verify (AWS)
- [x] `npm run deploy` deploys the stack and the Amplify site: https://main.d1rfgvkfz9rlof.amplifyapp.com
- [x] `POST /api/navigate` on AWS: Delhi → Agra gives 3 Amazon Location routes in 3.6 s, with live PM2.5 smog stretches (19 Dec).
- [x] `GET /api/places?q=Agra` returns Amazon Location Places results (19 Dec).
- [x] Dashcam on AWS: the motorway-fog clip reads **Poor** and alerts "Visibility dropping"; the city clip stays **Clear** with no false pothole alerts (19 Dec).
- [x] Navigate → Electronic City → Whitefield → **Start** → **Simulate fog reports ahead** → "Dense fog in 3.6 km, keep under 25 km/h", then **Safer route found**, auto-switch after 10 s (19 Dec, on AWS).
- [x] Phone check, emulated Pixel 7 on AWS (20 Dec): installable (standalone manifest, active service worker); GPS route Electronic City → Whitefield; spoken turn-by-turn, fog warning with safe speed, and off-route rerouting.
- [ ] Same check on a real phone (Add to Home Screen, then a short drive or walk).
- [x] Place search with no GPS fix no longer fails (20 Dec).
- [x] Scenarios → 20 seeds × 4 fleets → SUCCEEDED (19 Dec: 80 runs in 7 s).
- [x] Spend checked (19 Dec: $0.00, about $160 of Free-plan credits left).
- [ ] Run `POST /api/demo/reset` before recording.

## Video
- [x] Two-presenter call version: [call-script.md](call-script.md) (Varun shares, Salman narrates the intro, Dashcam and results).
- [ ] Or record with [video-script.md](video-script.md): Salman shots 1, 2, 4; Varun 3, 5–8.
- [x] AWS console visible: Amplify, API Gateway, Lambda, DynamoDB, Step Functions.
- [x] Under 3:00; YouTube **Unlisted**; checked in a signed-out private window.
- [x] Link added to the README, the writeup and the live site header.

## Repo
- [x] Public repo with the MIT licence: https://github.com/Rember-toko/fogmesh
- [x] README names the AI tools used and credits third-party data and code; full list in CREDITS.md.
- [x] Benchmarks on data the models never saw: `docs/BENCHMARKS.md`.
- [x] Each teammate makes at least one commit from their own GitHub account.
- [x] `git grep -n -i "secret\|password\|AKIA"` finds nothing (only `.gitignore`, docs and a lockfile hash).

## After submitting
- [ ] Leave the stack running until judging ends, then `cd infra && npx cdk destroy`.
- [ ] Stop using the root user: create an IAM Identity Center user with MFA.
