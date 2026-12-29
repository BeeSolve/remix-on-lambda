# remix-on-lambda

## 0.3.0

### Minor Changes

- a3ffc3b: `request.url` now uses the host of the browser. The construct adds a CloudFront Function that copies the viewer `Host` header into `x-viewer-host`, and `createHandler` rebuilds `request.url` from it after the origin token check, so the Remix CSRF middleware and absolute URLs work on the CloudFront domain without setting `ORIGIN`. An explicit `ORIGIN` still wins. Adds the guestbook example (cookie session, CSRF-protected forms, DynamoDB).

## 0.2.0

### Minor Changes

- 5ea15f4: Use the newly published runtimes: `src/artifacts.json` has new runtime ARNs or a new default alias.

## 0.1.0

### Minor Changes

- c03f737: First release: `Remix` CDK construct (CloudFront, S3 assets, protected Function URL, Node.js 26 or Bun customer-managed runtime on arm64) and `createHandler` in `remix-on-lambda/runtime`.
