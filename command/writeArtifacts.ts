#!/usr/bin/env bun
/**
 * Writes src/artifacts.json from the result files of the promote phase of `publishRuntime`.
 *
 *   bun command/writeArtifacts.ts <result.json>...
 *
 * Every region needs a result for both runtimes. The alias is the `<x.y>` alias of the Remix version,
 * which moves with patch releases, so the file changes only for a new Remix minor or a new region.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import type { PublishRuntimeResult } from "./publishRuntime";

const target = join(resolve(import.meta.dirname, ".."), "src", "artifacts.json");

export interface ArtifactsFile {
  readonly regions: Record<
    string,
    Record<"node" | "bun", { readonly runtimeArn: string; readonly runtimeAlias: string }>
  >;
}

export function buildArtifacts(props: {
  readonly results: ReadonlyArray<PublishRuntimeResult>;
}): ArtifactsFile {
  const regions: Record<
    string,
    Partial<Record<"node" | "bun", { runtimeArn: string; runtimeAlias: string }>>
  > = {};
  for (const result of props.results) {
    if (result.phase !== "promote") {
      throw new Error(`${result.runtimeName} in ${result.region} is a ${result.phase} result.`);
    }
    const region = (regions[result.region] ??= {});
    region[result.kind] = { runtimeArn: result.runtimeArn, runtimeAlias: result.defaultAlias };
  }

  const sorted: ArtifactsFile["regions"] = {};
  for (const name of Object.keys(regions).sort()) {
    const { node, bun } = regions[name] ?? {};
    if (node == null || bun == null) {
      throw new Error(`Region ${name} needs a promote result for both node and bun.`);
    }
    sorted[name] = { node, bun };
  }
  return { regions: sorted };
}

if (import.meta.main) {
  const files = process.argv.slice(2);
  if (files.length === 0) throw new Error("Usage: bun command/writeArtifacts.ts <result.json>...");
  const results: Array<PublishRuntimeResult> = files.map((file) =>
    parseResult({ text: readFileSync(file, "utf8"), file }),
  );
  writeFileSync(target, `${JSON.stringify(buildArtifacts({ results }), null, 2)}\n`);
  console.log(`Wrote ${target}`);
}

function parseResult(props: {
  readonly text: string;
  readonly file: string;
}): PublishRuntimeResult {
  const value: unknown = JSON.parse(props.text);
  if (
    typeof value !== "object" ||
    value == null ||
    !("region" in value) ||
    !("kind" in value) ||
    !("phase" in value) ||
    !("runtimeName" in value) ||
    !("runtimeArn" in value) ||
    !("defaultAlias" in value)
  ) {
    throw new Error(`${props.file} is not a publishRuntime result.`);
  }
  const { region, kind, phase, runtimeName, runtimeArn, defaultAlias } = value;
  if ((kind !== "node" && kind !== "bun") || (phase !== "candidate" && phase !== "promote")) {
    throw new Error(`${props.file} has an unknown kind or phase.`);
  }
  return {
    region: String(region),
    kind,
    phase,
    runtimeName: String(runtimeName),
    runtimeArn: String(runtimeArn),
    versionName: "versionName" in value ? String(value.versionName) : "",
    movingAliases: [],
    defaultAlias: String(defaultAlias),
    remixVersion: "remixVersion" in value ? String(value.remixVersion) : "",
  };
}
