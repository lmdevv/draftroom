import {
  activePage,
  applyTextEdit,
  layerModes,
  readRangePaint,
  sliceTextRuns,
  replaceTextRange,
  SafeUrl,
  segmentText,
  styleRange,
  styleRangePaint,
  TextRun,
  textWrapCss,
  typographyOf,
  validTextRuns,
  verticalAlignCss,
  type DesignFile,
  type Layer,
  type Patch,
  type Point,
  type TextStylePatch,
} from "@draftroom/core";
import { Equal, Option, Predicate, Schema } from "effect";
import {
  Bold,
  Italic,
  Strikethrough,
  Underline,
  Link2,
  Check,
  type LucideIcon,
} from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FocusEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ColorSwatchButton } from "./color-swatch.tsx";
import type { ColorPanelChange, ColorPanelTokenTarget } from "./color-panel-target.ts";
import { ColorTokenControl } from "./color-token-control.tsx";
import { historyStep } from "./history-keys.ts";
import { holdOpenEdit } from "./open-edit.ts";
import { session } from "./session.ts";
import { RichText } from "./text-runs.tsx";
import { hasStack } from "./stack-style.ts";
import { typingShift } from "./sizing.ts";
import {
  emptyTextHistory,
  noteTextEdit,
  stepText,
  type TextEdit,
  type TextState,
} from "./text-history.ts";
import { boldWeight, copyStyle, isBold, runStyle, typeStyle } from "./typography.ts";
import "./rich-text.css";

const clipboardType = "application/x-draftroom-text";

const clipboard = Schema.Struct({ text: Schema.String, runs: Schema.Array(TextRun) }).check(
  Schema.makeFilter(({ text, runs }) => validTextRuns(text, runs)),
);

const readClipboard = Schema.decodeOption(Schema.fromJsonString(clipboard));

const validUrl = Schema.is(SafeUrl);

const toggles = [
  { name: "Bold", icon: Bold, codes: ["KeyB"], shift: false },
  { name: "Italic", icon: Italic, codes: ["KeyI"], shift: false },
  { name: "Underline", icon: Underline, codes: ["KeyU"], shift: false },
  { name: "Strikethrough", icon: Strikethrough, codes: ["KeyS", "KeyX"], shift: true },
] as const satisfies readonly {
  readonly name: string;
  readonly icon: LucideIcon;
  readonly codes: readonly string[];
  readonly shift: boolean;
}[];

type Toggle = (typeof toggles)[number]["name"];

type RangeDraft = { readonly key: string; readonly value: string };

function isScrollable(element: HTMLElement) {
  return element.dataset["overflow"] === "scroll";
}

function selection(input: HTMLTextAreaElement) {
  return { start: input.selectionStart, end: input.selectionEnd };
}

/** The drawn size before zoom and rotation. */
function drawnSize(element: HTMLElement) {
  const { width, height } = getComputedStyle(element);

  return { width: Number.parseFloat(width), height: Number.parseFloat(height) };
}

/** Pins and stacks place a layer themselves. Any other layer keeps the point it is aligned to. */
function placesItself(layer: Layer, element: HTMLElement) {
  return (
    getComputedStyle(element).position === "absolute" &&
    (layer.pins == null || (layer.pins.horizontal === "start" && layer.pins.vertical === "start"))
  );
}

/** Every save redraws the whole file, so it waits for a pause in the typing. */
const pauseMs = 2000;

/** The longest that unsaved typing waits, for a person who does not pause. */
const longestWaitMs = 10_000;

/** Smaller differences between positions are rounding. */
const tolerance = 1e-6;

type Runs = NonNullable<Layer["runs"]>;

/**
 * An open text. It outlives its field, because the browser draws a new field when someone moves the
 * text to another place in the tree.
 */
