import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import {
  activePage,
  ColorTokenId,
  LayerId,
  newLayer,
  NumberVariableId,
  PageId,
  readDesign,
  ThemeModeId,
  TypographyTokenId,
  typographyOf,
  type DesignFile,
} from "@draftroom/core";
import { Effect, Predicate } from "effect";
import { expect, test, type Page } from "@playwright/test";
import { createRemoteImageHandler, remoteImagePath } from "../server/remote-image.ts";
import { zoomBy } from "./zoom.ts";
import { addPage, pick, savedText } from "./menu.ts";

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

function object(page: Page, name: string) {
  return page.locator('[data-name="' + name + '"]');
}

async function paste(page: Page, html: string) {
  await page.evaluate((source) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/html", source);
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
  }, html);
}

const pass = `<article layer-name="Field pass" style="display:flex;flex-direction:column;gap:14px;width:380px;height:212px;padding:22px;background:#fbf1d8;border-radius:18px;border:3px solid #184f45;color:#184f45">
  <h2 layer-name="Concert" style="margin:0;font-size:32px;line-height:1.1;font-weight:740">Sunset <em>Sessions</em></h2>
  <div layer-name="Lineup" style="display:flex;gap:12px;align-items:center;width:100%;height:72px">
    <div layer-name="Marker" style="background:rgb(243, 108, 58);width:52px;height:52px;border-radius:50%"></div>
    <span layer-name="Spot" style="font-size:19px;font-weight:bold">West stage<br>Riverbank</span>
  </div>
  <p layer-name="Secret" hidden>Spare</p>
  <p layer-name="Date" data-paper-locked style="font-size:14px;letter-spacing:1px">JUNE 15</p>
</article>`;

test("copied words become one text layer in the middle of the view", async ({ page }) => {
  await page.goto("/");
  await button(page, "New document").click();
  await button(page, "Frame").click();
  await page.locator("main").click({ position: { x: 120, y: 160 } });
  await expect(page.locator(".bounds")).toBeVisible();

  const put = (types: Readonly<Record<string, string>>) =>
    page.evaluate((entries) => {
      const clipboardData = new DataTransfer();

      for (const [type, value] of Object.entries(entries)) clipboardData.setData(type, value);
      window.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
    }, types);

  await put({ "text/plain": "A line of words to keep\r\nand another" });
  const text = object(page, "A line of words to k…");
  await expect(text.locator(".copy")).toHaveText("A line of words to keep\nand another");
  await expect(text).toHaveCSS("font-size", "16px");
  await expect(text.locator(".copy")).toHaveCSS("font-weight", "600");
  const box = await text.boundingBox();
  const stage = await page.locator("main").boundingBox();

  if (box === null || stage === null) throw new Error("The canvas has no size.");
  expect(box.height).toBe(40);
  expect(Math.abs(box.x + box.width / 2 - stage.x - stage.width / 2)).toBeLessThanOrEqual(1);
  expect(Math.abs(box.y + box.height / 2 - stage.y - stage.height / 2)).toBeLessThanOrEqual(1);
  await expect(page.locator('.camera [data-kind="Frame"] [data-kind="Text"]')).toHaveCount(0);

  await put({
    "text/plain": "Red words",
    "text/html": '<meta charset="utf-8"><span style="color:red;font-size:22px">Red words</span>',
  });
  await expect(object(page, "Red words")).toHaveCSS("font-size", "16px");
  await button(page, "Undo").click();
  await expect(object(page, "Red words")).toHaveCount(0);

  await put({ "text/plain": "   " });
  await expect(page.locator(".camera [data-id]")).toHaveCount(2);

  // The next words take the style of the text that was selected last.
  await text.click();
  await page.keyboard.press("ControlOrMeta+Shift+Period");
  await page.keyboard.press("ControlOrMeta+b");
  await expect(text).toHaveCSS("font-size", "17px");
  await put({ "text/plain": "Same style" });
  const next = object(page, "Same style");
  await expect(next).toHaveCSS("font-size", "17px");
  await expect(next.locator(".copy")).toHaveCSS("font-weight", "400");
  const placed = await next.boundingBox();

  if (placed === null) throw new Error("The pasted text has no size.");
  expect(Math.abs(placed.x + placed.width / 2 - stage.x - stage.width / 2)).toBeLessThanOrEqual(1);
});

test.describe("on a sharp screen", () => {
  test.use({ deviceScaleFactor: 2 });

  test("a pasted picture is as large as it was on the screen", async ({ page }) => {
    await page.goto("/");
    await button(page, "New document").click();
    await page.evaluate(async () => {
      const canvas = new OffscreenCanvas(161, 91);
      canvas.getContext("2d")?.fillRect(0, 0, 161, 91);
      const clipboardData = new DataTransfer();
      clipboardData.items.add(
        new File([await canvas.convertToBlob()], "tile.png", { type: "image/png" }),
      );
      window.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
    });
    const picture = object(page, "tile");
    await expect(picture).toHaveCSS("width", "80.5px");
    await expect(picture).toHaveCSS("height", "45.5px");
  });
});

