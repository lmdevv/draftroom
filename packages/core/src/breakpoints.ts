import { Effect, Schema, Struct } from "effect";
import {
  Breakpoint,
  BreakpointId,
  editableRoots,
  validLayerBreakpoints,
  type Layer,
  type LayerId,
  type Sheet,
} from "./model.ts";
import { fixedSizing, updateLayers } from "./resize.ts";

export { Breakpoint, BreakpointId, validLayerBreakpoints };

/** Recoverable domain error returned when a breakpoint edit violates artboard invariants. */
export class BreakpointError extends Schema.TaggedError<
  BreakpointError,
  { readonly brand: unique symbol }
>()("BreakpointError", { reason: Schema.String }) {}

/** Input accepted when adding a new responsive breakpoint to an artboard. */
export type BreakpointInput = {
  /** Branded identifier unique within the owning artboard. */
  readonly id: BreakpointId;
  /** Human-readable label trimmed before validation and compared case-insensitively. */
  readonly label: string;
  /** Positive finite artboard width in CSS pixels. */
  readonly width: number;
};

/** Optional field updates when modifying an existing breakpoint. */
export type BreakpointPatch = {
  /** Replacement label, trimmed before validation. */
  readonly label?: string;
  /** Replacement positive finite width in CSS pixels. */
  readonly width?: number;
};

/** Tagged command union for single-step artboard breakpoint edits. */
export type BreakpointCommand =
  | {
      readonly kind: "add";
      readonly artboardId: LayerId;
      readonly breakpoint: BreakpointInput;
      readonly activate?: boolean;
    }
  | {
      readonly kind: "update";
      readonly artboardId: LayerId;
      readonly id: BreakpointId;
      readonly label?: string;
      readonly width?: number;
    }
  | {
      readonly kind: "remove";
      readonly artboardId: LayerId;
      readonly id: BreakpointId;
    }
  | {
      readonly kind: "select";
      readonly artboardId: LayerId;
      readonly id: BreakpointId | null;
    };

/** Built-in responsive width presets offered when configuring an artboard. */
export const defaultBreakpointPresets: readonly Breakpoint[] = [
  { id: BreakpointId.make("mobile"), label: "Mobile", width: 375 },
  { id: BreakpointId.make("tablet"), label: "Tablet", width: 768 },
  { id: BreakpointId.make("desktop"), label: "Desktop", width: 1280 },
];

const isBreakpoint = Schema.is(Breakpoint);

/** Returns true when a layer is a top-level non-group frame eligible to own breakpoints. */
export function isBreakpointArtboard(layer: Layer): boolean {
  return layer.parent === null && layer.kind === "Frame" && layer.group !== true;
}

/** Returns the active breakpoint definition on an artboard, if one is currently selected. */
export function activeBreakpointOf(layer: Layer): Breakpoint | undefined {
  if (layer.activeBreakpoint === undefined || layer.breakpoints === undefined) return undefined;

  return layer.breakpoints.find((breakpoint) => breakpoint.id === layer.activeBreakpoint);
}

/** Returns breakpoints ordered from narrowest to widest without mutating the input array. */
export function sortBreakpoints(breakpoints: readonly Breakpoint[]): readonly Breakpoint[] {
  return breakpoints.toSorted((left, right) => left.width - right.width);
}

/** Validates breakpoint invariants across every layer in a persisted document or page. */
export function validDocumentBreakpoints(doc: Pick<Sheet, "layers">): boolean {
  return doc.layers.every(validLayerBreakpoints);
}

function editableArtboard(doc: Sheet, artboardId: LayerId): Effect.Effect<Layer, BreakpointError> {
  const [layer] = editableRoots(doc.layers, new Set([artboardId]));

  if (layer === undefined || !isBreakpointArtboard(layer))
    return Effect.fail(
      new BreakpointError({ reason: "Select a visible, unlocked top-level artboard." }),
    );

  return Effect.succeed(layer);
}

function parseBreakpoint(input: BreakpointInput): Effect.Effect<Breakpoint, BreakpointError> {
  const candidate = {
    id: input.id,
    label: input.label.trim(),
    width: input.width,
  };

  if (!isBreakpoint(candidate))
    return Effect.fail(
      new BreakpointError({ reason: "Enter a non-empty breakpoint name and a positive width." }),
    );

  return Effect.succeed(candidate);
}

function withWidth(layer: Layer, width: number): Layer {
  if (layer.widthSizing !== undefined && layer.widthSizing.mode !== "fixed") {
    return {
      ...layer,
      width,
      widthSizing: fixedSizing(layer.widthSizing),
    };
  }

  return { ...layer, width };
}

/**
 * Computes a pure preview sheet with one artboard resized to `width`, reflowing all
 * pinned descendants in tree order while leaving the original document untouched.
 */
export function resizeArtboardToWidth(doc: Sheet, artboardId: LayerId, width: number): Sheet {
  if (!Number.isFinite(width) || width <= 0) return doc;
  const target = doc.layers.find((layer) => layer.id === artboardId);

  if (target === undefined || !isBreakpointArtboard(target)) return doc;

  if (target.width === width && (target.widthSizing?.mode ?? "fixed") === "fixed") return doc;

  return {
    ...doc,
    layers: updateLayers(doc.layers, (layer) =>
      layer.id === artboardId ? withWidth(layer, width) : layer,
    ),
  };
}

