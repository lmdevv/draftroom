import "./left-panel.css";
import { useState, type KeyboardEvent, type ReactNode } from "react";
import { type Camera, type DesignFile, type Layer, type LayerId } from "@draftroom/core";
import { ComponentControls } from "./component-controls.tsx";
import type { ComponentDropTarget } from "./component-drop.ts";
import { ComponentLibrary } from "./component-library.tsx";
import { describeCommand, shortcutLabel } from "./commands.ts";
import { isMac } from "./editor-menus.tsx";
import type { Scene } from "./geometry.ts";
import { ResizeSeparator } from "./resize-separator.tsx";
import { ThemeControls, currentMode } from "./theme-controls.tsx";
import { ThemeTokensSection } from "./theme-panel.tsx";
import { ActiveMode } from "./token-controls.tsx";

const tabs = [
  { id: "design", label: "Design", command: "tab-design" },
  { id: "components", label: "Components", command: "tab-components" },
  { id: "theme", label: "Theme", command: "tab-theme" },
] as const;

export type LeftTab = (typeof tabs)[number]["id"];

export type SidebarResizeProps = {
  readonly width: number;
  readonly min: number;
  readonly max: number;
  readonly onPreview: (width: number | null) => void;
  readonly onCommit: (width: number) => void;
  readonly onReset: () => void;
};

/**
 * Switch the left panel between the layers, the components and the theme. Visited tabs stay in place
 * behind the open one, which keeps their scroll position and half-finished forms.
 */
export function LeftPanel({
  tab,
  choose,
  design,
  components,
  theme,
  resize,
}: {
  readonly tab: LeftTab;
  readonly choose: (tab: LeftTab) => void;
  readonly design: ReactNode;
  readonly components: ReactNode;
  readonly theme: ReactNode;
  readonly resize?: SidebarResizeProps;
}) {
  const [visited, setVisited] = useState<ReadonlySet<LeftTab>>(new Set(["design"]));

  if (!visited.has(tab)) setVisited(new Set([...visited, tab]));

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
      {resize === undefined ? null : (
        <ResizeSeparator
          orientation="vertical"
          label="Resize left sidebar"
          controls={"left-panel-" + tab}
          className="left-resize-handle"
          title="Drag to resize sidebar. Double-click to reset."
          value={resize.width}
          min={resize.min}
          max={resize.max}
          onPreview={resize.onPreview}
          onCommit={resize.onCommit}
          onReset={resize.onReset}
        />
      )}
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
  visible,
  readOnly = false,
}: Selected & {
  readonly googleFontsEnabled: boolean;
  readonly visible: boolean;
  readonly readOnly?: boolean;
}) {
  const frame =
    !readOnly && editable && target?.kind === "Frame" && target.group !== true ? target : undefined;

  // Without a frame, the panel shows and edits the document's mode.
  const active =
    frame === undefined
      ? design.themeModes?.find((mode) => mode.id === design.themeMode)
      : currentMode(design, scene, frame);

  return (
    <ActiveMode value={active}>
      <div className="theme-panel-shell">
        <ThemeTokensSection
          design={design}
          activeMode={active}
          googleFontsEnabled={googleFontsEnabled}
          visible={visible}
          readOnly={readOnly}
        />
        <ThemeControls
          key={frame?.id}
          design={design}
          readOnly={readOnly}
          {...(frame && { frame })}
        />
      </div>
    </ActiveMode>
  );
}
