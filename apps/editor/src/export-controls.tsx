import { ReplaceMixed } from "./mixed-controls.tsx";
import { editLayers, shared } from "./inspector-selection.ts";
import type { useExportSettings } from "./export-settings.ts";
import { Equal, Predicate } from "effect";
import "./export-controls.css";
import {
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type DragEvent,
  type RefObject,
} from "react";
import { ChevronDown, Download, GripVertical, Minus, Plus, SlidersHorizontal } from "lucide-react";
import {
  exportFileName,
  exportSizePresets,
  formatExportSize,
  isRasterExport,
  maxLayerExports,
  nextLayerExport,
  parseExportSizeInput,
  updateExportRowFormat,
  updateExportRowSize,
  updateExportRowSuffix,
  type ExportColorSpace,
  type Layer,
  type LayerExport,
  type LayerExportFormat,
  type LayerExportSize,
} from "@draftroom/core";
import { imageDimensions, sizeLabel, type ExportSize } from "./export-size.ts";
import { useRenderedSize } from "./resize-controls.tsx";
import type { Scene } from "./geometry.ts";
import { exportBounds } from "./hierarchy.ts";
import { NumberField, SelectField, type Choice } from "./inspector-fields.tsx";
import type { ExportOptions, ExportRequest } from "./export-layer.ts";
import { trackRows, type TrackedRows } from "./export-rows.ts";
import { VideoExportControls, type VideoExportHandler } from "./video-export-controls.tsx";
import { savedExportLabel, type SavedExport, type SavedVideo } from "./export-memory.ts";
import { ariaShortcuts, describeCommand, shortcutLabel } from "./commands.ts";
import { isMac } from "./editor-menus.tsx";
import { isVectorPdfHostAvailable, pdfQualityPresets, type PdfQualityValue } from "./pdf-vector.ts";

type Format = ExportOptions["format"] | "mp4";

const formats: readonly Choice<Format>[] = [
  { value: "svg", label: "SVG" },
  { value: "png", label: "PNG" },
  { value: "jpeg", label: "JPEG" },
  { value: "webp", label: "WebP" },
  { value: "avif", label: "AVIF" },
  { value: "mp4", label: "MP4 Video" },
  { value: "pdf", label: "PDF" },
  { value: "tsx", label: "React TSX" },
  { value: "tailwind", label: "Tailwind TSX" },
  { value: "html", label: "HTML" },
  { value: "css", label: "CSS" },
];

const rowFormats: readonly Choice<LayerExportFormat>[] = [
  { value: "png", label: "PNG" },
  { value: "jpeg", label: "JPG" },
  { value: "avif", label: "AVIF" },
  { value: "webp", label: "WebP" },
  { value: "pdf", label: "PDF" },
  { value: "svg", label: "SVG" },
  { value: "tsx", label: "React TSX" },
  { value: "tailwind", label: "Tailwind TSX" },
  { value: "html", label: "HTML" },
  { value: "css", label: "CSS" },
];

const rowFormatByValue = new Map<string, LayerExportFormat>(
  rowFormats.map((option) => [option.value, option.value]),
);

const pdfQualities: readonly Choice<PdfQualityValue>[] = [
  { value: "high", label: pdfQualityPresets.high.label },
  { value: "medium", label: pdfQualityPresets.medium.label },
  { value: "low", label: pdfQualityPresets.low.label },
];

type PdfOutputMode = "combined" | "separate";

const pdfOutputs: readonly Choice<PdfOutputMode>[] = [
  { value: "combined", label: "Combined PDF" },
  { value: "separate", label: "Separate PDFs" },
];

const pdfQualityByValue = new Map<string, PdfQualityValue>(
  pdfQualities.map((option) => [option.value, option.value]),
);

const colorSpaceByValue = new Map<string, ExportColorSpace>([
  ["srgb", "srgb"],
  ["display-p3", "display-p3"],
]);

const codeChoices = [
  { format: "react", name: "React", key: "R" },
  { format: "tailwind", name: "Tailwind", key: "T" },
] as const;

const pngCommand = describeCommand("copy-png");

