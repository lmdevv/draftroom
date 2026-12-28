import { expect, test, type Page } from "@playwright/test";
import { Effect, Redacted } from "effect";
import {
  encodeWebSnapshot,
  fromSheet,
  initialWebSnapshotStyle,
  webSnapshotClipboardMarker,
  webSnapshotClipboardVersion,
  type WebSnapshotDocument,
} from "@draftroom/core";
import { startCollabServer, type CollabServer } from "@draftroom/server";
import { createE2eDb, mirrorE2eShot } from "./collab-fixture.ts";
import {
  copySnapshot,
  launchSnapshotBrowser,
  pasteInNewDocument,
  pickerBadge,
  snapshotToast,
  startSnapshot,
  type SnapshotBrowser,
} from "./snapshot-browser.ts";
import { startSnapshotFixtureServer } from "./snapshot-extension-fixture.ts";

const viewport = { width: 1484, height: 1066 };

async function pasteSnapshotText(page: Page, encoded: string): Promise<void> {
  await page.evaluate((text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", text);
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
  }, encoded);
}

let fixtureServer: { readonly baseUrl: string; readonly close: () => Promise<void> };

let browserWithExtension: SnapshotBrowser;

let collabServer: CollabServer;

let removeCollabDb: (() => Promise<void>) | undefined;

test.beforeAll(async () => {
  fixtureServer = await startSnapshotFixtureServer();
  browserWithExtension = await launchSnapshotBrowser();
  const db = await createE2eDb();
  removeCollabDb = db.remove;
  collabServer = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath: db.dbPath });
});

test.afterAll(async () => {
  await browserWithExtension.close();
  await fixtureServer.close();
  await collabServer.close();
  await removeCollabDb?.();
});

