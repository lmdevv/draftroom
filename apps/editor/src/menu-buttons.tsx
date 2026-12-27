import { ChevronDown, GalleryVerticalEnd, Menu as MenuIcon } from "lucide-react";
import type { KeyboardEvent, ReactNode } from "react";
import type { MenuAnchor } from "./menu.tsx";

type MenuButtonProps = {
  readonly expanded: boolean;
  readonly open: (anchor: MenuAnchor) => void;
};

function below(button: HTMLElement): MenuAnchor {
  const box = button.getBoundingClientRect();

  return { x: box.left, y: box.bottom + 5 };
}

/** The editor also uses these keys for the selected layers, so they must stop at the button. */
function onMenuKey(event: KeyboardEvent<HTMLButtonElement>, open: MenuButtonProps["open"]) {
  if (event.ctrlKey || event.metaKey || event.altKey) return;

  if (event.key === "ArrowDown") {
    event.preventDefault();
    open(below(event.currentTarget));
  } else if (event.key !== "Enter" && event.key !== " ") return;
  event.stopPropagation();
}

/** A button that opens a menu below itself with a click, Enter, Space or the down arrow. */
export function MenuButton({
  label,
  className,
  expanded,
  open,
  children,
}: MenuButtonProps & {
  readonly label: string;
  readonly className: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={className}
      title={label}
      aria-label={label}
      aria-haspopup="menu"
      aria-expanded={expanded}
      onKeyDown={(event) => onMenuKey(event, open)}
      onClick={(event) => open(below(event.currentTarget))}
    >
      {children}
    </button>
  );
}

/** The logo opens the main menu. Beside the desktop app's own menu it is only an icon. */
export function MainMenuButton({
  compact,
  expanded,
  open,
}: MenuButtonProps & { readonly compact: boolean }) {
  return (
    <MenuButton
      className={compact ? undefined : "brand"}
      label="Main menu"
      expanded={expanded}
      open={open}
    >
      {compact ? (
        <MenuIcon />
      ) : (
        <>
          <GalleryVerticalEnd size={21} />
          Draftroom
        </>
      )}
    </MenuButton>
  );
}

/** Zoom commands and settings, next to the current zoom. */
export function ZoomMenuButton({ expanded, open }: MenuButtonProps) {
  return (
    <MenuButton className="zoom-menu" label="Zoom options" expanded={expanded} open={open}>
      <ChevronDown />
    </MenuButton>
  );
}
