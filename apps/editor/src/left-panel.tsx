import "./left-panel.css";
import { useState, type KeyboardEvent, type ReactNode } from "react";
import { Component, Palette } from "lucide-react";
import { Effect } from "effect";
import {
  encodeTheme,
  tokenValue,
  type DesignFile,
  type Layer,
  type LayerId,
} from "@draftroom/core";
import { ComponentControls } from "./component-controls.tsx";
import { describeCommand, shortcutLabel } from "./commands.ts";
import { isMac } from "./editor-menus.tsx";
import type { Scene } from "./geometry.ts";
import { session } from "./session.ts";
import { starterTheme } from "./starter-theme.ts";
import { ThemeControls, currentMode } from "./theme-controls.tsx";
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

const starterText = Effect.fn("theme.starter")(function* (design: DesignFile) {
  return yield* encodeTheme({ ...design, ...starterTheme });
});

/** Add the starter tokens as one undo step. */
function addStarterTheme(design: DesignFile) {
  Effect.runSync(
    starterText(design).pipe(
      Effect.match({
        onFailure: (error) => session.reportNotice(error.reason),
        onSuccess: (text) => {
          session.pasteThemeText(text);
          session.reportNotice("Added the starter theme.");
        },
      }),
    ),
  );
}

/** Theme modes, token files and a read-only overview of the tokens in this file. */
export function ThemePanel({ design, scene, target, editable }: Selected) {
  const frame = editable && target?.kind === "Frame" && target.group !== true ? target : undefined;

  const active = frame === undefined ? undefined : currentMode(design, scene, frame);
  const colors = design.colorTokens ?? [];
  const numbers = design.numberVariables ?? [];
  const types = design.typographyTokens ?? [];
  const mode = frame === undefined ? design.themeMode : active?.id;

  const empty =
    colors.length + numbers.length + types.length + (design.themeModes?.length ?? 0) === 0;

  return (
    <ActiveMode value={active}>
      <ThemeControls key={frame?.id} design={design} {...(frame && { frame })} />
      {empty ? (
        <div className="left-empty">
          <Palette aria-hidden="true" />
          <h2>No tokens yet</h2>
          <p>Create one from a layer’s fill, type or size, or begin with a small set.</p>
          <button type="button" className="left-action" onClick={() => addStarterTheme(design)}>
            Use starter theme
          </button>
        </div>
      ) : (
        <>
          {colors.length === 0 ? null : (
            <TokenList title="Colors">
              {colors.map((token) => {
                const value = tokenValue(token, mode);

                return (
                  <li key={token.id}>
                    <i style={{ background: value }} />
                    <span>{token.name}</span>
                    <small>{value}</small>
                  </li>
                );
              })}
            </TokenList>
          )}
          {numbers.length === 0 ? null : (
            <TokenList title="Numbers">
              {numbers.map((token) => (
                <li key={token.id}>
                  <span>{token.name}</span>
                  <small>{tokenValue(token, mode)} px</small>
                </li>
              ))}
            </TokenList>
          )}
          {types.length === 0 ? null : (
            <TokenList title="Type">
              {types.map((token) => {
                const { fontSize, typography } = tokenValue(token, mode);

                return (
                  <li key={token.id}>
                    <span>{token.name}</span>
                    <small>
                      {fontSize} px · {typography.weight}
                    </small>
                  </li>
                );
              })}
            </TokenList>
          )}
        </>
      )}
    </ActiveMode>
  );
}

function TokenList({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="token-list">
      <h2>{title}</h2>
      <ul>{children}</ul>
    </section>
  );
}
