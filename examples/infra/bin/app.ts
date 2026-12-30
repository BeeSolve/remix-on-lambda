import { App } from "aws-cdk-lib";

import { IntegStack } from "../lib/integ-stack.ts";

const app = new App();

const env = {
  account: process.env.CDK_DEFAULT_ACCOUNT,
  region: process.env.CDK_DEFAULT_REGION ?? "eu-central-1",
};
const ts = process.env.INTEG_TIMESTAMP ?? Date.now().toString();

new IntegStack(app, `RemixOnLambdaInteg-EsbNode-${ts}`, {
  env,
  runtime: "node",
  bundler: "esbuild",
  streaming: false,
});
new IntegStack(app, `RemixOnLambdaInteg-BunNode-${ts}`, {
  env,
  runtime: "node",
  bundler: "bun",
  streaming: false,
});
new IntegStack(app, `RemixOnLambdaInteg-BunBun-${ts}`, {
  env,
  runtime: "bun",
  bundler: "bun",
  streaming: false,
});
new IntegStack(app, `RemixOnLambdaInteg-NodeStreaming-${ts}`, {
  env,
  runtime: "node",
  bundler: "bun",
  streaming: true,
});
new IntegStack(app, `RemixOnLambdaInteg-BunStreaming-${ts}`, {
  env,
  runtime: "bun",
  bundler: "bun",
  streaming: true,
});
