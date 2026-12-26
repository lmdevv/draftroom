/** Workspace chrome visibility, remembering which visible mode to restore after hiding. */
export type InterfaceMode = "full" | "minimal" | { readonly hiddenFrom: "full" | "minimal" };

/** Transition between full, minimal and hidden workspace chrome states. */
export function changeInterface(mode: InterfaceMode, action: "hide" | "minimize"): InterfaceMode {
  if (mode === "full" || mode === "minimal") {
    if (action === "hide") return { hiddenFrom: mode };

    return mode === "full" ? "minimal" : "full";
  }

  return action === "hide" ? mode.hiddenFrom : "minimal";
}
