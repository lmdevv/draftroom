import "./image-placeholders.css";
import type { ReactElement } from "react";
import type { CanvasPlaceholder } from "./image-placeholders.ts";

type Props = {
  readonly placeholders: readonly CanvasPlaceholder[];
};

/** Ephemeral canvas placeholders for in-flight image imports and artwork generations. */
export function CanvasPlaceholders({ placeholders }: Props): ReactElement | null {
  if (placeholders.length === 0) return null;

  return (
    <>
      {placeholders.map((placeholder) => (
        <output
          key={placeholder.id}
          className="image-placeholder"
          data-testid="image-placeholder"
          data-source={placeholder.source}
          data-measured={placeholder.measured ? "true" : "false"}
          aria-label={"Loading " + placeholder.label}
          style={{
            left: placeholder.x,
            top: placeholder.y,
            width: placeholder.width,
            height: placeholder.height,
          }}
        >
          {placeholder.width >= 72 && placeholder.height >= 36 ? (
            <span className="image-placeholder-label">{placeholder.label}</span>
          ) : null}
        </output>
      ))}
    </>
  );
}
