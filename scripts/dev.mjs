#!/usr/bin/env node
// One command to run FogMesh on your machine.
//   npm start            local API (http://localhost:8787, the real Lambda handlers with in-memory AWS stand-ins)
//                        + the web app (http://localhost:5173). Navigation calls Amazon Location, so it needs AWS
//                        credentials (`aws login`); everything else works without an AWS account.
//   npm run start:aws    only the web app, using the deployed AWS API (no credentials needed)
import { spawn } from "node:child_process";

const AWS_SITE = "https://main.d1rfgvkfz9rlof.amplifyapp.com";
const useAws = process.argv.includes("--aws");
const kids = [];
const run = (name, cmd, env = {}) => {
  const p = spawn(cmd, { shell: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...env } });
  const out = (d) => process.stdout.write(d.toString().replace(/^(?=.)/gm, `[${name}] `));
  p.stdout.on("data", out); p.stderr.on("data", out);
  p.on("exit", (code) => { console.log(`[${name}] exited (${code})`); stop(code ?? 0); });
  kids.push(p);
};
const stop = (code) => { for (const k of kids) k.kill(); process.exit(code); };
process.on("SIGINT", () => stop(0));

if (useAws) {
  console.log(`FogMesh web app on http://localhost:5173, using the AWS API at ${AWS_SITE}`);
  run("web", "npm run dev -w web", { FOGMESH_URL: AWS_SITE });
} else {
  console.log("FogMesh: API on http://localhost:8787, web app on http://localhost:5173 (Ctrl+C to stop)");
  run("api", "npm run local -w backend", { FOGMESH_QUIET: "1" });
  run("web", "npm run dev -w web", { FOGMESH_URL: "http://localhost:8787" });
}