export type OpenTextState = {
  current: {
    readonly draft: Placement["draft"];
    readonly range: { readonly start: number; readonly end: number };
    /** The text and formatting that the document has from us, or had when the text was opened. */
    readonly persisted: Placement["draft"];
    readonly unsavedSince: number | null;
    readonly history: typeof emptyTextHistory;
  } | null;
};

/** Where the text stands while its size follows the typing. */
type Placement = {
  readonly draft: { readonly text: string; readonly runs: Runs };
  readonly layer: Layer;
  /** The drawn size that the typing started from. */
  readonly opened: ReturnType<typeof drawnSize>;
  readonly size: ReturnType<typeof drawnSize>;
  /** The position without what the typing moved, with the moves that other people made. */
  readonly base: Point;
  readonly shift: Point;
  /** The part of our own saves that the layer does not show yet. */
  readonly awaited: Point;
};

/** What someone else moved the layer by, given what our own saves moved. */
function movedBy(before: number, after: number, own: number) {
  const moved = after === before ? 0 : after - before - own;

  return Math.abs(moved) < tolerance ? 0 : moved;
}

function anchoredAlike(first: Layer, second: Layer) {
  return (
    typographyOf(first).align === typographyOf(second).align &&
    first.verticalAlign === second.verticalAlign &&
    first.rotation === second.rotation
  );
}

/**
 * Keep the point that the text is aligned to while typing changes its size. A move, resize or style
 * change by someone else in the meantime stays as that person made it.
 */
function follow(
  previous: Placement | null,
  layer: Layer,
  draft: Placement["draft"],
  size: Placement["size"],
): Placement {
  if (previous === null) {
    return {
      draft,
      layer,
      opened: size,
      size,
      base: { x: layer.x, y: layer.y },
      shift: { x: 0, y: 0 },
      awaited: { x: 0, y: 0 },
    };
  }

  const base = {
    x: previous.base.x + movedBy(previous.layer.x, layer.x, previous.awaited.x),
    y: previous.base.y + movedBy(previous.layer.y, layer.y, previous.awaited.y),
  };

  const awaited = {
    x: layer.x === previous.layer.x ? previous.awaited.x : 0,
    y: layer.y === previous.layer.y ? previous.awaited.y : 0,
  };

  const resized =
    previous.draft === draft &&
    previous.layer !== layer &&
    (size.width !== previous.size.width ||
      size.height !== previous.size.height ||
      !anchoredAlike(previous.layer, layer));

  if (resized) {
    return {
      draft,
      layer,
      opened: size,
      size,
      base: { x: base.x + previous.shift.x, y: base.y + previous.shift.y },
      shift: { x: 0, y: 0 },
      awaited,
    };
  }

  const shift = typingShift(layer, previous.opened, size);

  return { draft, layer, opened: previous.opened, size, base, shift, awaited };
}

