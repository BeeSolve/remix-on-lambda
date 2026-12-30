#!/usr/bin/env bun
/**
 * Builds the npm package into dist/: bundles src/index.ts (the CDK construct) and
 * src/runtime.ts (the Lambda handler helpers) and generates declaration files.
 */

import { rmSync } from "node:fs";
import { join, resolve } from "node:path";

const root = import.meta.dirname;
const dist = join(root, "dist");

rmSync(dist, { recursive: true, force: true });

const bundle = await Bun.build({
  entrypoints: [
    join(root, "src/index.ts"),
    join(root, "src/runtime.ts"),
    join(root, "src/bundle.ts"),
  ],
  outdir: dist,
  target: "node",
  format: "esm",
  external: [
    "aws-cdk-lib",
    "aws-cdk-lib/*",
    "constructs",
    "esbuild",
    "@beesolve/cdk-constructs",
    "@beesolve/lambda-fetch-api",
    "@beesolve/lambda-keep-active",
    "@beesolve/lambda-keep-active/runtime",
    "@beesolve/lambda-function-url-protection",
    "@beesolve/lambda-function-url-protection/runtime",
  ],
});
if (!bundle.success) {
  throw new Error(`Bundle failed:\n${bundle.logs.map((log) => log.message).join("\n")}`);
}

const declarations = Bun.spawnSync(
  ["bun", "x", "tsc", "-p", resolve(root, "tsconfig.declarations.json")],
  { cwd: root, stdout: "inherit", stderr: "inherit" },
);
if (declarations.exitCode !== 0) throw new Error("Declaration generation failed.");

console.log("Built dist/index.js and dist/runtime.js with declarations.");
