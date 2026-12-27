/** Saves and closes windows that keep their changes until they close. */
type SaveOpenEdit = () => void;

const openEdits = new Set<SaveOpenEdit>();

/** Register an open window or inline editor. Returns how to take it back. */
export function holdOpenEdit(save: SaveOpenEdit): () => void {
  openEdits.add(save);

  return () => {
    openEdits.delete(save);
  };
}

/** Save what open windows hold, before their file goes away. */
export function saveOpenEdit(): void {
  const pending = [...openEdits];
  openEdits.clear();

  for (const save of pending) save();
}
