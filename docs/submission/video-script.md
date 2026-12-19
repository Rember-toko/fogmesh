# FogMesh demo video: team script (target 2:50, hard limit under 3:00)

Three voices, one screen recording. **Salman** tells the driver's story, **Varun** explains what runs on AWS, and
**Teammate 3** covers the city routing, cameras and simulations. Every number below was checked on the live AWS
deployment on 19 Dec 2026.

| Code | Who | Shots | Words |
|---|---|---|---|
| **S** | Salman Zaheer (@salmanzaheerabdics23-wq) | 1, 2, 4 | about 110 |
| **V** | Varun Ganekal (@Rember-toko) | 3, 8, 9 | about 140 |
| **T** | Teammate 3 (add name) | 5, 6, 7 | about 140 |

If the third teammate can't record, Varun reads shots 5–7.

---

## 1. Set up (30 minutes before)

**Tools (all free on Windows)**
- **Screen:** Recordly or OpenScreen, for automatic zoom on clicks. OBS also works; add zooms in the editor.
- **Edit:** Clipchamp (built into Windows 11): cuts, captions, title cards and quiet background music.
- **Voice:** each person records their own lines as a phone voice memo, in a quiet room, phone 20 cm from the mouth.
  Name the files `01-S.m4a`, `03-V.m4a`, `05-T.m4a` and so on, by shot number.

**Screen**
- 1920×1080, 60 fps. Browser full screen (F11), zoom 110%, light theme, bookmarks bar hidden, notifications off (Focus).
- Record the **AWS site**: https://main.d1rfgvkfz9rlof.amplifyapp.com. Never record localhost or the Cloudflare backup.
- For shot 4, open the Drive page in a narrow window (about 430×900) or DevTools device mode (Pixel 7), so it reads as a phone.

**Tabs, in this order**
1. Home page
2. Live map (`/ops`), top bar set to **Delhi–Agra**
3. Drive (`/drive`), phone-sized window, Delhi–Agra
4. Plan (`/routes`), Bengaluru
5. Cameras (`/vision`): open it 2 minutes early so the models finish loading
6. What-if (`/scenarios`)
7. AWS console, region **Asia Pacific (Mumbai)**, logged in:
   - Step Functions → `fogmesh-scenarios` → latest execution → **Graph view**
   - DynamoDB → Tables → `FogMesh` → **Explore table items**
   - Lambda → Functions (type `FogMesh` in the search box)
   - Amplify → `fogmesh` → `main` → deployment history
   - Do **not** open CloudWatch or Bedrock: the account can't use them yet, and the error page would show.

**Data, in this order**
1. T-10 min: Live map → **Reset**.
2. T-10 min: What-if → **Run** (20 seeds × 4 fleets). It finishes in about 10 s and gives shot 8 a fresh green execution.
3. T-3 min (only for shot 5): switch to **Bengaluru** → Live map → **Run demo**, switch back to **Delhi–Agra**.
   The Bengaluru fog takes about 1.5 minutes to build, so it is ready when you reach shot 5.
4. Shot 3 starts the Delhi–Agra demo live, on camera.

Record each shot as its own clip. A shot that goes wrong is then cheap to redo.

---

## 2. Shot list

