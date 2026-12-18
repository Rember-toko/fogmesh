import { App, Tags } from "aws-cdk-lib";
import { FogMeshStack } from "../lib/fogmesh-stack";

const app = new App();
const stack = new FogMeshStack(app, "FogMesh", {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: process.env.CDK_DEFAULT_REGION ?? "ap-south-1" },
  description: "FogMesh: fog + smog digital twin for the Delhi-Agra corridor (AWS Winter Hacks)",
});
Tags.of(stack).add("project", "fogmesh");
