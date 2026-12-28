import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { Schema } from "effect";
import { LayerId, newLayer, typographyOf } from "@draftroom/core";
import { makeDir, writeFixture } from "../../desktop/src/host-fixture.ts";
import { buildRepoTtcFixture } from "../../desktop/src/ttc-test-fixture.ts";
import { launchDesktop } from "./electron-launch.ts";
import { button } from "./mcp-client.ts";
import { decodeMcpPdfResponse } from "./pdf-schema.ts";
import { extractPdfText, inspectPdfFonts } from "./pdf-verify.ts";

const testEntry = resolve(import.meta.dirname, "../../desktop/dist/test-entry.mjs");

const decodeExportHtml = Schema.decodeUnknownSync(
  Schema.Struct({
    content: Schema.Tuple([
      Schema.Struct({
        type: Schema.Literal("resource"),
        resource: Schema.Struct({
          blob: Schema.NonEmptyString,
        }),
      }),
    ]),
  }),
);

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

async function connectMcp(electronApp: ElectronApplication, page: Page) {
  await button(page, "MCP connection").click();
  await page.getByLabel("Allow edits to this file").check();
  await button(page, "Enable editing").click();
  await button(page, "Copy token").click();
  await expect(page.getByText(/token copied/i)).toBeVisible();

  const token = await electronApp.evaluate(({ clipboard }) => clipboard.readText());
  await electronApp.evaluate(({ clipboard }) => clipboard.writeText(""));
  const authorization = "Bearer " + token;
  const client = new Client({ name: "desktop-ttc-test", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("/mcp", page.url()), {
      requestInit: { headers: { authorization } },
    }),
  );

  return client;
}

function readPostScriptNameFromSfnt(sfnt: Uint8Array): string {
  const view = new DataView(sfnt.buffer, sfnt.byteOffset, sfnt.byteLength);
  const numTables = view.getUint16(4, false);

  for (let i = 0; i < numTables; i += 1) {
    const base = 12 + i * 16;

    const tag = String.fromCharCode(
      sfnt[base] ?? 0,
      sfnt[base + 1] ?? 0,
      sfnt[base + 2] ?? 0,
      sfnt[base + 3] ?? 0,
    );

    if (tag !== "name") continue;
    const offset = view.getUint32(base + 8, false);
    const count = view.getUint16(offset + 2, false);
    const strOffset = view.getUint16(offset + 4, false);

    for (let r = 0; r < count; r += 1) {
      const rec = offset + 6 + r * 12;

      if (view.getUint16(rec + 6, false) !== 6) continue;
      const len = view.getUint16(rec + 8, false);
      const start = offset + strOffset + view.getUint16(rec + 10, false);
      const chars: number[] = [];

      for (let p = 0; p + 1 < len; p += 2) {
        chars.push(view.getUint16(start + p, false));
      }

      return String.fromCharCode(...chars);
    }
  }

  return "";
}

