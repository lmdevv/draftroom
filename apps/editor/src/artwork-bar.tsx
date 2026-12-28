import "./artwork-bar.css";
import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type Ref,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { Effect, Schema, Predicate } from "effect";
import { ArrowUp, Ellipsis, KeyRound, WandSparkles, X } from "lucide-react";
import {
  flowAxis,
  svgGroupIds,
  type ImageFill,
  type Layer,
  type LayerId,
  type Point,
  type Sheet,
} from "@draftroom/core";
import { ArtworkSettings } from "./artwork-settings.tsx";
import { choices, modelNames } from "./artwork-models.ts";
import { connection, liveBatch } from "./live-artwork.ts";
import { Ratio, cutout, sharedRatios, type Connection } from "./openrouter-protocol.ts";
import { selectionReference, originalReference } from "./artwork-reference.ts";
import { ImageColors, imageColors } from "./image-colors.tsx";
import { canVectorize, extractImageRaster } from "./vectorize.ts";
import { VectorizeDialog } from "./vectorize-dialog.tsx";
import type { GenerateHandle } from "./generate-panel.tsx";
import {
  displacedReason,
  nameFromPrompt,
  unchangedImage,
  type ImageTarget,
  type Preview,
} from "./generate-image.ts";
import {
  artworkPlaceholderSize,
  landingSpot,
  nextArtworkSpot,
  type ImagePlaceholderBatch,
} from "./image-placeholders.ts";
import { session } from "./session.ts";
import { collab } from "./collab-client.ts";
import { orderedFills, paintPatch } from "./fill-stack.ts";

type Props = {
  readonly ref: Ref<GenerateHandle>;
  readonly stage: RefObject<HTMLElement | null>;
  readonly sheet: Sheet;
  readonly members: readonly Layer[];
  readonly index: number;
  readonly target: ImageTarget | undefined;
  readonly fresh: () => LayerId;
  readonly focus: (ids: readonly LayerId[]) => void;
  readonly offline: GenerateHandle["open"];
  readonly onPlaceholders?: (batches: readonly ImagePlaceholderBatch[]) => void;
};

type Mode = "image" | "svg";

type Tool = "create" | "menu" | "cutout" | "trace" | readonly string[];

type ActiveJob = {
  readonly id: string;
  readonly label: string;
  /** What was asked for. Equal requests have equal keys. */
  readonly key: string;
  readonly placeholder?: ImagePlaceholderBatch;
};

/** A request that can still be stopped, and the place kept for its pictures. */
type Running = {
  readonly controller: AbortController;
  readonly placeholder: ImagePlaceholderBatch | undefined;
};

/** The places kept on the page that is shown. */
function placesOnPage(running: Iterable<Running>): readonly ImagePlaceholderBatch[] {
  const { file, design } = session.get();

  return Array.from(running).flatMap(({ placeholder }) =>
    placeholder?.file === file && placeholder.pageId === design.activePageId ? [placeholder] : [],
  );
}

/** A double click or a held Enter key must not pay for the same artwork again. */
const repeatDelayMs = 1000;

/** Space between the pictures of one request. */
const artworkGap = 32;

/** Place on the page as it is now, because it can change while a paid request runs. */
function place(previews: readonly Preview[], at: Point, focus: Props["focus"]) {
  const { sheet } = session.get();
  let { x } = at;

  const ids: LayerId[] = [];

  const layers = previews.flatMap(({ layers: [root, ...children] }) => {
    ids.push(root.id);
    const positioned = { ...root, x, y: at.y };
    x += root.width + artworkGap;

    return [positioned, ...children];
  });

  if (layers.length === 0) return;
  session.dispatch({ kind: "add", layers });

  if (session.get().sheet !== sheet) focus(ids);
}

/** Swap the image the request was made for. Returns false when it changed or was deleted meanwhile. */
function replaceImage(target: ImageTarget, fill: ImageFill): boolean {
  const current = unchangedImage(session.get().sheet.layers, target);

  if (current === undefined) return false;
  const { layer, index, image } = current;

  const patch = paintPatch(layer, index, {
    fill: { ...image, src: fill.src, width: fill.width, height: fill.height },
  });

  session.dispatch({ kind: "change", edits: new Map([[layer.id, patch]]) });

  const edited = session.get().sheet.layers.find(({ id }) => id === layer.id);
  const placed = edited && orderedFills(edited)[index]?.fill;

  return (
    placed !== undefined &&
    !Predicate.isString(placed) &&
    placed.kind === "image" &&
    placed.src === fill.src
  );
}

