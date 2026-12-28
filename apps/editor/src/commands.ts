import type { LayerOrder } from "@draftroom/core";
import type { Arrangement } from "./arrange.ts";

/** Order of the sections in the shortcut list. */
export const commandGroups = [
  "Tools",
  "Navigation",
  "Panels",
  "Zoom",
  "View",
  "Selection",
  "Edit",
  "Arrange",
  "Alignment",
  "Layout",
  "Design",
  "Text",
  "Export",
] as const;

type Entry = {
  readonly id: string;
  readonly label: string;
  readonly group: (typeof commandGroups)[number];
  /**
   * Chords that run the command. The first is shown to the user.
   *
   * Modifiers come in the order Mod, Alt, Shift. `Mod` accepts Control or Command, while `Ctrl` and
   * `Meta` accept only that key. `KeyN` names a physical key, which survives Option and Shift
   * changing the character. `n` names the character, which follows the keyboard layout.
   */
  readonly keys: readonly string[];
  /** Chord to show on a Mac when it differs from the first one. */
  readonly mac?: string;
  /** Never changes the document, so viewers can use it too. */
  readonly view?: true;
  /** Holding the key runs it again. */
  readonly repeat?: true;
  /**
   * Keep the browser from using the chord while the command is unavailable: always, or only while
   * something is selected.
   */
  readonly reserve?: true | "selection";
};

