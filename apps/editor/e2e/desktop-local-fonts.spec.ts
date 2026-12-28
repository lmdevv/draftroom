import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { Schema } from "effect";
import { LayerId, LocalFamily, newLayer, typographyOf } from "@draftroom/core";
import { makeDir, removeTree, writeFixture } from "../../desktop/src/host-fixture.ts";
import {
  buildNamedTtf,
  buildRepoTtcFixture,
  packWoff,
} from "../../desktop/src/ttc-test-fixture.ts";
import { launchDesktop } from "./electron-launch.ts";
import { button } from "./mcp-client.ts";
import { extractPdfText, inspectPdfFonts, writePdfArtifact } from "./pdf-verify.ts";

const testEntry = resolve(import.meta.dirname, "../../desktop/dist/test-entry.mjs");

const decodeFile = Schema.decodeUnknownSync(
  Schema.Struct({
    content: Schema.Tuple([
      Schema.Struct({ resource: Schema.Struct({ blob: Schema.NonEmptyString }) }),
    ]),
  }),
);

async function editorPage(app: ElectronApplication): Promise<Page> {
  const find = () => app.windows().find((page) => !page.isClosed() && page.url().includes("?tab="));

  await expect.poll(() => find() !== undefined, { timeout: 20_000 }).toBe(true);
  const page = find();

  if (page === undefined) throw new Error("No editor page");
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.setContentSize(1484, 1066);
  });

  return page;
}

async function connectMcp(app: ElectronApplication, page: Page) {
  await button(page, "MCP connection").click();
  await page.getByLabel("Allow edits to this file").check();
  await button(page, "Enable editing").click();
  await button(page, "Copy token").click();
  await expect(page.getByText(/token copied/i)).toBeVisible();
  const token = await app.evaluate(({ clipboard }) => clipboard.readText());
  await app.evaluate(({ clipboard }) => clipboard.writeText(""));
  const client = new Client({ name: "desktop-local-fonts-test", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("/mcp", page.url()), {
      requestInit: { headers: { authorization: "Bearer " + token } },
    }),
  );

  return client;
}

/** Start the app with its own font folder and one frame per font, each with a line of text. */
async function openWithFonts(
  files: Readonly<Record<string, Uint8Array>>,
  frames: readonly { readonly id: string; readonly family: string; readonly weight?: number }[],
) {
  const info = test.info();
  const profileDir = info.outputPath("profile");
  const data = info.outputPath("xdg-data");
  const fontDir = resolve(data, "fonts");
  await makeDir(profileDir);
  await makeDir(fontDir);

  await Promise.all(
    Object.entries(files).map(([name, bytes]) => writeFixture(resolve(fontDir, name), bytes)),
  );

  const layers = frames.flatMap(({ id, family, weight = 400 }, index) => {
    const at = { x: 40, y: 40 + index * 200, width: 480, height: 160 };
    const board = { ...newLayer(LayerId.make(id), "Frame", at), name: id, fill: "#ffffff" };
    const place = { x: 24, y: 40, width: 420, height: 60 };
    const text = newLayer(LayerId.make(id + "-text"), "Text", place);

    return [
      { ...board, componentId: "component-" + id },
      {
        ...text,
        parent: board.id,
        name: id + " text",
        text: "Harbor " + String(index),
        fontSize: 32,
        typography: { ...typographyOf(text), weight, family: LocalFamily.make("local:" + family) },
      },
    ];
  });

  const file = info.outputPath("fonts.draftroom");
  await writeFixture(file, JSON.stringify({ version: 1, name: "Fonts", layers }));

  const app = await launchDesktop({
    profileDir,
    entry: testEntry,
    extraArgs: [file],
    extraEnv: { XDG_DATA_HOME: data },
  });

  return { app, fontDir };
}

async function close(app: ElectronApplication) {
  await app.evaluate(() => {
    globalThis.draftroomTestHarness?.queueUnsavedClose("discard");
  });
  await app.close();
}

