import { useLayoutEffect, useRef, useState, type MouseEvent, type ToggleEvent } from "react";

const VIEWPORT_MARGIN = 8;

const MENU_GAP = 6;

function positionMenu(trigger: HTMLButtonElement, menu: HTMLDialogElement) {
  const rect = trigger.getBoundingClientRect();

  const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - menu.offsetWidth - VIEWPORT_MARGIN);

  const left = Math.max(VIEWPORT_MARGIN, Math.min(rect.right - menu.offsetWidth, maxLeft));

  const maxTop = Math.max(
    VIEWPORT_MARGIN,
    window.innerHeight - menu.offsetHeight - VIEWPORT_MARGIN,
  );

  const below = rect.bottom + MENU_GAP;
  const above = rect.top - menu.offsetHeight - MENU_GAP;

  const preferredTop =
    below + menu.offsetHeight <= window.innerHeight - VIEWPORT_MARGIN ? below : above;

  const top = Math.max(VIEWPORT_MARGIN, Math.min(preferredTop, maxTop));

  menu.style.left = `${String(Math.round(left))}px`;
  menu.style.top = `${String(Math.round(top))}px`;
}

/** Keep a sidebar popover beside its trigger as the sidebar scrolls or resizes. */
export function useSidebarMenu() {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDialogElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  useLayoutEffect(() => {
    if (!menuOpen) return undefined;
    const menu = menuRef.current;
    const trigger = triggerRef.current;

    if (!menu || !trigger) return undefined;

    const position = () => positionMenu(trigger, menu);

    const onScroll = (event: Event) => {
      if (event.target instanceof Node && menu.contains(event.target)) return;
      position();
    };

    position();
    const observer = new ResizeObserver(position);
    observer.observe(menu);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", onScroll, true);

    return () => {
      observer.disconnect();
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [menuOpen]);

  function handleMenuToggle(event: ToggleEvent<HTMLDialogElement>) {
    setMenuOpen(event.newState === "open");
  }

  // Keyboard navigation needs focus immediately, even if the browser combines toggle events.
  function toggleMenu(event: MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    const menu = menuRef.current;

    if (!menu) return;
    menu.togglePopover({ source: event.currentTarget });
    setMenuOpen(menu.matches(":popover-open"));
  }

  return { triggerRef, menuRef, menuOpen, handleMenuToggle, toggleMenu };
}
