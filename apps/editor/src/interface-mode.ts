/** Workspace chrome visibility, remembering which visible mode to restore after hiding. */
export type InterfaceMode = "full" | "minimal" | { readonly hiddenFrom: "full" | "minimal" };

/** Match workspace visibility shortcuts without colliding with text formatting modifiers. */
export function interfaceShortcut(
  event: Pick<KeyboardEvent, "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">,
): "hide" | "minimize" | undefined {
  if (event.altKey) return undefined;
  const command = event.ctrlKey || event.metaKey;

  if (command && !event.shiftKey && event.code === "Period") return "hide";

  if (!command && event.shiftKey && (event.code === "Period" || event.code === "Backslash"))
    return "minimize";

  return undefined;
}

/** Transition between full, minimal and hidden workspace chrome states. */
export function changeInterface(mode: InterfaceMode, action: "hide" | "minimize"): InterfaceMode {
  if (mode === "full" || mode === "minimal") {
    if (action === "hide") return { hiddenFrom: mode };

    return mode === "full" ? "minimal" : "full";
  }

  return action === "hide" ? mode.hiddenFrom : "minimal";
}
