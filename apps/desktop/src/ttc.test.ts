import { join } from "node:path";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { removeTree, tempDir, writeFixture } from "./host-fixture.ts";
import { localFonts } from "./local-fonts.ts";
import { FontFileError, type FontFile } from "./font-file.ts";
import { extractTtcFace, inspectTtc } from "./ttc.ts";
import { buildRepoTtcFixture } from "./ttc-test-fixture.ts";

/** A font in memory that remembers how much of it was read. */
function fontFile(bytes: Uint8Array): FontFile & { readonly bytesRead: () => number } {
  let total = 0;

  return {
    size: bytes.byteLength,
    bytesRead: () => total,
    read: (offset, length) =>
      Effect.suspend(() => {
        if (offset + length > bytes.byteLength)
          return Effect.fail(new FontFileError({ reason: "Outside the file" }));
        total += length;

        return Effect.succeed(bytes.slice(offset, offset + length));
      }),
  };
}

const inspect = (bytes: Uint8Array) => Effect.runPromise(inspectTtc(fontFile(bytes)));

const extract = (bytes: Uint8Array, face: number) =>
  Effect.runPromise(extractTtcFace(fontFile(bytes), face));

/** Where a face of a collection keeps the record of one table. */
function tableRecord(ttc: Uint8Array, face: number, tag: string): number {
  const view = new DataView(ttc.buffer, ttc.byteOffset, ttc.byteLength);
  const start = view.getUint32(12 + face * 4, false);

  for (let index = 0; index < view.getUint16(start + 4, false); index += 1) {
    const record = start + 12 + index * 16;

    if (String.fromCharCode(...ttc.subarray(record, record + 4)) === tag) return record;
  }

  throw new Error("No " + tag + " table");
}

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
    const inspected = await inspect(ttc);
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

    const extractedFaces = await Promise.all(faces.map((_, index) => extract(ttc, index)));

    for (const [index, extracted] of extractedFaces.entries()) {
      const expected = faces[index];

      if (expected === undefined) continue;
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

    await expect(extract(ttc, -1)).rejects.toThrow();
    await expect(extract(ttc, 3)).rejects.toThrow();
  });

  it("lists no faces of corrupt or truncated .ttc files", async () => {
    const { ttc } = await buildRepoTtcFixture();
    expect(await inspect(new Uint8Array(0))).toEqual([]);
    expect(await inspect(new TextEncoder().encode("not a font collection"))).toEqual([]);
    expect(await inspect(ttc.subarray(0, 24))).toEqual([]);
    await expect(extract(ttc.subarray(0, 24), 0)).rejects.toThrow();
  });

  it("leaves out only the damaged face of a collection", async () => {
    const { ttc } = await buildRepoTtcFixture();
    const damaged = ttc.slice();
    const view = new DataView(damaged.buffer);
    view.setUint32(tableRecord(damaged, 1, "glyf") + 12, 0xfffffff0, false);

    expect((await inspect(damaged)).map((face) => face.faceIndex)).toEqual([0, 2]);
    await expect(extract(damaged, 1)).rejects.toThrow();
    expect((await extract(damaged, 2)).contentType).toBe("font/ttf");
  });

  it("refuses a face whose tables add up to more than the file", async () => {
    const { ttc } = await buildRepoTtcFixture();
    const hostile = ttc.slice();
    const view = new DataView(hostile.buffer);

    // Each table fits into the file. Together they would need twice its size.
    for (const tag of ["glyf", "loca"]) {
      const record = tableRecord(hostile, 0, tag);
      view.setUint32(record + 8, 0, false);
      view.setUint32(record + 12, hostile.byteLength, false);
    }

    expect((await inspect(hostile)).map((face) => face.faceIndex)).toEqual([1, 2]);
    await expect(extract(hostile, 0)).rejects.toThrow();
  });

  it("refuses a face with more tables than any real font", async () => {
    const { ttc } = await buildRepoTtcFixture();
    const hostile = ttc.slice();
    const view = new DataView(hostile.buffer);
    view.setUint16(view.getUint32(12, false) + 4, 5000, false);

    expect((await inspect(hostile)).map((face) => face.faceIndex)).toEqual([1, 2]);
  });

  it("lists a collection from its headers and names without reading outlines", async () => {
    const { ttc } = await buildRepoTtcFixture();
    const file = fontFile(ttc);
    await Effect.runPromise(inspectTtc(file));
    expect(file.bytesRead()).toBeLessThan(8 * 1024);
    expect(file.bytesRead()).toBeLessThan(ttc.byteLength / 10);
  });

  it("stops reading a collection that repeats one large face a thousand times", async () => {
    const faces = 1024;
    const nameLength = 200 * 1024;
    const start = 12 + faces * 4;
    const nameStart = start + 12 + 16;
    const hostile = new Uint8Array(nameStart + nameLength);
    const view = new DataView(hostile.buffer);
    hostile.set(new TextEncoder().encode("ttcf"));
    view.setUint16(4, 1, false);
    view.setUint32(8, faces, false);

    for (let face = 0; face < faces; face += 1) view.setUint32(12 + face * 4, start, false);
    view.setUint32(start, 0x00010000, false);
    view.setUint16(start + 4, 1, false);
    hostile.set(new TextEncoder().encode("name"), start + 12);
    view.setUint32(start + 20, nameStart, false);
    view.setUint32(start + 24, nameLength, false);

    const file = fontFile(hostile);
    expect(await Effect.runPromise(inspectTtc(file))).toEqual([]);
    expect(file.bytesRead()).toBeLessThanOrEqual(8 * 1024 * 1024);
  });

  it("stops at a name table whose records all point at the same long text", async () => {
    const { ttc } = await buildRepoTtcFixture();
    const names = 4000;
    const textStart = 6 + names * 12;
    // Every text is nothing but spaces, so none of them is ever good enough to stop looking.
    const table = new Uint8Array(256 * 1024).map((_, index) => (index % 2 === 0 ? 0 : 0x20));
    const view = new DataView(table.buffer);
    view.setUint16(2, names, false);
    view.setUint16(4, textStart, false);

    for (let index = 0; index < names; index += 1) {
      const record = 6 + index * 12;
      view.setUint16(record, 3, false);
      view.setUint16(record + 2, 1, false);
      view.setUint16(record + 6, 1, false);
      view.setUint16(record + 8, 65_534, false);
      view.setUint16(record + 10, 0, false);
    }

    const hostile = new Uint8Array(ttc.byteLength + table.byteLength);
    hostile.set(ttc);
    hostile.set(table, ttc.byteLength);
    const record = tableRecord(hostile, 0, "name");
    const hostileView = new DataView(hostile.buffer);
    hostileView.setUint32(record + 8, ttc.byteLength, false);
    hostileView.setUint32(record + 12, table.byteLength, false);

    const started = performance.now();
    expect((await inspect(hostile)).map((face) => face.faceIndex)).toEqual([1, 2]);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("keeps the IDs of unchanged fonts when the installed fonts are listed again", async () => {
    const dir = await tempDir("draftroom-ttc-ids-");

    try {
      const { ttc } = await buildRepoTtcFixture();
      await writeFixture(join(dir, "repo-duo.ttc"), ttc);
      await writeFixture(join(dir, "Changing-Regular.ttf"), "first version");
      const first = await Effect.runPromise(localFonts({ roots: [dir] }));

      const idsOf = (catalog: typeof first) =>
        new Map(catalog.fonts.map((font) => [font.family + String(font.weight), font.id]));

      const before = idsOf(first);
      expect(before.size).toBe(4);
      expect(idsOf(await Effect.runPromise(localFonts({ roots: [dir] }, first)))).toEqual(before);

      await writeFixture(join(dir, "Changing-Regular.ttf"), "a second, longer version");
      const after = idsOf(await Effect.runPromise(localFonts({ roots: [dir] }, first)));
      expect(after.get("local:Changing400")).not.toBe(before.get("local:Changing400"));
      expect(after.get("local:Repo Duo400")).toBe(before.get("local:Repo Duo400"));
      expect(after.get("local:Repo Duo800")).toBe(before.get("local:Repo Duo800"));
    } finally {
      await removeTree(dir);
    }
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
