# FogMesh demo video: team script (target 2:50, hard limit under 3:00)

Three voices, one screen recording, all on the **live AWS site**: https://main.d1rfgvkfz9rlof.amplifyapp.com.
- **Salman** tells the driver's story and drives the Navigate flow.
- **Teammate 3** shows the dashcam and the benchmarks.
- **Varun** explains what runs on AWS.

| Code | Who | Shots | Words |
|---|---|---|---|
| **S** | Salman Zaheer (@salmanzaheerabdics23-wq) | 1, 2, 4 | about 130 |
| **T** | Teammate 3 (add name) | 5, 6 | about 110 |
| **V** | Varun Ganekal (@Rember-toko) | 3, 7, 8 | about 140 |

If the third teammate can't record, Varun reads shots 5–6.

---

## 1. Set up (20 minutes before)

**Tools (all free on Windows)**
- **Screen:** Recordly or OpenScreen, for automatic zoom on clicks. OBS also works; add zooms in the editor.
- **Edit:** Clipchamp (built into Windows 11).
- **Voice:** each person records their own lines as a phone voice memo, in a quiet room, phone 20 cm from the mouth.
  Name the files by shot number: `01-S.m4a`, `03-V.m4a` and so on.

**Screen**
- 1920×1080, 60 fps. Browser full screen (F11), zoom 110%, bookmarks bar hidden, notifications off (Focus).
- Allow the site to use notifications once (for shot 5).
- Turn system sound **on** while recording. The voice directions are part of the demo; lower them in the edit.

**Tabs, in this order**
1. Navigate (`/`)
2. Dashcam (`/dashcam`). Open it 2 minutes early so the models finish loading.
3. GitHub README, scrolled to **Benchmarks**
4. AWS console, region **Asia Pacific (Mumbai)**, logged in:
   - Lambda → Functions (type `FogMesh` in the search box) → `FogMesh-ApiFn…` → **Monitor** tab
   - DynamoDB → Tables → `FogMesh` → **Explore table items** (`CELL#live` items)
   - Amazon Location → **Routes** (or the API keys page)
   - Amplify → `fogmesh` → `main` → deployment history
   - Do **not** open CloudWatch or Bedrock: the account can't use them yet, and the error page would show.

**Before each take:** Live map → **Reset**, so the map has no old simulated fog.

Record each shot as its own clip. A shot that goes wrong is then cheap to redo.

---

## 2. Shot list

| # | Time | Who | On screen (exact clicks) | Line |
|---|---|---|---|---|
| 1 | 0:00–0:15 | S | Navigate. Type **Delhi** in the first box, **Agra** in the second. Three routes appear; the cards show smog. | "It's 5 AM. A truck driver is leaving Delhi for Agra. Their map knows the traffic, but not that the fog will close in near Mathura in forty minutes, or that the air on the way is very poor." |
| 2 | 0:15–0:40 | S | Click **Electronic City → Whitefield** under Quick trips. Point at the three route cards (ETA, "Clear all the way" or fog lines), the **Safest / Fastest / Cleanest air** switch, and the reason box. | "FogMesh is navigation for fog and smog. Pick where you're going and what matters: safest, fastest, or cleanest air. Every route is checked against the weather for the minute you'll actually reach each stretch, plus fog reported by drivers ahead. And it tells you why it picked a route." |
| 3 | 0:40–1:00 | V | Stay on the plan. Slowly zoom on the route card and the small print "Routes: Amazon Location Service · Weather: Open-Meteo". | "Behind this, one call to our API on AWS. Amazon Location gives real routes with live traffic and turn-by-turn steps. A Lambda samples each route every kilometre and a half, reads the forecast for the time you'll pass, and merges in the crowd fog map from DynamoDB, all in about three seconds." |
| 4 | 1:00–1:40 | S | **Start**. The black direction banner and the spoken direction. Set speed **20×**. Click **Simulate fog reports ahead**. Wait for the fog hexes, the **Dense fog in …** banner (spoken), then **Safer route found** → **Switch now**. | "Start, and it guides you turn by turn, by voice. Now some cars ahead report dense fog. These are simulated and tagged SIM, but they go through the real pipeline. Within seconds, FogMesh warns me with a safe speed, and finds a road around it. One tap, or it switches on its own after ten seconds." |
| 5 | 1:40–2:05 | T | Dashcam. Click **Motorway in fog** → **Analyse**: boxes on the car, Visibility **Poor**, the alert card, spoken. Click the alert button to **Notifications only** and replay: a system notification appears and nothing is spoken. | "Now any dashcam video. FogMesh reads every frame right on the phone: cars, people, animals, potholes, and how far you can see. Here visibility is poor, and it says so. If you'd rather not hear it, switch to notifications only. Same alerts, no voice. The video never leaves the device." |
| 6 | 2:05–2:20 | T | GitHub README, **Benchmarks** table. Point at the pothole row and the DAWN fog row. | "And we measured it, on data the models never saw: potholes in rain and at night, road users in real fog. We even dropped one test set when we found it overlapped our training data." |
| 7 | 2:20–2:45 | V | AWS console, quick cuts (about 5 s each): Lambda functions list → DynamoDB items (`CELL#live` cells with their `ttl`) → Amazon Location → Amplify deployment history. | "All of it runs on AWS in Mumbai. Amplify hosts the app, API Gateway and Lambda run the routing, Amazon Location gives routes and places, SQS and DynamoDB hold the live fog map with short expiry times so we never keep anyone's trip, and EventBridge refreshes the weather every thirty minutes." |
| 8 | 2:45–2:55 | V | End card: **FogMesh** · live URL · repo URL · "Varun Ganekal · Salman Zaheer · Teammate 3". | "FogMesh. See the fog before you drive into it." |

