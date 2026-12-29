import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { Writable } from "node:stream";

import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyStructuredResultV2,
  Context,
} from "aws-lambda";

import type { BufferedHandler } from "../src/runtime";
import {
  NotInHandlerContextError,
  createHandler,
  getAwsContext,
  getAwsV2Event,
} from "../src/runtime";

const lambdaContext: Omit<Context, "done" | "succeed" | "fail"> = {
  callbackWaitsForEmptyEventLoop: false,
  functionName: "app",
  functionVersion: "$LATEST",
  invokedFunctionArn: "arn:aws:lambda:eu-central-1:123456789012:function:app",
  memoryLimitInMB: "1024",
  awsRequestId: "request-1",
  logGroupName: "/aws/lambda/app",
  logStreamName: "stream",
  getRemainingTimeInMillis: () => 30_000,
};

function functionUrlEvent(props: {
  readonly path: string;
  readonly method?: string;
  readonly token?: false;
}) {
  const event: APIGatewayProxyEventV2 = {
    version: "2.0",
    routeKey: "$default",
    rawPath: props.path,
    rawQueryString: "",
    headers: {
      host: "abc.lambda-url.eu-central-1.on.aws",
      ...(props.token === false ? {} : { "x-origin-token": originToken }),
    },
    requestContext: {
      accountId: "anonymous",
      apiId: "abc",
      domainName: "abc.lambda-url.eu-central-1.on.aws",
      domainPrefix: "abc",
      http: {
        method: props.method ?? "GET",
        path: props.path,
        protocol: "HTTP/1.1",
        sourceIp: "127.0.0.1",
        userAgent: "test",
      },
      requestId: "event-1",
      routeKey: "$default",
      stage: "$default",
      time: "",
      timeEpoch: 0,
    },
    isBase64Encoded: false,
  };
  return event;
}

const originToken = "test-origin-token";

const router = {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/context") {
      return Response.json({
        requestId: getAwsV2Event().requestContext.requestId,
        awsRequestId: getAwsContext().awsRequestId,
      });
    }
    return new Response(`<h1>${url.pathname}</h1>`, { headers: { "content-type": "text/html" } });
  },
};

async function respond(props: {
  readonly handler: BufferedHandler;
  readonly event: APIGatewayProxyEventV2;
}): Promise<APIGatewayProxyStructuredResultV2> {
  const result = await props.handler(props.event, lambdaContext);
  if (result === undefined) throw new Error("The handler returned no response.");
  return result;
}

