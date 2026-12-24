import "./artboard-presets.css";
import {
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
  type SubmitEvent,
} from "react";
import { Result } from "effect";
import { Frame } from "lucide-react";
import {
  artboardGroups,
  customArtboard,
  maxArtboardDimension,
  type ArtboardSpec,
} from "./artboard.ts";

/** Right inspector panel for creating preset or custom artboards while the Frame tool is active. */
export function ArtboardPresets({
  create,
  cancel,
}: {
  readonly create: (spec: ArtboardSpec) => void;
  readonly cancel: () => void;
}): ReactElement {
  const id = useId();
  const inputs = { width: useRef<HTMLInputElement>(null), height: useRef<HTMLInputElement>(null) };
  const [invalid, setInvalid] = useState<keyof typeof inputs | null>(null);
  const errorId = id + "-error";

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    const spec = customArtboard(
      inputs.width.current?.valueAsNumber ?? NaN,
      inputs.height.current?.valueAsNumber ?? NaN,
    );

    if (Result.isFailure(spec)) {
      setInvalid(spec.failure);
      inputs[spec.failure].current?.focus();

      return;
    }

    create(spec.success);
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    } else if (
      event.target instanceof HTMLInputElement ||
      event.key === "Enter" ||
      event.key === " "
    ) {
      event.stopPropagation();
    }
  }

  function dimension(axis: keyof typeof inputs, label: string, initial: number) {
    return (
      <label className="field artboard-presets-field">
        <span aria-hidden="true">{label}</span>
        <input
          ref={inputs[axis]}
          type="number"
          inputMode="numeric"
          aria-label={"Artboard " + axis}
          aria-invalid={invalid === axis}
          aria-describedby={invalid === axis ? errorId : undefined}
          defaultValue={initial}
          min={1}
          max={maxArtboardDimension}
          step={1}
          onInput={() => {
            if (invalid === axis) setInvalid(null);
          }}
          onKeyDown={handleKeyDown}
        />
      </label>
    );
  }

  return (
    <aside className="right artboard-presets" aria-label="Artboards">
      <section className="artboard-presets-custom">
        <h2 className="artboard-presets-heading">
          <Frame aria-hidden="true" />
          Artboards
        </h2>
        <p className="artboard-presets-hint">Drag on the canvas or choose a size.</p>
        <form className="artboard-presets-form" noValidate onSubmit={handleSubmit}>
          <div className="fields">
            {dimension("width", "W", 1440)}
            {dimension("height", "H", 900)}
          </div>
          <button type="submit" className="artboard-presets-submit" onKeyDown={handleKeyDown}>
            Create artboard
          </button>
          {invalid !== null ? (
            <p id={errorId} className="artboard-presets-error" role="alert">
              Enter a whole number from 1 to {maxArtboardDimension} for {invalid}.
            </p>
          ) : null}
        </form>
      </section>
      <div className="artboard-presets-groups">
        {artboardGroups.map((group, index) => {
          const groupId = id + "-group-" + String(index);

          return (
            <section key={group.name} className="artboard-presets-group" aria-labelledby={groupId}>
              <h3 id={groupId} className="artboard-presets-group-title">
                {group.name}
              </h3>
              <ul className="artboard-presets-list">
                {group.presets.map((preset) => (
                  <li key={preset.name}>
                    <button
                      type="button"
                      className="artboard-presets-item"
                      aria-label={preset.name}
                      title={preset.name}
                      onClick={() => create(preset)}
                      onKeyDown={handleKeyDown}
                    >
                      <span className="artboard-presets-name">{preset.name}</span>
                      <span className="artboard-presets-size" aria-hidden="true">
                        {preset.width} × {preset.height}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </aside>
  );
}