**Word count:** about 380 words, so 2:45 at 140 words a minute. If you run long, cut the last sentence of shot 3 first,
then the last sentence of shot 6.

---

## 3. Lines by person (rehearse these)

### Salman (S)
1. "It's 5 AM. A truck driver is leaving Delhi for Agra. Their map knows the traffic, but not that the fog will close in
   near Mathura in forty minutes, or that the air on the way is very poor."
2. "FogMesh is navigation for fog and smog. Pick where you're going and what matters: safest, fastest, or cleanest air.
   Every route is checked against the weather for the minute you'll actually reach each stretch, plus fog reported by
   drivers ahead. And it tells you why it picked a route."
4. "Start, and it guides you turn by turn, by voice. Now some cars ahead report dense fog. These are simulated and tagged
   SIM, but they go through the real pipeline. Within seconds, FogMesh warns me with a safe speed, and finds a road
   around it. One tap, or it switches on its own after ten seconds."

### Teammate 3 (T)
5. "Now any dashcam video. FogMesh reads every frame right on the phone: cars, people, animals, potholes, and how far you
   can see. Here visibility is poor, and it says so. If you'd rather not hear it, switch to notifications only. Same
   alerts, no voice. The video never leaves the device."
6. "And we measured it, on data the models never saw: potholes in rain and at night, road users in real fog. We even
   dropped one test set when we found it overlapped our training data."

### Varun (V)
3. "Behind this, one call to our API on AWS. Amazon Location gives real routes with live traffic and turn-by-turn steps.
   A Lambda samples each route every kilometre and a half, reads the forecast for the time you'll pass, and merges in
   the crowd fog map from DynamoDB, all in about three seconds."
7. "All of it runs on AWS in Mumbai. Amplify hosts the app, API Gateway and Lambda run the routing, Amazon Location gives
   routes and places, SQS and DynamoDB hold the live fog map with short expiry times so we never keep anyone's trip, and
   EventBridge refreshes the weather every thirty minutes."
8. "FogMesh. See the fog before you drive into it."

---

## 4. Edit (Clipchamp)
1. Import the screen clips and the voice files. Put each voice file under its shot and trim the screen clip to match.
2. Speed up the waits (route loading, fog building) to 4–6× and put a small "4× speed" label in a corner.
3. Zoom in on: the route cards, the direction banner, the fog banner, *Safer route found*, the dashcam alert, the
   benchmark table.
4. Captions: **Auto captions**, then fix the names (FogMesh, Whitefield, Mathura, DynamoDB).
5. Music: one quiet track at about 10% volume under the voice. Keep the app's own spoken directions audible but soft.
6. Lower-third name tags the first time each person speaks.
7. Every simulated screen must show its SIM badge. Don't crop it out.
8. Export 1080p. Check the length is under **2:59**.

## 5. Upload and finish
- YouTube → **Unlisted** (or Public). Title: **FogMesh: navigation for fog and smog (AWS Winter Hacks)**.
- Thumbnail: `docs/media/thumbnail.png`.
- Description:
  ```
  FogMesh is navigation for drivers in fog and smog: routes from Amazon Location Service scored against the weather for
  the time you reach each stretch, crowd fog reports, and on-device dashcam alerts. Serverless on AWS (Amplify, API
  Gateway, Lambda, SQS, DynamoDB, EventBridge Scheduler, Step Functions, Amazon Location Service).
  Live: https://main.d1rfgvkfz9rlof.amplifyapp.com
  Code: https://github.com/Rember-toko/fogmesh
  Simulated reports are labelled SIM in the video.
  ```
- Put the link in the README (`Demo video:` line) and in the writeup's first line.

## Fallbacks while recording
- **No fog banner after *Simulate fog reports ahead*.** Wait about 10 s: the reports go through SQS and the fuse Lambda. If
  it still doesn't appear, press it again.
- **No *Safer route found*.** On a road with no alternative, you only get the warning. Use Electronic City → Whitefield.
- **No dashcam alert.** Make sure the models finished loading (the chip shows WASM or WebGPU), then press Analyse again.
- **Something broken on camera.** Live map → **Reset**, wait 30 s, redo that shot only.
