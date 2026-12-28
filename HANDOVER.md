# Handover: remix-on-lambda

## Goal (from the user, BeeSolve)

- Create CMR (Lambda customer managed runtimes) for Bun 1.5.0 and Node.js 26, each bundling the latest Remix 3 (all node_modules), so users only supply their user code.
- Use these CMRs inside a CDK construct similar to BeeSolve/kit-on-lambda (SvelteKit on Lambda), e.g. assets behind CloudFront, app on Lambda Function URL, etc. Goal: an easy way of running Remix 3 on AWS infrastructure.
- Do NOT use any BeeSolve auth packages; use everything Remix itself offers (router, components, sessions, cookies, static file handling, etc.).
- Must run on arm64 (not x86_64).
- Benchmark arm64 first, then compare the two runtimes (Node vs Bun) in an initial ADR. Otherwise the benchmark is not needed afterwards.
- GitHub Actions that daily check for new versions of Remix, Bun and Node.js, and automatically build and publish the CMRs to predefined regions, similar to how @beesolve/lambda-bun-runtime works.
- npm package is named `remix-on-lambda` (no @beesolve scope), like `kit-on-lambda`.
- Deploy to the KiroSandbox AWS account in eu-central-1 for experiments.

## Repositories

- BeeSolve/remix-on-lambda: target repo, was empty. Branch `research` holds the x86_64 spike (never to be merged to main). Real work goes to main/feature branches.
- BeeSolve/kit-on-lambda: reference for CDK construct, build tooling (mise, bun, CDK), docs structure. Study it read-only.
- References:
  - https://remix.run
  - https://barlog.sk/blog/remix-3-on-lambda
  - https://barlog.sk/blog/bun-lambda-customer-managed-runtime
  - https://github.com/beesolve/lambda-bun-runtime
  - https://github.com/aws/aws-lambda-nodejs-runtime

## npm status (needs the local agent)

- The cloud agent has no npm auth (`npm whoami` gives ENEEDAUTH, no ~/.npmrc, no NPM_TOKEN/NODE_AUTH_TOKEN).
- `remix-on-lambda` was unclaimed on npm (registry 404) at the time of writing.
- TODO: publish a placeholder package `remix-on-lambda` (`npm publish --access public`) to reserve the name. Then configure npm trusted publishing (OIDC) for GitHub Actions on BeeSolve/remix-on-lambda for the daily publish workflow (a trusted publisher can only be configured after the package exists).

## Open questions (unanswered by the user)

1. Pin Bun runtime to 1.5.0 or track latest Bun in the daily job? (Verify Bun 1.5.0 exists and works with Remix 3.)
2. Target regions for daily CMR publishing (only eu-central-1 for now?).
3. AWS credentials for CI: GitHub OIDC role in the publishing account? Need account ID / role ARN. Trust policy and role can be written as CDK.
4. Should published runtimes be shared with other accounts as @beesolve/lambda-bun-runtime does (everyone or specific accounts)?
5. Should the construct take `runtime: "node" | "bun"` (suggested, Node default)?
6. Scope of "use everything Remix offers" and construct design (assets on CloudFront, app on Function URL as in kit-on-lambda) - suggested, unconfirmed.

## Spike results (x86_64, branch `research`)

Built and deployed in eu-central-1, KiroSandbox account 488952773846. Four functions (x86_64, 1024 MB, 30 s timeout):

- remix-cmr-node26: CMR `remix-node26` (public.ecr.aws/lambda/nodejs:26 base, Node 26.15.1, Remix 3.5.0 node_modules at /var/node_modules, NODE_OPTIONS=--import=remix/node-tsx), zip 2,963 B
- remix-cmr-bun: CMR `remix-bun` (provided:al2023 + Bun 1.4.5 + runtime client adapted from BeeSolve/lambda-bun-runtime, MIT, credited in runtimes/bun/NOTICE.md), zip 2,963 B
- remix-docker-node26: container image baseline, 174.6 MB
- remix-zip-node26: managed nodejs26.x, 40.5 MB zip

Median cold starts over 15 forced cold starts per variant (ms):

| Variant | Init | First invoke | Cold total |
| --- | --- | --- | --- |
| remix-cmr-bun | 206 | 16 | 222 |
| remix-zip-node26 | 315 | 189 | 496 |
| remix-cmr-node26 | 444 | 193 | 627 |
| remix-docker-node26 | 456 | 192 | 664 |

Findings:

- Bun is about 2-3x faster than every Node variant, but there is no Bun zip/container baseline, so Bun-vs-CMR effects cannot be separated.
- The Node CMR is no faster than the container image and slower than the managed zip. 4 of 15 Node CMR Init values were 939-975 ms, cause unknown.
- CMR benefit: the artifact shrinks from 40.5 MB / 174.6 MB to 3 KB, and a Remix upgrade is a new runtime version plus an alias move.
- Remix 3.5.0 needs Bun >= 1.4.3.

## Caveats and gotchas

- The spike is x86_64. The real work must be arm64 and benchmarks redone.
- The Node runtime client splits the handler string at the first dot, so handler `src/lambda.ts.handler` did not resolve. The spike uses a one-line shim app/lambda.mjs with handler `lambda.handler`. Bun uses `src/lambda.handler`.
- Cold starts were forced via env var change, single run, one region, one memory size. Not first-after-publish.
- ECR policies on the runtime repos have no aws:sourceArn condition because the source ARN Lambda uses for CMR pulls is undocumented (open item).
- The sandbox had no Docker. Images were built and pushed with `crane` (scripts/build-runtimes.sh). The system AWS CLI 2.38 lacks CMR commands, so AWS CLI 2.44.8 was installed locally into .tools/bin (gitignored). A local agent with Docker and a newer CLI may not need these workarounds.
- Lockfile rule: never edit bun.lock (or any lockfile) by hand. Regenerate with `bun install` using the pinned Bun version. If unrelated changes appear, investigate and report rather than trimming manually.
- results/ contains the AWS account ID 488952773846.
- Spike resources were cleaned up on 2026-12-28 (eu-central-1, account 488952773846): the four functions and their log groups, runtimes remix-node26 and remix-bun (all versions and aliases; both now PENDING_DELETION), ECR repos remix-node26-runtime, remix-bun-runtime, remix-docker-baseline, and IAM role remix-spike-lambda-role. Deleted runtime names stay reserved for 7 days (the API reports PendingDeletionAt 2027-01-27), so the same runtime names cannot be recreated until then; use different names or restore-runtime.
- One early build mistakenly created two ECR repos in us-east-1. They were deleted and the scripts now pin eu-central-1.
- Publishing from the cloud agent: use git over HTTPS. `gh` GraphQL commands fail, so use `gh api`. PRs cannot be created against an empty repo (no base branch).

## Suggested next steps for the local agent

1. Reserve the npm name (placeholder publish) and set up trusted publishing.
2. Create the real project on main (study kit-on-lambda and lambda-bun-runtime structure): arm64 CMR builds for Node 26 and Bun (1.5.0 if valid), CDK construct (CloudFront + assets + Function URL, runtime option), example app using only Remix features.
3. Benchmark arm64 and write the initial ADR comparing Node vs Bun.
4. Add a daily GitHub Actions workflow that checks for new Remix/Bun/Node versions, builds and publishes CMRs to configured regions.
5. Resolve the open questions above with the user.

## Files in the research branch

README.md (method/results), app/, deps/ (package.json, bun.lock), infra/deploy.sh, runtimes/bun/, scripts/ (build-runtimes.sh, publish-runtimes.sh, smoke.sh, benchmark.mjs, cleanup.sh, probe-import.mjs), results/.
