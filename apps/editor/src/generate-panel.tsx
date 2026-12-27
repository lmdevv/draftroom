import "./generate-panel.css";
import { useEffect, useRef, useState, type ReactElement, type SubmitEvent } from "react";
import { Effect, Schema, Predicate } from "effect";
import { Sparkles, X, Image as ImageIcon, PenTool, Film } from "lucide-react";
import type { LayerId } from "@draftroom/core";
import { defaults, Artwork } from "./artwork.ts";
import { prepareArtwork, type Preview, type ImageTarget } from "./generate-image.ts";

const modes = [
  { format: "png", label: "Image", Icon: ImageIcon },
  { format: "svg", label: "Vector", Icon: PenTool },
  { format: "gif", label: "Animated GIF", Icon: Film },
] as const;

const sizes = [
  { label: "Square · 1∶1", width: 512, height: 512 },
  { label: "Landscape · 16∶9", width: 640, height: 360 },
  { label: "Portrait · 4∶5", width: 400, height: 500 },
];

type Props = {
  readonly fresh: () => LayerId;
  readonly target: ImageTarget | undefined;
  readonly commit: (preview: Preview, target?: ImageTarget) => void;
  readonly openSignal?: number;
};

type Result =
  | { status: "idle" | "pending" }
  | { status: "error"; message: string }
  | { status: "ready"; preview: Preview };

const isStyle = Schema.is(Artwork.fields.style);

const isMotion = Schema.is(Artwork.fields.motion);

