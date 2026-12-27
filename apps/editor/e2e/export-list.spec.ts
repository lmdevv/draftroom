import { buffer } from "node:stream/consumers";
import { expect, test, type Download, type Page } from "@playwright/test";
import { Effect, Redacted } from "effect";
import {
  defaultShaderFill,
  fromSheet,
  LayerId,
  newLayer,
  readDesign,
  writeDesign,
  type DesignFile,
  type Layer,
  type Sheet,
} from "@draftroom/core";
import { startCollabServer, type CollabServer } from "@draftroom/server";
import { createE2eDb } from "./collab-fixture.ts";

const hero = {
  ...newLayer(LayerId.make("hero"), "Frame", { x: 0, y: 0, width: 160, height: 80 }),
  name: "Hero/Banner",
  fill: "#183653",
};

const icon = {
  ...newLayer(LayerId.make("icon"), "Rectangle", { x: 200, y: 0, width: 64, height: 64 }),
  name: "Icon",
  fill: "#fdac53",
};

const badge = {
  ...newLayer(LayerId.make("badge"), "Rectangle", { x: 300, y: 0, width: 120, height: 60 }),
  name: "Badge",
  fill: "#0f9d7a",
};

const doc: Sheet = { version: 1, name: "Export list", layers: [hero, icon, badge] };

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const status = (page: Page) => page.locator("output.status");

