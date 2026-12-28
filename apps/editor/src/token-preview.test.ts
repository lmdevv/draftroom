import { expect, test } from "vitest";
import {
  activePage,
  changePage,
  ColorTokenId,
  fromSheet,
  LayerId,
  newLayer,
  ThemeModeId,
  typographyOf,
  withSheet,
  type DesignFile,
} from "@draftroom/core";
import { tokenColorEdits, tokenColorPreview } from "./token-preview.ts";

const brand = ColorTokenId.make("brand");

const link = ColorTokenId.make("link");

const dark = ThemeModeId.make("dark");

const frame = { x: 0, y: 0, width: 90, height: 90 };

const layer = (id: string) => ({
  ...newLayer(LayerId.make(id), "Rectangle", frame),
  fill: "#112233",
});

// A layer can only be linked to a token that the file already has.
const design: DesignFile = withSheet(
  {
    ...fromSheet({ version: 1, name: "Tokens", layers: [] }),
    themeModes: [{ id: dark, name: "Dark" }],
    colorTokens: [
      {
        id: brand,
        name: "Brand",
        value: "#112233",
        overrides: [{ modeId: dark, value: "#445566" }],
      },
      {
        id: link,
        name: "Link",
        value: "#112233",
        alias: brand,
        overrides: [{ modeId: dark, value: "#445566" }],
      },
    ],
  },
  {
    version: 1,
    name: "Tokens",
    layers: [
      { ...layer("bound"), fillToken: brand },
      { ...layer("alias"), fillToken: link },
      layer("plain"),
      { ...layer("night"), kind: "Frame", fill: "#445566", fillToken: brand, themeMode: dark },
    ],
  },
);

const edited = (modeId?: ThemeModeId) =>
  Object.fromEntries(tokenColorEdits(design, { id: brand, ...(modeId && { modeId }) }, "#ff0000"));

test("recolors only the layers that show the edited value of the token or of its aliases", () => {
  expect(edited()).toEqual({ bound: { fill: "#ff0000" }, alias: { fill: "#ff0000" } });
  expect(edited(dark)).toEqual({ night: { fill: "#ff0000" } });
  expect(activePage(design).layers[0]?.fill).toBe("#112233");
});

test("shows nothing for the present value or a token that was deleted", () => {
  expect(tokenColorEdits(design, { id: brand }, "#112233").size).toBe(0);
  expect(tokenColorEdits(design, { id: ColorTokenId.make("gone") }, "#ff0000").size).toBe(0);
});

test("previews border, outline, shadow, extra fill, gradient stop, underline, text run, and page fill links", () => {
  const richDesign = changePage(
    withSheet(design, {
      version: 1,
      name: "Tokens",
      layers: [
        {
          ...layer("card"),
          fill: {
            kind: "linear",
            angle: 90,
            stops: [
              { position: 0, color: "#112233", opacity: 1, colorToken: brand },
              { position: 1, color: "#ffffff", opacity: 1 },
            ],
          },
          fillStack: {
            above: [{ fill: "#112233", fillToken: brand, fillEnabled: true, fillOpacity: 1 }],
            below: [],
          },
          border: {
            width: 2,
            color: "#112233",
            colorToken: brand,
            style: "solid",
          },
          outline: { width: 2, offset: 0, color: "#112233", colorToken: brand, style: "solid" },
          shadows: [
            {
              inset: false,
              x: 0,
              y: 2,
              blur: 4,
              spread: 0,
              color: "#112233",
              colorToken: brand,
              opacity: 0.5,
              visible: true,
            },
          ],
        },
        {
          ...newLayer(LayerId.make("note"), "Text", frame),
          text: "Hello",
          fill: "#000000",
          typography: {
            ...typographyOf(newLayer(LayerId.make("note"), "Text", frame)),
            decoration: "underline",
            underline: { color: "#112233", colorToken: brand },
          },
          runs: [{ start: 0, end: 5, color: "#112233", colorToken: brand }],
        },
      ],
    }),
    {
      kind: "fill",
      id: design.activePageId,
      fill: { color: "#112233", colorToken: brand, opacity: 1 },
    },
  );

  const preview = tokenColorPreview(richDesign, { id: brand }, "#ff0000");

  expect(preview.pageFill).toEqual({ color: "#ff0000", colorToken: brand, opacity: 1 });
  const card = preview.layers.get(LayerId.make("card"));
  expect(card?.border?.color).toBe("#ff0000");
  expect(card?.outline?.color).toBe("#ff0000");
  expect(card?.shadows?.[0]?.color).toBe("#ff0000");
  expect(card?.fillStack?.above[0]?.fill).toBe("#ff0000");
  expect(card?.fill).toMatchObject({
    kind: "linear",
    stops: [
      { position: 0, color: "#ff0000", opacity: 1, colorToken: brand },
      { position: 1, color: "#ffffff", opacity: 1 },
    ],
  });

  const note = preview.layers.get(LayerId.make("note"));
  expect(note?.typography?.underline?.color).toBe("#ff0000");
  expect(note?.runs?.[0]?.color).toBe("#ff0000");
});