test("a raw HTML paste creates editable stacks and typography with one undo", async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await button(page, "New document").click();
  await zoomBy(page, 1.25);
  await page.evaluate(async (source) => navigator.clipboard.writeText(source), pass);
  await page.keyboard.press("ControlOrMeta+v");
  const card = object(page, "Field pass");
  await expect(card).toBeVisible();
  await expect(page.locator("output.status")).toHaveText("Saved locally");
  expect(await page.locator(".bounds").boundingBox()).toEqual(await card.boundingBox());
  // The page gives the width to the content. The padding and the border come on top of it.
  await expect(card).toHaveCSS("width", "430px");
  await expect(card).toHaveCSS("border-top-width", "3px");
  await expect(card).toHaveCSS("border-top-color", "rgb(24, 79, 69)");
  await expect(card).toHaveCSS("border-radius", "18px");
  await expect(card.locator(":scope > .contents")).toHaveCSS("gap", "14px");
  await expect(card.locator(":scope > .contents")).toHaveCSS("padding", "22px");
  await expect(object(page, "Concert")).toHaveText("Sunset Sessions");
  await expect(object(page, "Concert").locator(".copy")).toHaveCSS("font-weight", "740");
  await expect(object(page, "Concert")).toHaveCSS("font-size", "32px");
  await expect(object(page, "Concert")).toHaveCSS("color", "rgb(24, 79, 69)");
  await expect(object(page, "Marker")).toHaveAttribute("data-kind", "Ellipse");
  await expect(object(page, "Spot")).toHaveText("West stage\nRiverbank");
  await expect(object(page, "Secret")).toHaveCount(0);
  await expect(button(page, "Secret")).toBeVisible();
  await expect(object(page, "Date")).toHaveCSS("pointer-events", "none");
  await page.screenshot({ path: info.outputPath("paste.png") });
  await page.keyboard.press("Control+z");
  await expect(page.locator("[data-id]")).toHaveCount(0);
  await page.keyboard.press("Control+Shift+z");
  await button(page, "Field pass").click();
  const gap = page.getByLabel("Gap", { exact: true });
  await gap.fill("6");
  await gap.press("Enter");
  const border = page.getByLabel("Border width");
  await border.fill("2");
  await border.press("Enter");
  await object(page, "Concert").dblclick();
  const editor = page.getByLabel("Edit on canvas");
  await editor.fill("Evening sessions");
  await editor.press("Escape");
  await page.reload();
  await expect(object(page, "Concert")).toHaveText("Evening sessions");
  await expect(card.locator(":scope > .contents")).toHaveCSS("gap", "6px");
  await expect(card).toHaveCSS("border-top-width", "2px");
  await button(page, "Field pass").click();

  const [file] = await Promise.all([
    page.waitForEvent("download"),
    button(page, "Export HTML").click(),
  ]);

  expect(file.suggestedFilename()).toBe("Field pass.html");
});

test("paste never activates original nodes, non-image external resources or event handlers", async ({
  page,
}) => {
  const requests: string[] = [];
  await page.route("https://fixture.invalid/**", async (route) => {
    requests.push(route.request().url());
    await route.abort();
  });
  await page.goto("/");
  await button(page, "New document").click();
  await paste(
    page,
    `<script>document.title='changed'</script><iframe src="https://fixture.invalid/one"></iframe><img layer-name="Missing" src="https://fixture.invalid/two" onerror="document.title='changed'"><style>body{display:none}</style><div style="background-image:url(https://fixture.invalid/three)" layer-name="Local" onclick="document.title='changed'">Safe &amp; sound</div>`,
  );
  await expect(object(page, "Local")).toHaveText("Safe & sound");
  // The handles around both pasted layers would take the click.
  await page.keyboard.press("Escape");
  await object(page, "Local").click();
  expect(await page.title()).not.toBe("changed");
  expect(requests).not.toContain("https://fixture.invalid/one");
  await expect(page.locator("output.status")).toContainText("Missing");
  await expect(page.locator("main iframe,main img,main script")).toHaveCount(0);
  await page.keyboard.press("Control+z");
  await expect(page.locator("[data-id]")).toHaveCount(0);
  await paste(page, "<script>nothing()</script>");
  await expect(page.locator("output.status")).toContainText("No supported");
  await expect(button(page, "Redo")).toBeEnabled();
});

test("paste in a name field stays literal and leaves the layer tree alone", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  const name = page.getByLabel("Document name");
  await name.focus();
  await name.press("ControlOrMeta+a");
  await page.evaluate(async () => navigator.clipboard.writeText("<p>Demo</p>"));
  await name.press("ControlOrMeta+v");
  await expect(name).toHaveValue("<p>Demo</p>");
  await expect(page.locator(".camera > [data-id]")).toHaveCount(1);
});

test("one invalid child rejects the entire import and preserves the current file", async ({
  page,
}) => {
  await page.goto("/");
  await paste(
    page,
    '<section layer-name="Broken"><p>Some text</p><div style="min-width:80px;max-width:30px;height:24px"></div></section>',
  );
  await expect(page.locator("output.status")).toHaveText("Invalid HTML layer properties");
  await expect(object(page, "Broken")).toHaveCount(0);
  await expect(object(page, "Poster 01")).toBeVisible();
  await expect(button(page, "Undo")).toBeDisabled();
  await page.reload();
  await expect(object(page, "Poster 01")).toBeVisible();
});

test("styled labels and input values become editable children and omitted resources are reported", async ({
  page,
}) => {
  await page.goto("/");
  await button(page, "New document").click();
  await paste(
    page,
    '<div layer-name="Panel" style="display:flex;gap:8px"><button layer-name="Action" style="padding:8px;background:#7777cc;color:white">Register</button><input layer-name="Email" value="sample@example.test" style="width:200px;height:40px"><input layer-name="Secret" type="password" value="omitted"><canvas>left out</canvas></div>',
  );
  await expect(object(page, "Action")).toHaveAttribute("data-kind", "Frame");
  await expect(object(page, "Action").locator('[data-kind="Text"]')).toHaveText("Register");
  await expect(object(page, "Email").locator('[data-kind="Text"]')).toHaveText(
    "sample@example.test",
  );
  await expect(object(page, "Secret")).toHaveText("••••••••");
  await expect(page.locator(".camera")).not.toContainText("omitted");
  await expect(page.locator(".camera")).not.toContainText("left out");
  await expect(page.locator("output.status")).toContainText("Some HTML omitted");
});

