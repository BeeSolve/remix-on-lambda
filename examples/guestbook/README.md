# Guestbook example

A small Remix 3 app on the `remix-on-lambda` runtime. Visitors sign in with a name and post short messages.

- A cookie session holds the name. The signing key comes from Secrets Manager.
- `csrf()` protects every form.
- Entries are stored in DynamoDB.
- The entry form is hydrated in the browser. It counts characters, and it clears itself after a successful post.
- `public/app.css` is served from S3, and the browser modules are served by the Remix asset server at `/assets/*`.

The guides explain each part:

- [Sessions, forms and a database](../../docs/how-to/sessions-and-database.md)
- [Browser interactivity](../../docs/how-to/browser-interactivity.md)

## Run the tests

```sh
bun install
bun test
```

## Deploy

The stack needs AWS credentials and a region. It deploys the Node.js runtime with buffered responses by default:

```sh
bun run deploy
```

The CloudFront domain is printed as the `CloudFrontDomain` output. Remove the stack with `bun run destroy`. The S3 asset bucket is kept when the stack is deleted, so delete it yourself afterwards.

These environment variables change what is deployed:

| Variable            | Effect                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------- |
| `REMIX_RUNTIME=bun` | Use the Bun runtime instead of Node.js.                                                     |
| `STREAMING=true`    | Stream responses (Function URL in `RESPONSE_STREAM` mode).                                  |
| `STACK_NAME`        | Stack name, `RemixOnLambdaGuestbook` by default. Set it to deploy several copies.           |
| `DOMAIN_NAME`       | Serve the app on this custom domain. Adds a `<STACK_NAME>Certificate` stack in `us-east-1`. |
| `HOSTED_ZONE_NAME`  | Route 53 zone for `DOMAIN_NAME`, `DOMAIN_NAME` by default. It must be in the same account.  |
| `REMIX_RUNTIME_ARN` | Use a different runtime ARN with alias `3.5`, for example one you published yourself.       |

For example, a second copy on Bun with streaming:

```sh
STACK_NAME=RemixOnLambdaGuestbookBunStreaming REMIX_RUNTIME=bun STREAMING=true bun run deploy
```

And one on a custom domain in the Route 53 zone `example.com`:

```sh
DOMAIN_NAME=guestbook.example.com HOSTED_ZONE_NAME=example.com bunx cdk deploy --all --require-approval never
```

The zone lookup writes `cdk.context.json`, which holds your account and zone IDs. It is ignored by git.
