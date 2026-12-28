import { hasSlowDirections, slowDirections } from "./direction-work.ts";
import { isInlineLevel } from "./html-clean.ts";
import { maxImportedLayers, tooManyLayers } from "./import-limits.ts";

const tableParts = new Set(["BR", "COL", "COLGROUP", "TABLE", "TBODY", "TFOOT", "THEAD", "TR"]);

const keepsLines = (element: HTMLElement) =>
  element.closest("pre") !== null || /^(?:pre|break-spaces)/.test(element.style.whiteSpace);

/** The element whose lines hold a node. */
function blockAround(node: Node, root: HTMLElement): Node {
  let block = node.parentElement;

  while (block !== null && block !== root && isInlineLevel(block)) block = block.parentElement;

  return block ?? root;
}

/**
 * Reason to refuse markup before the browser lays out a copy of it, because nothing can stop the
 * browser then. The importer counts again, since one element can become several layers.
 */
export function markupProblem(root: HTMLElement): string | undefined {
  const walker = root.ownerDocument.createTreeWalker(
    root,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    (node) => (node instanceof SVGElement ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  );

  const texts = new Map<Node, string>();
  let blocks = 0;

  while (walker.nextNode() !== null) {
    const { currentNode: node } = walker;

    if (node instanceof HTMLElement && !tableParts.has(node.tagName) && !isInlineLevel(node))
      blocks += 1;

    if (blocks > maxImportedLayers) return tooManyLayers;
    const isBreak = node instanceof HTMLBRElement;

    if (!isBreak && !(node instanceof Text)) continue;
    const { parentElement: parent } = node;

    const words = isBreak
      ? "\n"
      : parent !== null && keepsLines(parent)
        ? node.data
        : node.data.replaceAll("\n", " ");

    const block = blockAround(node, root);
    texts.set(block, (texts.get(block) ?? "") + words);
  }

  return hasSlowDirections(Array.from(texts.values(), (text) => ({ text })))
    ? slowDirections
    : undefined;
}
