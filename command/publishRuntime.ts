#!/usr/bin/env bun
/**
 * Publishes a runtime image as a Lambda customer-managed runtime (CMR) in two phases. Both are
 * idempotent: an existing image tag, runtime version and alias are reused or updated.
 *
 * Usage:
 *   bun command/publishRuntime.ts <node|bun> --region <region> --phase <candidate|promote>
 *     [--build <n> (default: runtimes/<kind>/BUILD)] [--name <runtime>] [--public] [--out <result.json>]
 *
 * candidate: builds the image, pushes it, creates the runtime version and points the `candidate`
 *   alias at it. Run the smoke test against that alias.
 * promote: moves `<x.y.z>`, `<x.y>`, `<x>` and `latest` (of the Remix version) to the version the
 *   `candidate` alias points to, unless they already point to a newer one. --public lets every
 *   AWS account use the runtime.
 *
 * Needs Docker with buildx on an arm64 host (the image is run once to read the engine version),
 * the AWS CLI with the lambda-core commands, and credentials with ECR, lambda-core and
 * lambda:PutResourcePolicy permissions.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { aws, awsTry, run } from "./awsCli";
import { buildRuntime, expectedEngineVersion, remixVersion } from "./buildRuntime";
import {
  candidateAlias,
  compareVersionNames,
  movingAliasesFor,
  runtimeNameFor,
  versionNameFor,
} from "./runtimeVersions";
import type { RuntimeKind } from "./runtimeVersions";

export interface PublishRuntimeResult {
  readonly region: string;
  readonly kind: RuntimeKind;
  readonly phase: "candidate" | "promote";
  readonly runtimeName: string;
  readonly runtimeArn: string;
  readonly versionName: string;
  readonly movingAliases: Array<string>;
  /** Alias the construct uses by default: `<x.y>` of the Remix version. */
  readonly defaultAlias: string;
  readonly remixVersion: string;
}

export interface PublishRuntimeProps {
  readonly kind: RuntimeKind;
  readonly region: string;
  readonly phase: "candidate" | "promote";
  readonly build: number;
  readonly isPublic: boolean;
  readonly runtimeName?: string;
}

export async function publishRuntime(props: PublishRuntimeProps): Promise<PublishRuntimeResult> {
  const runtimeName = props.runtimeName ?? runtimeNameFor({ kind: props.kind });
  const remix = remixVersion();
  const movingAliases = movingAliasesFor({ remixVersion: remix });
  const common = { region: props.region, kind: props.kind, runtimeName, remixVersion: remix };

  if (props.phase === "candidate") {
    const candidate = await publishCandidate({ ...props, runtimeName, remix });
    return {
      ...common,
      phase: "candidate",
      runtimeArn: candidate.runtimeArn,
      versionName: candidate.versionName,
      movingAliases,
      defaultAlias: movingAliases[1] ?? remix,
    };
  }

  const runtimeArn = ensureRuntime({ region: props.region, runtimeName });
  const versionName = aliasVersion({
    region: props.region,
    runtimeName,
    alias: candidateAlias,
  });
  if (versionName == null) {
    throw new Error(`Alias ${candidateAlias} does not exist. Run the candidate phase first.`);
  }
  for (const alias of movingAliases) {
    const current = aliasVersion({ region: props.region, runtimeName, alias });
    if (current != null && compareVersionNames({ left: current, right: versionName }) > 0) continue;
    setAlias({ region: props.region, runtimeName, alias, versionName });
  }
  if (props.isPublic) makePublic({ region: props.region, runtimeArn });
  return {
    ...common,
    phase: "promote",
    runtimeArn,
    versionName,
    movingAliases,
    defaultAlias: movingAliases[1] ?? remix,
  };
}

if (import.meta.main) {
  const [kind, ...rest] = process.argv.slice(2);
  if (kind !== "node" && kind !== "bun") {
    throw new Error(
      "Usage: bun command/publishRuntime.ts <node|bun> --region <region> --phase <candidate|promote>",
    );
  }
  const region = option({ args: rest, name: "region" }) ?? process.env.AWS_REGION;
  const phase = option({ args: rest, name: "phase" });
  if (region == null) throw new Error("Missing --region.");
  if (phase !== "candidate" && phase !== "promote") {
    throw new Error("--phase must be candidate or promote.");
  }
  const result = await publishRuntime({
    kind,
    region,
    phase,
    build: Number(option({ args: rest, name: "build" }) ?? buildNumber({ kind })),
    isPublic: rest.includes("--public"),
    runtimeName: option({ args: rest, name: "name" }),
  });
  const out = option({ args: rest, name: "out" });
  if (out != null) writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
  console.log(`${phase}: ${result.runtimeArn} version ${result.versionName} in ${region}`);
}

