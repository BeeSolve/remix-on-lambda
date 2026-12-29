# arm64 results with a bundled handler (Remix 3.5.0, Node 26.15.1, Bun 1.5.0)

The example app of `main` (`examples/basic`), bundled with `bun build` (JSX compiled, `remix/*` external), on the
published-style runtimes (CMR). eu-central-1, arm64, 1024 MB, 15 forced cold starts per variant. Median in ms.
Raw data: `coldstarts-1024.json`. Script: `scripts/arm64/benchmark-bundled.mjs`.

| Variant | Init | First invoke | Cold total | p90 total | Warm | Max memory MB |
| --- | --- | --- | --- | --- | --- | --- |
| bench-bun | 131 | 14 | 145 | 227 | 1.8 | 49 |
| bench-node (no node-tsx) | 268 | 200 | 468 | 576 | 3.2 | 97 |
| bench-node-tsx (NODE_OPTIONS=--import=remix/node-tsx) | 315 | 181 | 496 | 689 | 3.5 | 110 |

For comparison, the TypeScript-source spike (`results/arm64`): Node CMR init 337, invoke 200, total 550; Bun CMR total 165.
