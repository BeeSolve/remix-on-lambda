import { describe, expect, it } from "bun:test";

import { packageVersion, tagExists } from "../command/release";

describe("release", () => {
  it("reads the version of package.json", () => {
    expect(packageVersion()).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("does not find a tag that does not exist", () => {
    expect(tagExists({ tag: "v0.0.0-does-not-exist" })).toBe(false);
  });
});
