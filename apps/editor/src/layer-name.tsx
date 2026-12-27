import { useLayoutEffect, useRef, type Ref } from "react";
import type { Layer } from "@draftroom/core";
import { update } from "./inspector-fields.tsx";

type NameField =
  | { readonly kind: "inspector"; readonly input: Ref<HTMLInputElement> }
  | { readonly kind: "caption"; readonly finish: () => void };

/** Both rename surfaces commit on blur. In the inspector, Escape restores the unedited value first. */
export function LayerName({ layer, field }: { layer: Layer; field: NameField }) {
  const inline = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    inline.current?.focus({ preventScroll: true });
    inline.current?.select();
  }, []);

  return (
    <input
      ref={field.kind === "caption" ? inline : field.input}
      className={field.kind === "caption" ? "caption-input" : "wide"}
      aria-label={field.kind === "caption" ? "Artboard name" : "Layer name"}
      aria-keyshortcuts={field.kind === "inspector" ? "Control+R Meta+R" : undefined}
      defaultValue={layer.name}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || (event.key !== "Enter" && event.key !== "Escape"))
          return;
        event.preventDefault();
        event.stopPropagation();

        if (event.key === "Escape" && field.kind === "inspector")
          event.currentTarget.value = layer.name;
        event.currentTarget.blur();
      }}
      onBlur={(event) => {
        const value = event.currentTarget.value;
        const name = value === layer.name ? value : value.trim() || layer.name;
        event.currentTarget.value = name;

        if (name !== layer.name) update(layer.id, { name });

        if (field.kind === "caption") field.finish();
      }}
    />
  );
}
