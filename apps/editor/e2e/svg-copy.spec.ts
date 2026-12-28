import { expect, test, type Page } from "@playwright/test";
import {
  activePage,
  LayerId,
  newLayer,
  readDesign,
  type Border,
  type Layer,
  type Shadow,
  type Sheet,
} from "@draftroom/core";
import { Effect, Struct } from "effect";
import { selectLayer } from "./color-picker-page.ts";
import { savedText } from "./menu.ts";

test.use({ viewport: { width: 1484, height: 1066 } });

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const status = (page: Page) => page.locator("output.status");

const iconId = LayerId.make("Icon");

function glyph(name: string, x: number, y: number, extra: Partial<Layer> = {}): Layer {
  return {
    ...newLayer(LayerId.make(name), "Path", { x, y, width: 60, height: 50 }, iconId),
    name,
    fill: "#0f766e",
    fillEnabled: true,
    fillOpacity: 1,
    border: { color: "#0f172a", width: 3, opacity: 1, placement: "center", enabled: true },
    path: {
      width: 60,
      height: 50,
      closed: true,
      nodes: [
        { x: 30, y: 0 },
        { x: 60, y: 50 },
        { x: 0, y: 50 },
      ],
    },
    ...extra,
  };
}

const icon: Layer = {
  ...newLayer(iconId, "Frame", { x: -300, y: -200, width: 220, height: 160 }),
  name: "Icon",
  group: true,
  overflow: "hidden",
  fillEnabled: true,
  fill: "#ffeecc",
};

async function openLayers(page: Page, layers: readonly Layer[]) {
  await page.goto("/");
  await page.getByLabel("Open file", { exact: true }).setInputFiles({
    name: "Icons.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, name: "Icons", layers } satisfies Sheet)),
  });
  await expect(page.locator('.camera [data-id="Icon"]')).toBeVisible();
}

async function savedLayers(page: Page) {
  const raw = await savedText(page);

  if (raw === null) throw new Error("Missing saved document");

  return activePage(await Effect.runPromise(readDesign(raw))).layers;
}

async function pasteText(page: Page, text: string) {
  await page.evaluate((source) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", source);
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
  }, text);
}

const round = (value: number) => Math.round(value * 1e6) / 1e6;

/** Everything about a layer that has to survive, without the IDs and the place of the root. */
function look(layer: Layer, root: LayerId) {
  const own = Struct.omit(layer, ["id", "parent", "x", "y", "path"]);

  return {
    ...own,
    rotation: round(layer.rotation),
    ...(layer.id !== root && { x: round(layer.x), y: round(layer.y) }),
    ...(layer.path !== undefined && {
      nodes: layer.path.nodes.map(({ x, y }) => ({ x: round(x), y: round(y) })),
    }),
  };
}

const gradient = {
  kind: "linear",
  angle: 90,
  stops: [
    { color: "#ffcc00", position: 0, opacity: 1 },
    { color: "#cc00ff", position: 100, opacity: 1 },
  ],
} as const;

const shadow: Shadow = {
  x: 0,
  y: 8,
  blur: 12,
  spread: 0,
  color: "#111111",
  opacity: 0.4,
  inset: false,
  visible: true,
};

const border = (placement: "center" | "inside" | "outside"): Border => ({
  width: 4,
  color: "#cc3300",
  placement,
  enabled: true,
});

const corners = { topLeft: 20, topRight: 20, bottomRight: 0, bottomLeft: 0 };

const cases = {
  "an unstyled icon": { fill: "#ffffff", fillEnabled: false },
  "a fill": {},
  "two fills with a gradient": {
    fillStack: { above: [{ fill: gradient, fillEnabled: true, fillOpacity: 0.5 }], below: [] },
  },
  "a round corner": { radius: 12 },
  "four corners": { radius: corners },
  "an inside border": { border: border("inside") },
  "a center border": { border: border("center") },
  "an outside border with a round corner": { border: border("outside"), radius: 12 },
  "a box shadow": { shadows: [{ ...shadow, spread: 4 }] },
  "a shape shadow without a fill": {
    fill: "#ffffff",
    fillEnabled: false,
    shadows: [{ ...shadow, blur: 40 }],
    shadowType: "drop",
  },
  "an outline": { outline: { width: 2, color: "#0000ff", offset: 3 } },
  "a turn and a flip": { rotation: 20, flipX: true, overflow: "visible" },
  "all of it": {
    border: border("outside"),
    outline: { width: 2, color: "#0000ff", offset: 3 },
    radius: corners,
    shadows: [shadow],
  },
} satisfies Readonly<Record<string, Partial<Layer>>>;

