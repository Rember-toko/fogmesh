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

# ---------------- Frontend on AWS Amplify Hosting ----------------
# The stack deployed the app to S3 too (served through API Gateway as a fallback). Amplify gets the same build plus
# the generated config.json, as a manual deployment (zip upload), so no Git connection or Amplify build is needed.
APP_ID=$(node -e "console.log(require('./cdk-outputs.json').FogMesh.AmplifyAppId||'')")
if [ -n "$APP_ID" ]; then
  API_SITE=$(node -e "console.log(require('./cdk-outputs.json').FogMesh.ApiGatewaySiteUrl)")
  STAGE="$(mktemp -d)"; cp -r web/dist/. "$STAGE/"
  for i in 1 2 3 4 5; do curl -sf "$API_SITE/config.json" -o "$STAGE/config.json" && break; sleep 3; done
  node -e "const c=require(process.argv[1]); c.platform='aws'; c.hosting='amplify'; require('fs').writeFileSync(process.argv[1], JSON.stringify(c))" "$STAGE/config.json"
  ZIP="$(mktemp -d)/site.zip"
  py -I -c "import os,sys,zipfile
src,dst=sys.argv[1],sys.argv[2]
with zipfile.ZipFile(dst,'w',zipfile.ZIP_DEFLATED) as z:
    for root,_,files in os.walk(src):
        for f in files:
            p=os.path.join(root,f); z.write(p, os.path.relpath(p,src).replace(os.sep,'/'))" "$STAGE" "$ZIP"
  read -r JOB URL < <(aws amplify create-deployment --app-id "$APP_ID" --branch-name main --query '[jobId,zipUploadUrl]' --output text)
  curl -sf -X PUT -H "Content-Type: application/zip" --upload-file "$ZIP" "$URL" >/dev/null
  aws amplify start-deployment --app-id "$APP_ID" --branch-name main --job-id "$JOB" >/dev/null
  for i in $(seq 1 60); do
    ST=$(aws amplify get-job --app-id "$APP_ID" --branch-name main --job-id "$JOB" --query 'job.summary.status' --output text)
    case "$ST" in SUCCEED) echo "Amplify deployment $JOB succeeded"; break;; FAILED|CANCELLED) echo "Amplify deployment $JOB: $ST" >&2; break;; esac
    sleep 5
  done
  rm -rf "$STAGE" "$(dirname "$ZIP")"
fi
node -e "const o=require('./cdk-outputs.json').FogMesh; console.log('Amplify:   '+o.SiteUrl+'\nAPI GW:    '+o.ApiGatewaySiteUrl)"
