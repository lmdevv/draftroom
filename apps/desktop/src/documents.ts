import { readDesign, type LayerId } from "@draftroom/core";
import {
  DesktopEvent,
  DesktopRequest,
  type DesktopCommand,
} from "@draftroom/editor/desktop-protocol";
import { Effect, Schema, Semaphore } from "effect";
import { normalize } from "node:path";
import { atomicWrite, readText, watchFile } from "./disk.ts";
import type { ThumbnailStore } from "./thumbnails.ts";
import { disk, DiskError, DocumentPath, type windowState } from "./window-state.ts";

type Settings = Effect.Success<ReturnType<typeof windowState>>;

type Path = typeof DocumentPath.Type;

type Active = { path: Path; source: string | null; notified?: string | null; close: () => void };

const event = DesktopEvent.cases;

const decode = Schema.decodeEffect(Schema.fromJsonString(DesktopRequest), {
  onExcessProperty: "error",
});

function parsePath(raw: string) {
  return Schema.decodeEffect(DocumentPath)(normalize(raw)).pipe(
    Effect.mapError(
      () => new DiskError({ message: "Enter an absolute path ending in .draftroom." }),
    ),
  );
}

function read(path: Path) {
  return disk("Cannot read this document. Check the path and permissions.", () => readText(path));
}

