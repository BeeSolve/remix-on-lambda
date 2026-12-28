import artifactsJson from "./artifacts.json" with { type: "json" };

export interface PublishedRuntime {
  readonly runtimeArn: string;
  readonly runtimeAlias: string;
}

export interface RegionArtifacts {
  readonly node: PublishedRuntime;
  readonly bun: PublishedRuntime;
}

export interface Artifacts {
  readonly packageVersion?: string;
  readonly regions: Record<string, RegionArtifacts>;
}

/**
 * Published artifacts for this package version. The file in the repository is an empty
 * placeholder; the release workflow overwrites it with the real ARNs before the package is built.
 */
export const publishedArtifacts: Artifacts = artifactsJson;

export function resolveRuntime(props: {
  readonly region: string;
  readonly kind: "node" | "bun";
  readonly artifacts: Artifacts;
}): PublishedRuntime {
  const found = props.artifacts.regions[props.region];
  if (found != null) return found[props.kind];

  const supported = Object.keys(props.artifacts.regions).sort();
  const supportedText = supported.length === 0 ? "none" : supported.join(", ");
  throw new Error(
    `No published ${props.kind} runtime for region "${props.region}". Published regions: ${supportedText}. ` +
      `Set remixRuntime: { runtimeArn, runtimeAlias } to use a runtime you published yourself.`,
  );
}
