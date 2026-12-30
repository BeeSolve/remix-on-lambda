---
"remix-on-lambda": minor
---

Add the `bundler` prop. `"esbuild"` bundles the handler with esbuild and Node.js, so `cdk synth` no longer needs Bun on the Node.js runtime (`esbuild` is an optional peer dependency). `"bun"` stays the default. Constructs that share an entry file no longer overwrite each other's bundle: the bundle directory now depends on the runtime, bundler, entry, `include` and `buildArgs`.
