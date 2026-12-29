---
"remix-on-lambda": minor
---

Support hydrated components. `include` copies browser source (and `tsconfig.json`) next to the bundled handler so the Remix asset server can compile it, `assetServerPath` routes the asset server path to the function and caches its responses in CloudFront, `clientEntryId()` names client entries after bundling, and `nodeModulesDirectory` points the asset server at the runtime's packages. On Bun, responses with a string body now keep their implicit `Content-Type` (Bun does not expose it in `response.headers`, so Lambda sent `application/json`).
