#!/usr/bin/env bun
/**
 * Builds a runtime image (linux/arm64) for the Node.js or Bun customer-managed runtime.
 *
 * Usage:
 *   bun command/buildRuntime.ts <node|bun> [--tag <image:tag>] [--push]
 *
 * Needs Docker with buildx. The image has no RUN step, so building arm64 on an x86 host needs
 * no emulation. node_modules come from runtimes/deps (pinned by its lockfile), installed for
 * linux arm64 glibc.
 */

import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import type { RuntimeKind } from "./runtimeVersions";

const root = resolve(import.meta.dirname, "..");

export interface BuildRuntimeResult {
  readonly kind: RuntimeKind;
  readonly tag: string;
}

export async function buildRuntime(props: {
  readonly kind: RuntimeKind;
  readonly tag: string;
  readonly push: boolean;
}): Promise<BuildRuntimeResult> {
  if (props.push) ensureBuilder();
  const stage = mkdtempSync(join(tmpdir(), `remix-runtime-${props.kind}-`));
  try {
    installNodeModules({ stage });
    cpSync(join(root, "runtimes", props.kind, "Dockerfile"), join(stage, "Dockerfile"));
    if (props.kind === "bun") await stageBun({ stage });
    if (props.kind === "node") {
      cpSync(join(root, "runtimes", "node", "exec-wrapper.sh"), join(stage, "exec-wrapper.sh"));
    }
    run({
      command: [
        "docker",
        "buildx",
        "build",
        "--platform",
        "linux/arm64",
        "--provenance=false",
        "--sbom=false",
        ...(props.push ? ["--output", "type=image,oci-mediatypes=false,push=true"] : ["--load"]),
        "-t",
        props.tag,
        stage,
      ],
    });
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
  return { kind: props.kind, tag: props.tag };
}

export function remixVersion(): string {
  const deps: unknown = JSON.parse(
    readFileSync(join(root, "runtimes", "deps", "package.json"), "utf8"),
  );
  if (typeof deps !== "object" || deps == null || !("dependencies" in deps)) {
    throw new Error("runtimes/deps/package.json has no dependencies.");
  }
  const dependencies = deps.dependencies;
  if (typeof dependencies !== "object" || dependencies == null || !("remix" in dependencies)) {
    throw new Error("runtimes/deps/package.json does not list remix.");
  }
  const version = dependencies.remix;
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(`remix must be pinned to an exact version, got ${String(version)}.`);
  }
  return version;
}

export function expectedEngineVersion(props: { readonly kind: RuntimeKind }): string {
  return readFileSync(
    join(root, props.kind === "bun" ? ".bun-version" : ".node-version"),
    "utf8",
  ).trim();
}

export function bunVersion(): string {
  return readFileSync(join(root, ".bun-version"), "utf8").trim();
}

if (import.meta.main) {
  const [kind, ...rest] = process.argv.slice(2);
  if (kind !== "node" && kind !== "bun") {
    throw new Error("Usage: bun command/buildRuntime.ts <node|bun> [--tag <image:tag>] [--push]");
  }
  const tagIndex = rest.indexOf("--tag");
  const tag = tagIndex === -1 ? `remix-on-lambda-${kind}:local` : rest[tagIndex + 1];
  if (tag == null) throw new Error("--tag needs a value.");
  await buildRuntime({ kind, tag, push: rest.includes("--push") });
  console.log(`Built ${tag}`);
}

function ensureBuilder(): void {
  // Docker v2 Schema 2 images (oci-mediatypes=false) need the docker-container driver.
  const created = Bun.spawnSync(
    ["docker", "buildx", "create", "--name", "remix-runtime-builder", "--use"],
    { stdout: "ignore", stderr: "ignore" },
  );
  if (created.exitCode !== 0)
    run({ command: ["docker", "buildx", "use", "remix-runtime-builder"] });
}

function installNodeModules(props: { readonly stage: string }): void {
  const depsDir = join(root, "runtimes", "deps");
  const work = join(props.stage, "deps");
  mkdirSync(work);
  cpSync(join(depsDir, "package.json"), join(work, "package.json"));
  cpSync(join(depsDir, "bun.lock"), join(work, "bun.lock"));
  run({
    cwd: work,
    command: [
      "bun",
      "install",
      "--frozen-lockfile",
      "--production",
      "--os",
      "linux",
      "--cpu",
      "arm64",
      "--libc",
      "glibc",
    ],
  });
  cpSync(join(work, "node_modules"), join(props.stage, "node_modules"), { recursive: true });
  rmSync(work, { recursive: true, force: true });
}

async function stageBun(props: { readonly stage: string }): Promise<void> {
  const version = bunVersion();
  const base = `https://github.com/oven-sh/bun/releases/download/bun-v${version}`;
  const zipPath = join(props.stage, "bun.zip");
  const zip = await fetchBytes({ url: `${base}/bun-linux-aarch64.zip` });
  const sums = await (await fetch(`${base}/SHASUMS256.txt`)).text();
  const expected = sums
    .split("\n")
    .find((line) => line.endsWith("bun-linux-aarch64.zip"))
    ?.split(/\s+/)[0];
  const actual = new Bun.CryptoHasher("sha256").update(zip).digest("hex");
  if (expected == null || expected !== actual) {
    throw new Error(`Bun ${version} checksum mismatch: expected ${expected}, got ${actual}.`);
  }
  writeFileSync(zipPath, zip);
  run({ command: ["unzip", "-oq", zipPath, "-d", join(props.stage, "bun-zip")] });
  cpSync(join(props.stage, "bun-zip", "bun-linux-aarch64", "bun"), join(props.stage, "bun"));
  rmSync(join(props.stage, "bun-zip"), { recursive: true, force: true });
  rmSync(zipPath);
  const build = await Bun.build({
    entrypoints: [bunRuntimeClient()],
    target: "bun",
    outdir: props.stage,
    naming: "runtime.js",
  });
  if (!build.success) throw new Error("Building the Bun runtime client failed.");
  cpSync(join(root, "runtimes", "bun", "bootstrap"), join(props.stage, "bootstrap"));
}

/** The Lambda Runtime API client of `@beesolve/lambda-bun-runtime`, which ships it as `dist/runtime.mts`. */
function bunRuntimeClient(): string {
  const path = join(root, "node_modules", "@beesolve", "lambda-bun-runtime", "dist", "runtime.mts");
  if (!existsSync(path)) {
    throw new Error(`${path} is missing. Run "bun install" in the repository root.`);
  }
  return path;
}

async function fetchBytes(props: { readonly url: string }): Promise<Uint8Array> {
  const response = await fetch(props.url);
  if (!response.ok) throw new Error(`GET ${props.url} failed with ${response.status}.`);
  return new Uint8Array(await response.arrayBuffer());
}

function run(props: { readonly command: ReadonlyArray<string>; readonly cwd?: string }): void {
  const result = Bun.spawnSync([...props.command], {
    cwd: props.cwd,
    stdout: "inherit",
    stderr: "inherit",
  });
  if (result.exitCode !== 0) {
    throw new Error(`Command failed (${result.exitCode}): ${props.command.join(" ")}`);
  }
}
