export type RuntimeKind = "node" | "bun";

export interface VersionNameProps {
  readonly remixVersion: string;
  readonly kind: RuntimeKind;
  readonly engineVersion: string;
  readonly build: number;
}

export function runtimeNameFor(props: { readonly kind: RuntimeKind }): string {
  return `remix-${props.kind}`;
}

/**
 * Immutable runtime version name: `<remix>-<engine><engine version>-<build>`, for example
 * `3.5.0-bun1.5.0-0`. `build` counts rebuilds of the same Remix and engine versions.
 */
export function versionNameFor(props: VersionNameProps): string {
  assertSemver({ version: props.remixVersion });
  assertSemver({ version: props.engineVersion });
  if (!Number.isInteger(props.build) || props.build < 0) {
    throw new Error(`Invalid build number: ${props.build}.`);
  }
  return `${props.remixVersion}-${props.kind}${props.engineVersion}-${props.build}`;
}

/** Aliases that move to the newest version: `<x.y.z>`, `<x.y>`, `<x>` and `latest`. */
export function movingAliasesFor(props: { readonly remixVersion: string }): Array<string> {
  assertSemver({ version: props.remixVersion });
  const [major, minor] = props.remixVersion.split(".");
  return [props.remixVersion, `${major}.${minor}`, `${major}`, "latest"];
}

/** Alias that is set once for a package version and never moves. */
export function packageAliasFor(props: { readonly packageVersion: string }): string {
  assertSemver({ version: props.packageVersion });
  return `pkg-${props.packageVersion}`;
}

/** Negative when `left` is older than `right`, positive when newer, 0 when equal or unparsable. */
export function compareVersionNames(props: {
  readonly left: string;
  readonly right: string;
}): number {
  const left = parseVersionName({ name: props.left });
  const right = parseVersionName({ name: props.right });
  if (left == null || right == null) return 0;
  return firstDifference({
    pairs: [
      [left.remix, right.remix],
      [left.engine, right.engine],
      [[left.build], [right.build]],
    ],
  });
}

interface ParsedVersionName {
  readonly remix: Array<number>;
  readonly engine: Array<number>;
  readonly build: number;
}

function parseVersionName(props: { readonly name: string }): ParsedVersionName | undefined {
  const match = /^(\d+\.\d+\.\d+)-(?:node|bun)(\d+\.\d+\.\d+)-(\d+)$/.exec(props.name);
  if (match == null) return undefined;
  const [, remix, engine, build] = match;
  if (remix == null || engine == null || build == null) return undefined;
  return {
    remix: toNumbers({ version: remix }),
    engine: toNumbers({ version: engine }),
    build: Number(build),
  };
}

function firstDifference(props: { readonly pairs: Array<[Array<number>, Array<number>]> }): number {
  for (const [left, right] of props.pairs) {
    for (let index = 0; index < Math.max(left.length, right.length); index++) {
      const difference = (left[index] ?? 0) - (right[index] ?? 0);
      if (difference !== 0) return difference;
    }
  }
  return 0;
}

function toNumbers(props: { readonly version: string }): Array<number> {
  return props.version.split(".").map(Number);
}

function assertSemver(props: { readonly version: string }): void {
  if (!/^\d+\.\d+\.\d+$/.test(props.version)) {
    throw new Error(`Invalid version "${props.version}". Expected major.minor.patch.`);
  }
}
