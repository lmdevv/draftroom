import {
  copyLayers,
  descendants,
  type Layer,
  type LayerId,
  type PasteMode,
  type Point,
  type Sheet,
} from "@draftroom/core";
import { axis, contentOffset, duplicateOffset, type Scene } from "./geometry.ts";
import { freezeFill } from "./sizing.ts";
import { enclosingBox, relativePose } from "./hierarchy.ts";

/** Detach only the editable roots. Descendants retain their saved layout, pins and protection. */
export function detachBranches(
  sheet: Sheet,
  scene: Scene,
  roots: readonly Layer[],
): readonly Layer[] {
  const ids = new Set(roots.map((root) => root.id));
  const included = descendants(sheet, ids);
  const siblings = roots.every((root) => root.parent === roots[0]?.parent);

  const layers: Layer[] = [];

  for (const item of sheet.layers) {
    if (!included.has(item.id)) continue;

    if (!ids.has(item.id)) {
      layers.push(item);
      continue;
    }

    const layer = scene.byId.get(item.id) ?? item;
    const pose = siblings ? {} : relativePose(scene, layer, null, { x: 0, y: 0 });
    layers.push({ ...layer, ...pose, parent: null });
  }

  return layers;
}

function destination(
  scene: Scene,
  selection: readonly Layer[],
  center: Point,
  roots: readonly Layer[],
) {
  const target = selection[0];

  if (target === undefined) return { parent: null, center };

  if (
    selection.length === 1 &&
    target.kind === "Frame" &&
    target.group !== true &&
    !roots.some((root) => root.id === target.id)
  ) {
    const frame = scene.byId.get(target.id) ?? target;
    const offset = contentOffset(scene, frame);

    return {
      parent: frame.id,
      center: { x: frame.width / 2 + offset.x, y: frame.height / 2 + offset.y },
    };
  }

  if (!selection.every((layer) => layer.parent === target.parent)) return { parent: null, center };
  const bounds = enclosingBox(selection.map((item) => scene.byId.get(item.id) ?? item));

  return {
    parent: target.parent,
    center: {
      x: bounds.x + bounds.width / 2 + duplicateOffset,
      y: bounds.y + bounds.height / 2 + duplicateOffset,
    },
  };
}

/** Move the clipboard's entire envelope as one unit, then remap all internal links. */
export function placeBranches(
  layers: readonly Layer[],
  scene: Scene,
  selection: readonly Layer[],
  center: Point,
  fresh: () => LayerId,
) {
  const roots = layers.filter((layer) => layer.parent === null);
  const bounds = enclosingBox(roots);
  const at = destination(scene, selection, center, roots);
  const dx = at.center.x - bounds.width / 2 - bounds.x;
  const dy = at.center.y - bounds.height / 2 - bounds.y;

  return copyLayers(layers, fresh, (root) => ({
    x: root.x + dx,
    y: root.y + dy,
    parent: at.parent,
    pins: at.parent === null ? null : (root.pins ?? null),
  }));
}

export const styleCommands = [
  { action: "copyStyles", label: "Copy styles", key: "C" },
  { action: "pasteStyles", label: "Paste styles", key: "V" },
] as const;

export type StyleAction = (typeof styleCommands)[number]["action"];

export type TransferAction = "copy" | "cut" | PasteMode | StyleAction;

/** Alt+Shift preserves Alt+C for clipping and Ctrl+Alt+V for vertical distribution. */
export function styleShortcut(event: KeyboardEvent): StyleAction | undefined {
  if (!event.altKey || event.getModifierState("AltGraph")) return undefined;
  const mac = event.metaKey && !event.ctrlKey && !event.shiftKey;
  const alternate = !event.ctrlKey && !event.metaKey && event.shiftKey;

  if (!mac && !alternate) return undefined;

  return styleCommands.find((item) => event.code === "Key" + item.key)?.action;
}

export function styleKeys(key: (typeof styleCommands)[number]["key"]) {
  return "Meta+Alt+" + key + " Alt+Shift+" + key;
}

/** Match both shortcuts even when the keyboard layout changes Shift's character. */
export function placementShortcut(event: KeyboardEvent): PasteMode | undefined {
  if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey) return undefined;

  if (event.code === "KeyV") return "overlay";

  if (event.code === "KeyR") return "replace";

  return undefined;
}

/** Place each independent copy in the target's own coordinate system. */
export function targetedCopies(
  source: readonly Layer[],
  scene: Scene,
  mode: PasteMode,
  fresh: () => LayerId,
) {
  const bounds = enclosingBox(source.filter((layer) => layer.parent === null));
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;

  return (target: Layer) => {
    const measured = scene.byId.get(target.id) ?? target;
    const parent = target.parent === null ? undefined : scene.byId.get(target.parent);
    const overlayInStack = mode === "overlay" && axis(parent) !== undefined;
    const dx = measured.x + measured.width / 2 - cx;
    const dy = measured.y + measured.height / 2 - cy;

    return copyLayers(source, fresh, (root) => ({
      ...freezeFill(root),
      x: root.x + dx,
      y: root.y + dy,
      parent: target.parent,
      pins: target.pins ?? (overlayInStack ? { horizontal: "start", vertical: "start" } : null),
    }));
  };
}
