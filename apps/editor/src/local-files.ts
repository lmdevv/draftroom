import { designWriter, fromSheet, readDesign, writeDesign, type DesignFile } from "@draftroom/core";
import { Effect, Schema, Struct } from "effect";
import {
  firstFile,
  inArchive,
  type Directory,
  type FileEntry,
  type FileId,
} from "./file-directory.ts";
import type { Folder } from "./file-folders.ts";
import { sample } from "./sample.ts";
import {
  createStoredFiles,
  designKey,
  folderPut,
  lastUsed,
  listPut,
  noPlace,
  recordKey,
  recordPut,
  StorageFailure,
  type FileRecord,
  type FolderRecord,
  type Put,
  type StoredFiles,
  type StoredList,
} from "./stored-files.ts";

export { changesList, StorageFailure } from "./stored-files.ts";

/** Another tab changed the file that is open here. */
export class FilesChanged extends Schema.TaggedError<
  FilesChanged,
  { readonly brand: unique symbol }
>()("FilesChanged", {}) {}

/** What a tab shows: a design, and the files around it. `directory.current` is the open file. */
export type OpenFiles = { readonly design: DesignFile; readonly directory: Directory };

/** The file that is open in this tab, as this tab last read or wrote it. */
type OpenFile = {
  readonly id: FileId;
  /** The stored text of its design, or null when it was never stored. */
  readonly text: string | null;
  readonly design: DesignFile;
  /** When it was last edited, as its record has it. */
  readonly edited: number | undefined;
  /** This tab wrote the text itself, and no other tab built on it. */
  readonly mine: boolean;
  /** Another tab replaced the text without having seen it. */
  readonly lost?: true;
};

/** Edits within this time share one write of the edit time. */
const editTimeStepMs = 60_000;

/** The design without its name and open page, which can change without an edit. */
function contentOf(design: DesignFile): DesignFile {
  return { ...design, name: "Design", activePageId: design.pages[0].id };
}

/** `next` for what a change touched, and `stored` for the rest. Undefined stands for a missing field. */
function changed<A>(before: A, next: A, stored: A): A {
  return before === next ? stored : next;
}

/** A file as it was before a change, with the stored time of its last edit. */
type EarlierFile = Omit<FileEntry, "updatedAt"> & { readonly updatedAt?: number | undefined };

function mergeRecord(before: EarlierFile, next: FileEntry, stored: FileRecord): FileRecord {
  const cover = changed(before.cover, next.cover, stored.cover);
  const archived = changed(before.archived, next.archived, stored.archived);
  const createdAt = changed(before.createdAt, next.createdAt, stored.createdAt);
  const updatedAt = changed(before.updatedAt, next.updatedAt, stored.updatedAt);

  return {
    name: changed(before.design.name, next.design.name, stored.name),
    folder: changed(before.folder, next.folder, stored.folder),
    ...(cover !== undefined && { cover }),
    ...(archived !== undefined && { archived }),
    ...(createdAt !== undefined && { createdAt }),
    ...(updatedAt !== undefined && { updatedAt }),
    order: stored.order,
  };
}

function mergeFolder(before: Folder, next: Folder, stored: FolderRecord): FolderRecord {
  const archived = changed(before.archived, next.archived, stored.archived);

  return {
    name: changed(before.name, next.name, stored.name),
    parent: changed(before.parent, next.parent, stored.parent),
    ...(archived !== undefined && { archived }),
    order: stored.order,
  };
}

function newRecord(file: FileEntry, order: number): FileRecord {
  return { ...Struct.omit(file, ["id", "design"]), name: file.design.name, order };
}

function highest(records: Iterable<{ readonly order: number }>): number {
  let top = 0;

  for (const { order } of records) top = Math.max(top, order);

  return top;
}

function sameRecord(a: FileRecord, b: FileRecord): boolean {
  return (
    a.name === b.name &&
    a.folder === b.folder &&
    a.cover === b.cover &&
    a.archived === b.archived &&
    a.createdAt === b.createdAt &&
    a.updatedAt === b.updatedAt &&
    a.order === b.order
  );
}

