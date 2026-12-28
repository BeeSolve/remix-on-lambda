import { resolve } from "node:path";

import { App, Stack } from "aws-cdk-lib";
import { RemixOnLambda } from "remix-on-lambda";

const app = new App();
const stack = new Stack(app, "RemixOnLambdaBasic", {
  env: { region: process.env.CDK_DEFAULT_REGION, account: process.env.CDK_DEFAULT_ACCOUNT },
});

const runtimeArn = process.env.REMIX_RUNTIME_ARN;

new RemixOnLambda(stack, "Remix", {
  runtime: process.env.REMIX_RUNTIME === "bun" ? "bun" : "node",
  entry: `${resolve(import.meta.dirname, "../app/lambda")}.ts`,
  assetsDirectory: resolve(import.meta.dirname, "../public"),
  // Only needed until the runtimes are published for this package version.
  remixRuntime: runtimeArn == null ? undefined : { runtimeArn, runtimeAlias: "3.5" },
});
