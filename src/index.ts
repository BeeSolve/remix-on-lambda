import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { StagedBucketDeployment } from "@beesolve/cdk-constructs";
import { protectedFunctionUrlOrigin } from "@beesolve/lambda-function-url-protection";
import { LambdaKeepActive } from "@beesolve/lambda-keep-active";
import { CfnOutput, Duration, RemovalPolicy, Stack, Token } from "aws-cdk-lib";
import type { DistributionProps, IResponseHeadersPolicy } from "aws-cdk-lib/aws-cloudfront";
import {
  AllowedMethods,
  CachePolicy,
  Function as CloudfrontFunction,
  Distribution,
  FunctionCode,
  FunctionEventType,
  FunctionRuntime,
  OriginRequestPolicy,
  PriceClass,
  ViewerProtocolPolicy,
} from "aws-cdk-lib/aws-cloudfront";
import { S3BucketOrigin } from "aws-cdk-lib/aws-cloudfront-origins";
import type { FunctionProps } from "aws-cdk-lib/aws-lambda";
import {
  Architecture,
  Code,
  Function,
  InvokeMode,
  LoggingFormat,
  Runtime,
  RuntimeFamily,
  mixins,
} from "aws-cdk-lib/aws-lambda";
import { LogGroup, RetentionDays } from "aws-cdk-lib/aws-logs";
import { BlockPublicAccess, Bucket, HttpMethods } from "aws-cdk-lib/aws-s3";
import { Construct } from "constructs";

import { publishedArtifacts, resolveRuntime } from "./artifacts";
import type { Artifacts } from "./artifacts";
import { viewerHostHeader } from "./viewerHost";

const customRuntime = new Runtime("custom", RuntimeFamily.OTHER);

export interface RemixRuntimeProps {
  /**
   * ARN of the customer-managed runtime. Defaults to the runtime published for this package
   * version in the stack's region. Set it to use a runtime you built and published yourself.
   */
  readonly runtimeArn: string;

  /**
   * @default "latest"
   */
  readonly runtimeAlias?: string;
}

export interface RemixProps {
  /**
   * Which customer-managed runtime runs the app.
   *
   * @default "node"
   */
  readonly runtime?: "node" | "bun";

  /**
   * Path to the file that exports `handler`, created with `createHandler` from
   * `remix-on-lambda/runtime`. The construct bundles it with `bun build` during synth.
   * `remix` and its subpaths are not bundled: the runtime provides them.
   */
  readonly entry: `${string}.ts` | `${string}.tsx` | `${string}.js`;

  /**
   * Directory with static files. Every file and directory in it is uploaded to S3 and served by
   * CloudFront at the same path. Remix still serves other requests.
   *
   * @default - no static files
   */
  readonly assetsDirectory?: string;

  /**
   * Stream responses. Use it together with `createHandler(router, { streaming: true })`.
   *
   * @default false
   */
  readonly streaming?: boolean;

  /**
   * Public origin of the app, for example `https://example.com`. Sets `ORIGIN`, which is used to
   * build `request.url`. It is derived from `distributionProps.domainNames` when you do not set it.
   * Without it, `createHandler` builds `request.url` from the `Host` header of the viewer, which a
   * CloudFront Function copies into `x-viewer-host`, so origin checks work on the CloudFront domain too.
   */
  readonly origin?: string;

  /**
   * Use a runtime you published yourself instead of the one published for this package version.
   */
  readonly remixRuntime?: RemixRuntimeProps;

  /**
   * Extra arguments for the `bun build` command that bundles the entry.
   */
  readonly buildArgs?: Array<string>;

  /**
   * By default the function has 1024 MB and a 10 second timeout and runs on arm64.
   */
  readonly lambdaProps?: Omit<FunctionProps, "runtime" | "architecture" | "handler" | "code">;

  /**
   * The `defaultBehavior` is managed internally.
   */
  readonly distributionProps?: Omit<DistributionProps, "defaultBehavior">;

  /**
   * Attached to the default behavior and to every static asset behavior.
   */
  readonly responseHeadersPolicy?: IResponseHeadersPolicy;

  /**
   * Provide your own LambdaKeepActive instance for reuse across multiple constructs.
   *
   * @default A new LambdaKeepActive warmer is created internally.
   */
  readonly warmer?: LambdaKeepActive;

  /**
   * Published runtimes to resolve from. Meant for tests.
   * @default the artifacts of this package version
   */
  readonly artifacts?: Artifacts;
}

/**
 * Remix 3 on AWS Lambda: the app runs on a customer-managed runtime behind a protected Function URL,
 * static files come from a private S3 bucket, and CloudFront serves both.
 */
export class Remix extends Construct {
  readonly distribution: Distribution;
  readonly handler: Function;
  readonly assetsBucket: Bucket;

