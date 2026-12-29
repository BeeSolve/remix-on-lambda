import { resolve } from "node:path";

import { App, RemovalPolicy, Stack } from "aws-cdk-lib";
import { AttributeType, BillingMode, Table } from "aws-cdk-lib/aws-dynamodb";
import { Secret } from "aws-cdk-lib/aws-secretsmanager";
import { Remix } from "remix-on-lambda";

const app = new App();
const stack = new Stack(app, "RemixOnLambdaGuestbook", {
  env: { region: process.env.CDK_DEFAULT_REGION, account: process.env.CDK_DEFAULT_ACCOUNT },
});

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
  runtime: process.env.REMIX_RUNTIME === "bun" ? "bun" : "node",
  entry: `${resolve(import.meta.dirname, "../app/lambda")}.ts`,
  assetsDirectory: resolve(import.meta.dirname, "../public"),
  // The Remix asset server compiles these browser modules on request and serves them at /assets/*.
  // It reads the JSX settings (`jsxImportSource`) from tsconfig.json, so that file is needed too.
  include: ["tsconfig.json", "app/routes.ts", "app/ui/public"],
  assetServerPath: "/assets/*",
  remixRuntime: runtimeArn == null ? undefined : { runtimeArn, runtimeAlias: "3.5" },
  lambdaProps: {
    environment: {
      TABLE_NAME: table.tableName,
      // The signing key ends up in the function configuration. For stricter handling, read it from
      // Secrets Manager at init instead.
      SESSION_SECRET: sessionSecret.secretValue.unsafeUnwrap(),
    },
  },
});

table.grant(remix.handler, "dynamodb:PutItem", "dynamodb:Query");
