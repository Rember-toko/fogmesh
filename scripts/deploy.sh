#!/usr/bin/env bash
# One-command deploy: build web app, deploy the CDK stack to ap-south-1, prime the env feed, print URLs.
# Needs no `cdk bootstrap`: assets go to a private S3 bucket this script creates once.
# Front door is API Gateway by default; pass EDGE=cloudfront to put CloudFront in front (if enabled on the account).
set -euo pipefail
cd "$(dirname "$0")/.."
export AWS_REGION=ap-south-1 CDK_DEFAULT_REGION=ap-south-1
command -v aws >/dev/null || export PATH="/d/AWS cli:$PATH"
export CDK_DEFAULT_ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"

ASSETS="fogmesh-cdk-assets-${CDK_DEFAULT_ACCOUNT}-${AWS_REGION}"
if ! aws s3api head-bucket --bucket "$ASSETS" 2>/dev/null; then
  aws s3api create-bucket --bucket "$ASSETS" --create-bucket-configuration LocationConstraint="$AWS_REGION" >/dev/null
  aws s3api put-public-access-block --bucket "$ASSETS" --public-access-block-configuration \
    BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
  aws s3api put-bucket-lifecycle-configuration --bucket "$ASSETS" --lifecycle-configuration \
    '{"Rules":[{"ID":"expire-old-assets","Status":"Enabled","Filter":{"Prefix":"fogmesh/"},"Expiration":{"Days":30}}]}'
  aws s3api put-bucket-tagging --bucket "$ASSETS" --tagging 'TagSet=[{Key=project,Value=fogmesh}]'
  echo "created asset bucket $ASSETS"
fi

npm run test -w backend
npm run build -w web
CTX=()
[ "${EDGE:-}" = "cloudfront" ] && CTX+=(-c edge=cloudfront)
# New accounts can have CloudWatch (alarms/dashboards) still awaiting activation; skip those until it is on.
if ! aws cloudwatch describe-alarms --max-records 1 >/dev/null 2>&1; then
  echo "CloudWatch API not enabled on this account yet: deploying without alarms + dashboard (re-run later to add them)"
  CTX+=(-c cloudwatch=off)
fi
(cd infra && npx cdk deploy FogMesh --require-approval never "${CTX[@]}" --outputs-file ../cdk-outputs.json)
FEEDS_FN=$(node -e "console.log(require('./cdk-outputs.json').FogMesh.FeedsFunctionName)")
aws lambda invoke --function-name "$FEEDS_FN" --invocation-type Event /dev/null >/dev/null && echo "primed env feed ($FEEDS_FN)"
node -e "const o=require('./cdk-outputs.json').FogMesh; console.log('\nSite:      '+o.SiteUrl+(o.DashboardUrl?'\nDashboard: '+o.DashboardUrl:''))"
