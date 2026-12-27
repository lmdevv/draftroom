import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { LayerId, newLayer } from "@draftroom/core";
import { startCollabServer, type CollabServer } from "@draftroom/server";
import { createE2eDb } from "./collab-fixture.ts";
import { readAdminToken } from "./desktop-collab-fixture.ts";
import { launchDesktop } from "./electron-launch.ts";
import { button } from "./mcp-client.ts";

const testEntry = resolve(import.meta.dirname, "../../desktop/dist/test-entry.mjs");

async function waitForPageMatching(
  electronApp: ElectronApplication,
  predicate: (page: Page) => boolean,
): Promise<Page> {
  let found: Page | undefined;

  await expect
    .poll(() => {
      found = electronApp.windows().find(predicate);

      return found !== undefined;
    })
    .toBe(true);

  if (found === undefined) throw new Error("Expected matching Electron page");

  return found;
}

test("Cmd/Ctrl+L copies the file or shared room link in desktop without hijacking unsaved files", async () => {
  const info = test.info();
  const profile = info.outputPath("profile");
  await mkdir(profile, { recursive: true });

  const file = info.outputPath("Harbor.draftroom");

  await writeFile(
    file,
    JSON.stringify({
      version: 1,
      name: "Harbor",
      layers: [
        {
          ...newLayer(LayerId.make("frame"), "Frame", { x: 0, y: 0, width: 240, height: 140 }),
          name: "Frame",
          fill: "#163744",
        },
      ],
    }),
  );

  const db = await createE2eDb();
  let server: CollabServer | undefined;
  let electronApp: ElectronApplication | undefined;

  try {
    server = await startCollabServer({
      host: "127.0.0.1",
      port: 0,
      dbPath: db.dbPath,
    });
    electronApp = await launchDesktop({ profileDir: profile, entry: testEntry });

    const page = await waitForPageMatching(electronApp, (win) => win.url().includes("?tab="));
    const status = page.locator("output.status");

    await expect(page.getByLabel("Draftroom menu")).toBeEnabled();
    await electronApp.evaluate(({ clipboard }) => clipboard.writeText("unchanged"));

    // Unsaved file reports that it must be saved first and leaves clipboard intact.
    await page.keyboard.press("Control+l");
    await expect(status).toHaveText("Save this file first to copy a link.");
    expect(await electronApp.evaluate(({ clipboard }) => clipboard.readText())).toBe("unchanged");

    // Saved disk file copies its exact file:// URL via Control+L.
    await electronApp.evaluate((_electron, nextPath) => {
      globalThis.draftroomTestHarness?.queueOpen(nextPath);
    }, file);
    await button(page, "Open document").click();
    await expect(page.getByLabel("Document name")).toHaveValue("Harbor");

    await page.keyboard.press("Control+l");
    await expect(status).toHaveText("Copied file link");
    expect(await electronApp.evaluate(({ clipboard }) => clipboard.readText())).toBe(
      pathToFileURL(file).href,
    );

    // Upload to a collaborative room and verify Control+L copies the token-free draftroom:// room link.
    await page.getByTestId("share-button").click();
    const shareDialog = page.getByTestId("share-dialog");
    await expect(shareDialog).toBeVisible();
    await shareDialog.getByLabel("Collaboration server").fill(server.url);
    await shareDialog.getByLabel("Your name").fill("Ada");
    await shareDialog.getByLabel("Your email").fill("ada@example.test");
    await shareDialog.getByLabel("Server admin credential").fill(readAdminToken(server));
    await shareDialog.getByRole("radio", { name: /Anyone with the link can access/ }).click();

    await electronApp.evaluate(() => {
      globalThis.draftroomTestHarness?.queueConfirm(true);
    });
    const reloaded = page.waitForEvent("load");
    await shareDialog.getByTestId("confirm-upload-share").click();
    await reloaded;

    await expect(page.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 15_000 });
    await page.keyboard.press("Escape");

    await electronApp.evaluate(({ clipboard }) => clipboard.writeText(""));
    await page.keyboard.press("Control+l");
    await expect(status).toContainText("Copied link");

    const roomLink = await electronApp.evaluate(({ clipboard }) => clipboard.readText());
    expect(roomLink).toMatch(/^draftroom:\/\/open#room=/);
    expect(roomLink).toContain("server=");
    expect(roomLink).not.toContain("token=");
  } finally {
    await electronApp?.close();
    await server?.close();
    await db.remove();
  }
});
