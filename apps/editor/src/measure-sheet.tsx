import { Effect, MutableRef, Schema } from "effect";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { commit, type Command, type Sheet, type Shown } from "@draftroom/core";
import { indexScene, type Scene } from "./geometry.ts";
import { renderTree } from "./render-tree.tsx";
import { keepEmptiedStacks } from "./stack-size.ts";

/** CSS and geometry from one canvas render. DOM references live only inside the request scope. */
export type MeasuredSheet = {
  readonly scene: Scene;
  readonly elements: ReadonlyMap<string, HTMLElement>;
};

class MeasurementFailed extends Schema.TaggedError<
  MeasurementFailed,
  { readonly brand: unique symbol }
>()("MeasurementFailed", {}) {}

function attach() {
  const host = document.createElement("div");
  host.setAttribute("data-sheet-measure", "");
  host.setAttribute("aria-hidden", "true");
  host.inert = true;
  Object.assign(host.style, {
    position: "fixed",
    left: "0",
    top: "0",
    width: "0",
    height: "0",
    overflow: "hidden",
    visibility: "hidden",
    pointerEvents: "none",
  });
  const root = createRoot(host);
  document.body.append(host);

  return { host, root };
}

function draw(root: Root, sheet: Sheet) {
  const scene = indexScene(sheet);
  flushSync(() => {
    root.render(
      <div className="camera" style={{ transform: "scale(1)" }}>
        {renderTree(scene, null, null, null)}
      </div>,
    );
  });
}

const mount = Effect.try({ try: attach, catch: () => new MeasurementFailed() });

const offscreen = Effect.fn("sheet.offscreen")(function* (sheet: Sheet) {
  const { host, root } = yield* Effect.acquireRelease(mount, (mounted) =>
    Effect.sync(() => mounted.root.unmount()).pipe(
      Effect.ensuring(Effect.sync(() => mounted.host.remove())),
    ),
  );

  yield* Effect.tryPromise({
    try: async () => {
      draw(root, sheet);
      // Start lazy font loads before waiting for their metrics.
      host.getBoundingClientRect();
      await document.fonts.ready;
    },
    catch: () => new MeasurementFailed(),
  });

  return host;
});

/** The canvas leaves out artboards that are far out of view on a large page. */
function isWhole(stage: HTMLElement) {
  return stage.querySelector("[data-culled]") === null;
}

/** Measure layers that are not on the canvas. Fonts that are still loading count as missing. */
export function measureOffscreen(sheet: Sheet): Scene {
  const { host, root } = attach();

  try {
    draw(root, sheet);

    return indexScene(sheet, host);
  } finally {
    root.unmount();
    host.remove();
  }
}

/** Measure at once for an edit that cannot wait. Without a canvas the stored sizes count. */
export function measureNow(sheet: Sheet, stage: HTMLElement | undefined): Scene {
  return stage === undefined || isWhole(stage) ? indexScene(sheet, stage) : measureOffscreen(sheet);
}

/** Read the active canvas in place or mount an inert copy when inactive or partially culled. */
export const measureSheet = Effect.fn("sheet.measure")(function* (
  sheet: Sheet,
  stage: HTMLElement | undefined,
) {
  const live = stage !== undefined && isWhole(stage);
  const container = live ? stage : yield* offscreen(sheet);

  return yield* Effect.try({
    try: (): MeasuredSheet => {
      const scene = indexScene(sheet, container);
      const elements = new Map<string, HTMLElement>();

      for (const element of container.querySelectorAll<HTMLElement>(".camera [data-id]")) {
        if (element.dataset.id !== undefined) elements.set(element.dataset.id, element);
      }

      return { scene, elements };
    },
    catch: () => new MeasurementFailed(),
  });
});

/**
 * Run an edit that can need the sizes on screen. Most edits do not, so the page is measured, and the
 * edit run again, only after it asked for them.
 */
export const withShown = Effect.fn("sheet.withShown")(function* <A, E, R>(
  sheet: Sheet,
  stage: HTMLElement | undefined,
  edit: (shown: Shown) => Effect.Effect<A, E, R>,
) {
  const asked = MutableRef.make(false);

  const draft = yield* edit(() => {
    MutableRef.set(asked, true);

    return new Map();
  });

  if (!MutableRef.get(asked)) return draft;
  const { scene } = yield* Effect.scoped(measureSheet(sheet, stage));

  return yield* edit(() => scene.byId);
});

/** Commit edits to one page with its layers as they are on screen. */
export const commitShown = Effect.fn("sheet.commitShown")(function* (
  sheet: Sheet,
  commands: readonly Command[],
  stage: HTMLElement | undefined,
) {
  return yield* withShown(
    sheet,
    stage,
    Effect.fnUntraced(function* (shown) {
      let next = sheet;

      for (const command of commands) next = yield* commit(next, command, shown);

      return keepEmptiedStacks(sheet, next, shown);
    }),
  );
});