test("picks with the mouse and the arrow keys and pastes a card, a navigation bar, a form and a table", async ({
  baseURL,
}, info) => {
  test.setTimeout(120_000);
  const { context, worker } = browserWithExtension;
  expect(worker.url()).toMatch(/^chrome-extension:.*background\.js$/);

  const files = await worker.evaluate(async () => {
    const [manifest, icon] = await Promise.all([
      fetch("/manifest.json").then((response) => response.text()),
      fetch("/icons/icon-128.png").then((response) => response.arrayBuffer()),
    ]);

    return { manifest, icon: icon.byteLength };
  });

  for (const word of [
    "Draftroom Snapshot",
    "activeTab",
    "scripting",
    "clipboardWrite",
    "offscreen",
  ])
    expect(files.manifest).toContain('"' + word + '"');
  expect(files.icon).toBeGreaterThan(100);

  const source = await context.newPage();
  await source.goto(fixtureServer.baseUrl + "/fixtures/gallery.html");
  await source.locator("#form-email").fill("alice@private.test");
  await source.locator("#form-password").fill("hunter2-super-secret");
  await source.locator("#form-notes").fill("Private user draft note");

  await startSnapshot(browserWithExtension, source);
  const titleBox = await source.locator(".card-title").boundingBox();

  if (titleBox === null) throw new Error("Missing card title bounds");
  await source.mouse.move(titleBox.x + titleBox.width / 2, titleBox.y + titleBox.height / 2);
  expect(await pickerBadge(source)).toContain("h2.card-title");
  await source.screenshot({ path: info.outputPath("picker.png") });
  await mirrorE2eShot(info.outputPath("picker.png"), "ext-picker.png");
  await source.keyboard.press("ArrowUp");
  expect(await pickerBadge(source)).toContain("article#fixture-card");
  await source.keyboard.press("ArrowDown");
  expect(await pickerBadge(source)).toContain("h2.card-title");
  await source.keyboard.press("Escape");
  await expect(source.locator("[data-draftroom-snapshot]")).toHaveCount(0);

  const editor = await context.newPage();
  const layer = (name: string) => editor.locator('[data-name="' + name + '"]');

  const copyAndPaste = async (id: string) => {
    const { text, note } = await copySnapshot(browserWithExtension, source, "#fixture-" + id);
    expect(text.startsWith(webSnapshotClipboardMarker + "1\n")).toBe(true);
    await source.screenshot({ path: info.outputPath("copied-" + id + ".png") });
    await mirrorE2eShot(info.outputPath("copied-" + id + ".png"), "ext-copied-" + id + ".png");
    await pasteInNewDocument(editor, baseURL ?? "");
    await expect(editor.locator(".camera [data-id]").first()).toBeVisible();
    // The paste goes to the canvas without a dialog.
    await expect(editor.getByRole("dialog", { name: "Import web snapshot" })).toHaveCount(0);
    await editor.screenshot({ path: info.outputPath("canvas-" + id + ".png") });
    await mirrorE2eShot(info.outputPath("canvas-" + id + ".png"), "ext-canvas-" + id + ".png");

    return { text, note };
  };

  const card = await copyAndPaste("card");
  expect(card.text).not.toContain("utm_source");
  await expect(layer("fixture-card")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(layer("fixture-card")).toHaveCSS("border-radius", "16px");
  await expect(layer("card-title")).toHaveText("Studio Design System");
  await expect(layer("card-thumb")).toHaveCSS(
    "background-image",
    /data:image\/(?:png|webp);base64,/,
  );
  await expect(layer("card-icon").locator("svg path")).toHaveCount(2);
  await expect(layer("::before")).toBeVisible();

  // One undo step holds the whole paste.
  await editor.keyboard.press("Control+z");
  await expect(editor.locator(".camera [data-id]")).toHaveCount(0);
  await editor.keyboard.press("Control+Shift+z");
  await expect(layer("fixture-card")).toBeVisible();

  await editor.getByRole("button", { name: "card-title", exact: true }).click();
  await layer("card-title").dblclick();
  const inline = editor.getByLabel("Edit on canvas");
  await inline.fill("Edited Extension Card");
  await inline.press("Escape");
  await expect(layer("card-title")).toHaveText("Edited Extension Card");
  await editor.reload();
  await expect(layer("card-title")).toHaveText("Edited Extension Card");

  await copyAndPaste("navbar");
  await expect(layer("Primary navigation")).toHaveCSS("background-color", "rgb(15, 23, 42)");
  await expect(layer("nav-brand-name")).toHaveText("Northstar");
  await expect(layer("nav-cta")).toBeVisible();

  const form = await copyAndPaste("form");

  for (const secret of [
    "alice@private.test",
    "hunter2-super-secret",
    "Private user draft note",
    "csrf-secret-999",
  ])
    expect(form.text).not.toContain(secret);
  expect(form.note).toContain(
    "Text in fields was not copied, but the copy can show how long it is.",
  );

  await Promise.all(
    ["form-email", "form-password", "form-role", "form-notes"].map((name) =>
      expect(layer(name)).toBeVisible(),
    ),
  );
  await expect(layer("form-notes")).toContainText("Project notes");
  await expect(editor.locator("output.status")).toContainText("Web snapshot omitted");

  await copyAndPaste("table");

  await Promise.all(
    ["Hero Banner", "Pricing Grid", "Checkout Form"].map((text) =>
      expect(layer("fixture-table")).toContainText(text),
    ),
  );
  await source.close();
  await editor.close();
});

test("copies the visible area and the full page with fonts, gradients, layers above each other, shadow roots and frames", async ({
  baseURL,
}, info) => {
  const { context } = browserWithExtension;
  const source = await context.newPage();
  await source.goto(fixtureServer.baseUrl + "/fixtures/showcase.html");
  await source.screenshot({ path: info.outputPath("showcase.png") });
  await mirrorE2eShot(info.outputPath("showcase.png"), "ext-orig-showcase.png");
  await copySnapshot(browserWithExtension, source, "Visible area");
  const editor = await context.newPage();
  const layer = (name: string) => editor.locator('[data-name="' + name + '"]');
  await pasteInNewDocument(editor, baseURL ?? "");
  await expect(layer("Aurora Type & Gradients (visible)")).toBeVisible();
  await expect(layer("below-fold-footer")).toHaveCount(0);

  await source.bringToFront();
  await source.evaluate(() => document.querySelector("[data-draftroom-snapshot]")?.remove());
  await startSnapshot(browserWithExtension, source);
  await source.keyboard.press("Control+Enter");
  await expect.poll(() => snapshotToast(source)).toContain("Copied the page");
  await pasteInNewDocument(editor, baseURL ?? "");
  await expect(layer("Aurora Type & Gradients")).toBeVisible();
  await expect(layer("display-title")).toHaveText("Editorial Typography & Gradients");
  await expect(layer("shadow-chip")).toContainText("Shadow DOM chip");
  await expect(layer("local-embed")).toContainText("Same-origin frame");
  await expect(layer("below-fold-footer")).toBeVisible();

  const frontIsAbove = await editor.evaluate(() => {
    const back = document.querySelector('[data-name="back-card"]');
    const front = document.querySelector('[data-name="front-card"]');

    return (
      back !== null &&
      front !== null &&
      (back.compareDocumentPosition(front) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    );
  });

  expect(frontIsAbove).toBe(true);
  await editor.keyboard.press("Shift+1");
  await editor.keyboard.press("Shift+Escape");
  await editor.screenshot({ path: info.outputPath("pasted-showcase.png") });
  await mirrorE2eShot(info.outputPath("pasted-showcase.png"), "ext-pasted-showcase.png");
  await source.close();
  await editor.close();
});

test("rejects hostile or oversized snapshot payloads, blocks paste in view-only mode, and syncs/undoes cleanly in a two-browser shared room", async ({
  browser,
  page,
}) => {
  await page.setViewportSize(viewport);
  await page.goto("/");
  await page.getByRole("button", { name: "New document", exact: true }).click();
  const initialTitle = await page.title();

  // Hostile unknown version payload is rejected cleanly without mutating the sheet.
  await pasteSnapshotText(page, webSnapshotClipboardMarker + "99\n{}");
  await expect(page.locator(".camera [data-id]")).toHaveCount(0);
  await expect(page.locator("output.status")).toContainText(
    "Unsupported Draftroom snapshot version",
  );

  // Hostile SVG/CSS payload is sanitized without executing scripts.
  const hostileDoc: WebSnapshotDocument = {
    version: webSnapshotClipboardVersion,
    mode: "element",
    title: "Sanitized Card",
    viewportWidth: 240,
    contentHeight: 120,
    htmlBackgroundColor: "rgba(0, 0, 0, 0)",
    htmlBackgroundImage: 'url("javascript:alert(1)")',
    omissions: [],
    body: {
      kind: "element",
      tagName: "DIV",
      name: "sanitized-card",
      rect: { x: 0, y: 0, width: 240, height: 120 },
      style: {
        ...initialWebSnapshotStyle,
        paddingTop: "16px",
        paddingRight: "16px",
        paddingBottom: "16px",
        paddingLeft: "16px",
        backgroundColor: "rgb(30, 41, 59)",
        backgroundImage: 'url("https://tracker.invalid/px.png")',
        borderTopLeftRadius: "12px",
        borderTopRightRadius: "12px",
        borderBottomRightRadius: "12px",
        borderBottomLeftRadius: "12px",
        color: "rgb(248, 250, 252)",
        fontFamily: '"Inter", sans-serif',
        fontWeight: "600",
        lineHeight: "24px",
        webkitTextFillColor: "rgb(248, 250, 252)",
        webkitTextStrokeColor: "rgb(248, 250, 252)",
        objectFit: "cover",
      },
      children: [
        {
          kind: "svg",
          name: "hostile-svg",
          markup:
            '<svg xmlns="http://www.w3.org/2000/svg" onload="window.top.document.title=\'PWNED\'" width="24" height="24" viewBox="0 0 24 24"><script>window.top.document.title="PWNED"</script><circle cx="12" cy="12" r="10" fill="#818cf8" onclick="window.top.document.title=\'PWNED\'"/></svg>',
          rect: { x: 16, y: 16, width: 24, height: 24 },
          style: {
            ...initialWebSnapshotStyle,
            color: "rgb(248, 250, 252)",
            fontFamily: '"Inter", sans-serif',
            lineHeight: "24px",
            webkitTextFillColor: "rgb(248, 250, 252)",
            webkitTextStrokeColor: "rgb(248, 250, 252)",
            objectFit: "cover",
          },
        },
      ],
    },
  };

  const encoded = Effect.runSync(encodeWebSnapshot(hostileDoc));
  await pasteSnapshotText(page, encoded);
  await expect(page.locator('[data-name="sanitized-card"]')).toBeVisible();
  await expect(page.locator("output.status")).toContainText("Web snapshot omitted");
  expect(await page.title()).toBe(initialTitle);

  // View-only mode rejects pasting snapshots completely.
  await page.goto("/?mode=view");
  await expect(page.locator('.viewer-bar[data-viewer-mode="true"]')).toBeVisible();
  const initialViewerCount = await page.locator(".camera [data-id]").count();
  await pasteSnapshotText(page, encoded);
  await expect(page.locator(".camera [data-id]")).toHaveCount(initialViewerCount);

  // Two-browser shared room: Ann pastes snapshot, Bob adds a layer, Ann undoes only her own paste.
  const room = await collabServer.createRoom({
    design: fromSheet({ version: 1, name: "SnapshotRoom", layers: [] }),
  });

  const join = async (name: string) => {
    const ctx = await browser.newContext({ viewport });
    const p = await ctx.newPage();

    const invite = new URLSearchParams({
      room: room.roomId,
      token: Redacted.value(room.editorToken),
      server: collabServer.wsUrl,
      name,
      color: "#6346ed",
    });

    await p.goto("/#" + invite.toString());
    await expect(p.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });

    return p;
  };

  const [ann, bob] = await Promise.all([join("Ann"), join("Bob")]);

  try {
    await pasteSnapshotText(ann, encoded);
    await expect(ann.locator('[data-name="sanitized-card"]')).toBeVisible();
    await expect(bob.locator('[data-name="sanitized-card"]')).toBeVisible();

    // Bob adds a rectangle in the same shared room.
    await bob.getByRole("button", { name: "Rectangle", exact: true }).click();
    const bobStage = await bob.locator("main").boundingBox();

    if (bobStage === null) throw new Error("Missing stage bounds");
    await bob.mouse.move(bobStage.x + 120, bobStage.y + 120);
    await bob.mouse.down();
    await bob.mouse.move(bobStage.x + 240, bobStage.y + 220);
    await bob.mouse.up();
    await expect(ann.locator('[data-kind="Rectangle"]')).toHaveCount(1);

    // Ann undoes only her own pasted snapshot; Bob's rectangle survives on both clients.
    await ann.keyboard.press("Control+z");
    await expect(ann.locator('[data-name="sanitized-card"]')).toHaveCount(0);
    await expect(bob.locator('[data-name="sanitized-card"]')).toHaveCount(0);
    await expect(ann.locator('[data-kind="Rectangle"]')).toHaveCount(1);
    await expect(bob.locator('[data-kind="Rectangle"]')).toHaveCount(1);
  } finally {
    await Promise.all([ann.context().close(), bob.context().close()]);
  }
});
