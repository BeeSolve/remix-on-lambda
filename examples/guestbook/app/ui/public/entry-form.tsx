import { on } from "remix/component";
import type { Handle } from "remix/component";

export interface EntryFormProps {
  readonly action: string;
  readonly csrfToken: string;
  readonly name: string;
  readonly maxLength: number;
}

/**
 * Browser module. The server marks it as a client entry in `app/ui/entry-form.ts`, so this file stays
 * free of server-only imports and the asset server can compile it for the browser.
 */
export function EntryForm(handle: Handle<EntryFormProps>) {
  let length = 0;

  return () => {
    const { action, csrfToken, name, maxLength } = handle.props;
    return (
      <form method="post" action={action}>
        <input type="hidden" name="_csrf" value={csrfToken} />
        <label>
          Message from {name}{" "}
          <input
            name="text"
            maxLength={maxLength}
            required
            mix={on("input", (event) => {
              length = event.currentTarget.value.length;
              void handle.update();
            })}
          />
        </label>{" "}
        <button type="submit">Sign</button>{" "}
        <small>
          {length}/{maxLength}
        </small>
      </form>
    );
  };
}
