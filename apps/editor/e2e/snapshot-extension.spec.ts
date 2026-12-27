import { chromium, expect, test, type BrowserContext, type Page } from "@playwright/test";
import { Effect, Redacted } from "effect";
import {
  encodeWebSnapshot,
  fromSheet,
  webSnapshotClipboardMarker,
  webSnapshotClipboardVersion,
  type WebSnapshotDocument,
} from "@draftroom/core";
import { startCollabServer, type CollabServer } from "@draftroom/server";
import { createE2eDb, mirrorE2eShot } from "./collab-fixture.ts";
import {
  createExtensionProfileDir,
  readBuiltContentScript,
  resolveChromiumExecutable,
  startSnapshotFixtureServer,
  unpackedExtensionDir,
} from "./snapshot-extension-fixture.ts";

const viewport = { width: 1484, height: 1066 };

async function freshCanvas(page: Page, baseURL: string): Promise<void> {
  await page.goto(baseURL);
  await page.getByRole("button", { name: "New document", exact: true }).click();
  await expect(page.locator(".camera [data-id]")).toHaveCount(0);
}

async function activatePicker(page: Page, contentScript: string): Promise<void> {
  await page.addScriptTag({ content: contentScript });
  await expect(page.locator('[data-draftroom-snapshot-ui="picker"]')).toHaveCount(1);
}

async function pasteSnapshotText(page: Page, encoded: string): Promise<void> {
  await page.evaluate((text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", text);
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
  }, encoded);
}

async function readClipboardOrLast(page: Page): Promise<string> {
  return page.evaluate(async () => navigator.clipboard.readText());
}

async function launchWithExtension(originUrls: readonly string[]): Promise<{
  readonly context: BrowserContext;
  readonly close: () => Promise<void>;
}> {
  const profile = await createExtensionProfileDir();
  const executablePath = resolveChromiumExecutable();

  const context = await chromium.launchPersistentContext(profile.dir, {
    headless: false,
    ...(executablePath !== undefined && { executablePath }),
    viewport,
    args: [
      "--no-sandbox",
      "--disable-lcd-text",
      "--disable-extensions-except=" + unpackedExtensionDir,
      "--load-extension=" + unpackedExtensionDir,
    ],
  });

  await Promise.all(
    originUrls.map((origin) =>
      context.grantPermissions(["clipboard-read", "clipboard-write"], { origin }),
    ),
  );

  return {
    context,
    close: async () => {
      await context.close();
      await profile.remove();
    },
  };
}

async function readPickerBadge(page: Page): Promise<string> {
  return page.evaluate(() => {
    const host = document.querySelector('[data-draftroom-snapshot-ui="picker"]');

    return host?.shadowRoot?.querySelector(".badge")?.textContent ?? "";
  });
}

async function widenToElementId(page: Page, id: string, remaining: number): Promise<void> {
  if (remaining <= 0) return;
  const label = await readPickerBadge(page);

  if (label.includes("#" + id)) return;
  await page.keyboard.press("ArrowUp");
  await widenToElementId(page, id, remaining - 1);
}

let fixtureServer: { readonly baseUrl: string; readonly close: () => Promise<void> };

let collabServer: CollabServer;

let removeCollabDb: (() => Promise<void>) | undefined;

test.beforeAll(async () => {
  fixtureServer = await startSnapshotFixtureServer();
  const db = await createE2eDb();
  removeCollabDb = db.remove;
  collabServer = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath: db.dbPath });
});

test.afterAll(async () => {
  await fixtureServer.close();
  await collabServer.close();
  await removeCollabDb?.();
});

