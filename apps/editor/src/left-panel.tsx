import "./left-panel.css";
import { useState, type KeyboardEvent, type ReactNode } from "react";
import { type Camera, type DesignFile, type Layer, type LayerId } from "@draftroom/core";
import { ComponentControls } from "./component-controls.tsx";
import type { ComponentDropTarget } from "./component-drop.ts";
import { ComponentLibrary } from "./component-library.tsx";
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
  /** Viewers can inspect layers and browse/search components, but not edit or open Theme tools. */
  readonly readOnly: boolean;
  readonly design: ReactNode;
  readonly components: ReactNode;
  readonly theme: ReactNode;
}) {
  const [visited, setVisited] = useState<ReadonlySet<LeftTab>>(new Set(["design"]));
  const available = readOnly ? tabs.filter((item) => item.id !== "theme") : tabs;
  const activeTab: LeftTab = readOnly && tab === "theme" ? "design" : tab;

  if (!visited.has(activeTab)) setVisited(new Set([...visited, activeTab]));

  const contents = { design, components, theme };

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const at = available.findIndex((item) => item.id === activeTab);

    const target = new Map([
      ["ArrowRight", available[(at + 1) % available.length]],
      ["ArrowLeft", available.at(at - 1)],
      ["Home", available[0]],
      ["End", available.at(-1)],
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
    <aside className="left left-tabbed" data-tab={activeTab}>
      <div role="tablist" aria-label="Left panel" className="left-tabs">
        {available.map(({ id, label, command }) => {
          const shortcut = describeCommand(command);

          return (
            <button
              key={id}
              id={"left-tab-" + id}
              type="button"
              role="tab"
              aria-selected={activeTab === id}
              aria-controls={"left-panel-" + id}
              tabIndex={activeTab === id ? 0 : -1}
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
        {available.map(({ id }) => (
          <div
            key={id}
            id={"left-panel-" + id}
            role="tabpanel"
            aria-labelledby={"left-tab-" + id}
            className="left-panel"
            data-open={activeTab === id}
          >
            {visited.has(id) || activeTab === id ? contents[id] : null}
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

/** List, search, place and edit components across the file. */
export function ComponentsPanel({
  design,
  scene,
  target,
  editable,
  readOnly,
  open,
  camera,
  stage,
  snapPixels,
  focusLayer,
  selectLayer,
  onDropPreview,
}: Selected & {
  readonly readOnly: boolean;
  /** Whether the tab is on screen. */
  readonly open: boolean;
  readonly camera: Camera;
  readonly stage: { readonly current: HTMLElement | null };
  readonly snapPixels: boolean;
  readonly focusLayer: (id: LayerId) => void;
  readonly selectLayer: (id: LayerId) => void;
  readonly onDropPreview: (target: ComponentDropTarget | null) => void;
}) {
  const [libraryError, setLibraryError] = useState<string>();
  const plainFrame = target?.kind === "Frame" && target.group !== true;

  const layer =
    !readOnly &&
    target !== undefined &&
    (target.sourceNodeId !== undefined || (editable && plainFrame))
      ? target
      : undefined;

  return (
    <>
      <ComponentLibrary
        design={design}
        scene={scene}
        selected={target}
        shown={open}
        camera={camera}
        stage={stage}
        snapPixels={snapPixels}
        readOnly={readOnly}
        selectLayer={selectLayer}
        onDropPreview={onDropPreview}
        onError={setLibraryError}
      />
      {libraryError !== undefined ? (
        <p className="components-error" role="alert">
          {libraryError}
        </p>
      ) : null}
      {layer !== undefined ? (
        <ComponentControls
          key={layer.id}
          design={design}
          scene={scene}
          layer={layer}
          focusLayer={focusLayer}
        />
      ) : null}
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