  constructor(scope: Construct, id: string, props: RemixProps) {
    super(scope, id);

    const kind = props.runtime ?? "node";
    const invokeMode = props.streaming === true ? InvokeMode.RESPONSE_STREAM : InvokeMode.BUFFERED;

    this.handler = new Function(this, "Handler", {
      memorySize: 1024,
      timeout: Duration.seconds(10),
      loggingFormat: LoggingFormat.JSON,
      logGroup: new LogGroup(this, "HandlerLogs", {
        removalPolicy: RemovalPolicy.DESTROY,
        retention: RetentionDays.TWO_WEEKS,
      }),
      ...props.lambdaProps,
      runtime: customRuntime,
      architecture: Architecture.ARM_64,
      handler: "lambda.handler",
      code: bundleEntry({ entry: props.entry, kind, buildArgs: props.buildArgs }),
    });
    this.handler.with(resolveRuntimeConfig({ scope: this, kind, props }));

    const warmer = props.warmer ?? new LambdaKeepActive(this, "KeepActive");
    warmer.keepActive(this.handler);

    const origin = props.origin ?? originFromDomainNames(props.distributionProps?.domainNames);
    if (origin != null) this.handler.addEnvironment("ORIGIN", origin);

    this.assetsBucket = new Bucket(this, "Assets", {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      cors: [
        {
          allowedMethods: [HttpMethods.GET, HttpMethods.HEAD],
          allowedOrigins: ["*"],
          allowedHeaders: ["*"],
          maxAge: 300,
        },
      ],
    });
    // A REST S3 origin with Origin Access Control returns real status codes and the stored
    // Content-Type, so a missing asset is a clean 404 and the bucket stays private.
    const s3Origin = S3BucketOrigin.withOriginAccessControl(this.assetsBucket);

    this.distribution = new Distribution(this, "Distribution", {
      comment: `${this.node.path} Remix distribution.`,
      defaultBehavior: {
        origin: protectedFunctionUrlOrigin({
          handler: this.handler,
          invokeMode,
          allowedOrigins: [],
        }),
        viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        originRequestPolicy: OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
        allowedMethods: AllowedMethods.ALLOW_ALL,
        cachePolicy: CachePolicy.CACHING_DISABLED,
        responseHeadersPolicy: props.responseHeadersPolicy,
        // The Function URL only sees its own host. The handler rebuilds request.url from this header.
        functionAssociations: [
          {
            eventType: FunctionEventType.VIEWER_REQUEST,
            function: new CloudfrontFunction(this, "ViewerHost", {
              runtime: FunctionRuntime.JS_2_0,
              code: FunctionCode.fromInline(`function handler(event) {
  var request = event.request;
  request.headers['${viewerHostHeader}'] = { value: request.headers.host.value };
  return request;
}`),
            }),
          },
        ],
      },
      priceClass: PriceClass.PRICE_CLASS_100,
      ...props.distributionProps,
    });

    if (props.assetsDirectory != null) {
      this.addAssets({ directory: resolve(props.assetsDirectory), s3Origin, props });
    }

    new CfnOutput(this, "CloudFrontDomain", { value: this.distribution.distributionDomainName });
  }

  private addAssets(props: {
    readonly directory: string;
    readonly s3Origin: ReturnType<typeof S3BucketOrigin.withOriginAccessControl>;
    readonly props: RemixProps;
  }): void {
    if (!existsSync(props.directory) || !statSync(props.directory).isDirectory()) {
      throw new Error(`assetsDirectory "${props.directory}" is not a directory.`);
    }
    for (const pattern of pathPatterns({ directory: props.directory })) {
      this.distribution.addBehavior(pattern, props.s3Origin, {
        viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: AllowedMethods.ALLOW_GET_HEAD_OPTIONS,
        originRequestPolicy: OriginRequestPolicy.USER_AGENT_REFERER_HEADERS,
        cachePolicy: CachePolicy.CACHING_OPTIMIZED,
        responseHeadersPolicy: props.props.responseHeadersPolicy,
      });
    }
    // The handler switches to the new build only after the assets are uploaded, and files of
    // older builds are deleted only after the handler and the distribution are updated.
    const assets = new StagedBucketDeployment(this, "AssetDeployment", {
      destinationBucket: this.assetsBucket,
      sources: [{ directory: props.directory }],
      distribution: this.distribution,
      memoryLimit: 1024,
    });
    this.handler.node.addDependency(assets.upload);
    assets.finalizeAfter(this.handler, this.distribution);
  }
}

function bundleEntry(props: {
  readonly entry: string;
  readonly kind: "node" | "bun";
  readonly buildArgs?: Array<string>;
}): Code {
  const outputDir = join(dirname(resolve(props.entry)), ".remix-on-lambda", props.kind);
  return Code.fromCustomCommand(outputDir, [
    "bun",
    "build",
    resolve(props.entry),
    "--outfile",
    join(outputDir, "lambda.mjs"),
    "--target",
    props.kind === "bun" ? "bun" : "node",
    "--format",
    "esm",
    "--external",
    "remix",
    "--external",
    "remix/*",
    ...(props.buildArgs ?? []),
  ]);
}

function resolveRuntimeConfig(props: {
  readonly scope: Construct;
  readonly kind: "node" | "bun";
  readonly props: RemixProps;
}): mixins.FunctionRuntimeConfig {
  if (props.props.remixRuntime != null) {
    return new mixins.FunctionRuntimeConfig({
      runtimeArn: props.props.remixRuntime.runtimeArn,
      runtimeAlias: props.props.remixRuntime.runtimeAlias ?? "latest",
    });
  }
  const region = Stack.of(props.scope).region;
  if (Token.isUnresolved(region)) {
    throw new Error(
      "Remix needs a concrete region to find the published runtime. " +
        "Set env.region on the stack, or set remixRuntime.",
    );
  }
  const published = resolveRuntime({
    region,
    kind: props.kind,
    artifacts: props.props.artifacts ?? publishedArtifacts,
  });
  return new mixins.FunctionRuntimeConfig({
    runtimeArn: published.runtimeArn,
    runtimeAlias: published.runtimeAlias,
  });
}

function originFromDomainNames(domainNames: Array<string> | undefined): string | undefined {
  const first = domainNames?.[0];
  if (first == null || Token.isUnresolved(first)) return undefined;
  return `https://${first}`;
}

/** One CloudFront path pattern per top-level entry: `/dir/*` for directories, `/file` for files. */
function pathPatterns(props: { readonly directory: string }): Array<string> {
  return readdirSync(props.directory)
    .sort()
    .map((name) =>
      statSync(join(props.directory, name)).isDirectory() ? `/${name}/*` : `/${name}`,
    );
}
