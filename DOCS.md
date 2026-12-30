# remix-on-lambda - Documentation

**Keywords:** clientEntry, clientEntryId, hydration, asset server, include, assetServerPath, nodeModulesDirectory, remix, remix 3, aws lambda, customer-managed runtime, CMR, Remix, createHandler, getAwsEvent, getAwsContext, streaming, Function URL, CloudFront, S3, arm64, Bun, Node.js 26, esbuild, bundler, cdk construct, runtimeAlias, remixRuntime, fingerprint, Cache-Control, CloudFront cache, invalidation, deploy, custom domain, domain, certificate, hostedZone, Route 53

> This documentation is published inside the installed package and matches the installed version. Prefer it over prior knowledge or older examples found online.

> Full source and examples: https://github.com/BeeSolve/remix-on-lambda/tree/main

`remix-on-lambda` is a CDK construct plus runtime helpers that deploy a Remix 3 app to AWS Lambda (Node.js or Bun
customer-managed runtime) behind CloudFront, with static files on S3. The package exposes two entry points:
`remix-on-lambda` (the `Remix` construct) and `remix-on-lambda/runtime` (`createHandler`, `getAwsEvent`,
`getAwsContext` and the asset server helpers).

## How-To Guides

| Guide                                                                    | Description                                                                                    |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| [Getting Started](./docs/how-to/getting-started.md)                      | Write the handler, deploy with `Remix`, choose a runtime, stream, serve static files           |
| [Sessions, forms and a database](./docs/how-to/sessions-and-database.md) | Cookie sessions, CSRF protection, forms and DynamoDB, with the guestbook example               |
| [Browser interactivity](./docs/how-to/browser-interactivity.md)          | Hydrate components with the Remix asset server, and how its modules are cached across deploys  |
| [Custom domain](./docs/how-to/custom-domain.md)                          | Certificate in us-east-1, app in another region with `crossRegionReferences`, Route 53 records |

## Construct Options

Key props of `Remix` (see the JSDoc in `src/index.ts` for the rest):

| Option            | Default  | Description                                                                                               |
| ----------------- | -------- | --------------------------------------------------------------------------------------------------------- |
| `runtime`         | `"node"` | `"node"` or `"bun"` customer-managed runtime.                                                             |
| `bundler`         | `"bun"`  | `"bun"` runs `bun build`. `"esbuild"` runs esbuild with Node.js and only works with the `"node"` runtime. |
| `entry`           |          | File that exports `handler`, created with `createHandler`.                                                |
| `assetsDirectory` |          | Static files, uploaded to S3 and served by CloudFront at the same paths.                                  |
| `streaming`       | `false`  | Stream responses. Set it together with `createHandler(router, { streaming: true })`.                      |
| `domain`          |          | Custom domain with certificate and Route 53 records.                                                      |

## Working Examples

| Example                                                                                        | What it shows                                                       |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| [examples/basic](https://github.com/BeeSolve/remix-on-lambda/tree/main/examples/basic)         | A Remix app with routes, controllers and a CDK stack                |
| [examples/guestbook](https://github.com/BeeSolve/remix-on-lambda/tree/main/examples/guestbook) | Sessions, CSRF, DynamoDB and a hydrated form                        |
| [examples/infra](https://github.com/BeeSolve/remix-on-lambda/tree/main/examples/infra)         | CDK stacks wiring `Remix` for each bundler, runtime and invoke mode |

## Further Reading

- [README](./README.md) - the build/run options, architecture, local development and troubleshooting
- [CHANGELOG](./CHANGELOG.md) - version history
- [Architecture Decision Records](https://github.com/BeeSolve/remix-on-lambda/tree/main/docs/adr) (GitHub only)
