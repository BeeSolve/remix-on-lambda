# remix-on-lambda

## 0.5.0

### Minor Changes

- 70dd627: `Remix` accepts `domain: { name, certificate, hostedZone? }` to serve the app on a custom domain. It sets the distribution's alias and certificate, derives `ORIGIN`, rejects a certificate outside `us-east-1`, and creates A and AAAA alias records when a hosted zone is given.

  A new guide, `docs/how-to/custom-domain.md`, shows the certificate stack in `us-east-1`, the app stack in another region with `crossRegionReferences`, and the deploy.

- b63885b: Add the `bundler` prop. `"esbuild"` bundles the handler with esbuild and Node.js, so `cdk synth` no longer needs Bun on the Node.js runtime (`esbuild` is an optional peer dependency). `"bun"` stays the default. Constructs that share an entry file no longer overwrite each other's bundle: the bundle directory now depends on the runtime, bundler, entry, `include` and `buildArgs`.

### Patch Changes

- b63885b: The Bun runtime image takes its Lambda Runtime API client from the `@beesolve/lambda-bun-runtime` package instead of a copy in the repository.
- b63885b: Align the README, `DOCS.md` and the getting started guide with `kit-on-lambda`: the three build and runtime options, an architecture diagram, local development and troubleshooting. The architecture decision records moved to `docs/adr`.
- 6eb1bb9: The browser interactivity guide shows how a hydrated form resets itself after a successful post.

## 0.4.1

### Patch Changes

- e1515b0: Document how fingerprinted asset server modules and `assetsDirectory` files are cached across deploys, and list the browser interactivity guide and the guestbook example in `DOCS.md`.
- 3f1f90c: A deploy now invalidates only the CloudFront paths served from `assetsDirectory`. Fingerprinted modules from the Remix asset server stay cached across deploys, so visitors after a deploy no longer make the function compile every module again.
- 09a2c11: Static files from `assetsDirectory` now reach browsers with `Cache-Control: public, max-age=0, must-revalidate` when S3 sends none, so browsers revalidate them instead of guessing how long they stay fresh.

## 0.4.0

### Minor Changes

- e88cf75: Support hydrated components. `include` copies browser source (and `tsconfig.json`) next to the bundled handler so the Remix asset server can compile it, `assetServerPath` routes the asset server path to the function and caches its responses in CloudFront, `clientEntryId()` names client entries after bundling, and `nodeModulesDirectory` points the asset server at the runtime's packages. On Bun, responses with a string body now keep their implicit `Content-Type` (Bun does not expose it in `response.headers`, so Lambda sent `application/json`).

## 0.3.0

### Minor Changes

- a3ffc3b: `request.url` now uses the host of the browser. The construct adds a CloudFront Function that copies the viewer `Host` header into `x-viewer-host`, and `createHandler` rebuilds `request.url` from it after the origin token check, so the Remix CSRF middleware and absolute URLs work on the CloudFront domain without setting `ORIGIN`. An explicit `ORIGIN` still wins. Adds the guestbook example (cookie session, CSRF-protected forms, DynamoDB).

## 0.2.0

### Minor Changes

- 5ea15f4: Use the newly published runtimes: `src/artifacts.json` has new runtime ARNs or a new default alias.

## 0.1.0

### Minor Changes

- c03f737: First release: `Remix` CDK construct (CloudFront, S3 assets, protected Function URL, Node.js 26 or Bun customer-managed runtime on arm64) and `createHandler` in `remix-on-lambda/runtime`.
