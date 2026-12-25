import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Schema } from "effect";
import {
  FontAxes,
  FontAxisTag,
  FontFeatureTag,
  FontFeatures,
  GoogleFamily,
  LayerId,
  PageId,
  TextUnderline,
  Typography,
  TypographyTokenId,
  fontAxisBounds,
  fontFeatureBounds,
  googleFamilyName,
  googleFamilyOf,
  isGoogleFamily,
  newLayer,
  readDesign,
  readSheet,
  typographyOf,
  underlineBounds,
  underlineStyles,
  writeDesign,
  writeSheet,
  type DesignFile,
  type Sheet,
} from "./index.ts";

const decodeGoogle = Schema.decodeUnknownEffect(GoogleFamily);

const decodeTypography = Schema.decodeUnknownEffect(Typography);

const decodeAxes = Schema.decodeUnknownEffect(FontAxes);

const decodeFeatures = Schema.decodeUnknownEffect(FontFeatures);

const decodeUnderline = Schema.decodeUnknownEffect(TextUnderline);

describe("GoogleFamily schema and helpers", () => {
  it.effect("accepts validated family-only references and rejects URLs or injection payloads", () =>
    Effect.gen(function* () {
      for (const valid of [
        "google:Roboto",
        "google:Playfair Display",
        "google:Press Start 2P",
        "google:Inter Tight",
        "google:IBM Plex Sans",
        "google:A",
        "google:Noto Sans JP",
      ]) {
        const parsed = yield* decodeGoogle(valid);
        assert.strictEqual(parsed, valid);
        assert.isTrue(isGoogleFamily(parsed));
        assert.strictEqual(googleFamilyName(parsed), valid.slice(7));
      }

      assert.strictEqual(googleFamilyOf("Roboto Flex"), "google:Roboto Flex");
      assert.strictEqual(googleFamilyOf("google:Fira Code"), "google:Fira Code");
      assert.isUndefined(googleFamilyOf("https://fonts.googleapis.com/css2?family=Roboto"));

      for (const invalid of [
        "",
        "Roboto",
        "google:",
        "google: ",
        "google: Roboto",
        "google:Roboto ",
        "https://fonts.googleapis.com/css2?family=Roboto",
        "google:https://fonts.googleapis.com/css2?family=Roboto",
        "google:Roboto;color:red",
        'google:Roboto"',
        "google:Roboto'test",
        "google:Roboto/Regular",
        "google:Roboto?wght=400",
        "google:" + "A".repeat(121),
      ]) {
        const failed = yield* Effect.exit(decodeGoogle(invalid));
        assert.isTrue(Exit.isFailure(failed));
        assert.isFalse(isGoogleFamily(invalid));
      }
    }),
  );
});

