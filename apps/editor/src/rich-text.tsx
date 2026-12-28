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
  type Typography,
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
import { ColorSwatchButton } from "./color-panel.tsx";
import type { ColorPanelChange, ColorPanelTokenTarget } from "./color-panel-target.ts";
import { ColorTokenControl } from "./color-token-control.tsx";
import { historyStep } from "./history-keys.ts";
import { session } from "./session.ts";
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

/** Canvas links preview their styling without navigating away from the document. */
export function RichText({
  text,
  runs,
  type,
}: {
  text: string;
  runs: Layer["runs"];
  type: Typography;
}): ReactNode {
  if (!runs || runs.length === 0) return text;

  return segmentText(text, runs).map((run) => {
    const style = runStyle(run, type);

    return run.href === undefined ? (
      <span key={run.start} style={style}>
        {run.text}
      </span>
    ) : (
      <a
        key={run.start}
        style={style}
        href={run.href}
        rel="noopener noreferrer"
        tabIndex={-1}
        draggable={false}
        onClick={(event) => event.preventDefault()}
      >
        {run.text}
      </a>
    );
  });
}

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

/** Keep all text and formatting changes local until focus leaves both editor and toolbar. */
export function InlineText({
  design,
  layer,
  finish,
}: {
  design: DesignFile;
  layer: Layer;
  finish: (patch?: Patch) => void;
}): ReactNode {
  const input = useRef<HTMLTextAreaElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const opened = useRef<ReturnType<typeof drawnSize> | null>(null);
  const shift = useRef<Point>({ x: 0, y: 0 });
  const [draft, setDraft] = useState({ text: layer.text, runs: layer.runs ?? [] });
  const [range, setRange] = useState({ start: 0, end: layer.text.length });
  const [weightDraft, setWeightDraft] = useState<RangeDraft | null>(null);
  const [linkDraft, setLinkDraft] = useState<RangeDraft | null>(null);
  const [previewPaint, setPreviewPaint] = useState<ColorPanelChange | null>(null);
  const savedRuns = useRef<NonNullable<Layer["runs"]> | null>(null);
  const saved = useRef(false);
  const history = useRef(emptyTextHistory);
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

  useLayoutEffect(() => {
    const element = input.current?.closest<HTMLElement>("[data-id]");

    if (element == null || !placesItself(layer, element)) return undefined;
    const size = drawnSize(element);
    opened.current ??= size;
    const { x, y } = typingShift(layer, opened.current, size);
    shift.current = { x, y };
    element.style.translate = String(x) + "px " + String(y) + "px";

    return () => {
      element.style.removeProperty("translate");
    };
  }, [layer, draft]);

  useLayoutEffect(() => {
    const field = input.current;

    if (!field) return undefined;
    const update = () => syncRange(field);

    // The browser scrolls clipped frames to reveal the caret, which would move their artwork.
    const keepPlace = ({ target }: Event) => {
      if (target instanceof HTMLElement && target.contains(field) && !isScrollable(target))
        target.scrollTo(0, 0);
    };

    const native = (event: InputEvent) => stepFromMenu(event);
    field.addEventListener("selectionchange", update);
    field.addEventListener("beforeinput", native);
    document.addEventListener("scroll", keepPlace, true);
    field.focus();
    field.select();
    syncRange(field);

    return () => {
      field.removeEventListener("selectionchange", update);
      field.removeEventListener("beforeinput", native);
      document.removeEventListener("scroll", keepPlace, true);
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

  /** The editor continues in its toolbar, color token menu, and color picker that the toolbar opens. */
  function continues(target: EventTarget | null) {
    return (
      target === input.current ||
      (target instanceof Node && bar.current?.contains(target) === true) ||
      (target instanceof Element &&
        target.closest(".color-popover, .ct-popover, .eyedropper") !== null)
    );
  }

  function blur(event: FocusEvent) {
    if (!continues(event.relatedTarget)) save();
  }

  function save() {
    if (saved.current) return;
    saved.current = true;
    const { x, y } = shift.current;
    const moved = x === 0 && y === 0 ? undefined : { x: layer.x + x, y: layer.y + y };

    if (Equal.equals(runs, layer.runs ?? []) && text === layer.text) finish();
    else if (layer.runs === undefined && runs.length === 0) finish({ ...moved, text });
    else finish({ ...moved, text, runs });
  }

  const leaveByFocus = useEffectEvent(({ target }: globalThis.FocusEvent) => {
    if (!continues(target)) save();
  });

  const leaveByPointer = useEffectEvent(({ target }: PointerEvent) => {
    const field = input.current;
    const focused = document.activeElement;

    if (field === null || continues(target)) return;

    if (focused !== field && bar.current?.contains(focused) !== true)
      field.focus({ preventScroll: true });
  });

  // With the focus in the picker, a press elsewhere never blurs the text. Give the focus back
  // first, so that leaving works as it does without the picker.
  useEffect(() => {
    const onFocus = (event: globalThis.FocusEvent) => leaveByFocus(event);
    const onPointer = (event: PointerEvent) => leaveByPointer(event);
    document.addEventListener("focusin", onFocus);
    document.addEventListener("pointerdown", onPointer, true);

    return () => {
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("pointerdown", onPointer, true);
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
                event.currentTarget.blur();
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
