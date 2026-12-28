// Read-only local probe: time the handler import and the first request. Usage:
//   node --import remix/node-tsx scripts/probe-import.mjs [event.json]
// Defaults to .work/ev.json (Function URL v2 event for /albums/thriller). Makes no network or AWS calls.
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const event = JSON.parse(readFileSync(resolve(process.argv[2] ?? `${root}/.work/ev.json`), "utf8"));
const t0 = performance.now();
const { handler } = await import(pathToFileURL(`${root}/app/lambda.mjs`).href);
const t1 = performance.now();
const res = await handler(event);
const t2 = performance.now();
console.log(JSON.stringify({ node: process.version, importMs: +(t1 - t0).toFixed(1), firstRequestMs: +(t2 - t1).toFixed(1), status: res.statusCode }));
