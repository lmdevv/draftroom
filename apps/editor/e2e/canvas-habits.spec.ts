import { expect, test, type Locator, type Page } from "@playwright/test";
import { LayerId, newLayer, type Sheet } from "@draftroom/core";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function openSheet(page: Page, sheet: Sheet, fileName = "canvas-habits.json") {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: fileName,
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
}

async function selectRange(field: Locator, start: number, end: number) {
  await field.evaluate(
    (element, offsets) => {
      if (!(element instanceof HTMLTextAreaElement)) throw new Error("Missing textarea");
      element.focus();
      element.setSelectionRange(offsets.start, offsets.end);
    },
    { start, end },
  );
}

test.describe("text editing across window blur and recovery", () => {
  const sheet: Sheet = {
    version: 1,
    name: "BlurText",
    layers: [
      {
        ...newLayer(LayerId.make("note"), "Text", { x: 80, y: 80, width: 380, height: 64 }),
        name: "Note",
        text: "Harbor light",
        fontSize: 32,
      },
    ],
  };

  test("stays open with its selection across another tab and keeps one undo step", async ({
    page,
    context,
  }, info) => {
    await page.setViewportSize({ width: 1484, height: 1066 });
    await openSheet(page, sheet);

    await button(page, "Note").click();
    await page.keyboard.press("Enter");
    const field = page.getByLabel("Edit on canvas");
    await expect(field).toBeFocused();
    await page.keyboard.press("End");
    await page.keyboard.type("house");
    await expect(field).toHaveValue("Harbor lighthouse");
    await selectRange(field, 7, 17);
    await expect(page.getByRole("toolbar", { name: "Format selected text" })).toBeVisible();

    // Switching to another tab blurs the window; editing and selection must stay open.
    const otherTab = await context.newPage();
    await otherTab.goto("about:blank");
    await otherTab.bringToFront();

    // Even while another tab is active, the editor remains mounted and persisted to localStorage.
    await expect(field).toHaveCount(1);
    await expect
      .poll(async () => {
        const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

        return raw !== null && raw.includes("Harbor lighthouse");
      })
      .toBe(true);

    // Return to the Draftroom tab and verify the exact selection is still active.
    await page.bringToFront();
    await otherTab.close();
    await expect(field).toBeFocused();

    const offsets = await field.evaluate((element) => {
      if (!(element instanceof HTMLTextAreaElement)) throw new Error("Missing textarea");

      return [element.selectionStart, element.selectionEnd] as const;
    });

    expect(offsets).toEqual([7, 17]);
    await expect(page.getByRole("toolbar", { name: "Format selected text" })).toBeVisible();
    await page.screenshot({ path: info.outputPath("text-after-tab-return.png") });

    // Replacing the preserved selection continues cleanly and commits as one undo step.
    await page.keyboard.type("beacon");
    await expect(field).toHaveValue("Harbor beacon");
    await field.press("Escape");
    await expect(field).toHaveCount(0);
    await expect(page.locator('[data-id="note"] .copy')).toHaveText("Harbor beacon");

    await page.keyboard.press("Control+z");
    await expect(page.locator('[data-id="note"] .copy')).toHaveText("Harbor light");
    await page.keyboard.press("Control+Shift+z");
    await expect(page.locator('[data-id="note"] .copy')).toHaveText("Harbor beacon");
  });

  test("keeps typed text safe if the tab is closed or crashes while editing", async ({
    page,
    context,
  }) => {
    await openSheet(page, sheet);

    await button(page, "Note").click();
    await page.keyboard.press("Enter");
    const field = page.getByLabel("Edit on canvas");
    await expect(field).toBeFocused();
    await field.fill("Saved before crash");

    // Wait for the crash-safety checkpoint while the editor stays open (no blur/close event).
    await expect
      .poll(async () => {
        const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

        return raw !== null && raw.includes("Saved before crash");
      })
      .toBe(true);

    // Simulate a sudden crash/close without closing the text editor: open a fresh tab on the same origin.
    const recovered = await context.newPage();
    await recovered.goto("/");
    await expect(recovered.locator('[data-id="note"] .copy')).toHaveText("Saved before crash");
    await recovered.close();
  });

  test("keeps a newly drawn text layer safe if the tab closes before exiting edit mode", async ({
    page,
    context,
  }) => {
    await openSheet(page, sheet);

    await page.keyboard.press("t");
    const stage = await page.getByTestId("canvas").boundingBox();

    if (stage === null) throw new Error("Missing canvas");
    await page.mouse.click(stage.x + 260, stage.y + 320);
    const field = page.getByLabel("Edit on canvas");
    await expect(field).toBeFocused();
    await page.keyboard.type("Fresh caption");

    await expect
      .poll(async () => {
        const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

        return raw !== null && raw.includes("Fresh caption");
      })
      .toBe(true);

    const recovered = await context.newPage();
    await recovered.goto("/");
    await expect(recovered.locator(".copy", { hasText: "Fresh caption" })).toBeVisible();
    await recovered.close();
  });
});
