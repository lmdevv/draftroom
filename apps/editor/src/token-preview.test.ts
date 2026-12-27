import { expect, test } from "vitest";
import {
  activePage,
  ColorTokenId,
  fromSheet,
  LayerId,
  newLayer,
  ThemeModeId,
  withSheet,
  type DesignFile,
} from "@draftroom/core";
import { tokenColorEdits } from "./token-preview.ts";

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