/** Everything the menus, the shortcut list and the keyboard can run. */
export const commands = [
  { id: "tool-select", label: "Select", group: "Tools", keys: ["v", "Shift+v"], view: true },
  { id: "tool-hand", label: "Hand", group: "Tools", keys: ["h", "Shift+h"], view: true },
  { id: "tool-frame", label: "Frame", group: "Tools", keys: ["f"] },
  { id: "tool-rectangle", label: "Rectangle", group: "Tools", keys: ["r", "Shift+r"] },
  { id: "tool-ellipse", label: "Ellipse", group: "Tools", keys: ["o", "Shift+o"] },
  { id: "tool-pen", label: "Pen", group: "Tools", keys: ["p", "Shift+p"] },
  { id: "tool-text", label: "Text", group: "Tools", keys: ["t", "Shift+t"] },
  { id: "tool-comment", label: "Comment", group: "Tools", keys: ["c"], view: true },
  { id: "eyedropper", label: "Eyedropper", group: "Tools", keys: ["KeyI"], view: true },
  { id: "shaders", label: "Shaders", group: "Tools", keys: ["s"] },
  { id: "create-image", label: "Create image", group: "Tools", keys: ["Mod+Shift+KeyI"] },
  { id: "create-vector", label: "Create SVG", group: "Tools", keys: ["Mod+Shift+KeyJ"] },
  { id: "place-image", label: "Place image", group: "Tools", keys: ["Mod+Shift+KeyK"] },

  {
    id: "dashboard",
    label: "My files",
    group: "Navigation",
    keys: ["Mod+Shift+KeyD"],
    view: true,
  },
  {
    id: "open-in-desktop",
    label: "Open in desktop app",
    group: "Navigation",
    keys: [],
    view: true,
  },
  {
    id: "open-links-in-desktop",
    label: "Open links in desktop app",
    group: "Navigation",
    keys: [],
    view: true,
  },
  { id: "duplicate-file", label: "Duplicate file", group: "Navigation", keys: [] },
  { id: "set-cover", label: "Set as file thumbnail", group: "Navigation", keys: [] },
  {
    id: "next-page",
    label: "Next page",
    group: "Navigation",
    keys: ["PageDown"],
    view: true,
    reserve: true,
  },
  {
    id: "previous-page",
    label: "Previous page",
    group: "Navigation",
    keys: ["PageUp"],
    view: true,
    reserve: true,
  },
  { id: "next-artboard", label: "Next artboard", group: "Navigation", keys: ["KeyN"], view: true },
  {
    id: "previous-artboard",
    label: "Previous artboard",
    group: "Navigation",
    keys: ["Shift+KeyN"],
    view: true,
  },
  { id: "cursor-chat", label: "Cursor chat", group: "Navigation", keys: ["/"], view: true },

  { id: "tab-design", label: "Design", group: "Panels", keys: ["Alt+Digit1"], view: true },
  { id: "tab-components", label: "Components", group: "Panels", keys: ["Alt+Digit2"], view: true },
  { id: "tab-theme", label: "Theme", group: "Panels", keys: ["Alt+Digit3"], view: true },
  { id: "collapse-all", label: "Collapse all", group: "Panels", keys: ["Alt+KeyL"], view: true },
  {
    id: "hide-interface",
    label: "Hide interface",
    group: "Panels",
    keys: ["Period", "Mod+Period"],
    view: true,
  },
  {
    id: "minimize-interface",
    label: "Minimize interface",
    group: "Panels",
    keys: ["Shift+Period", "Shift+Backslash"],
    view: true,
  },
  {
    id: "shortcuts",
    label: "Keyboard shortcuts",
    group: "Panels",
    keys: ["Mod+Shift+?", "Mod+Shift+Slash"],
    mac: "Ctrl+Shift+?",
    view: true,
  },

  {
    id: "zoom-in",
    label: "Zoom in",
    group: "Zoom",
    keys: ["=", "+", "Shift+=", "Shift++", "Mod+=", "Mod++", "Mod+Shift+=", "Mod+Shift++"],
    view: true,
    repeat: true,
  },
  {
    id: "zoom-out",
    label: "Zoom out",
    group: "Zoom",
    keys: ["-", "Shift+-", "Mod+-", "Mod+Shift+-"],
    view: true,
    repeat: true,
  },
  {
    id: "zoom-actual",
    label: "Zoom to 100%",
    group: "Zoom",
    keys: ["Shift+Digit0", "Mod+Digit0"],
    view: true,
  },
  { id: "zoom-fit", label: "Zoom to fit", group: "Zoom", keys: ["Shift+Digit1"], view: true },
  {
    id: "zoom-selection",
    label: "Zoom to selection",
    group: "Zoom",
    keys: ["Shift+Digit2"],
    view: true,
  },
  {
    id: "zoom-centers-selection",
    label: "Zoom centers selection",
    group: "Zoom",
    keys: [],
    view: true,
  },
  {
    id: "zoom-number-keys",
    label: "Zoom using number keys",
    group: "Zoom",
    keys: [],
    view: true,
  },
  { id: "invert-zoom", label: "Invert zoom direction", group: "Zoom", keys: [], view: true },
  { id: "wheel-zoom", label: "Scroll wheel zooms", group: "Zoom", keys: [], view: true },
  { id: "right-click-pan", label: "Right-click to pan", group: "Zoom", keys: [], view: true },

  {
    id: "pixel-grid",
    label: "Show pixel grid",
    group: "View",
    keys: ["Shift+Quote", "Mod+Quote", "Shift+'", "Mod+'"],
    view: true,
  },
  {
    id: "snap-pixels",
    label: "Snap to pixels",
    group: "View",
    keys: ["Mod+Shift+Quote", "Mod+Shift+'"],
  },
  { id: "layout-guides", label: "Layout guides", group: "View", keys: ["Shift+KeyG"], view: true },
  {
    id: "multiplayer-cursors",
    label: "Multiplayer cursors",
    group: "View",
    keys: ["Shift+KeyM"],
    view: true,
  },
  { id: "show-comments", label: "Show comments", group: "View", keys: ["Shift+KeyC"], view: true },
  {
    id: "reduce-agent-motion",
    label: "Reduce agent animations",
    group: "View",
    keys: [],
    view: true,
  },

  { id: "select-all", label: "Select all", group: "Selection", keys: ["Mod+a"], view: true },
  {
    id: "select-others",
    label: "Invert selection",
    group: "Selection",
    keys: ["Mod+Shift+a"],
    view: true,
  },
  {
    id: "select-parent",
    label: "Select parent",
    group: "Selection",
    keys: ["Escape", "\\", "Shift+Enter"],
    view: true,
    repeat: true,
  },
  {
    id: "select-children",
    label: "Select children",
    group: "Selection",
    keys: ["Enter"],
    view: true,
    repeat: true,
  },
  {
    id: "select-next",
    label: "Select next sibling",
    group: "Selection",
    keys: ["Tab"],
    view: true,
    repeat: true,
  },
  {
    id: "select-previous",
    label: "Select previous sibling",
    group: "Selection",
    keys: ["Shift+Tab"],
    view: true,
    repeat: true,
  },
  {
    id: "clear-selection",
    label: "Clear selection",
    group: "Selection",
    keys: ["Shift+Escape", "Mod+Escape", "Mod+Shift+Escape"],
    view: true,
  },
  { id: "deep-selection", label: "Use deep selection", group: "Selection", keys: [], view: true },

  { id: "undo", label: "Undo", group: "Edit", keys: ["Mod+z"], repeat: true, reserve: true },
  {
    id: "redo",
    label: "Redo",
    group: "Edit",
    keys: ["Mod+Shift+z", "Mod+y", "Mod+Shift+y"],
    repeat: true,
    reserve: true,
  },
  { id: "copy", label: "Copy", group: "Edit", keys: ["Mod+c"], view: true },
  { id: "copy-link", label: "Copy link", group: "Edit", keys: [], view: true },
  { id: "cut", label: "Cut", group: "Edit", keys: ["Mod+x"] },
  {
    id: "paste-over",
    label: "Paste on top",
    group: "Edit",
    keys: ["Mod+Shift+KeyV"],
    reserve: "selection",
  },
  {
    id: "paste-replace",
    label: "Paste to replace",
    group: "Edit",
    keys: ["Mod+Shift+KeyR"],
    reserve: "selection",
  },
  {
    id: "duplicate",
    label: "Duplicate",
    group: "Edit",
    keys: ["Mod+d"],
    repeat: true,
    reserve: true,
  },
  {
    id: "copy-styles",
    label: "Copy styles",
    group: "Edit",
    keys: ["Alt+Shift+KeyC", "Meta+Alt+KeyC"],
    mac: "Meta+Alt+KeyC",
  },
  {
    id: "paste-styles",
    label: "Paste styles",
    group: "Edit",
    keys: ["Alt+Shift+KeyV", "Meta+Alt+KeyV"],
    mac: "Meta+Alt+KeyV",
  },
  { id: "copy-theme", label: "Copy theme", group: "Edit", keys: [], view: true },
  { id: "paste-theme", label: "Paste theme", group: "Edit", keys: [] },
  {
    id: "delete",
    label: "Delete",
    group: "Edit",
    keys: ["Delete", "Backspace", "Shift+Delete", "Shift+Backspace"],
    mac: "Backspace",
    reserve: true,
  },
  { id: "rename", label: "Rename", group: "Edit", keys: ["Mod+r"], reserve: "selection" },
  { id: "download", label: "Download document", group: "Edit", keys: ["Mod+s"], view: true },

  {
    id: "bring-front",
    label: "Bring to front",
    group: "Arrange",
    keys: ["]", "BracketRight"],
    repeat: true,
  },
  {
    id: "send-back",
    label: "Send to back",
    group: "Arrange",
    keys: ["[", "BracketLeft"],
    repeat: true,
  },
  {
    id: "move-forward",
    label: "Move forward",
    group: "Arrange",
    keys: ["Mod+]", "Mod+BracketRight", "Mod+Alt+ArrowUp"],
    repeat: true,
    reserve: "selection",
  },
  {
    id: "move-backward",
    label: "Move backward",
    group: "Arrange",
    keys: ["Mod+[", "Mod+BracketLeft", "Mod+Alt+ArrowDown"],
    repeat: true,
    reserve: "selection",
  },
  {
    id: "toggle-hidden",
    label: "Show / hide",
    group: "Arrange",
    keys: ["Mod+Shift+KeyH"],
    reserve: true,
  },
  {
    id: "toggle-locked",
    label: "Lock / unlock",
    group: "Arrange",
    keys: ["Mod+Shift+KeyL"],
    reserve: true,
  },
  {
    id: "unlock-all",
    label: "Unlock all",
    group: "Arrange",
    keys: ["Mod+Alt+Shift+KeyL"],
    reserve: true,
  },

  { id: "align-left", label: "Align left", group: "Alignment", keys: ["Alt+KeyA"] },
  {
    id: "align-center",
    label: "Align horizontal centers",
    group: "Alignment",
    keys: ["Alt+Shift+KeyS", "Alt+KeyH"],
  },
  { id: "align-right", label: "Align right", group: "Alignment", keys: ["Alt+KeyD"] },
  { id: "align-top", label: "Align top", group: "Alignment", keys: ["Alt+KeyW"] },
  {
    id: "align-middle",
    label: "Align vertical centers",
    group: "Alignment",
    keys: ["Alt+Shift+KeyW", "Alt+KeyV"],
  },
  { id: "align-bottom", label: "Align bottom", group: "Alignment", keys: ["Alt+KeyS"] },
  {
    id: "distribute-horizontal",
    label: "Distribute horizontally",
    group: "Alignment",
    keys: ["Ctrl+Alt+KeyH"],
  },
  {
    id: "distribute-vertical",
    label: "Distribute vertically",
    group: "Alignment",
    keys: ["Ctrl+Alt+KeyV"],
  },

  {
    id: "frame-selection",
    label: "Frame selection",
    group: "Layout",
    keys: ["Mod+Alt+KeyG"],
  },
  { id: "make-frame", label: "Make frame", group: "Layout", keys: ["Shift+KeyF"] },
  { id: "wrap-flex", label: "Wrap in flex", group: "Layout", keys: ["Shift+KeyA"] },
  { id: "remove-flex", label: "Remove flex", group: "Layout", keys: ["Alt+Shift+KeyA"] },
  { id: "group", label: "Group", group: "Layout", keys: ["Mod+g"], reserve: true },
  { id: "ungroup", label: "Ungroup", group: "Layout", keys: ["Mod+Shift+g", "Mod+Backspace"] },
  { id: "fit-content", label: "Fit content", group: "Layout", keys: ["Mod+Alt+Shift+KeyR"] },
  { id: "fill-container", label: "Fill container", group: "Layout", keys: ["Mod+Alt+Shift+KeyF"] },
  {
    id: "toggle-absolute",
    label: "Toggle absolute position",
    group: "Layout",
    keys: ["Alt+KeyP"],
  },
  { id: "clip-content", label: "Clip content", group: "Layout", keys: ["Alt+KeyC"] },

  { id: "create-component", label: "Create component", group: "Design", keys: ["Mod+Alt+KeyK"] },
  { id: "use-as-slot", label: "Use as slot", group: "Design", keys: [] },
  { id: "stop-using-as-slot", label: "Stop using as slot", group: "Design", keys: [] },
  { id: "detach-instance", label: "Detach instance", group: "Design", keys: ["Mod+Alt+KeyB"] },
  { id: "reset-instance", label: "Reset instance", group: "Design", keys: [] },
  { id: "reset-slots", label: "Reset slots", group: "Design", keys: [] },
  { id: "swap-paints", label: "Swap fill and stroke", group: "Design", keys: ["Shift+KeyX"] },
  { id: "edit-gradient", label: "Edit gradient", group: "Design", keys: ["KeyG"] },

  {
    id: "export",
    label: "Export selection",
    group: "Export",
    keys: ["Mod+Shift+KeyE"],
    view: true,
    reserve: true,
  },
  {
    id: "export-video",
    label: "Export video",
    group: "Export",
    keys: ["Mod+Alt+KeyR"],
    view: true,
  },
  { id: "copy-png", label: "Copy as PNG", group: "Export", keys: ["Mod+Shift+KeyC"], view: true },
  {
    id: "copy-tailwind",
    label: "Copy as Tailwind",
    group: "Export",
    keys: ["Alt+KeyT"],
    view: true,
  },
  { id: "copy-react", label: "Copy as React CSS", group: "Export", keys: ["Alt+KeyR"], view: true },
  { id: "copy-css", label: "Copy as CSS", group: "Export", keys: [], view: true },
  { id: "copy-clone", label: "Copy clone tag", group: "Export", keys: [], view: true },
] as const satisfies readonly Entry[];