async function openSheet(page: Page, sheet: Sheet = doc, url = "/") {
  await page.goto(url);
  await field(page, "Open file").setInputFiles({
    name: "exports.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await expect(button(page, sheet.layers[0]?.name ?? "")).toBeVisible();
}

async function savedLayers(page: Page): Promise<readonly Layer[]> {
  const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (raw === null) throw new Error("Missing saved document");

  return (await Effect.runPromise(readDesign(raw))).pages[0].layers;
}

async function collectDownloads(
  page: Page,
  count: number,
  trigger: () => Promise<void>,
): Promise<readonly { readonly name: string; readonly bytes: Buffer }[]> {
  const pending: Download[] = [];

  const handler = (download: Download) => {
    pending.push(download);
  };

  page.on("download", handler);

  try {
    await trigger();
    await expect.poll(() => pending.length, { timeout: 15_000 }).toBe(count);

    return await Promise.all(
      pending.map(async (item) => ({
        name: item.suggestedFilename(),
        bytes: await buffer(await item.createReadStream()),
      })),
    );
  } finally {
    page.off("download", handler);
  }
}

test("adds rows at the top, edits presets and settings, reorders, undoes, duplicates, and reloads", async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openSheet(page);
  await button(page, "Hero/Banner").click();

  const add = button(page, "Add export");
  await add.click();
  await add.click();
  await add.click();
  await add.click();

  // Frame progression inserts at top: 3x, 3x, 2x, 1x.
  await expect(field(page, "Export 1 size")).toHaveValue("3x");
  await expect(field(page, "Export 2 size")).toHaveValue("3x");
  await expect(field(page, "Export 3 size")).toHaveValue("2x");
  await expect(field(page, "Export 4 size")).toHaveValue("1x");

  // 2x row has auto-filled @2x suffix and sRGB color space; 1x row has empty suffix with "No suffix".
  await button(page, "Export 3 settings").click();
  await expect(field(page, "Export 3 suffix")).toHaveValue("@2x");
  await expect(field(page, "Export 3 suffix")).toHaveAttribute("placeholder", "No suffix");
  await expect(field(page, "Export 3 color space")).toHaveValue("srgb");

  // Capture a visual screenshot of the Export panel with rows and expanded settings.
  const exportSection = page.getByRole("region", { name: "Export" });
  await exportSection.scrollIntoViewIfNeeded();
  await exportSection.screenshot({ path: info.outputPath("export-list-panel.png") });

  await button(page, "Export 4 settings").click();
  await expect(field(page, "Export 4 suffix")).toHaveValue("");
  await expect(field(page, "Export 4 suffix")).toHaveAttribute("placeholder", "No suffix");

  // Change top row to PDF (auto @3x suffix clears) and second row via preset menu and custom typed input.
  await field(page, "Export 1 format").selectOption("pdf");
  await expect(field(page, "Export 1 size")).toHaveCount(0);
  await button(page, "Export 1 settings").click();
  await expect(field(page, "Export 1 suffix")).toHaveValue("");
  await expect(field(page, "Export 1 PDF quality")).toHaveValue("high");

  await button(page, "Export 2 size presets").click();
  await page.getByRole("menuitemradio", { name: "512w", exact: true }).click();
  await expect(field(page, "Export 2 size")).toHaveValue("512w");

  const size2 = field(page, "Export 2 size");
  await size2.fill("1.5x");
  await size2.press("Enter");
  await expect(size2).toHaveValue("1.5x");

  await button(page, "Export 2 settings").click();
  const suffix2 = field(page, "Export 2 suffix");
  await suffix2.fill("-retina");
  await suffix2.press("Enter");
  await field(page, "Export 2 color space").selectOption("display-p3");
  await expect(field(page, "Export 2 color space")).toHaveValue("display-p3");

  // Keyboard reorder moves row 1 below row 2 in a single undo step.
  await button(page, "Reorder export 1").focus();
  await page.keyboard.press("ArrowDown");
  await expect(field(page, "Export 1 format")).toHaveValue("png");
  await expect(field(page, "Export 2 format")).toHaveValue("pdf");

  await button(page, "Undo").click();
  await expect(field(page, "Export 1 format")).toHaveValue("pdf");
  await expect(field(page, "Export 2 format")).toHaveValue("png");

  await button(page, "Redo").click();
  await expect(field(page, "Export 1 format")).toHaveValue("png");
  await expect(field(page, "Export 2 format")).toHaveValue("pdf");

  // Removing a row is one undo step.
  await button(page, "Remove export 4").click();
  await expect(field(page, "Export 4 format")).toHaveCount(0);
  await button(page, "Undo").click();
  await expect(field(page, "Export 4 format")).toHaveValue("png");

  // Small non-Frame rectangle starts at 2x, then 3x.
  await button(page, "Icon").click();
  await add.click();
  await expect(field(page, "Export 1 size")).toHaveValue("2x");
  await button(page, "Export 1 settings").click();
  await expect(field(page, "Export 1 suffix")).toHaveValue("@2x");
  await add.click();
  await expect(field(page, "Export 1 size")).toHaveValue("3x");
  await expect(field(page, "Export 2 size")).toHaveValue("2x");

  // Duplicate and copy/paste keep saved exports.
  await button(page, "Icon").click();
  await page.keyboard.press("Control+d");
  await expect(field(page, "Export 1 size")).toHaveValue("3x");
  await expect(field(page, "Export 2 size")).toHaveValue("2x");

  await page.keyboard.press("Control+c");
  await page.keyboard.press("Control+v");
  await expect(field(page, "Export 1 size")).toHaveValue("3x");
  await expect(field(page, "Export 2 size")).toHaveValue("2x");

  // Save and reload preserve rows.
  await page.reload();
  await button(page, "Hero/Banner").click();
  await expect(field(page, "Export 1 size")).toHaveValue("1.5x");
  await expect(field(page, "Export 2 format")).toHaveValue("pdf");
  await expect(field(page, "Export 3 size")).toHaveValue("2x");
  await expect(field(page, "Export 4 size")).toHaveValue("1x");
});

test("exports all saved rows with sanitized deduplicated names, supports Shift+Cmd+E, and continues past a failing row", async ({
  page,
}) => {
  const populated: Sheet = {
    version: 1,
    name: "Batch",
    layers: [
      {
        ...hero,
        exports: [
          { format: "png", size: { kind: "scale", value: 1 }, colorSpace: "srgb" },
          {
            format: "png",
            size: { kind: "scale", value: 2 },
            suffix: "@2x",
            colorSpace: "srgb",
          },
          {
            format: "png",
            size: { kind: "scale", value: 2 },
            suffix: "@2x",
            colorSpace: "srgb",
          },
          { format: "jpeg", size: { kind: "width", pixels: 320 }, suffix: "-wide" },
          { format: "pdf", quality: "high" },
        ],
      },
    ],
  };

  await openSheet(page, populated);
  await button(page, "Hero/Banner").click();

  const fromButton = await collectDownloads(page, 5, () => button(page, "Export").click());

  expect(fromButton.map((item) => item.name)).toEqual([
    "Hero-Banner.png",
    "Hero-Banner@2x.png",
    "Hero-Banner@2x-2.png",
    "Hero-Banner-wide.jpg",
    "Hero-Banner.pdf",
  ]);

  expect([fromButton[0]?.bytes.readUInt32BE(16), fromButton[0]?.bytes.readUInt32BE(20)]).toEqual([
    160, 80,
  ]);
  expect([fromButton[1]?.bytes.readUInt32BE(16), fromButton[1]?.bytes.readUInt32BE(20)]).toEqual([
    320, 160,
  ]);
  expect(Array.from(fromButton[3]?.bytes.subarray(0, 3) ?? [])).toEqual([255, 216, 255]);
  expect(fromButton[4]?.bytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");
  await expect(status(page)).toHaveText("Exported 5 files");

  // Shift+Command+E exports all saved rows too.
  const fromShortcut = await collectDownloads(page, 5, () =>
    page.keyboard.press("Control+Shift+e"),
  );

  expect(fromShortcut.map((item) => item.name)).toEqual([
    "Hero-Banner.png",
    "Hero-Banner@2x.png",
    "Hero-Banner@2x-2.png",
    "Hero-Banner-wide.jpg",
    "Hero-Banner.pdf",
  ]);

  // Quick export remains reachable without altering saved rows.
  await page.locator("details.export-quick > summary").click();
  await field(page, "Export format").selectOption("svg");
  const quickFiles = await collectDownloads(page, 1, () => button(page, "Download SVG").click());
  expect(quickFiles[0]?.name).toBe("Hero-Banner.svg");

  // Partial failure: one oversized row fails while valid rows still download and the status names it.
  const partialSheet: Sheet = {
    version: 1,
    name: "Partial",
    layers: [
      {
        ...hero,
        exports: [
          { format: "png", size: { kind: "width", pixels: 30000 }, suffix: "-huge" },
          { format: "png", size: { kind: "scale", value: 1 }, colorSpace: "srgb" },
        ],
      },
    ],
  };

  await openSheet(page, partialSheet);
  await button(page, "Hero/Banner").click();

  const partialFiles = await collectDownloads(page, 1, () =>
    page.keyboard.press("Control+Shift+e"),
  );

  expect(partialFiles.map((item) => item.name)).toEqual(["Hero-Banner.png"]);
  await expect(status(page)).toContainText("Exported 1 of 2 files.");
  await expect(status(page)).toContainText("Hero-Banner-huge.png");
  await expect(status(page)).toContainText("Image too large");
});

test("multi-select edits common rows in one undo step, shows Mixed otherwise, and exports all selected rows", async ({
  page,
}) => {
  const sharedRows = [
    { format: "png", size: { kind: "scale", value: 1 }, colorSpace: "srgb" },
    { format: "png", size: { kind: "scale", value: 2 }, suffix: "@2x", colorSpace: "srgb" },
  ] as const;

  await openSheet(page, {
    version: 1,
    name: "Multi",
    layers: [
      { ...icon, exports: [...sharedRows] },
      { ...badge, exports: [...sharedRows] },
    ],
  });

  await button(page, "Icon").click();
  await button(page, "Badge").click({ modifiers: ["ControlOrMeta"] });

  // Common rows are shown directly and edited together in one undo step.
  await expect(field(page, "Export 1 format")).toHaveValue("png");
  await field(page, "Export 1 format").selectOption("webp");

  const afterEdit = await savedLayers(page);
  expect(afterEdit[0]?.exports?.[0]?.format).toBe("webp");
  expect(afterEdit[1]?.exports?.[0]?.format).toBe("webp");

  const fourFiles = await collectDownloads(page, 4, () => button(page, "Export").click());
  expect(fourFiles.map((item) => item.name).toSorted()).toEqual([
    "Badge.webp",
    "Badge@2x.png",
    "Icon.webp",
    "Icon@2x.png",
  ]);

  await button(page, "Undo").click();
  const afterUndo = await savedLayers(page);
  expect(afterUndo[0]?.exports?.[0]?.format).toBe("png");
  expect(afterUndo[1]?.exports?.[0]?.format).toBe("png");

  // Make rows differ between Icon and Badge -> Mixed pattern appears, Export still exports all rows.
  await button(page, "Badge").click();
  await button(page, "Remove export 2").click();
  await field(page, "Export 1 format").selectOption("pdf");

  await button(page, "Icon").click();
  await button(page, "Badge").click({ modifiers: ["ControlOrMeta"] });
  await expect(button(page, "Replace mixed exports")).toBeVisible();

  const mixedFiles = await collectDownloads(page, 3, () => button(page, "Export").click());
  expect(mixedFiles.map((item) => item.name).toSorted()).toEqual([
    "Badge.pdf",
    "Icon.png",
    "Icon@2x.png",
  ]);

  await button(page, "Replace mixed exports").click();
  await expect(field(page, "Export 1 size")).toHaveValue("1x");
  await expect(field(page, "Export 2 size")).toHaveValue("2x");
  const afterReplace = await savedLayers(page);
  expect(afterReplace[1]?.exports).toEqual(afterReplace[0]?.exports);
});

test("viewers can inspect and export saved rows in shared rooms, and editor changes sync live", async ({
  browser,
}) => {
  const tmp = await createE2eDb();

  const server: CollabServer = await startCollabServer({
    host: "127.0.0.1",
    port: 0,
    dbPath: tmp.dbPath,
    heartbeatIntervalMs: 2_000,
    peerTimeoutMs: 6_000,
  });

  const ctxAdmin = await browser.newContext({
    permissions: ["clipboard-read", "clipboard-write"],
  });

  const ctxGuest = await browser.newContext();
  const pageAdmin = await ctxAdmin.newPage();
  const pageGuest = await ctxGuest.newPage();

  try {
    const initial: DesignFile = fromSheet({
      version: 1,
      name: "Shared Exports",
      layers: [{ ...icon, name: "Logo" }],
    });

    const encoded = await Effect.runPromise(writeDesign(initial));
    await pageAdmin.goto("/");
    await pageAdmin.evaluate((value) => {
      localStorage.setItem("draftroom.document.v1", value);
    }, encoded);
    await pageAdmin.reload();
    await expect(button(pageAdmin, "Logo")).toBeVisible();

    await pageAdmin.getByTestId("share-button").click();
    const dialog = pageAdmin.getByTestId("share-dialog");
    await dialog.getByLabel("Collaboration server").fill(server.url);
    await dialog.getByLabel("Your name").fill("Alice Admin");
    await dialog.getByLabel("Your email").fill("alice@example.test");

    const adminToken = server.adminToken;

    if (adminToken === null) throw new Error("Expected initial server adminToken");
    await dialog.getByLabel("Server admin credential").fill(Redacted.value(adminToken));
    await dialog.getByRole("radio", { name: /Anyone with the link can access/ }).click();
    await dialog.getByTestId("confirm-upload-share").click();
    await expect(dialog.getByTestId("copy-share-link")).toBeVisible({ timeout: 10_000 });
    await dialog.getByTestId("copy-share-link").click();
    const shareLink = await pageAdmin.evaluate(() => navigator.clipboard.readText());
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(pageAdmin.locator('[data-collab-status="synced"]')).toBeVisible({
      timeout: 10_000,
    });

    await pageGuest.goto(shareLink);
    await expect(pageGuest.locator('[data-collab-status="synced"]')).toBeVisible({
      timeout: 10_000,
    });
    await expect(pageGuest.locator('.viewer-bar[data-viewer-mode="true"]')).toBeVisible();

    // Admin adds two export rows to Logo; they sync live to the viewer.
    await button(pageAdmin, "Logo").click();
    await button(pageAdmin, "Add export").click();
    await button(pageAdmin, "Add export").click();

    await button(pageGuest, "Logo").click();
    await expect(field(pageGuest, "Export 1 size")).toHaveValue("3x", { timeout: 10_000 });
    await expect(field(pageGuest, "Export 2 size")).toHaveValue("2x");

    // Viewer cannot edit rows (no Add, no Remove, no Reorder, inputs disabled).
    await expect(button(pageGuest, "Add export")).toHaveCount(0);
    await expect(button(pageGuest, "Remove export 1")).toHaveCount(0);
    await expect(button(pageGuest, "Reorder export 1")).toHaveCount(0);
    await expect(field(pageGuest, "Export 1 size")).toBeDisabled();
    await expect(field(pageGuest, "Export 1 format")).toBeDisabled();

    // Viewer CAN inspect row settings and export all rows via button or Shift+Command+E.
    await button(pageGuest, "Export 1 settings").click();
    await expect(field(pageGuest, "Export 1 suffix")).toHaveValue("@3x");
    await expect(field(pageGuest, "Export 1 suffix")).toBeDisabled();

    const viewerFiles = await collectDownloads(pageGuest, 2, () =>
      pageGuest.keyboard.press("Control+Shift+e"),
    );

    expect(viewerFiles.map((item) => item.name)).toEqual(["Logo@3x.png", "Logo@2x.png"]);
  } finally {
    await ctxGuest.close();
    await ctxAdmin.close();
    await server.close();
    await tmp.remove();
  }
});

test("suffix and size fields drop typing on Escape and save it once on Enter", async ({ page }) => {
  await openSheet(page, {
    ...doc,
    layers: [{ ...hero, exports: [{ format: "png", size: { kind: "scale", value: 1 } }] }],
  });
  await button(page, "Hero/Banner").click();
  await button(page, "Export 1 settings").click();
  const suffix = field(page, "Export 1 suffix");
  const size = field(page, "Export 1 size");

  await suffix.fill("-escaped");
  await suffix.press("Escape");
  await expect(suffix).toHaveValue("");
  await size.fill("4x");
  await size.press("Escape");
  await expect(size).toHaveValue("1x");
  await expect(suffix).toHaveValue("");

  await suffix.fill("-first");
  await suffix.press("Enter");
  await suffix.fill("-second");
  await suffix.press("Enter");
  await expect(suffix).toHaveValue("-second");
  await button(page, "Undo").click();
  await button(page, "Hero/Banner").click();

  if (!(await suffix.isVisible())) await button(page, "Export 1 settings").click();
  await expect(suffix).toHaveValue("-first");

  // A preset picked with the arrow keys wins over what was typed before.
  await size.fill("4");
  await size.press("ArrowDown");
  const preset = await page.locator('.export-size-menu [data-active="true"]').innerText();
  expect(preset).not.toBe("4x");
  await size.press("Enter");
  await expect(size).toHaveValue(preset);
  expect((await savedLayers(page))[0]?.exports).toMatchObject([
    { size: { kind: "scale", value: Number.parseFloat(preset) } },
  ]);
});

test("a suffix being typed stays with its row when someone else removes another", async ({
  page,
  browser,
}) => {
  const tmp = await createE2eDb();
  const server = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath: tmp.dbPath });
  const peer = await browser.newPage();

  try {
    const room = await server.createRoom({
      design: fromSheet({
        version: 1,
        name: "Rows",
        layers: [
          {
            ...icon,
            exports: [
              { format: "png", size: { kind: "scale", value: 1 } },
              { format: "pdf" },
              { format: "svg" },
            ],
          },
        ],
      }),
    });

    const url = (name: string) =>
      "/#" +
      new URLSearchParams({
        room: room.roomId,
        token: Redacted.value(room.editorToken),
        server: server.wsUrl,
        name,
        color: "#6346ed",
      }).toString();

    await Promise.all([page.goto(url("Alice")), peer.goto(url("Bob"))]);

    await Promise.all(
      [page, peer].map(async (client) => {
        await expect(client.locator('[data-collab-status="synced"]')).toBeVisible();
        await button(client, "Icon").click();
      }),
    );

    // Bob types on the PDF row. Alice removes the PNG row above it.
    await button(peer, "Export 2 settings").click();
    await field(peer, "Export 2 suffix").fill("-print");
    await button(page, "Remove export 1").click();
    await expect(field(peer, "Export 1 format")).toHaveValue("pdf");
    const moved = field(peer, "Export 1 suffix");
    await expect(moved).toHaveValue("-print");

    // Alice removes that row too, so there is nothing left to save the text on.
    await moved.evaluate((input) => {
      if (input !== document.activeElement) throw new Error("Lost the focus");
    });
    await button(page, "Remove export 1").click();
    await expect(field(peer, "Export 1 format")).toHaveValue("svg");
    await expect(field(peer, "Export 1 suffix")).toHaveCount(0);
    await peer.keyboard.press("Enter");
    await button(peer, "Export 1 settings").click();
    await expect(field(peer, "Export 1 suffix")).toHaveValue("");
  } finally {
    await peer.close();
    await server.close();
    await tmp.remove();
  }
});

