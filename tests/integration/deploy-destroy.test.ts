import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";

import { cdkDeploy, cdkDestroy, outputsFile } from "./helpers";

const runInteg = process.env["RUN_AWS_INTEG"] === "1";
const timestamp = Date.now().toString();
const urls: Record<string, string> = {};

function describeInteg(label: string, body: () => void): void {
  if (runInteg) describe(label, body);
  else describe.skip(`[skipped, set RUN_AWS_INTEG=1] ${label}`, body);
}

if (runInteg) {
  beforeAll(
    () => {
      cdkDeploy({ timestamp });
      const outputs: Record<string, { DistributionUrl: string }> = JSON.parse(
        readFileSync(outputsFile, "utf8"),
      );
      for (const name of ["EsbNode", "BunNode", "BunBun", "NodeStreaming", "BunStreaming"]) {
        const stack = outputs[`RemixOnLambdaInteg-${name}-${timestamp}`];
        if (stack == null) throw new Error(`Stack ${name} has no outputs.`);
        urls[name] = stack.DistributionUrl;
      }
    },
    50 * 60 * 1000,
  );

  afterAll(
    () => {
      cdkDestroy({ timestamp });
    },
    20 * 60 * 1000,
  );
}

function appSuite(props: {
  readonly label: string;
  readonly name: string;
  readonly engine: string;
}) {
  describeInteg(props.label, () => {
    const url = (path: string): string => `${urls[props.name]}${path}`;

    it("renders the home page", async () => {
      const response = await fetch(url("/"));
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toMatch(/text\/html/);
      expect(await response.text()).toContain("Remix 3 on Lambda");
    });

    it("runs on the expected engine", async () => {
      const response = await fetch(url("/health"));
      expect(response.status).toBe(200);
      const body: { ok: boolean; runtime: string } = await response.json();
      expect(body.ok).toBe(true);
      expect(body.runtime).toStartWith(props.engine);
    });

    it("renders a route with a parameter", async () => {
      const response = await fetch(url("/albums/thriller"));
      expect(response.status).toBe(200);
      expect(await response.text()).toContain("thriller");
    });

    it("gives the router access to the Lambda event", async () => {
      const response = await fetch(url("/context"));
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body).toHaveProperty("requestContext");
    });

    it("serves static files from S3 through CloudFront", async () => {
      const css = await fetch(url("/assets/app.css"));
      expect(css.status).toBe(200);
      expect(css.headers.get("content-type")).toMatch(/text\/css/);
      const robots = await fetch(url("/robots.txt"));
      expect(robots.status).toBe(200);
      expect(await robots.text()).toContain("User-agent");
    });

    it("answers unknown paths with 404", async () => {
      const response = await fetch(url("/does-not-exist"));
      expect(response.status).toBe(404);
    });
  });
}

function streamingSuite(props: { readonly label: string; readonly name: string }) {
  describeInteg(props.label, () => {
    it("returns a payload larger than 6 MB", async () => {
      const response = await fetch(`${urls[props.name]}/large`);
      expect(response.status).toBe(200);
      expect((await response.text()).length).toBeGreaterThan(6 * 1024 * 1024);
    });
  });
}

appSuite({ label: "esbuild + Node.js", name: "EsbNode", engine: "Node.js" });
appSuite({ label: "Bun bundler + Node.js", name: "BunNode", engine: "Node.js" });
appSuite({ label: "Bun bundler + Bun", name: "BunBun", engine: "Bun" });
appSuite({ label: "Streaming on Node.js", name: "NodeStreaming", engine: "Node.js" });
appSuite({ label: "Streaming on Bun", name: "BunStreaming", engine: "Bun" });
streamingSuite({ label: "Node.js streaming payload", name: "NodeStreaming" });
streamingSuite({ label: "Bun streaming payload", name: "BunStreaming" });
