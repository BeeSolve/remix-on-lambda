# x86_64 results (Remix 3.5.0, Node 26.15.1, Bun 1.5.0)

Same method, app and memory size as `results/arm64/`, for comparison only. eu-central-1, x86_64, 1024 MB,
15 forced cold starts per variant. Median in ms. Raw data: `coldstarts-1024.csv` and `.json`. Scripts: `scripts/x86_64/`.

| Variant | Init | First invoke | Cold total | p90 total | Warm | Max memory MB |
| --- | --- | --- | --- | --- | --- | --- |
| x86-docker-bun | 160 | 14 | 172 | 187 | 1.7 | 46 |
| x86-cmr-bun | 164 | 13 | 177 | 242 | 1.7 | 46 |
| x86-zip-bun | 358 | 16 | 375 | 398 | 1.7 | 50 |
| x86-zip-node26 | 319 | 189 | 502 | 516 | 2.9 | 112 |
| x86-cmr-node26 | 439 | 196 | 639 | 749 | 3.0 | 112 |
| x86-docker-node26 | 466 | 198 | 656 | 1222 | 3.0 | 112 |