async function publishCandidate(props: {
  readonly kind: RuntimeKind;
  readonly region: string;
  readonly build: number;
  readonly runtimeName: string;
  readonly remix: string;
}): Promise<{ readonly runtimeArn: string; readonly versionName: string }> {
  const localTag = `remix-on-lambda-${props.kind}:local`;
  await buildRuntime({ kind: props.kind, tag: localTag, push: false });
  const engineVersion = readEngineVersion({ kind: props.kind, tag: localTag });
  const expected = expectedEngineVersion({ kind: props.kind });
  if (engineVersion !== expected) {
    throw new Error(
      `The ${props.kind} image contains ${engineVersion} but the repository pins ${expected}. ` +
        "For Node.js the AWS base image has probably not been updated yet; try again later.",
    );
  }
  const versionName = versionNameFor({
    remixVersion: props.remix,
    kind: props.kind,
    engineVersion,
    build: props.build,
  });

  // First, so a reserved or deleted runtime name fails before anything is pushed.
  const runtimeArn = ensureRuntime({ region: props.region, runtimeName: props.runtimeName });
  const accountId = aws({
    region: props.region,
    args: ["sts", "get-caller-identity", "--query", "Account", "--output", "text"],
  });
  const registry = `${accountId}.dkr.ecr.${props.region}.amazonaws.com`;
  const imageUri = `${registry}/${props.runtimeName}:${versionName}`;
  ensureRepository({ region: props.region, repositoryName: props.runtimeName });
  if (!imageExists({ region: props.region, repositoryName: props.runtimeName, tag: versionName })) {
    dockerLogin({ region: props.region, registry });
    await buildRuntime({ kind: props.kind, tag: imageUri, push: true });
  }
  ensureVersion({
    region: props.region,
    runtimeName: props.runtimeName,
    versionName,
    imageUri,
    releaseNotes: `Remix ${props.remix}, ${props.kind === "bun" ? "Bun" : "Node.js"} ${engineVersion}`,
  });
  setAlias({
    region: props.region,
    runtimeName: props.runtimeName,
    alias: candidateAlias,
    versionName,
  });
  return { runtimeArn, versionName };
}

/**
 * Build number of a runtime image, from `runtimes/<kind>/BUILD`. Bump it whenever the image changes
 * without a change of the Remix or engine version, otherwise the version name stays the same and the
 * existing image is reused.
 */
export function buildNumber(props: { readonly kind: RuntimeKind }): string {
  const file = join(resolve(import.meta.dirname, ".."), "runtimes", props.kind, "BUILD");
  if (!existsSync(file)) return "0";
  const value = readFileSync(file, "utf8").trim();
  if (!/^\d+$/.test(value)) throw new Error(`${file} must contain a non-negative integer.`);
  return value;
}

function option(props: {
  readonly args: ReadonlyArray<string>;
  readonly name: string;
}): string | undefined {
  const index = props.args.indexOf(`--${props.name}`);
  if (index === -1) return undefined;
  const value = props.args[index + 1];
  if (value == null) throw new Error(`--${props.name} needs a value.`);
  return value;
}

function readEngineVersion(props: { readonly kind: RuntimeKind; readonly tag: string }): string {
  const entrypoint = props.kind === "bun" ? "/usr/local/bin/bun" : "/var/lang/bin/node";
  const flag = props.kind === "bun" ? "--version" : "-v";
  const output = run({
    command: [
      "docker",
      "run",
      "--rm",
      "--platform",
      "linux/arm64",
      "--entrypoint",
      entrypoint,
      props.tag,
      flag,
    ],
  });
  const version = output.trim().replace(/^v/, "");
  if (!/^\d+\.\d+\.\d+$/.test(version))
    throw new Error(`Unexpected engine version output: ${output}`);
  return version;
}

function ensureRepository(props: {
  readonly region: string;
  readonly repositoryName: string;
}): void {
  const found = awsTry({
    region: props.region,
    args: ["ecr", "describe-repositories", "--repository-names", props.repositoryName],
  });
  if (found != null) return;
  aws({
    region: props.region,
    args: ["ecr", "create-repository", "--repository-name", props.repositoryName],
  });
  aws({
    region: props.region,
    args: [
      "ecr",
      "set-repository-policy",
      "--repository-name",
      props.repositoryName,
      "--policy-text",
      JSON.stringify({
        Version: "2012-10-17",
        Statement: [
          {
            Sid: "LambdaReadAccess",
            Effect: "Allow",
            Principal: { Service: "lambda.amazonaws.com" },
            Action: ["ecr:BatchGetImage", "ecr:DescribeImages", "ecr:GetDownloadUrlForLayer"],
          },
        ],
      }),
    ],
  });
}

