import { activePage, readDesign, type Layer, type LayerId } from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";
import { Effect } from "effect";
import { savedText } from "./menu.ts";
import { diceOf, randomPlacementCases } from "./placement-cases.ts";
import { openHtml, type Box } from "./placement-fixture.ts";

/** Set another seed or more trees to search for more cases. */
const seed = Number(process.env["PLACEMENT_SEED"] ?? 1);

const count = Number(process.env["PLACEMENT_TREES"] ?? 2);

type Shot = {
  readonly file: string;
  readonly layers: readonly Layer[];
  /** Where the canvas draws every layer. */
  readonly boxes: ReadonlyMap<string, Box>;
};

const readFile = async (page: Page) => (await savedText(page)) ?? "";

async function shoot(page: Page): Promise<Shot> {
  const file = await readFile(page);
  const { layers } = activePage(await Effect.runPromise(readDesign(file)));

  const boxes = await page.locator(".camera [data-id]").evaluateAll((all) =>
    all.map((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();

      return [element.getAttribute("data-id") ?? "", [x, y, width, height]] as const;
    }),
  );

  return { file, layers, boxes: new Map(boxes) };
}

const row = (page: Page, name: string) =>
  page.locator(".left .item").filter({ hasText: new RegExp(`^${name.replaceAll(".", "\\.")}$`) });

const middle = ([x, y, width, height]: Box) => [x + width / 2, y + height / 2] as const;

async function drag(page: Page, box: Box, to: readonly [x: number, y: number]) {
  const [x, y] = middle(box);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move((x + to[0]) / 2, (y + to[1]) / 2, { steps: 4 });
  await page.mouse.move(...to, { steps: 4 });
  await page.mouse.up();
}

type Target = { readonly layer: Layer; readonly box: Box; readonly shot: Shot };

type Action = {
  readonly run: (page: Page, target: Target) => Promise<void>;
  /** Which layers have to stay where they are on the screen. */
  readonly keeps: "all" | "selected" | "none";
  readonly when?: (layer: Layer, parent: Layer) => boolean;
  /** Whether the children of the layer can change too. */
  readonly children?: true;
  /** Select the next layer in the same parent too. */
  readonly pair?: true;
  /** Press on the layer, which only works where nothing lies on top of it. */
  readonly pointer?: true;
  /** Whether the place can turn out to be the old one. */
  readonly idle?: true;
  readonly undos?: number;
};

const press = (keys: string) => (page: Page) => page.keyboard.press(keys);

const stacked = ({ layout }: Layer) => layout !== undefined && layout.direction !== "free";

/** A frame needs more room in a flow than the turned layer that it goes around. */
const upright = ({ rotation }: Layer) => rotation === 0;

const actions = {
  "Wrap in flex": {
    run: press("Shift+KeyA"),
    keeps: "all",
    when: (layer) => (layer.kind !== "Frame" || stacked(layer)) && upright(layer),
  },
  "Add flex": {
    run: press("Shift+KeyA"),
    keeps: "none",
    children: true,
    when: (layer) => layer.kind === "Frame" && !stacked(layer),
  },
  "Frame selection": { run: press("ControlOrMeta+Alt+KeyG"), keeps: "all", when: upright },
  "Frame selection around two": {
    run: press("ControlOrMeta+Alt+KeyG"),
    keeps: "none",
    pair: true,
  },
  "Frame selection and Ungroup": {
    run: async (page) => {
      await page.keyboard.press("ControlOrMeta+Alt+KeyG");
      await page.keyboard.press("ControlOrMeta+Shift+KeyG");
    },
    keeps: "all",
    when: upright,
    undos: 2,
  },
  Group: {
    run: press("ControlOrMeta+KeyG"),
    keeps: "all",
    pair: true,
    when: (_, parent) => !stacked(parent),
  },
  Ungroup: {
    run: press("ControlOrMeta+Shift+KeyG"),
    keeps: "none",
    children: true,
    when: (layer) => layer.kind === "Frame",
  },
  Absolute: {
    run: press("Alt+KeyP"),
    keeps: "selected",
    when: (_, parent) => stacked(parent),
  },
  "Remove flex": { run: press("Alt+Shift+KeyA"), keeps: "all", children: true, when: stacked },
  Duplicate: { run: press("ControlOrMeta+KeyD"), keeps: "none" },
  "Copy and paste": {
    run: async (page) => {
      await page.keyboard.press("ControlOrMeta+KeyC");
      await expect(page.getByText("Copied layers")).toBeVisible();
      await page.keyboard.press("ControlOrMeta+KeyV");
    },
    keeps: "none",
  },
  "Drag out": {
    run: (page, { box }) => drag(page, box, [420, 780]),
    keeps: "none",
    pointer: true,
    idle: true,
  },
  "Drag inside": {
    run: async (page, { box }) => {
      const [x, y] = middle(box);
      await drag(page, box, [x + 47, y + 31]);
    },
    keeps: "none",
    pointer: true,
    idle: true,
  },
  "Move in the list": {
    run: async (page, { layer, shot }) => {
      const other = shot.layers.findLast(
        ({ id, name, parent }) =>
          id !== layer.id && parent !== layer.id && !name.startsWith(layer.name + "."),
      );

      if (other !== undefined) await row(page, layer.name).dragTo(row(page, other.name));
    },
    keeps: "none",
    idle: true,
  },
} satisfies Readonly<Record<string, Action>>;

