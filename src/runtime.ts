import { asHttpV2Handler, asResponseStreamHandler } from "@beesolve/lambda-fetch-api";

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

export type BufferedHandler = ReturnType<typeof asHttpV2Handler>;
export type StreamingHandler = ReturnType<typeof asResponseStreamHandler>;

/**
 * Turns a Remix router (or any Fetch API handler) into a Lambda handler for Function URL
 * (payload format 2.0) events. Inside the router, `getAwsEvent()` and `getAwsContext()` return the
 * Lambda event and context of the current invocation.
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
  const fetch = (request: Request): Promise<Response> => router.fetch(request);
  if (options?.streaming === true) return asResponseStreamHandler(fetch);
  return asHttpV2Handler(fetch);
}
