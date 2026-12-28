import {
  LayerId,
  LocalFamily,
  newLayer,
  PageId,
  typographyOf,
  type DesignFile,
} from "@draftroom/core";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { buildSfnt, unpackSfnt, readVariableTtf } from "../../desktop/src/ttc-test-fixture.ts";
import {
  embedLocalFaces,
  missingLocalFonts,
  neededCharacters,
  setLocalFaces,
  trackLocalFace,
  type LocalFace,
  type LocalFaceUse,
  type LocalFontUse,
} from "./local-faces.ts";

const serif = readVariableTtf();

async function font(change: (tables: Map<string, Uint8Array>) => void = () => undefined) {
  const { sfntVersion, tables } = unpackSfnt(await serif);
  change(tables);

  return new Uint8Array(buildSfnt(sfntVersion, tables)).buffer;
}

/** Bytes 8 and 9 of the OS/2 table say what the license allows. */
const license = (rights: number) => (tables: Map<string, Uint8Array>) => {
  tables.get("OS/2")?.set([rights >> 8, rights & 255], 8);
};

/** Make a font larger without a chance to make it smaller again. */
const padded = (megabytes: number) => (tables: Map<string, Uint8Array>) => {
  tables.set("COLR", new Uint8Array(megabytes * 1024 * 1024));
};

type Face = Partial<LocalFace> & Pick<LocalFace, "read">;

const face = (options: Face): LocalFace => ({
  id: crypto.randomUUID(),
  family: "local:Mill",
  weight: 400,
  italic: false,
  ...options,
});

function embed(
  uses: readonly (Partial<LocalFaceUse> & { readonly text: string })[],
  destination: LocalFontUse,
) {
  const tracked = new Map<string, LocalFaceUse>();

  for (const use of uses)
    trackLocalFace(tracked, { family: "local:Mill", italic: false, weight: 400, ...use });

  return Effect.runPromise(embedLocalFaces(tracked, destination));
}

describe("installed fonts in pictures and files", () => {
  it("reads only the faces that text is drawn with", async () => {
    const reads: string[] = [];

    const styles = [
      { weight: 400, italic: false },
      { weight: 700, italic: false },
      { weight: 400, italic: true },
      { weight: 900, italic: false },
    ];

    setLocalFaces(
      styles.map((style) =>
        face({
          ...style,
          read: () => {
            reads.push(String(style.weight) + (style.italic ? "i" : ""));

            return font();
          },
        }),
      ),
    );

    // Bold text at 600 takes the 700 face, as in the browser.
    const result = await embed([{ text: "Plain" }, { text: "Bold", weight: 600 }], "picture");
    expect(reads.toSorted()).toEqual(["400", "700"]);
    expect(result.fonts).toHaveLength(2);
    expect(result.missing).toEqual([]);
    expect(result.fonts[1]?.css).toContain("font-weight: 700;");
  });

  it("reads and encodes a font once for repeated pictures", async () => {
    let reads = 0;

    setLocalFaces([
      face({
        read: () => {
          reads += 1;

          return font();
        },
      }),
    ]);

    const first = await embed([{ text: "Harbor" }], "picture");
    const second = await embed([{ text: "Harbor" }], "picture");
    await embed([{ text: "Ünïcode" }], "picture");
    expect(reads).toBe(1);
    expect(second.fonts[0]?.css).toBe(first.fonts[0]?.css);
  });

  it("names the fonts inside a file with their size", async () => {
    setLocalFaces([face({ weight: 700, italic: true, read: () => font() })]);
    const result = await embed([{ text: "Harbor", weight: 700, italic: true }], "file");
    expect(result.embedded).toHaveLength(1);
    expect(result.embedded[0]).toMatch(/^Mill 700 italic \(\d+ KB, only the characters used\)$/);
  });

  it("reports a font that cannot be read instead of leaving it out silently", async () => {
    setLocalFaces([face({ read: () => Promise.reject(new Error("HTTP 404")) })]);

    const results = await Promise.all([
      embed([{ text: "Harbor" }], "picture"),
      embed([{ text: "Harbor" }], "file"),
    ]);

    for (const result of results) {
      expect(result.fonts).toEqual([]);
      expect(result.missing).toEqual(["Mill (could not be read)"]);
    }

    setLocalFaces([]);
    expect((await embed([{ text: "Harbor" }], "picture")).missing).toEqual(["Mill"]);
  });

  it("tries a font again after a failed read", async () => {
    let available = false;

    setLocalFaces([
      face({ read: () => (available ? font() : Promise.reject(new Error("HTTP 404"))) }),
    ]);

    expect((await embed([{ text: "Harbor" }], "picture")).fonts).toEqual([]);
    available = true;
    expect((await embed([{ text: "Harbor" }], "picture")).fonts).toHaveLength(1);
  });

  it("follows the license in files that people pass on, but draws pictures with any font", async () => {
    setLocalFaces([face({ read: () => font(license(0x0002)) })]);
    const file = await embed([{ text: "Harbor" }], "file");
    expect(file.fonts).toEqual([]);
    expect(file.missing).toEqual(["Mill (its license does not allow embedding)"]);
    expect((await embed([{ text: "Harbor" }], "picture")).fonts).toHaveLength(1);

    setLocalFaces([face({ read: () => font(license(0x0100)) })]);
    const whole = await embed([{ text: "Harbor" }], "file");
    expect(whole.embedded[0]).toMatch(/^Mill \(\d+ KB\)$/);
  });

  it("leaves out a font over the size limit and says so", async () => {
    setLocalFaces([face({ read: () => font(padded(5)) })]);
    const file = await embed([{ text: "Harbor" }], "file");
    expect(file.fonts).toEqual([]);
    expect(file.missing[0]).toMatch(/^Mill \(5\.\d MB is too large to include\)$/);
    expect((await embed([{ text: "Harbor" }], "picture")).fonts).toHaveLength(1);
  });

  it("lists the installed fonts that a file uses and this window does not have", () => {
    const layer = newLayer(LayerId.make("title"), "Text", { x: 0, y: 0, width: 10, height: 10 });

    const text = (family: string) => ({
      ...layer,
      typography: { ...typographyOf(layer), family: LocalFamily.make("local:" + family) },
    });

    const pages: DesignFile["pages"] = [
      {
        id: PageId.make("page"),
        name: "Page",
        layers: [text("Mill"), text("Harbor")],
      },
    ];

    expect(missingLocalFonts(pages, ["local:Mill"])).toEqual(["Harbor"]);
    expect(missingLocalFonts(pages, ["local:Mill", "local:Harbor"])).toEqual([]);
  });
});

describe("neededCharacters", () => {
  // Without these, a subset drew 43 of the 47 fonts on the test machine differently than the whole font.
  it.each([
    ["other letter cases", "ß", ["SS"]],
    ["a letter without one of its two accents", "\u1ebf \u1ed9", ["\u00ea", "\u1ecd", "\u0301"]],
    ["letters composed from typed accents", "e\u0301", ["\u00e9", "\u00c9"]],
    ["both parts of the Thai and Lao vowel am", "\u0e33 \u0eb3", ["\u0e4d\u0e32", "\u0ecd\u0eb2"]],
    ["the first part of Khmer vowels", "\u1780\u17be", ["\u17c1"]],
    ["joined Arabic letters", "\u0644\u0627", ["\ufefb", "\ufedf"]],
    ["ready-made Hebrew letters", "\u05e9\u05c1", ["\ufb2a"]],
  ])("includes %s", (_name, text, expected) => {
    const characters = neededCharacters(text);

    for (const character of expected.join("")) expect(characters).toContain(character);
  });
});
