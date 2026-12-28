/**
 * Measures how long the page is busy after one ordinary edit in small and large files, in the
 * production build. Build first, and keep the machine otherwise quiet:
 *
 *   pnpm --filter @draftroom/editor build
 *   pnpm --filter @draftroom/editor measure:edits [--count 5000] [--tree flat] [--edit move]
 *     [--runs 5] [--room] [--profile <folder>] [--linked] [--instances 300 [--detached]]
 *     [--variables]
 *
 * `--instances` turns the end of the page into that many component instances, a third of them with
 * another instance inside, and adds edits of an instance and of a main component. `--detached`
 * builds the same layers without the links, which is what the instances have to be compared with.
 * `--variables` binds radii to a number variable with a second value in a theme mode, which one
 * frame uses.
 *
 * `--linked` gives every rectangle the same color token and also measures token edits and the
 * nudge after them. In a room it reads a second person's page for each edit as well.
 *
 * `busy` is the main-thread time from the last input event until the page is idle again, so it
 * holds saving and rendering whether they run at once or later. `script` is its JavaScript part.
 */
import { join } from "node:path";
import { parseArgs } from "node:util";
import { chromium, type Browser, type CDPSession, type Page } from "@playwright/test";
import { Effect, Redacted } from "effect";
import {
  ColorTokenId,
  ComponentId,
  fromSheet,
  LayerId,
  newLayer,
  NumberVariableId,
  propagateComponents,
  ThemeModeId,
  writeDesign,
  type DesignFile,
  type Layer,
} from "@draftroom/core";
import { startCollabServer, type CollabServer } from "@draftroom/server";
import {
  createE2eDb,
  prepareE2eDir,
  startStaticEditorServer,
  writeE2eText,
} from "./collab-fixture.ts";

const trees = ["flat", "nested"] as const;

type Tree = (typeof trees)[number];

// Moving comes last, because a dropped layer may cover one that a later edit has to click.
const editNames = ["nudge", "undo", "type", "resize", "color", "text", "move"] as const;

const componentEditNames = ["instance", "main"] as const;

const tokenEditNames = [
  "nudge",
  "recolor",
  "recolor-nudge",
  "delete",
  "undo-delete",
  "delete-nudge",
] as const;

type EditName =
  | (typeof editNames)[number]
  | (typeof componentEditNames)[number]
  | (typeof tokenEditNames)[number];

const { values: options } = parseArgs({
  // pnpm passes the separator on.
  args: process.argv.slice(2).filter((arg) => arg !== "--"),
  options: {
    count: { type: "string", multiple: true },
    tree: { type: "string", multiple: true },
    edit: { type: "string", multiple: true },
    runs: { type: "string", default: "5" },
    room: { type: "boolean", default: false },
    linked: { type: "boolean", default: false },
    instances: { type: "string", default: "0" },
    detached: { type: "boolean", default: false },
    variables: { type: "boolean", default: false },
    profile: { type: "string" },
  },
});

const cell = 24;

/** Every tenth layer is a text, so that a page has the usual mix of paint and type. */
function leaf(index: number, x: number, y: number, parent: LayerId | null): Layer {
  const text = index % 10 === 3;
  const id = LayerId.make("layer-" + String(index));

  const layer = newLayer(
    id,
    text ? "Text" : "Rectangle",
    { x, y, width: cell - 6, height: cell - 6 },
    parent,
  );

  return { ...layer, name: "Layer " + String(index), ...(text && { text: "Aa", fontSize: 12 }) };
}

/** All layers on the page itself. */
function flat(count: number): Layer[] {
  const columns = Math.ceil(Math.sqrt(count * 1.6));

  return Array.from({ length: count }, (_, index) =>
    leaf(index, (index % columns) * cell, Math.floor(index / columns) * cell, null),
  );
}

