import { resolve } from "node:path";

import { App, RemovalPolicy, Stack } from "aws-cdk-lib";
import { Certificate, CertificateValidation } from "aws-cdk-lib/aws-certificatemanager";
import { AttributeType, BillingMode, Table } from "aws-cdk-lib/aws-dynamodb";
import { HostedZone } from "aws-cdk-lib/aws-route53";
import { Secret } from "aws-cdk-lib/aws-secretsmanager";
import { Remix } from "remix-on-lambda";

// REMIX_RUNTIME=bun selects the Bun runtime, STREAMING=true streams responses, STACK_NAME deploys a copy.
const runtime = process.env.REMIX_RUNTIME === "bun" ? "bun" : "node";
const streaming = process.env.STREAMING === "true";

// DOMAIN_NAME serves the app on a custom domain in the Route 53 zone HOSTED_ZONE_NAME (DOMAIN_NAME by default).
const domainName = process.env.DOMAIN_NAME;
const hostedZoneName = process.env.HOSTED_ZONE_NAME ?? domainName;
const stackName = process.env.STACK_NAME ?? "RemixOnLambdaGuestbook";
const account = process.env.CDK_DEFAULT_ACCOUNT;

const app = new App();
const stack = new Stack(app, stackName, {
  env: { region: process.env.CDK_DEFAULT_REGION, account },
  crossRegionReferences: domainName != null,
});

const domain = domainName == null || hostedZoneName == null ? undefined : customDomain();

const table = new Table(stack, "Entries", {
  partitionKey: { name: "pk", type: AttributeType.STRING },
  sortKey: { name: "sk", type: AttributeType.STRING },
  billingMode: BillingMode.PAY_PER_REQUEST,
  removalPolicy: RemovalPolicy.DESTROY,
});

const sessionSecret = new Secret(stack, "SessionSecret", {
  generateSecretString: { passwordLength: 64, excludePunctuation: true },
});

const runtimeArn = process.env.REMIX_RUNTIME_ARN;

const remix = new Remix(stack, "Remix", {
  runtime,
  streaming,
  entry: `${resolve(import.meta.dirname, "../app/lambda")}.ts`,
  assetsDirectory: resolve(import.meta.dirname, "../public"),
  // The Remix asset server compiles these browser modules on request and serves them at /assets/*.
  // It reads the JSX settings (`jsxImportSource`) from tsconfig.json, so that file is needed too.
  include: ["tsconfig.json", "app/routes.ts", "app/ui/public"],
  assetServerPath: "/assets/*",
  domain,
  remixRuntime: runtimeArn == null ? undefined : { runtimeArn, runtimeAlias: "3.5" },
  lambdaProps: {
    environment: {
      TABLE_NAME: table.tableName,
      STREAMING: String(streaming),
      // The signing key ends up in the function configuration. For stricter handling, read it from
      // Secrets Manager at init instead.
      SESSION_SECRET: sessionSecret.secretValue.unsafeUnwrap(),
    },
  },
});

table.grant(remix.handler, "dynamodb:PutItem", "dynamodb:Query");

/** CloudFront needs the certificate in us-east-1, so it lives in its own stack there. */
function customDomain() {
  if (domainName == null || hostedZoneName == null) throw new Error("DOMAIN_NAME is not set.");
  const certificateStack = new Stack(app, `${stackName}Certificate`, {
    env: { region: "us-east-1", account },
    crossRegionReferences: true,
  });
  const certificate = new Certificate(certificateStack, "Certificate", {
    domainName,
    validation: CertificateValidation.fromDns(
      HostedZone.fromLookup(certificateStack, "Zone", { domainName: hostedZoneName }),
    ),
  });
  const hostedZone = HostedZone.fromLookup(stack, "Zone", { domainName: hostedZoneName });
  return { name: domainName, certificate, hostedZone };
}
