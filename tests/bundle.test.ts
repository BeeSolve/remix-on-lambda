import { afterEach, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { bundle, includeTarget } from "../src/bundle";

const root = resolve(import.meta.dirname, "..");
const directories: Array<string> = [];

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function outdir(): string {
  const directory = mkdtempSync(join(tmpdir(), "remix-bundle-"));
  directories.push(directory);
  return join(directory, "out");
}

describe("bundle", () => {
  it("bundles the entry and keeps the relative path of included files and directories", async () => {
    const out = outdir();
    await bundle({
      entry: join(root, "tests/fixtures/lambda.ts"),
      outdir: out,
      target: "node",
      include: ["tests/fixtures/public", "tests/fixtures/lambda.ts"],
      buildArgs: [],
      cwd: root,
    });
    expect(existsSync(join(out, "lambda.mjs"))).toBe(true);
    expect(readFileSync(join(out, "tests/fixtures/public/robots.txt"), "utf8")).toContain(
      "User-agent",
    );
    expect(existsSync(join(out, "tests/fixtures/public/assets/app.css"))).toBe(true);
    expect(existsSync(join(out, "tests/fixtures/lambda.ts"))).toBe(true);
  });

  it("removes files of a previous build", async () => {
    const out = outdir();
    const common = {
      entry: join(root, "tests/fixtures/lambda.ts"),
      outdir: out,
      target: "node" as const,
      buildArgs: [],
      cwd: root,
    };
    await bundle({ ...common, include: ["tests/fixtures/public"] });
    await bundle({ ...common, include: [] });
    expect(existsSync(join(out, "tests/fixtures/public"))).toBe(false);
  });

  it("does not bundle remix, the runtime provides it", async () => {
    const out = outdir();
    await bundle({
      entry: join(root, "examples/basic/app/lambda.ts"),
      outdir: out,
      target: "node",
      include: [],
      buildArgs: [],
      cwd: join(root, "examples/basic"),
    });
    const code = readFileSync(join(out, "lambda.mjs"), "utf8");
    expect(code).toMatch(/from "remix\/router"/);
    expect(code).not.toContain("createController = ");
  });

  it("bundles with esbuild and keeps remix external", async () => {
    const out = outdir();
    await bundle({
      entry: join(root, "examples/basic/app/lambda.ts"),
      outdir: out,
      target: "node",
      bundler: "esbuild",
      include: [],
      buildArgs: [],
      cwd: join(root, "examples/basic"),
    });
    const code = readFileSync(join(out, "lambda.mjs"), "utf8");
    expect(code).toMatch(/from "remix\/router"/);
    expect(code).not.toContain("createController = ");
  });

  it("rejects esbuild for the bun runtime and bun build arguments", async () => {
    const common = {
      entry: join(root, "tests/fixtures/lambda.ts"),
      outdir: outdir(),
      bundler: "esbuild" as const,
      include: [],
      cwd: root,
    };
    await expect(bundle({ ...common, target: "bun", buildArgs: [] })).rejects.toThrow("node");
    await expect(bundle({ ...common, target: "node", buildArgs: ["--minify"] })).rejects.toThrow(
      "buildArgs",
    );
  });

  it("rejects paths outside of the project directory", () => {
    expect(() => includeTarget({ path: "../secret", cwd: root })).toThrow("inside the project");
    expect(() => includeTarget({ path: "/etc/passwd", cwd: root })).toThrow("inside the project");
    expect(() => includeTarget({ path: ".", cwd: root })).toThrow("inside the project");
  });
});