| # | Time | Who | On screen (exact clicks) | Line |
|---|---|---|---|---|
| 1 | 0:00–0:14 | S | Home page title ("See the fog before you're in it."). Slow zoom. Cut to the Live map on Delhi–Agra. | "It's 5 AM on the Delhi–Agra expressway. A truck driver has 60 kilometres to go, and a fog bank three kilometres wide has just formed ahead. No weather app can see it. The cars that just drove through it can." |
| 2 | 0:14–0:28 | S | Live map. Click the **Env feeds** chip so only live weather and air quality shows. Hover one hex to show its tooltip. | "This is FogMesh: a live twin of the corridor. Two thousand three hundred hexagons on four real routes, with live weather and air quality from Open-Meteo as the background picture." |
| 3 | 0:28–0:58 | V | Click **Run demo**. Purple SIM cars move; within about 30 s the hexes near km 72 fill in blue and the **Warnings** list fills with SIM rows. Click **Simulated** off and on once. | "Here, ten simulated cars, clearly tagged SIM, drive into a fog bank. Each report goes through the real pipeline: API Gateway, an SQS queue, and a Lambda that fuses the evidence into DynamoDB. Watch the fog bank appear and firm up as confidence grows. Every record is real, simulated or environmental, and you can filter by each." |
| 4 | 0:58–1:18 | S | Phone-sized **Drive**. Source **Demo** → **Start**. The banner reads **Dense fog ahead · in about 10 km** with three advice lines, read aloud. Tap **Fog**: the toast says "On the shared map in about 1 s". | "For our truck driver, this is what changes. A spoken warning, nearly ten kilometres before the fog, with what to do: slow down, low beams, keep a bigger gap. And if they see fog first, one tap puts it on the shared map in about a second, for everyone behind them." |
| 5 | 1:18–1:43 | T | Top bar → **Bengaluru**. **Plan**, trip **Electronic City ↔ Whitefield**. Fog hexes over Bellandur. The card says **Take this route: Koramangala + Old Airport Road** with the reason. Flip **Avoid fog → Avoid smog** and back. Point at **When to leave**. | "The same twin runs a whole city. In Bengaluru, lake fog over Bellandur closes in on the Outer Ring Road. Plan compares every route for every departure over the next six hours, takes you around the fog for four extra minutes, says why in plain words, and tells you the best time to leave." |
| 6 | 1:43–2:03 | T | **Cameras**, Hebbal camera (SAMPLE FEED badge): boxes on cars and people. Click **Potholes**: red boxes. Drag **Add fog** to the right and watch detections drop. | "Cameras add a second sense. A detector runs right in the browser: vehicles, people, animals, and potholes from a model we trained. The video never leaves the device. Now add fog, and the detections fade. That is exactly why FogMesh also asks drivers." |
| 7 | 2:03–2:23 | T | **What-if**: the three charts, the **SIMULATED** badge, then play the replay and flip **FogMesh map ↔ Synthetic truth**. | "Does it help? Step Functions runs eighty synthetic nights in parallel, with the same fusion code. With forty cars reporting, FogMesh caught ninety-seven percent of fog banks, and cut unwarned time in low visibility about six times. These are simulated results, and the screen says so." |
| 8 | 2:23–2:45 | V | AWS console, quick cuts (about 5 s each): Step Functions **Graph view** (Map state, all green) → DynamoDB items (`CELL#live` hazard cells and a `VEH` vehicle item, each with its `ttl`) → Lambda functions list → Amplify deployment history. | "All of it runs on AWS in Mumbai. Amplify hosts the app, API Gateway and Lambda take the reports, SQS absorbs bursts, DynamoDB holds the twin with short expiry times so we never keep anyone's trip, EventBridge pulls the weather every thirty minutes, and Step Functions runs the simulations." |
| 9 | 2:45–2:55 | V | README architecture diagram (2 s), then the end card: **FogMesh** · repo URL · live URL · "Varun Ganekal · Salman Zaheer · Teammate 3". | "FogMesh. See the fog before you drive into it. Thanks for watching." |

**Word count:** about 390 words, so 2:50 at 140 words a minute. If you run long, cut the last sentence of shot 3 first,
then the "Now add fog" sentence of shot 6.

---

## 3. Lines by person (rehearse these)

### Salman (S)
1. "It's 5 AM on the Delhi–Agra expressway. A truck driver has 60 kilometres to go, and a fog bank three kilometres wide
   has just formed ahead. No weather app can see it. The cars that just drove through it can."
2. "This is FogMesh: a live twin of the corridor. Two thousand three hundred hexagons on four real routes, with live
   weather and air quality from Open-Meteo as the background picture."
4. "For our truck driver, this is what changes. A spoken warning, nearly ten kilometres before the fog, with what to do:
   slow down, low beams, keep a bigger gap. And if they see fog first, one tap puts it on the shared map in about a
   second, for everyone behind them."