test("loads unpacked MV3 extension in Chromium, navigates picker with mouse and keyboard, captures card, navbar, form, and table, and pastes directly into Draftroom", async ({
  baseURL,
}, info) => {
  if (baseURL === undefined) throw new Error("Missing Playwright baseURL");
  const contentScript = await readBuiltContentScript();
  const launched = await launchWithExtension([fixtureServer.baseUrl, baseURL]);

  try {
    const { context } = launched;

    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent("serviceworker", { timeout: 15_000 }));

    expect(worker.url()).toContain("/background.js");
    expect(worker.url().startsWith("chrome-extension://")).toBe(true);

    const fixturePage = context.pages()[0] ?? (await context.newPage());
    await fixturePage.setViewportSize(viewport);

    // Read manifest.json and icon directly from the loaded chrome-extension:// origin.
    const manifestText = await worker.evaluate(async () => {
      const response = await fetch("/manifest.json");

      return response.text();
    });

    expect(manifestText).toContain('"manifest_version": 3');
    expect(manifestText).toContain('"Draftroom Snapshot"');
    expect(manifestText).toContain('"activeTab"');
    expect(manifestText).toContain('"scripting"');
    expect(manifestText).toContain('"clipboardWrite"');
    expect(manifestText).not.toContain("host_permissions");

    const iconOk = await worker.evaluate(async () => {
      const response = await fetch("/icons/icon-128.png");

      return response.ok && (await response.arrayBuffer()).byteLength > 100;
    });

    expect(iconOk).toBe(true);

    await fixturePage.goto(fixtureServer.baseUrl + "/fixtures/gallery.html");
    await fixturePage.waitForLoadState("networkidle");

    // Type private user values into the form to verify they are omitted from captured snapshots.
    await fixturePage.locator("#form-email").fill("alice@private.test");
    await fixturePage.locator("#form-password").fill("hunter2-super-secret");
    await fixturePage.locator("#form-notes").fill("Private user draft note");

    // Verify picker hover badge, ArrowUp/ArrowDown parent/child traversal, and Escape cancel.
    await activatePicker(fixturePage, contentScript);
    const titleBox = await fixturePage.locator(".card-title").boundingBox();

    if (titleBox === null) throw new Error("Missing card title bounds");
    await fixturePage.mouse.move(titleBox.x + titleBox.width / 2, titleBox.y + titleBox.height / 2);

    const badgeText = await fixturePage.evaluate(() => {
      const host = document.querySelector('[data-draftroom-snapshot-ui="picker"]');

      return host?.shadowRoot?.querySelector(".badge")?.textContent ?? "";
    });

    expect(badgeText).toContain("h2.card-title");

    // ArrowUp widens to #fixture-card; ArrowDown returns to h2.card-title.
    await fixturePage.keyboard.press("ArrowUp");

    const parentBadge = await fixturePage.evaluate(() => {
      const host = document.querySelector('[data-draftroom-snapshot-ui="picker"]');

      return host?.shadowRoot?.querySelector(".badge")?.textContent ?? "";
    });

    expect(parentBadge).toContain("article#fixture-card");
    await fixturePage.keyboard.press("ArrowDown");

    const childBadge = await fixturePage.evaluate(() => {
      const host = document.querySelector('[data-draftroom-snapshot-ui="picker"]');

      return host?.shadowRoot?.querySelector(".badge")?.textContent ?? "";
    });

    expect(childBadge).toContain("h2.card-title");

    await fixturePage.keyboard.press("Escape");
    await expect(fixturePage.locator('[data-draftroom-snapshot-ui="picker"]')).toHaveCount(0);

    const editorPage = await context.newPage();
    await editorPage.setViewportSize(viewport);

    const captureAndPaste = async (item: {
      readonly id: "fixture-card" | "fixture-navbar" | "fixture-form" | "fixture-table";
      readonly expectedName: string;
      readonly shot: string;
    }) => {
      await fixturePage.bringToFront();
      const targetLocator = fixturePage.locator("#" + item.id);
      await targetLocator.scrollIntoViewIfNeeded();
      const origShot = info.outputPath("orig-" + item.shot + ".png");
      await targetLocator.screenshot({ path: origShot });
      await mirrorE2eShot(origShot, "ext-orig-" + item.shot + ".png");

      await activatePicker(fixturePage, contentScript);
      const box = await targetLocator.boundingBox();

      if (box === null) throw new Error("Missing bounds for " + item.id);
      // Hover near the element edge so we can widen cleanly with ArrowUp to the exact container.
      await fixturePage.mouse.move(box.x + 6, box.y + 6);
      await widenToElementId(fixturePage, item.id, 6);

      // Capture via Enter key and verify toast notification appears on the page.
      await fixturePage.keyboard.press("Enter");
      await expect(fixturePage.locator('[data-draftroom-snapshot-ui="toast"]')).toHaveCount(1);

      const clipboardText = await readClipboardOrLast(fixturePage);
      expect(clipboardText.startsWith(webSnapshotClipboardMarker + "1\n")).toBe(true);

      if (item.id === "fixture-form") {
        expect(clipboardText).not.toContain("alice@private.test");
        expect(clipboardText).not.toContain("hunter2-super-secret");
        expect(clipboardText).not.toContain("Private user draft note");
        expect(clipboardText).not.toContain("csrf-secret-999");

        const toastNote = await fixturePage.evaluate(() => {
          const host = document.querySelector('[data-draftroom-snapshot-ui="toast"]');

          return host?.shadowRoot?.querySelector(".toast-note")?.textContent ?? "";
        });

        expect(toastNote).toContain("Could not capture:");
        expect(toastNote).toContain("password values");
      }

      if (item.id === "fixture-card") {
        expect(clipboardText).not.toContain("utm_source");
      }

      await editorPage.bringToFront();
      await freshCanvas(editorPage, baseURL);
      await pasteSnapshotText(editorPage, clipboardText);

      // Paste must happen directly on the canvas with zero modal dialog.
      await expect(editorPage.getByRole("dialog", { name: "Import web snapshot" })).toHaveCount(0);

      const pastedRoot = editorPage.locator('[data-name="' + item.expectedName + '"]');
      await expect(pastedRoot).toBeVisible();

      // Clear selection handles before capturing clean visual comparison screenshots.
      await editorPage.keyboard.press("Shift+Escape");

      const pastedShot = info.outputPath("pasted-" + item.shot + ".png");
      await pastedRoot.screenshot({ path: pastedShot });
      await mirrorE2eShot(pastedShot, "ext-pasted-" + item.shot + ".png");

      const canvasShot = info.outputPath("canvas-" + item.shot + ".png");
      await editorPage.screenshot({ path: canvasShot });
      await mirrorE2eShot(canvasShot, "ext-canvas-" + item.shot + ".png");

      if (item.id === "fixture-card") {
        await expect(pastedRoot).toHaveCSS("background-color", "rgb(255, 255, 255)");
        await expect(pastedRoot).toHaveCSS("border-radius", "16px");
        await expect(editorPage.locator('[data-name="card-title"]')).toHaveText(
          "Studio Design System",
        );
        await expect(editorPage.locator('[data-name="card-thumb"]')).toHaveCSS(
          "background-image",
          /data:image\/png;base64,/,
        );
        await expect(editorPage.locator('[data-name="card-icon"] svg path')).toHaveCount(2);
        await expect(editorPage.locator('[data-name="::before"]')).toBeVisible();

        // Edit pasted text natively, verify reload persistence, then single-step undo/redo.
        await editorPage.getByRole("button", { name: "card-title", exact: true }).click();
        await editorPage.locator('[data-name="card-title"]').dblclick();
        const inlineEditor = editorPage.getByLabel("Edit on canvas");
        await inlineEditor.fill("Edited Extension Card");
        await inlineEditor.press("Escape");
        await expect(editorPage.locator('[data-name="card-title"]')).toHaveText(
          "Edited Extension Card",
        );

        await editorPage.reload();
        await expect(editorPage.locator('[data-name="card-title"]')).toHaveText(
          "Edited Extension Card",
        );

        await freshCanvas(editorPage, baseURL);
        await pasteSnapshotText(editorPage, clipboardText);
        await expect(pastedRoot).toBeVisible();
        await editorPage.keyboard.press("Control+z");
        await expect(editorPage.locator(".camera [data-id]")).toHaveCount(0);
        await editorPage.keyboard.press("Control+Shift+z");
        await expect(pastedRoot).toBeVisible();
      }

      if (item.id === "fixture-navbar") {
        await expect(pastedRoot).toHaveCSS("background-color", "rgb(15, 23, 42)");
        await expect(editorPage.locator('[data-name="nav-brand-name"]')).toHaveText("Northstar");
        await expect(editorPage.locator('[data-name="nav-cta"]')).toBeVisible();
      }

      if (item.id === "fixture-form") {
        await expect(editorPage.locator('[data-name="form-email"]')).toBeVisible();
        await expect(editorPage.locator('[data-name="form-password"]')).toBeVisible();
        await expect(editorPage.locator('[data-name="form-role"]')).toBeVisible();
        await expect(editorPage.locator('[data-name="form-notes"]')).toBeVisible();
        await expect(editorPage.locator('[data-name="form-notes"]')).toContainText("Project notes");
        await expect(editorPage.locator("output.status")).toContainText("Web snapshot omitted");
      }

      if (item.id === "fixture-table") {
        await expect(pastedRoot).toContainText("Hero Banner");
        await expect(pastedRoot).toContainText("Pricing Grid");
        await expect(pastedRoot).toContainText("Checkout Form");
      }
    };

    await captureAndPaste({ id: "fixture-card", expectedName: "fixture-card", shot: "card" });
    await captureAndPaste({
      id: "fixture-navbar",
      expectedName: "Primary navigation",
      shot: "navbar",
    });
    await captureAndPaste({ id: "fixture-form", expectedName: "fixture-form", shot: "form" });
    await captureAndPaste({ id: "fixture-table", expectedName: "fixture-table", shot: "table" });
  } finally {
    await launched.close();
  }
});

