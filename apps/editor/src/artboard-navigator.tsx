import "./artboard-navigator.css";
import {
  useId,
  useLayoutEffect,
  type ClipboardEvent,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { LayoutGrid, Lock } from "lucide-react";
import type { Layer, LayerId } from "@draftroom/core";
import { RenderedSize } from "./resize-controls.tsx";
import { useSidebarMenu } from "./sidebar-menu.ts";

type ArtboardNavigatorProps = {
  readonly artboards: readonly Layer[];
  readonly stage: RefObject<HTMLElement | null>;
  readonly selection: ReadonlySet<LayerId>;
  readonly jump: (layer: Layer) => void;
};

function blockClipboard(event: ClipboardEvent<HTMLDialogElement>) {
  event.stopPropagation();
  event.preventDefault();
}

export function ArtboardNavigator({ artboards, stage, selection, jump }: ArtboardNavigatorProps) {
  const id = useId();
  const { triggerRef, menuRef, menuOpen, handleMenuToggle, toggleMenu } = useSidebarMenu();
  const empty = artboards.length === 0;

  function dismiss() {
    menuRef.current?.hidePopover();
    triggerRef.current?.focus({ preventScroll: true });
  }

  useLayoutEffect(() => {
    const menu = menuRef.current;

    if (!menuOpen || !menu) return;

    if (empty) {
      menu.hidePopover();

      return;
    }

    const current =
      menu.querySelector<HTMLButtonElement>('button[aria-current="true"]') ??
      menu.querySelector("button");

    current?.focus();
  }, [menuOpen, menuRef, empty]);

  function navigate(event: KeyboardEvent<HTMLDialogElement>) {
    event.stopPropagation();

    if (event.key === "Escape") {
      event.preventDefault();
      dismiss();

      return;
    }

    const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
    const index = buttons.findIndex((item) => item === event.target);
    let next: number;

    switch (event.key) {
      case "Home":
        next = 0;
        break;
      case "End":
        next = buttons.length - 1;
        break;
      case "ArrowDown":
        next = (index + 1) % buttons.length;
        break;
      case "ArrowUp":
        next = index <= 0 ? buttons.length - 1 : index - 1;
        break;
      default:
        return;
    }

    event.preventDefault();
    buttons[next]?.focus();
  }

  return (
    <>
      <button
        type="button"
        ref={triggerRef}
        className="artboard-navigator-trigger"
        aria-label="Artboards"
        aria-expanded={menuOpen}
        aria-controls={id}
        aria-haspopup="dialog"
        popoverTarget={id}
        onClick={toggleMenu}
        title="Artboards"
        disabled={empty}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") event.stopPropagation();
        }}
      >
        <LayoutGrid aria-hidden="true" />
      </button>
      <dialog
        ref={menuRef}
        id={id}
        className="artboard-navigator-popover"
        popover="auto"
        aria-label="Artboards"
        onToggle={handleMenuToggle}
        onKeyDown={navigate}
        onCopy={blockClipboard}
        onCut={blockClipboard}
        onPaste={blockClipboard}
      >
        <div className="artboard-navigator-header">
          <span>Artboards</span>
          <span aria-hidden="true">{artboards.length}</span>
        </div>
        <ul className="artboard-navigator-list">
          {menuOpen &&
            artboards.map((layer) => {
              const name = layer.name || "Untitled";

              return (
                <li key={layer.id}>
                  <button
                    type="button"
                    className="artboard-navigator-item"
                    aria-label={"Go to " + name}
                    aria-current={selection.has(layer.id) ? "true" : undefined}
                    title={name}
                    onClick={() => {
                      dismiss();
                      jump(layer);
                    }}
                  >
                    <span className="artboard-navigator-name">{name}</span>
                    {layer.locked ? <Lock aria-hidden="true" /> : null}
                    {layer.widthSizing || layer.heightSizing ? (
                      <RenderedSize layer={layer} stage={stage} />
                    ) : (
                      <span className="rendered-size">
                        {Math.round(layer.width)} × {Math.round(layer.height)}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
        </ul>
      </dialog>
    </>
  );
}
