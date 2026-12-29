import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { assertResult } from "../command/smokeRuntime";

const response = (body: unknown) => JSON.stringify({ statusCode: 200, body: JSON.stringify(body) });

describe("smokeRuntime", () => {
  it("accepts the pinned engine version with a working router import", () => {
    const version = readFileSync(join(import.meta.dirname, "../.bun-version"), "utf8").trim();
    const result = assertResult({
      kind: "bun",
      output: response({ engine: `bun ${version}`, router: "function" }),
    });
    expect(result.engine).toBe(`bun ${version}`);
  });

  it("rejects another engine version", () => {
    expect(() =>
      assertResult({ kind: "bun", output: response({ engine: "bun 0.0.1", router: "function" }) }),
    ).toThrow("expected");
  });

  it("rejects a failed router import", () => {
    expect(() =>
      assertResult({
        kind: "node",
        output: response({ engine: "node 0.0.0", router: "undefined" }),
      }),
    ).toThrow();
  });

  it("rejects a function error", () => {
    expect(() =>
      assertResult({
        kind: "node",
        output: JSON.stringify({ errorType: "Error", errorMessage: "boom" }),
      }),
    ).toThrow("did not return a response");
  });
});
