# remix-on-lambda

Run [Remix 3](https://remix.run) on AWS Lambda. The app runs on a Lambda customer-managed runtime
(CMR) that already contains Remix, so you deploy only your own code. A CDK construct puts CloudFront
in front, serves static files from S3 and calls the app through a protected Function URL.

- Node.js 26 and Bun runtimes, arm64 only.
- Uses only what Remix offers (router, controllers, middleware, sessions, cookies, static files). No auth package is involved.
- Event and context of the invocation are available inside the router with `getAwsEvent()` and `getAwsContext()`.
- Optional response streaming.

Runtimes are published for `eu-north-1`, `eu-central-1`, `eu-west-1`, `us-east-1` and `us-west-2`. In other regions publish
your own with `bun command/publishRuntime.ts` (see [getting started](./docs/how-to/getting-started.md)).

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
});
```

## Documentation

- [Getting started](./docs/how-to/getting-started.md)
- [Sessions, forms and a database](./docs/how-to/sessions-and-database.md)
- [Browser interactivity (hydration)](./docs/how-to/browser-interactivity.md)
- [ADR: Node.js 26 and Bun as runtimes](./docs/adr-node-vs-bun.md)
- [ADR: Runtime versions and aliases](./docs/adr-runtime-versioning.md)
- [Example: basic](./examples/basic) and [example: guestbook](./examples/guestbook) (sessions, forms, DynamoDB, hydration)

The Bun runtime client is adapted from [BeeSolve/lambda-bun-runtime](https://github.com/BeeSolve/lambda-bun-runtime) (MIT), see [runtimes/bun/NOTICE.md](./runtimes/bun/NOTICE.md).