const fontReady = (page: Page, family: string) =>
  expect
    .poll(() =>
      page.evaluate(
        (name) =>
          Array.from(document.fonts).some(
            (face) => face.family.includes(name) && face.status === "loaded",
          ),
        "local:" + family,
      ),
    )
    .toBe(true);

test("files contain only the installed faces they use, follow the license and name what is missing", async () => {
  const info = test.info();
  const { ttc } = await buildRepoTtcFixture();

  const { app, fontDir } = await openWithFonts(
    {
      "repo-duo.ttc": ttc,
      "RepoLocked-Regular.ttf": await buildNamedTtf("Repo Locked", 0x0002),
      "RepoGone-Regular.ttf": await buildNamedTtf("Repo Gone"),
    },
    [
      { id: "open", family: "Repo Duo" },
      { id: "locked", family: "Repo Locked" },
      { id: "gone", family: "Repo Gone" },
    ],
  );

  try {
    const page = await editorPage(app);
    await expect(button(page, "open")).toBeVisible({ timeout: 20_000 });
    await Promise.all(
      ["Repo Duo", "Repo Locked", "Repo Gone"].map((family) => fontReady(page, family)),
    );
    await expect(page.getByText(/Missing font/)).toHaveCount(0);
    const client = await connectMcp(app, page);

    const call = (name: string, nodeId: string, format?: string) =>
      client.callTool({ name, arguments: format === undefined ? { nodeId } : { nodeId, format } });

    try {
      // Only the regular face, not the whole family or the collection.
      const open = await call("export", "open", "svg");
      const svg = Buffer.from(decodeFile(open).content[0].resource.blob, "base64").toString();
      expect(svg.match(/@font-face/g)).toHaveLength(1);
      expect(svg).toContain('font-family: "local:Repo Duo"');
      expect(open.structuredContent).toMatchObject({
        exports: [
          {
            embeddedFonts: [
              expect.stringMatching(/^Repo Duo \(\d+ KB, only the characters used\)$/),
            ],
          },
        ],
      });

      const locked = await call("export", "locked", "svg");
      expect(
        Buffer.from(decodeFile(locked).content[0].resource.blob, "base64").toString(),
      ).not.toContain("@font-face");
      expect(locked.structuredContent).toMatchObject({
        exports: [{ missingFonts: ["Repo Locked (its license does not allow embedding)"] }],
      });

      // A picture is only drawn here, so the license does not matter for it.
      const picture = await call("export", "locked", "png");
      expect(picture.isError).toBe(false);
      expect(picture.structuredContent).toMatchObject({ exports: [{ format: "png" }] });
      expect(picture.structuredContent).not.toHaveProperty("exports.0.missingFonts");

      // Code names the font and never holds the file.
      const codes = await Promise.all([call("get_jsx", "open"), call("get_jsx_component", "open")]);

      for (const reply of codes) {
        const code = JSON.stringify(reply);
        expect(code).toContain("Repo Duo");
        expect(code).not.toContain("data:font");
        expect(code.length).toBeLessThan(20_000);
      }

      // The file of a font on screen goes away: the server answers 404, and the export says so.
      await removeTree(resolve(fontDir, "RepoGone-Regular.ttf"));

      const gone = { exports: [{ missingFonts: ["Repo Gone (could not be read)"] }] };
      expect((await call("export", "gone", "png")).structuredContent).toMatchObject(gone);
      expect((await call("export", "gone", "svg")).structuredContent).toMatchObject(gone);
    } finally {
      await client.close();
    }

    await button(page, "open").click();
    await button(page, "Export HTML").click();
    await expect(page.locator("header .status")).toContainText(/fonts included: Repo Duo \(\d+ KB/);
    await page.screenshot({ path: info.outputPath("desktop-local-fonts.png") });
  } finally {
    await close(app);
  }
});

test("damaged and locked compressed fonts are named as missing, and a huge one still prints", async () => {
  const info = test.info();

  const { app } = await openWithFonts(
    {
      "RepoBroken-Regular.ttf": await buildNamedTtf("Repo Broken", 0, (tables) =>
        tables.set("loca", new Uint8Array(40)),
      ),
      "RepoPacked-Regular.woff": packWoff(await buildNamedTtf("Repo Packed", 0x0002)),
      // A table for the Mac keeps the font whole, and makes it larger than what a picture holds.
      "RepoHuge-Regular.ttf": await buildNamedTtf("Repo Huge", 0, (tables) =>
        tables.set("kerx", new Uint8Array(21 * 1024 * 1024)),
      ),
    },
    [
      { id: "broken", family: "Repo Broken" },
      { id: "packed", family: "Repo Packed" },
      { id: "huge", family: "Repo Huge" },
    ],
  );

  try {
    const page = await editorPage(app);
    await expect(button(page, "huge")).toBeVisible({ timeout: 20_000 });
    await Promise.all([fontReady(page, "Repo Packed"), fontReady(page, "Repo Huge")]);
    const client = await connectMcp(app, page);

    const call = (nodeId: string, format: string) =>
      client.callTool({ name: "export", arguments: { nodeId, format } });

    try {
      const damaged = { exports: [{ missingFonts: ["Repo Broken (is damaged)"] }] };
      const broken = await call("broken", "svg");
      expect(broken.structuredContent).toMatchObject(damaged);
      expect(broken.structuredContent).not.toHaveProperty("exports.0.embeddedFonts");
      expect((await call("broken", "png")).structuredContent).toMatchObject(damaged);
      expect((await call("packed", "svg")).structuredContent).toMatchObject({
        exports: [{ missingFonts: ["Repo Packed (its license does not allow embedding)"] }],
      });
      expect((await call("huge", "png")).structuredContent).toMatchObject({
        exports: [{ missingFonts: [expect.stringContaining("too large to include")] }],
      });

      const printed = await call("huge", "pdf");
      expect(printed.structuredContent).not.toHaveProperty("exports.0.missingFonts");
      const path = info.outputPath("huge.pdf");
      await writePdfArtifact(
        path,
        Buffer.from(decodeFile(printed).content[0].resource.blob, "base64"),
      );
      expect(inspectPdfFonts(path)).toContain("RepoHuge");
      expect(extractPdfText(path)).toContain("Harbor 2");
    } finally {
      await client.close();
    }

    await button(page, "broken").click();
    await button(page, "Export HTML").click();
    const status = page.locator("header .status");
    await expect(status).toContainText("missing fonts: Repo Broken (is damaged)");
    await expect(status).not.toContainText("fonts included");
    await page.screenshot({ path: info.outputPath("damaged-font.png") });
  } finally {
    await close(app);
  }
});

test("reloading fonts keeps the fonts of unchanged files, so text does not flash", async () => {
  const { app, fontDir } = await openWithFonts(
    { "RepoStay-Regular.ttf": await buildNamedTtf("Repo Stay") },
    [
      { id: "stay", family: "Repo Stay" },
      { id: "later", family: "Repo Later" },
    ],
  );

  try {
    const page = await editorPage(app);
    await expect(button(page, "stay")).toBeVisible({ timeout: 20_000 });
    await fontReady(page, "Repo Stay");
    await expect(page.getByText("Missing font · Repo Later")).toBeVisible();

    // Watch for any moment in which the font of the first text is not there.
    const watch = await page.evaluateHandle(() => {
      const kept = Array.from(document.fonts).find((face) => face.family.includes("Repo Stay"));
      const seen = { missing: false };

      const check = () => {
        if (kept === undefined || !document.fonts.has(kept)) seen.missing = true;
        requestAnimationFrame(check);
      };

      check();

      return seen;
    });

    const requests: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/fonts/")) requests.push(request.url());
    });
    await writeFixture(
      resolve(fontDir, "RepoLater-Regular.ttf"),
      await buildNamedTtf("Repo Later"),
    );
    await button(page, "Reload fonts").click();
    await fontReady(page, "Repo Later");
    await expect(page.getByText(/Missing font/)).toHaveCount(0);
    expect(await watch.evaluate((seen) => seen.missing)).toBe(false);
    // Only the new font is loaded.
    expect(new Set(requests).size).toBe(1);
  } finally {
    await close(app);
  }
});
