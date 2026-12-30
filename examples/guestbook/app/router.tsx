import type { ScriptEntry } from "remix/assets";
import type { Handle, RemixNode } from "remix/component";
import { ImportMap } from "remix/component/server";
import { createCookie } from "remix/cookie";
import { csrf, getCsrfToken } from "remix/middleware/csrf";
import { formData } from "remix/middleware/form-data";
import { render } from "remix/middleware/render";
import { session } from "remix/middleware/session";
import { redirect } from "remix/response/redirect";
import { createController, createRouter } from "remix/router";
import type { RouterContext } from "remix/router";
import { createCookieSessionStorage } from "remix/session-storage/cookie";

import { assets, getScriptEntry } from "./assets.ts";
import { addEntry, listEntries } from "./entries.ts";
import type { Entry } from "./entries.ts";
import { requireEnv } from "./environment.ts";
import { routes } from "./routes.ts";
import { EntryForm } from "./ui/entry-form.ts";

const sessionCookie = createCookie("__session", {
  secrets: [requireEnv({ name: "SESSION_SECRET" })],
  httpOnly: true,
  // CloudFront serves the app over HTTPS only, so the cookie never needs to travel over HTTP.
  secure: true,
  sameSite: "lax",
  maxAge: 60 * 60 * 24 * 7,
});

export const router = createRouter({
  middleware: [
    formData(),
    session(sessionCookie, createCookieSessionStorage()),
    csrf(),
    render({ assets }),
  ],
});

export type AppContext = RouterContext<typeof router>;

declare module "remix" {
  interface RouterTypes {
    context: AppContext;
  }
}

function Document(
  handle: Handle<{ title: string; scriptEntry: ScriptEntry; children?: RemixNode }>,
) {
  return () => {
    const { href, importMap, preloads } = handle.props.scriptEntry;
    return (
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <title>{handle.props.title}</title>
          <link rel="stylesheet" href="/app.css" />
          <ImportMap value={importMap} />
          {preloads.map((preload) => (
            <link rel="modulepreload" href={preload} />
          ))}
          <script type="module" src={href}></script>
        </head>
        <body>{handle.props.children}</body>
      </html>
    );
  };
}

function CsrfField(handle: Handle<{ token: string }>) {
  return () => <input type="hidden" name="_csrf" value={handle.props.token} />;
}

interface HomePageProps {
  readonly scriptEntry: ScriptEntry;
  readonly name: string | undefined;
  readonly message: string | undefined;
  readonly entries: Array<Entry>;
  readonly csrfToken: string;
}

function HomePage(handle: Handle<HomePageProps>) {
  return () => {
    const { scriptEntry, name, message, entries, csrfToken } = handle.props;
    return (
      <Document title="Guestbook" scriptEntry={scriptEntry}>
        <main>
          <h1>Guestbook</h1>
          {message != null && <p class="flash">{message}</p>}
          {name == null ? (
            <form method="post" action={routes.signIn.href()}>
              <CsrfField token={csrfToken} />
              <label>
                Your name <input name="name" maxLength={40} required />
              </label>
              <button type="submit">Continue</button>
            </form>
          ) : (
            <>
              <EntryForm
                action={routes.entries.create.href()}
                csrfToken={csrfToken}
                name={name}
                maxLength={280}
              />
              <form method="post" action={routes.signOut.href()}>
                <CsrfField token={csrfToken} />
                <button type="submit">Not {name}? Sign out</button>
              </form>
            </>
          )}
          <ul>
            {entries.map((entry) => (
              <li>
                <strong>{entry.author}</strong>: {entry.text}
              </li>
            ))}
          </ul>
        </main>
      </Document>
    );
  };
}

const controller = createController(routes, {
  actions: {
    async assets(context) {
      return (await assets.fetch(context.request)) ?? new Response("Not Found", { status: 404 });
    },
    async home(context) {
      const name = context.session.get("name");
      const message = context.session.get("message");
      return context.render(
        <HomePage
          scriptEntry={await getScriptEntry()}
          name={typeof name === "string" ? name : undefined}
          message={typeof message === "string" ? message : undefined}
          entries={await listEntries()}
          csrfToken={getCsrfToken(context)}
        />,
      );
    },
    signIn(context) {
      const name = formText({ value: context.formData.get("name"), maxLength: 40 });
      if (name === "") {
        context.session.flash("message", "Enter a name.");
        return redirect(routes.home.href(), 303);
      }
      context.session.regenerateId();
      context.session.set("name", name);
      return redirect(routes.home.href(), 303);
    },
    signOut(context) {
      context.session.destroy();
      return redirect(routes.home.href(), 303);
    },
  },
});

const entriesController = createController(routes.entries, {
  actions: {
    async create(context) {
      const author = context.session.get("name");
      const text = formText({ value: context.formData.get("text"), maxLength: 280 });
      if (typeof author !== "string") {
        context.session.flash("message", "Enter your name first.");
      } else if (text === "") {
        context.session.flash("message", "Write a message.");
      } else {
        await addEntry({ author, text });
      }
      return redirect(routes.home.href(), 303);
    },
  },
});

router.map(routes, controller);
router.map(routes.entries, entriesController);

function formText(props: { readonly value: unknown; readonly maxLength: number }): string {
  return typeof props.value === "string" ? props.value.trim().slice(0, props.maxLength) : "";
}
