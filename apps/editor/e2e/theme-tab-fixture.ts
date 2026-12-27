import { expect, type Page } from "@playwright/test";
import { Effect } from "effect";
import {
  ColorTokenId,
  LayerId,
  newLayer,
  PageId,
  readDesign,
  ThemeTokenId,
  type DesignFile,
} from "@draftroom/core";

export const viewport = { width: 1484, height: 1066 };

export const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

export const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

export const themePanel = (page: Page) =>
  page.getByRole("tabpanel", { name: "Theme", exact: true });

export const tokenRow = (page: Page, name: string) =>
  themePanel(page).locator(".theme-token-row", {
    has: page.locator(".theme-token-name", { hasText: new RegExp("^" + name + "$") }),
  });

export const mod = process.platform === "darwin" ? "Meta" : "Control";

export async function saved(page: Page) {
  const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (raw === null) throw new Error("Missing saved document");

  return Effect.runPromise(readDesign(raw));
}

export async function openDesign(page: Page, design: DesignFile) {
  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name: "theme-tab.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(design)),
  });
  await expect(page.locator('[data-id="board"]')).toBeVisible();
}

export function makeBoardDoc(extra: Partial<DesignFile> = {}): DesignFile {
  const canvas = PageId.make("canvas");
  const board = LayerId.make("board");
  const pill = LayerId.make("pill");

  return {
    version: 2,
    name: "Theme Tab",
    activePageId: canvas,
    pages: [
      {
        id: canvas,
        name: "Canvas",
        layers: [
          {
            ...newLayer(board, "Frame", { x: 80, y: 80, width: 420, height: 240 }),
            name: "Board",
            fill: "#f8fafc",
            radius: 12,
          },
          {
            ...newLayer(pill, "Rectangle", { x: 24, y: 24, width: 140, height: 56 }, board),
            name: "Pill",
            fill: "#3b82f6",
            radius: 8,
          },
        ],
      },
    ],
    ...extra,
  };
}

/** Three colors, a radius and a font, which are enough to move, range-select and search. */
export const fewTokens = {
  colorTokens: [
    { id: ColorTokenId.make("c1"), name: "alpha", value: "#ef4444" },
    { id: ColorTokenId.make("c2"), name: "beta", value: "#22c55e" },
    { id: ColorTokenId.make("c3"), name: "gamma", value: "#3b82f6" },
  ],
  themeTokens: [
    { id: ThemeTokenId.make("r1"), kind: "radius", name: "sm", value: 4 },
    { id: ThemeTokenId.make("f1"), kind: "fontFamily", name: "sans", value: "Inter Variable" },
  ],
} as const satisfies Partial<DesignFile>;

/** The editing window of a token, whatever its kind is. */
export const tokenWindow = (page: Page) => page.locator("dialog.theme-popover");

export const colorNames = async (page: Page) =>
  (await saved(page)).colorTokens?.map(({ name }) => name) ?? [];

/** Put text on the clipboard of the test browser. */
export const writeClipboard = (page: Page, text: string) =>
  page.evaluate((value) => navigator.clipboard.writeText(value), text);

/** Choose an entry of the right-click menu of a token. */
export async function tokenAction(page: Page, name: string, action: string) {
  await tokenRow(page, name).click({ button: "right" });
  await page.getByRole("menuitem", { name: action, exact: true }).click();
}
