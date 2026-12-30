# Getting started

## Requirements

- Bun, installed where you run `cdk synth` and `cdk deploy`. The construct bundles your entry file with `bun build`.
- `aws-cdk-lib` 2.278.0 or newer and `constructs`.
- A Remix app. `remix` is not bundled into your function: the runtime provides it. Use the Remix version the runtime was published with, because the bundle imports `remix/*` at runtime.

```bash
bun add remix-on-lambda
```

## 1. Write the handler

`createHandler` turns a Remix router (anything with `fetch(request)`) into a Lambda handler for Function URL events.

```ts
// app/lambda.ts
import { createHandler } from "remix-on-lambda/runtime";

import { router } from "./router.tsx";

export const handler = createHandler(router);
```

The file must export `handler`. Inside the router, read the Lambda event and context of the current invocation:

```ts
import { getAwsContext, getAwsV2Event } from "remix-on-lambda/runtime";

const requestId = getAwsV2Event().requestContext.requestId;
const remainingMs = getAwsContext().getRemainingTimeInMillis();
```

The getters throw `NotInHandlerContextError` outside of a request.

### Origin token

`createHandler` rejects requests that do not carry the origin token the construct sets on the CloudFront origin, so the Function URL cannot be called directly. Without `ORIGIN_TOKEN` in the environment the function fails at init. If you protect the Function URL another way, set `REMIX_ON_LAMBDA_CUSTOM_ORIGIN=true`.

## 2. Deploy

```ts
// infra/app.ts
import { resolve } from "node:path";

import { App, Stack } from "aws-cdk-lib";
import { Remix } from "remix-on-lambda";

const app = new App();
const stack = new Stack(app, "MyApp", { env: { region: "eu-central-1" } });

new Remix(stack, "Remix", {
  runtime: "node", // or "bun"
  entry: `${resolve(import.meta.dirname, "../app/lambda")}.ts`,
  assetsDirectory: resolve(import.meta.dirname, "../public"),
});
```

- The function runs on arm64 with 1024 MB and a 10 second timeout. Change it with `lambdaProps`.
- `assetsDirectory`: every file and directory in it is uploaded to a private S3 bucket and served by CloudFront at the same path (`/assets/*`, `/robots.txt`). Everything else goes to Remix. Each deploy invalidates only these paths, and browsers revalidate the files on every use (see [Caching across deploys](./browser-interactivity.md#caching-across-deploys)). The bucket is kept when the stack is deleted (CDK default); delete it yourself or set a removal policy through your own aspect.
- On the Node.js runtime, `global.gc` is not defined: the runtime starts Node without `--expose-gc`, which takes about a third off the cold start. Set `REMIX_ON_LAMBDA_EXPOSE_GC=true` in the function environment if you need it.
- The stack needs a concrete `env.region`, because the runtime ARN depends on the region.

### Custom domain

Pass `domain` with the name and a certificate for it. CloudFront only accepts certificates from `us-east-1`, so with a stack in another region, create the certificate in a `us-east-1` stack and enable `crossRegionReferences` on both. With `hostedZone`, the construct also creates A and AAAA alias records for the name:

```ts
const certificateStack = new Stack(app, "Certificate", {
  env: { account, region: "us-east-1" },
  crossRegionReferences: true,
});
const certificate = new Certificate(certificateStack, "Certificate", {
  domainName: "app.example.com",
  validation: CertificateValidation.fromDns(
    HostedZone.fromLookup(certificateStack, "Zone", { domainName: "example.com" }),
  ),
});

const stack = new Stack(app, "App", {
  env: { account, region: "eu-central-1" },
  crossRegionReferences: true,
});
new Remix(stack, "Remix", {
  entry,
  domain: {
    name: "app.example.com",
    certificate, // or its ARN
    hostedZone: HostedZone.fromLookup(stack, "Zone", { domainName: "example.com" }),
  },
});
```

- `ORIGIN` is set to `https://<name>`, so `request.url` and origin checks use the custom domain. The `*.cloudfront.net` domain keeps working, but the Remix CSRF middleware rejects its form posts because their origin differs.
- Without `hostedZone`, point the name at the distribution yourself (`remix.distribution.distributionDomainName`).
- `domain` replaces `distributionProps.domainNames` and `distributionProps.certificate`. Setting both is an error. Use `distributionProps` directly for several names on one distribution.
- `HostedZone.fromLookup` writes the zone ID and account ID to `cdk.context.json`. Keep that file out of public repositories.

Without a custom domain, a CloudFront Function copies the viewer `Host` header into `x-viewer-host`, because a Function URL only sees its own host. `createHandler` rebuilds `request.url` from it, so origin checks work on the CloudFront domain too. To pin the public origin instead, set `origin` (it becomes `ORIGIN` and takes precedence over `domain`):

```ts
new Remix(stack, "Remix", { entry, origin: "https://example.com" });
```

### Keep the function active

Lambda marks a function that has not been invoked for about 14 days as inactive, and waking it can take a long time. The construct creates a `LambdaKeepActive` warmer that invokes the function every few days, and `createHandler` ignores those pings. To share one warmer between several constructs, pass `warmer`.

## 3. Streaming

Buffered responses are the default. To stream, set the same option in both places:

```ts
export const handler = createHandler(router, { streaming: true });
```

```ts
new Remix(stack, "Remix", { entry, streaming: true });
```

`streaming` sets the Function URL invoke mode (`RESPONSE_STREAM` or `BUFFERED`). The two must match, otherwise responses are empty or malformed.

## Using your own runtime

Runtimes are published for `eu-north-1`, `eu-central-1`, `eu-west-1`, `us-east-1` and `us-west-2`. In any other region, or to run a runtime you built yourself:

```bash
bun command/publishRuntime.ts node --region eu-central-1 --phase candidate --name my-remix-node
bun command/publishRuntime.ts node --region eu-central-1 --phase promote --name my-remix-node
```

The first command publishes the version under the `candidate` alias. The second moves the `3.5.0`, `3.5`, `3` and `latest` aliases to it.

```ts
new Remix(stack, "Remix", {
  entry,
  remixRuntime: {
    runtimeArn: "arn:aws:lambda:eu-central-1:123456789012:runtime/my-remix-node",
    runtimeAlias: "3.5",
  },
});
```

Publishing needs Docker with buildx on an arm64 host, an AWS CLI with the `lambda-core` commands, and permissions for ECR, `lambda-core` and `lambda:PutResourcePolicy`. Runtime names that were deleted stay reserved, so pick a new name.