/** Only the explicit submit gesture may issue paid requests. Pending results never enter history. */
export function ArtworkBar({
  ref,
  stage,
  sheet,
  members,
  index,
  target,
  fresh,
  focus,
  offline,
  onPlaceholders,
}: Props): ReactElement {
  const [mode, setMode] = useState<Mode>("image");
  const [tool, setTool] = useState<Tool>("create");
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState(false);
  const [state, setState] = useState<Connection>();
  const [canConfigure, setCanConfigure] = useState(false);
  const [prompts, setPrompts] = useState({ image: "", svg: "" });
  const [selected, setSelected] = useState({ image: 0, svg: 0 });
  const [ratio, setRatio] = useState<Ratio>("1:1");
  const [jobs, setJobs] = useState<readonly ActiveJob[]>([]);
  const [error, setError] = useState("");
  const requests = useRef(new Map<string, Running>());
  const lastAttempt = useRef(0);
  const prompt = useRef<HTMLInputElement>(null);
  const choice = choices[mode][selected[mode]] ?? choices[mode][0];
  const connected = state !== undefined && state.storage !== "none";

  const ratios = connected ? sharedRatios(state, choice.models) : Ratio.literals;

  // Keep the user's ratio for the next model that supports it.
  const chosenRatio = ratios.includes(ratio) ? ratio : ratios[0];

  const active = target !== undefined || !Predicate.isString(tool) ? tool : "create";
  const svgGroups = useMemo(() => svgGroupIds(sheet.layers), [sheet.layers]);

  const removing = active === "cutout";

  const unavailable = (item: typeof choice) =>
    connected &&
    (item.models.every((id) => !state.available.includes(id)) ||
      (item.format === "gif" && !state.gif));

  const disabled = removing
    ? state?.available.includes(cutout) !== true
    : unavailable(choice) || prompts[mode].trim() === "";

  function cancelJob(id: string) {
    const request = requests.current.get(id);

    if (request === undefined) return;
    requests.current.delete(id);
    request.controller.abort();
    setJobs((current) => current.filter((job) => job.id !== id));
  }

  function cancelAll() {
    for (const { controller } of requests.current.values()) controller.abort();
    requests.current.clear();
    setJobs([]);
  }

  function close() {
    cancelAll();
    setOpen(false);
    setSettings(false);
    setError("");
  }

  function show(next: Mode) {
    if (!open) {
      setState(undefined);
      setCanConfigure(false);
    }

    setOpen(true);
    setMode(next);
    setTool("create");
    setError("");
  }

  useImperativeHandle(ref, () => ({ open: (format) => show(format === "svg" ? "svg" : "image") }));

  useLayoutEffect(() => {
    if (!open) return undefined;
    const controller = new AbortController();
    const activeRequests = requests.current;

    Effect.runFork(
      connection("status").pipe(
        Effect.match({
          onFailure: ({ reason, code }) => {
            setCanConfigure(code === "storage");
            setState(undefined);
            setError(reason);
          },
          onSuccess: (next) => {
            setCanConfigure(true);
            setState(next);
          },
        }),
      ),
      { signal: controller.signal },
    );

    return () => {
      controller.abort();

      for (const request of activeRequests.values()) request.controller.abort();
      activeRequests.clear();
      setJobs([]);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (open && active === "create") prompt.current?.focus();
  }, [open, active, mode]);

  useEffect(() => {
    onPlaceholders?.(
      jobs.flatMap((job) => (job.placeholder !== undefined ? [job.placeholder] : [])),
    );
  }, [jobs, onPlaceholders]);

  useEffect(() => () => onPlaceholders?.([]), [onPlaceholders]);

  function perform<A>(
    { label, key, placeholder }: Omit<ActiveJob, "id">,
    action: Effect.Effect<A, { readonly reason: string }>,
    success: (value: A, places: readonly ImagePlaceholderBatch[]) => void,
  ) {
    const file = session.get().file;
    const id = crypto.randomUUID();
    const token = new AbortController();
    requests.current.set(id, { controller: token, placeholder });
    setError("");
    setJobs((current) => [
      ...current,
      placeholder === undefined ? { id, label, key } : { id, label, key, placeholder },
    ]);

    function complete(done: (places: readonly ImagePlaceholderBatch[]) => void) {
      if (requests.current.get(id)?.controller !== token) return;
      const places = placesOnPage(requests.current.values());
      requests.current.delete(id);
      setJobs((current) => current.filter((job) => job.id !== id));

      if (session.get().file !== file || collab.isReadOnly())
        setError("This file can no longer be edited. No artwork was placed.");
      else done(places);
    }

    Effect.runFork(
      action.pipe(
        Effect.match({
          onFailure: ({ reason }) => complete(() => setError(reason)),
          onSuccess: (value) => complete((places) => success(value, places)),
        }),
      ),
      { signal: token.signal },
    );
  }

  function extract() {
    if (!target) return;
    const { image, layer } = target;
    const label = "Extract colors";

    perform(
      { label, key: label },
      extractImageRaster(image, layer.width, layer.height),
      (raster) => {
        const colors = imageColors(raster.rgba);

        if (colors.length === 0) setError("The image has no visible colors.");
        else setTool(colors);
      },
    );
  }

  function send() {
    if (!connected || disabled || (removing && !target)) return;

    const currentTarget = target;
    const currentRemoving = removing;

    const input =
      currentRemoving && currentTarget
        ? originalReference(currentTarget.image).pipe(Effect.map((url) => ({ url, text: "" })))
        : selectionReference(sheet, stage.current ?? undefined, members, fresh);

    const parameters = currentRemoving
      ? { prompt: "Remove background", format: "png" as const }
      : { prompt: prompts[mode], format: choice.format };

    const label = currentRemoving
      ? "Remove background"
      : nameFromPrompt(parameters.prompt, parameters.format);

    const key =
      currentRemoving && currentTarget
        ? "cutout " + currentTarget.layer.id
        : JSON.stringify([parameters, choice.models, chosenRatio]);

    const now = performance.now();
    const repeated = now - lastAttempt.current < repeatDelayMs;
    lastAttempt.current = now;

    // The same artwork can be asked for again on purpose, but a layer needs only one cutout.
    if ((repeated || currentRemoving) && jobs.some((job) => job.key === key)) return;

    const snapshot = session.get();
    const batchId = crypto.randomUUID();
    const size = artworkPlaceholderSize(chosenRatio);

    const placeholder: ImagePlaceholderBatch | undefined = currentRemoving
      ? undefined
      : {
          id: batchId,
          file: snapshot.file,
          pageId: snapshot.design.activePageId,
          at: nextArtworkSpot(snapshot.sheet.layers, placesOnPage(requests.current.values())),
          gap: artworkGap,
          align: "top-left",
          source: "artwork",
          items: choice.models.map((modelId, i) => ({
            id: batchId + ":" + String(i) + ":" + modelId,
            label,
            size,
          })),
        };

    perform(
      placeholder === undefined ? { label, key } : { label, key, placeholder },
      input.pipe(
        Effect.flatMap((reference) =>
          liveBatch(
            currentRemoving ? [cutout] : choice.models,
            parameters,
            { ratio: currentRemoving ? undefined : chosenRatio, reference },
            fresh,
          ),
        ),
      ),
      ({ previews, failures }, places) => {
        const cut = currentRemoving ? previews[0]?.fill : undefined;

        const notes = failures.map(({ model, reason }) => modelNames[model] + " — " + reason);

        if (cut && currentTarget && replaceImage(currentTarget, cut))
          setTool((current) => (current === "cutout" ? "create" : current));
        else {
          const sizes = previews.map(({ layers: [root] }) => root);
          const { layers } = session.get().sheet;
          place(previews, landingSpot(batchId, sizes, places, layers), focus);

          if (cut) notes.push(displacedReason);
        }

        if (notes.length > 0) setError(notes.join(" "));
      },
    );
  }

  const parent = target
    ? sheet.layers.find((layer) => layer.id === target.layer.parent)
    : undefined;

  const referenceLabel =
    members.length === 1 ? "1 selected layer" : String(members.length) + " selected layers";

  const stageNode = stage.current;

  return (
    <>
      <button
        type="button"
        className="art-trigger"
        aria-label="Create image"
        title="Create image or SVG"
        aria-keyshortcuts="Control+Shift+I Meta+Shift+I"
        onClick={() => show("image")}
      >
        <WandSparkles />
      </button>
      {open && stageNode
        ? createPortal(
            <dialog
              open
              className="art-bar"
              aria-label="Generate artwork"
              onKeyDown={(event) => {
                if (event.key === "Escape" && !settings && active !== "trace") {
                  event.preventDefault();
                  const latest = jobs.at(-1);

                  if (latest !== undefined) cancelJob(latest.id);
                  else close();
                }
              }}
            >
              <div className="art-row">
                <button
                  type="button"
                  aria-label="Image"
                  aria-pressed={mode === "image" && active === "create"}
                  onClick={() => show("image")}
                >
                  Create image
                </button>
                <button
                  type="button"
                  aria-label="Vector"
                  aria-pressed={mode === "svg" && active === "create"}
                  aria-keyshortcuts="Control+Shift+J Meta+Shift+J"
                  onClick={() => show("svg")}
                >
                  Create SVG
                </button>
                <span className="art-space" />
                {target ? (
                  <button
                    type="button"
                    aria-label="Image tools"
                    title="Image tools"
                    aria-expanded={active === "menu"}
                    onClick={() => {
                      setError("");
                      setTool(active === "menu" ? "create" : "menu");
                    }}
                  >
                    <Ellipsis />
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={!canConfigure}
                  aria-label="OpenRouter settings"
                  title="OpenRouter settings"
                  onClick={() => setSettings(true)}
                >
                  <KeyRound />
                </button>
                <button type="button" aria-label="Close artwork bar" onClick={close}>
                  <X />
                </button>
              </div>
              {/* Above the form, so that Cancel never appears under a second click on Create. */}
              {jobs.length > 0 ? (
                <ul className="art-jobs" aria-label="Active artwork generations">
                  {jobs.map((job) => (
                    <li key={job.id} className="art-job">
                      <output className="art-job-label">Working… {job.label}</output>
                      <button type="button" onClick={() => cancelJob(job.id)}>
                        Cancel
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              {active === "menu" && target ? (
                <div className="art-row">
                  <button
                    type="button"
                    disabled={
                      !canVectorize(
                        target.layer,
                        sheet.layers.some((layer) => layer.parent === target.layer.id),
                      )
                    }
                    onClick={() => setTool("trace")}
                  >
                    Vectorize
                  </button>
                  <button type="button" onClick={extract}>
                    Extract colors
                  </button>
                  <button type="button" onClick={() => setTool("cutout")}>
                    Remove background
                  </button>
                </div>
              ) : active === "trace" && target ? (
                <VectorizeDialog
                  layer={target.layer}
                  fill={target.image}
                  fresh={fresh}
                  inFlow={flowAxis(parent, target.layer) !== undefined}
                  onClose={() => setTool("create")}
                  onCommit={async (layers) => {
                    const created = await session.vectorizeLayer(target.layer.id, layers);

                    if (created !== undefined) focus([created]);
                  }}
                />
              ) : !Predicate.isString(active) ? (
                <ImageColors
                  colors={active}
                  layer={members.length === 1 ? members[0] : undefined}
                  index={index}
                  svgGroups={svgGroups}
                />
              ) : (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    send();
                  }}
                >
                  {removing ? (
                    <strong>Remove background · Recraft</strong>
                  ) : (
                    <>
                      <input
                        aria-label="Artwork prompt"
                        ref={prompt}
                        placeholder={
                          mode === "image"
                            ? "Describe an image…"
                            : "Describe a vector illustration…"
                        }
                        maxLength={600}
                        value={prompts[mode]}
                        onChange={(event) =>
                          setPrompts({ ...prompts, [mode]: event.currentTarget.value })
                        }
                      />
                      <div className="art-row">
                        <select
                          aria-label="Artwork model"
                          value={selected[mode]}
                          onChange={(event) =>
                            setSelected({ ...selected, [mode]: event.currentTarget.selectedIndex })
                          }
                        >
                          {choices[mode].map((item, i) => (
                            <option key={item.label} value={i} disabled={unavailable(item)}>
                              {item.label}
                              {unavailable(item) ? " · Unavailable" : ""}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label="Artwork aspect ratio"
                          disabled={chosenRatio === undefined}
                          value={chosenRatio ?? ""}
                          onChange={(event) => {
                            const next = event.currentTarget.value;

                            if (Schema.is(Ratio)(next)) setRatio(next);
                          }}
                        >
                          {chosenRatio === undefined ? (
                            <option value="">Model default</option>
                          ) : null}
                          {ratios.map((value) => (
                            <option key={value}>{value}</option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => {
                            close();
                            offline(choice.format);
                          }}
                        >
                          Offline
                        </button>
                      </div>
                      <p>{choice.hint}</p>
                    </>
                  )}
                  <div className="art-row">
                    <p className="art-space">
                      {connected
                        ? removing
                          ? "OpenRouter and Recraft receive the full image. Your account is charged."
                          : "OpenRouter and the model provider receive your prompt" +
                            (members.length > 0
                              ? " and " + referenceLabel + ", including text"
                              : "") +
                            ". Your account is charged."
                        : "Connect OpenRouter to use live models."}
                    </p>
                    {connected ? (
                      <button
                        key="submit"
                        className="art-primary"
                        type="submit"
                        disabled={disabled}
                      >
                        {removing ? "Remove" : "Create"}
                        <ArrowUp />
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="art-primary"
                        disabled={!canConfigure}
                        onClick={() => setSettings(true)}
                      >
                        Connect
                      </button>
                    )}
                  </div>
                  {removing && connected && disabled ? (
                    <p>Background removal is unavailable.</p>
                  ) : null}
                </form>
              )}
              {error !== "" ? <p role="alert">{error}</p> : null}
              {settings ? (
                <ArtworkSettings
                  state={state}
                  update={(next) => {
                    setState(next);
                    setError("");
                  }}
                  close={() => setSettings(false)}
                />
              ) : null}
            </dialog>,
            stageNode,
          )
        : null}
    </>
  );
}
