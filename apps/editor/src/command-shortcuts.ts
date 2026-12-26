type Key = Pick<KeyboardEvent, "code" | "altKey" | "shiftKey" | "ctrlKey" | "metaKey">;

/** Shortcuts that move around the file. Viewers can use them too. */
const travel = {
  PageDown: "next-page",
  PageUp: "previous-page",
  KeyN: "next-artboard",
  "Shift+KeyN": "previous-artboard",
  "Shift+KeyC": "toggle-comments",
} as const;

/** Shortcuts that open a tool or edit the selection. */
const edits = {
  "Mod+Shift+KeyI": "create-image",
  "Mod+Shift+KeyJ": "create-vector",
  "Mod+Alt+KeyG": "wrap-frame",
  "Mod+Alt+KeyK": "create-component",
  "Mod+Alt+KeyB": "detach-instance",
  "Alt+KeyP": "toggle-absolute",
} as const;

export type TravelCommand = (typeof travel)[keyof typeof travel];

export type EditCommand = (typeof edits)[keyof typeof edits];

/** Name a chord by physical key, because Option and Shift change the character it types. */
function chord(event: Key): string {
  return (
    (event.ctrlKey || event.metaKey ? "Mod+" : "") +
    (event.altKey ? "Alt+" : "") +
    (event.shiftKey ? "Shift+" : "") +
    event.code
  );
}

const travelCommands = new Map<string, TravelCommand>(Object.entries(travel));

const editCommands = new Map<string, EditCommand>(Object.entries(edits));

export function travelShortcut(event: Key): TravelCommand | undefined {
  return travelCommands.get(chord(event));
}

export function editShortcut(event: Key): EditCommand | undefined {
  return editCommands.get(chord(event));
}

/** The item after or before `current`, wrapping at both ends. Without a current item, start at an end. */
export function neighbor<Item>(
  items: readonly Item[],
  current: Item | undefined,
  step: 1 | -1,
): Item | undefined {
  const index = current === undefined ? -1 : items.indexOf(current);

  if (index === -1) return items.at(step === 1 ? 0 : -1);

  return items.at((index + step) % items.length);
}
