#!/usr/bin/env bash
# Fetches Delhi -> Agra alternatives from Amazon Location Service (Routes v2) once.
# Output is committed to data/routes_raw.json; the app never calls routing live.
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