### Varun (V)
3. "Here, ten simulated cars, clearly tagged SIM, drive into a fog bank. Each report goes through the real pipeline: API
   Gateway, an SQS queue, and a Lambda that fuses the evidence into DynamoDB. Watch the fog bank appear and firm up as
   confidence grows. Every record is real, simulated or environmental, and you can filter by each."
8. "All of it runs on AWS in Mumbai. Amplify hosts the app, API Gateway and Lambda take the reports, SQS absorbs bursts,
   DynamoDB holds the twin with short expiry times so we never keep anyone's trip, EventBridge pulls the weather every
   thirty minutes, and Step Functions runs the simulations."
9. "FogMesh. See the fog before you drive into it. Thanks for watching."

### Teammate 3 (T)
5. "The same twin runs a whole city. In Bengaluru, lake fog over Bellandur closes in on the Outer Ring Road. Plan
   compares every route for every departure over the next six hours, takes you around the fog for four extra minutes,
   says why in plain words, and tells you the best time to leave."
6. "Cameras add a second sense. A detector runs right in the browser: vehicles, people, animals, and potholes from a
   model we trained. The video never leaves the device. Now add fog, and the detections fade. That is exactly why
   FogMesh also asks drivers."
7. "Does it help? Step Functions runs eighty synthetic nights in parallel, with the same fusion code. With forty cars
   reporting, FogMesh caught ninety-seven percent of fog banks, and cut unwarned time in low visibility about six times.
   These are simulated results, and the screen says so."

**Delivery:** smile slightly while speaking (it carries in the voice), pause one beat between sentences, and say numbers
slowly. One clean take per shot is enough. Don't read all three shots in one go.

---

## 4. Edit (Clipchamp)
1. Import the screen clips and the voice files. Put each voice file under its shot and trim the screen clip to match.
2. Speed up any waiting (fog building, models loading) to 4–6× and put a small "4× speed" label in a corner.
3. Add zooms on the moments that matter, if the recorder didn't: the warning banner, the toast time, "Take this route",
   the 97% chart, the green Step Functions graph.
4. Captions: Clipchamp's **Auto captions**, then fix the names (FogMesh, Bellandur, Koramangala, DynamoDB).
5. Music: one quiet track from the Clipchamp library at about 10% volume, under the voice.
6. Lower-third name tags the first time each person speaks: "Salman Zaheer · driver experience",
   "Varun Ganekal · AWS architecture", "Teammate 3 · routing and simulation".
7. Every SIM screen must show its purple SIM or SIMULATED badge. Don't crop it out.
8. Export 1080p. Check the length is under **2:59**.

---

## 5. Upload and finish
- YouTube → **Unlisted** (or Public). Title: **FogMesh: see the fog before you drive into it (AWS Winter Hacks)**.
- Thumbnail: `docs/media/thumbnail.png`.
- Description:
  ```
  FogMesh is a crowd-sensed fog and smog digital twin for Bengaluru and the Delhi–Agra highway, built serverless on AWS
  (Amplify, API Gateway, Lambda, SQS, DynamoDB, EventBridge Scheduler, Step Functions, S3, Amazon Location Service).
  Live: https://main.d1rfgvkfz9rlof.amplifyapp.com
  Code: https://github.com/Rember-toko/fogmesh
  Simulated vehicles and results are labelled SIM / SIMULATED in the video.
  ```
- Open the link in a private window while signed out, and check it plays with captions.
- Put the link in the README (the `Demo video:` line, plus the thumbnail snippet in the comment under the GIF) and in the
  writeup's first line.

## Fallbacks while recording
- Fog slow to appear: wait; it builds over about 30 s. Don't cut away early (speed it up in the edit).
- No Drive warning: you are past the fog or too far before it. Press **Start** again; the warning appears inside 12 km.
- Live scenario run slow: the What-if page shows the last finished run. That is fine to show.
- Basemap doesn't load: the routes and hexes still show on the plain map. Reload the tab once.
- Something broken on camera: Live map → **Reset**, wait 30 s, redo that shot only.