/** ARIA key shortcuts for copying the selected layer as a PNG. */
const pngKeyShortcuts = pngCommand && ariaShortcuts(pngCommand);

/** Accessible tooltip for PNG clipboard buttons at the active export scale. */
function pngCopyTitle(scale: ExportSize): string {
  return "Copy PNG at " + sizeLabel(scale) + " (Ctrl or Command + Shift + C)";
}

const exportCommand = describeCommand("export");

const exportKeyShortcuts = exportCommand && ariaShortcuts(exportCommand);

const exportShortcutText = exportCommand && shortcutLabel(exportCommand, isMac);

const exportFactors = { "1": 1, "2": 2, "3": 3 } as const;

type Scale = keyof typeof exportFactors | "custom";

const scales: readonly Choice<Scale>[] = [
  { value: "1", label: "1×" },
  { value: "2", label: "2×" },
  { value: "3", label: "3×" },
  { value: "custom", label: "Custom" },
];

type DropEdge = "above" | "below";

function dropEdgeOf(from: number, to: number, ratio: number): DropEdge {
  if (ratio < 0.35) return "above";

  if (ratio > 0.65) return "below";

  return from < to ? "below" : "above";
}

function dropIndex(from: number, to: number, edge: DropEdge): number {
  const slot = edge === "above" ? to : to + 1;

  return from < slot ? slot - 1 : slot;
}

function dragRatio(event: DragEvent<HTMLElement>): number {
  const box = event.currentTarget.getBoundingClientRect();

  return box.height > 0 ? (event.clientY - box.top) / box.height : 0.5;
}

const noRows: readonly LayerExport[] = [];

const rowsOf = (item: Layer): readonly LayerExport[] => item.exports ?? [];

export type ExportControlsProps = ReturnType<typeof useExportSettings> & {
  /** Resolves to false when the export fails. */
  readonly onExport: (request: ExportRequest) => Promise<boolean>;
  /** Export all saved rows attached to the selected layers. */
  readonly onExportSaved: () => Promise<boolean>;
  /** Files that this writes. Layers selected inside another selected layer count too. */
  readonly savedFiles: number;
  /** Number of selected artboards, hidden ones too. One PDF can combine several. */
  readonly selectedArtboards: number;
  readonly onExportVideo: VideoExportHandler;
  /** Settings of the selected layer's last download. */
  readonly saved: SavedExport | undefined;
  readonly save: (settings: SavedExport) => void;
  /** Set when a shortcut asks for this section, until it has been answered. */
  readonly request: ExportSectionRequest | null;
  readonly answer: () => void;
  readonly readOnly?: boolean;
};

/** Show the export settings, or start a video with the given ones. */
export type ExportSectionRequest =
  | { readonly kind: "open" }
  | { readonly kind: "video"; readonly settings: SavedVideo | undefined };

type Selection = {
  readonly layers: readonly Layer[];
  readonly layer: Layer;
  readonly stage: RefObject<HTMLElement | null>;
  readonly scene: Scene;
};

function ImageSize({
  layers,
  layer,
  stage,
  scale,
  setScale,
  scene,
}: Selection & { scale: ExportSize; setScale: (scale: ExportSize) => void }) {
  const { width, height } = useRenderedSize(layer, stage);
  const bounds = exportBounds({ ...layer, x: 0, y: 0, width, height }, scene);
  const dimensions = imageDimensions(bounds, scale);

  const displayed = (axis: "width" | "height") =>
    layers.length === 1
      ? dimensions[axis]
      : shared(layers, (item) => imageDimensions(exportBounds(item, scene), scale)[axis]);

  const preset: Scale = Predicate.isNumber(scale) ? `${scale}` : "custom";

  return (
    <>
      <SelectField
        label="Export scale"
        value={preset}
        options={scales}
        onChange={(key) =>
          setScale(
            key === "custom"
              ? { axis: "width", pixels: Math.max(1, dimensions.width) }
              : exportFactors[key],
          )
        }
      />
      <div className="fields">
        <NumberField
          label="Export width"
          caption="W"
          value={displayed("width")}
          min={1}
          integer
          onCommit={(pixels) => setScale({ axis: "width", pixels })}
        />
        <NumberField
          label="Export height"
          caption="H"
          value={displayed("height")}
          min={1}
          integer
          onCommit={(pixels) => setScale({ axis: "height", pixels })}
        />
      </div>
    </>
  );
}