export type CommandId = (typeof commands)[number]["id"];

export type EditorCommand = Entry & { readonly id: CommandId };

/**
 * Keys the list names but one press cannot run as a command: they are held, repeat with a distance,
 * depend on the selected text, or arrive as a paste event.
 */
const otherKeys = [
  { id: "hold-pan", label: "Pan", group: "Tools", keys: ["Space"], view: true },
  { id: "hold-zoom-in", label: "Zoom in at a point", group: "Tools", keys: ["z"], view: true },
  {
    id: "hold-zoom-out",
    label: "Zoom out at a point",
    group: "Tools",
    keys: ["Alt+z"],
    view: true,
  },
  { id: "hold-measure", label: "Measure", group: "Tools", keys: ["Alt"], view: true },
  { id: "paste", label: "Paste", group: "Edit", keys: ["Mod+v"] },
  { id: "nudge", label: "Nudge", group: "Arrange", keys: ["Arrows"] },
  { id: "nudge-large", label: "Nudge further", group: "Arrange", keys: ["Shift+Arrows"] },
  { id: "resize", label: "Resize", group: "Arrange", keys: ["Mod+Arrows"] },
  { id: "opacity", label: "Layer opacity", group: "Design", keys: ["0–9"] },
  { id: "text-bold", label: "Bold", group: "Text", keys: ["Mod+b"] },
  { id: "text-italic", label: "Italic", group: "Text", keys: ["Mod+i"] },
  { id: "text-underline", label: "Underline", group: "Text", keys: ["Mod+u"] },
  {
    id: "text-strike",
    label: "Strikethrough",
    group: "Text",
    keys: ["Mod+Shift+s", "Mod+Shift+x"],
  },
  { id: "text-left", label: "Align text left", group: "Text", keys: ["Mod+Alt+l"] },
  { id: "text-center", label: "Align text center", group: "Text", keys: ["Mod+Alt+t"] },
  { id: "text-right", label: "Align text right", group: "Text", keys: ["Mod+Alt+r"] },
  { id: "text-justify", label: "Justify text", group: "Text", keys: ["Mod+Alt+j"] },
  { id: "text-larger", label: "Increase font size", group: "Text", keys: ["Mod+Shift+Period"] },
  { id: "text-smaller", label: "Decrease font size", group: "Text", keys: ["Mod+Shift+Comma"] },
  { id: "text-heavier", label: "Increase weight", group: "Text", keys: ["Mod+Alt+Period"] },
  { id: "text-lighter", label: "Decrease weight", group: "Text", keys: ["Mod+Alt+Comma"] },
  { id: "text-wider", label: "Increase letter spacing", group: "Text", keys: ["Alt+Period"] },
  { id: "text-tighter", label: "Decrease letter spacing", group: "Text", keys: ["Alt+Comma"] },
  { id: "text-taller", label: "Increase line height", group: "Text", keys: ["Alt+Shift+Period"] },
  { id: "text-shorter", label: "Decrease line height", group: "Text", keys: ["Alt+Shift+Comma"] },
] as const satisfies readonly Entry[];

