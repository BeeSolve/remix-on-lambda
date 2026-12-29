#!/usr/bin/env bun
/**
 * Compares the pinned versions in this repository with the latest upstream releases and prints
 * the result as JSON. Used by the daily version check workflow.
 *
 *   bun command/resolveVersions.ts
 *
 * Pinned: `.bun-version`, `.node-version` and `runtimes/deps/package.json` (remix).
 * Latest: the newest stable Bun release, the newest Node.js 26 release and the `latest` tag of `remix` on npm.
 */

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const nodeMajor = 26;

export interface Versions {
  readonly bun: string;
  readonly node: string;
  readonly remix: string;
}

export type ChangeKind = "none" | "patch" | "minor" | "major";

export interface ResolveResult {
  readonly current: Versions;
  readonly latest: Versions;
  readonly changed: { readonly bun: boolean; readonly node: boolean; readonly remix: boolean };
  readonly remixChange: ChangeKind;
  /** True when only patch-level or engine changes are pending, so no human review is needed. */
  readonly safe: boolean;
}

export function resolveResult(props: {
  readonly current: Versions;
  readonly latest: Versions;
}): ResolveResult {
  const remixChange = classifyChange({ current: props.current.remix, latest: props.latest.remix });
  return {
    current: props.current,
    latest: props.latest,
    changed: {
      bun: props.current.bun !== props.latest.bun,
      node: props.current.node !== props.latest.node,
      remix: remixChange !== "none",
    },
    remixChange,
    safe: remixChange === "none" || remixChange === "patch",
  };
}

export function classifyChange(props: {
  readonly current: string;
  readonly latest: string;
}): ChangeKind {
  const current = parseVersion({ version: props.current });
  const latest = parseVersion({ version: props.latest });
  if (compareParts({ left: latest, right: current }) <= 0) return "none";
  if (latest[0] !== current[0]) return "major";
  if (latest[1] !== current[1]) return "minor";
  return "patch";
}

export function parseVersion(props: { readonly version: string }): [number, number, number] {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(props.version.trim());
  if (match == null) throw new Error(`Invalid version "${props.version}". Expected x.y.z.`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function latestNodeFromIndex(props: {
  readonly index: ReadonlyArray<{ readonly version: string }>;
  readonly major: number;
}): string {
  const found = props.index.find((entry) => entry.version.startsWith(`v${props.major}.`));
  if (found == null) throw new Error(`No Node.js ${props.major} release found in the index.`);
  return found.version.slice(1);
}

export function bunVersionFromTag(props: { readonly tag: string }): string {
  const match = /^bun-v(\d+\.\d+\.\d+)$/.exec(props.tag);
  if (match?.[1] == null) throw new Error(`Unexpected Bun release tag "${props.tag}".`);
  return match[1];
}

export function readCurrent(): Versions {
  const deps: unknown = JSON.parse(
    readFileSync(join(root, "runtimes", "deps", "package.json"), "utf8"),
  );
  const remix =
    typeof deps === "object" &&
    deps != null &&
    "dependencies" in deps &&
    typeof deps.dependencies === "object" &&
    deps.dependencies != null &&
    "remix" in deps.dependencies &&
    typeof deps.dependencies.remix === "string"
      ? deps.dependencies.remix
      : undefined;
  if (remix == null) throw new Error("runtimes/deps/package.json does not pin remix.");
  return {
    bun: readFileSync(join(root, ".bun-version"), "utf8").trim(),
    node: readFileSync(join(root, ".node-version"), "utf8").trim(),
    remix,
  };
}

export async function fetchLatest(): Promise<Versions> {
  const [bun, node, remix] = await Promise.all([fetchBun(), fetchNode(), fetchRemix()]);
  return { bun, node, remix };
}

if (import.meta.main) {
  const result = resolveResult({ current: readCurrent(), latest: await fetchLatest() });
  console.log(JSON.stringify(result, null, 2));
}

async function fetchBun(): Promise<string> {
  const token = process.env.GITHUB_TOKEN;
  const release = await fetchJson({
    url: "https://api.github.com/repos/oven-sh/bun/releases/latest",
    headers: token == null ? {} : { authorization: `Bearer ${token}` },
  });
  if (typeof release !== "object" || release == null || !("tag_name" in release)) {
    throw new Error("Unexpected Bun release response.");
  }
  return bunVersionFromTag({ tag: String(release.tag_name) });
}

async function fetchNode(): Promise<string> {
  const index = await fetchJson({ url: "https://nodejs.org/dist/index.json" });
  if (!Array.isArray(index)) throw new Error("Unexpected Node.js index response.");
  const entries: Array<{ readonly version: string }> = index.flatMap((entry: unknown) =>
    typeof entry === "object" && entry != null && "version" in entry
      ? [{ version: String(entry.version) }]
      : [],
  );
  return latestNodeFromIndex({ index: entries, major: nodeMajor });
}

async function fetchRemix(): Promise<string> {
  const latest = await fetchJson({ url: "https://registry.npmjs.org/remix/latest" });
  if (typeof latest !== "object" || latest == null || !("version" in latest)) {
    throw new Error("Unexpected npm response for remix.");
  }
  return String(latest.version);
}

async function fetchJson(props: {
  readonly url: string;
  readonly headers?: Record<string, string>;
}): Promise<unknown> {
  const response = await fetch(props.url, { headers: props.headers });
  if (!response.ok) throw new Error(`GET ${props.url} failed with ${response.status}.`);
  return response.json();
}

function compareParts(props: {
  readonly left: [number, number, number];
  readonly right: [number, number, number];
}): number {
  for (let index = 0; index < 3; index++) {
    const difference = (props.left[index] ?? 0) - (props.right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}
