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
  let posting = false;

  return () => {
    const { action, csrfToken, name, maxLength } = handle.props;
    return (
      // `run()` submits the form as a client navigation and reconciles the new page into this one,
      // so the input keeps its value unless the form resets itself after a successful post.
      <form
        method="post"
        action={action}
        mix={on("rmx:navigation", async (event, signal) => {
          const form = event.currentTarget;
          posting = true;
          void handle.update();
          let posted = true;
          try {
            await event.finished;
          } catch {
            posted = false;
          }
          if (signal.aborted) return;
          posting = false;
          if (posted) {
            form.reset();
            length = 0;
          }
          void handle.update();
        })}
      >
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
        <button type="submit" disabled={posting}>
          {posting ? "Posting…" : "Post"}
        </button>{" "}
        <small>
          {length}/{maxLength}
        </small>
      </form>
    );
  };
}
