import { expect, test, type Page } from "@playwright/test";
import { LayerId, newLayer, type Layer, type Sheet } from "@draftroom/core";
import { commandGroups, listedShortcuts, type ListedShortcut } from "../src/commands.ts";
import { menuItem } from "./menu.ts";

const stack = {
  ...newLayer(LayerId.make("stack"), "Frame", { x: 0, y: 0, width: 260, height: 120 }),
  name: "Stack",
  layout: { direction: "row", padding: 10, gap: 10, align: "start", justify: "start" },
} as const satisfies Layer;

const chip = {
  ...newLayer(LayerId.make("chip"), "Rectangle", { x: 0, y: 0, width: 60, height: 60 }, stack.id),
  name: "Chip",
};

function block(id: string, x: number) {
  return {
    ...newLayer(LayerId.make(id), "Rectangle", { x, y: 200, width: 50, height: 50 }),
    name: id,
  };
}

const sheet: Sheet = {
  version: 1,
  name: "Keys",
  layers: [
    stack,
    chip,
    block("One", 0),
    block("Two", 90),
    block("Three", 220),
    {
      ...block("Glow", 320),
      fill: {
        kind: "linear",
        angle: 90,
        stops: [
          { position: 0, color: "#ff7a59", opacity: 1 },
          { position: 100, color: "#ffd27a", opacity: 1 },
        ],
      },
    },
    {
      ...newLayer(LayerId.make("words"), "Text", { x: 0, y: 300, width: 200, height: 40 }),
      name: "Words",
      text: "Words",
    },
    { ...block("Fixed", 420), locked: true },
  ],
};

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const panel = (page: Page) => page.getByRole("region", { name: "Keyboard shortcuts" });

const rows = (page: Page) => panel(page).locator("[data-shortcut]");

async function open(page: Page) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "keys.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await expect(button(page, "Chip")).toBeVisible();
}

test("the list opens from the keys and the main menu, and search filters it", async ({
  page,
}, info) => {
  await open(page);
  await button(page, "One").click();
  await page.keyboard.press("Control+Shift+?");
  const search = page.getByLabel("Search shortcuts");
  await expect(search).toBeFocused();
  await expect(rows(page)).toHaveCount(listedShortcuts.length);
  await expect(panel(page).getByRole("heading", { level: 3 })).toHaveText([...commandGroups]);
  await page.screenshot({ path: info.outputPath("shortcut-list.png") });

  await search.fill("clip content");
  await expect(rows(page)).toHaveText([/Clip content.*Alt\+C/]);
  await search.fill("alt shift f");
  await expect(rows(page).filter({ hasText: "Fill container" })).toBeVisible();
  await search.fill("zeppelin");
  await expect(rows(page)).toHaveCount(0);
  await expect(panel(page)).toContainText("No shortcuts match “zeppelin”.");

  // Escape closes the list and nothing else.
  await search.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(button(page, "One")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "One")).toBeFocused();

  await button(page, "Main menu").click();
  await menuItem(page, "Keyboard shortcuts").click();
  await expect(search).toBeFocused();
  // From the close button too, no key reaches the canvas.
  await page.keyboard.press("Shift+Tab");
  await expect(button(page, "Close keyboard shortcuts")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(button(page, "One")).toHaveAttribute("aria-pressed", "true");
});

test("the canvas stays usable while the list is open", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Control+Shift+?");
  await expect(panel(page)).toBeVisible();
  await button(page, "Two").click();
  await expect(button(page, "Two")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Control+d");
  await expect(button(page, "Undo")).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press("Control+Shift+?");
  await expect(panel(page)).toHaveCount(0);
});

