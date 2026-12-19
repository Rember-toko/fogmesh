# FogMesh demo video: shot-by-shot script (target 2:45, hard limit under 3:00)

**Rules for the recording**
- Record the **deployed** site (https://main.d1rfgvkfz9rlof.amplifyapp.com, AWS Amplify Hosting), not local mode. Judges must see AWS running.
- Screen at 1920×1080 with browser zoom at 110%. Hide bookmarks and notifications.
- Open these tabs in this order before you start:
  1. Drive page on a phone-sized window, or Chrome DevTools device mode on a Pixel 7.
  2. Live map page.
  3. Plan page and Cameras page (let Cameras finish loading its models first).
  4. What-if page.
  5. AWS console: Lambda → Functions list (the FogMesh functions), then Amplify → fogmesh → deployments. (CloudWatch is not available on our Free-plan account, so don't open it.)
  6. AWS console: Step Functions execution list.
  7. AWS console: DynamoDB table `FogMesh`, explore items.
- **2 minutes before recording:** press **Reset** in the Demo card. Start one scenario run (20 seeds × 4 fleets) so that a finished execution exists for shot 8.
- Record the voice-over separately (phone voice memo is fine), then lay it over the screen recording. Speak slowly, about 140 words a minute.
- Captions on. Every SIM screen must show its purple SIM / SIMULATED badge clearly.

| # | Time | On screen | Voice-over |
|---|---|---|---|
| 1 | 0:00–0:12 | Home page hero ("See the fog before you’re in it.") as the title card. Fade to the Live map zoomed on the Yamuna Expressway. | "It's 5 AM on the Delhi–Agra expressway, and a truck driver is about to hit a fog bank a few kilometres wide. Weather models can't see patches that small. The drivers already on the road can." |
| 2 | 0:12–0:22 | Live map with only the **Env feeds** chip on: cells coloured by live Open-Meteo PM2.5. Hover a cell to show the tooltip. | "FogMesh is a live digital twin of the corridor: 2,300 hexagons on four real routes, with live weather and air quality as the regional picture." |
| 3 | 0:22–0:52 | Click **Run demo**. Simulated cars (purple) move; within about 30 s, hexes near km 72 turn orange, then red. The Warnings list fills with SIM rows. Toggle **Simulated** off and on once. | "Ten simulated cars, tagged SIM, drive into a fog bank. Their reports go through the real pipeline: API Gateway, SQS and a Lambda that fuses evidence into DynamoDB. The fog bank appears, more solid as confidence grows, and cars behind it are warned. Every record is real, simulated or environmental, and you can filter by each." |
| 4 | 0:52–1:12 | Phone-sized **Drive** window. The banner reads **Dense fog ahead** (or **Fog ahead** for moderate fog), read aloud. Tap **Fog**: the toast shows "On the shared map in 0.8 s". | "The driver gets a spoken warning with advice for the hazard. One tap reports fog, and the app shows how long the report took to reach the map." |
| 5 | 1:12–1:37 | Switch the top bar to **Bengaluru** (run its demo on Ops a minute earlier). **Plan**, trip Electronic City ↔ Whitefield: small fog hexes over Bellandur, "Take this route: Koramangala + Old Airport Road", the advisory, route bars, **When to leave**. Flip **Avoid fog ↔ Avoid smog**. | "The same twin runs a whole city. In Bengaluru, lake fog over Bellandur closes in on the Outer Ring Road. The routing dashboard compares every route for every departure over the next six hours, picks the one that avoids the fog, says why in plain words, and tells you when it's best to leave." |
| 6 | 1:37–2:00 | **Cameras** page on the Hebbal camera feed (SAMPLE FEED badge): boxes on cars and people. Switch to **Potholes**: red pothole boxes and the alert. Drag **Add fog** up and watch detections thin out. | "Vision runs a DETR-style detector in the browser: vehicles, people, animals, and potholes from a model we fine-tuned. Nothing leaves the device. Add fog, and detections fade, which is exactly why FogMesh also asks drivers." |
| 7 | 2:00–2:25 | **What-if** page: the three charts, then press play on the replay and flip **FogMesh map ↔ Synthetic truth**. | "Does it help? The scenario engine runs hundreds of synthetic nights in parallel with the same fusion code. With 40 cars, FogMesh caught 97% of fog banks; the weather model alone caught none, by design. These are simulated results, and the screen says so." |
| 8 | 2:25–2:45 | AWS console, three quick cuts: the Step Functions execution graph (Map state, all green); the Lambda functions list and the Amplify deployment history; DynamoDB items (`CELL#live` and a `VEH` item with its TTL). | "It all runs on AWS in Mumbai: Amplify hosts the app, Step Functions runs the scenarios, Lambda and CloudWatch for the live pipeline, and DynamoDB for the twin, with short TTLs so we never store anyone's trip." |
| 9 | 2:45–2:52 | Architecture diagram from the README, then the end card: repo URL, "Built with AWS CDK · Open-Meteo CC BY 4.0 · Amazon Location Service · D-FINE (Apache-2.0)". | "FogMesh: see the fog before you drive into it. Thanks for watching." |

**Word count check:** the voice-over is about 390 words, about 2:45 at 140 words a minute. Speak briskly, or drop the last sentence of shot 3 if you run long.

**Fallbacks while recording**
- If the demo is slow to show fog, wait. The fog builds over about 15 ticks (30 s). Don't cut away early.
- If a live scenario run is slow, the Scenarios page shows the precomputed run. It is labelled "Precomputed run (same engine)", and that's fine to show.
- If the Amazon Location basemap fails to load, the dark fallback still shows routes and hexagons. Re-record later if time allows.

**Before upload**
- Cut it to under 2:59. Export at 1080p.
- Upload to YouTube as **Unlisted**. Then open the link in a private window while signed out, and check it plays and the captions work.
- Put the YouTube link into the README and the writeup.