test("the first saved row leaves a running video export alone", async ({ page }) => {
  await openSheet(page, {
    ...doc,
    layers: [{ ...icon, fill: { ...defaultShaderFill("mesh-gradient"), speed: 1 } }],
  });
  await button(page, "Icon").click();
  await field(page, "Export format").selectOption("mp4");
  await field(page, "Video duration").fill("2");
  await field(page, "Video duration").press("Enter");
  const finished = page.waitForEvent("download");
  await button(page, "Download MP4").click();
  await expect(button(page, "Cancel video export")).toBeVisible();
  await button(page, "Add export").click();
  await expect(field(page, "Export 1 format")).toBeVisible();
  await expect(button(page, "Cancel video export")).toBeVisible();
  expect((await finished).suggestedFilename()).toBe("Icon.mp4");
});

test("the export shortcut works from the panel, runs one batch at a time and names skipped layers", async ({
  page,
}) => {
  const row = { format: "svg" } as const;

  const child = {
    ...badge,
    id: LayerId.make("child"),
    name: "Child",
    x: 10,
    y: 10,
    parent: hero.id,
    exports: [row],
  };

  await openSheet(page, {
    ...doc,
    layers: [{ ...hero, name: "Hero", exports: [row, { format: "html" }] }, child, icon],
  });
  await button(page, "Hero").click();

  // The format menu still has the focus.
  await field(page, "Export 2 format").selectOption("css");
  await field(page, "Export 2 format").focus();

  // Both presses arrive in one task, so the first batch cannot finish before the second press.
  const files = await collectDownloads(page, 2, () =>
    field(page, "Export 2 format").evaluate((menu) => {
      const press = () =>
        menu.dispatchEvent(
          new KeyboardEvent("keydown", {
            code: "KeyE",
            key: "E",
            ctrlKey: true,
            shiftKey: true,
            bubbles: true,
            cancelable: true,
          }),
        );

      press();
      press();
    }),
  );

  expect(files.map((file) => file.name)).toEqual(["Hero.svg", "Hero.css"]);
  await expect(status(page)).toHaveText("Exported 2 files");

  await button(page, "Child").click();
  await button(page, "Icon").click({ modifiers: ["ControlOrMeta"] });

  const mixed = await collectDownloads(page, 1, () => page.keyboard.press("Control+Shift+e"));
  expect(mixed.map((file) => file.name)).toEqual(["Child.svg"]);
  await expect(status(page)).toHaveText("Downloaded Child.svg · Icon has no saved exports.");
});