/** Editable raster size combobox supporting presets (`0.5x`..`4x`, `720p`..`2160p`, `512w`, `512h`) and typed values. */
function ExportSizeField({
  number,
  size,
  readOnly,
  onChange,
}: {
  readonly number: string;
  readonly size: LayerExportSize;
  readonly readOnly: boolean;
  readonly onChange: (next: LayerExportSize) => void;
}) {
  const formatted = formatExportSize(size);

  const [editing, setEditing] = useState<{ readonly base: string; readonly value: string } | null>(
    null,
  );

  const [menuOpen, setMenuOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const listId = useId();
  const comboRef = useRef<HTMLDivElement>(null);
  // Enter and Escape have already decided when the field loses focus.
  const decided = useRef(false);

  const displayed = editing !== null && editing.base === formatted ? editing.value : formatted;

  function commitText(raw: string) {
    setEditing(null);
    const parsed = parseExportSizeInput(raw);

    if (parsed !== undefined && !Equal.equals(parsed, size)) onChange(parsed);
  }

  function pickPreset(next: LayerExportSize) {
    setEditing(null);
    setMenuOpen(false);
    setActiveIndex(-1);

    if (!Equal.equals(next, size)) onChange(next);
  }

  return (
    <div
      ref={comboRef}
      className="export-size-combo"
      onBlur={(event) => {
        if (
          event.relatedTarget instanceof Node &&
          comboRef.current?.contains(event.relatedTarget) === true
        )
          return;
        setMenuOpen(false);
        setActiveIndex(-1);
      }}
    >
      <input
        type="text"
        role="combobox"
        className="export-size-input"
        aria-label={"Export " + number + " size"}
        aria-expanded={menuOpen}
        aria-controls={listId}
        aria-autocomplete="list"
        disabled={readOnly}
        spellCheck={false}
        value={displayed}
        onFocus={(event) => {
          setEditing({ base: formatted, value: formatted });
          event.currentTarget.select();
        }}
        onChange={(event) => setEditing({ base: formatted, value: event.currentTarget.value })}
        onBlur={() => {
          if (!decided.current && editing !== null && editing.base === formatted)
            commitText(editing.value);
          decided.current = false;
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();

            if (!menuOpen) {
              setMenuOpen(true);

              const currentIdx = exportSizePresets.findIndex((item) =>
                Equal.equals(item.size, size),
              );

              setActiveIndex(currentIdx >= 0 ? currentIdx : 0);
            } else {
              setActiveIndex((current) => (current + 1) % exportSizePresets.length);
            }

            return;
          }

          if (event.key === "ArrowUp" && menuOpen) {
            event.preventDefault();
            setActiveIndex((current) => (current <= 0 ? exportSizePresets.length : current) - 1);

            return;
          }

          if (event.key === "Escape") {
            event.preventDefault();
            setEditing(null);
            setMenuOpen(false);
            setActiveIndex(-1);
            decided.current = true;
            event.currentTarget.blur();

            return;
          }

          if (event.key === "Enter") {
            event.preventDefault();

            const picked =
              menuOpen && activeIndex >= 0 ? exportSizePresets[activeIndex] : undefined;

            if (picked !== undefined) {
              pickPreset(picked.size);
            } else {
              commitText(displayed);
              setMenuOpen(false);
            }

            decided.current = true;
            event.currentTarget.blur();
          }
        }}
      />
      {readOnly ? null : (
        <button
          type="button"
          className="export-size-trigger"
          aria-label={"Export " + number + " size presets"}
          aria-expanded={menuOpen}
          aria-controls={listId}
          aria-haspopup="menu"
          tabIndex={-1}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            setMenuOpen((open) => !open);
            setActiveIndex(-1);
          }}
        >
          <ChevronDown aria-hidden="true" />
        </button>
      )}
      {menuOpen ? (
        <div
          id={listId}
          role="menu"
          className="export-size-menu"
          aria-label={"Export " + number + " size presets"}
        >
          {exportSizePresets.map((preset, idx) => {
            const selected = Equal.equals(preset.size, size);

            return (
              <button
                key={preset.label}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                data-active={activeIndex === idx ? "true" : undefined}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => pickPreset(preset.size)}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/** Editable suffix input with `"No suffix"` placeholder and single-step commit on blur/Enter. */
function ExportSuffixField({
  number,
  suffix,
  readOnly,
  onCommit,
}: {
  readonly number: string;
  readonly suffix: string;
  readonly readOnly: boolean;
  readonly onCommit: (next: string) => void;
}) {
  const [editing, setEditing] = useState<{ readonly base: string; readonly value: string } | null>(
    null,
  );

  // Enter and Escape have already decided when the field loses focus.
  const decided = useRef(false);
  const displayed = editing !== null && editing.base === suffix ? editing.value : suffix;

  function commit(next: string) {
    setEditing(null);

    if (next !== suffix) onCommit(next);
  }

  return (
    <label className="export-setting-field">
      <span>Suffix</span>
      <input
        type="text"
        aria-label={"Export " + number + " suffix"}
        placeholder="No suffix"
        disabled={readOnly}
        spellCheck={false}
        maxLength={120}
        value={displayed}
        onFocus={() => setEditing({ base: suffix, value: suffix })}
        onChange={(event) => setEditing({ base: suffix, value: event.currentTarget.value })}
        onBlur={() => {
          if (!decided.current && editing !== null && editing.base === suffix)
            commit(editing.value);
          decided.current = false;
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            setEditing(null);
            decided.current = true;
            event.currentTarget.blur();
          } else if (event.key === "Enter") {
            event.preventDefault();
            commit(displayed);
            decided.current = true;
            event.currentTarget.blur();
          }
        }}
      />
    </label>
  );
}

/** Saved export rows attached to layers, plus one-off quick export and clipboard actions. */
export function ExportControls({
  layer,
  layers,
  stage,
  scene,
  settings,
  mixed,
  setSettings,
  onExport,
  onExportSaved,
  savedFiles,
  selectedArtboards,
  onExportVideo,
  saved,
  save,
  request,
  answer,
  readOnly = false,
}: ExportControlsProps & Selection) {
  const { format, scale, pdfQuality, pdfCombine, liveShaders } = settings;
  const multiple = layers.length > 1;
  const canCombine = selectedArtboards > 1;
  const combinedPdf = format === "pdf" && canCombine && pdfCombine;
  const [vectorPdfAvailable, setVectorPdfAvailable] = useState<boolean | null>(null);
  const [pending, setPending] = useState(false);
  const [videoStart, setVideoStart] = useState<{ readonly settings: SavedVideo | undefined }>();
  const [quickChoice, setQuickChoice] = useState<boolean>();
  const [dragging, setDragging] = useState<number | null>(null);

  const [dropTarget, setDropTarget] = useState<
    { readonly index: number; readonly edge: DropEdge } | undefined
  >(undefined);

  const selectionKey = layers.map((item) => item.id).join("\0");

  const [openRow, setOpenRow] = useState<number | null>(null);
  const movedRow = useRef<number | null>(null);
  const section = useRef<HTMLElement>(null);
  const video = format === "mp4";

  // Keep a running video in view when the first saved row moves it under Quick export.
  const quickOpen = quickChoice ?? video;

  const commonRows = shared(layers, rowsOf);
  const [lastTracked, setTracked] = useState<TrackedRows>();
  const currentRows = commonRows ?? noRows;

  const tracked =
    lastTracked?.owner === selectionKey && Equal.equals(lastTracked.rows, currentRows)
      ? lastTracked
      : trackRows(lastTracked, selectionKey, currentRows);

  if (tracked !== lastTracked) setTracked(tracked);

  // Rows move in the page with their keys, which takes the focus from the one that moved.
  useEffect(() => {
    if (movedRow.current === null) return;
    const index = tracked.keys.indexOf(movedRow.current);
    movedRow.current = null;
    section.current
      ?.querySelector<HTMLElement>('[data-export-index="' + String(index) + '"] .export-handle')
      ?.focus();
  }, [tracked]);

  const totalSavedRows = layers.reduce((sum, item) => sum + (item.exports?.length ?? 0), 0);
  const hasSavedRows = totalSavedRows > 0;

  const respond = useEffectEvent((next: ExportSectionRequest) => {
    if (next.kind === "video") {
      setSettings({ format: "mp4" });
      setVideoStart({ settings: next.settings });
      setQuickChoice(true);
    }

    if (next.kind === "open") setQuickChoice(true);

    section.current?.scrollIntoView({ block: "nearest" });

    if (next.kind === "open") {
      section.current
        ?.querySelector<HTMLSelectElement>('select[aria-label="Export format"]')
        ?.focus();
    }

    answer();
  });

  useEffect(() => {
    if (request !== null) respond(request);
  }, [request]);

  const needsPdfProbe =
    format === "pdf" ||
    (commonRows !== undefined && commonRows.some((row) => row.format === "pdf"));

  useEffect(() => {
    if (!needsPdfProbe) return undefined;
    let cancelled = false;

    async function probe() {
      const available = await isVectorPdfHostAvailable();

      if (!cancelled) setVectorPdfAvailable(available);
    }

    void probe();

    return () => {
      cancelled = true;
    };
  }, [needsPdfProbe]);

  function saveRows(next: readonly LayerExport[]) {
    if (readOnly) return;
    editLayers(layers, () => ({ exports: next }));
  }

  function addRow() {
    if (readOnly || commonRows === undefined || commonRows.length >= maxLayerExports) return;
    const next = nextLayerExport(layer, commonRows);
    setOpenRow(null);
    saveRows([next, ...commonRows]);
  }

  function replaceRow(index: number, nextRow: LayerExport) {
    if (readOnly || commonRows === undefined) return;
    saveRows(commonRows.with(index, nextRow));
  }

  function removeRow(index: number) {
    if (readOnly || commonRows === undefined) return;
    setOpenRow(null);
    saveRows(commonRows.toSpliced(index, 1));
  }

  function moveRow(from: number, to: number) {
    if (readOnly || commonRows === undefined) return;
    const item = commonRows[from];

    if (item === undefined || from === to || to < 0 || to >= commonRows.length) return;
    setOpenRow(null);
    saveRows(commonRows.toSpliced(from, 1).toSpliced(to, 0, item));
  }

  function endDrag() {
    setDragging(null);
    setDropTarget(undefined);
  }

  async function send(options: ExportRequest) {
    if (pending) return false;
    setPending(true);

    try {
      return await onExport(options);
    } finally {
      setPending(false);
    }
  }

  async function sendDownload(chosen: Exclude<SavedExport, SavedVideo>) {
    if (await send({ destination: "download", ...chosen })) save(chosen);
  }

  async function runSavedExport() {
    if (pending) return;
    setPending(true);

    try {
      await onExportSaved();
    } finally {
      setPending(false);
    }
  }

  const fileType = format === "tailwind" ? "tsx" : format;
  const image = format === "png" || format === "jpeg" || format === "webp" || format === "avif";
  const reactFormat = format === "tsx" || format === "tailwind";

  const download: Exclude<SavedExport, SavedVideo> | undefined = video
    ? undefined
    : image
      ? { format, scale }
      : format === "pdf"
        ? { format, quality: pdfQuality, ...(combinedPdf && { combine: true }) }
        : reactFormat
          ? { format, liveShaders }
          : { format };

  const oneOffControls = mixed ? (
    <ReplaceMixed
      name="export settings"
      source={layer.name}
      replace={() => setSettings(settings)}
    />
  ) : (
    <>
      <SelectField
        label="Export format"
        value={format}
        options={formats}
        onChange={(next) => setSettings({ format: next })}
      />
      {image || video ? (
        <ImageSize
          layers={layers}
          layer={layer}
          stage={stage}
          scene={scene}
          scale={scale}
          setScale={(next) => setSettings({ scale: next })}
        />
      ) : null}
      {video ? (
        <VideoExportControls
          layer={layer}
          scene={scene}
          stage={stage}
          scale={scale}
          onExportVideo={onExportVideo}
          save={save}
          start={videoStart}
          started={() => setVideoStart(undefined)}
        />
      ) : null}
      {format === "pdf" ? (
        <>
          {canCombine ? (
            <SelectField<PdfOutputMode>
              label="PDF files"
              value={pdfCombine ? "combined" : "separate"}
              options={pdfOutputs}
              onChange={(next) => setSettings({ pdfCombine: next === "combined" })}
            />
          ) : null}
          <SelectField
            label="PDF quality"
            value={pdfQuality}
            options={pdfQualities}
            onChange={(next) => setSettings({ pdfQuality: next })}
          />
          {vectorPdfAvailable === false ? (
            <output className="export-fallback-note">
              Raster PDF (browser fallback): vector PDF printing requires the desktop app or local
              host.
            </output>
          ) : null}
        </>
      ) : null}
      {reactFormat ? (
        <label className="canvas-option">
          <input
            type="checkbox"
            aria-label="Live React shaders"
            checked={liveShaders}
            onChange={(event) => setSettings({ liveShaders: event.currentTarget.checked })}
          />
          Live React shaders
        </label>
      ) : null}
      {download !== undefined ? (
        <button
          type="button"
          className="export-action"
          disabled={pending}
          aria-busy={pending}
          onClick={() => {
            void sendDownload(download);
          }}
        >
          <Download aria-hidden="true" />
          {combinedPdf
            ? "Download combined PDF"
            : multiple
              ? "Export " + String(layers.length) + " elements"
              : "Download " + (fileType === "webp" ? "WebP" : fileType.toUpperCase())}
        </button>
      ) : null}
      {!hasSavedRows && saved !== undefined && exportShortcutText !== undefined ? (
        <p className="export-saved">
          <kbd>{exportShortcutText}</kbd> exports {savedExportLabel(saved)} again
        </p>
      ) : null}
    </>
  );

  return (
    <section ref={section} aria-label="Export" className="export-section">
      <div className="fill-head">
        <h2>Export</h2>
        {!readOnly && commonRows !== undefined && commonRows.length < maxLayerExports ? (
          <button
            type="button"
            className="fill-toggle"
            title="Add export"
            aria-label="Add export"
            onClick={addRow}
          >
            <Plus aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <div className="export-controls">
        {hasSavedRows ? (
          <>
            {commonRows === undefined ? (
              readOnly ? (
                <p className="export-mixed-note">
                  Mixed exports across {String(layers.length)} layers
                </p>
              ) : (
                <ReplaceMixed
                  name="exports"
                  source={layer.name}
                  replace={() => saveRows(layer.exports ?? [])}
                />
              )
            ) : (
              <div className="export-rows">
                {commonRows.map((row, index) => {
                  const number = String(index + 1);
                  const raster = isRasterExport(row);
                  const rowKey = tracked.keys[index] ?? index;
                  const settingsOpen = openRow === rowKey;
                  const isDragging = dragging === rowKey;
                  const draggedFrom = dragging === null ? -1 : tracked.keys.indexOf(dragging);
                  const dropEdge = dropTarget?.index === index ? dropTarget.edge : undefined;
                  const previewName = exportFileName(layer.name, row.suffix, row.format);

                  return (
                    <div
                      key={rowKey}
                      className="export-row"
                      data-export-index={index}
                      data-dragging={isDragging ? "true" : undefined}
                      data-drop-edge={dropEdge}
                      onDragOver={(event) => {
                        if (readOnly || draggedFrom < 0 || isDragging) return;
                        event.preventDefault();
                        event.dataTransfer.dropEffect = "move";
                        const edge = dropEdgeOf(draggedFrom, index, dragRatio(event));
                        setDropTarget((current) =>
                          current?.index === index && current.edge === edge
                            ? current
                            : { index, edge },
                        );
                      }}
                      onDragLeave={(event) => {
                        if (
                          event.relatedTarget instanceof Node &&
                          event.currentTarget.contains(event.relatedTarget)
                        )
                          return;
                        setDropTarget((current) =>
                          current?.index === index ? undefined : current,
                        );
                      }}
                      onDrop={(event) => {
                        if (readOnly) return;
                        event.preventDefault();

                        const ratio = dragRatio(event);
                        endDrag();

                        if (draggedFrom < 0 || isDragging) return;
                        moveRow(
                          draggedFrom,
                          dropIndex(draggedFrom, index, dropEdgeOf(draggedFrom, index, ratio)),
                        );
                      }}
                    >
                      <div
                        className="export-row-main"
                        data-readonly={readOnly ? "true" : undefined}
                      >
                        {readOnly ? null : (
                          <button
                            type="button"
                            className="export-handle"
                            draggable
                            aria-label={"Reorder export " + number}
                            title="Drag or use arrow keys to reorder"
                            onDragStart={(event) => {
                              event.dataTransfer.effectAllowed = "move";
                              event.dataTransfer.setData("text/plain", String(index));
                              setDragging(rowKey);
                            }}
                            onDragEnd={endDrag}
                            onKeyDown={(event) => {
                              if (event.key === "ArrowUp" && index > 0) {
                                event.preventDefault();
                                movedRow.current = rowKey;
                                moveRow(index, index - 1);
                              } else if (
                                event.key === "ArrowDown" &&
                                index < commonRows.length - 1
                              ) {
                                event.preventDefault();
                                movedRow.current = rowKey;
                                moveRow(index, index + 1);
                              }
                            }}
                          >
                            <GripVertical aria-hidden="true" />
                          </button>
                        )}

                        {raster ? (
                          <ExportSizeField
                            number={number}
                            size={row.size}
                            readOnly={readOnly}
                            onChange={(nextSize) =>
                              replaceRow(index, updateExportRowSize(row, nextSize))
                            }
                          />
                        ) : null}

                        <select
                          className={
                            raster
                              ? "export-row-format"
                              : "export-row-format export-row-format-wide"
                          }
                          aria-label={"Export " + number + " format"}
                          disabled={readOnly}
                          value={row.format}
                          onChange={(event) => {
                            const picked = rowFormatByValue.get(event.currentTarget.value);

                            if (picked !== undefined)
                              replaceRow(index, updateExportRowFormat(row, picked));
                          }}
                        >
                          {rowFormats.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>

                        <button
                          type="button"
                          className="fill-toggle export-settings-toggle"
                          aria-label={"Export " + number + " settings"}
                          aria-expanded={settingsOpen}
                          title="Export settings"
                          onClick={() => setOpenRow(settingsOpen ? null : rowKey)}
                        >
                          <SlidersHorizontal aria-hidden="true" />
                        </button>

                        {readOnly ? null : (
                          <button
                            type="button"
                            className="fill-toggle"
                            aria-label={"Remove export " + number}
                            title="Remove export"
                            onClick={() => removeRow(index)}
                          >
                            <Minus aria-hidden="true" />
                          </button>
                        )}
                      </div>

                      {settingsOpen ? (
                        <div className="export-row-settings">
                          <ExportSuffixField
                            number={number}
                            suffix={row.suffix ?? ""}
                            readOnly={readOnly}
                            onCommit={(nextSuffix) =>
                              replaceRow(index, updateExportRowSuffix(row, nextSuffix))
                            }
                          />

                          {raster ? (
                            <label className="export-setting-field">
                              <span>Color space</span>
                              <select
                                aria-label={"Export " + number + " color space"}
                                disabled={readOnly || row.format !== "png"}
                                value={row.colorSpace ?? "srgb"}
                                onChange={(event) => {
                                  const picked = colorSpaceByValue.get(event.currentTarget.value);

                                  if (picked === undefined) return;

                                  if (row.format === "png") {
                                    replaceRow(index, { ...row, colorSpace: picked });
                                  }
                                }}
                              >
                                <option value="srgb">sRGB</option>
                                {row.format === "png" ? (
                                  <option value="display-p3">Display P3</option>
                                ) : null}
                              </select>
                            </label>
                          ) : null}

                          {row.format === "pdf" ? (
                            <>
                              <label className="export-setting-field">
                                <span>PDF quality</span>
                                <select
                                  aria-label={"Export " + number + " PDF quality"}
                                  disabled={readOnly}
                                  value={row.quality ?? "high"}
                                  onChange={(event) => {
                                    const picked = pdfQualityByValue.get(event.currentTarget.value);

                                    if (picked !== undefined)
                                      replaceRow(index, { ...row, quality: picked });
                                  }}
                                >
                                  {pdfQualities.map((option) => (
                                    <option key={option.value} value={option.value}>
                                      {option.label}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              {vectorPdfAvailable === false ? (
                                <output className="export-fallback-note">
                                  Raster PDF (browser fallback): vector PDF printing requires the
                                  desktop app or local host.
                                </output>
                              ) : null}
                            </>
                          ) : null}

                          {row.format === "tsx" || row.format === "tailwind" ? (
                            <label className="canvas-option">
                              <input
                                type="checkbox"
                                aria-label={"Export " + number + " live shaders"}
                                disabled={readOnly}
                                checked={row.liveShaders === true}
                                onChange={(event) =>
                                  replaceRow(index, {
                                    ...row,
                                    liveShaders: event.currentTarget.checked,
                                  })
                                }
                              />
                              Live React shaders
                            </label>
                          ) : null}

                          <output className="export-row-preview" aria-label="Output file name">
                            {previewName}
                          </output>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}

            <button
              type="button"
              className="export-action export-batch-action"
              disabled={pending}
              aria-busy={pending}
              aria-keyshortcuts={exportKeyShortcuts}
              title={savedFiles === 1 ? "Export 1 file" : "Export " + String(savedFiles) + " files"}
              onClick={() => {
                void runSavedExport();
              }}
            >
              <span className="export-batch-label">
                <Download aria-hidden="true" />
                Export
              </span>
              {exportShortcutText !== undefined ? (
                <kbd aria-hidden="true">{exportShortcutText}</kbd>
              ) : null}
            </button>
          </>
        ) : null}

        {/* One place in the tree with and without saved rows, so a running video keeps going. */}
        <details
          className={hasSavedRows ? "export-quick" : undefined}
          open={quickOpen || !hasSavedRows}
          onToggle={(event) => {
            if (hasSavedRows) setQuickChoice(event.currentTarget.open);
          }}
        >
          <summary hidden={!hasSavedRows}>Quick export</summary>
          <div className="export-quick-body">{oneOffControls}</div>
        </details>

        {multiple ? null : (
          <fieldset className="copy-actions">
            <legend>Copy as</legend>
            {codeChoices.map(({ format: target, name, key }) => (
              <button
                key={target}
                type="button"
                title={"Copy " + name + " (Alt+" + key + ")"}
                aria-label={"Copy " + name}
                aria-keyshortcuts={"Alt+" + key}
                disabled={pending}
                onClick={() => {
                  void send({ destination: "clipboard", format: target, liveShaders });
                }}
              >
                {name}
              </button>
            ))}
            <button
              type="button"
              aria-label="Copy PNG"
              aria-keyshortcuts={pngKeyShortcuts}
              disabled={pending}
              title={pngCopyTitle(scale)}
              onClick={() => {
                void send({ destination: "clipboard", format: "png", scale });
              }}
            >
              PNG
            </button>
            <button
              type="button"
              aria-label="Copy SVG"
              disabled={pending}
              title="Copy SVG"
              onClick={() => {
                void send({ destination: "clipboard", format: "svg" });
              }}
            >
              SVG
            </button>
            <button
              type="button"
              aria-label="Copy clone tag"
              disabled={pending}
              title="Copy an HTML reference to this layer for use in this file"
              onClick={() => {
                void send({ destination: "clipboard", format: "clone" });
              }}
            >
              Clone tag
            </button>
          </fieldset>
        )}
      </div>
    </section>
  );
}
