import { createServer } from "node:http";
import { resolve } from "node:path";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { Predicate } from "effect";
import { readText } from "../../desktop/src/disk.ts";
import { makeDir, removeTree, writeFixture } from "../../desktop/src/host-fixture.ts";
import { buildFigmaClipboardHtml } from "../src/figma-kiwi-fixture.ts";
import { launchDesktop } from "./electron-launch.ts";
import { button } from "./mcp-client.ts";

const testEntry = resolve(import.meta.dirname, "../../desktop/dist/test-entry.mjs");

const samplePngBase64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const kiwiDoc = {
  guid: { sessionID: 0, localID: 0 },
  type: "DOCUMENT",
  name: "Doc",
};

const kiwiPage = {
  guid: { sessionID: 0, localID: 1 },
  parentIndex: { guid: kiwiDoc.guid, position: "!" },
  type: "CANVAS",
  name: "Page 1",
};

const kiwiIdentity = { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 };

const figmaImageClipboard = buildFigmaClipboardHtml({
  meta: { fileKey: "DesktopPhotoKey", pasteID: 7, dataType: "scene" },
  message: {
    type: "NODE_CHANGES",
    nodeChanges: [
      kiwiDoc,
      kiwiPage,
      {
        guid: { sessionID: 40, localID: 1 },
        parentIndex: { guid: kiwiPage.guid, position: "!" },
        type: "RECTANGLE",
        name: "Keyring Photo",
        size: { x: 180, y: 120 },
        transform: kiwiIdentity,
        fillPaints: [
          {
            type: "IMAGE",
            image: { hash: new Uint8Array([0xaa, 0xbb, 0xcc, 0xdd]) },
            imageScaleMode: "FIT",
            visible: true,
            opacity: 1,
          },
        ],
      },
    ],
  },
});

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

async function pasteFigma(page: Page) {
  await page.evaluate((html) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/html", html);
    const event = new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true });
    document.dispatchEvent(event);
  }, figmaImageClipboard);
}

test("desktop remembers Figma token in protected storage only when ticked, reuses it across restart, and removes it", async () => {
  const info = test.info();
  const profile = info.outputPath("profile");
  await makeDir(profile);

  const fakeToken = "figd_fake_desktop_remember_999";
  const seenTokens: (string | null)[] = [];

  const fakeFigma = createServer((req, res) => {
    seenTokens.push(
      Predicate.isString(req.headers["x-figma-token"]) ? req.headers["x-figma-token"] : null,
    );

    if (
      req.url === "/v1/files/DesktopPhotoKey/images" &&
      req.headers["x-figma-token"] === fakeToken
    ) {
      res.writeHead(200, { "Content-Type": "application/json" }).end(
        JSON.stringify({
          error: false,
          status: 200,
          meta: {
            images: {
              aabbccdd: "https://figma-images.example.test/assets/keyring-photo.png",
            },
          },
        }),
      );

      return;
    }

    res.writeHead(403, { "Content-Type": "application/json" }).end('{"err":"Forbidden"}');
  });

  await new Promise<void>((done) => fakeFigma.listen(0, "127.0.0.1", () => done()));
  const addr = fakeFigma.address();

  if (addr === null || Predicate.isString(addr)) throw new Error("Missing fake Figma port");
  const figmaBaseUrl = "http://127.0.0.1:" + String(addr.port);

  try {
    // 1) First launch with protected storage available: checkbox is unchecked by default, opting in saves encrypted token.
    const app1 = await launchDesktop({
      profileDir: profile,
      entry: testEntry,
      extraEnv: {
        DRAFTROOM_TEST_KEYRING: "1",
        DRAFTROOM_TEST_FIGMA_URL: figmaBaseUrl,
      },
    });

    try {
      const page = await firstEditorPage(app1);
      await app1.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0]?.setContentSize(1484, 1066);
      });

      await page.route("**/api/fetch-image", async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "image/png",
          body: Buffer.from(samplePngBase64, "base64"),
        });
      });

      await expect(page.getByLabel("Document name")).toBeVisible({ timeout: 20_000 });
      await pasteFigma(page);
      await expect(button(page, "Fetch Figma images")).toBeVisible();
      await button(page, "Fetch Figma images").click();

      const rememberBox = page.getByRole("checkbox", { name: "Remember token in system keyring" });
      await expect(rememberBox).toBeVisible();
      await expect(rememberBox).not.toBeChecked();

      await page.getByLabel("Figma personal access token", { exact: true }).fill(fakeToken);
      await rememberBox.check();
      await page.screenshot({ path: info.outputPath("p7-desktop-figma-token.png") });

      await button(page, "Fetch images").click();
      await expect(page.locator("output.status")).toHaveText("Fetched 1 Figma image");

      const leaked = await page.evaluate((secret) => {
        const localDump = Object.values(localStorage).join("\n");
        const sessionDump = Object.values(sessionStorage).join("\n");

        return (
          localDump.includes(secret) ||
          sessionDump.includes(secret) ||
          document.documentElement.outerHTML.includes(secret) ||
          window.location.href.includes(secret)
        );
      }, fakeToken);

      expect(leaked).toBe(false);
      expect((await readText(resolve(profile, "window.json"))) ?? "").not.toContain(fakeToken);
      const encryptedFile = await readText(resolve(profile, "figma-token.enc"));
      expect(encryptedFile).not.toBeNull();
      expect(encryptedFile ?? "").not.toContain(fakeToken);
    } finally {
      await app1.evaluate(() => {
        globalThis.draftroomTestHarness?.queueUnsavedClose("discard");
      });
      await app1.close();
    }

    // 2) Second launch on the same profile: fetches without re-entering token, then deletes saved token.
    const app2 = await launchDesktop({
      profileDir: profile,
      entry: testEntry,
      extraEnv: {
        DRAFTROOM_TEST_KEYRING: "1",
        DRAFTROOM_TEST_FIGMA_URL: figmaBaseUrl,
      },
    });

    try {
      const page = await firstEditorPage(app2);
      await page.route("**/api/fetch-image", async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "image/png",
          body: Buffer.from(samplePngBase64, "base64"),
        });
      });

      await expect(page.getByLabel("Document name")).toBeVisible({ timeout: 20_000 });
      await pasteFigma(page);
      await button(page, "Fetch Figma images").click();

      await expect(button(page, "Remove saved token")).toBeVisible();
      await button(page, "Fetch images").click();
      await expect(page.locator("output.status")).toHaveText("Fetched 1 Figma image");
      expect(seenTokens).toEqual([fakeToken, fakeToken]);

      await pasteFigma(page);
      await button(page, "Fetch Figma images").click();
      await expect(button(page, "Remove saved token")).toBeVisible();
      await button(page, "Remove saved token").click();
      await expect(button(page, "Remove saved token")).toHaveCount(0);
      expect(await readText(resolve(profile, "figma-token.enc"))).toBeNull();
    } finally {
      await app2.evaluate(() => {
        globalThis.draftroomTestHarness?.queueUnsavedClose("discard");
      });
      await app2.close();
    }
  } finally {
    await new Promise<void>((done) => fakeFigma.close(() => done()));
  }
});

