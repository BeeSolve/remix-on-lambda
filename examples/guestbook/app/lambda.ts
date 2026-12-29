import { createHandler } from "remix-on-lambda/runtime";

import { router } from "./router.tsx";

// The stack sets STREAMING to match the invoke mode of the Function URL.
export const handler =
  process.env.STREAMING === "true"
    ? createHandler(router, { streaming: true })
    : createHandler(router);