/** One row of the shortcut list. */
export type ListedShortcut = Entry & {
  readonly id: CommandId | (typeof otherKeys)[number]["id"];
};

/** Every command or key that has a shortcut to show. */
export const listedShortcuts: readonly ListedShortcut[] = [...commands, ...otherKeys].filter(
  (item) => item.keys.length > 0,
);

const byId = new Map<string, ListedShortcut>(
  [...commands, ...otherKeys].map((item) => [item.id, item]),
);

/** Look up the shared label and keys of a command. */
export function describeCommand(id: ListedShortcut["id"]): ListedShortcut | undefined {
  return byId.get(id);
}

type Key = Pick<KeyboardEvent, "code" | "key" | "altKey" | "shiftKey" | "ctrlKey" | "metaKey"> & {
  readonly getModifierState?: (key: string) => boolean;
};

/** Every chord name that describes one key press. */
function chords(event: Key): ReadonlySet<string> {
  const { ctrlKey, metaKey } = event;

  // AltGr types a character, and only that character counts.
  if (event.getModifierState?.("AltGraph") === true) return new Set([event.key]);

  const primary = ctrlKey || metaKey ? ["Mod+"] : [""];

  if (ctrlKey !== metaKey) primary.push(ctrlKey ? "Ctrl+" : "Meta+");
  const rest = (event.altKey ? "Alt+" : "") + (event.shiftKey ? "Shift+" : "");
  const character = event.key.length === 1 ? event.key.toLowerCase() : event.key;

  return new Set(
    primary.flatMap((start) => [event.code, character].map((key) => start + rest + key)),
  );
}

