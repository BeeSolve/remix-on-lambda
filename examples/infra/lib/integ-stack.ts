import { resolve } from "node:path";

import { CfnOutput, Stack } from "aws-cdk-lib";
import type { StackProps } from "aws-cdk-lib";
import type { Construct } from "constructs";
import { Remix } from "remix-on-lambda";

export interface IntegStackProps extends StackProps {
  readonly runtime: "node" | "bun";
  readonly bundler: "bun" | "esbuild";
  readonly streaming: boolean;
}

const basic = resolve(import.meta.dirname, "../../basic");

/** The basic example for one combination of bundler, runtime and invoke mode. */
export class IntegStack extends Stack {
  constructor(scope: Construct, id: string, props: IntegStackProps) {
    const { runtime, bundler, streaming, ...stackProps } = props;
    super(scope, id, stackProps);

    const remix = new Remix(this, "Remix", {
      runtime,
      bundler,
      streaming,
      entry: `${resolve(basic, streaming ? "app/lambda-streaming" : "app/lambda")}.ts`,
      assetsDirectory: resolve(basic, "public"),
    });
    new CfnOutput(this, "DistributionUrl", {
      value: `https://${remix.distribution.distributionDomainName}`,
    });
  }
}
