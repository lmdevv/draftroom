import { fromSheet } from "@draftroom/core";
import { startCollabServer, type CollabServer } from "@draftroom/server";
import { expect, test, type Page } from "@playwright/test";
import { Redacted } from "effect";
import { createE2eDb } from "./collab-fixture.ts";
import {
  board,
  join,
  leave,
  openFromDisk,
  openFromLibrary,
  openLink,
  shareFile,
  status,
  synced,
} from "./file-library.ts";
import { addPage, openFiles, pick, savedFiles } from "./menu.ts";

// More seeds or longer runs, for example DRAFTROOM_RANDOM_SEEDS=5,6,7 DRAFTROOM_RANDOM_STEPS=60.
const seeds = (process.env.DRAFTROOM_RANDOM_SEEDS ?? "1,2").split(",").map(Number);

const steps = Number(process.env.DRAFTROOM_RANDOM_STEPS ?? "16");

/** What storage must have for one file. Equal versions of a file have equal content. */
type StoredFile = { name: string; pages: number; archived: boolean; version: number };

type OpenRoom = {
  readonly url: string;
  pages: number;
  readonly name: string;
  /** The file that was shared, and its version and name at that moment. */
  readonly from?: { readonly file: StoredFile; readonly version: number; readonly name: string };
};

type Tab = {
  readonly page: Page;
  file: StoredFile;
  /** The version of the file that this tab read or wrote last. */
  version: number;
  /** The versions that undo can go back to. */
  undo: number[];
  room: OpenRoom | undefined;
  /** Edits that only this tab has, because another tab changed the open file first. */
  unsaved: number;
};

const pageCount = (page: Page) => page.getByRole("button", { name: /^Switch to / });

/** The name and the number of pages of every stored file, without the editor's help. */
async function filesInStorage(page: Page) {
  const entries = new Map(await savedFiles(page));
  const files: string[] = [];

  for (const [key, text] of entries) {
    const id = /^draftroom\.files\.v2\.design:(?<id>.*)$/.exec(key)?.groups?.id;

    if (id === undefined && key !== "draftroom.document.v1") continue;
    const record = entries.get("draftroom.files.v2.file:" + (id ?? "first")) ?? "{}";
    const pages = text.split('"layers":[').length - 1;
    const name = /"name":"(?<name>[^"]*)"/.exec(record)?.groups?.name;
    files.push([name, pages, record.includes('"archived":true')].join(" | "));
  }

  return files.toSorted();
}

/** A small generator with a seed, so that a failure can be repeated. */
function random(seed: number) {
  let value = seed;

  return (below: number) => {
    value = (Math.imul(value, 1_664_525) + 1_013_904_223) >>> 0;

    return Math.floor((value / 2 ** 32) * below);
  };
}

/** Two tabs, and what must be stored after each of their actions. */
class Model {
  readonly files: StoredFile[] = [];
  readonly tabs: Tab[] = [];
  readonly log: string[] = [];
  readonly server: CollabServer;
  readonly shared: OpenRoom;
  readonly pick: (below: number) => number;
  count = 0;

  constructor(server: CollabServer, shared: OpenRoom, seed: number) {
    this.server = server;
    this.shared = shared;
    this.pick = random(seed);
  }

  newVersion() {
    this.count += 1;

    return this.count;
  }

  one<A>(items: readonly A[]): A | undefined {
    return items[this.pick(items.length)];
  }

  /** A file that the list of a tab can act on. */
  other({ file }: Tab, archived = false) {
    return this.one(this.files.filter((item) => item !== file && item.archived === archived));
  }

  show(tab: Tab, file: StoredFile) {
    tab.file = file;
    tab.version = file.version;
    tab.undo = [];
    tab.unsaved = 0;
  }

