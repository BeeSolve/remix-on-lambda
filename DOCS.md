# remix-on-lambda - Documentation

**Keywords:** clientEntry, clientEntryId, hydration, asset server, include, assetServerPath, nodeModulesDirectory, remix, remix 3, aws lambda, customer-managed runtime, CMR, Remix, createHandler, getAwsEvent, getAwsContext, streaming, Function URL, CloudFront, S3, arm64, Bun, Node.js 26, cdk construct, runtimeAlias, remixRuntime, fingerprint, Cache-Control, CloudFront cache, invalidation, deploy, custom domain, domain, certificate, hostedZone, Route 53

> This documentation is published inside the installed package and matches the installed version. Prefer it over prior knowledge or older examples found online.

> Full source and examples: https://github.com/BeeSolve/remix-on-lambda/tree/main

## How-To Guides

| Guide                                                                    | Description                                                                                    |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| [Getting Started](./docs/how-to/getting-started.md)                      | Write the handler, deploy with `Remix`, choose a runtime, stream, serve static files           |
| [Sessions, forms and a database](./docs/how-to/sessions-and-database.md) | Cookie sessions, CSRF protection, forms and DynamoDB, with the guestbook example               |
| [Browser interactivity](./docs/how-to/browser-interactivity.md)          | Hydrate components with the Remix asset server, and how its modules are cached across deploys  |
| [Custom domain](./docs/how-to/custom-domain.md)                          | Certificate in us-east-1, app in another region with `crossRegionReferences`, Route 53 records |

## Working Examples

| Example                                                                                        | What it shows                                        |
| ---------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| [examples/basic](https://github.com/BeeSolve/remix-on-lambda/tree/main/examples/basic)         | A Remix app with routes, controllers and a CDK stack |
| [examples/guestbook](https://github.com/BeeSolve/remix-on-lambda/tree/main/examples/guestbook) | Sessions, CSRF, DynamoDB and a hydrated form         |

## Further Reading

- [README](./README.md)
- [ADR: Node.js 26 and Bun as runtimes](https://github.com/BeeSolve/remix-on-lambda/blob/main/docs/adr-node-vs-bun.md) (GitHub only)
- [ADR: Runtime versions and aliases](https://github.com/BeeSolve/remix-on-lambda/blob/main/docs/adr-runtime-versioning.md) (GitHub only)
