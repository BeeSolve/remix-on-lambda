import { getAwsV2Event } from "remix-on-lambda/runtime";
import type { Handle, RemixNode } from "remix/component";
import { render } from "remix/middleware/render";
import { createController, createRouter } from "remix/router";
import type { RouterContext } from "remix/router";

import { routes } from "./routes.ts";

function Document(handle: Handle<{ title: string; children?: RemixNode }>) {
  return () => (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <title>{handle.props.title}</title>
      </head>
      <body>{handle.props.children}</body>
    </html>
  );
}

function HomePage(handle: Handle<{ runtime: string }>) {
  return () => (
    <Document title="Remix on Lambda">
      <main>
        <h1>Remix 3 on Lambda</h1>
        <p>Rendered by {handle.props.runtime}.</p>
        <a href={routes.albums.show.href({ albumId: "thriller" })}>Thriller</a>
      </main>
    </Document>
  );
}

function AlbumPage(handle: Handle<{ id: string }>) {
  return () => (
    <Document title={`Album ${handle.props.id}`}>
      <main>
        <h1>{handle.props.id}</h1>
      </main>
    </Document>
  );
}

export const router = createRouter({ middleware: [render()] });

const controller = createController(routes, {
  actions: {
    home(context) {
      return context.render(<HomePage runtime={runtimeName()} />);
    },
    health() {
      return Response.json({ ok: true, runtime: runtimeName() });
    },
    context() {
      return Response.json({ requestContext: getAwsV2Event().requestContext });
    },
    large() {
      // About 7 MB, more than a buffered Lambda response can carry.
      return new Response("x".repeat(7 * 1024 * 1024), {
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    },
  },
});

const albumsController = createController(routes.albums, {
  actions: {
    show(context) {
      return context.render(<AlbumPage id={context.params.albumId} />);
    },
  },
});

function runtimeName(): string {
  const bunVersion = process.versions["bun"];
  return bunVersion != null ? `Bun ${bunVersion}` : `Node.js ${process.versions.node}`;
}

export type AppContext = RouterContext<typeof router>;

declare module "remix" {
  interface RouterTypes {
    context: AppContext;
  }
}

router.map(routes, controller);
router.map(routes.albums, albumsController);
