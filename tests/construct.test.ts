import { describe, expect, it } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

import { App, Stack } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { HostedZone } from "aws-cdk-lib/aws-route53";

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

const certificateArn = "arn:aws:acm:us-east-1:123456789012:certificate/abc";

function synth(
  props: Partial<RemixProps> | ((stack: Stack) => Partial<RemixProps>) = {},
): Template {
  const app = new App();
  const stack = new Stack(app, "Test", {
    env: { account: "123456789012", region: "eu-central-1" },
  });
  new Remix(stack, "Remix", {
    entry,
    artifacts,
    ...(typeof props === "function" ? props(stack) : props),
  });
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

  it("bundles with esbuild on the Node runtime", () => {
    synth({ bundler: "esbuild" }).hasResourceProperties("AWS::Lambda::Function", {
      RuntimeConfig: { RuntimeArn: runtimeArn, RuntimeAlias: "3.5" },
    });
  });

  it("keeps the bundles of constructs with the same entry apart", () => {
    const app = new App();
    const stack = new Stack(app, "Test", {
      env: { account: "123456789012", region: "eu-central-1" },
    });
    new Remix(stack, "WithBun", { entry, artifacts, bundler: "bun" });
    new Remix(stack, "WithEsbuild", { entry, artifacts, bundler: "esbuild" });
    const keys = Object.values(Template.fromStack(stack).findResources("AWS::Lambda::Function"))
      .filter((resource) => resource.Properties.Handler === "lambda.handler")
      .map((resource) => resource.Properties.Code.S3Key);
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe(keys[1]);
  });

  it("rejects esbuild for the Bun runtime", () => {
    expect(() => synth({ bundler: "esbuild", runtime: "bun" })).toThrow("esbuild");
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
    const outputs = resolve(import.meta.dirname, "fixtures/.remix-on-lambda");
    const copied = readdirSync(outputs).some((directory) =>
      existsSync(join(outputs, directory, "tests/fixtures/public/robots.txt")),
    );
    expect(copied).toBe(true);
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

  it("serves a custom domain with its certificate and derives ORIGIN from it", () => {
    const template = synth({ domain: { name: "app.example.com", certificate: certificateArn } });
    template.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: {
        Aliases: ["app.example.com"],
        ViewerCertificate: Match.objectLike({ AcmCertificateArn: certificateArn }),
      },
    });
    template.hasResourceProperties("AWS::Lambda::Function", {
      Environment: { Variables: Match.objectLike({ ORIGIN: "https://app.example.com" }) },
    });
    template.resourceCountIs("AWS::Route53::RecordSet", 0);
  });

  it("points A and AAAA records at the distribution when a hosted zone is given", () => {
    const template = synth((stack) => ({
      domain: {
        name: "app.example.com",
        certificate: certificateArn,
        hostedZone: HostedZone.fromHostedZoneAttributes(stack, "Zone", {
          hostedZoneId: "Z123",
          zoneName: "example.com",
        }),
      },
    }));
    for (const type of ["A", "AAAA"]) {
      template.hasResourceProperties("AWS::Route53::RecordSet", {
        Name: "app.example.com.",
        Type: type,
        HostedZoneId: "Z123",
        AliasTarget: Match.objectLike({ HostedZoneId: Match.anyValue() }),
      });
    }
  });

  it("rejects a certificate outside us-east-1", () => {
    expect(() =>
      synth({
        domain: {
          name: "app.example.com",
          certificate: "arn:aws:acm:eu-central-1:123456789012:certificate/abc",
        },
      }),
    ).toThrow("us-east-1");
  });

  it("rejects a domain together with distributionProps.domainNames", () => {
    expect(() =>
      synth({
        domain: { name: "app.example.com", certificate: certificateArn },
        distributionProps: { domainNames: ["other.example.com"] },
      }),
    ).toThrow("Set either domain");
  });
});
