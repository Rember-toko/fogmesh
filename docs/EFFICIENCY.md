# Efficiency: doing less work for the same live map

FogMesh polls: every open Drive, Routes and Operations screen asks for the hazard map every few seconds. With
Bengaluru on small hexagons (3,868 cells, about 150 KB of JSON), a naive client would move megabytes a minute and every
poll would scan DynamoDB. These are the techniques we use to keep the live map live while sending, reading and
computing far less. Each one is measured, and each runs on both deployments (AWS and the Cloudflare backup).

## Results (measured)
`node scripts/bench-polling.mjs <base-url> 20 1500` polls the Bengaluru map 20 times, 1.5 s apart, three ways.
Local backend, 19 Dec 2026:

| Situation | Naive (full JSON every poll) | gzip + ETag/304 | Two layers + gzip + ETag (what the app does) | Saving vs naive |
|---|---|---|---|---|
| Quiet city (no crowd reports) | 2,858 KB | 28.8 KB | 32.7 KB | **98.9%** |
| During the Bellandur fog demo (10 cars reporting) | 2,982 KB | 259.1 KB | **39.8 KB** | **98.7%** |

Deployed stack (Amplify → API Gateway → Lambda in Mumbai), 15 polls 2 s apart, 19 Dec 2026:

| Situation | Naive | gzip + ETag/304 | Two layers (the app) | Saving vs naive |
|---|---|---|---|---|
| Quiet city | 2,234 KB | 15.4 KB | 18.3 KB | **99.2%** |
| During the Bellandur fog demo | 2,192 KB | 195.2 KB | **36.8 KB** | **98.3%** |

On the same run, the shared snapshot served 33 of 63 reads (52%) without touching DynamoDB.

During the demo the full map changes every poll (crowd evidence fades every second), so ETags alone save nothing beyond
gzip. Splitting the map into two layers is what keeps it small: the base layer still came back `304` on 18 of 20 polls,
and the live layer averaged 1.9 KB.

Reproduce against the deployed stack:
`node scripts/bench-polling.mjs https://main.d1rfgvkfz9rlof.amplifyapp.com 20 3000`.

## 1. Two-layer hazard map (`GET /api/hazards?layer=base|live`)
- **Base layer:** the weather and air-quality prior for every hex. It only changes when the feed runs (every 30 min).
- **Live layer:** only hexes that hold crowd or camera evidence. That's tens of cells, not thousands.
- The client lays live cells over base cells (`fetchHazards` in `web/src/lib/data.ts`). A test checks that the merge
  equals the full fused map exactly (`backend/test/efficiency.test.ts`).
- Old clients that send no `layer` still get the merged map.

## 2. Conditional GETs (ETag / 304) that ignore the clock
- Every GET answer carries a weak ETag. A client that already has that version gets `304 Not Modified` with no body.
- The tag is a hash of the body *without* its own timestamp fields (`now`, `generatedAt`). Otherwise every answer
  would look new.
- The browser remembers the last body per URL and reuses it on a 304 (`web/src/lib/api.ts`).

## 3. gzip at the API (AWS)
- On API Gateway, JSON bodies over 2 KB are gzipped when the client accepts it (`API_GZIP=on`, set by CDK).
- The city map drops from about 150 KB to 11 KB. Cloudflare compresses at its edge, so the flag stays off there.

## 4. Shared one-second snapshot (server)
- Each warm Lambda keeps one DynamoDB snapshot of evidence and weather for 1 s. The hazard map, route scores,
  optimiser, advisory and position warnings all share it, for every client polling in that second.
- Any write on that instance drops the snapshot, so a driver's own report is never hidden. Failures are never cached.
- The hit rate is reported by `/api/health` (`cache`) and shown on the Operations screen's **Efficiency** card.

## 5. Adaptive polling (client)
- `usePoll` stretches its interval by 25% per unchanged answer, up to 2×, and snaps back as soon as anything changes.
- It pauses completely while the tab is hidden.

## 6. Spatial efficiency
- **Two hex sizes:** H3 resolution 9 (about 0.1 km²) in the city and resolution 8 (about 0.7 km²) on the highway, so
  detail goes where streets are dense.
- **16 weather points for 3,868 city cells:** each cell blends its 3 nearest points by inverse distance, instead of
  making thousands of weather calls. Together with the 30-minute schedule, this keeps all 56 points inside Open-Meteo's
  free daily quota.
- **Routes are fetched once** from Amazon Location (`scripts/fetch-routes.sh`) and scored in memory. No routing API
  call happens per user.

## 7. AI only when the situation changes (Amazon Bedrock)
- The advisory is cached for 10 minutes per *situation*: trip, priority, recommended route, rounded fog and visibility
  km, departure and PM2.5 band. A thousand drivers on the same trip in the same conditions cost one model call.
- Only computed facts are sent (a few hundred tokens), with `maxTokens` 120.
- After a failure there is a 5-minute back-off, and a labelled rule-based text is shown meanwhile.

## 8. On-device vision
- The detector runs in the browser. No video is uploaded, and there is no GPU server to pay for.
- At startup the worker times WebGPU against WebAssembly on the user's device and keeps the faster one.
- Only one frame is analysed at a time, and stale frames are dropped, so a slow phone never builds a backlog.
- A hazard must persist for 3 frames before it is reported. Only the confirmed hazard (a few bytes) goes to the API.