/** Artboards of a hundred layers: nine sections with ten leaves each. */
function nested(count: number): Layer[] {
  const layers: Layer[] = [];
  const boards = Math.ceil(count / 100);
  const columns = Math.ceil(Math.sqrt(boards * 1.6));
  const width = 5 * cell + 12;
  const height = 2 * cell + 12;

  for (let board = 0; board < boards; board += 1) {
    const frame = newLayer(LayerId.make("board-" + String(board)), "Frame", {
      x: (board % columns) * (3 * width + 60),
      y: Math.floor(board / columns) * (3 * height + 60),
      width: 3 * width + 20,
      height: 3 * height + 20,
    });

    layers.push({ ...frame, name: "Board " + String(board) });

    for (let section = 0; section < 9; section += 1) {
      const inner = newLayer(
        LayerId.make("section-" + String(board) + "-" + String(section)),
        "Frame",
        {
          x: 10 + (section % 3) * width,
          y: 10 + Math.floor(section / 3) * height,
          width: width - 6,
          height: height - 6,
        },
        frame.id,
      );

      layers.push({ ...inner, fill: "#eeeef6" });

      for (let index = 0; index < 10; index += 1)
        layers.push(
          leaf(
            board * 100 + section * 10 + index,
            6 + (index % 5) * cell,
            6 + Math.floor(index / 5) * cell,
            inner.id,
          ),
        );
    }
  }

  return layers.slice(0, count);
}

const badge = ComponentId.make("badge");

const card = ComponentId.make("card");

const named = (id: string) => LayerId.make(id);

const boxOf = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

/** A badge of two layers, and a card of six that holds a badge. */
function mains(): Layer[] {
  const top = -200;

  return [
    {
      ...newLayer(named("badge"), "Frame", boxOf(0, top, 40, 20)),
      componentId: badge,
      fill: "#dcfce7",
    },
    { ...newLayer(named("badge-dot"), "Ellipse", boxOf(6, 6, 8, 8), named("badge")) },
    { ...newLayer(named("card"), "Frame", boxOf(80, top, 90, 60)), componentId: card },
    { ...newLayer(named("card-picture"), "Rectangle", boxOf(6, 6, 30, 30), named("card")) },
    {
      ...newLayer(named("card-title"), "Text", boxOf(42, 6, 40, 16), named("card")),
      text: "Card",
      fontSize: 12,
    },
    {
      ...newLayer(named("card-badge"), "Frame", boxOf(42, 30, 40, 20), named("card")),
      instanceOf: badge,
    },
  ];
}

/** Add instances under a page and give each its layers. Every third one is a card. */
function withInstances(layers: readonly Layer[], amount: number): Layer[] {
  const bottom = Math.max(...layers.map((layer) => layer.y + layer.height)) + 40;

  const instances = Array.from({ length: amount }, (_, index) => {
    const size = { width: 90, height: 60 };
    const at = { x: (index % 24) * 100, y: bottom + Math.floor(index / 24) * 70, ...size };
    const id = LayerId.make("instance-" + String(index));

    return { ...newLayer(id, "Frame", at), instanceOf: index % 3 === 0 ? card : badge };
  });

  const bare = fromSheet({ version: 1, name: "", layers: [...mains(), ...layers, ...instances] });
  const [{ layers: settled }] = propagateComponents(bare, bare).pages;

  if (settled.length < layers.length + amount * 2) throw new Error("The instances stayed empty");

  return [...settled];
}

/** The same layers with nothing that ties them to a component. */
function detached({
  componentId: _component,
  instanceOf: _instance,
  sourceNodeId: _source,
  overrides: _overrides,
  ...layer
}: Layer): Layer {
  return layer;
}

function pageLayers(tree: Tree, count: number): readonly Layer[] {
  const amount = Number(options.instances);
  const build = tree === "flat" ? flat : nested;

  if (amount === 0) return build(count);
  const added = withInstances(build(10), amount).length - 10;
  const layers = withInstances(build(count - added), amount);

  return options.detached ? layers.map(detached) : layers;
}

/** The layer to edit. Layers 3, 13, 23 and so on are the texts. */
function targetOf(name: EditName, run: number): string {
  if (name === "instance") return "instance-" + String(1 + run * 3);

  if (name === "main") return "badge-dot";

  return "layer-" + String((name === "text" || name === "type" ? 3 : 5) + run * 10);
}

