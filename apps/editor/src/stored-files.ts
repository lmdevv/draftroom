import { designSchema, readDesign, writeDesign, type DesignFile } from "@draftroom/core";
import { Effect, Option, Schema, Struct } from "effect";
import {
  changeFile,
  directory as firstDirectory,
  fileEntry,
  FileId,
  fileLocation,
  firstFile,
  storedLocation,
  type FileEntry,
} from "./file-directory.ts";
import { Folder, FolderId, Folders, repairFolders } from "./file-folders.ts";

// Where the files of a browser are. docs/decisions/0009-one-place-per-file.md explains the layout.

/** The design of the file that the list calls `home`. It was the only file once. */
const homeKey = "draftroom.document.v1";

/** The list from before every file had a place of its own, and the files that are still in it. */
const listKey = "draftroom.files.v1";

const designKeys = "draftroom.files.v2.design:";

const recordKeys = "draftroom.files.v2.file:";

const folderKeys = "draftroom.files.v2.folder:";

/** The file that was opened or changed last, in any tab. */
const lastKey = "draftroom.files.v2.last";

/** Recoverable browser storage or file operation failure. */
export class StorageFailure extends Schema.TaggedError<
  StorageFailure,
  { readonly brand: unique symbol }
>()("StorageFailure", {
  reason: Schema.String,
}) {}

const order = Schema.Finite;

const FileRecord = Schema.Struct({
  ...Struct.omit(storedLocation.fields, ["id"]),
  name: Schema.String,
  order,
});

/** What the file list says about one file. Its name wins over the one in the design. */
export type FileRecord = typeof FileRecord.Type;

const FolderRecord = Schema.Struct({ ...Struct.omit(Folder.fields, ["id"]), order });

/** What the file list says about one folder. */
export type FolderRecord = typeof FolderRecord.Type;

/** The layout in which one shared slot held the design of the open file. */
const firstList = Schema.Struct({
  directory: firstDirectory,
  switching: Schema.optionalKey(Schema.Struct({ previous: FileId, target: designSchema })),
});

/** Files keep their place when the ones around them move out of the list. */
const keptOrder = { order: Schema.optionalKey(order) };

/** Older versions of the app refuse this one, so they cannot write over files they do not know. */
const secondList = Schema.Struct({
  version: Schema.Literal(2),
  home: Schema.Struct({ ...fileLocation.fields, ...keptOrder }),
  files: Schema.Array(Schema.Struct({ ...fileEntry.fields, ...keptOrder })),
  folders: Folders,
});

const strict = { onExcessProperty: "error" } as const;

const decodeList = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Union([firstList, secondList])),
  strict,
);

const encodeList = Schema.encodeEffect(Schema.fromJsonString(secondList));

/** The list in the second layout. It is a little shorter than the first, so there is always room. */
export const listPut = Effect.fnUntraced(function* ({ home, files, folders }: ListContent) {
  return { key: listKey, text: yield* encodeList({ version: 2, home, files, folders }) };
});

const fileRecordText = Schema.fromJsonString(FileRecord);

const folderRecordText = Schema.fromJsonString(FolderRecord);

const decodeFileRecord = Schema.decodeUnknownEffect(fileRecordText, strict);

const decodeFolderRecord = Schema.decodeUnknownEffect(folderRecordText, strict);

const encodeFileRecord = Schema.encodeEffect(fileRecordText);

const encodeFolderRecord = Schema.encodeEffect(folderRecordText);

type Place = Omit<FileRecord, "name">;

type ListContent = Pick<typeof secondList.Type, "home" | "files" | "folders">;

/** The content of `listKey`. */
export type StoredList = ListContent & {
  readonly raw: string | null;
  /** What the list says about its files, for those that have no record. */
  readonly places: ReadonlyMap<FileId, Place>;
  /** Records and designs with a place of their own need the second layout in storage first. */
  readonly second: boolean;
  /** An older version stopped while it opened another file, and storage still says so. */
  readonly interrupted: boolean;
};

/** One file as storage has it. */
export type StoredFile = {
  readonly entry: FileEntry;
  readonly record: FileRecord;
  /** The record has a key of its own. */
  readonly recorded: boolean;
};

/** A file that no list knows, because its record was never written. */
export const noPlace: Place = { folder: null, order: 0 };

type KnownFile = {
  readonly design: DesignFile;
  readonly facts: Place;
  readonly file: StoredFile;
};

