# ADR: Node.js 26 and Bun as customer-managed runtimes for Remix 3

## Status

Accepted (initial)

## Context

`remix-on-lambda` ships Lambda customer-managed runtimes (CMR) that contain the Remix 3 `node_modules`
and a JavaScript runtime, so users only deploy their own code. Two runtimes are offered: Node.js 26 and Bun.
Everything must run on arm64. This ADR records the arm64 measurements behind the runtime choice.

The measurements come from the `research` branch of this repository (`results/arm64/` and `results/x86_64/`, scripts in
`scripts/arm64/` and `scripts/x86_64/`). That branch is a spike and is never merged.

## Method

- Region eu-central-1, arm64, 1024 MB, 30 s timeout. Remix 3.5.0, Node.js 26.15.1, Bun 1.5.0.
- The same small Remix app (router, one HTML route, one JSON health route) runs in six variants:
  CMR, container image and zip, each for Node and Bun.
- 15 forced cold starts per variant (environment variable change), one cold and one warm invoke each,
  variants interleaved. Init and invoke durations are taken from the REPORT log line.
- Container and zip variants separate the effect of the runtime (Node or Bun) from the effect of
  the packaging (CMR).

## Results

Median in ms.

| Variant                         | Init | First invoke | Cold total | p90 total | Warm | Max memory MB |
| ------------------------------- | ---- | ------------ | ---------- | --------- | ---- | ------------- |
| Bun CMR                         | 154  | 11           | 165        | 315       | 1.7  | 45            |
| Bun container                   | 152  | 12           | 164        | 337       | 1.7  | 45            |
| Bun zip                         | 271  | 20           | 287        | 346       | 1.6  | 49            |
| Node zip (managed `nodejs26.x`) | 265  | 191          | 453        | 535       | 3.1  | 113           |
| Node container                  | 338  | 192          | 496        | 1148      | 3.0  | 113           |
| Node CMR                        | 337  | 200          | 550        | 622       | 3.1  | 113           |

Findings:

- Bun is about 3.3x faster than Node on cold start with the CMR (165 against 550 ms) and uses 40 percent of the memory.
  The Bun CMR matches the Bun container image. The Bun zip is slower because the artifact is 94 MB.
- The Node first invoke (about 190 ms) in the spike includes the TypeScript and JSX transform of the app source
  (`remix/node-tsx`). Bun transpiles natively and fast.
- The Node CMR is about 100 ms slower than the managed Node zip. Its Init matches the container image,
  so the cost looks like image-based startup, not the runtime client.
- The CMR replaces a deployment artifact of 17.5 MB (Node zip) or 94 MB (Bun zip) with a 3 KB zip, and a Remix
  upgrade becomes an alias move instead of a redeploy of every function.
- Limits of the data: one region, one memory size, forced cold starts (not first-after-publish), one small app.

### x86_64 comparison

The same six variants were measured on x86_64 with the same app, memory size and method. Only arm64 is supported.
The numbers are here to show what the architecture choice is worth.

| Variant        | x86_64 cold total | arm64 cold total | arm64 faster by |
| -------------- | ----------------- | ---------------- | --------------- |
| Bun CMR        | 177               | 165              | 7 percent       |
| Bun container  | 172               | 164              | 5 percent       |
| Bun zip        | 375               | 287              | 23 percent      |
| Node zip       | 502               | 453              | 10 percent      |
| Node container | 656               | 496              | 24 percent      |
| Node CMR       | 639               | 550              | 14 percent      |

- The ordering of the variants is the same on both architectures, so the runtime choice does not depend on the architecture.
- Warm invocations and memory use are the same on both architectures (Node 3.0 ms and 112 MB, Bun 1.7 ms and 46 MB).
- arm64 is also cheaper per GB-second on Lambda, so it wins on both cost and cold start.
- Differences below about 10 percent are within the spread of 15 runs (p90 is often 20 to 50 percent above the median).

## Decision

1. Publish both runtimes, `remix-node` and `remix-bun`, built for arm64 only.
2. The CDK construct takes `runtime: "node" | "bun"`. **Node is the default**, because Remix targets Node
   and Node is the lower-risk choice. Bun is documented as the option for cold-start-sensitive workloads.
3. The construct bundles the user's entry file to JavaScript with `bun build` (JSX included), keeping `remix` and
   its subpaths external. Remix ships compiled JavaScript, so the Node runtime does not preload
   `remix/node-tsx`. The spike preloaded it because it ran TypeScript source at runtime, which is
   the likely source of most of the Node first invoke (about 190 ms) measured above. That number
   has to be measured again with a bundled handler.
4. Track the latest Bun. Pin Node to the 26 line and take its latest patch and minor.
5. Remix needs Bun 1.4.3 or newer.

## Consequences

- Users choose between lower cold start (Bun) and the default platform for Remix (Node).
- The Node CMR is not a cold start win over the managed zip. Its benefits are artifact size and upgrade handling.
- The benchmark tooling stays on the `research` branch and is not part of the package.

## Open questions

- How much of the Node first-invoke time disappears with a bundled handler and no `node-tsx` (not yet measured on Lambda; locally the bundled example renders without it)?
- Results at 512 MB and 2048 MB, and for first-after-publish cold starts.