test("a bordered stack keeps children in place when flex is removed", async ({ page }) => {
  await page.goto("/");
  await button(page, "New document").click();
  await paste(page, pass);
  const marker = object(page, "Marker");
  await expect(marker).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const before = await marker.boundingBox();
  await page.keyboard.press("Alt+Shift+a");
  await expect(page.getByLabel("Direction")).toHaveValue("free");
  expect(await marker.boundingBox()).toEqual(before);
  await button(page, "Undo").click();
  expect(await marker.boundingBox()).toEqual(before);
});

test("import a local HTML file without replacing the current document", async ({ page }) => {
  await page.goto("/");
  const title = await page.getByLabel("Document name").inputValue();
  await page.getByLabel("Open file").setInputFiles({
    name: "pass.html",
    mimeType: "text/html",
    buffer: Buffer.from(pass),
  });
  await expect(object(page, "Field pass")).toBeVisible();
  await expect(object(page, "Poster 01")).toBeVisible();
  await expect(page.getByLabel("Document name")).toHaveValue(title);
  await button(page, "Undo").click();
  await expect(object(page, "Field pass")).toHaveCount(0);
  await expect(object(page, "Poster 01")).toBeVisible();
});

test("inline CSS maps inherited units, full CSS color names and text truncation", async ({
  page,
}) => {
  await page.goto("/");
  await button(page, "New document").click();
  await paste(
    page,
    '<section style="font-size:20px;color:papayawhip"><p layer-name="Blurb" style="font-size:1.25em;font-family:serif;font-weight:650;text-transform:uppercase;letter-spacing:0.04em;line-height:1.3;width:120px;text-overflow:ellipsis;white-space:nowrap;overflow:hidden">Java and cardamom</p></section>',
  );
  const blurb = object(page, "Blurb");
  const text = blurb.locator(".copy");
  await expect(blurb).toHaveCSS("font-size", "25px");
  await expect(blurb).toHaveCSS("color", "rgb(255, 239, 213)");
  await expect(text).toHaveCSS("font-family", "serif");
  await expect(text).toHaveCSS("font-weight", "650");
  await expect(text).toHaveCSS("letter-spacing", "1px");
  await expect(text).toHaveCSS("line-height", "32.5px");
  await expect(text).toHaveCSS("text-transform", "uppercase");
  await expect(text).toHaveCSS("text-overflow", "ellipsis");
});

test("pasted outlines inherit widths and colors independently and survive edits and reload", async ({
  page,
}, info) => {
  await page.goto("/");
  await button(page, "New document").click();
  await paste(
    page,
    `<section layer-name="Cliffs" style="display:flex;flex-direction:column;width:440px;height:320px;background:#fff5dd;padding:20px;gap:12px;font-weight:800;font-size:48px;color:#113646;-webkit-text-stroke:0.05em #b44328">
    <p layer-name="High" style="width:392px;height:60px;color:transparent">HIGH</p>
    <p layer-name="Tide" style="width:392px;height:60px;color:#006a71;-webkit-text-stroke-width:1px">TIDE</p>
    <p layer-name="Low" style="width:392px;height:60px;-webkit-text-stroke-width:0">LOW</p>
    <p layer-name="Sea" style="width:392px;height:60px;-webkit-text-stroke-color:currentColor;color:#3c5585">SEA</p>
  </section>`,
  );
  const high = object(page, "High");
  await expect(high).toHaveCSS("color", "rgba(0, 0, 0, 0)");
  await expect(high).toHaveCSS("-webkit-text-stroke-width", "2.4px");
  await expect(high).toHaveCSS("-webkit-text-stroke-color", "rgb(180, 67, 40)");
  await expect(object(page, "Tide")).toHaveCSS("-webkit-text-stroke-width", "1px");
  await expect(object(page, "Tide")).toHaveCSS("-webkit-text-stroke-color", "rgb(180, 67, 40)");
  await expect(object(page, "Tide")).toHaveCSS("color", "rgb(0, 106, 113)");
  await expect(object(page, "Low")).toHaveCSS("-webkit-text-stroke-width", "0px");
  await expect(object(page, "Sea")).toHaveCSS("-webkit-text-stroke-color", "rgb(60, 85, 133)");
  await button(page, "High").click();
  await expect(button(page, "Show fill")).toHaveAttribute("aria-pressed", "false");
  await page.screenshot({ path: info.outputPath("import-outlines.png") });
  await page.keyboard.press("Shift+x");
  await expect(high).toHaveCSS("color", "rgb(180, 67, 40)");
  await button(page, "Undo").click();
  await page.reload();
  await expect(high).toHaveCSS("-webkit-text-stroke-width", "2.4px");
  await expect(high).toHaveCSS("color", "rgba(0, 0, 0, 0)");
});

