#!/usr/bin/env bash
# Fetches the fixed route alternatives (Delhi -> Agra, and two Bengaluru trips) from Amazon Location Service (Routes v2) once.
# Output is committed to data/routes_raw.json: the fixed corridor routes behind the Live map and the simulator.
# (Navigate calls Amazon Location live through POST /api/navigate.)
set -euo pipefail
AWS="${AWS_CLI:-aws}"
"$AWS" geo-routes calculate-routes --region ap-south-1 \
  --origin 77.2090 28.6139 --destination 78.0081 27.1767 \
  --max-alternatives 2 --travel-mode Car --leg-geometry-format Simple \
  > "$(dirname "$0")/../data/routes_raw.json"
echo "wrote data/routes_raw.json"
# A fourth, inland alternative (NH-34 via Bulandshahr and Aligarh, then NH-509), forced with a waypoint.
"$AWS" geo-routes calculate-routes --region ap-south-1 \
  --origin 77.2090 28.6139 --destination 78.0081 27.1767 \
  --waypoints '[{"Position":[77.8498,28.4069]}]' --travel-mode Car --leg-geometry-format Simple \
  > "$(dirname "$0")/../data/routes_extra_raw.json"
echo "wrote data/routes_extra_raw.json"

# ---- Bengaluru (fixed key trips; small hexes cover the whole city) ----
D="$(dirname "$0")/../data"
# MG Road -> Kempegowda International Airport: NH-44 and its alternatives, plus SH-104 (Hennur–Bagalur) via a waypoint.
"$AWS" geo-routes calculate-routes --region ap-south-1 --origin 77.6066 12.9755 --destination 77.7068 13.1989 \
  --max-alternatives 2 --travel-mode Car --leg-geometry-format Simple > "$D/blr_air_raw.json"
"$AWS" geo-routes calculate-routes --region ap-south-1 --origin 77.6066 12.9755 --destination 77.7068 13.1989 \
  --waypoints '[{"Position":[77.6705,13.1330]}]' --travel-mode Car --leg-geometry-format Simple > "$D/blr_air_extra_raw.json"
# Electronic City -> Whitefield (ITPL): ORR and alternatives, plus Sarjapur–Varthur Road via a waypoint.
"$AWS" geo-routes calculate-routes --region ap-south-1 --origin 77.6648 12.8456 --destination 77.7375 12.9871 \
  --max-alternatives 2 --travel-mode Car --leg-geometry-format Simple > "$D/blr_wf_raw.json"
"$AWS" geo-routes calculate-routes --region ap-south-1 --origin 77.6648 12.8456 --destination 77.7375 12.9871 \
  --waypoints '[{"Position":[77.7470,12.9406]}]' --travel-mode Car --leg-geometry-format Simple > "$D/blr_wf_extra_raw.json"
echo "wrote data/blr_*_raw.json (then run: node scripts/build-corridor.mjs)"
