import { assert, it } from "vitest";
import { emptyTextHistory, noteTextEdit, stepText, type TextState } from "./text-history.ts";

const state = (text: string, caret = text.length): TextState => ({
  text,
  runs: [],
  start: caret,
  end: caret,
});

it("undoes one burst of typing at a time and redoes it", () => {
  let history = noteTextEdit(emptyTextHistory, state("a"), { kind: "type", at: 0, caret: 2 });
  history = noteTextEdit(history, state("ab"), { kind: "type", at: 300, caret: 3 });
  history = noteTextEdit(history, state("abc"), { kind: "type", at: 2000, caret: 4 });
  const first = stepText(history, state("abcd"), false);
  assert.equal(first?.state.text, "abc");
  const second = stepText(first?.history ?? emptyTextHistory, state("abc"), false);
  assert.equal(second?.state.text, "a");
  assert.isUndefined(stepText(second?.history ?? emptyTextHistory, state("a"), false));
  const again = stepText(second?.history ?? emptyTextHistory, state("a"), true);
  assert.equal(again?.state.text, "abc");
});

it("starts a new step after the caret moves, a selection is replaced or the format changes", () => {
  let history = noteTextEdit(emptyTextHistory, state("ab"), { kind: "type", at: 0, caret: 3 });
  history = noteTextEdit(history, state("abc", 0), { kind: "type", at: 100, caret: 1 });
  assert.lengthOf(history.past, 2);
  const selected = { ...state("xabc"), start: 0 };
  history = noteTextEdit(history, selected, { kind: "type", at: 200, caret: 1 });
  assert.lengthOf(history.past, 3);
  history = noteTextEdit(history, state("y"), { kind: "other", at: 210, caret: 1 });
  history = noteTextEdit(history, state("y"), { kind: "other", at: 220, caret: 1 });
  assert.lengthOf(history.past, 5);
});

it("merges quick changes of one color and drops the redo steps", () => {
  let history = noteTextEdit(emptyTextHistory, state("a"), { kind: "color", at: 0, caret: 1 });
  history = stepText(history, state("a"), false)?.history ?? history;
  assert.lengthOf(history.future, 1);
  history = noteTextEdit(history, state("a"), { kind: "color", at: 100, caret: 1 });
  history = noteTextEdit(history, state("a"), { kind: "color", at: 200, caret: 1 });
  assert.lengthOf(history.past, 1);
  assert.lengthOf(history.future, 0);
});
