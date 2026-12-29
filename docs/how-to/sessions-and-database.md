# Sessions, forms and a database

[examples/guestbook](https://github.com/BeeSolve/remix-on-lambda/tree/main/examples/guestbook) is a small app with a cookie session, CSRF-protected forms and DynamoDB. It uses only Remix middleware and the AWS SDK.

## Sessions

Lambda keeps no state between invocations, so use a session storage that does not need the filesystem or process memory. Cookie storage keeps the session in the signed cookie itself:

```ts
import { createCookie } from "remix/cookie";
import { session } from "remix/middleware/session";
import { createCookieSessionStorage } from "remix/session-storage/cookie";

const sessionCookie = createCookie("__session", {
  secrets: [process.env.SESSION_SECRET],
  httpOnly: true,
  sameSite: "lax",
  maxAge: 60 * 60 * 24 * 7,
});

export const router = createRouter({
  middleware: [formData(), session(sessionCookie, createCookieSessionStorage()), csrf(), render()],
});
```

Run `formData()` and `session()` before `csrf()`. The cookie is marked `Secure` automatically, because the handler rebuilds `request.url` with `https` and the CloudFront domain.

Keep the signing secret out of the code. The example generates one in Secrets Manager and passes it through `lambdaProps.environment`. Put a secret into the environment only if you accept that it is visible in the function configuration.

## CSRF protection

`csrf()` checks a synchronizer token and, when the browser sends one, that `Origin` or `Referer` matches the request origin. Behind CloudFront the Function URL sees its own host, so `Remix` adds a CloudFront Function that copies the viewer `Host` into `x-viewer-host`, and `createHandler` rebuilds `request.url` from it after it has verified the origin token. A form posts the token in a hidden field:

```tsx
<input type="hidden" name="_csrf" value={getCsrfToken(context)} />
```

Set `origin` (or `distributionProps.domainNames`) if you want a fixed public origin instead. It takes precedence over the viewer host.

## DynamoDB

Create the table in the same stack, pass its name through the environment and grant the handler only the actions it uses:

```ts
const remix = new Remix(stack, "Remix", {
  entry,
  lambdaProps: { environment: { TABLE_NAME: table.tableName } },
});

table.grant(remix.handler, "dynamodb:PutItem", "dynamodb:Query");
```

The construct bundles the AWS SDK into your handler, so it works on the Node.js and the Bun runtime alike and no SDK comes from the runtime.
