---
"remix-on-lambda": minor
---

`request.url` now uses the host of the browser. The construct adds a CloudFront Function that copies the viewer `Host` header into `x-viewer-host`, and `createHandler` rebuilds `request.url` from it after the origin token check, so the Remix CSRF middleware and absolute URLs work on the CloudFront domain without setting `ORIGIN`. An explicit `ORIGIN` still wins. Adds the guestbook example (cookie session, CSRF-protected forms, DynamoDB).