for (const [name, styles] of Object.entries(cases)) {
  test("an SVG with " + name + " comes back exactly from Copy SVG", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);

    const layers = [
      { ...icon, ...styles },
      glyph("Left", 20, 20),
      glyph("Right", 120, 60, { rotation: 30, opacity: 0.5 }),
    ];

    await openLayers(page, layers);
    await selectLayer(page, "Icon");
    await button(page, "Copy SVG").click();
    await expect(status(page)).toHaveText("Copied SVG");
    const text = await page.evaluate(() => navigator.clipboard.readText());
    await page.keyboard.press("Escape");
    await pasteText(page, text);
    await expect(page.locator('[data-name="Icon"]')).toHaveCount(2);
    const saved = await savedLayers(page);
    const back = saved.filter((layer) => !["Icon", "Left", "Right"].includes(layer.id));
    const [root] = back;
    expect(root?.parent).toBeNull();
    expect(back.map((layer) => look(layer, back[0]?.id ?? iconId))).toEqual(
      saved.filter((layer) => !back.includes(layer)).map((layer) => look(layer, iconId)),
    );
    await page.keyboard.press("Control+z");
    await expect(page.locator('[data-name="Icon"]')).toHaveCount(1);
  });
}

test("Copy SVG says which style keeps an SVG from coming back", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openLayers(page, [
    { ...icon, border: { ...border("inside"), style: "dashed" } },
    glyph("Left", 20, 20),
  ]);
  await selectLayer(page, "Icon");
  await button(page, "Copy SVG").click();
  await expect(status(page)).toHaveText(
    "Copied SVG · Draftroom cannot paste it back because of its dashed border",
  );
});

test("an SVG that another app changed is read from its own drawing", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openLayers(page, [icon, glyph("Left", 20, 20)]);
  await selectLayer(page, "Icon");
  await button(page, "Copy SVG").click();
  await expect(status(page)).toHaveText("Copied SVG");
  const text = await page.evaluate(() => navigator.clipboard.readText());
  await page.keyboard.press("Escape");
  await pasteText(page, text.replace('fill="#ffeecc"', 'fill="#224466"'));
  await expect(page.locator('[data-name="Left"]')).toHaveCount(2);
  const saved = await savedLayers(page);
  expect(saved.some((layer) => layer.kind === "Path" && layer.fill === "#224466")).toBe(true);
});

const filtered = (steps: string, attributes: string, body: string) =>
  '<svg xmlns="http://www.w3.org/2000/svg" width="140" height="120" viewBox="0 0 140 120"><defs>' +
  `<filter id="f" ${attributes}>${steps}</filter></defs>${body}</svg>`;

const triangle = '<path d="M40 30L100 60L40 90Z" fill="#e11d48" filter="url(#f)"/>';

const srgb = 'color-interpolation-filters="sRGB"';

const wide = 'x="-100%" y="-100%" width="300%" height="300%"';

const drop = '<feDropShadow dx="4" dy="6" stdDeviation="3" flood-color="#0000ff"/>';

for (const [name, markup] of [
  [
    "of the alpha channel",
    filtered('<feGaussianBlur in="SourceAlpha" stdDeviation="3"/>', wide, triangle),
  ],
  [
    "in shares of the box",
    filtered(
      '<feGaussianBlur stdDeviation="0.05"/>',
      wide + ' primitiveUnits="objectBoundingBox"',
      triangle,
    ),
  ],
  [
    "that is cut by its region",
    filtered('<feDropShadow dx="30" dy="25" stdDeviation="2"/>', srgb, triangle),
  ],
  ["that blurs in one direction", filtered('<feGaussianBlur stdDeviation="8 0"/>', wide, triangle)],
  [
    "with an unequal scale",
    filtered(drop, wide, '<g transform="scale(1.5 1)">' + triangle + "</g>"),
  ],
  [
    "that mixes several colors in linear light",
    filtered(
      '<feGaussianBlur stdDeviation="3"/>',
      wide,
      '<g filter="url(#f)"><path d="M20 20H60V60Z" fill="#ff0000"/><path d="M50 20H90V60Z" fill="#00ff00"/></g>',
    ),
  ],
  [
    "behind a clip",
    filtered(
      drop,
      wide,
      '<g clip-path="url(#c)" filter="url(#f)"><path d="M20 20H60V60Z"/></g>',
    ).replace("</defs>", '<clipPath id="c"><rect width="60" height="60"/></clipPath></defs>'),
  ],
] as const) {
  test("refuses a filter " + name, async ({ page }) => {
    await page.goto("/");
    await button(page, "New document").click();
    await pasteText(page, markup);
    await expect(status(page)).toContainText("Invalid or unsupported SVG");
    await expect(page.locator('[data-kind="Path"]')).toHaveCount(0);
  });
}

test("reads shadows and blurs that a layer shows exactly, also through a scale", async ({
  page,
}) => {
  await page.goto("/");
  await button(page, "New document").click();
  await pasteText(
    page,
    filtered(drop, wide, '<g transform="translate(-20 -10) scale(1.5)">' + triangle + "</g>"),
  );
  await expect(page.locator('[data-kind="Path"]')).toHaveCount(1);
  await pasteText(page, filtered('<feGaussianBlur stdDeviation="5"/>', wide, triangle));
  await expect(page.locator('[data-kind="Path"]')).toHaveCount(2);
  const paths = (await savedLayers(page)).filter((layer) => layer.kind === "Path");

  expect(paths[0]).toMatchObject({
    shadowType: "drop",
    shadows: [{ x: 6, y: 9, blur: 4.5, color: "#0000ff", opacity: 1 }],
  });
  expect(paths[1]?.filters).toMatchObject([{ kind: "blur", value: 5 }]);
});
