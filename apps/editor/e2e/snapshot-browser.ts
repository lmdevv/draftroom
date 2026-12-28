import { chromium, expect, type BrowserContext, type Page, type Worker } from "@playwright/test";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveChromiumExecutable, unpackedExtensionDir } from "./snapshot-extension-fixture.ts";

type ShadowNode = {
  readonly nodeId: number;
  readonly nodeName: string;
  readonly nodeValue: string;
  readonly attributes?: string[];
  readonly children?: ShadowNode[];
  readonly shadowRoots?: ShadowNode[];
};

/** Browser with the built extension, started the way the browser starts it. */
export type SnapshotBrowser = {
  readonly context: BrowserContext;
  readonly worker: Worker;
  readonly close: () => Promise<void>;
};

/**
 * Start a browser with a copy of the built extension. A click on its toolbar button would allow it
 * on the page. A test cannot click there, so only the copy may open every site.
 */
export async function launchSnapshotBrowser(): Promise<SnapshotBrowser> {
  const folder = await mkdtemp(join(tmpdir(), "draftroom-snapshot-"));
  const extension = join(folder, "extension");
  await cp(unpackedExtensionDir, extension, { recursive: true });
  const manifest = join(extension, "manifest.json");
  const text = await readFile(manifest, "utf8");
  await writeFile(manifest, text.replace("{", '{\n  "host_permissions": ["<all_urls>"],'));
  const executablePath = resolveChromiumExecutable();

  const context = await chromium.launchPersistentContext(join(folder, "profile"), {
    headless: false,
    ...(executablePath !== undefined && { executablePath }),
    viewport: { width: 1484, height: 1066 },
    permissions: ["clipboard-read", "clipboard-write"],
    args: [
      "--headless=new",
      "--no-sandbox",
      "--disable-lcd-text",
      // A site without HTTPS, where a page has no clipboard of its own.
      "--host-resolver-rules=MAP plain.test 127.0.0.1",
      "--disable-extensions-except=" + extension,
      "--load-extension=" + extension,
    ],
  });

  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));

  return {
    context,
    worker,
    close: async () => {
      await context.close();
      await rm(folder, { recursive: true, force: true });
    },
  };
}

/** Everything inside the closed interface of the extension, as only the browser itself sees it. */
async function pickerNodes(page: Page): Promise<readonly ShadowNode[]> {
  const session = await page.context().newCDPSession(page);
  const { root } = await session.send("DOM.getDocument", { depth: -1, pierce: true });
  await session.detach();
  const found: ShadowNode[] = [];

  const visit = (node: ShadowNode, inside: boolean) => {
    const host = node.attributes?.includes("data-draftroom-snapshot") === true;

    if (inside) found.push(node);

    for (const child of [...(node.shadowRoots ?? []), ...(node.children ?? [])])
      visit(child, inside || host);
  };

  visit(root, false);

  return found;
}

const textIn = (node: ShadowNode): string =>
  node.nodeName === "STYLE"
    ? ""
    : node.nodeValue + (node.children ?? []).map(textIn).join(node.nodeName === "DIV" ? " " : "");

async function textOf(page: Page, className: string): Promise<string> {
  const nodes = await pickerNodes(page);

  const node = nodes.find(({ attributes = [] }) =>
    attributes.some((value, index) => index % 2 === 1 && value.split(" ").includes(className)),
  );

  return node === undefined ? "" : textIn(node).trim();
}

/** Name and size that the picker shows beside the highlighted element. */
export const pickerBadge = (page: Page) => textOf(page, "badge");

/** Message after a copy. */
export const snapshotToast = (page: Page) => textOf(page, "toast");

type ExtensionShortcut = { readonly name: string; readonly shortcut: string };

type ExtensionTab = { readonly id: number; readonly url: string };

/** What a test calls inside the service worker of the extension. */
declare const chrome: {
  readonly tabs: {
    readonly query: (filter: { readonly active?: boolean }) => Promise<readonly ExtensionTab[]>;
  };
  readonly scripting: {
    readonly executeScript: (injection: {
      readonly target: { readonly tabId: number };
      readonly files: readonly string[];
    }) => Promise<void>;
  };
  readonly commands: { readonly getAll: () => Promise<readonly ExtensionShortcut[]> };
};

/** Shortcuts that the browser really gave to the extension. */
export const assignedShortcuts = ({ worker }: SnapshotBrowser) =>
  worker.evaluate(() => chrome.commands.getAll());

/** Run the script of the extension on a page, as its toolbar button does. */
export async function startSnapshot({ worker }: SnapshotBrowser, page: Page): Promise<void> {
  await page.bringToFront();

  await worker.evaluate(async (url) => {
    const tab = (await chrome.tabs.query({})).find((candidate) => candidate.url === url);

    if (tab === undefined) throw new Error("Missing tab");
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
  }, page.url());
}

