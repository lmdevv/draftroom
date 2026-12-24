import { expect, test, type Page } from "@playwright/test";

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

test("a raw HTML paste creates editable stacks and typography with one undo", async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await button(page, "New document").click();
  await page.keyboard.press("=");
  await page.evaluate(async (source) => navigator.clipboard.writeText(source), pass);
  await page.keyboard.press("Control+v");
  const card = object(page, "Field pass");
  await expect(card).toBeVisible();
  await expect(page.locator("output.status")).toHaveText("Saved locally");
  expect(await card.locator(":scope > .bounds").boundingBox()).toEqual(await card.boundingBox());
  await expect(card).toHaveCSS("width", "380px");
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

test("paste never activates original nodes, external resources or event handlers", async ({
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
    `<script>document.title='changed'</script><iframe src="https://fixture.invalid/one"></iframe><img src="https://fixture.invalid/two" onerror="document.title='changed'"><style>body{display:none}</style><div style="background-image:url(https://fixture.invalid/three)" layer-name="Local" onclick="document.title='changed'">Safe &amp; sound</div>`,
  );
  await expect(object(page, "Local")).toHaveText("Safe & sound");
  await object(page, "Local").click();
  expect(await page.title()).not.toBe("changed");
  expect(requests).toEqual([]);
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
  await name.press("Control+a");
  await page.evaluate(async () => navigator.clipboard.writeText("<p>Demo</p>"));
  await name.press("Control+v");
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
    '<div layer-name="Panel" style="display:flex;gap:8px"><button layer-name="Action" style="padding:8px;background:#7777cc;color:white">Register</button><input layer-name="Email" value="sample@example.test" style="width:200px;height:40px"><input type="password" value="omitted"></div>',
  );
  await expect(object(page, "Action")).toHaveAttribute("data-kind", "Frame");
  await expect(object(page, "Action").locator('[data-kind="Text"]')).toHaveText("Register");
  await expect(object(page, "Email").locator('[data-kind="Text"]')).toHaveText(
    "sample@example.test",
  );
  await expect(page.locator(".camera")).not.toContainText("omitted");
  await expect(page.locator("output.status")).toContainText("Some HTML omitted");
});

test("a bordered stack keeps children in place when flex is removed", async ({ page }) => {
  await page.goto("/");
  await button(page, "New document").click();
  await paste(page, pass);
  const marker = object(page, "Marker");
  await expect(marker).toBeVisible();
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
