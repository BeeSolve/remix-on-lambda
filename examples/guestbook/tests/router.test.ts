import { beforeAll, describe, expect, it, mock } from "bun:test";

import type { Entry } from "../app/entries.ts";

const entries: Array<Entry> = [];

mock.module("../app/entries.ts", () => ({
  listEntries: async () => [...entries].reverse(),
  addEntry: async (props: { author: string; text: string }) => {
    entries.push({ ...props, createdAt: new Date().toISOString() });
  },
}));

process.env.SESSION_SECRET = "test-session-secret-test-session-secret";
process.env.TABLE_NAME = "unused";

const origin = "https://d111.cloudfront.net";

let fetchApp: (request: Request) => Promise<Response>;

beforeAll(async () => {
  const { router } = await import("../app/router.tsx");
  fetchApp = (request) => router.fetch(request);
});

interface Client {
  get(path: string): Promise<{ response: Response; html: string }>;
  post(props: { path: string; fields: Record<string, string>; origin?: string }): Promise<Response>;
}

function client(): Client {
  let cookie = "";
  const remember = (response: Response) => {
    const setCookie = response.headers.get("set-cookie");
    if (setCookie != null) cookie = setCookie.split(";")[0] ?? cookie;
  };
  return {
    async get(path) {
      const response = await fetchApp(new Request(`${origin}${path}`, { headers: { cookie } }));
      remember(response);
      return { response, html: await response.text() };
    },
    async post(props) {
      const response = await fetchApp(
        new Request(`${origin}${props.path}`, {
          method: "POST",
          headers: {
            cookie,
            origin: props.origin ?? origin,
            "content-type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams(props.fields),
        }),
      );
      remember(response);
      return response;
    },
  };
}

function csrfToken(html: string): string {
  const match = /name="_csrf" value="([^"]+)"/.exec(html);
  if (match?.[1] == null) throw new Error("No CSRF token in the page.");
  return match[1];
}

describe("guestbook", () => {
  it("asks for a name first", async () => {
    const { response, html } = await client().get("/");
    expect(response.status).toBe(200);
    expect(html).toContain("Your name");
  });

  it("loads the browser runtime and hydrates the entry form", async () => {
    const visitor = client();
    const first = await visitor.get("/");
    await visitor.post({ path: "/sign-in", fields: { _csrf: csrfToken(first.html), name: "Ada" } });
    const { html } = await visitor.get("/");

    expect(html).toContain('type="importmap"');
    const script = /<script type="module" src="(\/assets\/app\/ui\/public\/entry\.@[^"]+)"/.exec(
      html,
    );
    const component = /"moduleUrl":"(\/assets\/app\/ui\/public\/entry-form\.@[^"]+)"/.exec(html);
    expect(script?.[1]).toBeDefined();
    expect(component?.[1]).toBeDefined();
    expect(html).toContain("<small>0/280</small>");

    for (const url of [script?.[1], component?.[1]]) {
      const asset = await fetchApp(new Request(`${origin}${url}`));
      expect(asset.status).toBe(200);
      expect(asset.headers.get("content-type")).toContain("javascript");
      expect(asset.headers.get("cache-control")).toContain("immutable");
    }
  });

  it("signs in, stores an entry and shows it", async () => {
    const visitor = client();
    const first = await visitor.get("/");
    const signedIn = await visitor.post({
      path: "/sign-in",
      fields: { _csrf: csrfToken(first.html), name: "Ada" },
    });
    expect(signedIn.status).toBe(303);

    const second = await visitor.get("/");
    expect(second.html).toContain("Message from Ada");
    const created = await visitor.post({
      path: "/entries",
      fields: { _csrf: csrfToken(second.html), text: "Hello <b>world</b>" },
    });
    expect(created.status).toBe(303);

    const third = await visitor.get("/");
    expect(third.html).toContain("<strong>Ada</strong>");
    expect(third.html).toContain("Hello &lt;b&gt;world&lt;/b&gt;");
  });

  it("rejects a post without a CSRF token", async () => {
    const visitor = client();
    await visitor.get("/");
    const response = await visitor.post({ path: "/sign-in", fields: { name: "Mallory" } });
    expect(response.status).toBe(403);
  });

  it("rejects a post from another origin", async () => {
    const visitor = client();
    const page = await visitor.get("/");
    const response = await visitor.post({
      path: "/sign-in",
      fields: { _csrf: csrfToken(page.html), name: "Mallory" },
      origin: "https://evil.example.com",
    });
    expect(response.status).toBe(403);
  });

  it("sets the session cookie only for HTTPS and hides it from scripts", async () => {
    const visitor = client();
    const first = await visitor.get("/");
    const signedIn = await visitor.post({
      path: "/sign-in",
      fields: { _csrf: csrfToken(first.html), name: "Ada" },
    });
    const setCookie = signedIn.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("Secure");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
  });

  it("forgets the name after sign out", async () => {
    const visitor = client();
    const first = await visitor.get("/");
    await visitor.post({
      path: "/sign-in",
      fields: { _csrf: csrfToken(first.html), name: "Grace" },
    });
    const page = await visitor.get("/");
    await visitor.post({ path: "/sign-out", fields: { _csrf: csrfToken(page.html) } });
    const after = await visitor.get("/");
    expect(after.html).toContain("Your name");
  });
});
