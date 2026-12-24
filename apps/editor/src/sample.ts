import { LayerId, newLayer, type Sheet, type Layer } from "@draftroom/core";

const ink = "#20211e";

const paper = "#faf6e9";

const coral = "#fd582f";

const page = LayerId.make("poster");

const layers: Layer[] = [
  {
    ...newLayer(page, "Frame", { x: 0, y: 0, width: 480, height: 600 }),
    name: "Poster 01",
    fill: paper,
  },
];

function label(text: string, x: number, y: number, size: number, width: number, bold = true) {
  layers.push({
    ...newLayer(LayerId.make(text), "Text", { x, y, width, height: Math.ceil(size * 1.25) }, page),
    text,
    name: text,
    fill: ink,
    fontSize: size,
    bold,
  });
}

label("FORMA", 20, 5, 106, 445);

label("®", 402, 17, 33, 42);

label("DESIGN & SOUND", 27, 131, 12, 160);

label("VOL.  01", 398, 131, 12, 70);

for (let i = 0; i < 12; i++) {
  const width = 404 - i * 30;
  layers.push({
    ...newLayer(
      LayerId.make("ring" + String(i)),
      "Ellipse",
      { x: 240 - width / 2, y: 183 + i * 11, width, height: 314 - i * 22 },
      page,
    ),
    name: "Orbit " + String(i + 1),
    fill: i % 2 === 0 ? coral : paper,
    rotation: -23,
  });
}

label("09—12 OCT", 26, 540, 28, 220);

label("PORTO, PT", 321, 540, 26, 154);

export const sample: Sheet = { version: 1, name: "Forma • Poster study", layers };