describe("createHandler", () => {
  beforeEach(() => {
    process.env.ORIGIN_TOKEN = originToken;
    delete process.env.REMIX_ON_LAMBDA_CUSTOM_ORIGIN;
  });

  it("rejects requests without the origin token", async () => {
    const handler = createHandler(router);
    const result = await respond({
      handler,
      event: functionUrlEvent({ path: "/albums", token: false }),
    });
    expect(result.statusCode).toBe(403);
  });

  it("fails at init when ORIGIN_TOKEN is missing", () => {
    delete process.env.ORIGIN_TOKEN;
    expect(() => createHandler(router)).toThrow("ORIGIN_TOKEN");
  });

  it("skips the check for a custom origin", async () => {
    delete process.env.ORIGIN_TOKEN;
    process.env.REMIX_ON_LAMBDA_CUSTOM_ORIGIN = "true";
    const handler = createHandler(router);
    const result = await respond({
      handler,
      event: functionUrlEvent({ path: "/albums", token: false }),
    });
    expect(result.statusCode).toBe(200);
  });
  it("returns a buffered Function URL response by default", async () => {
    const handler = createHandler(router);
    const result = await respond({ handler, event: functionUrlEvent({ path: "/albums" }) });
    expect(result.statusCode).toBe(200);
    expect(result.body).toBe("<h1>/albums</h1>");
  });

  it("exposes the Lambda event and context inside the router", async () => {
    const handler = createHandler(router, { streaming: false });
    const result = await respond({ handler, event: functionUrlEvent({ path: "/context" }) });
    expect(JSON.parse(result.body ?? "{}")).toEqual({
      requestId: "event-1",
      awsRequestId: "request-1",
    });
  });

  it("ignores keep-alive pings without calling the router", async () => {
    const calls: Array<string> = [];
    const handler = createHandler({
      fetch: async (request) => {
        calls.push(request.url);
        return new Response("ok");
      },
    });
    const ping = Object.assign(functionUrlEvent({ path: "/" }), { $$keepActivePing$$: true });
    expect(await handler(ping, lambdaContext)).toBeUndefined();
    expect(calls).toEqual([]);
  });

  it("rebuilds request.url from the viewer host header", async () => {
    const urls: Array<string> = [];
    const handler = createHandler({
      fetch: async (request) => {
        urls.push(`${request.method} ${request.url} ${await request.text()}`);
        return new Response("ok");
      },
    });
    const event = functionUrlEvent({ path: "/entries", method: "POST" });
    event.headers["x-viewer-host"] = "d111.cloudfront.net";
    event.body = "text=hello";
    await respond({ handler, event });
    expect(urls).toEqual(["POST https://d111.cloudfront.net/entries text=hello"]);
  });

  it("ignores a malformed viewer host header", async () => {
    const urls: Array<string> = [];
    const handler = createHandler({
      fetch: async (request) => {
        urls.push(request.url);
        return new Response("ok");
      },
    });
    const event = functionUrlEvent({ path: "/" });
    event.headers["x-viewer-host"] = "evil.example/path?x=1";
    await respond({ handler, event });
    expect(urls[0]).toStartWith("https://abc.lambda-url.eu-central-1.on.aws/");
  });

  it("does not trust the viewer host without the origin token", async () => {
    process.env.REMIX_ON_LAMBDA_CUSTOM_ORIGIN = "true";
    const urls: Array<string> = [];
    const handler = createHandler({
      fetch: async (request) => {
        urls.push(request.url);
        return new Response("ok");
      },
    });
    const event = functionUrlEvent({ path: "/", token: false });
    event.headers["x-viewer-host"] = "evil.example.com";
    await respond({ handler, event });
    expect(urls[0]).toStartWith("https://abc.lambda-url.eu-central-1.on.aws/");
  });

  it("lets an explicit ORIGIN win over the viewer host", async () => {
    process.env.ORIGIN = "https://example.com";
    try {
      const urls: Array<string> = [];
      const handler = createHandler({
        fetch: async (request) => {
          urls.push(request.url);
          return new Response("ok");
        },
      });
      const event = functionUrlEvent({ path: "/x" });
      event.headers["x-viewer-host"] = "d111.cloudfront.net";
      await respond({ handler, event });
      expect(urls).toEqual(["https://example.com/x"]);
    } finally {
      delete process.env.ORIGIN;
    }
  });

  it("throws outside of an invocation", () => {
    expect(() => getAwsContext()).toThrow(NotInHandlerContextError);
  });
});

describe("createHandler with streaming", () => {
  const noop = () => undefined;
  const streamingContext: Context = Object.assign({}, lambdaContext, {
    ["done"]: noop,
    ["fail"]: noop,
    ["succeed"]: noop,
  });
  const original = (globalThis as { awslambda?: unknown }).awslambda;

  beforeEach(() => {
    process.env.ORIGIN_TOKEN = originToken;
  });

  afterEach(() => {
    Object.assign(globalThis, { awslambda: original });
  });

  it("writes metadata and the body to the response stream", async () => {
    const chunks: Array<string> = [];
    let metadata: unknown;
    Object.assign(globalThis, {
      awslambda: {
        streamifyResponse: <T>(handler: T): T => handler,
        HttpResponseStream: {
          from(stream: unknown, meta: unknown) {
            metadata = meta;
            return stream;
          },
        },
      },
    });
    const stream = Object.assign(
      new Writable({
        write(chunk: Uint8Array, _encoding, done) {
          chunks.push(new TextDecoder().decode(chunk));
          done();
        },
        final(done) {
          chunks.push("<end>");
          done();
        },
      }),
      { setContentType: (_type: string) => undefined },
    );
    const handler = createHandler(router, { streaming: true });
    await handler(functionUrlEvent({ path: "/albums" }), stream, streamingContext);
    expect(metadata).toMatchObject({ statusCode: 200 });
    expect(chunks.join("")).toContain("<h1>/albums</h1>");
    expect(chunks.at(-1)).toBe("<end>");
  });
});
