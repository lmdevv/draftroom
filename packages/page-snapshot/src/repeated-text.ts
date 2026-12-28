import type { WebSnapshotDocument, WebSnapshotElementNode, WebSnapshotNode } from "@draftroom/core";

/** Neutral letters in place of a text. Its spaces and lines stay. */
export function standInFor(text: string): string {
  const letters = "sampletext";
  let position = 0;

  return text.replace(/\S/g, () => {
    const letter = letters[position % letters.length] ?? "x";
    position += 1;

    return letter;
  });
}

/** Finds the texts of fields wherever a page repeats them. */
export type RepeatedText = {
  readonly isIn: (text: string) => boolean;
  /** Put neutral letters in the place of every repeated text. The length stays the same. */
  readonly hide: (text: string) => string;
};

const special = /[\\^$.*+?()[\]{}|/]/g;

/** Addresses and names write a space in other ways. */
const between = String.raw`[\s_+-]+`;

/** Look for texts in any case. Longer ones win, because a short one can be a part of them. */
export function repeatedText(values: readonly string[]): RepeatedText {
  if (values.length === 0) return { isIn: () => false, hide: (text) => text };

  const source = values
    .toSorted((a, b) => b.length - a.length)
    .map((value) =>
      value
        .split(" ")
        .map((word) => word.replace(special, String.raw`\$&`))
        .join(between),
    )
    .join("|");

  const first = new RegExp(source, "iu");
  const every = new RegExp(source, "giu");

  return {
    isIn: (text) => first.test(text),
    hide: (text) => (first.test(text) ? text.replace(every, standInFor) : text),
  };
}

/**
 * Hide the texts of fields in everything that a snapshot says about a page. Addresses are cleaned
 * where they are read, because they can keep their other parts.
 */
export function hideRepeated(
  doc: WebSnapshotDocument,
  { hide }: RepeatedText,
): WebSnapshotDocument {
  const elementOf = (node: WebSnapshotElementNode): WebSnapshotElementNode => ({
    ...node,
    ...(node.name !== undefined && { name: hide(node.name) }),
    ...(node.inputText !== undefined && { inputText: hide(node.inputText) }),
    children: node.children.map(nodeOf),
  });

  const nodeOf = (node: WebSnapshotNode): WebSnapshotNode => {
    if (node.kind === "element") return elementOf(node);

    if (node.kind === "text") return { ...node, text: hide(node.text) };

    return node.kind === "break" || node.name === undefined
      ? node
      : { ...node, name: hide(node.name) };
  };

  return {
    ...doc,
    ...(doc.title !== undefined && { title: hide(doc.title) }),
    body: elementOf(doc.body),
  };
}