test("a transparent fill or stroke never hides a different paint on the same text", async ({
  page,
}) => {
  await page.goto("/");
  await button(page, "New document").click();
  await paste(
    page,
    `<article style="color:#135290;-webkit-text-stroke:2px #b44328">
    <p layer-name="Outline" style="-webkit-text-fill-color:transparent;-webkit-text-stroke:1px">Port</p>
    <p layer-name="Solid" style="-webkit-text-stroke-color:transparent">Starboard</p>
    <p layer-name="Tint" style="color:rgba(20, 53, 40, 0)"><span style="color:#3b6066">Pier</span></p>
    <p layer-name="Blank" style="color:#1340">Cove</p>
  </article>`,
  );
  const outline = object(page, "Outline");
  await expect(outline).toHaveCSS("color", "rgba(0, 0, 0, 0)");
  await expect(outline).toHaveCSS("-webkit-text-stroke-width", "1px");
  await expect(outline).toHaveCSS("-webkit-text-stroke-color", "rgb(19, 82, 144)");
  await expect(object(page, "Solid")).toHaveCSS("color", "rgb(19, 82, 144)");
  await expect(object(page, "Solid")).toHaveCSS("-webkit-text-stroke-width", "0px");
  await expect(object(page, "Tint")).toHaveCSS("color", "rgb(59, 96, 102)");
  await expect(object(page, "Blank")).toHaveCSS("color", "rgba(0, 0, 0, 0)");
  await expect(object(page, "Blank")).toHaveCSS("-webkit-text-stroke-color", "rgb(180, 67, 40)");
});

test("shape hints never discard children and ordinary bordered text still creates a frame", async ({
  page,
}) => {
  await page.goto("/");
  await button(page, "New document").click();
  await paste(
    page,
    `<div layer-name="Card" data-draftroom-kind="Rectangle" style="background:#fbf1d8">
    <p layer-name="Pier" style="border:2px solid #b44328"><span style="color:transparent;-webkit-text-stroke:1px #124443">Pier 6</span></p>
  </div>`,
  );
  const card = object(page, "Card");
  const pier = object(page, "Pier");
  await expect(card).toHaveAttribute("data-kind", "Frame");
  await expect(pier).toHaveAttribute("data-kind", "Frame");
  await expect(pier).toHaveCSS("border", "2px solid rgb(180, 67, 40)");
  const label = pier.locator('[data-kind="Text"]');
  await expect(label).toHaveText("Pier 6");
  await expect(label).toHaveCSS("color", "rgba(0, 0, 0, 0)");
  await expect(label).toHaveCSS("-webkit-text-stroke-color", "rgb(18, 68, 67)");
});

const readPaint = (elements: Element[]) =>
  elements.map((element) => {
    const css = getComputedStyle(element);

    return {
      fill: css.webkitTextFillColor,
      stroke: css.webkitTextStrokeColor,
      width: css.webkitTextStrokeWidth,
    };
  });

test("inherited stroke widths resolve on the parent while currentColor follows each child", async ({
  page,
  context,
}) => {
  const snippet = `<section style="font-size:32px;color:#996623;-webkit-text-stroke:0.0625em currentColor">
    <p layer-name="North" style="color:#182132;font-size:18px">North</p>
    <p layer-name="South" style="color:#1d5250;font-size:40px;-webkit-text-fill-color:#f7dfb5">South</p>
    <p layer-name="West" style="color:#374f9d;font-size:25px;-webkit-text-stroke-width:0.04em">West</p>
  </section>`;

  const reference = await context.newPage();
  await reference.setContent(snippet);

  const expected = await reference.locator("p").evaluateAll(readPaint);
  await reference.close();
  await page.goto("/");
  await button(page, "New document").click();
  await paste(page, snippet);
  const labels = page.locator('.camera [data-kind="Text"]');
  await expect(labels).toHaveText(["North", "South", "West"]);
  expect(await labels.evaluateAll(readPaint)).toEqual(expected);
});

test("HTML clones insert repeated native branches in order with independent edits and one-step undo", async ({
  page,
}, info) => {
  await page.goto("/");
  await button(page, "New document").click();
  await paste(
    page,
    `<article layer-name="Token" style="display:flex;gap:12px;width:132px;height:54px;background:#0e655a;padding:10px;border-radius:12px"><div layer-name="Dot" style="width:30px;height:30px;border-radius:50%;background:#ffbf60"></div><p layer-name="Stop" style="font-size:22px;color:#fffdf3">Pier</p></article>`,
  );
  const original = object(page, "Token");
  const id = await original.getAttribute("data-id");

  if (id === null) throw new Error("Missing token");
  const y = page.getByLabel("y", { exact: true });
  await y.fill("-154");
  await y.press("Enter");
  const clone = '<x-paper-clone node-id="' + id + '"></x-paper-clone>';
  await paste(
    page,
    `<div layer-name="Schedule" style="display:flex;gap:8px;padding:16px;background:#ffe5c7;width:470px;height:90px"><span layer-name="Day" style="width:46px">Day</span>${clone}<span layer-name="Night" style="width:46px">Night</span>${clone}</div>`,
  );
  const row = object(page, "Schedule");
  await expect(row).toBeVisible();
  const children = row.locator(":scope > .contents > [data-id]");
  expect(
    await children.evaluateAll((nodes) => nodes.map((n) => n.getAttribute("data-name"))),
  ).toEqual(["Day", "Token", "Night", "Token"]);

  const ids = await page
    .locator(".camera [data-id]")
    .evaluateAll((nodes) => nodes.map((n) => n.getAttribute("data-id")));

  expect(new Set(ids).size).toBe(12);
  await expect(row.locator('[data-name="Dot"]')).toHaveCount(2);
  const labels = row.locator('[data-name="Stop"]');
  await expect(labels).toHaveText(["Pier", "Pier"]);
  await labels.first().click({ modifiers: ["ControlOrMeta"] });
  await labels.first().dblclick();
  await page.getByLabel("Edit on canvas").fill("Port");
  await page.keyboard.press("Escape");
  await expect(labels).toHaveText(["Port", "Pier"]);
  await expect(page.locator('.camera > [data-name="Token"] [data-name="Stop"]')).toHaveText("Pier");
  await page.mouse.move(2, 2);
  await page.screenshot({ path: info.outputPath("clone-schedule.png") });
  await button(page, "Undo").click();
  await expect(labels).toHaveText(["Pier", "Pier"]);
  await button(page, "Undo").click();
  await expect(row).toHaveCount(0);
  await expect(original).toHaveCount(1);
  await button(page, "Redo").click();
  await page.reload();
  await expect(labels).toHaveText(["Pier", "Pier"]);
});

