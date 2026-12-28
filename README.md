# Remix 3 on AWS Lambda customer-managed runtimes (spike)

## Goal

Check whether moving Remix 3.5.0's dependency tree (62.8 MB of unique file content in `node_modules`, 111.3 MB when every path is counted separately, 96 packages) out of the function package and into a Lambda customer-managed runtime (CMR) changes cold start behavior and deployment size. The same sample app (`app/`, user code only, about 3 KB zipped) runs in four variants in `eu-central-1`:

| Function | Runtime | Package | Where Remix deps live |
|---|---|---|---|
| `remix-cmr-node26` | CMR `remix-node26` (Node.js 26.15.1) | zip, 2,963 B | runtime image, `/var/node_modules` |
| `remix-cmr-bun` | CMR `remix-bun` (Bun 1.4.5) | zip, 2,963 B | runtime image, `/var/node_modules` |
| `remix-docker-node26` | container image on `public.ecr.aws/lambda/nodejs:26` | image | `/var/task/node_modules` in the image |
| `remix-zip-node26` | managed `nodejs26.x` | zip, 40,520,126 B | `node_modules` inside the zip |

All four use x86_64, 1024 MB memory, 30 s timeout and the same app code.

## Architecture

```
 deps/package.json (remix 3.5.0) + bun.lock
            |  bun install -> deps/node_modules (62.8 MB unique)
            v
 scripts/build-runtimes.sh  (crane, no Docker)
   base: public.ecr.aws/lambda/nodejs:26      + /var/node_modules + NODE_OPTIONS=--import=remix/node-tsx
   base: public.ecr.aws/lambda/provided:al2023 + bun + Bun RIC + /var/node_modules
            |  push                                     ECR: remix-node26-runtime, remix-bun-runtime
            v
 scripts/publish-runtimes.sh   aws lambda-core create-runtime / create-runtime-version / alias "latest"
            |
            v
 Lambda function (--runtime custom --runtime-config RuntimeArn=...,RuntimeAlias=latest)
   /var/task = app code only (3 KB)        /var/node_modules = Remix deps from the runtime image
```

Module resolution: ESM ignores `NODE_PATH`, but walks up directories. Files in `/var/task/**` therefore find packages in `/var/node_modules`, for both Node and Bun, without a loader hack. Node loads the TypeScript/JSX sources through `remix/node-tsx` (set in the runtime image `NODE_OPTIONS`). Bun runs TypeScript/JSX natively and reads `tsconfig.json` from the working directory, so the Bun `bootstrap` does `cd "$LAMBDA_TASK_ROOT"` first.

Handlers:

- Node variants (CMR, container, managed zip): `lambda.handler`, through the shim `app/lambda.mjs`. The Node runtime interface client splits the handler string at the first dot, so `src/lambda.ts.handler` does not resolve and a one-line shim re-exporting `src/lambda.ts` is used.
- Bun CMR: `src/lambda.handler` (the Bun RIC imports `${LAMBDA_TASK_ROOT}/src/lambda` directly).

## Directory layout

```
app/                  sample Remix app (user code only) + lambda.mjs shim
deps/                 package.json + bun.lock for the Remix dependency tree (baked into runtimes)
runtimes/bun/         Bun RIC (runtime.mts, adapted from BeeSolve/lambda-bun-runtime, MIT) + bootstrap + NOTICE.md
runtimes/node/        reserved (the Node runtime reuses the AWS nodejs:26 base image RIC)
scripts/build-runtimes.sh     build and push both runtime images with crane
scripts/publish-runtimes.sh   create runtimes, versions and aliases (writes results/runtimes.json)
scripts/smoke.sh              invoke each function, assert HTML and /health runtime
scripts/benchmark.mjs         forced cold start benchmark (writes results/coldstarts.{json,csv})
scripts/cleanup.sh            delete everything (never run automatically)
infra/deploy.sh               role, four functions, container image (writes results/deployment.json)
results/                      images.json, runtimes.json, deployment.json, coldstarts.json, coldstarts.csv
```

