# ADR-002: Runtime versions and aliases

**Date:** 2026-12-28  
**Status:** Accepted

## Context

Each runtime bundles a JavaScript engine (Node.js 26 or Bun) and Remix 3. Upstream moves on its own:
Bun ships often (Bun minors can break things), Node.js 26 receives patch and minor releases, and the
`remix` package releases minors frequently. In the 3.0 to 3.5 line every release was a minor, and
the 3.5.0 changelog lists a behavior change to `remix/data-table` predicates under patch changes, so
a patch is not guaranteed to be harmless. A daily job has to publish new runtimes without
surprising existing functions.

## Decision

1. Two runtimes per region, `remix-node` and `remix-bun`. Runtime versions are immutable.
2. Version name: `<remix>-<engine><engine version>-<build>`, for example `3.5.0-bun1.5.0-0`. `build`
   counts rebuilds of the same Remix and engine versions.
3. Aliases per runtime:
   - `candidate`: every new version is published under it first. The smoke test runs against it.
   - `<x.y.z>`, `<x.y>`, `<x>` and `latest` of the Remix version: move to the newest version, never to an older one.
     The construct default is `<x.y>`.
4. What the daily job upgrades:
   - Bun: every stable patch and minor, taking the latest Bun.
   - Node.js: latest patch and minor of the 26 line. A new Node major is a manual change.
   - Remix patch: automatic. It moves `<x.y>`.
   - Remix minor: published under a new `<x.y>` alias. The previous `<x.y>` stays. The construct default
     moves only with a new package release, after a human reads the Remix changelog.
   - Remix major: manual.
5. A moving alias moves only after the smoke test passes against the `candidate` alias in that region.
6. The package pins the runtime ARN and the `<x.y>` alias per region in `src/artifacts.json`. Because `<x.y>`
   moves with patch releases, the file changes only for a new Remix minor or a new region. Runtime-only updates
   need no package release. A change of `artifacts.json` is a minor release, a construct API break is a major release.
7. Published runtime versions are never deleted, because functions reference them.

## Consequences

- Functions on `<x.y>` get Remix patches, Bun and Node updates on their next cold start without a redeploy.
- A broken engine update can reach those functions. The smoke test gate and pinning to `<x.y.z>` limit the damage.
- The default alias of an installed package version never jumps to a new Remix minor.
