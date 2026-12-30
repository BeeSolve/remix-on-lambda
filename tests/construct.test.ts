import { describe, expect, it } from "bun:test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { App, Stack } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";

import { Remix } from "../src/index";
import type { RemixProps } from "../src/index";

const entry = `${resolve(import.meta.dirname, "fixtures/lambda")}.ts` as const;
const assetsDirectory = resolve(import.meta.dirname, "fixtures/public");
const runtimeArn = "arn:aws:lambda:eu-central-1:123456789012:runtime/remix-node";
const artifacts = {
  regions: {
    "eu-central-1": {
      node: { runtimeArn, runtimeAlias: "3.5" },
      bun: {
        runtimeArn: "arn:aws:lambda:eu-central-1:123456789012:runtime/remix-bun",
        runtimeAlias: "3.5",
      },
    },
  },
};

function synth(props: Partial<RemixProps> = {}): Template {
  const app = new App();
  const stack = new Stack(app, "Test", {
    env: { account: "123456789012", region: "eu-central-1" },
  });
  new Remix(stack, "Remix", { entry, artifacts, ...props });
  return Template.fromStack(stack);
}

describe("Remix", () => {
  it("runs the handler on the published Node runtime on arm64", () => {
    const template = synth();
    template.hasResourceProperties("AWS::Lambda::Function", {
      Architectures: ["arm64"],
      Handler: "lambda.handler",
      MemorySize: 1024,
      Timeout: 10,
      RuntimeConfig: { RuntimeArn: runtimeArn, RuntimeAlias: "3.5" },
    });
  });

  it("selects the Bun runtime", () => {
    synth({ runtime: "bun" }).hasResourceProperties("AWS::Lambda::Function", {
      RuntimeConfig: { RuntimeArn: Match.stringLikeRegexp("remix-bun$"), RuntimeAlias: "3.5" },
    });
  });

  it("uses a runtime you published yourself", () => {
    synth({
      artifacts: { regions: {} },
      remixRuntime: { runtimeArn: "arn:aws:lambda:eu-west-1:1:runtime/mine", runtimeAlias: "x" },
    }).hasResourceProperties("AWS::Lambda::Function", {
      RuntimeConfig: { RuntimeArn: "arn:aws:lambda:eu-west-1:1:runtime/mine", RuntimeAlias: "x" },
    });
  });

  it("fails with the published regions when the region has no runtime", () => {
    expect(() => synth({ artifacts: { regions: {} } })).toThrow("Published regions: none");
  });

  it("creates a buffered Function URL by default and a streaming one on request", () => {
    synth().hasResourceProperties("AWS::Lambda::Url", { InvokeMode: "BUFFERED", AuthType: "NONE" });
    synth({ streaming: true }).hasResourceProperties("AWS::Lambda::Url", {
      InvokeMode: "RESPONSE_STREAM",
    });
  });

  it("sets ORIGIN to the public origin", () => {
    synth({ origin: "https://example.com" }).hasResourceProperties("AWS::Lambda::Function", {
      Environment: { Variables: Match.objectLike({ ORIGIN: "https://example.com" }) },
    });
  });

  it("protects the Function URL with an origin token", () => {
    const template = synth();
    template.hasResourceProperties("AWS::Lambda::Function", {
      Environment: { Variables: Match.objectLike({ ORIGIN_TOKEN: Match.anyValue() }) },
    });
    template.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: {
        Origins: Match.arrayWith([
          Match.objectLike({
            OriginCustomHeaders: [{ HeaderName: "x-origin-token", HeaderValue: Match.anyValue() }],
          }),
        ]),
      },
    });
  });

  it("passes the viewer host to the handler through a CloudFront Function", () => {
    const template = synth();
    template.hasResourceProperties("AWS::CloudFront::Function", {
      FunctionCode: Match.stringLikeRegexp("x-viewer-host"),
    });
    template.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: {
        DefaultCacheBehavior: {
          FunctionAssociations: [Match.objectLike({ EventType: "viewer-request" })],
        },
      },
    });
  });

  it("sends the asset server path to the function and caches it by the origin headers", () => {
    const template = synth({ assetServerPath: "/assets/*" });
    template.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: {
        CacheBehaviors: Match.arrayWith([
          Match.objectLike({
            PathPattern: "/assets/*",
            AllowedMethods: ["GET", "HEAD"],
            FunctionAssociations: [Match.objectLike({ EventType: "viewer-request" })],
          }),
        ]),
      },
    });
    template.hasResourceProperties("AWS::CloudFront::CachePolicy", {
      CachePolicyConfig: Match.objectLike({ MinTTL: 0, DefaultTTL: 0, MaxTTL: 31536000 }),
    });
  });

  it("copies included files next to the handler", () => {
    synth({ include: ["tests/fixtures/public/robots.txt"] });
    const copied = resolve(
      import.meta.dirname,
      "fixtures/.remix-on-lambda/node/tests/fixtures/public/robots.txt",
    );
    expect(existsSync(copied)).toBe(true);
  });

  it("registers the function with LambdaKeepActive", () => {
    synth().hasResourceProperties("AWS::Lambda::Function", {
      Tags: Match.arrayWith([{ Key: "keepActive", Value: "true" }]),
    });
  });

  it("serves static files from S3 at their own paths", () => {
    const template = synth({ assetsDirectory });
    template.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: {
        CacheBehaviors: Match.arrayWith([
          Match.objectLike({ PathPattern: "/assets/*" }),
          Match.objectLike({ PathPattern: "/robots.txt" }),
        ]),
      },
    });
    template.resourceCountIs("AWS::S3::Bucket", 1);
  });

  it("makes browsers revalidate static files that S3 sends without Cache-Control", () => {
    const template = synth({ assetsDirectory });
    template.hasResourceProperties("AWS::CloudFront::Function", {
      FunctionCode: Match.stringLikeRegexp("public, max-age=0, must-revalidate"),
    });
    template.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: {
        CacheBehaviors: Match.arrayWith([
          Match.objectLike({
            PathPattern: "/robots.txt",
            FunctionAssociations: [Match.objectLike({ EventType: "viewer-response" })],
          }),
        ]),
      },
    });
  });

  it("invalidates only the S3 paths on deploy, never the asset server path", () => {
    synth({ assetsDirectory }).hasResourceProperties("Custom::BeesolveStagedBucketDeployment", {
      InvalidationPaths: ["/assets/*", "/robots.txt"],
    });
    synth({ assetsDirectory, assetServerPath: "/assets/*" }).hasResourceProperties(
      "Custom::BeesolveStagedBucketDeployment",
      { InvalidationPaths: ["/robots.txt"] },
    );
  });

  it("rejects an assets directory that does not exist", () => {
    expect(() => synth({ assetsDirectory: resolve(assetsDirectory, "missing") })).toThrow(
      "is not a directory",
    );
  });
});