/** Layers to select before pressing a key that needs something other than one plain block. */
const selections: Partial<Record<ListedShortcut["group"] | ListedShortcut["id"], string[]>> = {
  Alignment: ["One", "Two", "Three"],
  Text: ["Words"],
  "wrap-flex": ["One", "Two"],
  group: ["One", "Two"],
  "remove-flex": ["Stack"],
  "clip-content": ["Stack"],
  "create-component": ["Stack"],
  "toggle-absolute": ["Chip"],
  "edit-gradient": ["Glow"],
  "select-children": ["Stack"],
};

/** Steps that make a command available. */
const preparations: Partial<Record<ListedShortcut["id"], (page: Page) => Promise<void>>> = {
  undo: (page) => page.keyboard.press("ArrowRight"),
  redo: async (page) => {
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Control+z");
  },
  ungroup: async (page) => {
    await button(page, "Two").click({ modifiers: ["ControlOrMeta"] });
    await page.keyboard.press("Control+g");
  },
  "detach-instance": async (page) => {
    await button(page, "Stack").click();
    await page.keyboard.press("Control+Alt+k");
    await page.getByRole("tab", { name: "Components" }).click();
    await button(page, "Create instance").click();
    await expect(button(page, "Detach instance")).toBeVisible();
  },
};

/**
 * Keys that cannot show themselves here. Cursor chat needs a shared room (collaboration.spec), the
 * browser sends paste as its own event (paste.spec), and measuring only watches Alt (distances.spec).
 */
const elsewhere = new Set<ListedShortcut["id"]>(["cursor-chat", "paste", "hold-measure"]);

const examples = new Map([
  ["Arrows", "ArrowRight"],
  ["0–9", "5"],
  ["?", "Shift+/"],
]);

/** The keys to press for one chord of the table. */
function pressable(chord: string) {
  const plus = chord.endsWith("+") ? "+" : undefined;

  const parts =
    plus === undefined ? chord.split("+") : chord.slice(0, -1).split("+").filter(Boolean);

  const key = plus ?? parts.pop() ?? "";
  const held = parts.map((part) => (part === "Mod" || part === "Ctrl" ? "Control" : part));

  return [...new Set([...held, examples.get(key) ?? key])]
    .join("+")
    .replace("Shift+Shift", "Shift");
}

const presses = listedShortcuts
  .filter((item) => !elsewhere.has(item.id))
  .flatMap((item) => item.keys.map((chord) => ({ item, chord })));

/** Each press starts from a fresh page, so a few at a time keep one test short. */
const batches = Array.from({ length: Math.ceil(presses.length / 3) }, (_, index) =>
  presses.slice(index * 3, index * 3 + 3),
);

test.describe("every listed shortcut reaches its handler", () => {
  test.describe.configure({ mode: "parallel" });

  for (const batch of batches) {
    test(batch.map(({ item, chord }) => item.id + " " + chord).join(", "), async ({ page }) => {
      await page.addInitScript(() => {
        let last: KeyboardEvent | undefined;

        window.addEventListener("keydown", (event) => {
          last = event;
        });
        // Every listener has seen the key by the time it goes up.
        window.addEventListener("keyup", () => {
          document.documentElement.dataset.handled = String(last?.defaultPrevented);
        });
      });

      const unanswered: string[] = [];

      async function press(item: ListedShortcut, chord: string) {
        await open(page);
        const [first = "One", ...others] = selections[item.id] ?? selections[item.group] ?? ["One"];
        await button(page, first).click();

        await others.reduce(async (before, name) => {
          await before;
          await button(page, name).click({ modifiers: ["ControlOrMeta"] });
        }, Promise.resolve());

        await preparations[item.id]?.(page);

        await page.evaluate(() => {
          document.documentElement.dataset.handled = "false";
        });

        await page.keyboard.press(pressable(chord));
        const handled = await page.evaluate(() => document.documentElement.dataset.handled);

        if (handled !== "true") unanswered.push(item.label + " (" + chord + ")");
      }

      await batch.reduce(async (before, { item, chord }) => {
        await before;
        await press(item, chord);
      }, Promise.resolve());

      expect(unanswered).toEqual([]);
    });
  }
});