/** Keep all text and formatting changes local until focus leaves both editor and toolbar. */
export function InlineText({
  design,
  layer,
  checkpoint,
  finish,
  interrupted,
  open,
}: {
  design: DesignFile;
  layer: Layer;
  open: OpenTextState;
  checkpoint: (patch: Patch) => void;
  finish: (patch?: Patch) => void;
  /** The field went away while it was open. The patch holds what the document does not have yet. */
  interrupted: (text: string, patch: Patch | undefined) => void;
}): ReactNode {
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const placement = useRef<Placement | null>(null);

  const [resumed] = useState(open.current);

  const persisted = useRef<Placement["draft"]>(
    resumed?.persisted ?? { text: layer.text, runs: layer.runs ?? [] },
  );

  const drawn = useRef(layer);
  const unsavedSince = useRef(resumed?.unsavedSince ?? null);

  const [draft, setDraft] = useState(
    resumed?.draft ?? { text: layer.text, runs: layer.runs ?? [] },
  );

  const [range, setRange] = useState(resumed?.range ?? { start: 0, end: layer.text.length });
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const rangeRef = useRef(range);
  rangeRef.current = range;
  const [weightDraft, setWeightDraft] = useState<RangeDraft | null>(null);
  const [linkDraft, setLinkDraft] = useState<RangeDraft | null>(null);
  const [previewPaint, setPreviewPaint] = useState<ColorPanelChange | null>(null);
  const savedRuns = useRef<Runs | null>(null);
  const saved = useRef(false);
  const history = useRef(resumed?.history ?? emptyTextHistory);
  const restored = useRef<TextState | null>(null);
  const { text, runs } = draft;
  const { start, end } = range;

  const fallbackColor = Predicate.isString(layer.fill) ? layer.fill : undefined;
  const fallbackOpacity = Predicate.isString(layer.fill) ? (layer.fillOpacity ?? 1) : 1;
  const fallbackToken = Predicate.isString(layer.fill) ? layer.fillToken : undefined;
  const activeModeId = layerModes(activePage(design).layers, design.themeMode).get(layer.id);

  const activeThemeMode =
    activeModeId === undefined
      ? undefined
      : (design.themeModes ?? []).find((mode) => mode.id === activeModeId);

  const renderedRuns =
    previewPaint === null
      ? runs
      : styleRangePaint(
          text,
          runs,
          start,
          end,
          previewPaint,
          fallbackColor,
          fallbackOpacity,
          fallbackToken,
        );

  const type = typographyOf(layer);

  // The editor shows every line, so it leaves out the clipping that the sizing copy keeps.
  const style = {
    ...typeStyle(type, runs),
    ...textWrapCss(layer, type),
    ...(type.overflow === "ellipsis" && { whiteSpace: "pre" as const }),
  };

  const visible = start < end;

  const selected = visible
    ? segmentText(text, runs).filter((run) => run.start < end && run.end > start)
    : [];

  const first = selected[0];

  const weight = (run: TextRun) =>
    run.weight ?? (run.bold === undefined ? type.weight : run.bold ? 800 : 400);

  const active = {
    Bold: selected.every((run) => isBold(weight(run))),
    Italic: selected.every((run) => run.italic ?? type.italic === true),
    Underline: selected.every((run) => runStyle(run, type).textDecoration === "underline"),
    Strikethrough: selected.every((run) => runStyle(run, type).textDecoration === "line-through"),
  };

  const rangePaint = readRangePaint(selected, fallbackColor, fallbackOpacity, fallbackToken);

  const rangeTokenTarget: ColorPanelTokenTarget = {
    label: "Range color token",
    binding: rangePaint.colorToken,
    mixed: rangePaint.colorTokenMixed,
    tokens: design.colorTokens ?? [],
    mode: activeThemeMode,
    onSelect: (tokenId, resolved) => {
      note("color", end);
      setDraft((current) => ({
        text: current.text,
        runs: styleRangePaint(
          current.text,
          current.runs,
          start,
          end,
          { color: resolved, colorToken: tokenId },
          fallbackColor,
          fallbackOpacity,
          fallbackToken,
        ),
      }));
    },
    onDetach: () => {
      note("color", end);
      setDraft((current) => ({
        text: current.text,
        runs: styleRangePaint(
          current.text,
          current.runs,
          start,
          end,
          { colorToken: null },
          fallbackColor,
          fallbackOpacity,
          fallbackToken,
        ),
      }));
    },
    onCreate: (id, name) => {
      const err = session.colorToken({ kind: "define", id, name, value: rangePaint.color });

      if (err !== undefined) return err;
      note("color", end);
      setDraft((current) => ({
        text: current.text,
        runs: styleRangePaint(
          current.text,
          current.runs,
          start,
          end,
          { color: rangePaint.color, colorToken: id },
          fallbackColor,
          fallbackOpacity,
          fallbackToken,
        ),
      }));

      return undefined;
    },
  };

  const key = String(start) + "-" + String(end);

  const weightValue =
    weightDraft?.key === key ? weightDraft.value : first ? String(weight(first)) : "";

  const linkValue = linkDraft?.key === key ? linkDraft.value : (first?.href ?? "");

  function syncRange(field: HTMLTextAreaElement) {
    const next = selection(field);
    setRange((current) =>
      current.start === next.start && current.end === next.end ? current : next,
    );
  }

  function note(kind: TextEdit["kind"], caret: number) {
    const before = { text, runs, start, end };
    history.current = noteTextEdit(history.current, before, { kind, at: performance.now(), caret });
  }

  /** The open editor has steps of its own. The file gets one step for the whole edit. */
  function step(direction: "undo" | "redo") {
    const next = stepText(history.current, { text, runs, start, end }, direction === "redo");

    if (next === undefined) return;

    // The picker closes when its text is no longer selected, so the text takes the focus back.
    if (next.state.start !== start || next.state.end !== end) input.current?.focus();
    history.current = next.history;
    restored.current = next.state;
    setWeightDraft(null);
    setDraft({ text: next.state.text, runs: next.state.runs });
    setRange({ start: next.state.start, end: next.state.end });
  }

  const placeCaret = useEffectEvent((field: HTMLTextAreaElement) => {
    if (resumed === null) field.select();
    else field.setSelectionRange(resumed.range.start, resumed.range.end);
  });

  const stepFromMenu = useEffectEvent((event: InputEvent) => {
    if (event.inputType !== "historyUndo" && event.inputType !== "historyRedo") return;
    event.preventDefault();
    step(event.inputType === "historyUndo" ? "undo" : "redo");
  });

  // New text moves the caret to the end, so put the selection back after it is drawn.
  useLayoutEffect(() => {
    const state = restored.current;

    if (state === null) return;
    restored.current = null;
    input.current?.setSelectionRange(state.start, state.end);
  }, [draft]);

  function remember() {
    open.current = {
      draft: draftRef.current,
      range: rangeRef.current,
      persisted: persisted.current,
      unsavedSince: unsavedSince.current,
      history: history.current,
    };
  }

  // A new field is drawn before this one goes away, so every change is kept at once.
  useLayoutEffect(remember);

  // Someone else formatted the text. Our own unsaved formatting wins, unsaved typing does not lose theirs.
  useLayoutEffect(() => {
    const before = drawn.current;
    drawn.current = layer;
    const theirs = layer.runs ?? [];

    if (Equal.equals(before.runs ?? [], theirs) || Equal.equals(theirs, persisted.current.runs))
      return;
    const own = persisted.current;
    persisted.current = { ...own, runs: theirs };

    setDraft((current) =>
      Equal.equals(current.runs, applyTextEdit(own.text, current.text, own.runs))
        ? { text: current.text, runs: applyTextEdit(layer.text, current.text, theirs) }
        : current,
    );
  }, [layer]);

  useLayoutEffect(() => {
    const element = input.current?.closest<HTMLElement>("[data-id]");

    if (element == null || !placesItself(layer, element)) {
      placement.current = null;

      return undefined;
    }

    const next = follow(placement.current, layer, draft, drawnSize(element));
    placement.current = next;
    const dx = next.base.x + next.shift.x - layer.x;
    const dy = next.base.y + next.shift.y - layer.y;

    element.style.translate =
      Math.abs(dx) < tolerance && Math.abs(dy) < tolerance
        ? ""
        : String(dx) + "px " + String(dy) + "px";

    return () => {
      element.style.removeProperty("translate");
    };
  }, [layer, draft]);

  useLayoutEffect(() => {
    const field = input.current;

    if (!field) return undefined;
    const update = () => syncRange(field);

    // The browser scrolls clipped frames to reveal the caret, which would move their artwork.
    const putBack = (element: HTMLElement) => {
      if (!isScrollable(element)) element.scrollTo(0, 0);
    };

    const keepPlace = ({ target }: Event) => {
      if (target instanceof HTMLElement && target.contains(field)) putBack(target);
    };

    const native = (event: InputEvent) => stepFromMenu(event);
    field.addEventListener("selectionchange", update);
    field.addEventListener("beforeinput", native);
    document.addEventListener("scroll", keepPlace, true);
    field.focus();
    placeCaret(field);
    syncRange(field);

    return () => {
      field.removeEventListener("selectionchange", update);
      field.removeEventListener("beforeinput", native);
      document.removeEventListener("scroll", keepPlace, true);

      // The event of the last scroll may come only after the field is gone.
      for (let parent = field.parentElement; parent !== null; parent = parent.parentElement)
        if (parent.scrollLeft !== 0 || parent.scrollTop !== 0) putBack(parent);
    };
  }, []);

  useLayoutEffect(() => {
    if (!visible) return undefined;

    function place() {
      const rect = input.current?.getBoundingClientRect();
      const menu = bar.current;

      if (!rect || !menu) return;
      const top = rect.top - menu.offsetHeight - 10;
      const left = rect.left + (rect.width - menu.offsetWidth) / 2;
      menu.style.left =
        String(Math.max(8, Math.min(left, innerWidth - menu.offsetWidth - 8))) + "px";
      menu.style.top =
        String(
          Math.max(
            8,
            Math.min(top < 8 ? rect.bottom + 10 : top, innerHeight - menu.offsetHeight - 8),
          ),
        ) + "px";
    }

    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);

    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [visible, start, end]);

  function format(patch: TextStylePatch, kind: TextEdit["kind"] = "other") {
    note(kind, end);
    setDraft((current) => ({
      text: current.text,
      runs: styleRange(current.text, current.runs, start, end, patch),
    }));
  }

  function toggle(name: Toggle) {
    switch (name) {
      case "Bold":
        setWeightDraft(null);
        format({ bold: null, weight: active.Bold ? 400 : boldWeight });
        break;
      case "Italic":
        format({ italic: !active.Italic });
        break;
      case "Underline":
        format({ decoration: active.Underline ? "none" : "underline" });
        break;
      case "Strikethrough":
        format({ decoration: active.Strikethrough ? "none" : "line-through" });
        break;
    }

    input.current?.focus();
  }

  /** The editor continues in its box, its toolbar, the color token menu and the color picker of the toolbar. */
  function continues(target: EventTarget | null) {
    return (
      target === input.current ||
      (target instanceof Node && root.current?.contains(target) === true) ||
      (target instanceof Node && bar.current?.contains(target) === true) ||
      (target instanceof Element &&
        target.closest(".color-popover, .ct-popover, .eyedropper") !== null)
    );
  }

  /** What the document does not have yet, or undefined when it has everything. */
  function unsavedPatch(): Patch | undefined {
    const { text: currentText, runs: currentRuns } = draftRef.current;
    const at = placement.current;

    const target =
      at === null ? undefined : { x: at.base.x + at.shift.x, y: at.base.y + at.shift.y };

    const moved =
      at !== null &&
      target !== undefined &&
      (Math.abs(target.x - at.layer.x - at.awaited.x) >= tolerance ||
        Math.abs(target.y - at.layer.y - at.awaited.y) >= tolerance)
        ? target
        : undefined;

    const typed = currentText !== persisted.current.text;
    const formatted = !Equal.equals(currentRuns, persisted.current.runs);

    if (!typed && !formatted && moved === undefined) return undefined;

    return {
      ...moved,
      ...((typed || formatted) && { text: currentText }),
      ...((formatted || (typed && currentRuns.length > 0)) && { runs: currentRuns }),
    };
  }

  /** Save what was typed so far. An empty text waits for the end, because nobody could see its layer. */
  function flushCheckpoint() {
    if (saved.current || draftRef.current.text === "") return;
    const patch = unsavedPatch();
    unsavedSince.current = null;

    if (patch === undefined) return;
    const at = placement.current;
    persisted.current = draftRef.current;

    if (at !== null && patch.x !== undefined && patch.y !== undefined)
      placement.current = { ...at, awaited: { x: patch.x - at.layer.x, y: patch.y - at.layer.y } };

    remember();
    checkpoint(patch);
  }

  function blur(event: FocusEvent) {
    if (continues(event.relatedTarget)) return;

    // Switching tabs or apps blurs the field without moving focus inside the page.
    if (
      event.relatedTarget === null &&
      (!document.hasFocus() || document.hidden || continues(document.activeElement))
    ) {
      flushCheckpoint();

      return;
    }

    save();
  }

  function save() {
    if (saved.current) return;
    saved.current = true;
    finish(unsavedPatch());
  }

  const interrupt = useEffectEvent(() => {
    if (saved.current) return;

    // The next field takes the focus before the listeners of this one are gone.
    saved.current = true;
    interrupted(draftRef.current.text, unsavedPatch());
  });

  useLayoutEffect(() => () => interrupt(), []);

  const leaveByFocus = useEffectEvent(({ target }: globalThis.FocusEvent) => {
    if (!continues(target)) save();
  });

  const leaveByPointer = useEffectEvent(({ target }: PointerEvent) => {
    if (input.current === null || continues(target)) return;
    save();
  });

  const flushNow = useEffectEvent(() => flushCheckpoint());

  const saveNow = useEffectEvent(() => save());

  const restoreOnFocus = useEffectEvent(() => {
    if (saved.current) return;
    const field = input.current;

    if (field === null || continues(document.activeElement)) return;
    const { start: from, end: to } = rangeRef.current;
    field.focus({ preventScroll: true });
    field.setSelectionRange(from, to);
  });

  useEffect(() => {
    if (draft.text === persisted.current.text && Equal.equals(draft.runs, persisted.current.runs)) {
      unsavedSince.current = null;

      return undefined;
    }

    const now = performance.now();
    unsavedSince.current ??= now;
    const wait = Math.min(pauseMs, unsavedSince.current + longestWaitMs - now);
    const timer = window.setTimeout(() => flushNow(), Math.max(0, wait));

    return () => window.clearTimeout(timer);
  }, [draft]);

  useEffect(() => {
    const onFocus = (event: globalThis.FocusEvent) => leaveByFocus(event);
    const onPointer = (event: PointerEvent) => leaveByPointer(event);
    const onWindowBlur = () => flushNow();
    const onWindowFocus = () => restoreOnFocus();

    const onVisibility = () => {
      if (document.hidden) flushNow();
    };

    const onLeave = () => saveNow();
    const onMaybeLeave = () => flushNow();
    const release = holdOpenEdit(() => saveNow(), "page");

    document.addEventListener("focusin", onFocus);
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", onWindowBlur);
    window.addEventListener("focus", onWindowFocus);
    window.addEventListener("pagehide", onLeave);
    window.addEventListener("beforeunload", onMaybeLeave);

    return () => {
      release();
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", onWindowBlur);
      window.removeEventListener("focus", onWindowFocus);
      window.removeEventListener("pagehide", onLeave);
      window.removeEventListener("beforeunload", onMaybeLeave);
    };
  }, []);

  function leaveLink(event: FocusEvent<HTMLInputElement | HTMLButtonElement>) {
    const form = event.currentTarget.form;

    if (form !== null && event.relatedTarget instanceof Node && form.contains(event.relatedTarget))
      return;

    form?.querySelector("input")?.setCustomValidity("");
    setLinkDraft(null);
  }

  function replace(field: HTMLTextAreaElement, value: typeof clipboard.Type) {
    const { start: from, end: to } = selection(field);
    note("other", from + value.text.length);
    field.setRangeText(value.text, from, to, "end");
    syncRange(field);
    setDraft({
      text: field.value,
      runs: replaceTextRange(runs, from, to, value.text.length, value.runs),
    });
  }

  function copy(event: ClipboardEvent<HTMLTextAreaElement>) {
    const field = event.currentTarget;
    const { start: from, end: to } = selection(field);

    if (from === to) return;
    const clipped = sliceTextRuns(runs, from, to);

    if (clipped.length === 0) return;
    const content = text.slice(from, to);
    event.preventDefault();
    event.clipboardData.setData("text/plain", content);
    event.clipboardData.setData(clipboardType, JSON.stringify({ text: content, runs: clipped }));

    if (event.type === "cut") replace(field, { text: "", runs: [] });
  }

  const accent = hasStack(layer) || !Predicate.isString(layer.fill) || layer.fillEnabled === false;
  const rich = renderedRuns.length > 0;

  return (
    <>
      <div
        ref={root}
        className="inline-text"
        style={{ alignContent: verticalAlignCss(layer) }}
        onPointerDown={(event) => {
          const field = input.current;

          if (field === null || event.target === field || event.button !== 0) return;
          event.preventDefault();
          event.stopPropagation();
          // Beside the text, continue at its nearest end.
          const caret = event.clientY < field.getBoundingClientRect().top ? 0 : text.length;
          field.focus();
          field.setSelectionRange(caret, caret);
        }}
      >
        <div className="inline-lines" data-vertical={layer.verticalAlign}>
          <span
            className="copy"
            aria-hidden="true"
            data-final-line={text === "" || text.endsWith("\n") ? true : undefined}
            style={{ ...copyStyle({ ...layer, runs: renderedRuns }), visibility: "hidden" }}
          >
            <RichText text={text} runs={renderedRuns} type={type} />
          </span>
          {rich ? (
            <span className="copy inline-paint" aria-hidden="true" style={style}>
              <RichText text={text} runs={renderedRuns} type={type} />
            </span>
          ) : null}
          <textarea
            ref={input}
            aria-label="Edit on canvas"
            className="copy inline"
            style={{
              ...style,
              color: rich ? "transparent" : accent ? "var(--accent)" : undefined,
              caretColor: accent || !Predicate.isString(layer.fill) ? "var(--accent)" : layer.fill,
            }}
            value={text}
            onFocus={(event) => syncRange(event.currentTarget)}
            onSelect={(event) => syncRange(event.currentTarget)}
            onChange={(event) => {
              const field = event.currentTarget;
              note("type", field.selectionStart);
              syncRange(field);
              setDraft({
                text: field.value,
                runs: applyTextEdit(text, field.value, runs, field.selectionStart),
              });
            }}
            onCopy={copy}
            onCut={copy}
            onPaste={(event) => {
              const value = readClipboard(event.clipboardData.getData(clipboardType));

              if (Option.isNone(value)) return;
              event.preventDefault();
              replace(event.currentTarget, value.value);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              const command = event.ctrlKey || event.metaKey;
              const direction = historyStep(event);

              const shortcut = toggles.find(
                (item) =>
                  item.codes.some((code) => code === event.code) && item.shift === event.shiftKey,
              );

              if (direction !== undefined) {
                event.preventDefault();
                event.stopPropagation();
                step(direction);
              } else if (command && !event.altKey && visible && shortcut) {
                event.preventDefault();
                event.stopPropagation();
                toggle(shortcut.name);
              } else if (event.key === "Escape" || (event.key === "Enter" && command)) {
                event.preventDefault();
                event.stopPropagation();
                save();
              }
            }}
            onBlur={blur}
          />
        </div>
      </div>
      {visible &&
        first &&
        createPortal(
          <div
            className="range-toolbar"
            role="toolbar"
            tabIndex={-1}
            aria-label="Format selected text"
            ref={bar}
            onPointerDown={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              event.stopPropagation();
              const direction = historyStep(event);

              const typing =
                event.target instanceof HTMLInputElement ||
                event.target instanceof HTMLTextAreaElement;

              if (direction !== undefined && !typing) {
                event.preventDefault();
                step(direction);
              } else if (event.key === "Escape") {
                event.preventDefault();
                input.current?.focus();
              } else if (
                event.key === "Backspace" &&
                !(event.target instanceof HTMLInputElement) &&
                !(event.target instanceof HTMLTextAreaElement)
              ) {
                event.preventDefault();
              }
            }}
            onBlur={blur}
          >
            {toggles.map(({ name, icon: Icon }) => (
              <button
                type="button"
                key={name}
                aria-label={name}
                title={name}
                aria-pressed={active[name]}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => toggle(name)}
              >
                <Icon />
              </button>
            ))}
            <input
              type="number"
              aria-label="Range weight"
              min={1}
              max={1000}
              title="Font weight"
              value={weightValue}
              onFocus={(event) => setWeightDraft({ key, value: event.currentTarget.value })}
              onChange={(event) => {
                const field = event.currentTarget;
                setWeightDraft({ key, value: field.value });

                if (field.validity.valid && Number.isInteger(field.valueAsNumber))
                  format({ weight: field.valueAsNumber, bold: null }, "weight");
              }}
              onBlur={() => setWeightDraft(null)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  input.current?.focus();
                }
              }}
            />
            <ColorSwatchButton
              ariaLabel="Range color"
              title="Text color"
              className="color-swatch-btn range-color-swatch"
              target={{
                id: ["range-color", layer.id, key].join(":"),
                label: "Range",
                value: rangePaint.color,
                mixed: rangePaint.colorMixed,
                token: rangeTokenTarget,
                ...(rangePaint.opacity !== undefined && {
                  opacity: rangePaint.opacity,
                  opacityMixed: rangePaint.opacityMixed,
                }),
                avoid: () =>
                  [input.current, bar.current, ...document.querySelectorAll("aside")].filter(
                    (element) => element !== null,
                  ),
                capture: () => {
                  savedRuns.current = runs;

                  return new Map();
                },
                onRestore: () => {
                  const before = savedRuns.current;

                  if (before === null || Equal.equals(before, runs) || !validTextRuns(text, before))
                    return;
                  note("other", end);
                  setDraft((current) => ({ ...current, runs: before }));
                },
                onPreview: (next) => {
                  if (next.color !== undefined || next.opacity !== undefined) setPreviewPaint(next);
                },
                onCancelPreview: () => setPreviewPaint(null),
                onCommit: (next, mergeKey) => {
                  if (next.color === undefined && next.opacity === undefined) return;
                  note(mergeKey === undefined ? "other" : "color", end);
                  setDraft((current) => ({
                    text: current.text,
                    runs: styleRangePaint(
                      current.text,
                      current.runs,
                      start,
                      end,
                      next,
                      fallbackColor,
                      fallbackOpacity,
                      fallbackToken,
                    ),
                  }));
                },
                onStep: (forward) => step(forward ? "redo" : "undo"),
              }}
            />
            <ColorTokenControl {...rangeTokenTarget} value={rangePaint.color} compact />
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const field = event.currentTarget.querySelector("input");

                if (!field) return;
                const href = field.value.trim();

                if (href === "" || validUrl(href)) {
                  setLinkDraft(null);
                  format({ href: href === "" ? null : href });
                  input.current?.focus();
                } else {
                  field.setCustomValidity("Use https://, http://, mailto:, tel: or a #fragment.");
                  field.reportValidity();
                }
              }}
            >
              <Link2 size={15} />
              <input
                aria-label="Link URL"
                placeholder="Link URL"
                value={linkValue}
                onFocus={(event) => setLinkDraft({ key, value: event.currentTarget.value })}
                onBlur={leaveLink}
                onChange={(event) => {
                  event.currentTarget.setCustomValidity("");
                  setLinkDraft({ key, value: event.currentTarget.value });
                }}
              />
              <button type="submit" aria-label="Apply link" title="Apply link" onBlur={leaveLink}>
                <Check />
              </button>
            </form>
          </div>,
          document.body,
        )}
    </>
  );
}
