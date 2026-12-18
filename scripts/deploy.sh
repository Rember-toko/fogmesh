#!/usr/bin/env bash
# One-command deploy: build web app, deploy the CDK stack to ap-south-1, prime the env feed, print URLs.
set -euo pipefail
cd "$(dirname "$0")/.."
export AWS_REGION=ap-south-1 CDK_DEFAULT_REGION=ap-south-1
command -v aws >/dev/null || export PATH="/d/AWS cli:$PATH"
export CDK_DEFAULT_ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
npm run test -w backend
npm run build -w web
(cd infra && npx cdk deploy FogMesh --require-approval never --outputs-file ../cdk-outputs.json)
FEEDS_FN=$(node -e "console.log(require('./cdk-outputs.json').FogMesh.FeedsFunctionName)")
aws lambda invoke --function-name "$FEEDS_FN" --invocation-type Event /dev/null >/dev/null && echo "primed env feed ($FEEDS_FN)"
node -e "const o=require('./cdk-outputs.json').FogMesh; console.log('\nSite:      '+o.SiteUrl+'\nDashboard: '+o.DashboardUrl)"
