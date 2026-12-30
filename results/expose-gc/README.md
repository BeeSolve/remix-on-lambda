# Node.js `--expose-gc` cold start benchmark

The AWS bootstrap starts Node with `--expose-gc`. With that flag, V8 rejects Node's built-in code cache, so undici, web streams and zlib are compiled again on the first request. These runs compare the flag kept (`gc-default`) with the flag removed (`gc-removed`). arm64, 1024 MB, eu-central-1, 15 cold starts per variant, interleaved. `bench.mjs` forces each cold start by changing an environment variable.

Times are milliseconds, median / p90.

| Run | Variant | Init | First request | Cold total |
| --- | --- | --- | --- | --- |
| `gc-1024.json` (flag removed by a wrapper script in the function package) | gc-default | 326 / 788 | 196 / 199 | 461 / 977 |
| | gc-removed | 278 / 854 | 111 / 134 | 359 / 989 |
| `gc-image-1024.json` (flag removed by a wrapper in the runtime image) | gc-default | 346 / 732 | 197 / 209 | 553 / 917 |
| | gc-removed | 246 / 412 | 121 / 133 | 373 / 541 |

The runtime image wrapper was adopted: it drops `--expose-gc` unless `REMIX_ON_LAMBDA_EXPOSE_GC=true`.
