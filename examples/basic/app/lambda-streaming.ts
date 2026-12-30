import { createHandler } from "remix-on-lambda/runtime";

import { router } from "./router.tsx";

export const handler = createHandler(router, { streaming: true });
