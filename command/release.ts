#!/usr/bin/env bun
/**
 * Publish script of the Release workflow: builds and runs `changeset publish`, unless the git tag
 * of the current version exists. Changesets creates the tag only after a successful publish, and
 * the npm registry can lag behind for a while, so a push right after a release would otherwise try
 * to publish the same version again and fail with "409 Cannot publish over previously staged version".
 */

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");

if (import.meta.main) {
  const tag = `v${packageVersion()}`;
  if (tagExists({ tag })) {
    console.log(`${tag} was already released. Skipping publish.`);
  } else {
    run({ command: ["bun", "run", "prepublishOnly"] });
    run({ command: ["bun", "x", "changeset", "publish"] });
  }
}

export function packageVersion(): string {
  const parsed: unknown = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  if (typeof parsed !== "object" || parsed == null || !("version" in parsed)) {
    throw new Error("package.json has no version.");
  }
  return String(parsed.version);
}

export function tagExists(props: { readonly tag: string }): boolean {
  const result = Bun.spawnSync(["git", "tag", "--list", props.tag], { cwd: root });
  if (result.exitCode !== 0) throw new Error(`git tag failed: ${result.stderr.toString()}`);
  return result.stdout.toString().trim() === props.tag;
}

function run(props: { readonly command: ReadonlyArray<string> }): void {
  const result = Bun.spawnSync([...props.command], {
    cwd: root,
    stdout: "inherit",
    stderr: "inherit",
  });
  if (result.exitCode !== 0) {
    throw new Error(`Command failed (${result.exitCode}): ${props.command.join(" ")}`);
  }
}
