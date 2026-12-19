#!/usr/bin/env bash
# Push train.py to Kaggle as a private GPU script and print how to fetch the result.
# Needs a Kaggle API token in ~/.kaggle (see README). Uses free Kaggle GPU time (~15 min).
set -euo pipefail
cd "$(dirname "$0")"
U=$(py -m kaggle config view | sed -n 's/.*username: //p' | tr -d '\r')
W=$(mktemp -d); cp train.py "$W/"
cat > "$W/kernel-metadata.json" <<JSON
{"id":"$U/fogmesh-pothole-dfine","title":"fogmesh-pothole-dfine","code_file":"train.py","language":"python",
 "kernel_type":"script","is_private":true,"enable_gpu":true,"enable_internet":true,
 "dataset_sources":["andrewmvd/pothole-detection"],"competition_sources":[],"kernel_sources":[]}
JSON
py -m kaggle kernels push -p "$W"
echo "status:  py -m kaggle kernels status $U/fogmesh-pothole-dfine"
echo "output:  py -m kaggle kernels output $U/fogmesh-pothole-dfine -p ml/pothole/out"
