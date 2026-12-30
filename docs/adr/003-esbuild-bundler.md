# ADR-003: Optional esbuild bundler so `cdk synth` does not need Bun

**Date:** 2026-12-30  
**Status:** Accepted

## Context

The construct bundles the handler during `cdk synth` with `bun build`. Teams that run their app on the
Node.js runtime then still need Bun on every machine that synthesizes the stack. `kit-on-lambda` solves the
same problem with esbuild for Node.js and Bun for the Bun runtime.

## Decision

Add the `bundler` prop with the values `"bun"` (default) and `"esbuild"`.

- `"esbuild"` runs `bundle.js` with `node`, uses the esbuild JavaScript API, and keeps `remix` and `remix/*` external,
  exactly like the Bun bundler. `esbuild` is an optional peer dependency, so installs that use Bun do not pull it in.
- `"esbuild"` builds only for the `"node"` runtime. The Bun runtime keeps the Bun bundler, because the bundle is
  written for Bun's module resolution. `buildArgs` are `bun build` arguments and are rejected with esbuild.
- The default stays `"bun"` so existing apps produce the same bundle after an upgrade.
- `bundle.js` no longer depends on Bun APIs, so both bundlers run from the same script.

The supported combinations match `kit-on-lambda`:

| Bundler | Runtime |
| ------- | ------- |
| bun     | node    |
| bun     | bun     |
| esbuild | node    |

The bundle directory (`.remix-on-lambda/<runtime>-<hash>`) depends on the entry, bundler, `include` and
`buildArgs`. CDK reads the bundle after every construct is built, so two constructs that shared a directory
received the bundle that was written last.

## Consequences

- Node.js users need no Bun installation to synthesize or deploy.
- The Bun bundler and the esbuild bundler can produce slightly different output for the same entry. Both are
  deployed in the integration tests.
