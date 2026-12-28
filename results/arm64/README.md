# arm64 results (Remix 3.5.0, Node 26.15.1, Bun 1.5.0)

eu-central-1, arm64, 1024 MB, 30 s timeout. 15 forced cold starts per variant (environment variable
change, then one cold and one warm invoke), variants interleaved. Median in ms. Raw data:
`coldstarts-1024.csv` and `.json`. Scripts: `scripts/arm64/`.

| Variant | Init | First invoke | Cold total | p90 total | Warm | Max memory MB |
| --- | --- | --- | --- | --- | --- | --- |
| arm-cmr-bun | 154 | 11 | 165 | 315 | 1.7 | 45 |
| arm-docker-bun | 152 | 12 | 164 | 337 | 1.7 | 45 |
| arm-zip-bun | 271 | 20 | 287 | 346 | 1.6 | 49 |
| arm-zip-node26 | 265 | 191 | 453 | 535 | 3.1 | 113 |
| arm-docker-node26 | 338 | 192 | 496 | 1148 | 3.0 | 113 |
| arm-cmr-node26 | 337 | 200 | 550 | 622 | 3.1 | 113 |

Notes:
- Bun on the CMR is about 3.3x faster than the Node CMR on cold total and equals the Bun container image.
- The Bun zip is slower because the artifact is 94 MB (Bun binary plus node_modules).
- Node first invoke (about 190 ms) is Remix module loading and TypeScript transform through `remix/node-tsx`.
- Node CMR is about 100 ms slower than the managed zip; the CMR still replaces a 17.5 MB (Node) or 94 MB (Bun)
  deployment artifact with a 3 KB zip.
- Single region, single memory size, forced (not first-after-publish) cold starts.
- Images: 17.5 MB arm64 Node zip contains only linux-arm64-gnu native bindings (`bun install --os linux --cpu arm64 --libc glibc`).