function listOf(
  raw: string | null,
  { home, files, folders }: ListContent,
  state: Pick<StoredList, "second" | "interrupted">,
): StoredList {
  const places = new Map<FileId, Place>([
    [home.id, { order: files.length + 1, ...Struct.omit(home, ["id"]) }],
  ]);

  for (const [index, file] of files.entries())
    places.set(file.id, { order: files.length - index, ...Struct.omit(file, ["id", "design"]) });

  return { raw, home, files, folders, places, ...state };
}

/** All files as storage has them. */
export type StoredFiles = {
  readonly list: StoredList;
  readonly files: ReadonlyMap<FileId, StoredFile>;
  readonly folders: readonly Folder[];
  readonly folderRecords: ReadonlyMap<FolderId, FolderRecord>;
  /** The file to open when nothing else names one. */
  readonly last: FileId;
};

function storage<A>(action: () => A, reason: string) {
  return Effect.try({ try: action, catch: () => new StorageFailure({ reason }) });
}

/** A change to one key. */
export type Put = { readonly key: string; readonly text: string };

/** Where the design of a file goes. */
export function designKey(list: Pick<StoredList, "home">, id: FileId): string {
  return id === list.home.id ? homeKey : designKeys + id;
}

/** Where the record of a file goes. */
export function recordKey(id: FileId): string {
  return recordKeys + id;
}

/** Save the record of a file. */
export const recordPut = Effect.fnUntraced(function* (id: FileId, record: FileRecord) {
  return { key: recordKey(id), text: yield* encodeFileRecord(record) };
});

/** Save the record of a folder. */
export const folderPut = Effect.fnUntraced(function* (id: FolderId, record: FolderRecord) {
  return { key: folderKeys + id, text: yield* encodeFolderRecord(record) };
});

/** Say which file was used last. */
export function lastUsed(id: FileId): Put {
  return { key: lastKey, text: id };
}

/**
 * Whether a change to `key` in another tab can change the list of files. The designs of files are
 * left out, because they are large, change with every edit and are read when they are needed.
 */
export function changesList(key: string | null): boolean {
  return (
    key === null || key === listKey || key.startsWith(recordKeys) || key.startsWith(folderKeys)
  );
}

/** Remember the last result for the same text, so that unchanged files keep their objects. */
function remember<A, E>(read: (text: string) => Effect.Effect<A, E>) {
  const known = new Map<string, { readonly text: string; readonly value: A }>();

  return {
    read: (key: string, text: string): Effect.Effect<A, E> => {
      const before = known.get(key);

      if (before?.text === text) return Effect.succeed(before.value);

      return read(text).pipe(
        Effect.tap((value) => Effect.sync(() => known.set(key, { text, value }))),
      );
    },
    set: (key: string, text: string, value: A) => {
      known.set(key, { text, value });
    },
  };
}

/** The list of an older version, after finishing or undoing a file switch that it stopped in. */
const readFirstList = Effect.fn("files.first")(function* (
  { directory, switching }: typeof firstList.Type,
  homeText: string | null,
) {
  if (switching === undefined) return directory;

  // The list was written before the design, so the design says whether the switch happened.
  const prior = directory.files.find((file) => file.id === switching.previous);

  if (prior === undefined) return yield* new StorageFailure({ reason: "Invalid file switch" });

  if (homeText !== null) {
    if (homeText === (yield* writeDesign(switching.target))) return directory;
    const canonical = yield* writeDesign(yield* readDesign(homeText));

    if (canonical === (yield* writeDesign(prior.design)))
      return changeFile(directory, switching.target, prior);
  }

  return yield* new StorageFailure({ reason: "Unexpected working document" });
});