test("a missing or malformed clone rejects the entire batch without changing history or selection", async ({
  page,
}) => {
  await page.goto("/");
  await button(page, "FORMA").click();
  const status = page.locator("output.status");
  await paste(
    page,
    '<section layer-name="Partial"><x-paper-clone node-id="FORMA"></x-paper-clone><p>Half</p><x-paper-clone node-id="unknown"></x-paper-clone></section>',
  );
  await expect(status).toHaveText("Clone source not found in this file");
  await expect(object(page, "Partial")).toHaveCount(0);
  await expect(object(page, "FORMA")).toHaveCount(1);
  await paste(page, '<x-paper-clone node-id=" "></x-paper-clone>');
  await expect(status).toHaveText("A clone needs a node ID");
  await paste(
    page,
    '<x-paper-clone node-id="FORMA"><span>Do not discard me</span></x-paper-clone>',
  );
  await expect(status).toHaveText("Use an empty clone element with a closing tag");
  await expect(button(page, "Undo")).toBeDisabled();
  await expect(button(page, "FORMA")).toHaveAttribute("aria-pressed", "true");
  await paste(page, '<x-paper-clone node-id="FORMA" layer-name="Recovered"></x-paper-clone>');
  await expect(object(page, "Recovered")).toHaveText("FORMA");
  await button(page, "Undo").click();
  await expect(button(page, "Undo")).toBeDisabled();
  await page.reload();
  await expect(object(page, "Recovered")).toHaveCount(0);
  await expect(object(page, "FORMA")).toHaveCount(1);
});

test("Open resolves clone sources from another page and preserves protected descendants", async ({
  page,
}) => {
  await page.goto("/");
  await button(page, "New document").click();
  await paste(page, pass);
  const source = object(page, "Field pass");
  const id = await source.getAttribute("data-id");

  if (id === null) throw new Error("Missing field pass");
  await addPage(page);
  await expect(source).toHaveCount(0);
  await page.getByLabel("Open file").setInputFiles({
    name: "invite.html",
    mimeType: "text/html",
    buffer: Buffer.from(
      '<x-paper-clone node-id="' + id + '" layer-name="Invitation"></x-paper-clone>',
    ),
  });
  const copy = object(page, "Invitation");
  await expect(copy).toBeVisible();
  await expect(copy).not.toHaveAttribute("data-id", id);
  await expect(copy.locator(":scope > .contents")).toHaveCSS("gap", "14px");
  await expect(object(page, "Concert")).toHaveText("Sunset Sessions");
  await expect(object(page, "Marker")).toHaveAttribute("data-kind", "Ellipse");
  await expect(object(page, "Date")).toHaveCSS("pointer-events", "none");
  await expect(object(page, "Secret")).toHaveCount(0);
  await expect(button(page, "Secret")).toBeVisible();
  await page.reload();
  await expect(copy).toBeVisible();
  await button(page, "Switch to Canvas").click();
  await expect(source).toHaveAttribute("data-id", id);
  await expect(copy).toHaveCount(0);
});

test("clones inside inline wrappers and absolute clones retain their own paint and placement", async ({
  page,
}) => {
  await page.goto("/");
  await addPage(page);
  await paste(
    page,
    `<section layer-name="Program" style="display:flex;gap:12px;width:550px;height:180px;color:#ff7744">
    <span layer-name="Entry"><x-paper-clone node-id="FORMA" layer-name="Type"></x-paper-clone></span>
    <x-paper-clone node-id="DESIGN &amp; SOUND" layer-name="Print" data-paper-locked style="position:absolute;left:28px;top:128px"></x-paper-clone>
  </section>`,
  );
  const panel = object(page, "Program");
  const entry = object(page, "Entry");
  const title = object(page, "Type");
  await expect(entry).toHaveAttribute("data-kind", "Frame");
  await expect(entry.locator('[data-name="Type"]')).toHaveText("FORMA");
  await expect(title).toHaveCSS("color", "rgb(32, 33, 30)");
  const label = object(page, "Print");
  await expect(label).toHaveText("DESIGN & SOUND");
  await expect(label).toHaveCSS("position", "absolute");
  await expect(label).toHaveCSS("pointer-events", "none");
  const bounds = await panel.boundingBox();

  if (bounds === null) throw new Error("Missing program");
  expect(await label.boundingBox()).toMatchObject({ x: bounds.x + 28, y: bounds.y + 128 });
});

