---
name: sync-package-docs
description: Keep this package's agentic documentation (DOCS.md + docs/how-to/ guides) in sync with the code. Use when the Remix construct props, the runtime helpers (`remix-on-lambda/runtime`), a how-to workflow or an example change. Internal to the remix-on-lambda repo.
---

## Overview

This is the `remix-on-lambda` binding for the generic `agentic-package-docs` skill. The method, the non-negotiable rules, the DOCS.md / how-to templates, and the sync procedure live in that user-level skill - **read and follow it.** This file only supplies the concrete values for THIS repo. Where they overlap, these repo-specific values win.

## Repo-Specific Bindings

- **Package:** `remix-on-lambda` - a SINGLE published package (not a monorepo), npm name is UNSCOPED. Docs go at the repo ROOT.
- **Repo / branch:** `https://github.com/BeeSolve/remix-on-lambda`, branch `main`, org casing `BeeSolve`.
- **Install command:** `npm i` (primary); mention `bun i` as an alternative. `aws-cdk-lib` and `constructs` are peer dependencies; `esbuild` is an optional peer dependency for the `esbuild` bundler.
- **Package manager:** bun (`bun.lock`, `bun test`).
- **Public API (verify in source before writing):**
  - `.` -> the `Remix` construct (`src/index.ts`); key props: `runtime: "node" | "bun"`, `bundler: "bun" | "esbuild"`, `entry`, `assetsDirectory`, `include`, `assetServerPath`, `streaming`, `origin`, `domain`, `remixRuntime`, `lambdaProps`, `distributionProps`; exposes `distribution`, `handler` and `assetsBucket`.
  - `./runtime` -> `createHandler`, `getAwsEvent`, `getAwsContext` and the asset server helpers (`src/runtime.ts`).
- **Examples (confirm before linking):** `examples/basic`, `examples/guestbook`.
- **Publish mechanism:** the `files` array in `package.json`. It must include `"dist"`, `"docs/how-to"`, `"DOCS.md"`. There is no `.npmignore`.
- **Keep OUT of the tarball:** `docs/adr/*` and the OIDC setup guide. The `docs/how-to`-only allowlist keeps them out automatically; never add the whole `"docs"` folder. The Further Reading ADR links point to the GitHub `docs/adr` path (GitHub only).

## Verification Gates (this repo)

```bash
bun run check        # format check, lint and type check (run `bun run fmt` first if markdown tables need realignment)
bun test

# tarball check
npm pack --dry-run   # or: bun pm pack --dry-run
```

The pack output must include `DOCS.md` and `docs/how-to/*.md` and must NOT include `docs/adr/*`.

## Release Note (uses changesets)

A docs-only change is a `patch`: create `.changeset/<slug>.md` with frontmatter `"remix-on-lambda": patch` and a short summary.

## Audit

```bash
grep -c "Coming soon" DOCS.md                    # expect 0
grep -c "Keywords:" DOCS.md                       # expect 1
grep -c "matches the installed version" DOCS.md   # expect 1
ls docs/how-to/                                    # guides linked from DOCS.md must exist here
```

## Scope Note

Internal tooling for `remix-on-lambda`. Not published to npm, not referenced from the package README.