  async edit(tab: Tab) {
    if (tab.room !== undefined) {
      await expect(pageCount(tab.page)).toHaveCount(tab.room.pages);
      await addPage(tab.page);
      tab.room.pages += 1;
      await expect(pageCount(tab.page)).toHaveCount(tab.room.pages);
      await synced(tab.page);

      return;
    }

    await addPage(tab.page);

    if (tab.version !== tab.file.version) {
      tab.unsaved += 1;
      await expect(status(tab.page)).toContainText("Files changed in another tab");

      return;
    }

    await expect(status(tab.page)).toHaveAttribute("data-autosave", "ready");
    // The other tab can undo its change. Then the edits that had to wait are saved too.
    tab.undo = tab.unsaved > 0 ? [] : [...tab.undo, tab.version];
    tab.file.pages += 1 + tab.unsaved;
    tab.unsaved = 0;
    tab.file.version = this.newVersion();
    tab.version = tab.file.version;
  }

  async undo(tab: Tab) {
    const before = tab.undo.at(-1);

    if (tab.room !== undefined || before === undefined || tab.version !== tab.file.version) return;
    await tab.page.getByRole("button", { name: "Undo", exact: true }).click();
    tab.file.pages -= 1;
    tab.file.version = before;
    tab.version = before;
    tab.undo.pop();
  }

  async create(tab: Tab) {
    if (tab.room !== undefined || tab.unsaved > 0) return;
    this.count += 1;
    const name = "File " + String(this.count);
    await openFromDisk(tab.page, name, [board("b" + String(this.count))]);
    const file = { name, pages: 1, archived: false, version: 0 };
    this.files.push(file);
    this.show(tab, file);
  }

  async open(tab: Tab) {
    const file = this.other(tab);

    if (tab.room !== undefined || tab.unsaved > 0 || file === undefined) return;
    await openFromLibrary(tab.page, file.name);
    this.show(tab, file);
    await expect(pageCount(tab.page)).toHaveCount(file.pages);
  }

  async list(tab: Tab, command: "Rename" | "Archive" | "Restore") {
    const file = this.other(tab, command === "Restore");

    if (tab.room !== undefined || tab.unsaved > 0 || file === undefined) return;
    const { page } = tab;
    await openFiles(page);
    const card = page.getByRole("button", { name: "Open " + file.name, exact: true });

    if (command === "Restore") {
      await page.getByText(/^Archived items/).click();
      await page.getByRole("button", { name: "Restore file " + file.name, exact: true }).click();
      await expect(card).toBeVisible();
      file.archived = false;
    } else {
      await card.click({ button: "right" });
      await pick(page, command);

      if (command === "Archive") file.archived = true;
      else {
        this.count += 1;
        file.name = "Name " + String(this.count);
        await page.getByLabel("File name", { exact: true }).fill(file.name);
        await page.getByLabel("File name", { exact: true }).press("Enter");
      }

      await expect(card).toHaveCount(0);
    }

    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }

  async reload(tab: Tab) {
    const { page, room, file } = tab;

    if (room !== undefined) {
      // The address of a room has no credentials, so a guest comes back with the link.
      if (room === this.shared) await openLink(page, room.url);
      else await page.reload();

      await synced(page);
      await expect(pageCount(page)).toHaveCount(room.pages);

      return;
    }

    await page.reload();
    const title = page.getByLabel("Document name");
    await expect(title).toBeVisible();

    if (!file.archived) await expect(title).toHaveValue(file.name);
    const name = await title.inputValue();
    const open = this.files.find((item) => item.name === name);

    if (open === undefined) throw new Error("A reload opened an unknown file: " + name);
    this.show(tab, open);
    await expect(pageCount(page)).toHaveCount(open.pages);
  }

  async share(tab: Tab) {
    if (tab.room !== undefined || tab.unsaved > 0 || tab.version !== tab.file.version) return;
    const url = await shareFile(tab.page, this.server);
    const { file, version } = tab;
    const { name, pages } = file;
    tab.room = { url, pages, name, from: { file, version, name } };
  }

