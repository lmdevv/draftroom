import type { CSSProperties, ReactElement } from "react";
import { pageFillOf, type DesignFile, type PageFill } from "@draftroom/core";
import { ColorPicker } from "./color-picker.tsx";
import { colorPreview } from "./color-preview.ts";
import { NumberField } from "./inspector-fields.tsx";
import { paintColor } from "./paint-css.ts";
import { session } from "./session.ts";

type Page = DesignFile["pages"][number];

/** Preserve the legacy stage appearance when a page has no saved fill, and paint explicit page fills. */
export function stageBackgroundStyle(fill: PageFill | undefined): CSSProperties {
  if (fill === undefined) return {};

  return {
    backgroundColor: paintColor(fill),
    backgroundImage: "none",
  };
}

/** Inspector section for editing the active page's background color and opacity. */
export function PageFillControls({ page }: { readonly page: Page }): ReactElement {
  const current = pageFillOf(page.fill);

  return (
    <section>
      <h2>Page</h2>
      <div className="fields paint-fields">
        <ColorPicker
          key={page.id}
          slotId={"page:" + page.id}
          label="Page"
          value={current.color}
          opacity={current.opacity}
          onPreview={({ color, opacity }) =>
            colorPreview.setPageFill(page.id, { color, opacity: opacity ?? current.opacity })
          }
          onCommitPaint={({ color, opacity }, mergeKey) =>
            session.pageCommand(
              {
                kind: "fill",
                id: page.id,
                fill: { color, opacity: opacity ?? current.opacity },
              },
              mergeKey,
            )
          }
          onCommit={(color) =>
            session.pageCommand({
              kind: "fill",
              id: page.id,
              fill: { color, opacity: current.opacity },
            })
          }
        />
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
              fill: { color: current.color, opacity: percent / 100 },
            })
          }
        />
      </div>
    </section>
  );
}
