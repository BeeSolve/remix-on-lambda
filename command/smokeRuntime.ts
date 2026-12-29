#!/usr/bin/env bun
/**
 * Creates a temporary function on a published runtime alias, invokes it and deletes it. Fails when
 * the function does not run on the expected engine version or cannot import `remix/router`.
 *
 * Usage:
 *   bun command/smokeRuntime.ts <node|bun> --region <region> --alias <alias> --role <execution role arn>
 *     [--name <runtime>]
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { aws, awsTry, run } from "./awsCli";
import { expectedEngineVersion } from "./buildRuntime";
import { runtimeNameFor } from "./runtimeVersions";
import type { RuntimeKind } from "./runtimeVersions";

const handlerSource = `import { createRouter } from "remix/router";

export const handler = async () => {
  const bun = process.versions["bun"];
  return {
    statusCode: 200,
    body: JSON.stringify({
      engine: bun != null ? "bun " + bun : "node " + process.versions.node,
      router: typeof createRouter,
    }),
  };
};
`;

export function smokeRuntime(props: {
  readonly kind: RuntimeKind;
  readonly region: string;
  readonly alias: string;
  readonly roleArn: string;
  readonly runtimeName?: string;
}): { readonly engine: string } {
  const runtimeName = props.runtimeName ?? runtimeNameFor({ kind: props.kind });
  const runtimeArn = aws({
    region: props.region,
    args: [
      "lambda-core",
      "get-runtime",
      "--runtime-name",
      runtimeName,
      "--query",
      "Arn",
      "--output",
      "text",
    ],
  });
  const functionName = `remix-smoke-${props.kind}-${Date.now()}`;
  const dir = mkdtempSync(join(tmpdir(), "remix-smoke-"));
  try {
    writeFileSync(join(dir, "lambda.mjs"), handlerSource);
    run({ command: ["zip", "-q", "-j", join(dir, "function.zip"), join(dir, "lambda.mjs")] });
    aws({
      region: props.region,
      args: [
        "lambda",
        "create-function",
        "--function-name",
        functionName,
        "--runtime",
        "custom",
        "--runtime-config",
        `RuntimeArn=${runtimeArn},RuntimeAlias=${props.alias}`,
        "--handler",
        "lambda.handler",
        "--role",
        props.roleArn,
        "--architectures",
        "arm64",
        "--timeout",
        "30",
        "--zip-file",
        `fileb://${join(dir, "function.zip")}`,
      ],
    });
    aws({
      region: props.region,
      args: ["lambda", "wait", "function-active-v2", "--function-name", functionName],
    });
    const outFile = join(dir, "out.json");
    aws({
      region: props.region,
      args: [
        "lambda",
        "invoke",
        "--function-name",
        functionName,
        "--payload",
        "{}",
        "--cli-binary-format",
        "raw-in-base64-out",
        outFile,
      ],
    });
    return assertResult({ kind: props.kind, output: readFileSync(outFile, "utf8") });
  } finally {
    awsTry({
      region: props.region,
      args: ["lambda", "delete-function", "--function-name", functionName],
    });
    rmSync(dir, { recursive: true, force: true });
  }
}

export function assertResult(props: { readonly kind: RuntimeKind; readonly output: string }): {
  readonly engine: string;
} {
  const result: unknown = JSON.parse(props.output);
  if (
    typeof result !== "object" ||
    result == null ||
    !("body" in result) ||
    typeof result.body !== "string"
  ) {
    throw new Error(`The function did not return a response: ${props.output}`);
  }
  const body: unknown = JSON.parse(result.body);
  if (typeof body !== "object" || body == null || !("engine" in body) || !("router" in body)) {
    throw new Error(`Unexpected response body: ${result.body}`);
  }
  const expected = `${props.kind} ${expectedEngineVersion({ kind: props.kind })}`;
  if (body.engine !== expected) {
    throw new Error(`The function runs on "${String(body.engine)}", expected "${expected}".`);
  }
  if (body.router !== "function") throw new Error("remix/router could not be imported.");
  return { engine: expected };
}

if (import.meta.main) {
  const [kind, ...rest] = process.argv.slice(2);
  if (kind !== "node" && kind !== "bun") {
    throw new Error(
      "Usage: bun command/smokeRuntime.ts <node|bun> --region <region> --alias <alias> --role <arn>",
    );
  }
  const option = (name: string): string | undefined => {
    const index = rest.indexOf(`--${name}`);
    return index === -1 ? undefined : rest[index + 1];
  };
  const region = option("region") ?? process.env.AWS_REGION;
  const alias = option("alias");
  const roleArn = option("role");
  if (region == null || alias == null || roleArn == null) {
    throw new Error("--region, --alias and --role are required.");
  }
  const result = smokeRuntime({ kind, region, alias, roleArn, runtimeName: option("name") });
  console.log(`Smoke test passed on ${result.engine} (${region}, alias ${alias}).`);
}