/** Reads and writes the files of one browser for one tab. */
export function createStoredFiles(open: () => Storage) {
  const designs = remember(readDesign);
  const fileRecords = remember(decodeFileRecord);
  const folderRecords = remember(decodeFolderRecord);
  const known = new Map<FileId, KnownFile>();
  let lastList: StoredList | undefined;

  const get = (key: string) => storage(() => open().getItem(key), "Storage unavailable");

  const readList = Effect.fn("files.list")(function* () {
    const raw = yield* get(listKey);

    if (lastList?.raw === raw) return lastList;

    if (raw === null) {
      const { current: home, files, folders } = firstFile();
      lastList = listOf(raw, { home, files, folders }, { second: false, interrupted: false });

      return lastList;
    }

    const contents = yield* decodeList(raw);

    if ("version" in contents) {
      lastList = listOf(raw, contents, { second: true, interrupted: false });

      return lastList;
    }

    const { current: home, ...rest } = yield* readFirstList(contents, yield* get(homeKey));
    const interrupted = contents.switching !== undefined;
    lastList = listOf(raw, { home, ...rest }, { second: false, interrupted });

    return lastList;
  });

  /** Keep the object of a file that did not change, so that the dashboard keeps its picture. */
  function fileOf(
    id: FileId,
    design: DesignFile,
    own: FileRecord | undefined,
    {
      list,
      folders,
    }: { readonly list: StoredList; readonly folders: ReadonlyMap<FolderId, unknown> },
  ): StoredFile {
    const facts = own ?? list.places.get(id) ?? noPlace;
    const folder = facts.folder !== null && folders.has(facts.folder) ? facts.folder : null;
    const before = known.get(id);

    if (before?.design === design && before.facts === facts && before.file.entry.folder === folder)
      return before.file;

    const record: FileRecord = { name: design.name, ...facts };

    const file: StoredFile = {
      entry: {
        ...Struct.omit(record, ["name", "order"]),
        id,
        folder,
        design: design.name === record.name ? design : { ...design, name: record.name },
      },
      record,
      recorded: own !== undefined,
    };

    known.set(id, { design, facts, file });

    return file;
  }

  /** The record of a file, or undefined while the list or nothing knows about it. */
  const ownRecord = Effect.fnUntraced(function* (id: FileId) {
    const key = recordKey(id);
    const text = yield* get(key);

    return text === null ? undefined : yield* fileRecords.read(key, text);
  });

  const read = Effect.fn("files.read")(function* () {
    const list = yield* readList();

    const keys = yield* storage(() => {
      const items = open();

      return Array.from({ length: items.length }, (_, index) => items.key(index) ?? "");
    }, "Storage unavailable");

    const folders = new Map<FolderId, FolderRecord>(
      list.folders.map(({ id, ...folder }, index) => [id, { ...folder, order: index }]),
    );

    for (const key of keys) {
      const text = key.startsWith(folderKeys) ? yield* get(key) : null;

      if (text !== null)
        folders.set(
          FolderId.make(key.slice(folderKeys.length)),
          yield* folderRecords.read(key, text),
        );
    }

    const repaired = repairFolders(
      [...folders]
        .toSorted(([a, one], [b, two]) => one.order - two.order || (a < b ? -1 : 1))
        .map(([id, folder]) => Struct.assign(Struct.omit(folder, ["order"]), { id })),
    );

    const files = new Map<FileId, StoredFile>();

    const add = Effect.fnUntraced(function* (id: FileId, design: DesignFile) {
      files.set(id, fileOf(id, design, yield* ownRecord(id), { list, folders }));
    });

    const home = yield* get(homeKey);

    if (home !== null) yield* add(list.home.id, yield* designs.read(homeKey, home));

    for (const key of keys) {
      const text = key.startsWith(designKeys) ? yield* get(key) : null;

      if (text !== null)
        yield* add(FileId.make(key.slice(designKeys.length)), yield* designs.read(key, text));
    }

    for (const { id, design } of list.files) if (!files.has(id)) yield* add(id, design);

    const last = yield* get(lastKey);

    return {
      list,
      files,
      folders: repaired,
      folderRecords: folders,
      last: last === null ? list.home.id : FileId.make(last),
    } satisfies StoredFiles;
  });

  /** The design of one file when not all of them can be read: the wanted, the last used or the home one. */
  const readOneDesign = Effect.fnUntraced(function* (wanted: string | undefined) {
    for (const id of [wanted, yield* get(lastKey)]) {
      const text = id === undefined || id === null ? null : yield* get(designKeys + id);
      const design = text === null ? Option.none() : yield* Effect.option(readDesign(text));

      if (Option.isSome(design)) return design.value;
    }

    const home = yield* get(homeKey);

    return home === null ? undefined : yield* readDesign(home);
  });

  /**
   * Remember a list that was just written, because reading the designs in it takes long. If storage
   * has another one after all, that one is read.
   */
  function keepList(raw: string, content: ListContent) {
    lastList = listOf(raw, content, { second: true, interrupted: false });
  }

  return { read, readList, keepList, readOneDesign, get, ownRecord, designs };
}
