/** Saves and closes a window that keeps its changes until it closes. */
type SaveOpenEdit = () => void;

let current: SaveOpenEdit | undefined;

/** Register the window that is open now. Returns how to take it back. */
export function holdOpenEdit(save: SaveOpenEdit): () => void {
  current = save;

  return () => {
    if (current === save) current = undefined;
  };
}

/** Save what an open window holds, before its file goes away. */
export function saveOpenEdit(): void {
  const save = current;
  current = undefined;
  save?.();
}