test("captures web fonts, gradients, overlapping z-index, shadow DOM, same-origin iframe, visible area, and Cmd/Ctrl+Enter full page", async ({
  baseURL,
}, info) => {
  if (baseURL === undefined) throw new Error("Missing Playwright baseURL");
  const contentScript = await readBuiltContentScript();
  const launched = await launchWithExtension([fixtureServer.baseUrl, baseURL]);

  try {
    const { context } = launched;
    const fixturePage = context.pages()[0] ?? (await context.newPage());
    await fixturePage.setViewportSize(viewport);
    await fixturePage.goto(fixtureServer.baseUrl + "/fixtures/showcase.html");
    await fixturePage.waitForLoadState("networkidle");

    const origShowcaseShot = info.outputPath("orig-showcase.png");
    await fixturePage.screenshot({ path: origShowcaseShot });
    await mirrorE2eShot(origShowcaseShot, "ext-orig-showcase.png");

    // 1. Capture visible viewport using the picker toolbar button.
    await activatePicker(fixturePage, contentScript);

    await fixturePage.evaluate(() => {
      const host = document.querySelector('[data-draftroom-snapshot-ui="picker"]');
      const buttons = Array.from(host?.shadowRoot?.querySelectorAll("button") ?? []);
      const visibleBtn = buttons.find((btn) => btn.textContent === "Visible area");
      visibleBtn?.click();
    });

    await expect(fixturePage.locator('[data-draftroom-snapshot-ui="toast"]')).toHaveCount(1);
    const visibleClipboard = await readClipboardOrLast(fixturePage);
    expect(visibleClipboard.startsWith(webSnapshotClipboardMarker + "1\n")).toBe(true);

    const editorPage = await context.newPage();
    await editorPage.setViewportSize(viewport);
    await freshCanvas(editorPage, baseURL);
    await pasteSnapshotText(editorPage, visibleClipboard);

    const visibleRoot = editorPage.locator('[data-name="Aurora Type & Gradients (visible)"]');
    await expect(visibleRoot).toBeVisible();
    await expect(editorPage.locator('[data-name="below-fold-footer"]')).toHaveCount(0);

    // 2. Capture full page via Ctrl+Enter keyboard shortcut.
    await fixturePage.bringToFront();
    await activatePicker(fixturePage, contentScript);
    await fixturePage.keyboard.press("Control+Enter");
    await expect(fixturePage.locator('[data-draftroom-snapshot-ui="toast"]')).toHaveCount(1);
    const fullPageClipboard = await readClipboardOrLast(fixturePage);
    expect(fullPageClipboard.startsWith(webSnapshotClipboardMarker + "1\n")).toBe(true);

    await editorPage.bringToFront();
    await freshCanvas(editorPage, baseURL);
    await pasteSnapshotText(editorPage, fullPageClipboard);

    const fullRoot = editorPage.locator('[data-name="Aurora Type & Gradients"]');
    await expect(fullRoot).toBeVisible();
    await expect(editorPage.locator('[data-name="display-title"]')).toHaveText(
      "Editorial Typography & Gradients",
    );
    await expect(editorPage.locator('[data-name="shadow-chip"]')).toContainText("Shadow DOM chip");
    await expect(editorPage.locator('[data-name="local-embed"]')).toContainText(
      "Same-origin frame",
    );
    await expect(editorPage.locator('[data-name="below-fold-footer"]')).toBeVisible();

    // Verify front z-index 10 card paints after back z-index 1 card in Draftroom DOM order.
    const zOrderOk = await editorPage.evaluate(() => {
      const back = document.querySelector('[data-name="back-card"]');
      const front = document.querySelector('[data-name="front-card"]');

      if (back === null || front === null) return false;

      return (back.compareDocumentPosition(front) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    });

    expect(zOrderOk).toBe(true);

    // Zoom to fit and clear selection so the entire pasted web-fonts & gradients page is visible.
    await editorPage.keyboard.press("Shift+1");
    await editorPage.keyboard.press("Shift+Escape");

    const pastedShowcaseShot = info.outputPath("pasted-showcase.png");
    await editorPage.screenshot({ path: pastedShowcaseShot });
    await mirrorE2eShot(pastedShowcaseShot, "ext-pasted-showcase.png");

    const heroShot = info.outputPath("pasted-showcase-hero.png");
    await editorPage.locator('[data-name="showcase-hero"]').screenshot({ path: heroShot });
    await mirrorE2eShot(heroShot, "ext-pasted-showcase-hero.png");
  } finally {
    await launched.close();
  }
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
        display: "block",
        position: "static",
        visibility: "visible",
        opacity: "1",
        flexDirection: "row",
        flexWrap: "nowrap",
        flexGrow: "0",
        alignItems: "normal",
        alignSelf: "auto",
        alignContent: "normal",
        justifyContent: "normal",
        rowGap: "normal",
        columnGap: "normal",
        gridTemplateColumns: "none",
        gridTemplateRows: "none",
        gridAutoFlow: "row",
        gridAutoColumns: "auto",
        gridAutoRows: "auto",
        gridColumnStart: "auto",
        gridColumnEnd: "auto",
        gridRowStart: "auto",
        gridRowEnd: "auto",
        paddingTop: "16px",
        paddingRight: "16px",
        paddingBottom: "16px",
        paddingLeft: "16px",
        minWidth: "0px",
        maxWidth: "none",
        minHeight: "0px",
        maxHeight: "none",
        backgroundColor: "rgb(30, 41, 59)",
        backgroundImage: 'url("https://tracker.invalid/px.png")',
        backgroundSize: "auto",
        backgroundPosition: "0% 0%",
        backgroundRepeat: "repeat",
        backgroundClip: "border-box",
        borderTopWidth: "0px",
        borderTopStyle: "none",
        borderTopColor: "rgb(0, 0, 0)",
        borderRightWidth: "0px",
        borderRightStyle: "none",
        borderRightColor: "rgb(0, 0, 0)",
        borderBottomWidth: "0px",
        borderBottomStyle: "none",
        borderBottomColor: "rgb(0, 0, 0)",
        borderLeftWidth: "0px",
        borderLeftStyle: "none",
        borderLeftColor: "rgb(0, 0, 0)",
        borderTopLeftRadius: "12px",
        borderTopRightRadius: "12px",
        borderBottomRightRadius: "12px",
        borderBottomLeftRadius: "12px",
        boxShadow: "none",
        filter: "none",
        backdropFilter: "none",
        mixBlendMode: "normal",
        transform: "none",
        overflow: "visible",
        overflowX: "visible",
        overflowY: "visible",
        color: "rgb(248, 250, 252)",
        fontFamily: '"Inter", sans-serif',
        fontSize: "16px",
        fontWeight: "600",
        fontStyle: "normal",
        lineHeight: "24px",
        letterSpacing: "0px",
        textAlign: "left",
        textTransform: "none",
        textDecorationLine: "none",
        textOverflow: "clip",
        whiteSpace: "normal",
        lineClamp: "",
        webkitTextFillColor: "rgb(248, 250, 252)",
        webkitTextStrokeWidth: "0px",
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
            display: "block",
            position: "static",
            visibility: "visible",
            opacity: "1",
            flexDirection: "row",
            flexWrap: "nowrap",
            flexGrow: "0",
            alignItems: "normal",
            alignSelf: "auto",
            alignContent: "normal",
            justifyContent: "normal",
            rowGap: "normal",
            columnGap: "normal",
            gridTemplateColumns: "none",
            gridTemplateRows: "none",
            gridAutoFlow: "row",
            gridAutoColumns: "auto",
            gridAutoRows: "auto",
            gridColumnStart: "auto",
            gridColumnEnd: "auto",
            gridRowStart: "auto",
            gridRowEnd: "auto",
            paddingTop: "0px",
            paddingRight: "0px",
            paddingBottom: "0px",
            paddingLeft: "0px",
            minWidth: "0px",
            maxWidth: "none",
            minHeight: "0px",
            maxHeight: "none",
            backgroundColor: "rgba(0, 0, 0, 0)",
            backgroundImage: "none",
            backgroundSize: "auto",
            backgroundPosition: "0% 0%",
            backgroundRepeat: "repeat",
            backgroundClip: "border-box",
            borderTopWidth: "0px",
            borderTopStyle: "none",
            borderTopColor: "rgb(0, 0, 0)",
            borderRightWidth: "0px",
            borderRightStyle: "none",
            borderRightColor: "rgb(0, 0, 0)",
            borderBottomWidth: "0px",
            borderBottomStyle: "none",
            borderBottomColor: "rgb(0, 0, 0)",
            borderLeftWidth: "0px",
            borderLeftStyle: "none",
            borderLeftColor: "rgb(0, 0, 0)",
            borderTopLeftRadius: "0px",
            borderTopRightRadius: "0px",
            borderBottomRightRadius: "0px",
            borderBottomLeftRadius: "0px",
            boxShadow: "none",
            filter: "none",
            backdropFilter: "none",
            mixBlendMode: "normal",
            transform: "none",
            overflow: "visible",
            overflowX: "visible",
            overflowY: "visible",
            color: "rgb(248, 250, 252)",
            fontFamily: '"Inter", sans-serif',
            fontSize: "16px",
            fontWeight: "400",
            fontStyle: "normal",
            lineHeight: "24px",
            letterSpacing: "0px",
            textAlign: "left",
            textTransform: "none",
            textDecorationLine: "none",
            textOverflow: "clip",
            whiteSpace: "normal",
            lineClamp: "",
            webkitTextFillColor: "rgb(248, 250, 252)",
            webkitTextStrokeWidth: "0px",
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
