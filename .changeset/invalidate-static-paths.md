---
"remix-on-lambda": patch
---

A deploy now invalidates only the CloudFront paths served from `assetsDirectory`. Fingerprinted modules from the Remix asset server stay cached across deploys, so visitors after a deploy no longer make the function compile every module again.
