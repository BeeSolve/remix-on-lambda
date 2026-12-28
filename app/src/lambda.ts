import { router } from "./router.tsx";

// Minimal Lambda Function URL (payload v2) to Fetch API adapter. Buffered response.
interface FunctionUrlEvent {
  rawPath: string;
  rawQueryString: string;
  headers: Record<string, string>;
  cookies?: string[];
  body?: string;
  isBase64Encoded: boolean;
  requestContext: { http: { method: string }; domainName: string };
}

export async function handler(event: FunctionUrlEvent) {
  const { method } = event.requestContext.http;
  const url = `https://${event.requestContext.domainName}${event.rawPath}${event.rawQueryString ? `?${event.rawQueryString}` : ""}`;
  const headers = new Headers(event.headers);
  if (event.cookies?.length) headers.set("cookie", event.cookies.join("; "));
  const hasBody = method !== "GET" && method !== "HEAD" && event.body != null;
  const body = hasBody
    ? event.isBase64Encoded
      ? Buffer.from(event.body!, "base64")
      : event.body
    : undefined;

  const response = await router.fetch(new Request(url, { method, headers, body }));

  const bytes = Buffer.from(await response.arrayBuffer());
  const responseHeaders: Record<string, string> = {};
  const cookies: string[] = [];
  response.headers.forEach((value, key) => {
    if (key === "set-cookie") cookies.push(value);
    else responseHeaders[key] = value;
  });
  return {
    statusCode: response.status,
    headers: responseHeaders,
    cookies,
    body: bytes.toString("base64"),
    isBase64Encoded: true,
  };
}
