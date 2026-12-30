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

## Forms in hydrated components

Once `run()` starts in the browser, Remix submits forms as client navigations: it posts the form, follows the redirect and reconciles the new page into the current one. A hydrated component that the new page renders in the same place stays mounted and keeps its state, so a text input keeps what the user typed after a successful post.

Listen for `rmx:navigation` on the form, wait for `event.finished`, and reset the form yourself. The same handler can show a pending state:

```tsx
<form
  method="post"
  action={action}
  mix={on("rmx:navigation", async (event, signal) => {
    const form = event.currentTarget;
    posting = true;
    void handle.update();
    let posted = true;
    try {
      await event.finished;
    } catch {
      posted = false;
    }
    if (signal.aborted) return;
    posting = false;
    if (posted) form.reset();
    void handle.update();
  })}
>
```

`event.finished` rejects when the submission fails, so the input keeps its value and the user can try again. Reset any local state derived from the inputs too, such as a character count. The guestbook's [entry form](https://github.com/BeeSolve/remix-on-lambda/blob/main/examples/guestbook/app/ui/public/entry-form.tsx) is the full component.

## Static files

Plain static files without compilation, such as the stylesheet or images, still go to `assetsDirectory` and are served from S3. Do not put them under `assetServerPath`.

## Caching across deploys

With `fingerprint: true`, every module URL carries a hash of that module's compiled content, for example `/assets/app/ui/public/entry-form.@js_6oL.tsx`. The asset server answers it with `Cache-Control: public, max-age=31536000, immutable`, and CloudFront keeps it for a year.

A deploy does not clear these modules from CloudFront. The construct invalidates only the paths served from `assetsDirectory`, never `assetServerPath`. That means:

- **An unchanged module keeps its URL** and stays cached. The new function never compiles it again, and visitors after the deploy get it from the CDN.
- **A changed module gets a new URL.** The new pages point to it, and the function compiles it once, on the first request for it. Modules that import a changed module keep their own URLs, because imports go through the import map.
- **Upgrading Remix or the runtime changes the `/assets/npm/...` modules** whose content changed, so they get new URLs too. A cached old version is never served for a new URL.
- **Old URLs stay cached** in CloudFront, so a page loaded before the deploy keeps working. An old URL that was never cached returns 404, because the new function only serves the current fingerprint. Remix fetches fresh HTML on every navigation, so the next navigation picks up the new URLs.

The first request for a new module runs on the function and may hit a cold start. In a test with a cold function and 16 uncached modules requested in parallel, the slowest module took about 1.5 s on Node and 0.7 s on Bun. Every later request was a cache hit.

To make the function compile every module again, for example after you change asset server options that do not change module content, invalidate the asset server path yourself:

```sh
aws cloudfront create-invalidation --distribution-id <id> --paths "/assets/*"
```

Files from `assetsDirectory` are not fingerprinted, so they are handled the other way round. Every deploy invalidates their paths, and browsers get `Cache-Control: public, max-age=0, must-revalidate`, so they revalidate each file with its ETag. An unchanged file costs a `304`, and a changed one shows up right away. Fingerprint a large or long-lived file through the asset server instead.
