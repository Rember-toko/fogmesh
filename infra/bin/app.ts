import { App, Tags, CliCredentialsStackSynthesizer, DefaultStackSynthesizer } from "aws-cdk-lib";
import { FogMeshStack } from "../lib/fogmesh-stack";

const app = new App();
const account = process.env.CDK_DEFAULT_ACCOUNT;
const region = process.env.CDK_DEFAULT_REGION ?? "ap-south-1";

// Default: no `cdk bootstrap` needed. Assets go to a plain S3 bucket (created by scripts/deploy.sh) and the
// CLI's own credentials deploy the stack. This avoids the SSM version parameter the standard bootstrap needs.
// Pass `-c bootstrap=standard` to use the normal bootstrapped synthesizer instead.
const synthesizer = app.node.tryGetContext("bootstrap") === "standard"
  ? new DefaultStackSynthesizer()
  : new CliCredentialsStackSynthesizer({ fileAssetsBucketName: "fogmesh-cdk-assets-${AWS::AccountId}-${AWS::Region}", bucketPrefix: "fogmesh/" });

const stack = new FogMeshStack(app, "FogMesh", {
  env: { account, region },
  synthesizer,
  description: "FogMesh: fog + smog digital twin for the Delhi-Agra corridor (AWS Winter Hacks)",
});
Tags.of(stack).add("project", "fogmesh");
