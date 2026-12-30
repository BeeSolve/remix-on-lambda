#!/usr/bin/env node
/**
 * Bundles the Lambda entry and copies extra files next to it. The construct runs this during synth,
 * with `node` for the esbuild bundler and with `bun` for the Bun bundler.
 *
 *   node bundle.js --entry <file> --outdir <dir> --target <node|bun> [--bundler <bun|esbuild>]
 *     [--include <path>]... [-- <bun build args>]
 *
 * `--include` paths are relative to the working directory and keep their relative path inside
 * `--outdir`, for example `app/ui/public` ends up in `<outdir>/app/ui/public`.
 */

import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export type Bundler = "bun" | "esbuild";

export async function bundle(props: {
  readonly entry: string;
  readonly outdir: string;
  readonly target: "node" | "bun";
  readonly bundler?: Bundler;
  readonly include: ReadonlyArray<string>;
  readonly buildArgs: ReadonlyArray<string>;
  readonly cwd: string;
}): Promise<void> {
  const bundler = props.bundler ?? "bun";
  if (bundler === "esbuild" && props.target !== "node") {
    throw new Error('The esbuild bundler can only build for the "node" runtime.');
  }
  if (bundler === "esbuild" && props.buildArgs.length > 0) {
    throw new Error(
      "buildArgs are arguments of `bun build` and do not apply to the esbuild bundler.",
    );
  }
  const targets = props.include.map((path) => includeTarget({ path, cwd: props.cwd }));

  rmSync(props.outdir, { recursive: true, force: true });
  const outfile = join(props.outdir, "lambda.mjs");
  if (bundler === "esbuild") await bundleWithEsbuild({ ...props, outfile });
  else bundleWithBun({ ...props, outfile });

  for (const target of targets) {
    const destination = join(props.outdir, target.relativePath);
    mkdirSync(dirname(destination), { recursive: true });
    cpSync(target.from, destination, { recursive: true });
  }
}

export function includeTarget(props: { readonly path: string; readonly cwd: string }): {
  readonly from: string;
  readonly relativePath: string;
} {
  const from = resolve(props.cwd, props.path);
  const relativePath = relative(props.cwd, from);
  if (isAbsolute(props.path) || relativePath === "" || relativePath.startsWith("..")) {
    throw new Error(`include "${props.path}" must be a path inside the project directory.`);
  }
  return { from, relativePath };
}

async function bundleWithEsbuild(props: {
  readonly entry: string;
  readonly outfile: string;
  readonly cwd: string;
}): Promise<void> {
  const { build } = await import("esbuild");
  await build({
    entryPoints: [props.entry],
    outfile: props.outfile,
    absWorkingDir: props.cwd,
    bundle: true,
    platform: "node",
    target: "node24",
    format: "esm",
    mainFields: ["module", "main"],
    external: ["remix", "remix/*"],
    banner: {
      js: "import { createRequire } from 'node:module';const require = createRequire(import.meta.url);",
    },
    logLevel: "warning",
  });
}

function bundleWithBun(props: {
  readonly entry: string;
  readonly outfile: string;
  readonly target: "node" | "bun";
  readonly buildArgs: ReadonlyArray<string>;
  readonly cwd: string;
}): void {
  const build = spawnSync(
    "bun",
    [
      "build",
      props.entry,
      "--outfile",
      props.outfile,
      "--target",
      props.target,
      "--format",
      "esm",
      "--external",
      "remix",
      "--external",
      "remix/*",
      ...props.buildArgs,
    ],
    { cwd: props.cwd, stdio: "inherit" },
  );
  if (build.error != null) throw new Error(`Could not run bun: ${build.error.message}`);
  if (build.status !== 0) throw new Error(`bun build failed with exit code ${build.status}.`);
}

if (process.argv[1] != null && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const separator = args.indexOf("--");
  const own = separator === -1 ? args : args.slice(0, separator);
  const buildArgs = separator === -1 ? [] : args.slice(separator + 1);
  const value = (name: string): string | undefined => {
    const index = own.indexOf(`--${name}`);
    return index === -1 ? undefined : own[index + 1];
  };
  const bundlerValue = value("bundler") ?? "bun";
  if (bundlerValue !== "bun" && bundlerValue !== "esbuild") {
    throw new Error(`Unknown bundler "${bundlerValue}", use "bun" or "esbuild".`);
  }
  const entry = value("entry");
  const outdir = value("outdir");
  const target = value("target");
  if (entry == null || outdir == null || (target !== "node" && target !== "bun")) {
    throw new Error(
      "Usage: node bundle.js --entry <file> --outdir <dir> --target <node|bun> [--bundler <bun|esbuild>]",
    );
  }
  const include = own.flatMap((arg, index) => (arg === "--include" ? [own[index + 1] ?? ""] : []));
  await bundle({
    entry,
    outdir,
    target,
    bundler: bundlerValue,
    include,
    buildArgs,
    cwd: process.cwd(),
  });
}
