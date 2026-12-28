import { Predicate } from "effect";
import type { Layer, LayerId } from "@draftroom/core";
import { Menu, type MenuAnchor, type MenuItem } from "./menu.tsx";
import {
  ariaShortcuts,
  describeCommand,
  matchCommand,
  shortcutLabel,
  type CommandId,
} from "./commands.ts";

/** Whether shortcuts are written with ⌘ and ⌥ on this computer. */
export const isMac = /mac|iphone|ipad/i.test(navigator.platform);

/** Commands a menu can run. Paste has no key handler of its own because the browser sends an event. */
export type MenuCommandId = CommandId | "paste" | "nudge-settings";

/** What a command does now. The label, group and keys come from the shared table. */
export type CommandAction = {
  readonly run: () => void;
  readonly enabled?: () => boolean;
  /** Whether a menu lists the command at all. It does unless this says otherwise. */
  readonly shown?: () => boolean;
  /** Another name, when the command does something more specific now. */
  readonly label?: () => string;
  /** Present for settings that are on or off. */
  readonly checked?: () => boolean;
  /** Short note beside the label, such as why a command is unavailable. */
  readonly detail?: () => string | undefined;
};

export type CommandActions = Readonly<Record<MenuCommandId, CommandAction>>;

/** The open menu and where it was opened. */
export type EditorMenu = {
  readonly kind: "layers" | "tree" | "canvas" | "main" | "zoom";
  readonly anchor: MenuAnchor;
  /** The layers at the pointer, topmost first. */
  readonly under?: readonly Layer[];
};

type Submenu = {
  readonly id: string;
  readonly label: string;
  readonly items: readonly MenuCommandId[];
};

type Layout = readonly (readonly (MenuCommandId | Submenu)[])[];

const order = ["bring-front", "send-back", "move-forward", "move-backward"] as const;

const protect = ["toggle-hidden", "toggle-locked"] as const;

const pasting = ["paste", "paste-over", "paste-replace", "duplicate"] as const;

const styles = ["copy-styles", "paste-styles"] as const;

const themeTransfer = ["copy-theme", "paste-theme"] as const;

/** Commands that only an instance has. */
const instances = ["detach-instance", "reset-instance", "reset-slots"] as const;

/** Only the canvas shows these. A click there can be meant for another layer at the same place. */
const reaching = ["select-parent", "clear-selection"] as const;

/** Commands that hand off from a browser tab to Draftroom Desktop. */
const browserOnly = ["open-in-desktop", "open-links-in-desktop"] as const;

const oneLayer: Layout = [
  [
    "copy",
    "cut",
    "copy-link",
    {
      id: "copy-as",
      label: "Copy as",
      items: ["copy-png", "copy-tailwind", "copy-react", "copy-css", "copy-clone"],
    },
  ],
  pasting,
  styles,
  [
    "rename",
    "make-frame",
    "wrap-flex",
    "ungroup",
    "create-component",
    "use-as-slot",
    "stop-using-as-slot",
    ...instances,
  ],
  order,
  protect,
  ["set-cover"],
];

const severalLayers: Layout = [
  ["copy", "cut", "copy-png"],
  pasting,
  styles,
  ["make-frame", "wrap-flex", "ungroup"],
  order,
  protect,
];

const viewSettings = ["pixel-grid", "snap-pixels", "layout-guides", "multiplayer-cursors"] as const;

const layouts: Readonly<Record<Exclude<EditorMenu["kind"], "layers" | "tree">, Layout>> = {
  canvas: [
    ["paste"],
    themeTransfer,
    ["next-artboard", "previous-artboard"],
    ["cursor-chat", "hide-interface"],
  ],
  main: [
    ["dashboard"],
    ["open-in-desktop", "open-links-in-desktop"],
    [{ id: "theme", label: "Theme", items: themeTransfer }],
    [...viewSettings, "reduce-agent-motion", "deep-selection", "right-click-pan"],
    ["nudge-settings", "shortcuts"],
    ["duplicate-file"],
  ],
  zoom: [
    ["zoom-in", "zoom-out", "zoom-actual", "zoom-fit", "zoom-selection"],
    ["zoom-centers-selection", "zoom-number-keys", "invert-zoom", "wheel-zoom", "right-click-pan"],
    [...viewSettings, "deep-selection"],
    ["show-comments"],
    [
      {
        id: "left-panel",
        label: "Left panel",
        items: ["tab-design", "tab-components", "tab-theme"],
      },
    ],
  ],
};

