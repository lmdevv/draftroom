import { join } from "node:path";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { removeTree, tempDir, writeFixture } from "./host-fixture.ts";
import { localFonts } from "./local-fonts.ts";
import { extractTtcFace, inspectTtc } from "./ttc.ts";
import { buildRepoTtcFixture } from "./ttc-test-fixture.ts";

function readExtractedNameAndWeight(sfnt: Uint8Array) {
  const view = new DataView(sfnt.buffer, sfnt.byteOffset, sfnt.byteLength);
  const numTables = view.getUint16(4, false);
  let postScriptName = "";
  let weight = 0;

  for (let i = 0; i < numTables; i += 1) {
    const base = 12 + i * 16;

    const tag = String.fromCharCode(
      sfnt[base] ?? 0,
      sfnt[base + 1] ?? 0,
      sfnt[base + 2] ?? 0,
      sfnt[base + 3] ?? 0,
    );

    const offset = view.getUint32(base + 8, false);
    const length = view.getUint32(base + 12, false);

    if (tag === "OS/2") {
      weight = view.getUint16(offset + 4, false);
    } else if (tag === "name") {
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

        postScriptName = String.fromCharCode(...chars);
      }
    }

    expect(offset + length).toBeLessThanOrEqual(sfnt.byteLength);
  }

  return { postScriptName, weight };
}

describe("TrueType Collection (.ttc) support", () => {
  it("lists every face with family/style/weight/italic and extracts each face cleanly", async () => {
    const { ttc, faces } = await buildRepoTtcFixture();
    const inspected = inspectTtc(ttc);
    expect(inspected).toEqual([
      {
        faceIndex: 0,
        family: "Repo Duo",
        style: "Regular",
        weight: 400,
        italic: false,
        contentType: "font/ttf",
      },
      {
        faceIndex: 1,
        family: "Repo Duo",
        style: "ExtraBold Italic",
        weight: 800,
        italic: true,
        contentType: "font/ttf",
      },
      {
        faceIndex: 2,
        family: "Repo Companion",
        style: "Bold",
        weight: 700,
        italic: false,
        contentType: "font/ttf",
      },
    ]);

    for (let index = 0; index < faces.length; index += 1) {
      const expected = faces[index];

      if (expected === undefined) continue;
      const extracted = extractTtcFace(ttc, index);
      expect(extracted).toBeDefined();

      if (extracted === undefined) continue;
      expect(extracted.contentType).toBe("font/ttf");
      const meta = readExtractedNameAndWeight(extracted.bytes);
      expect(meta.postScriptName).toBe(expected.postScriptName);
      expect(meta.weight).toBe(expected.weight);

      // Verify head.checkSumAdjustment makes the entire extracted SFNT sum to 0xB1B0AFBA.
      const view = new DataView(
        extracted.bytes.buffer,
        extracted.bytes.byteOffset,
        extracted.bytes.byteLength,
      );

      let total = 0;

      for (let off = 0; off + 4 <= extracted.bytes.byteLength; off += 4) {
        total = (total + view.getUint32(off, false)) >>> 0;
      }

      expect(total).toBe(0xb1b0afba);
    }

    expect(extractTtcFace(ttc, -1)).toBeUndefined();
    expect(extractTtcFace(ttc, 3)).toBeUndefined();
  });

  it("rejects corrupt or truncated .ttc files without throwing", async () => {
    const { ttc } = await buildRepoTtcFixture();
    expect(inspectTtc(new Uint8Array(0))).toBeUndefined();
    expect(inspectTtc(new TextEncoder().encode("not a font collection"))).toBeUndefined();
    expect(inspectTtc(ttc.subarray(0, 24))).toBeUndefined();
    expect(inspectTtc(ttc.subarray(0, Math.floor(ttc.byteLength / 2)))).toBeUndefined();
    expect(extractTtcFace(ttc.subarray(0, 24), 0)).toBeUndefined();
  });

  it("discovers .ttc faces in directory-walk fallback (Windows/macOS) and skips broken collections", async () => {
    const dir = await tempDir("draftroom-ttc-walk-");

    try {
      const { ttc } = await buildRepoTtcFixture();
      const goodPath = join(dir, "repo-duo.ttc");
      const brokenPath = join(dir, "corrupt.ttc");
      await writeFixture(goodPath, ttc);
      await writeFixture(brokenPath, "ttcf\x00\x01\x00\x00broken-data");

      const catalog = await Effect.runPromise(localFonts({ roots: [dir] }));
      expect(
        catalog.fonts.map((font) => ({
          family: font.family,
          weight: font.weight,
          italic: font.italic,
        })),
      ).toEqual([
        { family: "local:Repo Companion", weight: 700, italic: false },
        { family: "local:Repo Duo", weight: 400, italic: false },
        { family: "local:Repo Duo", weight: 800, italic: true },
      ]);

      const companion = catalog.fonts.find((font) => font.family === "local:Repo Companion");
      expect(companion).toBeDefined();

      if (companion !== undefined) {
        expect(catalog.lookup(companion.id)).toEqual({
          kind: "ttc",
          path: goodPath,
          faceIndex: 2,
        });
      }
    } finally {
      await removeTree(dir);
    }
  });

  it("discovers .ttc faces via fontconfig index (Linux) and skips broken collections", async () => {
    const dir = await tempDir("draftroom-ttc-fc-");

    try {
      const { ttc } = await buildRepoTtcFixture();
      const goodPath = join(dir, "repo-duo.ttc");
      const brokenPath = join(dir, "broken.ttc");
      await writeFixture(goodPath, ttc);
      await writeFixture(brokenPath, "corrupt-bytes");

      const fcOutput = [
        `Broken Family\tRegular\t${brokenPath}\t0`,
        `Repo Duo\tRegular\t${goodPath}\t0`,
        `Repo Duo\tExtraBold Italic\t${goodPath}\t1`,
        `Repo Companion\tBold\t${goodPath}\t2`,
      ].join("\n");

      const catalog = await Effect.runPromise(
        localFonts({
          fontconfig: async () => fcOutput,
          roots: [dir],
        }),
      );

      expect(
        catalog.fonts.map((font) => ({
          family: font.family,
          weight: font.weight,
          italic: font.italic,
        })),
      ).toEqual([
        { family: "local:Repo Companion", weight: 700, italic: false },
        { family: "local:Repo Duo", weight: 400, italic: false },
        { family: "local:Repo Duo", weight: 800, italic: true },
      ]);
    } finally {
      await removeTree(dir);
    }
  });
});
