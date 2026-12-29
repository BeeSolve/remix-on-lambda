import { clientEntryId } from "remix-on-lambda/runtime";
import { clientEntry } from "remix/component";

import { EntryForm as EntryFormComponent } from "./public/entry-form.tsx";

/** Hydrated in the browser: the asset server serves `app/ui/public/entry-form.tsx`. */
export const EntryForm = clientEntry(
  clientEntryId("app/ui/public/entry-form.tsx#EntryForm"),
  EntryFormComponent,
);
