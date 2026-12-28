import { fromSheet, LayerId, newLayer, writeDesign, type DesignFile } from "@draftroom/core";
import { Effect, Exit } from "effect";
import { changeFile, FileId, type Directory, type FileEntry } from "./file-directory.ts";
import { createLocalFiles } from "./local-files.ts";
import { planLibrary } from "./mcp-files.ts";
import type { FileCall } from "./mcp-protocol.ts";

/** Storage that two tabs share. It can be full, and it can tell what a stopped browser leaves. */
export class SharedStorage implements Storage {
  readonly items: Map<string, string>;
  limit = Number.POSITIVE_INFINITY;
  afterWrite: () => void = () => undefined;

  constructor(items: Iterable<readonly [string, string]> = []) {
    this.items = new Map(items);
  }

  get length() {
    return this.items.size;
  }

  get used() {
    let size = 0;

    for (const [key, text] of this.items) size += key.length + text.length;

    return size;
  }

  key(index: number) {
    return [...this.items.keys()][index] ?? null;
  }

  getItem(key: string) {
    return this.items.get(key) ?? null;
  }

  setItem(key: string, text: string) {
    const before = this.items.get(key);

    const grows =
      key.length + text.length - (before === undefined ? 0 : key.length + before.length);

    if (grows > 0 && this.used + grows > this.limit) throw new Error("QuotaExceededError");
    this.items.set(key, text);
    this.afterWrite();
  }

  removeItem(key: string) {
    this.items.delete(key);
  }

  clear() {
    this.items.clear();
  }
}

/** A design with one frame for each of `layers`. */
export function design(name: string, ...layers: readonly string[]): DesignFile {
  return fromSheet({
    version: 1,
    name,
    layers: layers.map((id) =>
      newLayer(LayerId.make(id), "Frame", { x: 0, y: 0, width: 10, height: 10 }),
    ),
  });
}

/** The IDs of all layers. */
export function layersOf({ pages }: DesignFile): string {
  return pages
    .flatMap((page) => page.layers)
    .map((layer) => layer.id)
    .join(",");
}

/** A design as storage has it. */
export function textOf(file: DesignFile): string {
  return Effect.runSync(writeDesign(file));
}

/** A file of the list. */
export function entry(id: string, file: DesignFile): FileEntry {
  return { id: FileId.make(id), folder: null, createdAt: 1, updatedAt: 1, design: file };
}

/** One browser tab. Its changes go the same way as in the editor. */
export class Tab {
  readonly files;
  design: DesignFile;
  directory: Directory;
  message: string;
  readable: boolean;

  constructor(storage: Storage, wanted?: string) {
    this.files = createLocalFiles(() => storage);
    const loaded = Effect.runSync(this.files.load(wanted));
    this.design = loaded.design;
    this.directory = loaded.directory;
    this.message = loaded.message;
    this.readable = loaded.readable;
  }

  get shown() {
    return { design: this.design, directory: this.directory };
  }

  get id() {
    return this.directory.current.id;
  }

  save(next: { readonly design: DesignFile; readonly directory: Directory }, before = this.shown) {
    const saved = Effect.runSyncExit(this.files.save(before, next));

    if (Exit.isSuccess(saved)) {
      this.design = next.design;
      this.directory = saved.value;
    }

    return Exit.isSuccess(saved);
  }

  refresh() {
    const news = Effect.runSync(this.files.refresh(this.shown));
    this.directory = news.directory;
    this.design = { ...this.design, name: news.name };

    return news;
  }

  /** Add a layer. A refused edit stays on the canvas, as in the editor. */
  draw(id: string, now = 2) {
    const [page] = this.design.pages;
    const layer = newLayer(LayerId.make(id), "Frame", { x: 0, y: 0, width: 10, height: 10 });

    const next = {
      ...this.design,
      pages: [{ ...page, layers: [...page.layers, layer] }, ...this.design.pages.slice(1)],
    } as const;

    const directory = { ...this.directory, current: { ...this.directory.current, updatedAt: now } };
    const saved = this.save({ design: next, directory });
    this.design = next;

    return saved;
  }

  create(id: string, file: DesignFile) {
    this.refresh();

    return this.save({
      design: file,
      directory: changeFile(this.directory, this.design, entry(id, file)),
    });
  }

  open(id: string) {
    this.refresh();
    const target = this.directory.files.find((file) => file.id === id);

    if (target === undefined) return false;

    return this.save({
      design: target.design,
      directory: changeFile(this.directory, this.design, target),
    });
  }

  rename(name: string) {
    return this.save({ design: { ...this.design, name }, directory: this.directory });
  }

  library(call: FileCall) {
    this.refresh();
    const plan = Effect.runSyncExit(planLibrary(call, this.directory, this.design, 5));

    return Exit.isSuccess(plan) && this.save(plan.value);
  }
}
