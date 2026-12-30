---
"remix-on-lambda": minor
---

`Remix` accepts `domain: { name, certificate, hostedZone? }` to serve the app on a custom domain. It sets the distribution's alias and certificate, derives `ORIGIN`, rejects a certificate outside `us-east-1`, and creates A and AAAA alias records when a hosted zone is given.