/** Serialize watcher callbacks with saves so a rename never conflicts with its own writer. */
export function documents(
  settings: Settings,
  thumbnails: Pick<ThumbnailStore, "find" | "choose">,
  send: (message: typeof DesktopEvent.Type) => void,
) {
  const lock = Semaphore.makeUnsafe(1);
  /** Disk contents as this tab last knew them, for files that are not open now. */
  const baselines = new Map<string, string | null>();
  let active: Active | undefined;
  let dirty = false;
  let closed = false;

  function detach() {
    active?.close();
    active = undefined;
    dirty = false;
  }

  function submit(action: Effect.Effect<void, DiskError | Schema.SchemaError>) {
    if (closed) return;
    Effect.runFork(
      lock.withPermit(
        action.pipe(
          Effect.catchTags({
            DiskError: ({ message }) => Effect.sync(() => send(event.Error.make({ message }))),
            SchemaError: () =>
              Effect.sync(() =>
                send(
                  event.Error.make({
                    message: "Invalid Draftroom file or command. No document was replaced.",
                  }),
                ),
              ),
          }),
        ),
      ),
    );
  }

  const chooseCover = (path: Path, cover: LayerId | null) =>
    thumbnails
      .choose(path, cover)
      .pipe(
        Effect.catchTag("DiskError", ({ message }) =>
          Effect.sync(() => send(event.Warning.make({ message }))),
        ),
      );

  const check = Effect.fn("desktop.checkDisk")(function* (path: Path) {
    if (active?.path !== path) return;
    const diskSource = yield* read(path);

    if (diskSource !== active.source && diskSource !== active.notified) {
      active = { ...active, notified: diskSource };
      send(event.Changed.make({ path }));
    }
  });

  const activate = Effect.fn("desktop.activate")(function* (path: Path, source: string) {
    const close = yield* Effect.try({
      try: () =>
        watchFile(
          path,
          () => submit(check(path)),
          () =>
            send(
              event.Warning.make({ message: "File watching stopped. Reopen the file to resume." }),
            ),
        ),
      catch: () => new DiskError({ message: "Cannot watch this folder. Choose another location." }),
    });

    detach();
    active = { path, source, close };
    yield* settings
      .remember(path)
      .pipe(
        Effect.catchTag("DiskError", ({ message }) =>
          Effect.sync(() => send(event.Warning.make({ message }))),
        ),
      );
  });

  const open = Effect.fn("desktop.open")(function* (raw: string) {
    const path = yield* parsePath(raw);
    const source = yield* read(path);

    if (source === null)
      return yield* new DiskError({
        message: "File not found. Check the path or save a new copy.",
      });
    yield* readDesign(source);
    yield* activate(path, source);
    const cover = yield* thumbnails.find(path);
    send(
      event.Opened.make({
        path,
        source,
        ...(cover !== undefined && { cover }),
        recent: settings.current().recent,
      }),
    );

    return yield* check(path);
  });

  const save = Effect.fn("desktop.save")(function* ({
    path: raw,
    source,
    overwrite,
    cover,
  }: typeof DesktopRequest.cases.Save.Type) {
    const path = yield* parsePath(raw);
    yield* readDesign(source);
    const current = yield* read(path);

    if (active?.path === path && active.source !== current) {
      send(event.SaveConflict.make({ path }));

      return;
    }

    if (active?.path !== path && current !== null && !overwrite) {
      send(event.Exists.make({ path }));

      return;
    }

    yield* disk("Could not save the document. Check folder permissions and free space.", () =>
      atomicWrite(path, source),
    );

    if (active?.path === path) {
      active.source = source;
      dirty = false;
      // Saving replaces the file, so its choice must be found under the new one after a move.
      yield* thumbnails.find(path);
    } else {
      yield* activate(path, source);

      if (cover !== undefined) yield* chooseCover(path, cover);
    }

    send(event.Saved.make({ path, recent: settings.current().recent }));
    yield* check(path);
  });

  const saveCopy = Effect.fn("desktop.saveCopy")(function* ({
    path: raw,
    source,
    overwrite,
  }: typeof DesktopRequest.cases.SaveCopy.Type) {
    const path = yield* parsePath(raw);
    yield* readDesign(source);
    const current = yield* read(path);

    if (current !== null && !overwrite) {
      send(event.Exists.make({ path }));

      return;
    }

    yield* disk("Could not save the document copy. Check folder permissions and free space.", () =>
      atomicWrite(path, source),
    );
    yield* settings
      .remember(path)
      .pipe(
        Effect.catchTag("DiskError", ({ message }) =>
          Effect.sync(() => send(event.Warning.make({ message }))),
        ),
      );
    // The content came from a room, so the choice for a replaced file no longer fits.
    yield* chooseCover(path, null);
    send(event.SavedCopy.make({ path, recent: settings.current().recent }));
  });

  function dispatch(command: typeof DesktopCommand.Type) {
    send(event.Command.make({ command }));
  }

  const restoreActive = Effect.fn("desktop.restoreActive")(function* (
    rawPath: string,
    diskBaseline: string | null,
    isDirty: boolean,
  ) {
    if (rawPath.length === 0) {
      detach();
      dirty = isDirty;

      return;
    }

    const path = yield* parsePath(rawPath);

    const close = yield* Effect.try({
      try: () =>
        watchFile(
          path,
          () => submit(check(path)),
          () =>
            send(
              event.Warning.make({ message: "File watching stopped. Reopen the file to resume." }),
            ),
        ),
      catch: () => new DiskError({ message: "Cannot watch this folder. Choose another location." }),
    });

    detach();
    active = { path, source: diskBaseline, close };
    dirty = isDirty;
    yield* check(path);
  });

  /** Follow the disk copy of the file that is now open. Its last known contents still count. */
  const attach = Effect.fn("desktop.attach")(function* (path: string) {
    if ((active?.path ?? "") === path) return;

    if (active !== undefined) baselines.set(active.path, active.source);
    const unsaved = dirty;
    // The earlier file must not stay active when the folder of the next one cannot be watched.
    detach();
    dirty = unsaved;
    yield* restoreActive(path, baselines.get(path) ?? null, unsaved);
  });

  const handle = Effect.fn("desktop.receive")(function* (text: string) {
    const request = yield* decode(text);
    yield* DesktopRequest.match(request, {
      Command: ({ command }) => Effect.sync(() => dispatch(command)),
      Dirty: ({ dirty: next }) =>
        Effect.sync(() => {
          dirty = next;
        }),
      Bounds: ({ bounds }) =>
        settings
          .move(bounds)
          .pipe(
            Effect.catchTag("DiskError", ({ message }) =>
              Effect.sync(() => send(event.Warning.make({ message }))),
            ),
          ),
      Detach: () => Effect.sync(detach),
      Attach: ({ path }) => attach(path),
      Snapshot: () => Effect.void,
      Files: () => Effect.void,
      RefreshFonts: () => Effect.void,
      Open: ({ path }) => open(path),
      Cover: ({ path, cover }) =>
        parsePath(path).pipe(Effect.flatMap((file) => chooseCover(file, cover))),
      Save: save,
      SaveCopy: saveCopy,
      Keep: Effect.fn("desktop.keep")(function* ({ path }: typeof DesktopRequest.cases.Keep.Type) {
        if (active?.path !== path) return;
        active.source = yield* read(active.path);
        dirty = true;
        send(event.Kept.make({ path }));
      }),
    });
  });

  return {
    receive: (text: string) => submit(handle(text)),
    dispatch,
    dirty: () => dirty,
    diskBaseline: () => active?.source ?? null,
    /** Disk contents of a file that is not open, as this tab last knew them. */
    baselineOf: (path: string) =>
      active?.path === path ? active.source : (baselines.get(path) ?? null),
    restoreBaselines: (known: Readonly<Record<string, string | null>>) => {
      for (const [path, source] of Object.entries(known)) baselines.set(path, source);
    },
    activePath: () => active?.path ?? "",
    recheck: () => {
      if (active !== undefined) submit(check(active.path));
    },
    restoreActive: (rawPath: string, diskBaseline: string | null, isDirty: boolean) =>
      submit(restoreActive(rawPath, diskBaseline, isDirty)),
    close: () => {
      closed = true;

      return lock.withPermit(Effect.sync(detach));
    },
  };
}
