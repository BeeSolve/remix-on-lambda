import { createHandler } from "../../src/runtime";

export const handler = createHandler({
  fetch: async () => new Response("ok"),
});
