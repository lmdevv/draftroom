import { useState, type DragEvent } from "react";
import {
  defaultFilter,
  filterKinds,
  nextFilter,
  filterSpecs,
  filterTargets,
  type FilterKind,
  type FilterTarget,
  type Layer,
  type LayerFilter,
} from "@draftroom/core";
import { Eye, EyeOff, GripVertical, Minus, Plus } from "lucide-react";
import { editLayers } from "./inspector-selection.ts";
import { NumberField } from "./inspector-fields.tsx";
import "./filter-controls.css";

type FilterOption = {
  readonly key: string;
  readonly target: FilterTarget;
  readonly kind: FilterKind;
  readonly label: string;
};

const filterOptionsByTarget: Readonly<Record<FilterTarget, readonly FilterOption[]>> = {
  layer: filterKinds.map((kind) => ({
    key: "layer:" + kind,
    target: "layer",
    kind,
    label: filterSpecs[kind].label,
  })),
  backdrop: filterKinds.map((kind) => ({
    key: "backdrop:" + kind,
    target: "backdrop",
    kind,
    label: "Backdrop " + filterSpecs[kind].label.toLowerCase(),
  })),
};

const optionByKey = new Map<string, FilterOption>(
  filterTargets.flatMap((target) =>
    filterOptionsByTarget[target].map((option) => [option.key, option] as const),
  ),
);

type DropEdge = "above" | "below";

/** Near the middle of a row, the dragged filter takes that row's place. */
function dropEdgeOf(from: number, to: number, ratio: number): DropEdge {
  if (ratio < 0.35) return "above";

  if (ratio > 0.65) return "below";

  return from < to ? "below" : "above";
}

function dropIndex(from: number, to: number, edge: DropEdge): number {
  const slot = edge === "above" ? to : to + 1;

  return from < slot ? slot - 1 : slot;
}

function retargetFilter(current: LayerFilter, option: FilterOption): LayerFilter {
  if (option.kind === current.kind) return { ...current, target: option.target };

  return defaultFilter(option.kind, option.target, current.visible);
}

function dragRatio(event: DragEvent<HTMLElement>): number {
  const box = event.currentTarget.getBoundingClientRect();

  return box.height > 0 ? (event.clientY - box.top) / box.height : 0.5;
}

/** Ordered CSS layer and backdrop filter stack with drag-to-reorder and single-step commits. */
export function FilterControls({
  layers,
  filters,
}: {
  layers: readonly Layer[];
  filters: NonNullable<Layer["filters"]>;
}) {
  const [dragging, setDragging] = useState<number | null>(null);

  const [dropTarget, setDropTarget] = useState<
    { readonly index: number; readonly edge: DropEdge } | undefined
  >(undefined);

  function save(next: readonly LayerFilter[]) {
    editLayers(layers, () => ({ filters: next }));
  }

  function endDrag() {
    setDragging(null);
    setDropTarget(undefined);
  }

  function move(from: number, to: number) {
    const item = filters[from];

    if (item === undefined || from === to || to < 0 || to >= filters.length) return;
    save(filters.toSpliced(from, 1).toSpliced(to, 0, item));
  }

  return (
    <section className="filter-controls">
      <div className="fill-head">
        <h2>Filters</h2>
        <button
          type="button"
          className="fill-toggle"
          title="Add filter"
          aria-label="Add filter"
          onClick={() => save([...filters, nextFilter(filters)])}
        >
          <Plus aria-hidden="true" />
        </button>
      </div>
      {filters.length > 0 ? (
        <div className="filter-list">
          {filters.map((filter, index) => {
            const number = String(index + 1);
            const spec = filterSpecs[filter.kind];
            const isDragging = dragging === index;
            const dropEdge = dropTarget?.index === index ? dropTarget.edge : undefined;

            return (
              <div
                key={index}
                className="filter-row"
                data-filter-index={index}
                data-visible={filter.visible}
                data-dragging={isDragging ? "true" : undefined}
                data-drop-edge={dropEdge}
                onDragOver={(event) => {
                  if (dragging === null || dragging === index) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                  const edge = dropEdgeOf(dragging, index, dragRatio(event));
                  setDropTarget((current) =>
                    current?.index === index && current.edge === edge ? current : { index, edge },
                  );
                }}
                onDragLeave={(event) => {
                  if (
                    event.relatedTarget instanceof Node &&
                    event.currentTarget.contains(event.relatedTarget)
                  )
                    return;
                  setDropTarget((current) => (current?.index === index ? undefined : current));
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  const fallback = Number.parseInt(event.dataTransfer.getData("text/plain"), 10);
                  const from = dragging ?? (Number.isInteger(fallback) ? fallback : null);
                  const ratio = dragRatio(event);
                  endDrag();

                  if (from === null || from === index) return;
                  move(from, dropIndex(from, index, dropEdgeOf(from, index, ratio)));
                }}
              >
                <button
                  type="button"
                  className="filter-handle"
                  draggable
                  aria-label={"Reorder filter " + number}
                  title="Drag to reorder"
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", String(index));
                    setDragging(index);
                  }}
                  onDragEnd={endDrag}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowUp" && index > 0) {
                      event.preventDefault();
                      move(index, index - 1);
                    } else if (event.key === "ArrowDown" && index < filters.length - 1) {
                      event.preventDefault();
                      move(index, index + 1);
                    }
                  }}
                >
                  <GripVertical aria-hidden="true" />
                </button>
                <select
                  className="filter-type"
                  aria-label={"Filter " + number + " type"}
                  value={filter.target + ":" + filter.kind}
                  onChange={(event) => {
                    const picked = optionByKey.get(event.currentTarget.value);

                    if (picked !== undefined)
                      save(filters.with(index, retargetFilter(filter, picked)));
                  }}
                >
                  <optgroup label="Layer">
                    {filterOptionsByTarget.layer.map((option) => (
                      <option key={option.key} value={option.key}>
                        {option.label}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Backdrop">
                    {filterOptionsByTarget.backdrop.map((option) => (
                      <option key={option.key} value={option.key}>
                        {option.label}
                      </option>
                    ))}
                  </optgroup>
                </select>
                <button
                  type="button"
                  className="fill-toggle"
                  title={filter.visible ? "Hide filter" : "Show filter"}
                  aria-label={"Show filter " + number}
                  aria-pressed={filter.visible}
                  onClick={() => save(filters.with(index, { ...filter, visible: !filter.visible }))}
                >
                  {filter.visible ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
                </button>
                <button
                  type="button"
                  className="fill-toggle"
                  title="Remove filter"
                  aria-label={"Remove filter " + number}
                  onClick={() => save(filters.toSpliced(index, 1))}
                >
                  <Minus aria-hidden="true" />
                </button>
                <NumberField
                  label={"Filter " + number + " value"}
                  caption={spec.unit}
                  value={filter.value}
                  min={spec.min ?? Number.MIN_SAFE_INTEGER}
                  max={spec.max ?? Number.MAX_SAFE_INTEGER}
                  onCommit={(value) => save(filters.with(index, { ...filter, value }))}
                />
              </div>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
