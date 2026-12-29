import { get, post, route } from "remix/routes";

export const routes = route({
  home: get("/"),
  signIn: post("/sign-in"),
  signOut: post("/sign-out"),
  entries: {
    create: post("/entries"),
  },
});
