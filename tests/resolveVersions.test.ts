import { describe, expect, it } from "bun:test";

import {
  bunVersionFromTag,
  classifyChange,
  latestNodeFromIndex,
  parseVersion,
  resolveResult,
} from "../command/resolveVersions";

describe("resolveVersions", () => {
  it("classifies the change between two versions", () => {
    expect(classifyChange({ current: "3.5.0", latest: "3.5.0" })).toBe("none");
    expect(classifyChange({ current: "3.5.0", latest: "3.5.2" })).toBe("patch");
    expect(classifyChange({ current: "3.5.2", latest: "3.6.0" })).toBe("minor");
    expect(classifyChange({ current: "3.9.0", latest: "4.0.0" })).toBe("major");
  });

  it("never reports a downgrade as a change", () => {
    expect(classifyChange({ current: "3.6.0", latest: "3.5.9" })).toBe("none");
    expect(classifyChange({ current: "3.10.0", latest: "3.9.0" })).toBe("none");
  });

  it("compares numerically, not as text", () => {
    expect(classifyChange({ current: "3.9.0", latest: "3.10.0" })).toBe("minor");
  });

  it("rejects versions that are not x.y.z", () => {
    expect(() => parseVersion({ version: "3.5" })).toThrow("Invalid version");
    expect(() => parseVersion({ version: "3.0.0-rc.1" })).toThrow("Invalid version");
  });

  it("takes the newest Node.js release of the requested major", () => {
    const index = [
      { version: "v27.0.0-alpha.1" },
      { version: "v26.15.1" },
      { version: "v26.15.0" },
    ];
    expect(latestNodeFromIndex({ index, major: 26 })).toBe("26.15.1");
    expect(() => latestNodeFromIndex({ index, major: 25 })).toThrow("No Node.js 25 release");
  });

  it("reads the Bun version from a release tag", () => {
    expect(bunVersionFromTag({ tag: "bun-v1.5.0" })).toBe("1.5.0");
    expect(() => bunVersionFromTag({ tag: "canary" })).toThrow("Unexpected Bun release tag");
  });

  it("marks only patch and engine changes as safe", () => {
    const current = { bun: "1.5.0", node: "26.15.1", remix: "3.5.0" };
    expect(resolveResult({ current, latest: { ...current, bun: "1.5.1" } }).safe).toBe(true);
    expect(resolveResult({ current, latest: { ...current, remix: "3.5.1" } }).safe).toBe(true);
    const minor = resolveResult({ current, latest: { ...current, remix: "3.6.0" } });
    expect(minor.safe).toBe(false);
    expect(minor.changed.remix).toBe(true);
  });
});
