import type { KeyboardEvent } from "react";

/** The editor also uses Enter and Space for the selected layers, so they must stop at the button. */
export function stopActivationKeys(event: KeyboardEvent<HTMLElement>): void {
  if (event.key === "Enter" || event.key === " ") event.stopPropagation();
}
