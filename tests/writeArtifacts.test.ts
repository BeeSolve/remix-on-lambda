import { describe, expect, it } from "bun:test";

import type { PublishRuntimeResult } from "../command/publishRuntime";
import { buildArtifacts } from "../command/writeArtifacts";

function promoted(props: {
  readonly region: string;
  readonly kind: "node" | "bun";
  readonly phase?: "candidate" | "promote";
}): PublishRuntimeResult {
  return {
    region: props.region,
    kind: props.kind,
    phase: props.phase ?? "promote",
    runtimeName: `remix-${props.kind}`,
    runtimeArn: `arn:aws:lambda:${props.region}:123456789012:runtime/remix-${props.kind}`,
    versionName: "3.5.0-x-0",
    movingAliases: [],
    defaultAlias: "3.5",
    remixVersion: "3.5.0",
  };
}

describe("buildArtifacts", () => {
  it("maps both runtimes per region, sorted by region", () => {
    const artifacts = buildArtifacts({
      results: [
        promoted({ region: "us-east-1", kind: "bun" }),
        promoted({ region: "eu-central-1", kind: "node" }),
        promoted({ region: "us-east-1", kind: "node" }),
        promoted({ region: "eu-central-1", kind: "bun" }),
      ],
    });
    expect(Object.keys(artifacts.regions)).toEqual(["eu-central-1", "us-east-1"]);
    expect(artifacts.regions["eu-central-1"]?.node).toEqual({
      runtimeArn: "arn:aws:lambda:eu-central-1:123456789012:runtime/remix-node",
      runtimeAlias: "3.5",
    });
  });

  it("rejects a region with only one runtime", () => {
    expect(() =>
      buildArtifacts({ results: [promoted({ region: "eu-central-1", kind: "node" })] }),
    ).toThrow("needs a promote result for both");
  });

  it("rejects candidate results", () => {
    expect(() =>
      buildArtifacts({
        results: [promoted({ region: "eu-central-1", kind: "node", phase: "candidate" })],
      }),
    ).toThrow("candidate result");
  });
});