test("Duplicate preserves absolute positioning on a pinned clone", async ({ page }) => {
  await page.goto("/");
  await addPage(page);
  await paste(
    page,
    `<section layer-name="Poster strip" style="display:flex;gap:12px;width:410px;height:225px">
    <x-paper-clone node-id="DESIGN &amp; SOUND" layer-name="Caption" style="position:absolute;left:35px;top:60px"></x-paper-clone>
  </section>`,
  );
  const label = object(page, "Caption");
  await expect(label).toHaveCSS("position", "absolute");
  await button(page, "Caption").click();
  await button(page, "Duplicate").click();
  await expect(label).toHaveCount(2);
  await expect(label.last()).toHaveCSS("position", "absolute");
  await expect(label.last()).toHaveCSS("left", "35px");
  await expect(label.last()).toHaveCSS("top", "60px");
  await button(page, "Undo").click();
  await expect(label).toHaveCount(1);
  await expect(label).toHaveCSS("left", "35px");
});

test("Copy clone tag escapes the selected ID and pastes a live file reference from either menu", async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await button(page, "DESIGN & SOUND").click();
  const status = page.locator("output.status");
  const copy = button(page, "Copy clone tag");
  await copy.click();
  await expect(status).toHaveText("Copied clone tag");
  const tag = await page.evaluate(() => navigator.clipboard.readText());
  expect(tag).toBe('<x-paper-clone node-id="DESIGN &amp; SOUND"></x-paper-clone>');
  await page.screenshot({ path: info.outputPath("clone-inspector.png") });
  const title = object(page, "DESIGN & SOUND");
  await title.click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Layer menu" });
  await expect(menu).toBeVisible();
  await page.screenshot({ path: info.outputPath("clone-menu.png") });
  await page.evaluate(() => navigator.clipboard.writeText(""));
  await pick(page, "Copy as", "Copy clone tag");
  await expect(menu).toBeHidden();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(tag);
  await expect(button(page, "Undo")).toBeDisabled();
  await title.dblclick();
  await page.getByLabel("Edit on canvas").fill("Recent changes");
  await page.keyboard.press("Escape");
  await addPage(page);
  await page.keyboard.press("ControlOrMeta+v");
  await expect(page.locator('.camera > [data-kind="Text"]')).toHaveText("Recent changes");
  await button(page, "Undo").click();
  await expect(page.locator(".camera [data-id]")).toHaveCount(0);
});

const redPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR4nGP4z8DwHwyZGBgYABiEA/0wB9l2AAAAAElFTkSuQmCC",
  "base64",
);

const bluePng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR4nGNgYPj/HwyZGBgYABgIA/2a3pQ4AAAAAElFTkSuQmCC",
  "base64",
);

function startLocalServer(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<{ readonly server: Server; readonly port: number }> {
  return new Promise((resolve, reject) => {
    const server = createServer(handler);
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();

      if (addr === null || Predicate.isString(addr)) {
        reject(new Error("No port"));

        return;
      }

      resolve({ server, port: addr.port });
    });
  });
}

