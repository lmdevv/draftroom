import { resolve } from "node:path";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { LayerId, newLayer, readDesign } from "@draftroom/core";
import { startCollabServer } from "@draftroom/server";
import { Effect, Redacted } from "effect";
import { makeDir, writeFixture } from "../../desktop/src/host-fixture.ts";
import { createE2eDb } from "./collab-fixture.ts";
import { launchDesktop } from "./electron-launch.ts";
import { button } from "./mcp-client.ts";
import { menuItem, pick } from "./menu.ts";

const testEntry = resolve(import.meta.dirname, "../../desktop/dist/test-entry.mjs");

function artboard(name: string, x: number, fill: string) {
  return {
    ...newLayer(LayerId.make(name), "Frame", { x, y: 0, width: 320, height: 200 }),
    name,
    fill,
  };
}

async function firstEditorPage(electronApp: ElectronApplication): Promise<Page> {
  let found: Page | undefined;

  await expect
    .poll(() => {
      found = electronApp
        .windows()
        .find((page) => !page.isClosed() && page.url().includes("?tab="));

      return found !== undefined;
    })
    .toBe(true);

  if (found === undefined) throw new Error("Expected matching Electron editor page");

  return found;
}

test("desktop artboard context menu sets the file thumbnail in the dashboard and preserves it", async () => {
  const info = test.info();
  const profile = info.outputPath("profile");
  await makeDir(profile);

  const docFile = info.outputPath("Harbor Book.draftroom");

  await writeFixture(
    docFile,
    JSON.stringify({
      version: 1,
      name: "Harbor Book",
      layers: [artboard("Bay", 0, "#145061"), artboard("Pier", 360, "#f7ba70")],
    }),
  );

  const app = await launchDesktop({
    profileDir: profile,
    entry: testEntry,
    extraArgs: [docFile],
  });

  try {
    const page = await firstEditorPage(app);
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(1484, 1066);
    });

    await expect(button(page, "Pier")).toBeVisible({ timeout: 20_000 });
    await page.locator('[data-artboard="Pier"]').click({ button: "right" });
    await expect(menuItem(page, "Set as file thumbnail")).toBeVisible();
    await pick(page, "Set as file thumbnail");

    await page.keyboard.press("Control+Shift+d");
    const coverSelect = page.getByLabel("Cover for Harbor Book", { exact: true });
    await expect(coverSelect).toHaveValue("Pier");

    const preview = button(page, "Open Harbor Book");
    await expect(preview.locator('[data-name="Pier"]')).toHaveCSS(
      "background-color",
      "rgb(247, 186, 112)",
    );

    await page.screenshot({ path: info.outputPath("p9-desktop-thumbnail.png") });

    // Switching to a new file in the desktop dashboard preserves Harbor Book's chosen cover.
    await button(page, "New file").click();
    await expect(page.getByRole("dialog", { name: "Personal files" })).toHaveCount(0);
    await page.keyboard.press("Control+Shift+d");
    await expect(page.getByLabel("Cover for Harbor Book", { exact: true })).toHaveValue("Pier");
    await expect(button(page, "Open Harbor Book").locator('[data-name="Pier"]')).toHaveCSS(
      "background-color",
      "rgb(247, 186, 112)",
    );
  } finally {
    await app.evaluate(() => {
      globalThis.draftroomTestHarness?.queueUnsavedClose("discard");
    });
    await app.close();
  }
});

test("shared rooms omit Set as file thumbnail from the artboard context menu", async ({ page }) => {
  const tmp = await createE2eDb();
  const server = await startCollabServer({ dbPath: tmp.dbPath, host: "127.0.0.1", port: 0 });

  try {
    const doc = JSON.stringify({
      version: 1,
      name: "Shared Harbor",
      layers: [artboard("Bay", 0, "#145061"), artboard("Pier", 360, "#f7ba70")],
    });

    const room = await server.createRoom({ design: Effect.runSync(readDesign(doc)) });

    await page.goto(
      "/#" +
        new URLSearchParams({
          room: room.roomId,
          token: Redacted.value(room.editorToken),
          server: server.wsUrl,
          name: "Alice",
          color: "#6346ed",
        }).toString(),
    );
    await expect(page.locator('[data-collab-status="synced"]')).toBeVisible();
    await expect(button(page, "Pier")).toBeVisible();

    await page.locator('[data-artboard="Pier"]').click({ button: "right" });
    await expect(menuItem(page, "Rename")).toBeVisible();
    await expect(menuItem(page, "Set as file thumbnail")).toHaveCount(0);
  } finally {
    await page.close();
    await server.close();
    await tmp.remove();
  }
});