describe("OpenType axis tags, feature tags, limits and underline styling", () => {
  it.effect("validates branded 4-character tags and enforces coordinate/count limits", () =>
    Effect.gen(function* () {
      const wdth = FontAxisTag.make("wdth");
      const opsz = FontAxisTag.make("opsz");
      const grad = FontAxisTag.make("GRAD");
      const axes = yield* decodeAxes({ [wdth]: 85, [opsz]: 24.5, [grad]: -50 });
      assert.strictEqual(axes[wdth], 85);
      assert.strictEqual(axes[opsz], 24.5);
      assert.strictEqual(axes[grad], -50);

      const liga = FontFeatureTag.make("liga");
      const smcp = FontFeatureTag.make("smcp");
      const ss01 = FontFeatureTag.make("ss01");
      const features = yield* decodeFeatures({ [liga]: 0, [smcp]: 1, [ss01]: 3 });
      assert.strictEqual(features[liga], 0);
      assert.strictEqual(features[smcp], 1);
      assert.strictEqual(features[ss01], 3);

      // Invalid axis tags and values
      for (const bad of [
        { wd: 100 },
        { width: 100 },
        { "    ": 100 },
        { 'wd"h': 100 },
        { wdth: fontAxisBounds.min - 1 },
        { wdth: fontAxisBounds.max + 1 },
        { wdth: Number.NaN },
      ]) {
        const exit = yield* Effect.exit(decodeAxes(bad));
        assert.isTrue(Exit.isFailure(exit));
      }

      // Axis count limit
      const tooManyAxes: Record<string, number> = {};

      for (let index = 0; index <= fontAxisBounds.maxCount; index += 1) {
        tooManyAxes["A" + String(index).padStart(3, "0")] = 10;
      }

      assert.isTrue(Exit.isFailure(yield* Effect.exit(decodeAxes(tooManyAxes))));

      // Invalid feature tags and values
      for (const bad of [
        { lig: 1 },
        { ligat: 1 },
        { liga: -1 },
        { liga: fontFeatureBounds.max + 1 },
        { liga: 1.5 },
      ]) {
        const exit = yield* Effect.exit(decodeFeatures(bad));
        assert.isTrue(Exit.isFailure(exit));
      }

      // Feature count limit
      const tooManyFeatures: Record<string, number> = {};

      for (let index = 0; index <= fontFeatureBounds.maxCount; index += 1) {
        tooManyFeatures["F" + String(index).padStart(3, "0")] = 1;
      }

      assert.isTrue(Exit.isFailure(yield* Effect.exit(decodeFeatures(tooManyFeatures))));
    }),
  );

  it.effect("validates underline color, thickness, offset and style", () =>
    Effect.gen(function* () {
      for (const style of underlineStyles) {
        const parsed = yield* decodeUnderline({
          color: "#6346ed",
          thickness: 2,
          offset: 3.5,
          style,
        });

        assert.strictEqual(parsed.style, style);
      }

      const p3 = yield* decodeUnderline({
        color: "color(display-p3 0.9 0.2 0.1)",
        thickness: underlineBounds.thicknessMin,
        offset: underlineBounds.offsetMin,
      });

      assert.strictEqual(p3.color, "color(display-p3 0.9 0.2 0.1)");

      for (const bad of [
        { color: "red" },
        { thickness: 0 },
        { thickness: underlineBounds.thicknessMax + 1 },
        { offset: underlineBounds.offsetMin - 1 },
        { offset: underlineBounds.offsetMax + 1 },
        { style: "zigzag" },
      ]) {
        assert.isTrue(Exit.isFailure(yield* Effect.exit(decodeUnderline(bad))));
      }
    }),
  );
});

describe("Document and typography token compatibility", () => {
  it.effect(
    "loads legacy documents unchanged and round-trips Google fonts, axes, features and underline",
    () =>
      Effect.gen(function* () {
        const legacySheet: Sheet = {
          version: 1,
          name: "Legacy",
          layers: [
            {
              ...newLayer(LayerId.make("headline"), "Text", { x: 0, y: 0, width: 200, height: 40 }),
              typography: typographyOf({ bold: false }),
            },
          ],
        };

        const encodedLegacy = yield* writeSheet(legacySheet);
        const decodedLegacy = yield* readSheet(encodedLegacy);
        assert.deepStrictEqual(decodedLegacy, legacySheet);

        const richTypography = yield* decodeTypography({
          family: "google:Roboto Flex",
          weight: 550,
          italic: false,
          lineHeight: "1.2",
          letterSpacing: "0px",
          align: "left",
          transform: "none",
          decoration: "underline",
          overflow: "visible",
          lines: 2,
          opticalSizing: "none",
          axes: { opsz: 36, wdth: 85, GRAD: -25 },
          features: { smcp: 1, tnum: 1, liga: 0 },
          underline: { color: "#ff5500", thickness: 2, offset: 4, style: "wavy" },
        });

        const tokenId = TypographyTokenId.make("display-google");
        const pageId = PageId.make("page-1");

        const design: DesignFile = {
          version: 2,
          name: "Editorial",
          activePageId: pageId,
          typographyTokens: [
            {
              id: tokenId,
              name: "Display Google",
              value: { fontSize: 48, typography: richTypography },
            },
          ],
          pages: [
            {
              id: pageId,
              name: "Cover",
              layers: [
                {
                  ...newLayer(LayerId.make("title"), "Text", {
                    x: 0,
                    y: 0,
                    width: 320,
                    height: 80,
                  }),
                  fontSize: 48,
                  bold: false,
                  typography: richTypography,
                  typographyToken: tokenId,
                },
              ],
            },
          ],
        };

        const saved = yield* writeDesign(design);
        const reopened = yield* readDesign(saved);
        assert.deepStrictEqual(reopened, design);
      }),
  );
});