## Building without Docker

The sandbox has no Docker daemon. Images are assembled with [crane](https://github.com/google/go-containerregistry): `crane append --platform linux/amd64 -b <base> -f layer.tar` adds one layer (a tar with root ownership) on top of the AWS base image, and `crane mutate` sets environment variables. Base images keep Docker v2 schema2 media types, which CMR accepted. The Bun layer holds the `bun` binary (107.4 MB uncompressed), the compiled RIC and `bootstrap`.

## Commands

```bash
export PATH=$PWD/.tools/bin:$PATH AWS_REGION=eu-central-1 AWS_DEFAULT_REGION=eu-central-1
# AWS CLI 2.44.8 is required for `aws lambda-core` and `--runtime custom`; 2.38 lacks them.
(cd deps && ../.tools/bin/bun install --frozen-lockfile)   # bun 1.4.5 pinned in .bun-version
bash scripts/build-runtimes.sh      # build + push runtime images
bash scripts/publish-runtimes.sh    # runtimes, versions, aliases
bash infra/deploy.sh                # IAM role, 4 functions, docker baseline image
bash scripts/smoke.sh               # statusCode 200, album HTML, /health runtime name
node scripts/benchmark.mjs 15       # needs .work/ev.json (Function URL v2 event for GET /albums/thriller)
bash scripts/cleanup.sh             # delete everything (see below)
```

Cleanup order, implemented in `scripts/cleanup.sh`: functions, runtime aliases, runtime versions, runtimes, ECR repositories (`--force` removes every image), IAM role, S3 bucket (none was created because the zip is under 50 MB), log groups. After `delete-runtime` the runtime name stays reserved for 7 days (recoverable with `restore-runtime`), so a runtime with the same name cannot be recreated during that window. The runtime image must stay in ECR as long as a runtime version exists. The pre-existing CDK bootstrap repository and the unrelated `remote-*` functions are not touched.

## Deployed resources (eu-central-1, account 488952773846)

Cleaned up on 2026-12-28: all resources below were deleted and verified gone (runtimes `remix-node26` and `remix-bun` remain in `PENDING_DELETION`, and their names stay reserved for 7 days). The list records what the spike created.

- `arn:aws:lambda:eu-central-1:488952773846:function:remix-cmr-node26`
- `arn:aws:lambda:eu-central-1:488952773846:function:remix-cmr-bun`
- `arn:aws:lambda:eu-central-1:488952773846:function:remix-docker-node26`
- `arn:aws:lambda:eu-central-1:488952773846:function:remix-zip-node26`
- `arn:aws:lambda:eu-central-1:488952773846:runtime/remix-node26` (version `3.5.0`, aliases `latest`, `3.5`)
- `arn:aws:lambda:eu-central-1:488952773846:runtime/remix-bun` (version `3.5.0`, aliases `latest`, `3.5`)
- ECR repositories `remix-node26-runtime`, `remix-bun-runtime`, `remix-docker-baseline`
- IAM role `remix-spike-lambda-role`

## Sizes

| Artifact | Function package | Image, compressed | Added by us, compressed | Added, uncompressed |
|---|---|---|---|---|
| `remix-cmr-node26` / `remix-cmr-bun` zip | 2,963 B (about 3 KB) | n/a | n/a | n/a |
| `remix-zip-node26` zip | 40.5 MB (111.3 MB unzipped, sum of file sizes) | n/a | n/a | n/a |
| `remix-docker-node26` image (tag `3.5.0-02ebd87f`) | n/a | 174.6 MB | 23.2 MB (`node_modules` layer, last layer of the manifest) | about 68 MB |
| runtime image `remix-node26-runtime:3.5.0-53177746` | n/a | 174.5 MB | 23.2 MB | 68.0 MB |
| runtime image `remix-bun-runtime:3.5.0-759033f3` | n/a | 123.7 MB | 80.3 MB (Bun binary + deps) | 175.4 MB |

Image sizes come from `crane manifest` (layer sizes, compressed), written to `results/images.json` and `results/deployment.json`; `aws ecr describe-images` was not used. The container image is 174.6 MB compressed, of which the Node base image is about 151.3 MB. The "added by us" figure is the size of the last manifest layer (23,233,269 B for the docker image, 23,216,677 B for the Node runtime image). The two images differ by only about 21 KB in total because both add the same dependency tree, the docker image plus the app code.

About the byte counts for the dependency tree: `bun install` hardlinks files from its cache, so `du -sb deps/node_modules` (62.8 MB) counts each inode once, and the layer tar (68.0 MB, which stores hardlinks as links and includes tar headers) does the same. A zip stores every path as a separate file, so the managed zip function unzips to 111.3 MB (sum of the uncompressed sizes of the 8,902 zip entries, which include 99 symlinks; `deploy.sh` now sums regular files only, so a rerun would record about 7 KB less, 111,282,364 B) even though it holds the same content. Earlier versions of this README gave 71 MB and 135.1 MB, which were `du -sk` disk-block sums (rounded up to 4 KB blocks) of the two trees. All figures here are byte sums, and the 250 MB unzipped limit check in `infra/deploy.sh` now uses the byte sum too.

Moving the dependencies out reduces the per-function artifact from 40.5 MB (zip) or 174.6 MB (image) to about 3 KB. The dependency bytes still exist, once, in the runtime image, and are shared by every function that uses the runtime.

## Results

Method: `scripts/benchmark.mjs` runs 15 iterations per variant, interleaved round-robin. Each iteration changes the `BENCH_NONCE` environment variable with `update-function-configuration` (keeping `NODE_OPTIONS` on the zip function), waits for `function-updated-v2`, then invokes once (cold, with `--log-type Tail`) and once more (warm). Values are parsed from the `REPORT` line. All 60 cold invocations returned HTTP 200 and all REPORT lines contained `Init Duration` (the CMR REPORT lines have the same format as managed runtimes). "Cold total" is Init Duration + Duration of the first invocation. Client wall time is measured around the `aws lambda invoke` CLI call, so it includes about 1 s of CLI startup, TLS and network and is only useful for relative comparison. Raw rows: `results/coldstarts.json`, `results/coldstarts.csv`.

Cold start, all 15 samples, in ms (min / median / p90 / max):

| Variant | Init Duration | Duration (first invoke) | Cold total | Billed (cold) | Client wall |
|---|---|---|---|---|---|
| `remix-cmr-node26` | 367 / **444** / 967 / 975 | 180 / 193 / 214 / 223 | 551 / **627** / 1171 / 1184 | 552 / 627 / 1171 / 1184 | 1558 / 1687 / 2203 / 2220 |
| `remix-cmr-bun` | 190 / **206** / 247 / 274 | 15 / 16 / 20 / 27 | 205 / **222** / 266 / 301 | 206 / 223 / 267 / 301 | 1213 / 1254 / 1344 / 1449 |
| `remix-docker-node26` | 367 / **456** / 577 / 672 | 176 / 192 / 206 / 211 | 543 / **664** / 768 / 882 | 543 / 665 / 768 / 883 | 1574 / 1691 / 1798 / 2004 |
| `remix-zip-node26` | 271 / **315** / 327 / 349 | 178 / 189 / 192 / 194 | 463 / **496** / 516 / 531 | 464 / 497 / 517 / 531 | 1526 / 1635 / 1696 / 1730 |

Median excluding iteration 1 (14 samples), in ms:

| Variant | Init Duration | Cold total | Client wall |
|---|---|---|---|
| `remix-cmr-node26` | 469 | 665 | 1708 |
| `remix-cmr-bun` | 208 | 224 | 1260 |
| `remix-docker-node26` | 432 | 634 | 1686 |
| `remix-zip-node26` | 314 | 495 | 1634 |

Warm invocation Duration (median): 3 ms for the three Node variants, 4 ms for Bun (range 2 to 5 ms). Max memory used: 112 MB (Node variants), 61 MB (Bun).

## Interpretation

The only like-for-like comparison among the variants is between the three Node ones, which share the runtime, loader and app. Bun differs in base OS image, runtime, runtime interface client (RIC) and TypeScript loading, so it is compared as a stack.

- Bun stack versus Node stack: the Bun CMR (Bun with native TS/JSX on `provided:al2023`) has a median cold total of 222 ms against 496 to 664 ms for the three Node variants. Bun's maximum (301 ms) is below every Node minimum (463 ms), so the gap is real in these samples. It is a gap between "Bun runtime and RIC" and "Node with the `remix/node-tsx` loader and the AWS Node RIC". The benchmark has no Bun container or Bun zip baseline and no precompiled-JS Node variant, so it cannot say how much of the gap comes from running as a CMR, from Bun itself, or from the Node TS loader. The Init and Duration split differs between the two RICs, so only the cold total is comparable across Bun and Node.
- Node CMR versus container: not distinguishable at n=15. Median cold total is 627 ms for the CMR and 664 ms for the container over all samples, but 665 ms versus 634 ms without iteration 1, so the order flips. Init medians (444 versus 456 ms, 469 versus 432 ms without iteration 1) show the same. The CMR is not shown to be faster or slower than the container.
- Node CMR versus managed zip: the managed `nodejs26.x` zip is faster (cold total 496 ms against 627 ms, and 495 versus 665 ms without iteration 1) and has the tightest spread. Putting the dependency tree (111.3 MB unzipped) in a 40.5 MB zip did not hurt its cold start here.
- The Node CMR Init distribution is bimodal, so its median and p90 hide the structure. Sorted Init values: 4 of 15 samples are 939 to 975 ms (939.3, 958.6, 972.0, 974.5) and the other 11 are 367 to 602 ms. Taking the 11 lower values alone, the median Init is about 421 ms, against 456 ms for the container, but selecting samples after the fact is only a description, not a result. One or two samples moving between the modes would change the medians. I did not find the cause, and 15 samples are too few to say how often the slow mode occurs.
- What CMR clearly changes is the artifact: a 3 KB function zip instead of 40.5 MB or a 174.6 MB image, so function deploys upload and publish almost instantly, and Remix upgrades happen by publishing a new runtime version and moving an alias. Cold start speed for Node is not improved by this layout in this measurement.
- Where the roughly 190 ms of first-invoke Duration on the Node variants goes is not determined. It is the same on the CMR, the container and the managed zip (189 to 193 ms median), so it does not depend on where `node_modules` lives. Both RICs import the handler module during Init (the Node RIC loads it in its start-up path, the Bun RIC awaits the import before polling), and `lambda.mjs` statically re-exports `src/lambda.ts`, which imports the router and Remix, so the module graph and its transpilation should already be loaded before the first request. A local probe (`node --import remix/node-tsx scripts/probe-import.mjs`, Node 24, a different and faster CPU, handler fed the same event; two runs gave 29 and 36 ms to import the handler and 22 and 24 ms for the first request), so it did not reproduce a large first-request cost either. Candidates are lazily loaded Remix modules, the first render, or JIT and file cache effects on a fresh Lambda environment. Nothing was measured to separate them. An earlier version of this README attributed it to on-demand TypeScript transpilation, which was an unsupported guess.

## Caveats

- The benchmark forces cold starts by changing an environment variable. This creates a new execution environment, but it also goes through a configuration update, which may differ from a natural cold start after idle time (for example in code and image caching behavior on the worker).
- Results include first-after-publish effects. The benchmark was started and restarted during development (an earlier partial run of about 2 to 4 iterations was discarded and re-run from scratch), so "iteration 1" is not strictly the first cold start after publishing. The container image, runtime images and zips had already been invoked during smoke tests. Statistics are given with and without iteration 1. Cold starts on a never-used image or runtime version are therefore mostly not captured. The slow Node CMR samples and the slowest container samples may partly reflect cache misses on newly selected workers, which I did not verify.
- 15 samples per variant, one region (`eu-central-1`), one memory size (1024 MB), one run. Medians are indicative, p90 and max over 15 samples are rough.
- x86_64 only. The original blog post used arm64.
- Same app for all variants, no CloudFront or Function URL in the path (invoked through the Invoke API with a Function URL v2 event). The buffered adapter is used (no response streaming).
- The user TypeScript/JSX is loaded without a build step in all variants (`remix/node-tsx` on Node, native on Bun). Whether, where and how much that costs at cold start was not measured (see Interpretation).
- Billed Duration for cold starts includes Init Duration for all variants here (billed is within 1 ms of Init + Duration).
- The Node CMR uses the shim handler `lambda.handler`, not `src/lambda.ts.handler`.
- `scripts/benchmark.mjs` resumes from `.work/bench/rows.json` if it exists, without checking that the deployment or iteration count is the same. Delete that file before a fresh run, otherwise old rows are mixed into the results.
- The Bun RIC is adapted from BeeSolve/lambda-bun-runtime (MIT), see `runtimes/bun/NOTICE.md`.

## Stale ECR tags in `remix-docker-baseline`

The repository holds four images. In use by `remix-docker-node26`: `3.5.0-02ebd87f`. Stale: `3.5.0-bc51cd55` (image from the first, failed deploy) and the intermediate tags `tmp-bc51cd55` and `tmp-02ebd87f` created by `crane append` before `crane mutate`. `deploy.sh` does not remove them. `scripts/cleanup.sh` removes them, because it deletes the whole repository with `--force`. Delete them earlier with `aws ecr batch-delete-image --repository-name remix-docker-baseline --image-ids imageTag=tmp-bc51cd55 imageTag=tmp-02ebd87f imageTag=3.5.0-bc51cd55 --region eu-central-1`.

## Review follow-up: hardening notes and decisions not to change

- `scripts/cleanup.sh` now asserts the account (488952773846), asks for the word `delete` unless `--yes` is passed, checks, before deleting anything, that `aws lambda-core list-runtimes --max-items 1` succeeds (exit status tested directly; the earlier pipe-based check could never fire under `pipefail`), counts failed deletions (not-found errors are ignored) and exits non-zero with a message when any failed. It was only syntax checked and its capability check logic tested in isolation with stub commands, not run.
- `scripts/build-runtimes.sh` verifies the Bun zip against a pinned SHA-256 (from the upstream `SHASUMS256.txt` of the Bun 1.4.5 release). Updating `.bun-version` requires updating the hash.
- Image tags in `scripts/build-runtimes.sh` and `infra/deploy.sh` now hash the added layer plus the base image digest, so a moved `nodejs:26` or `provided:al2023` tag produces a new tag. A rerun of those scripts therefore creates new tags (and a new runtime version name) instead of reusing `3.5.0-53177746`, `3.5.0-759033f3` and `3.5.0-02ebd87f`. The deployed resources were not touched.
- `infra/deploy.sh` now restricts the pull policy on `remix-docker-baseline` with `aws:sourceArn` = `arn:aws:lambda:eu-central-1:<account>:function:*`. The deployed repository still has the old policy until `deploy.sh` is rerun. The policies on the two runtime repositories were not changed: which source ARN Lambda presents when it pulls a CMR runtime image (function, runtime or runtime version ARN) is not documented, a wrong condition would break runtime version creation, and I could not test it without modifying deployed resources. The images contain only open-source packages. Treat this as an open item before using the layout beyond a spike.
- Version labels: the AWS Node base image does not expose its Node version in the image config, so `NODE_VERSION_LABEL` (default 26.15.1, a release-notes label only) cannot be read from the image at publish time. `scripts/smoke.sh` now takes the Bun version from `.bun-version` and checks the exact Node version in `/health` when `NODE_VERSION_LABEL` is set, so a stale label can be detected after deploy.
- `runtimes/bun/NOTICE.md` now reproduces the upstream MIT copyright line and permission text.
- Not changed: `smoke.sh` still does not test POST bodies, cookies or failure paths, and the benchmark was not rerun (the numbers in the tables are unchanged).
