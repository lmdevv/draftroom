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
import { Eye, EyeOff, Minus, Plus } from "lucide-react";
import { editLayers } from "./inspector-selection.ts";
import { NumberField } from "./inspector-fields.tsx";
import { ReorderHandle, useReorderDrag } from "./reorder-list.tsx";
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

function retargetFilter(current: LayerFilter, option: FilterOption): LayerFilter {
  if (option.kind === current.kind) return { ...current, target: option.target };

  return defaultFilter(option.kind, option.target, current.visible);
}

/** Ordered CSS layer and backdrop filter stack with drag-to-reorder and single-step commits. */
export function FilterControls({
  layers,
  filters,
}: {
  layers: readonly Layer[];
  filters: NonNullable<Layer["filters"]>;
}) {
  function save(next: readonly LayerFilter[]) {
    editLayers(layers, () => ({ filters: next }));
  }

  function move(from: number, to: number) {
    const item = filters[from];

    if (item === undefined || from === to || to < 0 || to >= filters.length) return;
    save(filters.toSpliced(from, 1).toSpliced(to, 0, item));
  }

  const reorder = useReorderDrag(filters.length, move);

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
        <div className="filter-list" ref={reorder.listRef}>
          {filters.map((filter, index) => {
            const number = String(index + 1);
            const spec = filterSpecs[filter.kind];

            return (
              <div
                key={index}
                className="filter-row reorder-row"
                data-filter-index={index}
                data-visible={filter.visible}
                {...reorder.rowProps(index)}
              >
                <ReorderHandle
                  className="filter-handle"
                  {...reorder.handleProps(index, "Reorder filter " + number)}
                />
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
