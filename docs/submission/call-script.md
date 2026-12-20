# FogMesh: 3-minute demo on a video call (two presenters)

**Varun (V)** shares his screen and does every click. **Salman (S)** speaks over the parts marked S, and Varun clicks on
his cue words (in **bold**). Target 2:45, hard stop before 3:00. About 400 spoken words, at a calm pace.

## Before the call (10 minutes)
- **Varun:** one browser window, zoom 110 %, with these tabs in order:
  1. https://main.d1rfgvkfz9rlof.amplifyapp.com (Navigate, empty)
  2. the same site, **Dashcam** page
  3. AWS console → **Amplify** → `fogmesh` → `main` → deployments
  4. **Lambda** → Functions (region Mumbai)
  5. **Amazon Location** → API keys or Routes
  6. **DynamoDB** → `FogMesh` table → Explore items
  7. GitHub README → **Benchmarks** table
- Close the AWS console's left menus, mute notifications (Windows: Do Not Disturb), and share the **window**, not the
  whole screen.
- Live map → **Reset** (clears old simulated fog). Then do one warm-up: Delhi → Agra, so the first real call is fast.
  Clear both boxes again.
- **Salman:** camera and mic on, this script open on a second screen. Both: say your opening line once as a test.
- If you record the call as the submission video: start recording, wait 2 s, then begin.

## Script

| Time | Who | On screen (Varun clicks) | Says |
|---|---|---|---|
| 0:00–0:20 | S | Tab 1, Navigate, nothing typed yet. | "Hi, we're Salman and Varun, and this is FogMesh. Every winter, fog on North Indian highways and smog in our cities make ordinary drives dangerous. Fog is patchy: it forms in minutes, a few kilometres wide. Your map knows the traffic. It doesn't know the stretch you'll reach in forty minutes has 150 metres of visibility." |
| 0:20–0:40 | V | Type **Delhi** in From, **Agra** in To. Three routes appear. Point at the smog line on the first card. | "FogMesh is navigation for fog and smog. Delhi to Agra: three real routes from Amazon Location, each checked against the forecast for the minute you'll actually reach every stretch. Today it's the air: very poor PM2.5 on the way out of Delhi." |
| 0:40–0:55 | V | Clear both boxes (×). Under *Try a trip*, click **Electronic City ↔ Whitefield**. Click **Fastest**, then back to **Safest**. Point at the reason line. | "Pick what matters, safest, fastest or cleanest air, and it tells you why it picked a route." |
| 0:55–1:25 | V | **Start**. Set **20×**. Click **Simulate fog reports ahead**. Wait for the *Dense fog in …* banner (spoken), then **Safer route found**. Let the countdown run or click **Switch now**. | "Start, and it guides you turn by turn, by voice. Now cars ahead report dense fog. They're simulated and tagged SIM, but they go through the real pipeline. Within seconds it warns me with a safe speed, and finds a road around the fog. It switches on its own after ten seconds unless I keep my route." |
| 1:25–1:55 | S | Varun: **End**, then tab 2, Dashcam. On "**any dashcam video**", click **Motorway in fog** → **Analyse**. On "**prefer quiet**", switch the alert mode to **Notifications only**. | "Now the camera. Give FogMesh **any dashcam video**, or the phone's own camera. Every frame is analysed right on the device: cars, people, animals, potholes, with our own pothole model, and how far you can see. Here visibility drops to poor, and it says so out loud. **Prefer quiet?** Notifications only: same alerts, no voice. And the video never leaves the phone." |
| 1:55–2:30 | V | Tabs 3 → 6, about 6 s each, as each service is named: Amplify deployments, Lambda functions, Amazon Location, DynamoDB items (`CELL#live` rows with `ttl`). | "All of it runs on AWS in Mumbai. Amplify hosts the app. API Gateway and Lambda do the routing. Amazon Location gives the routes, places and map. Driver reports go through SQS into DynamoDB with short expiry times, so we never keep anyone's trip. EventBridge refreshes the weather every thirty minutes, and Step Functions runs our what-if simulations. Idle, it costs almost nothing." |
| 2:30–2:50 | S | Tab 7, the Benchmarks table. Varun points at the pothole row. | "We tested on data our models never saw. Adding multi-weather training data took our pothole model from 0.49 to 0.71 mAP50 on rainy and night-time roads. It's open source under MIT, and it's live today." |
| 2:50–2:55 | V | Back to tab 1. | "FogMesh. See the fog before you drive into it. Thanks for watching." |

## If something goes wrong
- **Routes take more than 5 s:** keep talking ("it's checking every point against the forecast"). Don't refresh.
- **No *Safer route found*:** say "it re-checks every minute" and move on to the Dashcam. Don't wait.
- **Dashcam is slow on the call:** shared screens drop frames. Say "it's smoother on the phone itself" and move on.
- **Running long at 1:55:** cut the AWS tabs to three (Lambda, DynamoDB, Amplify) and keep the spoken line as is.
- **Re-take:** Live map → **Reset**, then start from the top. Don't edit live; trim the recording afterwards.