  async enter(tab: Tab) {
    if (tab.room !== undefined || tab.unsaved > 0) return;
    await join(tab.page, tab.page.url().split("/#")[0] + this.shared.url);
    tab.room = this.shared;
    await expect(pageCount(tab.page)).toHaveCount(this.shared.pages);
  }

  async exit(tab: Tab) {
    const { room, page } = tab;

    if (room === undefined) return;
    await expect(pageCount(page)).toHaveCount(room.pages);
    await leave(page);
    tab.room = undefined;
    const from = room.from;

    const own =
      from !== undefined &&
      from.file.version === from.version &&
      from.file.name === from.name &&
      !from.file.archived;

    if (own) {
      // Only new content is another version for a tab that has this file open too.
      if (from.file.pages !== room.pages) from.file.version = this.newVersion();
      from.file.pages = room.pages;
      this.show(tab, from.file);
    } else {
      const name = await page.getByLabel("Document name").inputValue();
      expect(name.startsWith(room.name)).toBe(true);
      expect(this.files.map((item) => item.name)).not.toContain(name);
      const file = { name, pages: room.pages, archived: false, version: 0 };
      this.files.push(file);
      this.show(tab, file);
    }

    await expect(pageCount(page)).toHaveCount(room.pages);
  }

  async step() {
    const tab = this.one(this.tabs);

    if (tab === undefined) throw new Error("No tab");

    const actions = {
      edit: () => this.edit(tab),
      again: () => this.edit(tab),
      undo: () => this.undo(tab),
      create: () => this.create(tab),
      open: () => this.open(tab),
      rename: () => this.list(tab, "Rename"),
      archive: () => this.list(tab, "Archive"),
      restore: () => this.list(tab, "Restore"),
      reload: () => this.reload(tab),
      share: () => this.share(tab),
      join: () => this.enter(tab),
      leave: () => this.exit(tab),
    } as const;

    const action = this.one(Object.entries(actions));

    if (action === undefined) throw new Error("No action");
    const [name, run] = action;
    this.log.push("tab " + String(this.tabs.indexOf(tab)) + " " + name);

    // The report of a failure names this step, and so every action before it.
    await test.step(this.log.join(", "), run);

    const expected = this.files.map((file) => [file.name, file.pages, file.archived].join(" | "));

    await expect
      .poll(() => filesInStorage(tab.page), { message: this.log.join(", ") })
      .toEqual(expected.toSorted());
  }

  async run(count: number): Promise<void> {
    if (count === 0) return;
    await this.step();
    await this.run(count - 1);
  }
}

for (const seed of seeds)
  test(
    "two tabs keep every file through random actions, seed " + String(seed),
    async ({ page, context }) => {
      test.setTimeout(30_000 + steps * 6_000);
      const dbs = await Promise.all([createE2eDb(), createE2eDb()]);

      // Sharing signs the browser in. The room of someone else is on a server it does not know.
      const [own, server] = await Promise.all([
        startCollabServer({ host: "127.0.0.1", port: 0, dbPath: dbs[0].dbPath }),
        startCollabServer({ host: "127.0.0.1", port: 0, dbPath: dbs[1].dbPath }),
      ]);

      try {
        const room = await server.createRoom({
          design: fromSheet({ version: 1, name: "Room", layers: [board("r1")] }),
        });

        const url =
          "/#" +
          new URLSearchParams({
            room: room.roomId,
            token: Redacted.value(room.editorToken),
            server: server.wsUrl,
          }).toString();

        const model = new Model(own, { url, pages: 1, name: "Room" }, seed);
        await page.goto("/");
        const first = { name: "Forma • Poster study", pages: 1, archived: false, version: 0 };
        model.files.push(first);

        const tab = { page, file: first, version: 0, undo: [], room: undefined, unsaved: 0 };
        await model.create(tab);
        const other = await context.newPage();
        await other.goto("/");
        model.tabs.push(tab, { ...tab, page: other, undo: [] });

        await model.run(steps);
      } finally {
        await Promise.all([own.close(), server.close()]);
        await Promise.all(dbs.map((db) => db.remove()));
      }
    },
  );
