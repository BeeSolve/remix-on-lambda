# ADR-005: Take the Bun runtime client from `@beesolve/lambda-bun-runtime`

**Date:** 2026-12-30  
**Status:** Accepted

## Context

The Bun runtime image needs a client for the Lambda Runtime API. The repository held a copy of
`command/runtime.mts` of `BeeSolve/lambda-bun-runtime`, with a `NOTICE.md` for its MIT license and a lint ignore for
the copied file. A copy does not follow fixes of the original.

## Decision

Depend on `@beesolve/lambda-bun-runtime` (pinned, dev dependency) and let `command/buildRuntime.ts` bundle
`node_modules/@beesolve/lambda-bun-runtime/dist/runtime.mts`, which the package ships. Remove the copy and the notice.
Both packages belong to BeeSolve s.r.o. and are MIT licensed, so the package carries its own license.

## Consequences

- A change of the client arrives with a version bump of the dev dependency. The `publish-runtimes` workflow
  does not watch `package.json`, so republish the runtimes (workflow dispatch) after such a bump.
- `kit-on-lambda` uses the same package for its Bun runtime.
