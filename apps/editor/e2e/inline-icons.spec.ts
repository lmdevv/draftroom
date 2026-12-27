import { expect, test, type Locator, type Page } from "@playwright/test";

const icon =
  '<svg width="16" height="16" viewBox="0 0 16 16"><path d="M2 2h12v12H2z" fill="#cc0000"/></svg>';

const layers = (page: Page, name: string) => page.locator('[data-name="' + name + '"]');

async function paste(page: Page, html: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "New document", exact: true }).click();
  await page.evaluate((source) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/html", source);
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
  }, html);
}

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();

  if (box === null) throw new Error("Layer has no box");

  return { left: box.x, right: box.x + box.width, middle: box.y + box.height / 2, ...box };
}

const paragraph = (style: string) =>
  '<p layer-name="Guide" style="margin:0;font-size:16px;' +
  style +
  '">Read the guide ' +
  icon +
  ' before you <b>start</b>, then open <a href="https://example.com/">settings</a>.</p>';

for (const [name, style] of [
  ["plain", ""],
  ["padded", "padding:4px;background:#eeeeee"],
] as const)
  test("a " + name + " paragraph with an icon among its words stays one text", async ({ page }) => {
    await paste(page, paragraph(style));
    const texts = page.locator('.camera [data-kind="Text"]');
    await expect(texts).toHaveCount(1);
    await expect(texts).toHaveText("Read the guide before you start, then open settings.");
    await expect(texts.locator("a")).toHaveText("settings");
    await expect(page.locator("output.status")).toContainText("Some HTML omitted");
    expect((await boxOf(layers(page, "Guide").first())).height).toBeLessThan(32);
  });

const label = '<a href="https://example.com/">' + icon + " Docs</a>";

type Case = { readonly html: string; readonly text: string; readonly iconFirst: boolean };

const kept = {
  "button before": {
    html: '<button layer-name="Box" style="padding:8px 12px">' + icon + " Save</button>",
    text: "Save",
    iconFirst: true,
  },
  "button after": {
    html:
      '<button layer-name="Box" style="padding:8px 12px"><span>Next</span>' + icon + "</button>",
    text: "Next",
    iconFirst: false,
  },
  "flex button": {
    html:
      '<button layer-name="Box" style="display:flex;align-items:center;gap:6px;padding:8px">' +
      icon +
      "<span>Flex</span></button>",
    text: "Flex",
    iconFirst: true,
  },
  link: {
    html: '<a layer-name="Box" href="https://example.com/">' + icon + " Docs</a>",
    text: "Docs",
    iconFirst: true,
  },
  "link in a list item": {
    html: '<li layer-name="Box">' + label + "</li>",
    text: "Docs",
    iconFirst: true,
  },
  "link in a paragraph": {
    html: '<p layer-name="Box">' + label + "</p>",
    text: "Docs",
    iconFirst: true,
  },
  "list item": {
    html: '<li layer-name="Box">Exports ' + icon + "</li>",
    text: "Exports",
    iconFirst: false,
  },
} satisfies Readonly<Record<string, Case>>;

test("one icon and one label stay side by side in their order", async ({ page }) => {
  const names = Object.keys(kept);
  await paste(
    page,
    '<div layer-name="Page" style="display:flex;flex-direction:column;gap:12px;align-items:start;padding:20px;width:400px">' +
      Object.values(kept)
        .map(({ html }, index) => html.replace("Box", "Box " + String(index)))
        .join("") +
      "</div>",
  );
  await expect(page.locator('.camera [data-kind="Path"]')).toHaveCount(names.length);
  await expect(page.locator("output.status")).not.toContainText("omitted");

  // Three of the labels are links, and a link keeps its address beside an icon.
  await expect(page.locator('.camera a[href="https://example.com/"]')).toHaveText([
    "Docs",
    "Docs",
    "Docs",
  ]);

  const measured = await Promise.all(
    Object.values(kept).map(async ({ text, iconFirst }, index) => {
      const box = layers(page, "Box " + String(index)).first();
      const words = box.locator('[data-kind="Text"]');
      await expect(words, names[index]).toHaveText(text);

      const [picture, wording] = await Promise.all([
        boxOf(box.locator('[data-kind="Path"]')),
        boxOf(words),
      ]);

      return {
        name: names[index],
        apart: iconFirst ? wording.left - picture.right : picture.left - wording.right,
        level: Math.abs(wording.middle - picture.middle),
      };
    }),
  );

  for (const { name, apart, level } of measured) {
    expect(apart, name + " gap").toBeGreaterThanOrEqual(-0.5);
    expect(apart, name + " gap").toBeLessThan(12);
    expect(level, name + " height").toBeLessThanOrEqual(1.5);
  }
});
