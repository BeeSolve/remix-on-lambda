# remix-on-lambda

[![npm version](https://img.shields.io/npm/v/remix-on-lambda)](https://www.npmjs.com/package/remix-on-lambda)
[![license](https://img.shields.io/npm/l/remix-on-lambda)](./LICENSE)

[Remix 3](https://remix.run) on AWS Lambda - deploy to Node.js or Bun runtimes, bundled with Bun or esbuild, behind CloudFront.

The app runs on a Lambda customer-managed runtime (CMR) that already contains Remix, so you deploy only your own code. A CDK construct puts CloudFront in front, serves static files from S3 and calls the app through a protected Lambda Function URL (with optional response streaming).

Three build/runtime configurations are supported:

| Option      | Build tool | Lambda runtime                 |
| ----------- | ---------- | ------------------------------ |
| 1 (default) | Bun        | Node.js                        |
| 2           | Bun        | Bun (customer-managed runtime) |
| 3           | esbuild    | Node.js                        |

Node.js 26 and Bun runtimes are published for arm64 only.

## Installation

```bash
npm i remix-on-lambda aws-cdk aws-cdk-lib constructs
# or
bun i remix-on-lambda aws-cdk aws-cdk-lib constructs
```

For option 3 also install `esbuild`.

The package uses only what Remix offers (router, controllers, middleware, sessions, cookies, static files). No auth package is involved. `getAwsEvent()` and `getAwsContext()` from `remix-on-lambda/runtime` return the event and context of the current invocation inside the router.

## Usage

```ts
// app/lambda.ts
import { createHandler } from "remix-on-lambda/runtime";

import { router } from "./router.tsx";

export const handler = createHandler(router);
```

```ts
// infra/app.ts
new Remix(stack, "Remix", {
  entry: `${resolve(import.meta.dirname, "../app/lambda")}.ts`,
  assetsDirectory: resolve(import.meta.dirname, "../public"),
  // runtime: "bun", or bundler: "esbuild" for options 2 and 3
});
```

## Architecture

Remix is deployed to AWS Lambda behind CloudFront. Static files are served from an S3 bucket, and CloudFront calls the function through a Function URL that only accepts requests with the origin token of the distribution.

```mermaid
graph LR
    Client --> CloudFront
    CloudFront -->|static files| S3[S3 Bucket]
    CloudFront -->|dynamic requests| FnUrl[Function URL]
    FnUrl --> Lambda[Lambda - Remix on CMR]
```

The runtime is a Lambda customer-managed runtime with the Remix `node_modules` and the engine baked in. A Remix upgrade is an alias move, not a redeploy of every function, see [ADR-002](./docs/adr/002-runtime-versioning.md).

## Runtimes and regions

Runtimes are published in these regions:

- `eu-north-1`
- `eu-central-1`
- `eu-west-1`
- `us-east-1`
- `us-west-2`

Need another region? [Request an additional region](https://github.com/BeeSolve/remix-on-lambda/issues/new?template=region-request.yml). Until it is added, publish your own runtime with `bun command/publishRuntime.ts` (see [getting started](./docs/how-to/getting-started.md#using-your-own-runtime)).

## Public origin

CloudFront does not forward the viewer `Host` header to the Function URL. The construct adds a CloudFront Function that copies it into `x-viewer-host`, and `createHandler` rebuilds `request.url` from it, so the Remix CSRF middleware and absolute URLs work on the CloudFront domain. Set `origin` (or use `domain`) to pin the public origin, see [getting started](./docs/how-to/getting-started.md#custom-domain).

## Documentation

- [Getting started](./docs/how-to/getting-started.md)
- [Sessions, forms and a database](./docs/how-to/sessions-and-database.md)
- [Browser interactivity (hydration)](./docs/how-to/browser-interactivity.md)
- [Custom domain](./docs/how-to/custom-domain.md)
- [Architecture decision records](./docs/adr)
- [Example: basic](./examples/basic), [example: guestbook](./examples/guestbook) (sessions, forms, DynamoDB, hydration) and [example: infra](./examples/infra) (CDK stacks for every option, used by the integration tests)

## Local development

```bash
bun install
bun run build          # dist/
bun run check          # format, lint, type check
bun test               # unit tests
```

The examples depend on the package with `file:../..`. Run `bun run build` before `bun install` in an example.

Integration tests deploy real stacks into your AWS account and destroy them afterwards:

```bash
bun run integ:deploy-test-destroy   # needs AWS credentials, takes up to an hour
bun run integ:cleanup               # removes stacks left behind by a failed run
```

## Troubleshooting

### The function fails at init with an `ORIGIN_TOKEN` error

`createHandler` is fail-closed: it needs the `ORIGIN_TOKEN` that the construct sets. If you protect the Function URL another way, set `REMIX_ON_LAMBDA_CUSTOM_ORIGIN=true`.

### `cdk synth` says `bun` or `esbuild` is missing

`bundler: "bun"` (default) needs Bun on the machine that runs `cdk synth`. Install Bun, or install `esbuild` and set `bundler: "esbuild"` for the Node.js runtime.

## Thank you

Remix 3 is made by the [Remix team](https://remix.run). The Bun runtime client comes from [`@beesolve/lambda-bun-runtime`](https://github.com/BeeSolve/lambda-bun-runtime).