function stopLocalServer(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

test("HTML paste fetches CORS images, leaves sized placeholders for failures, and blocks loopback on default host proxy", async ({
  page,
}) => {
  const seen: { readonly url: string | undefined; readonly referer: string | undefined }[] = [];

  const { server, port } = await startLocalServer((req, res) => {
    seen.push({ url: req.url, referer: req.headers.referer });

    if (req.url === "/hero.png") {
      res
        .writeHead(200, {
          "Content-Type": "image/png",
          "Access-Control-Allow-Origin": "*",
        })
        .end(redPng);

      return;
    }

    if (req.url === "/backdrop.png") {
      res
        .writeHead(200, {
          "Content-Type": "image/png",
          "Access-Control-Allow-Origin": "*",
        })
        .end(bluePng);

      return;
    }

    if (req.url === "/no-cors.png") {
      res.writeHead(200, { "Content-Type": "image/png" }).end(redPng);

      return;
    }

    res.writeHead(404, { "Access-Control-Allow-Origin": "*" }).end();
  });

  try {
    await page.goto("/");
    await button(page, "New document").click();
    const origin = "http://127.0.0.1:" + String(port);

    await paste(
      page,
      `<section layer-name="Gallery" style="display:flex;gap:12px;width:520px;height:140px;padding:10px">` +
        `<img layer-name="Hero" src="${origin}/hero.png" style="width:80px;height:80px;object-fit:cover">` +
        `<div layer-name="Tile" style="width:90px;height:90px;background-image:url(${origin}/backdrop.png);background-size:contain"></div>` +
        `<img layer-name="Broken" src="${origin}/missing.png" style="width:110px;height:70px">` +
        `<img layer-name="Private" src="${origin}/no-cors.png" style="width:100px;height:60px">` +
        `</section>`,
    );

    const gallery = object(page, "Gallery");
    await expect(gallery).toBeVisible();
    await expect(object(page, "Hero")).toHaveCSS("background-image", /data:image\/png;base64,/);
    await expect(object(page, "Hero")).toHaveCSS("width", "80px");
    await expect(object(page, "Tile")).toHaveCSS("background-image", /data:image\/png;base64,/);
    await expect(object(page, "Tile")).toHaveCSS("background-size", "contain");

    // Failed images leave sized placeholders and are named in status
    await expect(object(page, "Broken")).toHaveCSS("width", "110px");
    await expect(object(page, "Broken")).toHaveCSS("height", "70px");
    await expect(object(page, "Broken")).toHaveCSS("border-top-style", "dashed");
    await expect(object(page, "Private")).toHaveCSS("width", "100px");
    await expect(object(page, "Private")).toHaveCSS("height", "60px");
    await expect(page.locator("output.status")).toContainText("Could not load 2 images");
    await expect(page.locator("output.status")).toContainText("Broken");
    await expect(page.locator("output.status")).toContainText("Private");
    await expect(page.locator("output.status")).toContainText(
      "1 is on a local server that did not answer or does not allow access",
    );
    await expect(page.locator("output.status")).toContainText("Access-Control-Allow-Origin");

    // Direct CORS fetch sent no Referer
    expect(seen.find((item) => item.url === "/hero.png")?.referer).toBeUndefined();

    // Single undo removes the entire pasted branch
    await button(page, "Undo").click();
    await expect(gallery).toHaveCount(0);
    await button(page, "Redo").click();
    await page.reload();
    await expect(object(page, "Hero")).toHaveCSS("background-image", /data:image\/png;base64,/);
  } finally {
    await stopLocalServer(server);
  }
});

test("HTML paste falls back to the host fetch endpoint for non-CORS images when allowed by the guard", async ({
  page,
  baseURL,
}) => {
  if (baseURL === undefined) throw new Error("Missing baseURL");
  const upstreamUrl = new URL(baseURL);
  const cookiesSeen: (string | undefined)[] = [];

  const imageServer = await startLocalServer((req, res) => {
    cookiesSeen.push(req.headers.cookie);

    if (req.url === "/private-photo.png") {
      res.writeHead(200, { "Content-Type": "image/png" }).end(redPng);

      return;
    }

    if (req.url === "/private-bg.png") {
      res.writeHead(200, { "Content-Type": "image/png" }).end(bluePng);

      return;
    }

    res.writeHead(404).end();
  });

  const remoteHandler = createRemoteImageHandler({
    addressGuard: (ip) => ip === "127.0.0.1",
  });

  const hostProxy = await startLocalServer((req, res) => {
    if (req.url === remoteImagePath) {
      remoteHandler(req, res);

      return;
    }

    const forward = httpRequest(
      {
        hostname: upstreamUrl.hostname,
        port: Number(upstreamUrl.port),
        path: req.url,
        method: req.method,
        headers: { ...req.headers, host: upstreamUrl.host },
      },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
        upstreamRes.pipe(res);
      },
    );

    req.pipe(forward);
  });

  try {
    const appOrigin = "http://127.0.0.1:" + String(hostProxy.port);
    const imgOrigin = "http://127.0.0.1:" + String(imageServer.port);

    await page.goto(appOrigin + "/");
    await button(page, "New document").click();

    await paste(
      page,
      `<div layer-name="Album" style="display:flex;gap:10px;width:300px;height:120px">` +
        `<img layer-name="Photo" src="${imgOrigin}/private-photo.png" style="width:96px;height:96px">` +
        `<div layer-name="Surface" style="width:96px;height:96px;background-image:url(${imgOrigin}/private-bg.png)"></div>` +
        `</div>`,
    );

    await expect(object(page, "Photo")).toHaveCSS("background-image", /data:image\/png;base64,/);
    await expect(object(page, "Surface")).toHaveCSS("background-image", /data:image\/png;base64,/);
    await expect(page.locator("output.status")).toHaveText("Saved locally");
    expect(cookiesSeen.every((cookie) => cookie === undefined)).toBe(true);

    // Single undo removes everything cleanly
    await button(page, "Undo").click();
    await expect(object(page, "Album")).toHaveCount(0);
  } finally {
    await stopLocalServer(hostProxy.server);
    await stopLocalServer(imageServer.server);
  }
});

