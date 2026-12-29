#!/usr/bin/env bun
/**
 * Bundles the Lambda entry and copies extra files next to it. The construct runs this during synth.
 *
 *   bun bundle.js --entry <file> --outdir <dir> --target <node|bun> [--include <path>]... [-- <bun build args>]
 *
 * `--include` paths are relative to the working directory and keep their relative path inside
 * `--outdir`, for example `app/ui/public` ends up in `<outdir>/app/ui/public`.
 */

import { cpSync, mkdirSync, rmSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

export function bundle(props: {
  readonly entry: string;
  readonly outdir: string;
  readonly target: "node" | "bun";
  readonly include: ReadonlyArray<string>;
  readonly buildArgs: ReadonlyArray<string>;
  readonly cwd: string;
}): void {
  const targets = props.include.map((path) => includeTarget({ path, cwd: props.cwd }));

  rmSync(props.outdir, { recursive: true, force: true });
  const build = Bun.spawnSync(
    [
      "bun",
      "build",
      props.entry,
      "--outfile",
      join(props.outdir, "lambda.mjs"),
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
    { cwd: props.cwd, stdout: "inherit", stderr: "inherit" },
  );
  if (build.exitCode !== 0) throw new Error(`bun build failed with exit code ${build.exitCode}.`);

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

if (import.meta.main) {
  const args = process.argv.slice(2);
  const separator = args.indexOf("--");
  const own = separator === -1 ? args : args.slice(0, separator);
  const buildArgs = separator === -1 ? [] : args.slice(separator + 1);
  const value = (name: string): string | undefined => {
    const index = own.indexOf(`--${name}`);
    return index === -1 ? undefined : own[index + 1];
  };
  const entry = value("entry");
  const outdir = value("outdir");
  const target = value("target");
  if (entry == null || outdir == null || (target !== "node" && target !== "bun")) {
    throw new Error("Usage: bun bundle.js --entry <file> --outdir <dir> --target <node|bun>");
  }
  const include = own.flatMap((arg, index) => (arg === "--include" ? [own[index + 1] ?? ""] : []));
  bundle({ entry, outdir, target, include, buildArgs, cwd: process.cwd() });
}
