import "./left-panel.css";
import { useState, type KeyboardEvent, type ReactNode } from "react";
import { Component } from "lucide-react";
import { type DesignFile, type Layer, type LayerId } from "@draftroom/core";
import { ComponentControls } from "./component-controls.tsx";
import { describeCommand, shortcutLabel } from "./commands.ts";
import { isMac } from "./editor-menus.tsx";
import type { Scene } from "./geometry.ts";
import { ThemeControls, currentMode } from "./theme-controls.tsx";
import { ThemeTokensSection } from "./theme-panel.tsx";
import { ActiveMode } from "./token-controls.tsx";

const tabs = [
  { id: "design", label: "Design", command: "tab-design" },
  { id: "components", label: "Components", command: "tab-components" },
  { id: "theme", label: "Theme", command: "tab-theme" },
] as const;

export type LeftTab = (typeof tabs)[number]["id"];

/**
 * Switch the left panel between the layers, the components and the theme. Visited tabs stay in place
 * behind the open one, which keeps their scroll position and half-finished forms.
 */
export function LeftPanel({
  tab,
  choose,
  readOnly,
  design,
  components,
  theme,
}: {
  readonly tab: LeftTab;
  readonly choose: (tab: LeftTab) => void;
  /** Viewers have nothing to edit in the other tabs, so they only get the layers. */
  readonly readOnly: boolean;
  readonly design: ReactNode;
  readonly components: ReactNode;
  readonly theme: ReactNode;
}) {
  const [visited, setVisited] = useState<ReadonlySet<LeftTab>>(new Set(["design"]));

  if (!visited.has(tab)) setVisited(new Set([...visited, tab]));

  if (readOnly) return <aside className="left">{design}</aside>;
  const contents = { design, components, theme };

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const at = tabs.findIndex((item) => item.id === tab);

    const target = new Map([
      ["ArrowRight", tabs[(at + 1) % tabs.length]],
      ["ArrowLeft", tabs.at(at - 1)],
      ["Home", tabs[0]],
      ["End", tabs.at(-1)],
    ]).get(event.key);

    // The editor would use these keys for the selected layers instead of this button.
    if (event.key === "Enter" || event.key === " ") event.stopPropagation();

    if (target === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
    // Arrow keys would also nudge the selected layers.
    event.preventDefault();
    event.stopPropagation();
    choose(target.id);
    document.getElementById("left-tab-" + target.id)?.focus();
  }

  return (
    <aside className="left left-tabbed" data-tab={tab}>
      <div role="tablist" aria-label="Left panel" className="left-tabs">
        {tabs.map(({ id, label, command }) => {
          const shortcut = describeCommand(command);

          return (
            <button
              key={id}
              id={"left-tab-" + id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              aria-controls={"left-panel-" + id}
              tabIndex={tab === id ? 0 : -1}
              title={
                label + (shortcut === undefined ? "" : " (" + shortcutLabel(shortcut, isMac) + ")")
              }
              onKeyDown={onKeyDown}
              onClick={() => choose(id)}
            >
              {label}
            </button>
          );
        })}
      </div>
      <div className="left-panels">
        {tabs.map(({ id }) => (
          <div
            key={id}
            id={"left-panel-" + id}
            role="tabpanel"
            aria-labelledby={"left-tab-" + id}
            className="left-panel"
            data-open={tab === id}
          >
            {visited.has(id) || tab === id ? contents[id] : null}
          </div>
        ))}
      </div>
    </aside>
  );
}

type Selected = {
  readonly design: DesignFile;
  readonly scene: Scene;
  /** The only selected layer, even when it is protected. */
  readonly target: Layer | undefined;
  /** Whether the selected layer can be edited. */
  readonly editable: boolean;
};

/** Create, reuse and edit components for the current selection. */
export function ComponentsPanel({
  design,
  scene,
  target,
  editable,
  focusLayer,
}: Selected & { readonly focusLayer: (id: LayerId) => void }) {
  const hasComponents = design.pages.some((page) =>
    page.layers.some((layer) => layer.componentId !== undefined),
  );

  const plainFrame = target?.kind === "Frame" && target.group !== true;

  const layer =
    target !== undefined && (target.sourceNodeId !== undefined || (editable && plainFrame))
      ? target
      : undefined;

  return (
    <>
      <ComponentControls
        key={layer?.id}
        design={design}
        scene={scene}
        layer={layer}
        focusLayer={focusLayer}
      />
      {hasComponents || layer !== undefined ? null : (
        <div className="left-empty">
          <Component aria-hidden="true" />
          <h2>No components yet</h2>
          <p>Select a frame, then turn it into a component to reuse it across this file.</p>
        </div>
      )}
    </>
  );
}

/** Theme modes, token files, and interactive 11-kind token browser/editor. */
export function ThemePanel({
  design,
  scene,
  target,
  editable,
  googleFontsEnabled,
}: Selected & { readonly googleFontsEnabled: boolean }) {
  const frame = editable && target?.kind === "Frame" && target.group !== true ? target : undefined;

  // Without a frame, the panel shows and edits the document's mode.
  const active =
    frame === undefined
      ? design.themeModes?.find((mode) => mode.id === design.themeMode)
      : currentMode(design, scene, frame);

  return (
    <ActiveMode value={active}>
      <ThemeControls key={frame?.id} design={design} {...(frame && { frame })} />
      <ThemeTokensSection
        design={design}
        activeMode={active}
        googleFontsEnabled={googleFontsEnabled}
      />
    </ActiveMode>
  );
}