/** Adds a unique responsive breakpoint to a top-level artboard, optionally activating it in one edit. */
export const addBreakpoint = Effect.fn("breakpoints.add")(function* (
  doc: Sheet,
  artboardId: LayerId,
  input: BreakpointInput,
  options?: { readonly activate?: boolean },
): Effect.fn.Return<Sheet, BreakpointError> {
  const artboard = yield* editableArtboard(doc, artboardId);
  const next = yield* parseBreakpoint(input);
  const existing = artboard.breakpoints ?? [];

  if (existing.some((item) => item.id === next.id))
    return yield* new BreakpointError({ reason: "A breakpoint with that ID already exists." });

  if (existing.some((item) => item.label.toLowerCase() === next.label.toLowerCase()))
    return yield* new BreakpointError({ reason: "A breakpoint with that name already exists." });

  const breakpoints = [...existing, next];
  const activate = options?.activate === true;

  return {
    ...doc,
    layers: updateLayers(doc.layers, (layer) => {
      if (layer.id !== artboardId) return layer;

      const updated: Layer = { ...layer, breakpoints };

      return activate ? { ...withWidth(updated, next.width), activeBreakpoint: next.id } : updated;
    }),
  };
});

/** Updates an existing breakpoint's label or width, reflowing pinned children when active width changes. */
export const updateBreakpoint = Effect.fn("breakpoints.update")(function* (
  doc: Sheet,
  artboardId: LayerId,
  id: BreakpointId,
  patch: BreakpointPatch,
): Effect.fn.Return<Sheet, BreakpointError> {
  const artboard = yield* editableArtboard(doc, artboardId);
  const existing = artboard.breakpoints ?? [];
  const index = existing.findIndex((item) => item.id === id);
  const current = existing[index];

  if (current === undefined) return yield* new BreakpointError({ reason: "Breakpoint not found." });

  const next = yield* parseBreakpoint({
    id: current.id,
    label: patch.label ?? current.label,
    width: patch.width ?? current.width,
  });

  if (
    existing.some((item) => item.id !== id && item.label.toLowerCase() === next.label.toLowerCase())
  )
    return yield* new BreakpointError({ reason: "A breakpoint with that name already exists." });

  const isActive = artboard.activeBreakpoint === id;

  if (
    next.label === current.label &&
    next.width === current.width &&
    (!isActive ||
      (artboard.width === next.width && (artboard.widthSizing?.mode ?? "fixed") === "fixed"))
  )
    return doc;

  const breakpoints = existing.with(index, next);

  return {
    ...doc,
    layers: updateLayers(doc.layers, (layer) => {
      if (layer.id !== artboardId) return layer;

      const updated: Layer = { ...layer, breakpoints };

      return isActive ? withWidth(updated, next.width) : updated;
    }),
  };
});

/** Removes a breakpoint from an artboard, clearing active selection if it was active. */
export const removeBreakpoint = Effect.fn("breakpoints.remove")(function* (
  doc: Sheet,
  artboardId: LayerId,
  id: BreakpointId,
): Effect.fn.Return<Sheet, BreakpointError> {
  const artboard = yield* editableArtboard(doc, artboardId);
  const existing = artboard.breakpoints ?? [];

  if (!existing.some((item) => item.id === id))
    return yield* new BreakpointError({ reason: "Breakpoint not found." });

  const remaining = existing.filter((item) => item.id !== id);

  return {
    ...doc,
    layers: doc.layers.map((layer) => {
      if (layer.id !== artboardId) return layer;

      if (remaining.length === 0) return Struct.omit(layer, ["breakpoints", "activeBreakpoint"]);

      const withoutActive =
        layer.activeBreakpoint === id ? Struct.omit(layer, ["activeBreakpoint"]) : layer;

      return { ...withoutActive, breakpoints: remaining };
    }),
  };
});

/**
 * Selects or clears an artboard's active breakpoint in a single undoable edit, resizing
 * the artboard width and reflowing all pinned descendants in tree order.
 */
export const selectBreakpoint = Effect.fn("breakpoints.select")(function* (
  doc: Sheet,
  artboardId: LayerId,
  id: BreakpointId | null,
): Effect.fn.Return<Sheet, BreakpointError> {
  const artboard = yield* editableArtboard(doc, artboardId);

  if (id === null) {
    if (artboard.activeBreakpoint === undefined) return doc;

    return {
      ...doc,
      layers: doc.layers.map((layer) =>
        layer.id === artboardId ? Struct.omit(layer, ["activeBreakpoint"]) : layer,
      ),
    };
  }

  const target = artboard.breakpoints?.find((item) => item.id === id);

  if (target === undefined) return yield* new BreakpointError({ reason: "Breakpoint not found." });

  if (
    artboard.activeBreakpoint === target.id &&
    artboard.width === target.width &&
    (artboard.widthSizing?.mode ?? "fixed") === "fixed"
  )
    return doc;

  return {
    ...doc,
    layers: updateLayers(doc.layers, (layer) => {
      if (layer.id !== artboardId) return layer;

      return { ...withWidth(layer, target.width), activeBreakpoint: target.id };
    }),
  };
});

/** Applies one typed breakpoint command to a sheet and returns the validated next sheet. */
export function changeBreakpoint(
  doc: Sheet,
  command: BreakpointCommand,
): Effect.Effect<Sheet, BreakpointError> {
  switch (command.kind) {
    case "add":
      return addBreakpoint(
        doc,
        command.artboardId,
        command.breakpoint,
        command.activate === undefined ? undefined : { activate: command.activate },
      );
    case "update": {
      const patch: BreakpointPatch = {
        ...(command.label !== undefined && { label: command.label }),
        ...(command.width !== undefined && { width: command.width }),
      };

      return updateBreakpoint(doc, command.artboardId, command.id, patch);
    }

    case "remove":
      return removeBreakpoint(doc, command.artboardId, command.id);
    case "select":
      return selectBreakpoint(doc, command.artboardId, command.id);
  }

  return command satisfies never;
}