function imageExists(props: {
  readonly region: string;
  readonly repositoryName: string;
  readonly tag: string;
}): boolean {
  return (
    awsTry({
      region: props.region,
      args: [
        "ecr",
        "describe-images",
        "--repository-name",
        props.repositoryName,
        "--image-ids",
        `imageTag=${props.tag}`,
      ],
    }) != null
  );
}

function dockerLogin(props: { readonly region: string; readonly registry: string }): void {
  const password = aws({ region: props.region, args: ["ecr", "get-login-password"] });
  run({
    command: ["docker", "login", "--username", "AWS", "--password-stdin", props.registry],
    input: password,
  });
}

function ensureRuntime(props: { readonly region: string; readonly runtimeName: string }): string {
  const state = awsTry({
    region: props.region,
    args: [
      "lambda-core",
      "get-runtime",
      "--runtime-name",
      props.runtimeName,
      "--query",
      "State",
      "--output",
      "text",
    ],
  });
  if (state === "PENDING_DELETION") {
    throw new Error(`Runtime ${props.runtimeName} is PENDING_DELETION and its name is reserved.`);
  }
  if (state == null) {
    aws({
      region: props.region,
      args: [
        "lambda-core",
        "create-runtime",
        "--name",
        props.runtimeName,
        "--description",
        "Remix 3 runtime for AWS Lambda",
        "--license-info",
        "MIT",
      ],
    });
  }
  return aws({
    region: props.region,
    args: [
      "lambda-core",
      "get-runtime",
      "--runtime-name",
      props.runtimeName,
      "--query",
      "Arn",
      "--output",
      "text",
    ],
  });
}

function ensureVersion(props: {
  readonly region: string;
  readonly runtimeName: string;
  readonly versionName: string;
  readonly imageUri: string;
  readonly releaseNotes: string;
}): void {
  const existing = awsTry({
    region: props.region,
    args: [
      "lambda-core",
      "get-runtime-version",
      "--runtime-name",
      props.runtimeName,
      "--name",
      props.versionName,
    ],
  });
  if (existing == null) {
    aws({
      region: props.region,
      args: [
        "lambda-core",
        "create-runtime-version",
        "--runtime-name",
        props.runtimeName,
        "--name",
        props.versionName,
        "--image-uri",
        props.imageUri,
        "--release-notes",
        props.releaseNotes,
      ],
    });
  }
  aws({
    region: props.region,
    args: [
      "lambda-core",
      "wait",
      "runtime-version-active",
      "--runtime-name",
      props.runtimeName,
      "--name",
      props.versionName,
    ],
  });
}

function aliasVersion(props: {
  readonly region: string;
  readonly runtimeName: string;
  readonly alias: string;
}): string | undefined {
  return awsTry({
    region: props.region,
    args: [
      "lambda-core",
      "get-runtime-alias",
      "--runtime-name",
      props.runtimeName,
      "--name",
      props.alias,
      "--query",
      "RuntimeVersion",
      "--output",
      "text",
    ],
  });
}

function setAlias(props: {
  readonly region: string;
  readonly runtimeName: string;
  readonly alias: string;
  readonly versionName: string;
}): void {
  const exists = aliasVersion(props) != null;
  aws({
    region: props.region,
    args: [
      "lambda-core",
      exists ? "update-runtime-alias" : "create-runtime-alias",
      "--runtime-name",
      props.runtimeName,
      "--name",
      props.alias,
      "--runtime-version",
      props.versionName,
    ],
  });
  aws({
    region: props.region,
    args: [
      "lambda-core",
      "wait",
      "runtime-alias-active",
      "--runtime-name",
      props.runtimeName,
      "--name",
      props.alias,
    ],
  });
}

// A policy on the runtime ARN is what works; policies on the alias or version ARN are rejected.
function makePublic(props: { readonly region: string; readonly runtimeArn: string }): void {
  const existing = awsTry({
    region: props.region,
    args: ["lambda", "get-resource-policy", "--resource-arn", props.runtimeArn],
  });
  if (existing?.includes("AssociateRuntimeAlias") === true) return;
  aws({
    region: props.region,
    args: [
      "lambda",
      "put-resource-policy",
      "--resource-arn",
      props.runtimeArn,
      "--policy",
      JSON.stringify({
        Version: "2012-10-17",
        Statement: [
          {
            Sid: "public",
            Effect: "Allow",
            Principal: "*",
            Action: "lambda:AssociateRuntimeAlias",
            Resource: [props.runtimeArn, `${props.runtimeArn}/*`],
          },
        ],
      }),
    ],
  });
}