test("native data-draftroom-locked, x-draftroom-clone, inputs and token-bound clones work end-to-end", async ({
  page,
}) => {
  const dark = ThemeModeId.make("dark");
  const brand = ColorTokenId.make("brand");
  const heading = TypographyTokenId.make("heading");
  const boxWidth = NumberVariableId.make("box-width");
  const baseType = { fontSize: 24, typography: typographyOf({ bold: true }) };
  const darkType = { fontSize: 32, typography: typographyOf({ bold: true }) };

  const scope = {
    ...newLayer(LayerId.make("scope"), "Frame", { x: 0, y: 0, width: 320, height: 180 }),
    name: "Dark scope",
    themeMode: dark,
    fill: "#111827",
  };

  const badge = {
    ...newLayer(LayerId.make("badge"), "Frame", { x: 20, y: 20, width: 220, height: 96 }, scope.id),
    name: "Badge",
    fill: "#ff6633",
    fillToken: brand,
    numberBindings: { width: boxWidth },
  };

  const title = {
    ...newLayer(
      LayerId.make("badge-title"),
      "Text",
      { x: 12, y: 12, width: 180, height: 40 },
      badge.id,
    ),
    name: "Badge title",
    text: "Tokenized",
    fill: "#ff6633",
    fillToken: brand,
    fontSize: 32,
    bold: true,
    typography: darkType.typography,
    typographyToken: heading,
  };

  const design: DesignFile = {
    version: 2,
    name: "Native clone",
    activePageId: PageId.make("p1"),
    themeModes: [{ id: dark, name: "Dark" }],
    colorTokens: [
      {
        id: brand,
        name: "Brand",
        value: "#2255aa",
        overrides: [{ modeId: dark, value: "#ff6633" }],
      },
    ],
    typographyTokens: [
      {
        id: heading,
        name: "Heading",
        value: baseType,
        overrides: [{ modeId: dark, value: darkType }],
      },
    ],
    numberVariables: [
      {
        id: boxWidth,
        name: "Box width",
        value: 180,
        overrides: [{ modeId: dark, value: 220 }],
      },
    ],
    pages: [{ id: PageId.make("p1"), name: "Canvas", layers: [scope, badge, title] }],
  };

  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "native-clone.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(design)),
  });
  await expect(object(page, "Badge")).toBeVisible();

  await paste(
    page,
    `<section layer-name="Native" style="display:flex;gap:10px;width:540px;height:140px;padding:12px">` +
      `<x-draftroom-clone node-id="badge" layer-name="Cloned badge"></x-draftroom-clone>` +
      `<div layer-name="Locked box" data-draftroom-locked style="width:60px;height:60px;background:#334155"></div>` +
      `<div layer-name="Hidden box" hidden style="width:60px;height:60px;background:#475569"></div>` +
      `<input layer-name="Search" placeholder="Find..." style="width:140px;height:36px">` +
      `<input layer-name="Blank input" style="width:100px;height:36px">` +
      `</section>`,
  );

  const clonedBadge = object(page, "Cloned badge");
  await expect(clonedBadge).toBeVisible();
  expect(await clonedBadge.getAttribute("data-id")).not.toBe("badge");

  // Reconciled into Base theme mode while keeping all token bindings
  await expect(clonedBadge).toHaveCSS("background-color", "rgb(34, 85, 170)");
  await expect(clonedBadge).toHaveCSS("width", "180px");
  await expect(clonedBadge.locator('[data-name="Badge title"]')).toHaveCSS("font-size", "24px");

  // Native data-draftroom-locked, hidden, and inputs (including empty input -> frame + text child)
  await expect(object(page, "Locked box")).toHaveCSS("pointer-events", "none");
  await expect(object(page, "Hidden box")).toHaveCount(0);
  await expect(button(page, "Hidden box")).toBeVisible();
  await expect(object(page, "Search")).toHaveAttribute("data-kind", "Frame");
  await expect(object(page, "Search").locator('[data-kind="Text"]')).toHaveText("Find...");
  await expect(object(page, "Blank input")).toHaveAttribute("data-kind", "Frame");
  await expect(object(page, "Blank input").locator('[data-kind="Text"]')).toHaveCount(1);

  // Verify fresh IDs and preserved token bindings in persisted design
  const raw = await savedText(page);

  if (raw === null) throw new Error("Missing autosave");
  const savedLayers = activePage(await Effect.runPromise(readDesign(raw))).layers;
  const savedClone = savedLayers.find((layer) => layer.name === "Cloned badge");
  const savedCloneTitle = savedLayers.find((layer) => layer.parent === savedClone?.id);
  expect(savedClone?.fillToken).toBe(brand);
  expect(savedClone?.numberBindings?.width).toBe(boxWidth);
  expect(savedCloneTitle?.typographyToken).toBe(heading);
  expect(savedCloneTitle?.id).not.toBe("badge-title");

  // Single undo removes the entire pasted section
  await button(page, "Undo").click();
  await expect(object(page, "Native")).toHaveCount(0);
});

test("HTML paste imports baseline, first baseline and last baseline rows", async ({ page }) => {
  await page.goto("/");
  await button(page, "New document").click();
  await paste(
    page,
    `<section layer-name="Board" style="display:flex;flex-direction:column;gap:12px;width:420px;height:260px;padding:12px">
      <div layer-name="First" style="display:flex;gap:8px;align-items:baseline;height:60px"><p style="font-size:28px">Hi</p><p style="font-size:14px">there</p></div>
      <div layer-name="ExplicitFirst" style="display:flex;gap:8px;align-items:first baseline;height:60px"><p style="font-size:28px">Hi</p><p style="font-size:14px">there</p></div>
      <div layer-name="Last" style="display:flex;gap:8px;align-items:last baseline;height:60px"><p style="font-size:28px">Hi</p><p style="font-size:14px">there</p></div>
    </section>`,
  );

  await expect(object(page, "First").locator(":scope > .contents")).toHaveCSS(
    "align-items",
    "baseline",
  );
  await expect(object(page, "ExplicitFirst").locator(":scope > .contents")).toHaveCSS(
    "align-items",
    "baseline",
  );
  await expect(object(page, "Last").locator(":scope > .contents")).toHaveCSS(
    "align-items",
    "last baseline",
  );
});

test("blocked remote site images explain count and reason in one sentence and keep their box sizes", async ({
  page,
}) => {
  await page.route("https://blocked.example/**", (route) => route.abort("failed"));
  await page.route("**/api/fetch-image", (route) =>
    route.fulfill({
      status: 403,
      contentType: "application/json",
      body: JSON.stringify({ code: "Forbidden" }),
    }),
  );

  await page.goto("/");
  await button(page, "New document").click();

  await paste(
    page,
    `<div layer-name="Strip" style="display:flex;gap:12px;width:420px;height:140px;padding:10px">` +
      `<img layer-name="Cover" src="https://blocked.example/cover.png" style="width:140px;height:90px">` +
      `<div layer-name="Backdrop" style="width:180px;height:90px;background-image:url(https://blocked.example/bg.png)"></div>` +
      `</div>`,
  );

  await expect(object(page, "Cover")).toHaveCSS("width", "140px");
  await expect(object(page, "Cover")).toHaveCSS("height", "90px");
  await expect(object(page, "Backdrop")).toHaveCSS("width", "180px");
  await expect(object(page, "Backdrop")).toHaveCSS("height", "90px");

  await expect(page.locator("output.status")).toContainText(
    "Could not load 2 images (Cover, Backdrop) because their sites forbid cross-origin access.",
  );
});
