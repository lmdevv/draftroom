import type { WebSnapshotDocument, WebSnapshotElementNode, WebSnapshotNode } from "@draftroom/core";
import type { RepeatedText } from "./repeated-text.ts";

/** Stands between texts that do not share a line. */
const gap = "\n";

/** Texts of a snapshot in their order, with the place of each text node among them. */
function readTexts(body: WebSnapshotElementNode) {
  const texts: string[] = [];
  const places = new Map<WebSnapshotNode, number>();

  const visit = (node: WebSnapshotNode) => {
    if (node.kind === "text") {
      places.set(node, texts.length);
      texts.push(node.text);
    } else if (node.kind === "element") {
      const flows = ["inline", "contents"].includes(node.style.display);

      if (!flows) texts.push(gap);
      node.children.forEach(visit);

      if (!flows) texts.push(gap);
    } else texts.push(gap);
  };

  visit(body);

  return { texts, places };
}

/**
 * Hide the texts of fields in everything that a snapshot says about a page. Texts are searched
 * together, because a page can put every word or letter of one into an element of its own. Addresses
 * and drawings are cleaned where they are read.
 */
export function hideRepeated(
  doc: WebSnapshotDocument,
  { hide, hideTogether }: RepeatedText,
): WebSnapshotDocument {
  const { texts, places } = readTexts(doc.body);
  const hidden = hideTogether(texts);

  const elementOf = (node: WebSnapshotElementNode): WebSnapshotElementNode => ({
    ...node,
    ...(node.name !== undefined && { name: hide(node.name) }),
    ...(node.inputText !== undefined && { inputText: hide(node.inputText) }),
    children: node.children.map(nodeOf),
  });

  const nodeOf = (node: WebSnapshotNode): WebSnapshotNode => {
    if (node.kind === "element") return elementOf(node);

    if (node.kind === "text")
      return { ...node, text: hidden[places.get(node) ?? -1] ?? hide(node.text) };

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
