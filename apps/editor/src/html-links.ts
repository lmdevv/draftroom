import { hasOwnBoxLook } from "./import-inline-flow.ts";
import { inline } from "./html-tags.ts";

const length = { fontSize: 16, rootFontSize: 16 };

const ink = { color: "#000000", opacity: 1 };

/** Whether a node and everything in it can be a part of one text. */
function isWords(node: Node): boolean {
  if (node instanceof Text) return true;

  return (
    node instanceof HTMLElement &&
    inline.has(node.tagName) &&
    !hasOwnBoxLook(node, length, ink) &&
    Array.from(node.childNodes).every(isWords)
  );
}

/** Elements that hold no link of the page around them. */
const closed = "a,button,input,select,textarea,svg";

function linkRuns(parent: HTMLElement, link: HTMLElement): void {
  let run: ChildNode[] = [];

  const close = () => {
    const [first] = run;

    if (first !== undefined && run.some((node) => node.textContent?.trim() !== "")) {
      const words = parent.ownerDocument.createElement("a");
      words.setAttribute("href", link.getAttribute("href") ?? "");
      words.style.color = "inherit";
      const { textDecoration, textDecorationLine } = link.style;

      if (textDecorationLine !== "") words.style.textDecorationLine = textDecorationLine;
      else if (textDecoration !== "") words.style.textDecoration = textDecoration;
      first.before(words);
      words.append(...run);
    }

    run = [];
  };

  for (const child of Array.from(parent.childNodes)) {
    if (isWords(child)) {
      run.push(child);
      continue;
    }

    close();

    if (child instanceof HTMLElement && !child.matches(closed)) linkRuns(child, link);
  }

  close();
}

/**
 * A layer that is a box has no address, only its words can. So a link that is a box, or that has
 * pictures, boxes or blocks in it, hands its address to all the words inside.
 */
export function linkWords(root: HTMLElement): void {
  const links = Array.from(root.querySelectorAll<HTMLElement>("a[href]"));

  if (root.matches("a[href]")) links.unshift(root);

  for (const link of links) if (!isWords(link)) linkRuns(link, link);
}
