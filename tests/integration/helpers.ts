import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";

export const infraDirectory = resolve(import.meta.dirname, "../../examples/infra");
export const outputsFile = join(infraDirectory, "outputs.json");

/**
 * One stack at a time: every stack creates two CloudFront Functions, and deploying five stacks in
 * parallel exceeds the CloudFront rate limit for `CreateFunction`.
 */
export function cdkDeploy(props: { readonly timestamp: string }): void {
  const result = spawnSync(
    "bunx",
    [
      "cdk",
      "deploy",
      "--all",
      "--concurrency",
      "1",
      "--require-approval",
      "never",
      "--outputs-file",
      "outputs.json",
    ],
    {
      cwd: infraDirectory,
      env: { ...process.env, INTEG_TIMESTAMP: props.timestamp },
      stdio: "inherit",
    },
  );
  if (result.status !== 0) throw new Error("CDK deploy failed.");
}

export function cdkDestroy(props: { readonly timestamp: string }): void {
  spawnSync("bunx", ["cdk", "destroy", "--all", "--force"], {
    cwd: infraDirectory,
    env: { ...process.env, INTEG_TIMESTAMP: props.timestamp },
    stdio: "inherit",
  });
}