/** Click a button in the closed interface of the picker. */
export async function clickPickerButton(page: Page, label: string): Promise<void> {
  const button = (await pickerNodes(page)).find(
    (node) => node.nodeName === "BUTTON" && textIn(node) === label,
  );

  if (button === undefined) throw new Error("Missing button " + label);
  const session = await page.context().newCDPSession(page);
  await session.send("DOM.getDocument", { depth: -1, pierce: true });
  const { model } = await session.send("DOM.getBoxModel", { nodeId: button.nodeId });
  await session.detach();
  const [left = 0, top = 0, , , right = 0, bottom = 0] = model.border;
  await page.mouse.click((left + right) / 2, (top + bottom) / 2);
}

export type SnapshotCopy = {
  readonly text: string;
  readonly note: string;
  readonly milliseconds: number;
};

/** Copy one element with the mouse and the arrow keys, or press a button of the picker. */
export async function copySnapshot(
  browser: SnapshotBrowser,
  page: Page,
  part: string,
): Promise<SnapshotCopy> {
  await page.evaluate(() => document.querySelector("[data-draftroom-snapshot]")?.remove());
  await startSnapshot(browser, page);
  let from = Date.now();

  if (part.startsWith("#")) {
    const box = await page.locator(part).boundingBox();

    if (box === null) throw new Error("Missing " + part);
    // A round corner does not belong to its element.
    await page.mouse.move(box.x + box.width / 2 + 1, box.y + 3);
    await page.mouse.move(box.x + box.width / 2, box.y + 2);

    await expect(async () => {
      if ((await pickerBadge(page)).includes(part)) return;
      await page.keyboard.press("ArrowUp");
      expect(await pickerBadge(page)).toContain(part);
    }).toPass({ intervals: [0], timeout: 10_000 });
    from = Date.now();
    await page.keyboard.press("Enter");
  } else await clickPickerButton(page, part);

  let note = "";

  await expect
    .poll(async () => (note = await snapshotToast(page)), { timeout: 60_000, intervals: [50] })
    .not.toBe("");
  const milliseconds = Date.now() - from;

  return { text: await page.evaluate(() => navigator.clipboard.readText()), note, milliseconds };
}

/** Text on the clipboard, read by a page that has nothing to do with the copy. */
export async function readClipboard(
  { context }: SnapshotBrowser,
  address: string,
): Promise<string> {
  const reader = await context.newPage();
  await reader.goto(address);
  await reader.bringToFront();
  const text = await reader.evaluate(() => navigator.clipboard.readText());
  await reader.close();

  return text;
}

/** Paste with the keyboard into an empty document. */
export async function pasteInNewDocument(editor: Page, address: string): Promise<void> {
  await editor.bringToFront();
  await editor.goto(address);
  await editor.getByRole("button", { name: "New document", exact: true }).click();
  await expect(editor.locator(".camera [data-id]")).toHaveCount(0);
  await editor.keyboard.press("Control+v");
}

/** How far two pictures of the same size are apart, by the average color of small squares. */
export type PictureDistance = {
  readonly width: number;
  readonly height: number;
  /** Share of the squares with content whose color is clearly different. */
  readonly different: number;
};

/**
 * Compare averages of squares instead of single pixels. Another edge of a letter does not count,
 * but text, color or a box at another place does.
 */
export function comparePictures(
  page: Page,
  expected: Buffer,
  actual: Buffer,
): Promise<PictureDistance> {
  return page.evaluate(
    async ([first, second]) => {
      const square = 12;

      const [a, b] = await Promise.all([
        createImageBitmap(await (await fetch(first)).blob()),
        createImageBitmap(await (await fetch(second)).blob()),
      ]);

      const columns = Math.ceil(Math.max(a.width, b.width) / square);
      const rows = Math.ceil(Math.max(a.height, b.height) / square);

      /** Average red, green and blue of every square. */
      const [before = [], after = []] = [a, b].map((image) => {
        const canvas = document.createElement("canvas");
        canvas.width = columns * square;
        canvas.height = rows * square;
        const context = canvas.getContext("2d", { willReadFrequently: true });

        if (context === null) throw new Error("Missing canvas");
        context.drawImage(image, 0, 0);

        return Array.from({ length: columns * rows }, (_, cell) => {
          const left = (cell % columns) * square;
          const top = Math.floor(cell / columns) * square;
          const { data } = context.getImageData(left, top, square, square);

          return [0, 1, 2].map((channel) => {
            let sum = 0;

            for (let at = channel; at < data.length; at += 4) sum += data[at] ?? 0;

            return Math.round(sum / square ** 2);
          });
        });
      });

      const counts = new Map<string, number>();

      for (const color of before.map(String)) counts.set(color, (counts.get(color) ?? 0) + 1);

      // Empty squares are always equal and would hide a mistake.
      const empty = [...counts].toSorted(([, one], [, two]) => two - one)[0]?.[0];
      let content = 0;
      let different = 0;

      for (const [cell, color] of before.entries()) {
        const other = after[cell] ?? [];

        if (String(color) !== empty || String(other) !== empty) content += 1;

        if (color.some((value, channel) => Math.abs(value - (other[channel] ?? 0)) > 12))
          different += 1;
      }

      return {
        width: b.width - a.width,
        height: b.height - a.height,
        different: different / Math.max(1, content),
      };
    },
    [
      "data:image/png;base64," + expected.toString("base64"),
      "data:image/png;base64," + actual.toString("base64"),
    ] as const,
  );
}
