# Browser interactivity (hydration)

Remix renders pages on the server and hydrates only the components marked with `clientEntry()`. The Remix asset server (`remix/assets`) compiles their browser modules on request, so there is no client build step. [examples/guestbook](https://github.com/BeeSolve/remix-on-lambda/tree/main/examples/guestbook) has a hydrated form that counts characters as you type.

Three things differ from a Remix app on a plain Node server.

## 1. Ship the browser source with the function

The construct bundles the server code into one file, so the asset server cannot read your source files unless you copy them next to the bundle with `include`. Paths are relative to the working directory of the CDK app and keep their relative path. Include `tsconfig.json`: the asset server reads the JSX settings (`jsxImportSource`) from it, and without it the browser receives `React.createElement` calls and fails with `React is not defined`.

```ts
new Remix(stack, "Remix", {
  entry,
  include: ["tsconfig.json", "app/routes.ts", "app/ui/public"],
  assetServerPath: "/assets/*",
});
```

`assetServerPath` sends the path to the function instead of S3 and caches it in CloudFront as the asset server says: fingerprinted modules are `immutable`, so each one is compiled once and then served from the CDN.

## 2. Point the asset server at the runtime's node_modules

On the runtime, Remix is installed in `/var/node_modules`, next to the task directory. `nodeModulesDirectory` resolves to the right place on Lambda and locally:

```ts
import { nodeModulesDirectory } from "remix-on-lambda/runtime";
import { createAssetServer } from "remix/assets";

export const assets = createAssetServer({
  basePath: "/assets",
  rootDir: process.cwd(),
  mounts: { app: "app", npm: nodeModulesDirectory },
  allowFiles: ["app/routes.ts", "app/ui/public/**"],
  allowPackages: ["remix"],
  watch: false,
  minify: true,
  fingerprint: true,
});
```

Lambda sets no `NODE_ENV`, so set the production options explicitly. `fingerprint` needs `watch: false`.

## 3. Name client entries with clientEntryId

`clientEntry(import.meta.url, Component)` does not work after bundling, because `import.meta.url` is the URL of the bundle. Keep the browser module free of server imports and mark it as a client entry on the server side:

```tsx
// app/ui/public/entry-form.tsx — compiled for the browser
export function EntryForm(handle: Handle<EntryFormProps>) {
  /* ... */
}
```

```ts
import { clientEntryId } from "remix-on-lambda/runtime";
// app/ui/entry-form.ts — server side
import { clientEntry } from "remix/component";

import { EntryForm as EntryFormComponent } from "./public/entry-form.tsx";

export const EntryForm = clientEntry(
  clientEntryId("app/ui/public/entry-form.tsx#EntryForm"),
  EntryFormComponent,
);
```

Pass the asset server to the render middleware with `render({ assets })`, and render the entry script, import map and preloads from `assets.getScriptEntry()` in the document, as described in the Remix guide on loading browser scripts.

## Static files

Plain static files without compilation, such as the stylesheet or images, still go to `assetsDirectory` and are served from S3. Do not put them under `assetServerPath`.
