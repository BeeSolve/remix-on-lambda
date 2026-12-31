# ADR-004: Integration tests with deployed CDK stacks

**Date:** 2026-12-30  
**Status:** Accepted

## Context

Unit tests cannot show that CloudFront routing, S3 static files, the Function URL protection, the customer-managed
runtimes and response streaming work together. Each bundler and runtime combination has its own failure modes.

## Decision

Follow `kit-on-lambda` (its ADR-003): deploy real stacks, request them over HTTPS, destroy them.

- `examples/infra` has one stack per combination, all serving `examples/basic`: esbuild on Node.js, Bun on Node.js,
  Bun on Bun, and streaming on Node.js and on Bun. Stack names are `RemixOnLambdaInteg-<Config>-<timestamp>`.
- `tests/integration/deploy-destroy.test.ts` deploys in `beforeAll` and destroys in `afterAll`. It is skipped unless
  `RUN_AWS_INTEG=1`, so a plain `bun test` never deploys.
- The workflow `integration.yml` runs on pushes to `main` that touch the construct, the examples or the tests, on
  demand, and for pull requests labeled `run-integ`. It authenticates with OIDC (`AWS_INTEG_ROLE_ARN`). One
  concurrency group serializes runs, because `scripts/integ-cleanup.sh` destroys every `RemixOnLambdaInteg-*` stack.
- `integration-gate` in `pr-checks.yml` always reports, and passes when integration succeeded or was skipped. Mark
  it, not the integration job, as required in branch protection.

The integration stacks use the published runtimes of the package version, so a new Remix minor needs its runtimes
published before the tests can pass.

## Consequences

- Stacks deploy one at a time. Each stack creates two CloudFront Functions, and five stacks in parallel exceeded the
  CloudFront rate limit for `CreateFunction` ("Rate exceeded"). Stacks are deleted in parallel with `aws cloudformation delete-stack` (see `scripts/integ-cleanup.sh`), because each
  CloudFront distribution takes minutes to delete. A run takes up to an hour and costs a few cents.
- `examples/infra/outputs.json` holds ephemeral URLs and is ignored by git.
