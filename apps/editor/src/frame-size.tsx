import { useState, type ReactElement } from "react";
import { ChevronDown } from "lucide-react";
import type { Layer } from "@draftroom/core";
import { artboardGroups } from "./artboard.ts";
import type { Scene } from "./geometry.ts";
import { editLayers } from "./inspector-selection.ts";
import { Menu, type MenuAnchor } from "./menu.tsx";
import { resizeFromCorner } from "./sizing.ts";

/** The Layout heading of frames. It opens the device sizes, which keep the top left corner in place. */
export function FrameSizeMenu({
  frames,
  scene,
}: {
  readonly frames: readonly Layer[];
  readonly scene: Scene;
}): ReactElement {
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null);

  return (
    <>
      <h2>
        <button
          type="button"
          className="frame-size"
          aria-haspopup="menu"
          aria-expanded={anchor !== null}
          title="Change to a device or paper size"
          onClick={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            setAnchor({ x: box.left, y: box.bottom + 4 });
          }}
        >
          Layout
          <ChevronDown aria-hidden="true" />
        </button>
      </h2>
      {anchor === null ? null : (
        <Menu
          label="Frame sizes"
          groups={[
            artboardGroups.map(({ name, presets }) => ({
              id: name,
              label: name,
              items: [
                presets.map((preset) => ({
                  id: preset.name,
                  label: preset.name,
                  detail: String(preset.width) + " × " + String(preset.height),
                  run: () =>
                    editLayers(
                      frames,
                      (frame) =>
                        resizeFromCorner(
                          frame,
                          frame.parent === null ? undefined : scene.byId.get(frame.parent),
                          preset.width,
                          preset.height,
                        ) ?? {},
                    ),
                })),
              ],
            })),
          ]}
          anchor={anchor}
          close={() => setAnchor(null)}
          passKey={() => false}
        />
      )}
    </>
  );
}