const names = {
  layers: "Layer menu",
  tree: "Layer menu",
  canvas: "Canvas menu",
  main: "Main menu",
  zoom: "Zoom options",
} as const;

/** The right-click, main and zoom menus, all built from the shared command table. */
export function EditorMenus({
  menu,
  actions,
  viewer,
  desktop,
  instance,
  count,
  nested,
  pngDetail,
  choose,
  close,
}: {
  readonly menu: EditorMenu;
  readonly actions: CommandActions;
  /** Viewers see only commands that leave the document alone. */
  readonly viewer: boolean;
  /** Inside the desktop app, browser-to-desktop handoff entries stay hidden. */
  readonly desktop: boolean;
  /** Whether the selected layer belongs to an instance. */
  readonly instance: boolean;
  /** Number of selected layers. */
  readonly count: number;
  /** Whether the selected layer has a parent. */
  readonly nested: boolean;
  readonly pngDetail: string;
  /** Select one of the layers at the pointer. */
  readonly choose: (id: LayerId) => void;
  readonly close: () => void;
}) {
  const { kind } = menu;
  const layer = kind === "layers" || kind === "tree";

  const layout = layer
    ? [
        ...(count === 1 ? oneLayer : severalLayers),
        kind === "tree" ? ["collapse-all" as const] : [],
      ]
    : layouts[kind];

  function allowed(id: MenuCommandId) {
    if (desktop && browserOnly.some((only) => only === id)) return false;

    if (!instance && instances.some((only) => only === id)) return false;

    if (actions[id].shown?.() === false) return false;

    return !viewer || (id !== "nudge-settings" && describeCommand(id)?.view === true);
  }

  function entry(id: MenuCommandId): MenuItem {
    const action = actions[id];
    const command = id === "nudge-settings" ? undefined : describeCommand(id);
    const label = action.label?.() ?? command?.label ?? "Nudge settings";

    return {
      id,
      label: id === "copy" && layer && count > 1 ? "Copy " + String(count) + " layers" : label,
      detail: action.detail?.() ?? (id === "copy-png" ? pngDetail : undefined),
      shortcut: command && shortcutLabel(command, isMac),
      ariaShortcut: command && ariaShortcuts(command),
      disabled: action.enabled?.() === false,
      checked: action.checked?.(),
      run: action.run,
    };
  }

  const under = menu.under ?? [];

  const reach: readonly MenuItem[] =
    kind !== "layers" || count !== 1 || (under.length < 2 && !nested)
      ? []
      : [
          ...(under.length < 2
            ? []
            : [
                {
                  id: "select-layer",
                  label: "Select layer",
                  items: [
                    under
                      .toReversed()
                      .map(({ id, name }) => ({ id, label: name, run: () => choose(id) })),
                  ],
                },
              ]),
          ...reaching.flatMap((id) => (nested || id !== "select-parent" ? [entry(id)] : [])),
        ];

  const commands = layout.map((group) =>
    group.flatMap((item): readonly MenuItem[] => {
      if (Predicate.isString(item)) return allowed(item) ? [entry(item)] : [];
      const items = item.items.filter(allowed).map(entry);

      return items.length === 0 ? [] : [{ id: item.id, label: item.label, items: [items] }];
    }),
  );

  return (
    <Menu
      label={names[kind]}
      groups={[reach, ...commands]}
      anchor={menu.anchor}
      close={close}
      passKey={(event) =>
        (event.ctrlKey || event.metaKey || event.altKey) &&
        matchCommand(event, (command) => allowed(command.id))?.available === true
      }
    />
  );
}
