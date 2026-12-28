/**
 * Measures how long the page is busy after one ordinary edit in small and large files, in the
 * production build. Build first, and keep the machine otherwise quiet:
 *
 *   pnpm --filter @draftroom/editor build
 *   pnpm --filter @draftroom/editor measure:edits [--count 5000] [--tree flat] [--edit move]
 *     [--runs 5] [--room] [--profile <folder>] [--linked]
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
  fromSheet,
  LayerId,
  newLayer,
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
const editNames = ["nudge", "resize", "color", "text", "move"] as const;

const tokenEditNames = ["nudge", "recolor", "recolor-nudge", "delete", "delete-nudge"] as const;

type EditName = (typeof editNames)[number] | (typeof tokenEditNames)[number];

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

function file(tree: Tree, count: number): DesignFile {
  const layers = tree === "flat" ? flat(count) : nested(count);

  const plain = fromSheet({ version: 1, name: tree + " " + String(count), layers });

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

/** Select a layer by a click, also inside frames. */
async function select(page: Page, id: string) {
  const at = await center(page, id);
  await page.keyboard.press("Escape");
  await page.keyboard.down("Control");
  await page.mouse.click(at.x, at.y);
  await page.keyboard.up("Control");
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
  // Layers 3, 13, 23 and so on are the texts.
  const id = "layer-" + String(name === "text" ? 3 + run * 10 : 5 + run * 10);

  const pick = () =>
    options.linked
      ? page.getByRole("button", { name: "Layer " + String(4 + run), exact: true }).click()
      : select(page, id);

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

    case "nudge":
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

  if (await undo.isDisabled()) throw new Error(name + " did not change the document");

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
      label.padEnd(18),
      name.padEnd(options.linked ? 20 : 7),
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
    : chosen(editNames, options.edit);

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
      const label = [tree, String(count), ...(options.room ? ["room"] : [])].join(" ");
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
