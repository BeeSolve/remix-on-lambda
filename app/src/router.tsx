import type { Handle } from "remix/component";
import { render } from "remix/middleware/render";
import { createController, createRouter } from "remix/router";

import { routes } from "./routes.ts";

function Document(handle: Handle<{ title: string; children?: unknown }>) {
  return () => (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <title>{handle.props.title}</title>
      </head>
      <body>{handle.props.children as never}</body>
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

const controller = createController(routes, {
  actions: {
    home(context) {
      return context.render(<HomePage runtime={runtimeName()} />);
    },
    health() {
      return Response.json({ ok: true, runtime: runtimeName() });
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
  const bun = (globalThis as { Bun?: { version: string } }).Bun;
  return bun != null ? `Bun ${bun.version}` : `Node.js ${process.versions.node}`;
}

export const router = createRouter({ middleware: [render()] });
router.map(routes, controller);
router.map(routes.albums, albumsController);
