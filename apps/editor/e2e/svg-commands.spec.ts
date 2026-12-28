import { expect, test, type Page } from "@playwright/test";
import { activePage, LayerId, newLayer, readDesign, type Layer, type Sheet } from "@draftroom/core";
import { Effect, Struct } from "effect";
import { randomFrom, type Random } from "../../../packages/core/src/random-layers.ts";
import { commands, type CommandId } from "../src/commands.ts";
import { selectLayer } from "./color-picker-page.ts";
import { inTurn } from "./in-turn.ts";
import { savedText } from "./menu.ts";

/** Commands that change the selection. Both pages follow the same way through the layers. */
const ways = [
  "select-all",
  "select-others",
  "select-parent",
  "select-children",
  "select-next",
  "select-previous",
] as const;

/** Every command that edits layers and has a shortcut. Copying styles moves them on purpose. */
const edits = commands.filter(
  ({ id, group, keys }) =>
    keys.length > 0 &&
    ((group === "Edit" &&
      ["undo", "redo", "duplicate", "delete", "paste-over", "paste-replace"].includes(id)) ||
      group === "Arrange" ||
      group === "Alignment" ||
      group === "Layout" ||
      id === "create-component" ||
      id === "detach-instance"),
);

const nudges = ["ArrowLeft", "Shift+ArrowDown", "Digit5"];

const chord = (keys: readonly string[]) =>
  (keys[0] ?? "").replace("Mod+", "Control+").replace("Ctrl+", "Control+");

const keyOf = (id: string) => chord(commands.find((command) => command.id === id)?.keys ?? []);

const groupLook = [
  "fill",
  "fillEnabled",
  "fillOpacity",
  "fillStack",
  "border",
  "outline",
  "shadows",
  "radius",
  "drawing",
] as const;

/** Styles that an ordinary group could not even store in the first version of SVG styles. */
const styles: Partial<Layer> = {
  fillEnabled: true,
  fill: {
    kind: "linear",
    angle: 90,
    stops: [
      { color: "#ffeecc", position: 0, opacity: 1 },
      { color: "#0f766e", position: 100, opacity: 1 },
    ],
  },
  fillStack: { above: [{ fill: "#6346ed", fillEnabled: true, fillOpacity: 0.3 }], below: [] },
  radius: { topLeft: 20, topRight: 20, bottomRight: 0, bottomLeft: 0 },
  border: { width: 4, color: "#cc3300", placement: "outside", enabled: true },
  outline: { width: 2, color: "#0000ff", offset: 3, enabled: true },
  shadows: [
    {
      x: 0,
      y: 8,
      blur: 12,
      spread: 0,
      color: "#111111",
      opacity: 0.4,
      inset: false,
      visible: true,
    },
  ],
};

function path(name: string, parent: LayerId, x: number, y: number): Layer {
  return {
    ...newLayer(LayerId.make(name), "Path", { x, y, width: 60, height: 50 }, parent),
    name,
    fill: "#0f766e",
    fillEnabled: true,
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
  };
}

function board(styled: boolean, overflow: "hidden" | "visible"): readonly Layer[] {
  const outer = LayerId.make("Icon");
  const inner = LayerId.make("Inner");

  const group = (id: LayerId, parent: LayerId | null, x: number, y: number): Layer => ({
    ...newLayer(id, "Frame", { x, y, width: 220, height: 160 }, parent),
    name: id,
    group: true,
    overflow,
    fillEnabled: false,
    ...(styled && styles),
  });

  return [
    group(outer, null, -320, -240),
    path("First", outer, 0, 0),
    group(inner, outer, 0, 0),
    path("Deep", inner, 0, 0),
    path("Deeper", inner, 160, 110),
    path("Last", outer, 90, 70),
    {
      ...newLayer(LayerId.make("Tile"), "Rectangle", { x: 40, y: -240, width: 90, height: 90 }),
      name: "Tile",
    },
  ];
}

async function open(page: Page, layers: readonly Layer[]) {
  await page.bringToFront();
  await page.getByLabel("Open file", { exact: true }).setInputFiles({
    name: "Commands.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, name: "Commands", layers } satisfies Sheet)),
  });
  // The file replaces the one from the last round, so wait for exactly these layers.
  await expect(page.locator(".camera [data-id]")).toHaveCount(layers.length);
  await expect
    .poll(async () => (await saved(page)).map(({ id }) => id))
    .toEqual(layers.map(({ id }) => id));
}

async function saved(page: Page) {
  const raw = await savedText(page);

  if (raw === null) throw new Error("Missing saved document");

  return activePage(await Effect.runPromise(readDesign(raw))).layers;
}

