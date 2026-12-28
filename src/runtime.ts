import { asHttpV2Handler, asResponseStreamHandler } from "@beesolve/lambda-fetch-api";
import { protectFetch } from "@beesolve/lambda-function-url-protection/runtime";
import { keptActive, keptActiveStreaming } from "@beesolve/lambda-keep-active/runtime";

export {
  NotInHandlerContextError,
  getAwsContext,
  getAwsEvent,
  getAwsV2Event,
  runWithAwsContext,
} from "@beesolve/lambda-fetch-api";

/**
 * Anything with a Fetch API `fetch` method, such as a Remix router created with `createRouter()`.
 */
export interface Fetchable {
  fetch(request: Request): Promise<Response>;
}

export interface BufferedHandlerOptions {
  /**
   * Return the whole response at once. Use with a Function URL in `BUFFERED` invoke mode.
   * @default false
   */
  readonly streaming?: false;
}

export interface StreamingHandlerOptions {
  /**
   * Stream the response body. Use with a Function URL in `RESPONSE_STREAM` invoke mode.
   */
  readonly streaming: true;
}

type HttpV2Handler = ReturnType<typeof asHttpV2Handler>;
type HttpV2Event = Parameters<HttpV2Handler>[0];
type HttpV2Context = Parameters<HttpV2Handler>[1];
type HttpV2Result = Awaited<ReturnType<HttpV2Handler>>;

/** Returns nothing for a keep-alive ping from `LambdaKeepActive`. */
export type BufferedHandler = (
  event: HttpV2Event,
  context: HttpV2Context,
) => Promise<HttpV2Result> | void;
export type StreamingHandler = ReturnType<
  typeof keptActiveStreaming<
    Parameters<ReturnType<typeof asResponseStreamHandler>>[0],
    Parameters<ReturnType<typeof asResponseStreamHandler>>[1],
    Parameters<ReturnType<typeof asResponseStreamHandler>>[2]
  >
>;

/**
 * Turns a Remix router (or any Fetch API handler) into a Lambda handler for Function URL
 * (payload format 2.0) events. Inside the router, `getAwsEvent()` and `getAwsContext()` return the
 * Lambda event and context of the current invocation.
 *
 * Keep-alive pings from `LambdaKeepActive` return before the router is called.
 *
 * Requests must carry the origin token that the `Remix` construct sets on the CloudFront
 * origin, so the Function URL cannot be called directly. This is fail-closed: without
 * `ORIGIN_TOKEN` in the environment the handler throws at init. Set
 * `REMIX_ON_LAMBDA_CUSTOM_ORIGIN=true` to skip the check when you protect the Function URL another way.
 *
 * ```ts
 * export const handler = createHandler(router);
 * export const handler = createHandler(router, { streaming: true });
 * ```
 */
export function createHandler(router: Fetchable, options?: BufferedHandlerOptions): BufferedHandler;
export function createHandler(
  router: Fetchable,
  options: StreamingHandlerOptions,
): StreamingHandler;
export function createHandler(
  router: Fetchable,
  options?: BufferedHandlerOptions | StreamingHandlerOptions,
): BufferedHandler | StreamingHandler {
  const fetch = protect({ fetch: (request) => router.fetch(request) });
  if (options?.streaming === true) return keptActiveStreaming(asResponseStreamHandler(fetch));
  return keptActive(asHttpV2Handler(fetch));
}

function protect(props: { readonly fetch: (request: Request) => Promise<Response> }) {
  if (process.env.REMIX_ON_LAMBDA_CUSTOM_ORIGIN === "true") return props.fetch;
  return protectFetch(props.fetch);
}
