type HistoryKey = Pick<KeyboardEvent, "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "key">;

/** Undo and redo keys. Undefined for any other key. */
export function historyStep(event: HistoryKey): "undo" | "redo" | undefined {
  if (event.altKey || !(event.ctrlKey || event.metaKey)) return undefined;
  const key = event.key.toLowerCase();

  if (key === "z") return event.shiftKey ? "redo" : "undo";

  return key === "y" && event.ctrlKey && !event.shiftKey ? "redo" : undefined;
}