/** The layers without the styles of groups. New IDs are random, so places stand in for them. */
function structure(layers: readonly Layer[]) {
  const places = new Map(layers.map((layer, index) => [layer.id, index]));

  return layers.map((layer) => ({
    ...Struct.omit(layer, layer.group === true ? ["id", "parent", ...groupLook] : ["id", "parent"]),
    parent: layer.parent === null ? null : places.get(layer.parent),
    sourceNodeId: layer.sourceNodeId === undefined ? undefined : places.get(layer.sourceNodeId),
    componentId: layer.componentId !== undefined,
    instanceOf: layer.instanceOf !== undefined,
  }));
}

const keys = [...edits.map(({ keys: all }) => chord(all)), ...nudges];

/** Names of one to three layers in the same parent, since most commands need that. */
function siblings(random: Random, layers: readonly Layer[]): ReadonlySet<string> {
  const inside = layers.filter(({ parent }) => parent !== null);
  const first = random.pick(random.chance(0.8) && inside.length > 0 ? inside : layers);

  const names = layers.flatMap(({ name, parent }) => (parent === first?.parent ? [name] : []));

  return new Set([
    first?.name ?? "Icon",
    ...Array.from({ length: random.below(3) }, () => random.pick(names) ?? "Icon"),
  ]);
}

/** What has to come first for a command to have something to act on. */
const leads = {
  undo: ["ArrowLeft"],
  redo: ["ArrowLeft", keyOf("undo")],
  "paste-over": ["Control+c"],
  "paste-replace": ["Control+c"],
  "detach-instance": [keyOf("create-component"), keyOf("duplicate")],
} satisfies Partial<Record<CommandId, readonly string[]>>;

const leadOf = new Map(Object.entries(leads).map(([id, lead]) => [keyOf(id), lead]));

/** Keys pressed between two fresh boards, so that commands also meet what others made. */
const perBoard = 2;

const parts = 8;

for (let part = 0; part < parts; part += 1) {
  test(
    "every command does the same in a styled SVG as in a plain one, part " + String(part + 1),
    async ({ browser }) => {
      // About 15 seconds alone, and more than a minute beside other suites.
      test.setTimeout(180_000);

      // Pages of one context would save their files in the same place.
      const contexts = await Promise.all(
        ["styled", "plain"].map(() =>
          browser.newContext({
            viewport: { width: 1484, height: 1066 },
            permissions: ["clipboard-read", "clipboard-write"],
          }),
        ),
      );

      const [page, plain] = await Promise.all(contexts.map((context) => context.newPage()));

      if (page === undefined || plain === undefined) throw new Error("Expected two pages");
      const pages = [page, plain];
      const random = randomFrom((part + 1) * 7919);

      const own = keys
        .filter((_, index) => index % parts === part)
        .flatMap((key) => [
          { key, order: random.below(1000) },
          { key, order: random.below(1000) },
          { key, order: random.below(1000) },
        ])
        .toSorted((a, b) => a.order - b.order);

      const done: string[] = [];
      const changing: string[] = [];

      await inTurn(pages, async (target) => {
        await target.goto("/");
      });

      await inTurn([...own.entries()], async ([index, { key }]) => {
        if (index % perBoard === 0) {
          const overflow = random.pick(["hidden", "visible"] as const) ?? "hidden";
          await open(page, board(true, overflow));
          await open(plain, board(false, overflow));
          done.length = 0;
        }

        const before = await saved(page);
        const chosen = siblings(random, before);
        const lead = leadOf.get(key) ?? [];
        const way = random.chance(0.3) ? [keyOf(random.pick(ways) ?? "select-all")] : [];
        const pressed = [...way, ...lead, key];
        done.push([...chosen].join(" + "), ...pressed);

        await inTurn(pages, async (target) => {
          await target.bringToFront();

          await inTurn([...[...chosen].entries()], ([place, name]) =>
            selectLayer(target, name, place > 0),
          );

          await inTurn(pressed, async (one) => {
            await target.keyboard.press(one);

            // Both pages share one clipboard, and it takes a moment.
            if (lead.includes("Control+c")) await target.waitForTimeout(60);
          });
        });

        const now = structure(await saved(page));
        expect(now, done.join(", ")).toEqual(structure(await saved(plain)));
        await expect(page.locator("output.status")).not.toHaveText("Invalid edit");

        if (JSON.stringify(now) !== JSON.stringify(structure(before))) changing.push(key);
      });

      // Not every command acts on every selection, but many do.
      expect(changing.length).toBeGreaterThan(own.length / 6);
      await Promise.all(contexts.map((context) => context.close()));
    },
  );
}
