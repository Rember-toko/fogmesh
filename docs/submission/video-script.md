# FogMesh demo video: shot-by-shot script (target 2:45, hard limit under 3:00)

**Rules for the recording**
- Record the **deployed** site (the API Gateway URL in the README), not local mode. Judges must see AWS running.
- Screen at 1920×1080 with browser zoom at 110%. Hide bookmarks and notifications.
- Open these tabs in this order before you start:
  1. Drive page on a phone-sized window, or Chrome DevTools device mode on a Pixel 7.
  2. Operations page.
  3. Scenarios page.
  4. AWS console: CloudWatch dashboard `FogMesh` if enabled, otherwise Lambda → FuseFn → Monitor.
  5. AWS console: Step Functions execution list.
  6. AWS console: DynamoDB table `FogMesh`, explore items.
- **2 minutes before recording:** press **Reset** in the Demo card. Start one scenario run (20 seeds × 4 fleets) so that a finished execution exists for shot 7.
- Record the voice-over separately (phone voice memo is fine), then lay it over the screen recording. Speak slowly, about 140 words a minute.
- Captions on. Every SIM screen must show its purple SIM / SIMULATED badge clearly.

| # | Time | On screen | Voice-over |
|---|---|---|---|
| 1 | 0:00–0:15 | Home page hero ("See the fog before you’re in it.") as the title card, with the FogMesh logo + "Fog & smog co-pilot for the Delhi–Agra corridor". Fade to the Operations map zoomed on the Yamuna Expressway. | "Every winter, fog on the Delhi–Agra expressway appears in patches a few kilometres wide. Weather models can't see patches that small. The drivers already on the road can." |
| 2 | 0:15–0:30 | Operations map. Leave only the **Env feeds** chip on: cells coloured by live Open-Meteo PM2.5. Hover a cell to show the tooltip (PM2.5, visibility, ENV badge). | "FogMesh is a live digital twin of the corridor: 1,550 hexagons on three real routes. Live weather and air-quality feeds give us the regional picture. That's the smog you see here, tagged ENV." |
| 3 | 0:30–1:05 | Click **Run demo**. Simulated cars (purple) move. Within about 30 s, hexes near km 72 turn orange, then red; opacity rises as confidence grows. The Warnings list fills with rows like "Fog · high, demo-7 · 4.9 km ahead", each with a SIM badge. Point at the **System health** queue and the API p50. | "Here's the demo. Ten simulated cars, clearly tagged SIM, drive into a fog bank. Their reports flow through the real pipeline: API Gateway, an SQS queue and a Lambda that fuses evidence into DynamoDB. The fog bank appears on the map, more solid as confidence grows, and cars behind it are warned before they reach it." |
| 4 | 1:05–1:35 | Switch to the phone-sized **Drive** window. The banner reads **Dense fog ahead** with the distance and advice ("Slow down well before you reach it", "Low-beam headlights…"), read aloud. Tap **Fog**: a toast shows "On the shared map in 0.8 s · thank you". The route card shows **NH-19 recommended** under Safety first; flip to **Health first** and the ranking changes. | "This is what the driver gets: a spoken warning with advice that depends on the hazard. One tap reports fog, and the app shows how long the report took to reach the map. Routing weighs both hazards: Safety first avoids the fog bank; Health first minimises smog exposure." |
| 5 | 1:35–1:50 | Back on Operations: toggle **Simulated** off. The demo fog disappears and only REAL and ENV remain. Toggle it back on. | "Honesty is built in. Every record is real, simulated or environmental, and you can filter by each. Nothing simulated is passed off as real." |
| 6 | 1:50–2:20 | **Scenarios** page. Show the knobs, then the three charts: detection rate (blue bars at 80–97% against grey 0% for the baseline; the big number on each card is the 40-car result), unwarned minutes and map error falling with fleet size. Press play on the replay and flip **FogMesh map ↔ Synthetic truth**. | "But does it help? The scenario engine runs hundreds of synthetic nights in parallel, with the same fusion code. With 40 cars, FogMesh caught 97% of fog banks, after 15 minutes on average. The weather model alone caught none, because by design these banks are too small for it. Unwarned high-speed minutes in fog fall six-fold. These are simulated results, and the screen says so." |
| 7 | 2:20–2:40 | AWS console, three quick cuts of about 6 s each: the Step Functions execution graph (Map state, all green); the CloudWatch dashboard if enabled (ingest-to-fused latency, warnings issued, feed health), otherwise the fuse Lambda's Monitor tab or log group; DynamoDB items (`CELL#live` cells and a `VEH` item with its TTL). | "It all runs on AWS in Mumbai. Step Functions fans out the scenario runs; CloudWatch tracks ingest-to-map latency and feed health; DynamoDB holds the live twin, with short TTLs so we never store anyone's trip." |
| 8 | 2:40–2:50 | Architecture diagram from the README, then the end card: repo URL, "Built with AWS CDK · Open-Meteo CC BY 4.0 · Amazon Location Service". | "FogMesh: crowd-sensed fog and smog warnings, built serverless on AWS. Thanks for watching." |

**Word count check:** the voice-over is about 330 words, about 2:20 at 140 words a minute, which leaves room for pauses.

**Fallbacks while recording**
- If the demo is slow to show fog, wait. The fog builds over about 15 ticks (30 s). Don't cut away early.
- If a live scenario run is slow, the Scenarios page shows the precomputed run. It is labelled "Precomputed run (same engine)", and that's fine to show.
- If the Amazon Location basemap fails to load, the dark fallback still shows routes and hexagons. Re-record later if time allows.

**Before upload**
- Cut it to under 2:59. Export at 1080p.
- Upload to YouTube as **Unlisted**. Then open the link in a private window while signed out, and check it plays and the captions work.
- Put the YouTube link into the README and the writeup.
