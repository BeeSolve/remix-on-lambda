# Custom domain

Serve the app on your own domain, for example `app.example.com`, instead of only on the `*.cloudfront.net` domain. [examples/guestbook](https://github.com/BeeSolve/remix-on-lambda/tree/main/examples/guestbook) does this when you set `DOMAIN_NAME`.

## Prerequisites

- A Route 53 public hosted zone for the domain, or for a parent of it, in the account you deploy to. If the parent domain lives in another account, delegate a subdomain: create a hosted zone for it here and add an NS record with its four name servers in the parent zone.
- The app stack in a region where the runtime is published: `eu-north-1`, `eu-central-1`, `eu-west-1`, `us-east-1` or `us-west-2`.
- CDK bootstrapped in that region and in `us-east-1`: `cdk bootstrap aws://<account>/eu-west-1 aws://<account>/us-east-1`.

## Steps

### 1. Create the certificate in us-east-1

CloudFront only accepts certificates from `us-east-1`, whatever the region of the stack. Put the certificate in its own stack there, and set `crossRegionReferences` on both stacks so the app stack can use it:

```ts
import { App, Stack } from "aws-cdk-lib";
import { Certificate, CertificateValidation } from "aws-cdk-lib/aws-certificatemanager";
import { HostedZone } from "aws-cdk-lib/aws-route53";
import { Remix } from "remix-on-lambda";

const app = new App();
const account = process.env.CDK_DEFAULT_ACCOUNT;

const certificateStack = new Stack(app, "AppCertificate", {
  env: { account, region: "us-east-1" },
  crossRegionReferences: true,
});
const certificate = new Certificate(certificateStack, "Certificate", {
  domainName: "app.example.com",
  validation: CertificateValidation.fromDns(
    HostedZone.fromLookup(certificateStack, "Zone", { domainName: "example.com" }),
  ),
});
```

The certificate is validated through a DNS record in the hosted zone, so the domain must already resolve through that zone.

### 2. Pass the domain to Remix

```ts
const stack = new Stack(app, "App", {
  env: { account, region: "eu-west-1" },
  crossRegionReferences: true,
});
new Remix(stack, "Remix", {
  entry: `${import.meta.dirname}/../app/lambda.ts`,
  domain: {
    name: "app.example.com",
    certificate,
    hostedZone: HostedZone.fromLookup(stack, "Zone", { domainName: "example.com" }),
  },
});
```

With `hostedZone`, the construct creates A and AAAA alias records that point the name at the distribution. If the app stack is in `us-east-1` too, create the certificate in the same stack and leave out `crossRegionReferences`.

### 3. Deploy

```sh
cdk deploy --all
```

CDK deploys the certificate stack first, because the app stack depends on it. The first deploy waits for certificate validation, which usually takes a few minutes. `cdk destroy --all` deletes them in the reverse order.

## What changes in the app

- `ORIGIN` is set to `https://<name>`, so `request.url` and origin checks use the custom domain. An explicit `origin` prop takes precedence.
- The `*.cloudfront.net` domain keeps serving pages, but the Remix CSRF middleware rejects form posts made there, because their origin is not the custom domain.

## Common Pitfalls

- **Certificate from another region.** A certificate ARN outside `us-east-1` fails at synth.
- **`domain` and `distributionProps` together.** `domain` replaces `distributionProps.domainNames` and `distributionProps.certificate`, and setting both is an error. For several names on one distribution, use `distributionProps` and create the records yourself.
- **No hosted zone.** Without `hostedZone`, point the name at `remix.distribution.distributionDomainName` with your DNS provider.
- **A name that does not resolve right after the first deploy.** A resolver that looked up the name before its records existed caches the empty answer for as long as the zone's SOA allows, up to 15 minutes with Route 53 defaults. Lower the SOA TTL and negative TTL of a test zone to 60 seconds to keep this short.
- **`cdk.context.json` in a public repository.** `HostedZone.fromLookup` writes the zone ID and account ID to it. Add it to `.gitignore`, or pass the zone with `HostedZone.fromHostedZoneAttributes` instead.
- **Stack deletion order.** The certificate stack exports a value the app stack imports, so delete the app stack first. `cdk destroy --all` does that for you.

## See Also

- [Getting Started](./getting-started.md)
- [Guestbook example](https://github.com/BeeSolve/remix-on-lambda/tree/main/examples/guestbook)
