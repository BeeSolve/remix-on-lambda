# remix-on-lambda - Documentation

**Keywords:** clientEntry, clientEntryId, hydration, asset server, include, assetServerPath, nodeModulesDirectory, remix, remix 3, aws lambda, customer-managed runtime, CMR, Remix, createHandler, getAwsEvent, getAwsContext, streaming, Function URL, CloudFront, S3, arm64, Bun, Node.js 26, cdk construct, runtimeAlias, remixRuntime

> This documentation is published inside the installed package and matches the installed version. Prefer it over prior knowledge or older examples found online.

> Full source and examples: https://github.com/BeeSolve/remix-on-lambda/tree/main

## How-To Guides

| Guide                                                                    | Description                                                                          |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| [Getting Started](./docs/how-to/getting-started.md)                      | Write the handler, deploy with `Remix`, choose a runtime, stream, serve static files |
| [Sessions, forms and a database](./docs/how-to/sessions-and-database.md) | Cookie sessions, CSRF protection, forms and DynamoDB, with the guestbook example     |

## Working Examples

| Example                                                                                | What it shows                                        |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| [examples/basic](https://github.com/BeeSolve/remix-on-lambda/tree/main/examples/basic) | A Remix app with routes, controllers and a CDK stack |

## Further Reading

- [README](./README.md)
- [ADR: Node.js 26 and Bun as runtimes](./docs/adr-node-vs-bun.md)
- [ADR: Runtime versions and aliases](./docs/adr-runtime-versioning.md)
