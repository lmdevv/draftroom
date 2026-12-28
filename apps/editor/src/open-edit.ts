/** Saves and closes windows that keep their changes until they close. */
type SaveOpenEdit = () => void;

/** What an open edit belongs to: a token to the whole file, a text to its page. */
type OpenEditScope = "file" | "page";

const openEdits = new Map<SaveOpenEdit, OpenEditScope>();

/** Register an open window or inline editor. Returns how to take it back. */
export function holdOpenEdit(save: SaveOpenEdit, scope: OpenEditScope = "file"): () => void {
  openEdits.set(save, scope);

  return () => {
    openEdits.delete(save);
  };
}

/** Save what open windows hold, before their file goes away. */
export function saveOpenEdit(): void {
  const pending = [...openEdits.keys()];
  openEdits.clear();

  for (const save of pending) save();
}

/** Save what belongs to the open page, before another page is shown. */
export function saveOpenPageEdit(): void {
  for (const [save, scope] of openEdits) {
    if (scope !== "page") continue;
    openEdits.delete(save);
    save();
  }
}
