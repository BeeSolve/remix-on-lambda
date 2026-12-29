import { describe, expect, it } from "bun:test";

import { buildNumber } from "../command/publishRuntime";
import {
  compareVersionNames,
  movingAliasesFor,
  runtimeNameFor,
  versionNameFor,
} from "../command/runtimeVersions";

describe("runtimeVersions", () => {
  it("names runtimes and versions", () => {
    expect(runtimeNameFor({ kind: "bun" })).toBe("remix-bun");
    expect(
      versionNameFor({ remixVersion: "3.5.0", kind: "bun", engineVersion: "1.5.0", build: 0 }),
    ).toBe("3.5.0-bun1.5.0-0");
    expect(
      versionNameFor({ remixVersion: "3.5.0", kind: "node", engineVersion: "26.15.1", build: 2 }),
    ).toBe("3.5.0-node26.15.1-2");
  });

  it("rejects invalid versions", () => {
    expect(() =>
      versionNameFor({ remixVersion: "3.5", kind: "bun", engineVersion: "1.5.0", build: 0 }),
    ).toThrow("Invalid version");
    expect(() =>
      versionNameFor({ remixVersion: "3.5.0", kind: "bun", engineVersion: "1.5.0", build: -1 }),
    ).toThrow("Invalid build number");
  });

  it("derives the moving aliases from the Remix version", () => {
    expect(movingAliasesFor({ remixVersion: "3.5.2" })).toEqual(["3.5.2", "3.5", "3", "latest"]);
  });

  it("orders versions by Remix, then engine, then build", () => {
    const older = "3.5.0-bun1.5.0-0";
    expect(compareVersionNames({ left: older, right: "3.5.0-bun1.5.0-1" })).toBeLessThan(0);
    expect(compareVersionNames({ left: older, right: "3.5.0-bun1.5.1-0" })).toBeLessThan(0);
    expect(compareVersionNames({ left: older, right: "3.5.1-bun1.4.0-9" })).toBeLessThan(0);
    expect(
      compareVersionNames({ left: "3.10.0-bun1.5.0-0", right: "3.9.0-bun1.5.0-0" }),
    ).toBeGreaterThan(0);
    expect(compareVersionNames({ left: older, right: older })).toBe(0);
  });

  it("treats unparsable names as equal so an alias never blocks on them", () => {
    expect(compareVersionNames({ left: "weird", right: "3.5.0-bun1.5.0-0" })).toBe(0);
  });
});

describe("buildNumber", () => {
  it("reads the build number of each runtime from its BUILD file", () => {
    expect(buildNumber({ kind: "node" })).toMatch(/^\d+$/);
    expect(buildNumber({ kind: "bun" })).toMatch(/^\d+$/);
  });
});
