import "./ai-bar.css";
import {
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type ReactElement,
  type SubmitEvent,
} from "react";
import { Effect, Result } from "effect";
import {
  ChevronDown,
  Eraser,
  KeyRound,
  MoreHorizontal,
  Palette,
  PenTool,
  Sparkles,
  Spline,
  Wand2,
  X,
} from "lucide-react";
import { newLayer, type ImageFill, type Layer, type LayerId, type Point } from "@draftroom/core";
import { generateLiveAiArtwork, type AiHostState, type LiveAiOutput } from "./ai-client.ts";
import {
  aiAspectRatios,
  aspectRatioBox,
  curatedImageChoices,
  curatedSvgChoices,
  modelDisplayName,
  removeBackgroundModelId,
  type AiAspectRatio,
  type AiCatalogStatus,
  type AiModelChoice,
} from "./ai-models.ts";
import {
  buildPromptWithReferenceText,
  captureImageForBackgroundRemoval,
  captureSelectionReferences,
  collectReferenceText,
} from "./ai-references.ts";
import { paintPatch } from "./fill-stack.ts";
import type { ImageTarget } from "./generate-image.ts";
import type { Scene } from "./geometry.ts";
import { importSvg } from "./import-svg.ts";
import { session } from "./session.ts";
import { canVectorize } from "./vectorize.ts";

export type AiBarMode = "image" | "svg";

/** Ephemeral placeholder rendered on canvas while a generation is in flight (never persisted). */
export type AiPlaceholder = {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly label: string;
  readonly state: "generating" | "done" | "failed";
};

type PendingAction =
  | { readonly kind: "generate" }
  | { readonly kind: "remove-bg"; readonly target: ImageTarget };

type Props = {
  readonly mode: AiBarMode;
  readonly onModeChange: (mode: AiBarMode) => void;
  readonly onClose: () => void;
  readonly hostState: AiHostState;
  readonly catalog: AiCatalogStatus;
  readonly consentAcknowledged: boolean;
  readonly onAcknowledgeConsent: () => void;
  readonly onOpenSettings: () => void;
  readonly onOpenOfflineGenerator: () => void;
  readonly scene: Scene;
  readonly selectedLayers: readonly Layer[];
  readonly selectedImageTarget: ImageTarget | undefined;
  readonly selectedImageHasChildren: boolean;
  readonly viewportCenter: () => Point;
  readonly fresh: () => LayerId;
  readonly readOnly: boolean;
  readonly fileToken: symbol;
  readonly pageId: string;
  readonly onPlaceholdersChange: (items: readonly AiPlaceholder[]) => void;
  readonly onSelectPlaced: (ids: readonly LayerId[]) => void;
  readonly onVectorizeSelected: () => void;
  readonly onExtractColorsSelected: () => void;
  readonly removeBgSignal: number;
};

function isModelAvailable(catalog: AiCatalogStatus, modelId: string): boolean {
  if (!catalog.reachable) return true;
  const entry = catalog.models.find((item) => item.id === modelId);

  return entry === undefined ? true : entry.available;
}

function isChoiceAvailable(catalog: AiCatalogStatus, choice: AiModelChoice): boolean {
  if (choice.kind === "pack") {
    return choice.modelIds.some((id) => isModelAvailable(catalog, id));
  }

  return isModelAvailable(catalog, choice.modelId);
}

/**
 * Floating bottom-center creation bar for Create image (4-model pack, single models, GIF)
 * and Create SVG, plus the extra selected-image actions menu (Vectorize, Extract colors,
 * Remove background).
 */
