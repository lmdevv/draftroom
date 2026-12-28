import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { formatCssColor, type Color } from "@draftroom/core";
import { stopActivationKeys } from "./activation-keys.ts";
import {
  cancelPreview,
  samePlace,
  type ColorPanelTarget,
  type SavedPaints,
} from "./color-panel-target.ts";
import { FloatingColorPanel, type InitialPaint } from "./color-panel-view.tsx";
import { useColorPickerPreferences } from "./preferences.ts";
import "./color-panel.css";

type OpenPanel = {
  readonly id: string;
  /** Tells one opening from the next, so that their edits never share an undo step. */
  readonly session: number;
  readonly selectionKey: string;
  readonly initial: InitialPaint;
  readonly saved: SavedPaints | undefined;
};

type RegisteredTarget = {
  readonly target: ColorPanelTarget;
  readonly anchor: HTMLElement | null;
  readonly token: symbol;
};

type ColorPanelContextValue = {
  readonly openId: string | null;
  readonly register: (entry: RegisteredTarget) => void;
  readonly unregister: (id: string, token: symbol) => void;
  readonly toggle: (entry: RegisteredTarget) => void;
};

const ColorPanelContext = createContext<ColorPanelContextValue | null>(null);

function sameLook(before: RegisteredTarget, now: RegisteredTarget): boolean {
  return (
    before.anchor === now.anchor &&
    before.target.value === now.target.value &&
    before.target.mixed === now.target.mixed &&
    before.target.opacity === now.target.opacity &&
    before.target.opacityMixed === now.target.opacityMixed &&
    before.target.label === now.target.label &&
    before.target.token?.binding === now.target.token?.binding &&
    before.target.token?.mixed === now.target.token?.mixed &&
    before.target.token?.tokens === now.target.token?.tokens
  );
}

/** Provider that coordinates the single floating color picker panel across the whole editor. */
export function ColorPanelProvider({
  selectionKey,
  onStartSample,
  onStep,
  sampling,
  readOnly,
  children,
}: {
  readonly selectionKey: string;
  readonly onStartSample: (onPick: (color: Color) => void) => void;
  readonly onStep: (forward: boolean) => void;
  readonly sampling: boolean;
  readonly readOnly: boolean;
  readonly children: ReactNode;
}): ReactElement {
  const targets = useRef<Map<string, RegisteredTarget>>(new Map());
  const [open, setOpen] = useState<OpenPanel | null>(null);
  // Swatches report changes while React commits, before the state above is updated.
  const current = useRef<OpenPanel | null>(null);
  const sessions = useRef(0);
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const preferences = useColorPickerPreferences();

  const show = useCallback((next: OpenPanel | null) => {
    if (current.current !== null) cancelPreview(targets.current.get(current.current.id)?.target);
    current.current = next;
    setOpen(next);
  }, []);

  const close = useCallback(
    (restoreFocus: boolean) => {
      if (current.current === null) return;
      const anchor = targets.current.get(current.current.id)?.anchor;
      show(null);

      // The picker still holds the focus until React has removed it.
      if (restoreFocus) queueMicrotask(() => anchor?.focus());
    },
    [show],
  );

  // An open picker never writes to a layer that was selected after it.
  useLayoutEffect(() => {
    if (current.current !== null && current.current.selectionKey !== selectionKey) close(false);
  }, [selectionKey, close]);

  useEffect(() => {
    if (readOnly) close(false);
  }, [readOnly, close]);

  const register = useCallback(
    (entry: RegisteredTarget) => {
      const { id } = entry.target;
      const before = targets.current.get(id);
      const opened = current.current?.id === id;

      if (opened && before !== undefined && !samePlace(before.target, entry.target)) close(false);
      targets.current.set(id, entry);

      if (opened && before !== undefined && !sameLook(before, entry)) redraw();
    },
    [close],
  );

  const unregister = useCallback(
    (id: string, token: symbol) => {
      // Wait for the rest of the update, where another swatch can take over the same paint.
      queueMicrotask(() => {
        if (targets.current.get(id)?.token !== token) return;

        if (current.current?.id === id) close(false);
        targets.current.delete(id);
      });
    },
    [close],
  );

  const toggle = useCallback(
    (entry: RegisteredTarget) => {
      if (readOnly) return;
      const { target } = entry;
      targets.current.set(target.id, entry);

      if (current.current?.id === target.id) {
        close(true);

        return;
      }

      sessions.current += 1;
      target.onOpen?.();
      show({
        id: target.id,
        session: sessions.current,
        selectionKey,
        initial: {
          color: target.value,
          mixed: target.mixed === true,
          opacity: target.opacity,
        },
        saved: target.capture?.(),
      });
    },
    [readOnly, selectionKey, close, show],
  );

  const contextValue = useMemo<ColorPanelContextValue>(
    () => ({ openId: open?.id ?? null, register, unregister, toggle }),
    [open?.id, register, unregister, toggle],
  );

  const entry = open === null ? undefined : targets.current.get(open.id);

  return (
    <ColorPanelContext.Provider value={contextValue}>
      {children}
      {open !== null && entry !== undefined
        ? createPortal(
            <FloatingColorPanel
              key={open.session}
              session={open.session}
              target={entry.target}
              latest={() => targets.current.get(open.id)?.target ?? entry.target}
              anchor={entry.anchor}
              initial={open.initial}
              saved={open.saved}
              notation={preferences.value.notation}
              hueRule={preferences.value.hueRule}
              onChangeNotation={(notation) =>
                preferences.update({ ...preferences.value, notation })
              }
              onChangeHueRule={(hueRule) => preferences.update({ ...preferences.value, hueRule })}
              onStartSample={onStartSample}
              onStep={onStep}
              sampling={sampling}
              onClose={close}
            />,
            document.body,
          )
        : null}
    </ColorPanelContext.Provider>
  );
}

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