function byId({ design, directory }: OpenFiles): ReadonlyMap<FileId, FileEntry> {
  const all: readonly FileEntry[] = [{ ...directory.current, design }, ...directory.files];

  return new Map(all.map((file) => [file.id, file]));
}

function reachable(stored: StoredFiles, file: FileEntry): boolean {
  return !inArchive(file, stored.folders);
}

/** Why another file than the wanted one is open. */
export function archivedNotice(name: string, open: string): string {
  return "“" + name + "” is in the archive. “" + open + "” is open instead.";
}

/** The files as a tab sees them that has `id` open. */
function directoryFor(stored: StoredFiles, id: FileId): Directory {
  const open = stored.files.get(id);

  return {
    current:
      open === undefined
        ? { ...Struct.omit(stored.list.home, ["id", "order"]), id }
        : Struct.omit(open.entry, ["design", "archived"]),
    files: [...stored.files.values()]
      .filter((file) => file.entry.id !== id)
      .toSorted((a, b) => b.record.order - a.record.order || (a.entry.id < b.entry.id ? -1 : 1))
      .map((file) => file.entry),
    folders: stored.folders,
  };
}

/** The file to open: the wanted one, the last used one, or else the one that was edited last. */
function fileToOpen(stored: StoredFiles, wanted: string | undefined): FileEntry | undefined {
  const all = [...stored.files.values()].map((file) => file.entry);
  const named = [wanted, stored.last].map((id) => all.find((file) => file.id === id));

  const open = all
    .filter((file) => reachable(stored, file))
    .toSorted((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));

  return (
    named.find((file) => file !== undefined && reachable(stored, file)) ??
    open[0] ??
    named.find((file) => file !== undefined) ??
    all[0]
  );
}

/** Whether the open file has the same place and picture in both, and nothing else changed. */
function onlyEdits(before: Directory, next: Directory): boolean {
  return (
    before.files === next.files &&
    before.folders === next.folders &&
    before.current.id === next.current.id &&
    before.current.folder === next.current.folder &&
    before.current.cover === next.current.cover
  );
}

function sameFiles(a: readonly FileEntry[], b: readonly FileEntry[]): boolean {
  return a.length === b.length && a.every((file, index) => file === b[index]);
}

/** The directory after reading it again. Unchanged parts stay the same objects. */
function keepSame(before: Directory, read: Directory): Directory {
  // The time of the last edit is stored a little later than the edit.
  const times = [before.current.updatedAt, read.current.updatedAt].flatMap((time) => time ?? []);
  const updatedAt = times.length === 0 ? undefined : Math.max(...times);

  const next: Directory = {
    current: { ...read.current, ...(updatedAt !== undefined && { updatedAt }) },
    files: sameFiles(before.files, read.files) ? before.files : read.files,
    folders:
      JSON.stringify(before.folders) === JSON.stringify(read.folders)
        ? before.folders
        : read.folders,
  };

  return onlyEdits(before, next) && before.current.updatedAt === updatedAt ? before : next;
}

/** Two versions of one design share most of their layers, so this keeps the text of those. */
const writeContent = designWriter();

/** Whether two designs only differ in their name and in the page that was open. */
export const sameContent = Effect.fn("files.sameContent")(function* (a: DesignFile, b: DesignFile) {
  return a === b || (yield* writeContent(contentOf(a))) === (yield* writeContent(contentOf(b)));
});

/** What other tabs did to the files since this tab last read them. */
type FileNews = {
  readonly directory: Directory;
  /** The name of the open file. Every tab can change it. */
  readonly name: string;
  /** Another tab replaced what this tab saved in the open file. */
  readonly replaced: boolean;
  /** The open file is in the archive. */
  readonly archived: boolean;
};

/**
 * The files of a browser for one tab. Every file has a place of its own, so two tabs only compete
 * for a file that is open in both. A change to the list is written field by field over what storage
 * has at that moment.
 */
