import { resolve } from "node:path";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { LayerId, newLayer, webSnapshotClipboardMarker } from "@draftroom/core";
import { makeDir, writeFixture } from "../../desktop/src/host-fixture.ts";
import { launchDesktop } from "./electron-launch.ts";

const testEntry = resolve(import.meta.dirname, "../../desktop/dist/test-entry.mjs");

const evil = "https://evil.invalid/picture.png";

const properties = [
  "backgroundImage",
  "backgroundColor",
  "maskImage",
  "filter",
  "clipPath",
  "boxShadow",
  "fontFamily",
  "color",
];

const values = [
  `url(${evil})`,
  `u\\72l(${evil})`,
  `image-set("${evil}" 1x)`,
  `red;background:url(${evil})`,
  `var(--x,url(${evil}))`,
];

const drawings = [
  `<image href="${evil}" width="9" height="9"/>`,
  `<rect fill="url(${evil}#a)" width="9" height="9"/>`,
  `<style>@import "${evil}"; rect{mask:url(${evil})}</style><rect width="9" height="9"/>`,
  `<use href="${evil}#a"/>`,
];

const styles = values.flatMap((value) => properties.map((property) => ({ [property]: value })));

const hostile =
  webSnapshotClipboardMarker +
  "1\n" +
  JSON.stringify({
    version: 1,
    mode: "element",
    viewportWidth: 400,
    contentHeight: 400,
    htmlBackgroundColor: `url(${evil})`,
    htmlBackgroundImage: `url(${evil})`,
    omissions: [],
    styles: [{}, ...styles],
    images: [],
    nodes: [
      { kind: "element", tagName: "DIV", parent: -1, style: 0, rect: [0, 0, 400, 400] },
      ...styles.map((_, index) => ({
        kind: "element",
        tagName: "DIV",
        parent: 0,
        style: index + 1,
        rect: [index * 8, 0, 90, 90],
      })),
      ...drawings.map((inner) => ({
        kind: "svg",
        parent: 0,
        style: 0,
        rect: [0, 100, 50, 50],
        markup: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${inner}</svg>`,
      })),
    ],
  });

const slow = `<div style="width:90px;height:90px;color:${"color-mix(in srgb, ".repeat(100)}"><img src="${evil}"></div>`;

const usual = `<div style="width:90px;height:90px"><img src="${evil}" width="40" height="40"></div>`;

async function editorPage(app: ElectronApplication): Promise<Page> {
  const find = () => app.windows().find((page) => !page.isClosed() && page.url().includes("?tab="));

  await expect.poll(() => find() !== undefined, { timeout: 20_000 }).toBe(true);
  const page = find();

  if (page === undefined) throw new Error("No editor page");

  return page;
}

const paste = (page: Page, text: string) =>
  page.evaluate((value) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", value);
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
  }, text);

test("a hostile paste makes the desktop app request nothing", async () => {
  const info = test.info();
  const profileDir = info.outputPath("profile");
  await makeDir(profileDir);
  const file = info.outputPath("Paste.draftroom");
  const place = { x: 0, y: 0, width: 90, height: 90 };
  const first = { ...newLayer(LayerId.make("first"), "Rectangle", place), name: "First" };
  await writeFixture(file, JSON.stringify({ version: 1, name: "Paste", layers: [first] }));
  const app = await launchDesktop({ profileDir, entry: testEntry, extraArgs: [file] });

  try {
    const page = await editorPage(app);
    const layers = page.locator(".camera [data-id]");
    await expect(layers).toHaveCount(1, { timeout: 20_000 });
    const requests: string[] = [];
    // The app itself fetches pictures of pasted markup when the editor asks it on this path.
    page.on("request", (request) => {
      const { host, pathname } = new URL(request.url());

      if (host.includes("evil") || pathname === "/api/fetch-image") requests.push(request.url());
    });

    await paste(page, hostile);
    // Boxes without anything to see are left out, but the drawings arrive.
    await expect.poll(() => layers.count()).toBeGreaterThan(1);
    await expect(page.locator("output.status")).toHaveText(/^Web snapshot omitted external assets/);
    const count = await layers.count();

    await paste(page, slow);
    await expect(page.locator("output.status")).toContainText("too long to read");
    await expect(layers).toHaveCount(count);
    expect(requests).toEqual([]);

    // The same listener sees the request of ordinary markup.
    await paste(page, usual);
    await expect.poll(() => requests.length).toBeGreaterThan(0);
  } finally {
    await app.evaluate(() => {
      globalThis.draftroomTestHarness?.queueUnsavedClose("discard");
    });
    await app.close();
  }
});
