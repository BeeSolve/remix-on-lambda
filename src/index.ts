import { createHash } from "node:crypto";
import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { StagedBucketDeployment } from "@beesolve/cdk-constructs";
import { protectedFunctionUrlOrigin } from "@beesolve/lambda-function-url-protection";
import { LambdaKeepActive } from "@beesolve/lambda-keep-active";
import { CfnOutput, Duration, RemovalPolicy, Stack, Token } from "aws-cdk-lib";
import type { ICertificate } from "aws-cdk-lib/aws-certificatemanager";
import { Certificate } from "aws-cdk-lib/aws-certificatemanager";
import type { DistributionProps, IResponseHeadersPolicy } from "aws-cdk-lib/aws-cloudfront";
import {
  AllowedMethods,
  CacheCookieBehavior,
  CacheHeaderBehavior,
  CachePolicy,
  CacheQueryStringBehavior,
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
import type { IHostedZone } from "aws-cdk-lib/aws-route53";
import { AaaaRecord, ARecord, RecordTarget } from "aws-cdk-lib/aws-route53";
import { CloudFrontTarget } from "aws-cdk-lib/aws-route53-targets";
import { BlockPublicAccess, Bucket, HttpMethods } from "aws-cdk-lib/aws-s3";
import { Construct } from "constructs";

import { publishedArtifacts, resolveRuntime } from "./artifacts";
import type { Artifacts } from "./artifacts";
import { viewerHostHeader } from "./viewerHost";

const customRuntime = new Runtime("custom", RuntimeFamily.OTHER);
const staticCacheControlValue = "public, max-age=0, must-revalidate";
const maxWildcardInvalidations = 15;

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

export interface RemixDomainProps {
  /** Domain name, for example `app.example.com`. */
  readonly name: string;
  /**
   * Certificate for `name`, or its ARN. CloudFront requires it to be in `us-east-1`, whatever the
   * region of the stack. Create it in a `us-east-1` stack and pass it with `crossRegionReferences`.
   */
  readonly certificate: ICertificate | string;
  /**
   * Hosted zone for `name`. When set, A and AAAA alias records point `name` at the distribution.
   *
   * @default - no DNS records; point the domain at the distribution yourself
   */
  readonly hostedZone?: IHostedZone;
}

export interface RemixProps {
  /**
   * Which customer-managed runtime runs the app.
   *
   * @default "node"
   */
  readonly runtime?: "node" | "bun";

  /**
   * Which tool bundles the entry during synth. `"bun"` runs `bun build` and needs Bun installed
   * where you run `cdk synth`. `"esbuild"` runs esbuild with Node.js, needs the optional peer
   * dependency `esbuild`, and can only build for the `"node"` runtime.
   *
   * @default "bun"
   */
  readonly bundler?: "bun" | "esbuild";

  /**
   * Path to the file that exports `handler`, created with `createHandler` from
   * `remix-on-lambda/runtime`. The construct bundles it during synth, see `bundler`.
   * `remix` and its subpaths are not bundled: the runtime provides them.
   */
  readonly entry: `${string}.ts` | `${string}.tsx` | `${string}.js`;

  /**
   * Directory with static files. Every file and directory in it is uploaded to S3 and served by
   * CloudFront at the same path. Remix still serves other requests. The file names carry no
   * fingerprint, so browsers get `Cache-Control: public, max-age=0, must-revalidate` and revalidate
   * each file with its ETag. Fingerprint long-lived files through the Remix asset server instead.
   *
   * @default - no static files
   */
  readonly assetsDirectory?: string;

  /**
   * Files and directories to copy next to the bundled handler, relative to the working directory of
   * the CDK app. They keep their relative path. Use it for the browser source that the Remix asset
   * server (`remix/assets`) compiles on request, for example `["app/routes.ts", "app/ui/public"]`.
   * Packages from the runtime are available through `nodeModulesDirectory` of `remix-on-lambda/runtime`.
   *
   * @default - only the bundled handler
   */
  readonly include?: Array<string>;

  /**
   * CloudFront path pattern of the Remix asset server, for example `/assets/*`. Requests for it go
   * to the function and CloudFront caches the responses for as long as the asset server allows.
   * Fingerprinted assets are `immutable`, so the function compiles each of them only once per
   * cache location. It takes precedence over `assetsDirectory` for the same path.
   *
   * @default - no asset server path
   */
  readonly assetServerPath?: string;

  /**
   * Stream responses. Use it together with `createHandler(router, { streaming: true })`.
   *
   * @default false
   */
  readonly streaming?: boolean;

  /**
   * Public origin of the app, for example `https://example.com`. Sets `ORIGIN`, which is used to
   * build `request.url`. It is derived from `domain` or `distributionProps.domainNames` when you do
   * not set it.
   * Without it, `createHandler` builds `request.url` from the `Host` header of the viewer, which a
   * CloudFront Function copies into `x-viewer-host`, so origin checks work on the CloudFront domain too.
   */
  readonly origin?: string;

  /**
   * Serve the app on a custom domain instead of only the CloudFront domain.
   *
   * @default - only the `*.cloudfront.net` domain
   */
  readonly domain?: RemixDomainProps;

  /**
   * Use a runtime you published yourself instead of the one published for this package version.
   */
  readonly remixRuntime?: RemixRuntimeProps;

  /**
   * Extra arguments for the `bun build` command that bundles the entry. Not available with the
   * `"esbuild"` bundler.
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
      code: bundleEntry({
        entry: props.entry,
        kind,
        bundler: props.bundler ?? "bun",
        buildArgs: props.buildArgs,
        include: props.include,
      }),
    });
    this.handler.with(resolveRuntimeConfig({ scope: this, kind, props }));

    const warmer = props.warmer ?? new LambdaKeepActive(this, "KeepActive");
    warmer.keepActive(this.handler);

    if (
      props.domain != null &&
      (props.distributionProps?.domainNames != null || props.distributionProps?.certificate != null)
    ) {
      throw new Error(
        "Set either domain or distributionProps.domainNames and distributionProps.certificate.",
      );
    }
    const domainNames =
      props.domain == null ? props.distributionProps?.domainNames : [props.domain.name];
    const origin = props.origin ?? originFromDomainNames(domainNames);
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

    const functionOrigin = protectedFunctionUrlOrigin({
      handler: this.handler,
      invokeMode,
      allowedOrigins: [],
    });
    const viewerHost = {
      eventType: FunctionEventType.VIEWER_REQUEST,
      function: new CloudfrontFunction(this, "ViewerHost", {
        runtime: FunctionRuntime.JS_2_0,
        code: FunctionCode.fromInline(`function handler(event) {
  var request = event.request;
  request.headers['${viewerHostHeader}'] = { value: request.headers.host.value };
  return request;
}`),
      }),
    };

    this.distribution = new Distribution(this, "Distribution", {
      comment: `${this.node.path} Remix distribution.`,
      defaultBehavior: {
        origin: functionOrigin,
        viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        originRequestPolicy: OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
        allowedMethods: AllowedMethods.ALLOW_ALL,
        cachePolicy: CachePolicy.CACHING_DISABLED,
        responseHeadersPolicy: props.responseHeadersPolicy,
        // The Function URL only sees its own host. The handler rebuilds request.url from this header.
        functionAssociations: [viewerHost],
      },
      priceClass: PriceClass.PRICE_CLASS_100,
      ...props.distributionProps,
      ...(props.domain == null
        ? {}
        : {
            domainNames: [props.domain.name],
            certificate: domainCertificate({ scope: this, certificate: props.domain.certificate }),
          }),
    });
    if (props.domain?.hostedZone != null) {
      const record = {
        zone: props.domain.hostedZone,
        recordName: props.domain.name,
        target: RecordTarget.fromAlias(new CloudFrontTarget(this.distribution)),
      };
      new ARecord(this, "DomainA", record);
      new AaaaRecord(this, "DomainAaaa", record);
    }

    if (props.assetServerPath != null) {
      this.distribution.addBehavior(props.assetServerPath, functionOrigin, {
        viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: AllowedMethods.ALLOW_GET_HEAD,
        originRequestPolicy: OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
        // Honors the Cache-Control header of the asset server: `immutable` for fingerprinted assets,
        // `no-cache` otherwise.
        cachePolicy: new CachePolicy(this, "AssetServerCache", {
          minTtl: Duration.seconds(0),
          defaultTtl: Duration.seconds(0),
          maxTtl: Duration.days(365),
          cookieBehavior: CacheCookieBehavior.none(),
          headerBehavior: CacheHeaderBehavior.none(),
          queryStringBehavior: CacheQueryStringBehavior.all(),
          enableAcceptEncodingGzip: true,
          enableAcceptEncodingBrotli: true,
        }),
        responseHeadersPolicy: props.responseHeadersPolicy,
        functionAssociations: [viewerHost],
      });
    }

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
    // S3 sends no Cache-Control, which leaves browsers to guess how long a file stays fresh. A
    // file can change under the same name, so browsers revalidate it on every use.
    const staticCacheControl = {
      eventType: FunctionEventType.VIEWER_RESPONSE,
      function: new CloudfrontFunction(this, "StaticCacheControl", {
        runtime: FunctionRuntime.JS_2_0,
        code: FunctionCode.fromInline(`function handler(event) {
  var headers = event.response.headers;
  if (!headers['cache-control']) {
    headers['cache-control'] = { value: '${staticCacheControlValue}' };
  }
  return event.response;
}`),
      }),
    };
    const patterns = pathPatterns({ directory: props.directory });
    for (const pattern of patterns) {
      this.distribution.addBehavior(pattern, props.s3Origin, {
        viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: AllowedMethods.ALLOW_GET_HEAD_OPTIONS,
        originRequestPolicy: OriginRequestPolicy.USER_AGENT_REFERER_HEADERS,
        cachePolicy: CachePolicy.CACHING_OPTIMIZED,
        responseHeadersPolicy: props.props.responseHeadersPolicy,
        functionAssociations: [staticCacheControl],
      });
    }
    // The handler switches to the new build only after the assets are uploaded, and files of
    // older builds are deleted only after the handler and the distribution are updated. Only the
    // S3 paths are invalidated: the asset server's fingerprinted modules never go stale, and
    // evicting them would make the next visitors compile every module again.
    const invalidationPaths = staticInvalidationPaths({
      patterns,
      assetServerPath: props.props.assetServerPath,
    });
    const assets = new StagedBucketDeployment(this, "AssetDeployment", {
      destinationBucket: this.assetsBucket,
      sources: [{ directory: props.directory }],
      distribution: invalidationPaths.length === 0 ? undefined : this.distribution,
      invalidationPaths: invalidationPaths.length === 0 ? undefined : invalidationPaths,
      memoryLimit: 1024,
    });
    this.handler.node.addDependency(assets.upload);
    assets.finalizeAfter(this.handler, this.distribution);
  }
}

function bundleEntry(props: {
  readonly entry: string;
  readonly kind: "node" | "bun";
  readonly bundler: "bun" | "esbuild";
  readonly buildArgs?: Array<string>;
  readonly include?: Array<string>;
}): Code {
  if (props.bundler === "esbuild" && props.kind !== "node") {
    throw new Error('The esbuild bundler can only build for the "node" runtime.');
  }
  const outputDir = join(dirname(resolve(props.entry)), ".remix-on-lambda", outputName(props));
  return Code.fromCustomCommand(outputDir, [
    props.bundler === "esbuild" ? "node" : "bun",
    bundleScript(),
    "--bundler",
    props.bundler,
    "--entry",
    resolve(props.entry),
    "--outdir",
    outputDir,
    "--target",
    props.kind === "bun" ? "bun" : "node",
    ...(props.include ?? []).flatMap((path) => ["--include", path]),
    ...(props.buildArgs == null || props.buildArgs.length === 0 ? [] : ["--", ...props.buildArgs]),
  ]);
}

/**
 * One directory per bundle. CDK reads the output after synth has built every construct, so
 * constructs that share a directory would all get the bundle that was written last.
 */
function outputName(props: {
  readonly entry: string;
  readonly kind: "node" | "bun";
  readonly bundler: "bun" | "esbuild";
  readonly buildArgs?: Array<string>;
  readonly include?: Array<string>;
}): string {
  const hash = createHash("sha256")
    .update(JSON.stringify([resolve(props.entry), props.bundler, props.buildArgs, props.include]))
    .digest("hex")
    .slice(0, 12);
  return `${props.kind}-${hash}`;
}

/** `bundle.js` next to the built package, `bundle.ts` when running from the sources. */
function bundleScript(): string {
  const built = fileURLToPath(new URL("./bundle.js", import.meta.url));
  return existsSync(built) ? built : fileURLToPath(new URL("./bundle.ts", import.meta.url));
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

/** CloudFront only accepts certificates from `us-east-1`. */
function domainCertificate(props: {
  readonly scope: Construct;
  readonly certificate: ICertificate | string;
}): ICertificate {
  if (typeof props.certificate !== "string") return props.certificate;
  if (!Token.isUnresolved(props.certificate) && props.certificate.split(":")[3] !== "us-east-1") {
    throw new Error(`CloudFront needs a certificate in us-east-1, got ${props.certificate}.`);
  }
  return Certificate.fromCertificateArn(props.scope, "Certificate", props.certificate);
}

function originFromDomainNames(domainNames: Array<string> | undefined): string | undefined {
  const first = domainNames?.[0];
  if (first == null || Token.isUnresolved(first)) return undefined;
  return `https://${first}`;
}

/** One CloudFront path pattern per top-level entry: `/dir/*` for directories, `/file` for files. */
/**
 * CloudFront accepts at most 15 wildcard paths in progress per distribution, so a directory with
 * more top-level directories than that falls back to invalidating everything.
 */
function staticInvalidationPaths(props: {
  readonly patterns: Array<string>;
  readonly assetServerPath: string | undefined;
}): Array<string> {
  const paths = props.patterns.filter((pattern) => pattern !== props.assetServerPath);
  const wildcards = paths.filter((path) => path.endsWith("*")).length;
  return wildcards > maxWildcardInvalidations ? ["/*"] : paths;
}

function pathPatterns(props: { readonly directory: string }): Array<string> {
  return readdirSync(props.directory)
    .sort()
    .map((name) =>
      statSync(join(props.directory, name)).isDirectory() ? `/${name}/*` : `/${name}`,
    );
}
