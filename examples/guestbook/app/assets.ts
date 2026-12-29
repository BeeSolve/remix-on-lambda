import { nodeModulesDirectory } from "remix-on-lambda/runtime";
import { createAssetServer } from "remix/assets";

export const assets = createAssetServer({
  basePath: "/assets",
  rootDir: process.cwd(),
  // On the customer-managed runtime, Remix lives in /var/node_modules, next to the task directory.
  mounts: { app: "app", npm: nodeModulesDirectory },
  allowFiles: ["app/routes.ts", "app/ui/public/**"],
  allowPackages: ["remix"],
  // Lambda has no file changes to watch and sets no NODE_ENV, so the production settings are explicit.
  watch: false,
  minify: true,
  fingerprint: true,
});

export async function getScriptEntry() {
  return assets.getScriptEntry("app/ui/public/entry.ts");
}
