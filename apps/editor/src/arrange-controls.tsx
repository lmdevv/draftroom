import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceBetween,
  AlignVerticalSpaceBetween,
  AlignStartHorizontal,
  AlignStartVertical,
} from "lucide-react";
import type { Arrangement } from "./arrange.ts";

const commands = [
  { axis: "x", mode: "start", name: "Align left", key: "A", icon: AlignStartVertical },
  {
    axis: "x",
    mode: "center",
    name: "Align horizontal centers",
    key: "S",
    shift: true,
    icon: AlignCenterVertical,
  },
  { axis: "x", mode: "end", name: "Align right", key: "D", icon: AlignEndVertical },
  { axis: "y", mode: "start", name: "Align top", key: "W", icon: AlignStartHorizontal },
  {
    axis: "y",
    mode: "center",
    name: "Align vertical centers",
    key: "W",
    shift: true,
    icon: AlignCenterHorizontal,
  },
  { axis: "y", mode: "end", name: "Align bottom", key: "S", icon: AlignEndHorizontal },
  {
    axis: "x",
    mode: "distribute",
    name: "Distribute horizontally",
    key: "H",
    icon: AlignHorizontalSpaceBetween,
  },
  {
    axis: "y",
    mode: "distribute",
    name: "Distribute vertically",
    key: "V",
    icon: AlignVerticalSpaceBetween,
  },
] as const;

/** Match physical keys so an Option-generated character can still trigger its command. */
export function arrangementShortcut(event: KeyboardEvent): Arrangement | undefined {
  if (!event.altKey || event.metaKey || event.getModifierState("AltGraph")) return undefined;

  return commands.find(
    (item) =>
      event.code === "Key" + item.key &&
      event.shiftKey === "shift" in item &&
      event.ctrlKey === (item.mode === "distribute"),
  );
}

export type ArrangeControlsProps = {
  readonly distribute: boolean;
  readonly arrange: (action: Arrangement) => void;
};

/** Apply arrangement commands without changing the active selection or its stacking order. */
export function ArrangeControls({ distribute, arrange }: ArrangeControlsProps) {
  return (
    <fieldset aria-label="Arrange layers" className="arrange">
      {commands.map((item) => {
        const { name, icon: Icon, mode, key } = item;

        const shortcut =
          (mode === "distribute" ? "Control+Alt+" : "shift" in item ? "Alt+Shift+" : "Alt+") + key;

        return (
          <button
            type="button"
            key={name}
            aria-label={name}
            aria-keyshortcuts={shortcut}
            title={name + " (" + shortcut + ")"}
            disabled={mode === "distribute" && !distribute}
            onClick={() => arrange(item)}
          >
            <Icon />
          </button>
        );
      })}
    </fieldset>
  );
}