test("desktop loads faces from a .ttc collection, skips broken collections, and embeds the exact face in HTML and PDF exports", async () => {
  const info = test.info();
  const profile = info.outputPath("profile");
  const xdgDataHome = info.outputPath("xdg-data");
  const fontDir = resolve(xdgDataHome, "fonts");
  await makeDir(profile);
  await makeDir(fontDir);

  const { ttc } = await buildRepoTtcFixture();
  await writeFixture(resolve(fontDir, "repo-duo.ttc"), ttc);
  await writeFixture(resolve(fontDir, "broken.ttc"), "ttcf\x00\x01\x00\x00corrupt");

  const boardId = LayerId.make("ttc-board");
  const textId = LayerId.make("ttc-text");
  const board = newLayer(boardId, "Frame", { x: 40, y: 40, width: 380, height: 180 });
  const textLayer = newLayer(textId, "Text", { x: 24, y: 48, width: 320, height: 72 });
  const docFile = info.outputPath("ttc-poster.draftroom");

  await writeFixture(
    docFile,
    JSON.stringify({
      version: 1,
      name: "TTC Poster",
      layers: [
        { ...board, name: "TTC Board", fill: "#ffffff" },
        {
          ...textLayer,
          parent: boardId,
          name: "TTC Headline",
          fontSize: 32,
          text: "TTC Face Two Proof",
          typography: { ...typographyOf(textLayer), weight: 700 },
        },
      ],
    }),
  );

  const app = await launchDesktop({
    profileDir: profile,
    entry: testEntry,
    extraArgs: [docFile],
    extraEnv: { XDG_DATA_HOME: xdgDataHome },
  });

  try {
    const page = await firstEditorPage(app);
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(1484, 1066);
    });
    await expect(button(page, "TTC Headline")).toBeVisible({ timeout: 20_000 });
    await button(page, "TTC Headline").click();

    // Open Font menu and verify both families from the .ttc collection appear (broken.ttc was skipped).
    await page.getByRole("button", { name: "Font family", exact: true }).click();
    const search = page.getByRole("combobox", { name: "Search fonts" });
    await search.fill("Repo");
    await expect(
      page.locator('[role="menuitemradio"][data-family="local:Repo Duo"]'),
    ).toBeVisible();

    const companionOption = page.locator(
      '[role="menuitemradio"][data-family="local:Repo Companion"]',
    );

    await expect(companionOption).toBeVisible();

    // Select Repo Companion (face index 2 in the .ttc collection).
    await companionOption.click();

    await expect
      .poll(() =>
        page.evaluate(async () => {
          await document.fonts.ready;

          return document.fonts.check('700 32px "local:Repo Companion"');
        }),
      )
      .toBe(true);

    await page.screenshot({ path: info.outputPath("p6-desktop-ttc.png") });

    const client = await connectMcp(app, page);

    try {
      // Export SVG and verify the embedded data:font/ttf decodes to face 2 (RepoCompanion-Bold).
      const svgResponse = await client.callTool({
        name: "export",
        arguments: { nodeId: boardId, format: "svg" },
      });

      expect(svgResponse.isError, JSON.stringify(svgResponse)).toBe(false);

      const svgText = Buffer.from(
        decodeExportHtml(svgResponse).content[0].resource.blob,
        "base64",
      ).toString("utf8");

      const match =
        /font-family:\s*"local:Repo Companion";[\s\S]*?url\("data:font\/ttf;base64,([A-Za-z0-9+/=]+)"\)/.exec(
          svgText,
        );

      expect(match?.[1]).toBeDefined();
      const embeddedBytes = new Uint8Array(Buffer.from(match?.[1] ?? "", "base64"));
      expect(readPostScriptNameFromSfnt(embeddedBytes)).toBe("RepoCompanion-Bold");

      // Export vector PDF via Electron printToPDF and verify pdffonts reports RepoCompanion-Bold embedded.
      const pdfResponse = await client.callTool({
        name: "export_combined_pdf",
        arguments: { nodeIds: [boardId], quality: "high" },
      });

      expect(pdfResponse.isError).toBe(false);
      const outPdf = info.outputPath("desktop-ttc.pdf");
      await writeFixture(
        outPdf,
        Buffer.from(decodeMcpPdfResponse(pdfResponse).content[0].resource.blob, "base64"),
      );

      expect(extractPdfText(outPdf).replaceAll(/\s+/g, " ")).toContain("TTC Face Two Proof");
      const fontsTable = inspectPdfFonts(outPdf);
      expect(fontsTable).toMatch(/RepoCompanion/i);
      expect(fontsTable).not.toMatch(/RepoDuo/i);
    } finally {
      await client.close();
    }
  } finally {
    await app.evaluate(() => {
      globalThis.draftroomTestHarness?.queueUnsavedClose("discard");
    });
    await app.close();
  }
});