/**
 * Find the command for a key press. A chord can belong to several commands, and the first available
 * one wins. An unavailable command is returned only when it reserves the chord, which some do only
 * while something is selected.
 */
export function matchCommand(
  event: Key,
  available: (command: EditorCommand) => boolean,
  selecting = false,
): { readonly command: EditorCommand; readonly available: boolean } | undefined {
  const pressed = chords(event);
  let reserved: EditorCommand | undefined;

  for (const command of commands) {
    if (!command.keys.some((key) => pressed.has(key))) continue;

    if (available(command)) return { command, available: true };

    if ("reserve" in command && (command.reserve === true || selecting)) reserved ??= command;
  }

  return reserved === undefined ? undefined : { command: reserved, available: false };
}

type KeyNames = ReadonlyMap<string, string>;

const sharedNames: KeyNames = new Map([
  ["Period", "."],
  ["Comma", ","],
  ["Quote", "'"],
  ["Slash", "/"],
  ["Backslash", "\\"],
  ["BracketLeft", "["],
  ["BracketRight", "]"],
  ["=", "+"],
  ["-", "−"],
  ["ArrowUp", "↑"],
  ["ArrowDown", "↓"],
  ["Escape", "Esc"],
  ["PageDown", "Page Down"],
  ["PageUp", "Page Up"],
]);