/** The layers that nothing covers in the middle, where a drag starts. */
async function onTop(page: Page, { boxes }: Shot): Promise<ReadonlySet<string>> {
  const places = [...boxes].map(([id, box]) => ({ id, place: middle(box) }));

  const free = await page.evaluate(
    (all) =>
      all.filter(
        ({ id, place: [x, y] }) =>
          document.elementFromPoint(x, y)?.closest("[data-id]")?.getAttribute("data-id") === id,
      ),
    places,
  );

  return new Set(free.map(({ id }) => id));
}

/** What is different between two versions of a layer. */
function changesOf(before: Layer, after: Layer | undefined): string {
  if (after === undefined) return "nothing";
  const old = new Map(Object.entries(before));

  const changed = Object.entries(after).filter(
    ([key, value]) => JSON.stringify(value) !== JSON.stringify(old.get(key)),
  );

  const lost = [...old.keys()].filter((key) => !Object.hasOwn(after, key));

  return JSON.stringify([...changed, ...lost]);
}

/** Every layer that a command changed or moved, although it had nothing to do with it. */
function surprises(before: Shot, after: Shot, selected: ReadonlySet<LayerId>, action: Action) {
  const now = new Map(after.layers.map((layer) => [layer.id, layer]));

  return before.layers.flatMap((layer) => {
    const { id, name, parent } = layer;

    const concerned =
      selected.has(id) || (action.children === true && parent !== null && selected.has(parent));

    const changed = !concerned && JSON.stringify(layer) !== JSON.stringify(now.get(id));
    const from = before.boxes.get(id)?.map(Math.round);
    const to = after.boxes.get(id)?.map(Math.round);
    const holds = action.keeps === "all" || (action.keeps === "selected" && selected.has(id));
    const moved = holds && from?.some((value, side) => Math.abs(value - (to?.[side] ?? 0)) > 1);

    return [
      ...(changed ? [`${name} changed to ${changesOf(layer, now.get(id))}`] : []),
      ...(moved === true ? [`${name} moved from ${String(from)} to ${String(to)}`] : []),
    ];
  });
}

const expectFile = (page: Page, file: string) =>
  expect.poll(async () => (await readFile(page)) === file).toBe(true);

test.describe.configure({ mode: "parallel" });

for (const [index, { name, html }] of randomPlacementCases(seed, count).entries())
  for (const [label, action] of Object.entries<Action>(actions))
    test(`${label} changes only its own layers in tree ${String(index)}`, async ({
      page,
      context,
    }) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      // The whole layer list fits on this screen, so a drag from one row to another scrolls nothing.
      await page.setViewportSize({ width: 1440, height: 1800 });
      await page.goto("/");
      // Depth belongs to a place in a flow, so a layer that leaves it gets another size.
      await openHtml(page, html.replaceAll("perspective:300px", ""), name);
      const before = await shoot(page);
      const reachable = action.pointer === true ? await onTop(page, before) : undefined;

      const targets = before.layers.flatMap((layer) => {
        const parent = before.layers.find(({ id }) => id === layer.parent);
        const box = before.boxes.get(layer.id);
        const siblings = before.layers.filter((each) => each.parent === layer.parent);
        const next = siblings[siblings.indexOf(layer) + 1];

        return parent === undefined ||
          box === undefined ||
          action.when?.(layer, parent) === false ||
          reachable?.has(layer.id) === false ||
          (action.pair === true && next === undefined)
          ? []
          : [{ layer, box, shot: before, next: action.pair === true ? next : undefined }];
      });

      const [first, ...rest] = targets;
      test.skip(first === undefined, "No layer in this tree fits the command.");

      if (first === undefined) return;
      const target = diceOf(seed * 1009 + index * 31 + label.length).pick([first, ...rest]);
      const { layer, next } = target;
      await row(page, layer.name).click();

      if (next !== undefined) await row(page, next.name).click({ modifiers: ["ControlOrMeta"] });
      await action.run(page, target);

      const changed = expect
        .poll(async () => (await readFile(page)) === before.file, { timeout: 1500 })
        .toBe(false);

      const idle = await changed.then(
        () => false,
        () => true,
      );

      expect(idle && action.idle !== true, `${label} on ${layer.name} does nothing`).toBe(false);

      if (idle) return;
      // The canvas draws a frame later than the file is saved.
      await page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
      );
      const selected = new Set([layer.id, ...(next === undefined ? [] : [next.id])]);
      const found = surprises(before, await shoot(page), selected, action);
      expect(found, `${label} on ${layer.name}`).toEqual([]);
      await page.keyboard.press("ControlOrMeta+KeyZ");

      if (action.undos === 2) await page.keyboard.press("ControlOrMeta+KeyZ");
      await expectFile(page, before.file);
    });