export function AiBar({
  mode,
  onModeChange,
  onClose,
  hostState,
  catalog,
  consentAcknowledged,
  onAcknowledgeConsent,
  onOpenSettings,
  onOpenOfflineGenerator,
  scene,
  selectedLayers,
  selectedImageTarget,
  selectedImageHasChildren,
  viewportCenter,
  fresh,
  readOnly,
  fileToken,
  pageId,
  onPlaceholdersChange,
  onSelectPlaced,
  onVectorizeSelected,
  onExtractColorsSelected,
  removeBgSignal,
}: Props): ReactElement {
  const modelListId = useId();
  const promptRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastRemoveBgSignal = useRef(removeBgSignal);

  // Independent state for Create image vs Create SVG tools
  const [imagePrompt, setImagePrompt] = useState("");
  const [svgPrompt, setSvgPrompt] = useState("");
  const [imageChoiceKey, setImageChoiceKey] = useState<string>("pack");
  const [svgChoiceKey, setSvgChoiceKey] = useState<string>("recraft/recraft-v4.1-vector");
  const [imageRatio, setImageRatio] = useState<AiAspectRatio>("1:1");
  const [svgRatio, setSvgRatio] = useState<AiAspectRatio>("1:1");

  const [useReferences, setUseReferences] = useState(true);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [actionsMenuOpen, setActionsMenuOpen] = useState(false);
  const [pendingConsent, setPendingConsent] = useState<PendingAction | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const choices = mode === "svg" ? curatedSvgChoices : curatedImageChoices;
  const activeKey = mode === "svg" ? svgChoiceKey : imageChoiceKey;
  const activeChoice = choices.find((item) => item.key === activeKey) ?? choices[0];

  const prompt = mode === "svg" ? svgPrompt : imagePrompt;

  const ratio = mode === "svg" ? svgRatio : imageRatio;

  const setPrompt = (value: string) => {
    if (mode === "svg") setSvgPrompt(value);
    else setImagePrompt(value);
  };

  const setChoiceKey = (value: string) => {
    if (mode === "svg") setSvgChoiceKey(value);
    else setImageChoiceKey(value);
  };

  const setRatio = (value: AiAspectRatio) => {
    if (mode === "svg") setSvgRatio(value);
    else setImageRatio(value);
  };

  const referenceTexts = collectReferenceText(scene, selectedLayers);
  const visibleSelectedCount = selectedLayers.filter((layer) => !layer.hidden).length;

  useEffect(() => {
    promptRef.current?.focus();
  }, [mode]);

  // Cancel any in-flight generation immediately when switching files, changing pages, or losing edit access.
  useEffect(() => {
    if (abortRef.current !== null) {
      abortRef.current.abort();
      abortRef.current = null;
      setBusy(false);
      onPlaceholdersChange([]);
    }
  }, [fileToken, pageId, readOnly, onPlaceholdersChange]);

  // Abort on unmount
  useEffect(() => {
    return () => {
      if (abortRef.current !== null) {
        abortRef.current.abort();
        abortRef.current = null;
      }

      onPlaceholdersChange([]);
    };
  }, [onPlaceholdersChange]);

  function cancelInFlight() {
    if (abortRef.current !== null) {
      abortRef.current.abort();
      abortRef.current = null;
    }

    setBusy(false);
    setPendingConsent(null);
    onPlaceholdersChange([]);
    setStatusMessage("Cancelled.");
  }

  async function executeRemoveBackground(target: ImageTarget) {
    if (readOnly || busy) return;

    if (!hostState.hostAvailable || !hostState.configured) {
      setErrorMessage("Connect an OpenRouter API key to remove backgrounds.");

      return;
    }

    if (!isModelAvailable(catalog, removeBackgroundModelId)) {
      setErrorMessage("Background removal model is currently unavailable on OpenRouter.");

      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage("Removing background…");
    setPendingConsent(null);

    const submitted = session.get();
    const submittedFile = submitted.file;
    const submittedPageId = submitted.design.activePageId;

    onPlaceholdersChange([
      {
        id: "remove-bg",
        x: target.layer.x,
        y: target.layer.y,
        width: target.layer.width,
        height: target.layer.height,
        label: "Removing background",
        state: "generating",
      },
    ]);

    try {
      const prepared = await Effect.runPromise(
        Effect.result(captureImageForBackgroundRemoval(target.image)),
      );

      if (controller.signal.aborted) return;

      if (Result.isFailure(prepared)) {
        setErrorMessage(prepared.failure.reason);
        setStatusMessage(null);

        return;
      }

      const outcome = await Effect.runPromise(
        Effect.result(
          generateLiveAiArtwork(
            {
              model: removeBackgroundModelId,
              inputReferences: [prepared.success],
            },
            controller.signal,
          ),
        ),
      );

      if (Result.isFailure(outcome)) {
        if (outcome.failure.code !== "Cancelled") {
          setErrorMessage(outcome.failure.message);
        }

        setStatusMessage(null);

        return;
      }

      const output = outcome.success;

      if (output.kind !== "raster") {
        setErrorMessage("The provider did not return a raster image.");
        setStatusMessage(null);

        return;
      }

      const nextFill: ImageFill = {
        kind: "image",
        src: output.dataUrl,
        width: output.width,
        height: output.height,
        fit: target.image.fit,
      };

      const patch = paintPatch(target.layer, target.index, {
        fill: nextFill,
        fillEnabled: true,
      });

      const committed = session.commitAiBatch(submittedFile, submittedPageId, {
        kind: "change",
        edits: new Map([[target.layer.id, patch]]),
      });

      if (committed) {
        onSelectPlaced([target.layer.id]);
        setStatusMessage("Background removed.");
      } else {
        setStatusMessage(null);
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setBusy(false);
      onPlaceholdersChange([]);
    }
  }

  const onExternalRemoveBg = useEffectEvent((target: ImageTarget) => {
    triggerRemoveBackground(target);
  });

  // Allow inspector "Remove background" button to trigger the exact same consent-gated flow.
  useEffect(() => {
    if (removeBgSignal === lastRemoveBgSignal.current) return;
    lastRemoveBgSignal.current = removeBgSignal;

    if (selectedImageTarget === undefined) return;
    onExternalRemoveBg(selectedImageTarget);
  }, [removeBgSignal, selectedImageTarget]);

  const onEscapeKey = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.key !== "Escape" || event.isComposing) return;

    if (modelMenuOpen) {
      event.preventDefault();
      event.stopPropagation();
      setModelMenuOpen(false);
    } else if (actionsMenuOpen) {
      event.preventDefault();
      event.stopPropagation();
      setActionsMenuOpen(false);
    } else if (pendingConsent !== null) {
      event.preventDefault();
      event.stopPropagation();
      setPendingConsent(null);
    } else if (busy) {
      event.preventDefault();
      event.stopPropagation();
      cancelInFlight();
    } else {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
  });

  useEffect(() => {
    window.addEventListener("keydown", onEscapeKey, true);

    return () => {
      window.removeEventListener("keydown", onEscapeKey, true);
    };
  }, []);

  function triggerRemoveBackground(target: ImageTarget) {
    setActionsMenuOpen(false);
    setErrorMessage(null);

    if (!hostState.hostAvailable || !hostState.configured) {
      setErrorMessage("Connect an OpenRouter API key to remove backgrounds.");
      onOpenSettings();

      return;
    }

    if (!consentAcknowledged) {
      setPendingConsent({ kind: "remove-bg", target });

      return;
    }

    void executeRemoveBackground(target);
  }

  async function executeGenerate() {
    if (readOnly || busy || activeChoice === undefined) return;
    const trimmedPrompt = prompt.trim();

    if (trimmedPrompt.length === 0) {
      setErrorMessage("Enter a prompt before generating.");

      return;
    }

    if (!hostState.hostAvailable || !hostState.configured) {
      setErrorMessage("Connect an OpenRouter API key or use the offline generator.");

      return;
    }

    if (!isChoiceAvailable(catalog, activeChoice)) {
      setErrorMessage(activeChoice.label + " is currently unavailable on OpenRouter.");

      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    setPendingConsent(null);
    setModelMenuOpen(false);
    setActionsMenuOpen(false);

    const submitted = session.get();
    const submittedFile = submitted.file;
    const submittedPageId = submitted.design.activePageId;
    const center = viewportCenter();

    try {
      // Capture references once at explicit submit time (never on open or selection).
      let finalPrompt = trimmedPrompt;
      let inputReferences: readonly string[] = [];

      if (useReferences && visibleSelectedCount > 0) {
        const minEdge =
          activeChoice.kind === "svg" ||
          (activeChoice.kind === "image" && activeChoice.modelId === "recraft/recraft-v4.1")
            ? 256
            : 0;

        const captured = await Effect.runPromise(
          captureSelectionReferences(scene, selectedLayers, {
            maxImages: activeChoice.kind === "svg" ? 1 : 4,
            minEdge,
          }),
        );

        if (controller.signal.aborted) return;
        inputReferences = captured.imageDataUrls;
        finalPrompt = buildPromptWithReferenceText(trimmedPrompt, captured.referenceTexts);
      }

      if (activeChoice.kind === "pack") {
        const slotSize = aspectRatioBox(ratio, 320);
        const gap = 24;
        const gridW = slotSize.width * 2 + gap;
        const gridH = slotSize.height * 2 + gap;
        const startX = Math.round(center.x - gridW / 2);
        const startY = Math.round(center.y - gridH / 2);

        const initialPlaceholders: AiPlaceholder[] = activeChoice.modelIds.map((id, index) => ({
          id,
          x: startX + (index % 2) * (slotSize.width + gap),
          y: startY + Math.floor(index / 2) * (slotSize.height + gap),
          width: slotSize.width,
          height: slotSize.height,
          label: modelDisplayName(id),
          state: isModelAvailable(catalog, id) ? "generating" : "failed",
        }));

        onPlaceholdersChange(initialPlaceholders);
        setStatusMessage("Generating 4 variations…");

        const placeholdersState = [...initialPlaceholders];

        type PackOutcome =
          | {
              readonly ok: true;
              readonly modelId: string;
              readonly output: Extract<LiveAiOutput, { readonly kind: "raster" }>;
            }
          | { readonly ok: false; readonly modelId: string; readonly reason: string };

        const outcomes: readonly PackOutcome[] = await Promise.all(
          activeChoice.modelIds.map(async (modelId, index): Promise<PackOutcome> => {
            if (!isModelAvailable(catalog, modelId)) {
              return { ok: false, modelId, reason: "Unavailable in OpenRouter catalog." };
            }

            const result = await Effect.runPromise(
              Effect.result(
                generateLiveAiArtwork(
                  {
                    model: modelId,
                    prompt: finalPrompt,
                    aspectRatio: ratio,
                    ...(inputReferences.length > 0 && { inputReferences }),
                  },
                  controller.signal,
                ),
              ),
            );

            const currentSlot = placeholdersState[index];

            if (Result.isFailure(result)) {
              if (currentSlot !== undefined && !controller.signal.aborted) {
                placeholdersState[index] = { ...currentSlot, state: "failed" };
                onPlaceholdersChange([...placeholdersState]);
              }

              return { ok: false, modelId, reason: result.failure.message };
            }

            if (result.success.kind !== "raster") {
              if (currentSlot !== undefined && !controller.signal.aborted) {
                placeholdersState[index] = { ...currentSlot, state: "failed" };
                onPlaceholdersChange([...placeholdersState]);
              }

              return { ok: false, modelId, reason: "Unexpected non-raster response." };
            }

            if (currentSlot !== undefined && !controller.signal.aborted) {
              placeholdersState[index] = { ...currentSlot, state: "done" };
              onPlaceholdersChange([...placeholdersState]);
            }

            return { ok: true, modelId, output: result.success };
          }),
        );

        if (controller.signal.aborted) return;

        const successes: Extract<PackOutcome, { readonly ok: true }>[] = [];
        const failures: Extract<PackOutcome, { readonly ok: false }>[] = [];

        for (const item of outcomes) {
          if (item.ok) successes.push(item);
          else failures.push(item);
        }

        if (successes.length > 0) {
          // Place all succeeded results side by side in a 2-column grid with true image dimensions in one undo step.
          const cols = Math.min(2, successes.length);
          const colWidths = Array.from({ length: cols }, () => 0);
          const rows = Math.ceil(successes.length / cols);
          const rowHeights = Array.from({ length: rows }, () => 0);

          for (let i = 0; i < successes.length; i += 1) {
            const item = successes[i];

            if (item === undefined) continue;
            const col = i % cols;
            const row = Math.floor(i / cols);
            colWidths[col] = Math.max(colWidths[col] ?? 0, item.output.width);
            rowHeights[row] = Math.max(rowHeights[row] ?? 0, item.output.height);
          }

          const totalW = colWidths.reduce((sum, w) => sum + w, 0) + gap * Math.max(0, cols - 1);
          const totalH = rowHeights.reduce((sum, h) => sum + h, 0) + gap * Math.max(0, rows - 1);
          const originX = Math.round(center.x - totalW / 2);
          const originY = Math.round(center.y - totalH / 2);

          const layers: Layer[] = [];
          const rootIds: LayerId[] = [];

          for (let i = 0; i < successes.length; i += 1) {
            const item = successes[i];

            if (item === undefined) continue;
            const col = i % cols;
            const row = Math.floor(i / cols);
            let x = originX;

            for (let c = 0; c < col; c += 1) x += (colWidths[c] ?? 0) + gap;

            let y = originY;

            for (let r = 0; r < row; r += 1) y += (rowHeights[r] ?? 0) + gap;

            const id = fresh();
            rootIds.push(id);

            const fill: ImageFill = {
              kind: "image",
              src: item.output.dataUrl,
              width: item.output.width,
              height: item.output.height,
              fit: "cover",
            };

            layers.push({
              ...newLayer(id, "Rectangle", {
                x,
                y,
                width: item.output.width,
                height: item.output.height,
              }),
              name: modelDisplayName(item.modelId),
              fill,
            });
          }

          const committed = session.commitAiBatch(submittedFile, submittedPageId, {
            kind: "add",
            layers,
          });

          if (!committed) return;
          onSelectPlaced(rootIds);
        }

        if (failures.length > 0) {
          const failureSummary = failures
            .map((item) => modelDisplayName(item.modelId) + ": " + item.reason)
            .join(" · ");

          if (successes.length > 0) {
            setErrorMessage(
              "Placed " +
                String(successes.length) +
                " of " +
                String(activeChoice.modelIds.length) +
                ". Failed — " +
                failureSummary,
            );
            setStatusMessage(null);
          } else {
            setErrorMessage("Generation failed — " + failureSummary);
            setStatusMessage(null);
          }
        } else {
          setStatusMessage("Placed " + String(successes.length) + " images from the 4-model pack.");
        }

        return;
      }

      // Single image, GIF, or SVG generation
      const box = aspectRatioBox(ratio, 384);
      onPlaceholdersChange([
        {
          id: activeChoice.key,
          x: Math.round(center.x - box.width / 2),
          y: Math.round(center.y - box.height / 2),
          width: box.width,
          height: box.height,
          label: activeChoice.label,
          state: "generating",
        },
      ]);
      setStatusMessage("Generating with " + activeChoice.label + "…");

      const result = await Effect.runPromise(
        Effect.result(
          generateLiveAiArtwork(
            {
              model: activeChoice.modelId,
              prompt: finalPrompt,
              aspectRatio: ratio,
              ...(activeChoice.outputFormat !== undefined && {
                outputFormat: activeChoice.outputFormat,
              }),
              ...(activeChoice.kind === "gif" && {
                frameCount: 8,
                frameDurationMs: 120,
              }),
              ...(inputReferences.length > 0 && { inputReferences }),
            },
            controller.signal,
          ),
        ),
      );

      if (Result.isFailure(result)) {
        if (result.failure.code !== "Cancelled") {
          setErrorMessage(result.failure.message);
        }

        setStatusMessage(null);

        return;
      }

      const output = result.success;

      if (activeChoice.kind === "svg") {
        if (output.kind !== "svg") {
          setErrorMessage("The vector model did not return SVG artwork.");
          setStatusMessage(null);

          return;
        }

        const imported = await Effect.runPromise(
          Effect.result(importSvg(output.svg, center, fresh, activeChoice.label)),
        );

        if (controller.signal.aborted) return;

        if (Result.isFailure(imported)) {
          setErrorMessage(imported.failure.reason);
          setStatusMessage(null);

          return;
        }

        const committed = session.commitAiBatch(submittedFile, submittedPageId, {
          kind: "add",
          layers: imported.success.layers,
        });

        if (committed) {
          onSelectPlaced([imported.success.layers[0].id]);
          setStatusMessage("Placed SVG from " + activeChoice.label + ".");
        } else {
          setStatusMessage(null);
        }

        return;
      }

      if (output.kind !== "raster") {
        setErrorMessage("The image model did not return raster bytes.");
        setStatusMessage(null);

        return;
      }

      const id = fresh();

      const fill: ImageFill = {
        kind: "image",
        src: output.dataUrl,
        width: output.width,
        height: output.height,
        fit: "cover",
      };

      const layer: Layer = {
        ...newLayer(id, "Rectangle", {
          x: Math.round(center.x - output.width / 2),
          y: Math.round(center.y - output.height / 2),
          width: output.width,
          height: output.height,
        }),
        name: activeChoice.kind === "gif" ? "Animated GIF" : activeChoice.label,
        fill,
      };

      const committed = session.commitAiBatch(submittedFile, submittedPageId, {
        kind: "add",
        layers: [layer],
      });

      if (committed) {
        onSelectPlaced([id]);
        setStatusMessage("Placed artwork from " + activeChoice.label + ".");
      } else {
        setStatusMessage(null);
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setBusy(false);
      onPlaceholdersChange([]);
    }
  }

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    if (busy) return;

    if (prompt.trim().length === 0) {
      setErrorMessage("Enter a prompt before generating.");

      return;
    }

    if (!hostState.hostAvailable || !hostState.configured) {
      setErrorMessage("Connect an OpenRouter API key or use the offline generator.");

      return;
    }

    if (!consentAcknowledged) {
      setPendingConsent({ kind: "generate" });

      return;
    }

    void executeGenerate();
  }

  function handleConfirmConsent() {
    const action = pendingConsent;
    onAcknowledgeConsent();
    setPendingConsent(null);

    if (action === null) return;

    if (action.kind === "remove-bg") {
      void executeRemoveBackground(action.target);
    } else {
      void executeGenerate();
    }
  }

  const vectorizable =
    selectedImageTarget !== undefined &&
    canVectorize(selectedImageTarget.layer, selectedImageHasChildren);

  const canLiveGenerate = hostState.hostAvailable && hostState.configured;

  const refSummary =
    visibleSelectedCount === 0
      ? null
      : referenceTexts.length > 0
        ? String(visibleSelectedCount) +
          (visibleSelectedCount === 1 ? " ref" : " refs") +
          " (" +
          String(referenceTexts.length) +
          " text)"
        : String(visibleSelectedCount) +
          (visibleSelectedCount === 1 ? " artwork ref" : " artwork refs");

  return (
    <section
      className="ai-bar"
      aria-label={mode === "svg" ? "Create SVG" : "Create image"}
      data-ai-bar={mode}
    >
      <div className="ai-bar-top">
        <fieldset className="ai-bar-tabs" aria-label="Creation mode">
          <button
            type="button"
            aria-pressed={mode === "image"}
            disabled={busy}
            onClick={() => {
              setModelMenuOpen(false);
              onModeChange("image");
            }}
          >
            <Wand2 aria-hidden="true" />
            Create image
          </button>
          <button
            type="button"
            aria-pressed={mode === "svg"}
            disabled={busy}
            onClick={() => {
              setModelMenuOpen(false);
              onModeChange("svg");
            }}
          >
            <Spline aria-hidden="true" />
            Create SVG
          </button>
        </fieldset>

        <span className="ai-bar-spacer" />

        {selectedImageTarget !== undefined ? (
          <div className="ai-bar-menu-wrap">
            <button
              type="button"
              className="ai-bar-secondary"
              aria-label="Image actions"
              aria-haspopup="menu"
              aria-expanded={actionsMenuOpen}
              disabled={busy}
              onClick={() => {
                setModelMenuOpen(false);
                setActionsMenuOpen((open) => !open);
              }}
            >
              <MoreHorizontal aria-hidden="true" />
              Image actions
            </button>
            {actionsMenuOpen ? (
              <div className="ai-actions-popover" role="menu" aria-label="Selected image actions">
                <button
                  type="button"
                  role="menuitem"
                  disabled={!vectorizable}
                  onClick={() => {
                    setActionsMenuOpen(false);
                    onVectorizeSelected();
                  }}
                >
                  <PenTool aria-hidden="true" />
                  Vectorize
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setActionsMenuOpen(false);
                    onExtractColorsSelected();
                  }}
                >
                  <Palette aria-hidden="true" />
                  Extract colors
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={!isModelAvailable(catalog, removeBackgroundModelId)}
                  onClick={() => triggerRemoveBackground(selectedImageTarget)}
                >
                  <Eraser aria-hidden="true" />
                  Remove background
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        <button
          type="button"
          className="ai-bar-icon-btn"
          data-connected={canLiveGenerate ? "true" : "false"}
          aria-label="OpenRouter settings"
          title={canLiveGenerate ? "OpenRouter key connected" : "Connect OpenRouter API key"}
          onClick={onOpenSettings}
        >
          <KeyRound aria-hidden="true" />
        </button>
        <button
          type="button"
          className="ai-bar-icon-btn"
          aria-label="Close AI bar"
          title="Close (Esc)"
          onClick={() => {
            if (busy) cancelInFlight();
            onClose();
          }}
        >
          <X aria-hidden="true" />
        </button>
      </div>

      {!canLiveGenerate ? (
        <div className="ai-bar-notice">
          <span>
            {hostState.hostAvailable
              ? "Connect your OpenRouter API key to generate live images, GIFs, and SVGs."
              : "Live models need the desktop app or local host. Offline generation is still ready."}
          </span>
          <div className="ai-bar-notice-actions">
            {hostState.hostAvailable ? (
              <button type="button" className="ai-bar-secondary" onClick={onOpenSettings}>
                Connect key
              </button>
            ) : null}
            <button type="button" className="ai-bar-secondary" onClick={onOpenOfflineGenerator}>
              <Sparkles aria-hidden="true" />
              Offline generator
            </button>
          </div>
        </div>
      ) : null}

      {pendingConsent !== null ? (
        <section className="ai-bar-consent" aria-label="OpenRouter disclosure">
          <p>
            Your prompt and any selected artwork will be sent to OpenRouter and the chosen model
            provider. Your OpenRouter account is charged for completed generations.
          </p>
          <div className="ai-bar-consent-actions">
            <button
              type="button"
              className="ai-bar-secondary"
              onClick={() => setPendingConsent(null)}
            >
              Cancel
            </button>
            <button type="button" className="ai-bar-primary" onClick={handleConfirmConsent}>
              Continue &amp; send
            </button>
          </div>
        </section>
      ) : null}

      <form className="ai-bar-form" onSubmit={handleSubmit}>
        <div className="ai-bar-prompt-row">
          <input
            ref={promptRef}
            type="text"
            className="ai-bar-prompt"
            aria-label={mode === "svg" ? "SVG prompt" : "Image prompt"}
            placeholder={
              mode === "svg"
                ? "Describe an icon, badge, or vector illustration…"
                : "Describe an image, scene, or edit to selected artwork…"
            }
            maxLength={4000}
            value={prompt}
            disabled={busy}
            onChange={(event) => {
              setPrompt(event.currentTarget.value);
              setErrorMessage(null);
            }}
          />
          {busy ? (
            <button
              key="cancel"
              type="button"
              className="ai-bar-cancel"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                cancelInFlight();
              }}
            >
              Cancel
            </button>
          ) : (
            <button
              key="create"
              type="submit"
              className="ai-bar-primary"
              disabled={
                !canLiveGenerate ||
                activeChoice === undefined ||
                !isChoiceAvailable(catalog, activeChoice)
              }
            >
              Create
            </button>
          )}
        </div>

        <div className="ai-bar-controls">
          <div className="ai-bar-menu-wrap">
            <button
              type="button"
              className="ai-bar-trigger"
              aria-label="Model"
              aria-haspopup="menu"
              aria-expanded={modelMenuOpen}
              aria-controls={modelListId}
              disabled={busy}
              onClick={() => {
                setActionsMenuOpen(false);
                setModelMenuOpen((open) => !open);
              }}
            >
              <span>{activeChoice?.label ?? "Select model"}</span>
              <ChevronDown aria-hidden="true" />
            </button>
            {modelMenuOpen ? (
              <div
                id={modelListId}
                className="ai-model-popover"
                role="menu"
                aria-label="Choose model"
              >
                {choices.map((choice) => {
                  const available = isChoiceAvailable(catalog, choice);
                  const selected = choice.key === activeChoice?.key;

                  return (
                    <button
                      key={choice.key}
                      type="button"
                      role="menuitemradio"
                      aria-checked={selected}
                      className="ai-model-option"
                      disabled={!available}
                      onClick={() => {
                        setChoiceKey(choice.key);
                        setModelMenuOpen(false);
                        setErrorMessage(null);
                      }}
                    >
                      <span className="ai-model-option-head">
                        <span>{choice.label}</span>
                        {!available ? (
                          <span className="ai-model-badge" data-unavailable="true">
                            Unavailable
                          </span>
                        ) : choice.kind === "gif" ? (
                          <span className="ai-model-badge">GIF</span>
                        ) : choice.kind === "svg" ? (
                          <span className="ai-model-badge">SVG</span>
                        ) : choice.kind === "pack" ? (
                          <span className="ai-model-badge">4×</span>
                        ) : null}
                      </span>
                      <span className="ai-model-option-hint">{choice.hint}</span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>

          <select
            className="ai-bar-select"
            aria-label="Aspect ratio"
            value={ratio}
            disabled={busy}
            onChange={(event) => {
              const next = aiAspectRatios.find((value) => value === event.currentTarget.value);

              if (next !== undefined) setRatio(next);
            }}
          >
            {aiAspectRatios.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>

          {refSummary !== null ? (
            <label className="ai-bar-ref-toggle">
              <input
                type="checkbox"
                checked={useReferences}
                disabled={busy}
                onChange={(event) => setUseReferences(event.currentTarget.checked)}
              />
              <span>{refSummary}</span>
            </label>
          ) : null}
        </div>
      </form>

      {errorMessage !== null ? (
        <div className="ai-bar-alert" role="alert">
          {errorMessage}
        </div>
      ) : null}

      {statusMessage !== null ? <output className="ai-bar-status">{statusMessage}</output> : null}
    </section>
  );
}