/** Bind the radius of every rectangle, and show one frame in the other mode. */
function withVariables(design: DesignFile): DesignFile {
  const radius = NumberVariableId.make("radius");
  const dark = ThemeModeId.make("dark");
  const [page] = design.pages;
  const frame = page.layers.findLast((layer) => layer.kind === "Frame" && layer.parent === null);

  const bound = page.layers.map((layer) => {
    const isBound = layer.kind === "Rectangle" && layer.sourceNodeId === undefined;

    return {
      ...layer,
      ...(isBound && { radius: 4, numberBindings: { radius } }),
      ...(layer.id === frame?.id && { themeMode: dark }),
    };
  });

  const next: DesignFile = {
    ...design,
    pages: [{ ...page, layers: bound }],
    numberVariables: [
      { id: radius, name: "Radius", value: 4, overrides: [{ modeId: dark, value: 8 }] },
    ],
    themeModes: [{ id: dark, name: "Dark" }],
  };

  return propagateComponents(next, next);
}

function file(tree: Tree, count: number): DesignFile {
  const layers = pageLayers(tree, count);
  const bare = fromSheet({ version: 1, name: tree + " " + String(count), layers });
  const plain = options.variables ? withVariables(bare) : bare;

  if (!options.linked) return plain;
  const brand = ColorTokenId.make("brand");
  const [page] = plain.pages;

  const linked = page.layers.map((layer) =>
    layer.kind === "Rectangle" ? { ...layer, fill: "#2563eb", fillToken: brand } : layer,
  );

  return {
    ...plain,
    pages: [{ ...page, layers: linked }],
    colorTokens: [{ id: brand, name: "Brand", value: "#2563eb" }],
  };
}

type Reading = { readonly busy: number; readonly script: number };

async function counters(cdp: CDPSession) {
  const { metrics } = await cdp.send("Performance.getMetrics");
  const seconds = new Map(metrics.map(({ name, value }) => [name, value]));

  return {
    busy: (seconds.get("TaskDuration") ?? 0) * 1000,
    script: (seconds.get("ScriptDuration") ?? 0) * 1000,
  };
}

/** Wait until the page has done nothing worth mentioning for a while. */
async function settle(page: Page, cdp: CDPSession, last?: Reading, quiet = 0): Promise<Reading> {
  const next = await counters(cdp);
  const still = last !== undefined && next.busy - last.busy < 6 ? quiet + 1 : 0;

  if (still === 3) return next;
  await page.waitForTimeout(80);

  return settle(page, cdp, next, still);
}

async function center(page: Page, id: string) {
  const box = await page.locator('[data-testid="canvas"] [data-id="' + id + '"]').boundingBox();

  if (box === null) throw new Error("Layer " + id + " is not on the canvas");

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Select a layer by a click, also inside frames unless `outer` asks for the frame itself. */
async function select(page: Page, id: string, outer = false) {
  const at = await center(page, id);
  await page.keyboard.press("Escape");

  if (!outer) await page.keyboard.down("Control");
  await page.mouse.click(at.x, at.y);

  if (!outer) await page.keyboard.up("Control");
}

async function openToken(page: Page) {
  await page.getByRole("button", { name: /^Edit (fill|color) token$/ }).click();
}

async function recolor(page: Page, run: number) {
  await openToken(page);
  const field = page.getByLabel("Token hex");
  await field.fill("#e1" + String(10 + run) + "48");
  await field.press("Enter");
}

/**
 * Do everything up to the event that commits the edit.
 *
 * @returns The last step, which is the one to measure.
 */
async function prepare(page: Page, name: EditName, run: number): Promise<() => Promise<void>> {
  const id = targetOf(name, run);

  const pick = () =>
    options.linked
      ? page.getByRole("button", { name: "Layer " + String(4 + run), exact: true }).click()
      : select(page, id, name === "instance");

  await pick();

  switch (name) {
    case "move": {
      const { x, y } = await center(page, id);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 6, y + 6);
      await page.mouse.move(x + 13, y + 9);
      // Let the last preview finish. The drop is what counts here.
      await page.waitForTimeout(150);

      return () => page.mouse.up();
    }

    case "undo": {
      await page.keyboard.press("ArrowRight");

      return () => page.keyboard.press("Control+z");
    }

    case "type": {
      const { x, y } = await center(page, id);
      await page.mouse.dblclick(x, y);
      await page.keyboard.type("B");

      return () => page.keyboard.type("c");
    }

    case "nudge":
    case "instance":
    case "main":
      return () => page.keyboard.press("ArrowRight");
    case "resize": {
      await page.getByLabel("width", { exact: true }).fill(String(20 + run));

      return () => page.keyboard.press("Enter");
    }

    case "color": {
      await page.getByLabel("Fill hex").fill("#2040" + String(60 + run));

      return () => page.keyboard.press("Enter");
    }

    case "text": {
      const field = page.getByLabel("Text content");
      await field.fill("Bb " + String(run));

      return () => field.blur();
    }

    case "recolor": {
      await recolor(page, run);

      return () => page.getByRole("button", { name: "Save token" }).click();
    }

    case "recolor-nudge": {
      await recolor(page, 40 + run);
      await page.getByRole("button", { name: "Save token" }).click();
      await pick();

      return () => page.keyboard.press("ArrowRight");
    }

    case "delete": {
      await openToken(page);

      return () => page.getByRole("button", { name: "Delete color token" }).click();
    }

    case "undo-delete": {
      await openToken(page);
      await page.getByRole("button", { name: "Delete color token" }).click();

      return () => page.getByLabel("Undo", { exact: true }).click();
    }

    case "delete-nudge": {
      await openToken(page);
      await page.getByRole("button", { name: "Delete color token" }).click();
      await pick();

      return () => page.keyboard.press("ArrowRight");
    }
  }

  return name satisfies never;
}

