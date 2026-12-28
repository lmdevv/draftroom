import { createContext, useContext, useLayoutEffect, useRef, type ReactElement } from "react";
import { formatCssColor } from "@draftroom/core";
import { stopActivationKeys } from "./activation-keys.ts";
import type { ColorPanelTarget } from "./color-panel-target.ts";
import "./color-panel.css";

/** A swatch on screen, with the button that its picker opens next to. */
export type RegisteredTarget = {
  readonly target: ColorPanelTarget;
  readonly anchor: HTMLElement | null;
  readonly token: symbol;
};

/** How a swatch talks to the one floating picker. */
export type ColorPanelContextValue = {
  readonly openId: string | null;
  readonly register: (entry: RegisteredTarget) => void;
  readonly unregister: (id: string, token: symbol) => void;
  readonly toggle: (entry: RegisteredTarget) => void;
};

/** Absent outside the editor, where swatches open nothing. */
export const ColorPanelContext = createContext<ColorPanelContextValue | null>(null);

/** The name of the paint that the picker is open for. */
export function useOpenColor(): string | null {
  return useContext(ColorPanelContext)?.openId ?? null;
}

/** Swatch button that opens the shared floating color picker panel for any paint control. */
export function ColorSwatchButton({
  target,
  ariaLabel,
  title,
  className = "color-swatch-btn",
  disabled = false,
}: {
  readonly target: ColorPanelTarget;
  readonly ariaLabel: string;
  readonly title?: string;
  readonly className?: string;
  readonly disabled?: boolean;
}): ReactElement {
  const host = useContext(ColorPanelContext);
  const unregister = host?.unregister;
  const button = useRef<HTMLButtonElement>(null);
  const token = useRef<symbol>(Symbol());

  useLayoutEffect(() => {
    host?.register({ target, anchor: button.current, token: token.current });
  });

  useLayoutEffect(() => {
    if (unregister === undefined) return undefined;
    const id = target.id;
    const own = token.current;

    return () => unregister(id, own);
  }, [unregister, target.id]);

  const isMixed = target.mixed === true;
  const fillCss = isMixed ? undefined : formatCssColor(target.value, target.opacity ?? 1);

  return (
    <button
      ref={button}
      type="button"
      className={isMixed ? className + " is-mixed" : className}
      aria-label={ariaLabel}
      aria-haspopup="dialog"
      aria-expanded={host?.openId === target.id}
      data-color={isMixed ? "mixed" : target.value.toLowerCase()}
      title={title ?? (isMixed ? "Mixed" : target.value)}
      disabled={disabled}
      onKeyDown={stopActivationKeys}
      onClick={(event) =>
        host?.toggle({ target, anchor: event.currentTarget, token: token.current })
      }
    >
      <span
        className="color-swatch-fill"
        style={fillCss === undefined ? undefined : { backgroundColor: fillCss }}
      />
    </button>
  );
}