const macNames: KeyNames = new Map([
  ["Mod", "⌘"],
  ["Meta", "⌘"],
  ["Ctrl", "⌃"],
  ["Alt", "⌥"],
  ["Shift", "⇧"],
  ["Enter", "↩"],
  ["Tab", "⇥"],
  ["Backspace", "⌫"],
]);

const otherNames: KeyNames = new Map([
  ["Mod", "Ctrl"],
  ["Meta", "Win"],
]);

const macOrder = ["⌃", "⌥", "⇧", "⌘"];

/** Split a chord while keeping a trailing plus sign as the key itself. */
function chordParts(chord: string): readonly string[] {
  if (chord === "+") return ["+"];

  return chord.endsWith("++") ? [...chord.slice(0, -2).split("+"), "+"] : chord.split("+");
}

function keyName(part: string, names: KeyNames): string {
  const named = names.get(part) ?? sharedNames.get(part);

  if (named !== undefined) return named;

  if (/^(?:Key|Digit)./.test(part)) return part.replace(/^(?:Key|Digit)/, "");

  return part.length === 1 ? part.toUpperCase() : part;
}

/** Show a chord the way each platform writes it: `⇧⌘E` on a Mac and `Ctrl+Shift+E` elsewhere. */
export function shortcutLabel(item: Pick<Entry, "keys" | "mac">, mac: boolean): string | undefined {
  const chord = mac ? (item.mac ?? item.keys[0]) : item.keys[0];

  if (chord === undefined) return undefined;
  const parts = chordParts(chord).map((part) => keyName(part, mac ? macNames : otherNames));

  if (!mac) return parts.join("+");

  return parts.toSorted((a, b) => rank(a) - rank(b)).join("");
}

function rank(symbol: string): number {
  const at = macOrder.indexOf(symbol);

  return at === -1 ? macOrder.length : at;
}

/** Name every chord for assistive technology in the `aria-keyshortcuts` format. */
export function ariaShortcuts(item: Pick<Entry, "keys">): string | undefined {
  if (item.keys.length === 0) return undefined;

  const names = item.keys.flatMap((chord) => {
    const parts = chordParts(chord).map((part) => {
      if (part === "Ctrl") return "Control";

      return part === "Mod" || part === "Meta" ? part : keyName(part, new Map());
    });

    const name = parts.join("+");

    return name.startsWith("Mod+") ? ["Control+" + name.slice(4), "Meta+" + name.slice(4)] : [name];
  });

  return [...new Set(names)].join(" ");
}

/** Spelled-out modifier names, so a search for "command" or "option" finds symbols too. */
const spoken = new Map([
  ["Mod", "ctrl control cmd command"],
  ["Meta", "cmd command"],
  ["Ctrl", "ctrl control"],
  ["Alt", "alt option"],
  ["Shift", "shift"],
]);

/** Find rows whose name, group or keys contain every word of the query. */
export function searchShortcuts(
  items: readonly ListedShortcut[],
  query: string,
  mac: boolean,
): readonly ListedShortcut[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);

  if (words.length === 0) return items;

  return items.filter((item) => {
    const keys = item.keys.flatMap((chord) =>
      chordParts(chord).map((part) => spoken.get(part) ?? keyName(part, new Map())),
    );

    const text = [item.label, item.group, shortcutLabel(item, mac) ?? "", ...keys]
      .join(" ")
      .toLowerCase();

    return words.every((word) => text.includes(word));
  });
}

/** Paint order each command asks for. */
export const orderCommands = {
  "bring-front": "front",
  "send-back": "back",
  "move-forward": "forward",
  "move-backward": "backward",
} as const satisfies Partial<Record<CommandId, LayerOrder>>;

/** Arrangement each command asks for. */
export const arrangeCommands = {
  "align-left": { axis: "x", mode: "start" },
  "align-center": { axis: "x", mode: "center" },
  "align-right": { axis: "x", mode: "end" },
  "align-top": { axis: "y", mode: "start" },
  "align-middle": { axis: "y", mode: "center" },
  "align-bottom": { axis: "y", mode: "end" },
  "distribute-horizontal": { axis: "x", mode: "distribute" },
  "distribute-vertical": { axis: "y", mode: "distribute" },
} as const satisfies Partial<Record<CommandId, Arrangement>>;