test("desktop does not offer Remember token when the system has no protected storage", async () => {
  const info = test.info();
  const profile = info.outputPath("profile-no-keyring");
  await makeDir(profile);

  const app = await launchDesktop({
    profileDir: profile,
    entry: testEntry,
    extraEnv: { DRAFTROOM_TEST_KEYRING: "0" },
  });

  try {
    const page = await firstEditorPage(app);
    await expect(page.getByLabel("Document name")).toBeVisible({ timeout: 20_000 });
    await pasteFigma(page);
    await button(page, "Fetch Figma images").click();

    await expect(page.getByLabel("Figma personal access token", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("checkbox", { name: "Remember token in system keyring" }),
    ).toHaveCount(0);
    await expect(button(page, "Remove saved token")).toHaveCount(0);
  } finally {
    await app.evaluate(() => {
      globalThis.draftroomTestHarness?.queueUnsavedClose("discard");
    });
    await app.close();
  }
});

test("desktop keeps showing a saved token that cannot be removed, and tells about a damaged one", async () => {
  const info = test.info();
  const profile = info.outputPath("profile-damaged");
  await makeDir(profile);
  const file = resolve(profile, "figma-token.enc");
  // A folder with something in it can be neither read nor removed like the token file.
  await makeDir(resolve(file, "blocked"));

  const app = await launchDesktop({
    profileDir: profile,
    entry: testEntry,
    extraEnv: { DRAFTROOM_TEST_KEYRING: "1" },
  });

  try {
    const page = await firstEditorPage(app);
    await expect(page.getByLabel("Document name")).toBeVisible({ timeout: 20_000 });
    await pasteFigma(page);
    await button(page, "Fetch Figma images").click();
    const dialog = page.getByRole("dialog", { name: "Fetch Figma images" });
    await expect(dialog).toContainText("The saved token cannot be read.");

    await button(page, "Remove saved token").click();
    await expect(dialog.getByRole("alert")).toContainText("Could not remove the saved token");
    await expect(button(page, "Remove saved token")).toBeVisible();
    await page.screenshot({ path: info.outputPath("figma-token-not-removed.png") });

    await removeTree(file);
    await writeFixture(file, "damaged");
    await button(page, "Remove saved token").click();
    await expect(button(page, "Remove saved token")).toHaveCount(0);
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await expect(dialog).not.toContainText("The saved token cannot be read.");
    expect(await readText(file)).toBeNull();
  } finally {
    await app.evaluate(() => {
      globalThis.draftroomTestHarness?.queueUnsavedClose("discard");
    });
    await app.close();
  }
});
