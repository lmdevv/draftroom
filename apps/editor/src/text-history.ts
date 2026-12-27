import type { Layer } from "@draftroom/core";

/** What the canvas text editor shows at one moment. */
export type TextState = {
  readonly text: string;
  readonly runs: NonNullable<Layer["runs"]>;
  readonly start: number;
  readonly end: number;
};

/** Edits of one kind in quick succession, such as typing a word, share a step. */
export type TextEdit = {
  readonly kind: "type" | "weight" | "color" | "other";
  readonly at: number;
  /** Where the caret stands after the edit. */
  readonly caret: number;
};

export type TextHistory = {
  readonly past: readonly TextState[];
  readonly future: readonly TextState[];
  readonly last: TextEdit | null;
};

export const emptyTextHistory: TextHistory = { past: [], future: [], last: null };

const pause = 1000;

function continues(last: TextEdit | null, before: TextState, edit: TextEdit) {
  if (last === null || edit.kind === "other" || last.kind !== edit.kind) return false;

  if (edit.at - last.at >= pause) return false;

  return edit.kind !== "type" || (before.start === before.end && before.start === last.caret);
}

/** Keep the state from before an edit, unless the edit continues the previous one. */
export function noteTextEdit(history: TextHistory, before: TextState, edit: TextEdit): TextHistory {
  const past = continues(history.last, before, edit) ? history.past : [...history.past, before];

  return { past, future: [], last: edit };
}

/** Go one step back or forward. Undefined when there is none. */
export function stepText(
  history: TextHistory,
  current: TextState,
  forward: boolean,
): { readonly history: TextHistory; readonly state: TextState } | undefined {
  const state = (forward ? history.future : history.past).at(-1);

  if (state === undefined) return undefined;

  return {
    state,
    history: forward
      ? { past: [...history.past, current], future: history.future.slice(0, -1), last: null }
      : { past: history.past.slice(0, -1), future: [...history.future, current], last: null },
  };
}
