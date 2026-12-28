import type { CSSProperties, ReactElement } from "react";
import { Struct } from "effect";
import { activePage, pageFillOf, type DesignFile, type PageFill } from "@draftroom/core";
import type { ColorPanelTokenTarget } from "./color-panel-target.ts";
import { ColorPicker } from "./color-picker.tsx";
import { colorPreview } from "./color-preview.ts";
import { ColorTokenControl } from "./color-token-control.tsx";
import { NumberField } from "./inspector-fields.tsx";
import { paintColor } from "./paint-css.ts";
import { session } from "./session.ts";

/** Preserve the legacy stage appearance when a page has no saved fill, and paint explicit page fills. */
export function stageBackgroundStyle(fill: PageFill | undefined): CSSProperties {
  if (fill === undefined) return {};

  return {
    backgroundColor: paintColor(fill),
    backgroundImage: "none",
  };
}

/** Inspector section for editing the active page's background color, token link, and opacity. */
export function PageFillControls({ design }: { readonly design: DesignFile }): ReactElement {
  const page = activePage(design);
  const current = pageFillOf(page.fill);
  const docMode = design.themeModes?.find((mode) => mode.id === design.themeMode);

  const pageTokenTarget: ColorPanelTokenTarget = {
    label: "Page token",
    binding: current.colorToken,
    tokens: design.colorTokens ?? [],
    mode: docMode,
    onSelect: (tokenId, resolved) =>
      session.pageCommand({
        kind: "fill",
        id: page.id,
        fill: { color: resolved, colorToken: tokenId, opacity: current.opacity },
      }),
    onDetach: () =>
      session.pageCommand({
        kind: "fill",
        id: page.id,
        fill: { color: current.color, opacity: current.opacity },
      }),
    onCreate: (id, name) =>
      session.createAndLinkColorToken({
        id,
        name,
        value: current.color,
        pageFill: { pageId: page.id, opacity: current.opacity },
      }),
  };

  return (
    <section>
      <h2>Page</h2>
      <div className="fields paint-fields">
        <div className="color-token-row">
          <ColorPicker
            key={page.id}
            label="Page"
            value={current.color}
            panel={{
              id: "page:" + page.id,
              opacity: current.opacity,
              onPreview: (next) =>
                colorPreview.setPageFill({
                  ...(next.color !== undefined ? Struct.omit(current, ["colorToken"]) : current),
                  ...next,
                }),
              onCommit: (next, mergeKey) =>
                session.pageCommand(
                  {
                    kind: "fill",
                    id: page.id,
                    fill: {
                      ...(next.color !== undefined
                        ? Struct.omit(current, ["colorToken"])
                        : current),
                      ...next,
                    },
                  },
                  mergeKey,
                ),
              token: pageTokenTarget,
            }}
            onCommit={(color) =>
              session.pageCommand({
                kind: "fill",
                id: page.id,
                fill: { color, opacity: current.opacity },
              })
            }
          />
          <ColorTokenControl {...pageTokenTarget} value={current.color} design={design} />
        </div>
        <NumberField
          label="Page opacity"
          caption="α %"
          percentage
          value={current.opacity * 100}
          min={0}
          max={100}
          onCommit={(percent) =>
            session.pageCommand({
              kind: "fill",
              id: page.id,
              fill: { ...current, opacity: percent / 100 },
            })
          }
        />
      </div>
    </section>
  );
}