/** The form retains settings within this file. Only an explicit insertion changes history. */
export function GeneratePanel({ fresh, target, commit, openSignal = 0 }: Props): ReactElement {
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<symbol | null>(null);
  const lastOpenSignal = useRef(openSignal);
  const [format, setFormat] = useState<Artwork["format"]>("png");
  const [width, setWidth] = useState(String(defaults.width));
  const [height, setHeight] = useState(String(defaults.height));
  const [result, setResult] = useState<Result>({ status: "idle" });

  useEffect(() => {
    if (openSignal === lastOpenSignal.current) return;
    lastOpenSignal.current = openSignal;

    if (target) {
      setWidth(String(Math.min(2048, Math.max(16, target.image.width))));
      setHeight(String(Math.min(2048, Math.max(16, target.image.height))));
    }

    if (dialog.current !== null && !dialog.current.open) dialog.current.showModal();
  }, [openSignal, target]);
  const animated = format === "gif";
  const editable = target && format !== "svg" ? target : undefined;
  const preview = result.status === "ready" ? result.preview : null;
  const pending = result.status === "pending";

  const preset = sizes.find(
    (size) => size.width === Number(width) && size.height === Number(height),
  );

  function reset() {
    request.current = null;
    setResult({ status: "idle" });
  }

  function generate(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);

    const prompt = data.get("prompt"),
      style = animated ? defaults.style : data.get("style"),
      motion = data.get("motion");

    if (!Predicate.isString(prompt) || !isStyle(style) || !isMotion(motion)) return;

    const input = {
      prompt: prompt.trim(),
      width: Number(width),
      height: Number(height),
      format,
      style,
      motion,
      seed: Number(data.get("seed")),
      frames: animated ? Number(data.get("frames")) : defaults.frames,
      delay: animated ? Number(data.get("delay")) : defaults.delay,
    };

    const ticket = Symbol();
    request.current = ticket;
    setResult({ status: "pending" });
    Effect.runFork(
      prepareArtwork(input, fresh).pipe(
        Effect.match({
          onSuccess: (art): Result => ({ status: "ready", preview: art }),
          onFailure: ({ reason }): Result => ({ status: "error", message: reason }),
        }),
        Effect.andThen((next) =>
          Effect.sync(() => {
            if (request.current === ticket) setResult(next);
          }),
        ),
      ),
    );
  }

  function apply(replace?: ImageTarget) {
    if (!preview) return;
    commit(preview, replace);
    dialog.current?.close();
  }

  return (
    <>
      <button
        type="button"
        aria-label="Generate artwork"
        title="Generate artwork"
        aria-haspopup="dialog"
        onClick={() => {
          if (target) {
            setWidth(String(Math.min(2048, Math.max(16, target.image.width))));
            setHeight(String(Math.min(2048, Math.max(16, target.image.height))));
          }

          dialog.current?.showModal();
        }}
      >
        <Sparkles />
      </button>
      <dialog ref={dialog} className="generate" aria-labelledby="generate-title" onClose={reset}>
        <div className="generate-title">
          <h2 id="generate-title">
            <Sparkles />
            Generate artwork
          </h2>
          <button
            type="button"
            aria-label="Close generator"
            onClick={() => dialog.current?.close()}
          >
            <X />
          </button>
        </div>
        <fieldset className="generate-modes" aria-label="Artwork format">
          {modes.map(({ format: value, label, Icon }) => (
            <button
              key={value}
              type="button"
              aria-pressed={value === format}
              onClick={() => {
                reset();
                setFormat(value);
              }}
            >
              <Icon />
              {label}
            </button>
          ))}
        </fieldset>
        <form onSubmit={generate} onChange={reset}>
          <div className="generate-settings">
            <label>
              Prompt
              <textarea
                required
                name="prompt"
                rows={3}
                maxLength={600}
                placeholder={
                  animated ? "Violet ripples in a night sky" : "A coral sunset over rolling waves"
                }
              />
            </label>
            <p>
              {animated
                ? "Try an orbit, ripples or ocean waves."
                : "Try waves, a sunburst, a star badge or a geometric pattern."}
            </p>
            <div className="generate-pair">
              <label>
                Aspect ratio
                <select
                  aria-label="Aspect ratio"
                  value={preset?.label ?? ""}
                  onChange={(event) => {
                    const size = sizes.find((item) => item.label === event.currentTarget.value);

                    if (size) {
                      setWidth(String(size.width));
                      setHeight(String(size.height));
                    }
                  }}
                >
                  <option value="" disabled>
                    Custom
                  </option>
                  {sizes.map((size) => (
                    <option key={size.label}>{size.label}</option>
                  ))}
                </select>
              </label>
              <label>
                Seed
                <input
                  name="seed"
                  type="number"
                  min={0}
                  max={4294967295}
                  defaultValue={defaults.seed}
                  required
                />
              </label>
            </div>
            <div className="generate-pair">
              <label>
                Width
                <input
                  required
                  type="number"
                  min={16}
                  max={2048}
                  value={width}
                  onChange={(e) => setWidth(e.target.value)}
                />
              </label>
              <label>
                Height
                <input
                  required
                  type="number"
                  min={16}
                  max={2048}
                  value={height}
                  onChange={(e) => setHeight(e.target.value)}
                />
              </label>
            </div>
            <div hidden={animated}>
              <label>
                Style
                <select aria-label="Style" name="style">
                  <option value="poster">Gradient poster</option>
                  <option value="flat">Flat color</option>
                  <option value="ink">Monochrome</option>
                </select>
              </label>
            </div>
            <div hidden={!animated}>
              <label>
                Motion
                <select aria-label="Motion" name="motion">
                  <option value="auto">From prompt</option>
                  <option value="orbit">Orbit</option>
                  <option value="tide">Tide</option>
                  <option value="ripple">Ripple</option>
                </select>
              </label>
              <div className="generate-pair">
                <label>
                  Frames
                  <input
                    disabled={!animated}
                    name="frames"
                    required
                    type="number"
                    min={2}
                    max={48}
                    defaultValue={defaults.frames}
                  />
                </label>
                <label>
                  Delay (ms)
                  <input
                    disabled={!animated}
                    name="delay"
                    required
                    type="number"
                    step={10}
                    min={20}
                    max={2000}
                    defaultValue={defaults.delay}
                  />
                </label>
              </div>
            </div>
            <button type="submit" className="generate-primary" disabled={pending}>
              <Sparkles />
              {pending ? "Generating…" : "Generate"}
            </button>
          </div>
          <div className="generate-output">
            <div className="generate-preview" aria-live="polite">
              {preview ? (
                <img src={preview.src} alt="Generated artwork preview" />
              ) : result.status === "error" ? (
                <p role="alert">{result.message}</p>
              ) : (
                <p>{pending ? "Rendering preview…" : "Generate a preview to get started."}</p>
              )}
            </div>
            <p>
              {width} × {height} px · {format.toUpperCase()} · Generated locally
            </p>
            {editable ? (
              <button type="button" disabled={!preview} onClick={() => apply(editable)}>
                Replace selected image
              </button>
            ) : null}
            <button
              type="button"
              disabled={!preview}
              className="generate-primary"
              onClick={() => apply()}
            >
              Insert artwork
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
