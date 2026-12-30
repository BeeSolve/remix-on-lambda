import { get, route } from "remix/routes";

export const routes = route({
  home: get("/"),
  health: get("/health"),
  context: get("/context"),
  large: get("/large"),
  albums: {
    show: get("/albums/:albumId"),
  },
});