function median(values: readonly number[]): number {
  const sorted = values.toSorted((a, b) => a - b);

  return sorted[Math.floor(sorted.length / 2)] ?? Number.NaN;
}

type Peer = { readonly page: Page; readonly cdp: CDPSession };

type Readings = { readonly own: Reading; readonly peer?: Reading };

const spent = (before: Reading, after: Reading): Reading => ({
  busy: after.busy - before.busy,
  script: after.script - before.script,
});

/** Steps to take back, so that the next run finds the token again. */
const undoSteps = { delete: 1, "delete-nudge": 2 } as const;

/** Make one edit. Later runs work on a file that has some history. */
async function measureOnce(
  page: Page,
  cdp: CDPSession,
  { name, run, profile }: { name: EditName; run: number; profile: string | undefined },
  peer: Peer | undefined,
): Promise<Readings> {
  const commit = await prepare(page, name, run);
  const before = await settle(page, cdp);
  const peerBefore = peer === undefined ? undefined : await settle(peer.page, peer.cdp);

  if (profile !== undefined) await cdp.send("Profiler.start");
  await commit();
  const after = await settle(page, cdp);

  if (profile !== undefined)
    await writeE2eText(profile, JSON.stringify((await cdp.send("Profiler.stop")).profile));

  const peerAfter = peer === undefined ? undefined : await settle(peer.page, peer.cdp);
  const undo = page.getByLabel("Undo", { exact: true });

  if (name === "type") {
    await page.keyboard.press("Escape");
    await settle(page, cdp);
  }

  if (name !== "undo" && name !== "undo-delete" && (await undo.isDisabled()))
    throw new Error(name + " did not change the document");

  if (name === "delete" || name === "delete-nudge") {
    await undo.click();

    if (undoSteps[name] === 2) await undo.click();
    await settle(page, cdp);
  }

  return {
    own: spent(before, after),
    ...(peerBefore !== undefined &&
      peerAfter !== undefined && { peer: spent(peerBefore, peerAfter) }),
  };
}

/** Run the jobs one after another, because two at once would disturb each other. */
function inTurn<Item, Result>(items: readonly Item[], job: (item: Item) => Promise<Result>) {
  return Effect.runPromise(Effect.forEach(items, (item) => Effect.promise(() => job(item))));
}

function report(label: string, name: string, readings: readonly Reading[]) {
  const busy = readings.map((reading) => reading.busy);
  const script = readings.map((reading) => reading.script);

  console.log(
    [
      label.padEnd(options.instances === "0" ? 18 : 34),
      name.padEnd(options.linked ? 20 : 8),
      "busy " + median(busy).toFixed(0).padStart(5) + " ms",
      "script " + median(script).toFixed(0).padStart(5) + " ms",
      "(busy " + Math.min(...busy).toFixed(0) + "–" + Math.max(...busy).toFixed(0) + ")",
    ].join("  "),
  );
}