export function createLocalFiles(storage: () => Storage) {
  const store = createStoredFiles(storage);
  /** Every edit writes the open design again, so this one keeps the text of unchanged layers. */
  const writeOpenDesign = designWriter();
  let open: OpenFile | undefined;

  const storedText = Effect.fnUntraced(function* (list: StoredList, id: FileId) {
    const text = yield* store.get(designKey(list, id));

    if (text !== null) return text;
    const listed = list.files.find((file) => file.id === id);

    return listed === undefined ? null : yield* writeDesign(listed.design);
  });

  /** Whether storage has the open file as this tab last read or wrote it. */
  const asStored = Effect.fnUntraced(function* (list: StoredList, file: OpenFile) {
    const text = yield* storedText(list, file.id);

    if (text === null || text === file.text) return text === file.text;

    // Another tab may only have changed pages, or stored the first design as it is.
    return yield* sameContent(yield* readDesign(text), file.design);
  });

  /** Write all of it or nothing. The browser can still stop in between, so the order counts. */
  const write = Effect.fnUntraced(function* (puts: readonly Put[]) {
    return yield* Effect.try({
      try: () => {
        const items = storage();
        const undo: { readonly key: string; readonly text: string | null }[] = [];

        try {
          for (const { key, text } of puts) {
            const before = items.getItem(key);

            if (before === text) continue;
            items.setItem(key, text);
            undo.push({ key, text: before });
          }
        } catch (error) {
          // New keys go first. That makes the room which the old texts need.
          for (const { key, text } of undo) if (text === null) items.removeItem(key);

          for (const { key, text } of undo.toReversed())
            if (text !== null) items.setItem(key, text);

          throw error;
        }
      },
      catch: () => new StorageFailure({ reason: "Save failed" }),
    });
  });

  /** Drop the designs from the old list that have a place of their own. Their copies there are old. */
  const shrinkList = Effect.fnUntraced(function* () {
    const list = yield* store.readList();
    const files: StoredList["files"][number][] = [];
    const order = (id: FileId) => list.places.get(id)?.order ?? 0;

    for (const file of list.files) {
      const moved =
        (yield* store.get(designKey(list, file.id))) !== null &&
        (yield* store.get(recordKey(file.id))) !== null;

      if (!moved) files.push({ ...file, order: order(file.id) });
    }

    if (files.length === list.files.length) return;
    const rest = { ...list, home: { ...list.home, order: order(list.home.id) }, files };
    const put = yield* listPut(rest);
    yield* write([put]);
    store.keepList(put.text, rest);
  });

  /** Older versions of the app must stop writing before there is anything they do not know. */
  const newLayout = Effect.fnUntraced(function* (list: StoredList) {
    return list.second ? [] : [yield* listPut(list)];
  });

  /** Save an edit of the open file. Its size decides how long this takes, not the other files. */
  const saveEdit = Effect.fn("files.edit")(function* (
    { design, directory }: OpenFiles,
    file: OpenFile,
  ) {
    const { id, updatedAt } = directory.current;
    const text = yield* writeOpenDesign(design);
    const list = yield* store.readList();

    if (!(yield* asStored(list, file))) return yield* new FilesChanged();
    const own = yield* store.ownRecord(id);
    const listed = list.files.some((item) => item.id === id);
    const last = lastUsed(id);

    /** Without these, a reload would not show the edit, or another tab would undo a new name. */
    const needed = listed || list.interrupted || design.name !== file.design.name;

    const recordIsOld =
      updatedAt !== undefined &&
      (file.edited === undefined || Math.abs(updatedAt - file.edited) > editTimeStepMs);

    const layout = needed || recordIsOld ? yield* newLayout(list) : [];
    const facts: Put[] = [];

    if (needed || recordIsOld) {
      const before = { ...directory.current, design: file.design, updatedAt: file.edited };
      const record = own ?? { name: design.name, ...(list.places.get(id) ?? noPlace) };

      facts.push(
        ...layout,
        yield* recordPut(id, mergeRecord(before, { ...directory.current, design }, record)),
        last,
      );
    } else if (list.second) facts.push(last);

    const key = designKey(list, id);
    yield* write(needed ? [...facts, { key, text }] : [{ key, text }]);

    // The edit itself is stored now. Its time can wait for the next one.
    if (!needed) yield* Effect.ignore(write(facts));

    for (const { text: written } of layout) store.keepList(written, list);

    if (listed) yield* Effect.ignore(shrinkList());

    store.designs.set(key, text, design);
    open = {
      id,
      text,
      design,
      edited: needed || recordIsOld ? updatedAt : file.edited,
      mine: true,
    };

    return directory;
  });

  /** Save a change to the list, and the designs that it adds or puts away. */
  const saveList = Effect.fn("files.list")(function* (
    before: OpenFiles,
    next: OpenFiles,
    file: OpenFile,
  ) {
    const stored = yield* store.read();
    const { list } = stored;
    const { current } = next.directory;
    const earlier = byId(before);
    const designs: (Put & { readonly design: DesignFile })[] = [];
    const records: Put[] = [];
    let top = highest([...stored.files.values()].map(({ record }) => record));

    // The first file of the list gets the highest number, so it comes last here.
    for (const entry of [...byId(next).values()].toReversed()) {
      const { id, design } = entry;
      const isOpen = id === file.id;
      const known = stored.files.get(id);
      // The content of a room that did not fit is shown before it is stored for the first time.
      const unstored = id === before.directory.current.id && !isOpen;

      // This tab never read the stored version, so it cannot know what it would replace.
      if (unstored && known !== undefined) return yield* new FilesChanged();
      const shown = unstored ? undefined : earlier.get(id);

      const prior =
        isOpen && shown !== undefined
          ? { ...shown, design: file.design, updatedAt: file.edited }
          : shown;

      // Another tab can take a file away. Only what this change touches must still be there.
      if (known === undefined && prior !== undefined && !(isOpen && file.text === null)) {
        if (isOpen) return yield* new FilesChanged();

        if (entry === prior) continue;

        return yield* new StorageFailure({ reason: "This file is no longer in this browser" });
      }

      const leaves = isOpen && current.id !== id;
      const base = known?.record ?? { name: design.name, ...(list.places.get(id) ?? noPlace) };

      const record =
        known === undefined && prior === undefined
          ? newRecord(entry, (top += 1))
          : {
              ...mergeRecord(prior ?? entry, entry, base),
              order: leaves ? (top += 1) : base.order,
            };

      const recordChanges = !sameRecord(record, base);

      // The list only knows files whose design is stored, which the first one is not at the start.
      const edited =
        known === undefined
          ? prior === undefined || leaves || recordChanges
          : prior !== undefined && !(yield* sameContent(prior.design, design));

      if (edited && isOpen && !(yield* asStored(list, file))) return yield* new FilesChanged();

      if (
        edited &&
        !isOpen &&
        known !== undefined &&
        !(yield* sameContent(known.entry.design, prior?.design ?? design))
      )
        return yield* new FilesChanged();

      // Which page was open is only worth saving when nobody else changed the file.
      if (edited || (leaves && design !== file.design && (yield* asStored(list, file))))
        designs.push({ key: designKey(list, id), text: yield* writeDesign(design), design });

      if (edited || recordChanges) records.push(yield* recordPut(id, record));
    }

    const folders: Put[] = [];
    let topFolder = highest(stored.folderRecords.values());

    for (const folder of next.directory.folders) {
      const { id, ...facts } = folder;
      const prior = before.directory.folders.find((item) => item.id === id);
      const known = stored.folderRecords.get(id);

      if (prior === folder) continue;

      folders.push(
        yield* folderPut(
          id,
          prior === undefined || known === undefined
            ? { ...facts, order: (topFolder += 1) }
            : mergeFolder(prior, folder, known),
        ),
      );
    }

    const layout = yield* newLayout(list);
    yield* write([...layout, ...folders, ...designs, ...records, lastUsed(current.id)]);

    for (const { text } of layout) store.keepList(text, list);

    for (const { key, text, design } of designs) store.designs.set(key, text, design);
    yield* Effect.ignore(shrinkList());
    const saved = designs.find(({ key }) => key === designKey(list, current.id));

    // A file that stays open and was not written can be newer in storage, so it keeps its old text.
    const known =
      current.id === file.id
        ? file
        : { text: yield* storedText(yield* store.readList(), current.id), mine: false };

    open = {
      design: next.design,
      ...known,
      ...(saved !== undefined && { text: saved.text, design: next.design, mine: true }),
      id: current.id,
      edited: current.updatedAt,
    };

    return directoryFor(yield* store.read(), current.id);
  });

  const openStored = Effect.fnUntraced(function* (stored: StoredFiles, wanted: string | undefined) {
    const file = fileToOpen(stored, wanted);
    const { id } = file ?? stored.list.home;
    const design = file?.design ?? fromSheet(sample);
    const directory = directoryFor(stored, id);

    open = {
      id,
      text: yield* storedText(stored.list, id),
      design,
      edited: directory.current.updatedAt,
      mine: false,
    };

    const named = [...stored.files.values()].find(({ entry }) => entry.id === wanted)?.entry;

    const message =
      named === undefined || named.id === id
        ? "Local file"
        : archivedNotice(named.design.name, design.name);

    return { design, directory, readable: true, message };
  });

  /** Keep a design in reach when the list or another file is damaged. */
  const openUnreadable = Effect.fnUntraced(function* (wanted: string | undefined) {
    return {
      design: (yield* store.readOneDesign(wanted)) ?? fromSheet(sample),
      directory: firstFile(),
      readable: false,
      message: "Could not load files. Autosave paused.",
    };
  });

  return {
    /** Read all files and open one. `wanted` is the file that the address of the tab names. */
    load: Effect.fn("files.load")(function* (wanted?: string) {
      open = undefined;

      return yield* store.read().pipe(
        Effect.flatMap((stored) => openStored(stored, wanted)),
        Effect.catch(() => openUnreadable(wanted)),
      );
    }),
    /**
     * Save `next`, which this tab made out of `before`, and give the files as storage has them now.
     * Fails without writing anything.
     */
    save: Effect.fn("files.save")(function* (before: OpenFiles, next: OpenFiles) {
      if (open === undefined) return yield* new StorageFailure({ reason: "Files not loaded" });

      return yield* open.id === next.directory.current.id &&
      onlyEdits(before.directory, next.directory)
        ? saveEdit(next, open)
        : saveList(before, next, open);
    }),
    /**
     * Whether another tab changed `key` from `before` and so replaced what this tab saved. A tab
     * that read this tab's version first only continued it. Two tabs that save at the same moment
     * both miss the version of the other one.
     */
    replaced: Effect.fn("files.replaced")(
      function* (key: string | null, before: string | null) {
        if (open?.mine !== true) return false;
        const list = yield* store.readList();

        if (key !== designKey(list, open.id)) return false;

        if (yield* asStored(list, open)) {
          // Another tab opened a page or changed the name. Its next edit builds on this text.
          open = { ...open, text: yield* storedText(list, open.id) };

          return false;
        }

        open = before === open.text ? { ...open, mine: false } : { ...open, lost: true };

        return open.lost === true;
      },
      Effect.orElseSucceed(() => false),
    ),
    /** Read what other tabs changed. */
    refresh: Effect.fn("files.refresh")(function* ({ design, directory }: OpenFiles) {
      if (open === undefined) return yield* new StorageFailure({ reason: "Files not loaded" });
      const stored = yield* store.read();
      const known = stored.files.get(open.id);
      const name = known?.record.name ?? design.name;
      open = { ...open, design: { ...open.design, name } };

      return {
        directory: keepSame(directory, directoryFor(stored, open.id)),
        name,
        replaced: open.lost === true,
        archived: known !== undefined && !reachable(stored, known.entry),
      } satisfies FileNews;
    }),
  };
}

const localFiles = createLocalFiles(() => localStorage);

/** Read the files of this browser. See {@link createLocalFiles}. */
export const {
  load: loadFiles,
  save: saveFiles,
  refresh: refreshFiles,
  replaced: openFileReplaced,
} = localFiles;
