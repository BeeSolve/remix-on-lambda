/** Thin wrappers around the AWS CLI and other commands, throwing on a non-zero exit code. */

export function aws(props: {
  readonly region: string;
  readonly args: ReadonlyArray<string>;
}): string {
  return run({ command: ["aws", ...props.args, "--region", props.region, "--no-cli-pager"] });
}

export function awsTry(props: {
  readonly region: string;
  readonly args: ReadonlyArray<string>;
}): string | undefined {
  const result = Bun.spawnSync(["aws", ...props.args, "--region", props.region, "--no-cli-pager"], {
    stdin: "ignore",
  });
  if (result.exitCode !== 0) return undefined;
  return result.stdout.toString().trim();
}

export function run(props: {
  readonly command: ReadonlyArray<string>;
  readonly input?: string;
}): string {
  const result = Bun.spawnSync([...props.command], {
    stdin: props.input == null ? "ignore" : new TextEncoder().encode(props.input),
  });
  if (result.exitCode === 0) return result.stdout.toString().trim();
  throw new Error(
    `Command failed (${result.exitCode}): ${props.command.slice(0, 4).join(" ")}\n${result.stderr.toString().trim()}`,
  );
}