type Job = {
  readonly label: string;
  readonly names: readonly EditName[];
  readonly runs: number;
  readonly peerPage?: Page | undefined;
};

async function measure(page: Page, { label, names, runs, peerPage }: Job) {
  const cdp = await page.context().newCDPSession(page);
  const folder = options.profile;
  await cdp.send("Performance.enable");

  if (folder !== undefined) {
    await prepareE2eDir(folder);
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
  }

  await settle(page, cdp);
  let peer: Peer | undefined;

  if (peerPage !== undefined) {
    peer = { page: peerPage, cdp: await peerPage.context().newCDPSession(peerPage) };
    await peer.cdp.send("Performance.enable");
  }

  await inTurn(names, async (name) => {
    const all = await inTurn(
      Array.from({ length: runs + 1 }, (_, run) => run),
      (run) =>
        measureOnce(
          page,
          cdp,
          {
            name,
            run,
            profile:
              folder !== undefined && run === runs
                ? join(folder, label.replaceAll(" ", "-") + "-" + name + ".cpuprofile")
                : undefined,
          },
          peer,
        ),
    );

    // The first run warms the code up.
    const readings = all.slice(1);
    report(
      label,
      name,
      readings.map(({ own }) => own),
    );
    const seen = readings.flatMap((reading) => reading.peer ?? []);

    if (seen.length > 0) report(label, name + " (peer)", seen);
  });
}

const viewport = { width: 1440, height: 900 };

async function openLocal(browser: Browser, url: string, design: DesignFile) {
  const page = await browser.newPage({ viewport });
  await page.goto(url);
  await page.getByLabel("Open file").setInputFiles({
    name: "large.draftroom.json",
    mimeType: "application/json",
    buffer: Buffer.from(Effect.runSync(writeDesign(design))),
  });

  return page;
}

/** Open one room for one person, or for two with `--linked`. */
async function openRoom(
  browser: Browser,
  url: string,
  server: CollabServer,
  design: DesignFile,
): Promise<readonly Page[]> {
  const room = await server.createRoom({ design });

  const params = new URLSearchParams({
    room: room.roomId,
    token: Redacted.value(room.editorToken),
    server: server.wsUrl,
    name: "Ada",
    color: "#6346ed",
  });

  return inTurn(options.linked ? [1, 2] : [1], async () => {
    const page = await browser.newPage({ viewport });
    await page.goto(url + "/#" + params.toString());
    await page.locator('[data-collab-status="synced"]').waitFor();

    return page;
  });
}

function chosen<Name extends string>(all: readonly Name[], picked: readonly string[] | undefined) {
  return picked === undefined ? all : all.filter((name) => picked.includes(name));
}

async function main() {
  const runs = Number(options.runs);
  const counts = (options.count ?? ["100", "1000", "5000"]).map(Number);

  const names: readonly EditName[] = options.linked
    ? chosen(tokenEditNames, options.edit)
    : chosen(
        Number(options.instances) === 0 || options.detached
          ? editNames
          : [...editNames, ...componentEditNames],
        options.edit,
      );

  const editor = await startStaticEditorServer();
  const db = await createE2eDb();
  const server = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath: db.dbPath });
  const browser = await chromium.launch();

  try {
    const files = chosen(trees, options.tree).flatMap((tree) =>
      counts.map((count) => ({ tree, count })),
    );

    await inTurn(files, async ({ tree, count }) => {
      const design = file(tree, count);

      const [page, peerPage] = options.room
        ? await openRoom(browser, editor.url, server, design)
        : [await openLocal(browser, editor.url, design)];

      if (page === undefined) throw new Error("Expected a page");

      await page.locator('[data-testid="canvas"] [data-id="layer-5"]').waitFor();
      await page.keyboard.press("Shift+1");

      const label = [
        tree,
        String(count),
        ...(options.instances === "0" ? [] : [options.detached ? "detached" : "instances"]),
        ...(options.variables ? ["variables"] : []),
        ...(options.room ? ["room"] : []),
      ].join(" ");

      await measure(page, { label, names, runs, peerPage });
      await peerPage?.close();
      await page.close();
    });
  } finally {
    await browser.close();
    await editor.close();
    await server.close();
    await db.remove();
  }
}

await main();
