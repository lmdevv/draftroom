import { fromSheet, LayerId, type DesignFile } from "@draftroom/core";
import {
  Archive,
  ArrowLeft,
  Check,
  ChevronRight,
  Copy,
  File,
  Folder,
  FolderInput,
  FolderPlus,
  Layers,
  LayoutGrid,
  List,
  Plus,
  Search,
  X,
} from "lucide-react";
import { Effect } from "effect";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { isVisibleArtboard } from "./artboard-title.tsx";
import { collab } from "./collab-client.ts";
import { writeClipboardText } from "./copy-layer.ts";
import {
  buildDashboardFileLink,
  currentTimestamp,
  duplicateFileEntries,
  focusAfterRemoval,
  formatRelativeTime,
  libraryFailureMessage,
  resolveMenuTargets,
  storedDate,
} from "./dashboard-helpers.ts";
import { desktopKey } from "./desktop-access.ts";
import { FileId, type Directory, type FileEntry } from "./file-directory.ts";
import { FolderId, addFolder, archivedFolders, folderPath } from "./file-folders.ts";
import { indexScene } from "./geometry.ts";
import type { FileCall } from "./mcp-protocol.ts";
import { Menu, type MenuAnchor, type MenuItem } from "./menu.tsx";
import { useDashboardView, type DashboardView } from "./preferences.ts";
import { renderTree } from "./render-tree.tsx";
import { session } from "./session.ts";
import "./dashboard.css";

function isContextMenuKey(event: ReactKeyboardEvent<HTMLElement>): boolean {
  const key = event.key.toLowerCase();

  return (
    key === "contextmenu" ||
    (key === "f10" && event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey)
  );
}

function RelativeTimeCell({
  timestamp,
  now,
  label,
}: {
  readonly timestamp: number | undefined;
  readonly now: number;
  readonly label: "Last edited" | "Created";
}) {
  const date = storedDate(timestamp);

  if (timestamp === undefined || date === undefined) return <span className="file-time" />;

  return (
    <span
      className="file-time"
      aria-label={label}
      data-label={label === "Last edited" ? "Edited" : label}
    >
      <time dateTime={date.toISOString()} title={date.toLocaleString()}>
        {formatRelativeTime(timestamp, now)}
      </time>
    </span>
  );
}

/** The new name stays in this field, so typing does not draw every preview again. */
function RenameField({
  name,
  commit,
  cancel,
}: {
  readonly name: string;
  readonly commit: (name: string, restoreFocus: boolean) => void;
  readonly cancel: () => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(name);

  useLayoutEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);

  return (
    <input
      ref={field}
      type="text"
      className="file-rename-input"
      aria-label="File name"
      value={draft}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onKeyDown={(event) => {
        event.stopPropagation();

        if (event.nativeEvent.isComposing) return;

        if (event.key === "Enter") {
          event.preventDefault();
          commit(draft, true);
        } else if (event.key === "Escape") {
          event.preventDefault();
          cancel();
        }
      }}
      onBlur={() => commit(draft, false)}
    />
  );
}

function FileItem({
  view,
  readOnly,
  file,
  location,
  selected,
  active,
  renaming,
  now,
  setTitleRef,
  onCommitRename,
  onCancelRename,
  select,
  open,
  cover,
  openMenu,
}: {
  readonly view: DashboardView;
  readonly readOnly: boolean;
  readonly file: FileEntry;
  readonly location: string;
  readonly selected: boolean;
  readonly active: boolean;
  readonly renaming: boolean;
  readonly now: number;
  readonly setTitleRef: (node: HTMLButtonElement | null) => void;
  readonly onCommitRename: (name: string, restoreFocus: boolean) => void;
  readonly onCancelRename: () => void;
  readonly select: () => void;
  readonly open: () => void;
  readonly cover: (id: LayerId) => void;
  readonly openMenu: (anchor: MenuAnchor) => void;
}) {
  const { design } = file;

  const boards = design.pages.flatMap((page) =>
    page.layers.filter(isVisibleArtboard).map((layer) => ({ page, layer })),
  );

  const preview = boards.find(({ layer }) => layer.id === file.cover) ?? boards[0];
  const board = preview?.layer;

  const scene =
    preview &&
    indexScene({
      version: 1,
      name: design.name,
      layers: preview.page.layers.filter(
        (layer) => layer.parent !== null || layer === preview.layer,
      ),
    });

  function onControlKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    if (!isContextMenuKey(event)) return;

    event.preventDefault();
    event.stopPropagation();

    if (event.repeat) return;

    const box = event.currentTarget.getBoundingClientRect();
    openMenu({ x: box.left + 24, y: Math.min(box.bottom, box.top + 48) });
  }

  const previewGraphic =
    board && scene ? (
      <svg
        aria-hidden="true"
        width="100%"
        height="100%"
        viewBox={[0, 0, board.width, board.height].join(" ")}
      >
        <foreignObject width={board.width} height={board.height}>
          <div
            style={{
              position: "relative",
              left: -board.x,
              top: -board.y,
              width: board.width,
              height: board.height,
            }}
          >
            {renderTree(scene, null, null, null)}
          </div>
        </foreignObject>
      </svg>
    ) : (
      <File aria-hidden="true" />
    );

  const titleControl =
    renaming && !readOnly ? (
      <RenameField name={design.name} commit={onCommitRename} cancel={onCancelRename} />
    ) : (
      <button
        ref={setTitleRef}
        type="button"
        className="file-title"
        onClick={open}
        onKeyDown={onControlKeyDown}
        title={design.name}
      >
        <strong>{design.name}</strong>
      </button>
    );

  const coverSelect =
    !readOnly && boards.length > 1 ? (
      <select
        aria-label={"Cover for " + design.name}
        value={board?.id}
        onKeyDown={onControlKeyDown}
        onChange={(event) => cover(LayerId.make(event.currentTarget.value))}
      >
        {boards.map(({ page, layer }) => (
          <option key={layer.id} value={layer.id}>
            {design.pages.length > 1 ? page.name + " / " : ""}
            {layer.name}
          </option>
        ))}
      </select>
    ) : null;

  if (view === "list") {
    return (
      <article className="file-row" data-selected={selected} data-file-id={file.id}>
        <div className="file-row-main">
          {readOnly ? null : (
            <button
              type="button"
              className="file-select"
              aria-label={"Select " + design.name}
              aria-pressed={selected}
              onClick={select}
              onKeyDown={onControlKeyDown}
            >
              {selected && <Check />}
            </button>
          )}
          <button
            type="button"
            className="file-preview"
            aria-label={"Open " + design.name}
            onClick={open}
            onKeyDown={onControlKeyDown}
          >
            {previewGraphic}
          </button>
          <div className="file-row-details">
            <div className="file-info">
              {titleControl}
              {active && <small>Current</small>}
            </div>
            <div className="file-row-sub">
              <span className="file-pages">
                <Layers aria-hidden="true" />
                {design.pages.length} {design.pages.length === 1 ? "page" : "pages"}
              </span>
              {location && (
                <span className="file-location">
                  <Folder aria-hidden="true" />
                  {location}
                </span>
              )}
              {coverSelect}
            </div>
          </div>
        </div>
        <RelativeTimeCell timestamp={file.updatedAt} now={now} label="Last edited" />
        <RelativeTimeCell timestamp={file.createdAt} now={now} label="Created" />
      </article>
    );
  }

  return (
    <article className="file-card" data-selected={selected} data-file-id={file.id}>
      <button
        type="button"
        className="file-preview"
        aria-label={"Open " + design.name}
        onClick={open}
        onKeyDown={onControlKeyDown}
      >
        {previewGraphic}
      </button>
      {readOnly ? null : (
        <button
          type="button"
          className="file-select"
          aria-label={"Select " + design.name}
          aria-pressed={selected}
          onClick={select}
          onKeyDown={onControlKeyDown}
        >
          {selected && <Check />}
        </button>
      )}
      <div className="file-info">
        {titleControl}
        {active && <small>Current</small>}
      </div>
      <div className="file-meta">
        <Layers aria-hidden="true" />
        {design.pages.length} {design.pages.length === 1 ? "page" : "pages"}
        {coverSelect}
      </div>
      {location && (
        <p className="file-location">
          <Folder aria-hidden="true" />
          {location}
        </p>
      )}
    </article>
  );
}

type Panel =
  | { readonly kind: "browse" }
  | { readonly kind: "move"; readonly parent: FolderId | null }
  | { readonly kind: "create"; readonly parent: FolderId | null };

/** The modal keeps the current canvas mounted so closing the dashboard restores its view. */
export function Dashboard({
  readOnly: viewer = false,
  directory,
  design,
  close,
  warning,
}: {
  readonly readOnly?: boolean;
  readonly directory: Directory;
  readonly design: DesignFile;
  readonly close: () => void;
  readonly warning: string | null;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const tools = useRef<HTMLFormElement>(null);
  const titleRefs = useRef(new Map<FileId, HTMLButtonElement>());
  const renameHandledRef = useRef(false);
  /** Files to try for the focus after the next render. The search field comes last. */
  const nextFocus = useRef<readonly FileId[] | null>(null);
  const dashboardView = useDashboardView();
  const [now, setNow] = useState(() => Date.now());
  const [folder, setFolder] = useState(directory.current.folder);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState(new Set<FileId>());
  const [panel, setPanel] = useState<Panel>({ kind: "browse" });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [fileMenu, setFileMenu] = useState<{
    readonly id: FileId;
    readonly anchor: MenuAnchor;
  } | null>(null);

  const [renamingId, setRenamingId] = useState<FileId | null>(null);

  const { folders, current, files } = directory;
  const view = dashboardView.value;
  const path = folderPath(folders, folder);
  const query = search.trim().toLowerCase();
  const hidden = archivedFolders(folders);
  const available = (id: FolderId | null) => id === null || !hidden.has(id);
  const destinations = folders.filter((item) => !hidden.has(item.id));
  const archived = folders.filter((item) => item.archived === true && available(item.parent));
  const removed = files.filter((file) => file.archived === true && available(file.folder));

  const all: readonly FileEntry[] = [
    { ...current, design },
    ...files.filter((file) => file.archived !== true && available(file.folder)),
  ];

  const visible = all.filter((file) =>
    query ? file.design.name.toLowerCase().includes(query) : file.folder === folder,
  );

  const children = destinations.filter((item) =>
    query ? item.name.toLowerCase().includes(query) : item.parent === folder,
  );

  // A search or a rename can hide a selected file. Commands only touch the ones on screen.
  const chosen: ReadonlySet<FileId> = new Set(
    visible.flatMap((file) => (selected.has(file.id) ? [file.id] : [])),
  );

  // A shared room keeps the files of this browser as they are.
  const inRoom = collab.isCollaborative();
  const readOnly = viewer || inRoom;
  const canCopyLink = desktopKey === undefined && !inRoom;
  const menuFile = fileMenu === null ? undefined : visible.find((item) => item.id === fileMenu.id);
  const alertMessage = error ?? warning ?? dashboardView.warning;

  useLayoutEffect(() => {
    session.followOtherTabs();
    const node = dialog.current;
    node?.showModal();
    node?.querySelector("input")?.focus();

    return () => node?.close();
  }, []);

  useEffect(() => {
    const node = dialog.current;

    if (node === null) return undefined;

    function handleContextMenu(event: MouseEvent) {
      if (
        !(event.target instanceof Element) ||
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLSelectElement
      ) {
        return;
      }

      const card = event.target.closest<HTMLElement>("[data-file-id]");
      const id = card?.dataset.fileId;

      if (id === undefined) return;

      event.preventDefault();
      event.stopPropagation();
      setFileMenu({ id: FileId.make(id), anchor: { x: event.clientX, y: event.clientY } });
    }

    node.addEventListener("contextmenu", handleContextMenu);

    return () => node.removeEventListener("contextmenu", handleContextMenu);
  }, []);

  useLayoutEffect(() => {
    if (panel.kind === "browse") return;

    tools.current
      ?.querySelector<HTMLElement>(panel.kind === "create" ? "input" : "select")
      ?.focus({ preventScroll: true });
  }, [panel.kind]);

  useLayoutEffect(() => {
    if (nextFocus.current === null) return;

    const [title] = nextFocus.current.flatMap((id) => titleRefs.current.get(id) ?? []);

    nextFocus.current = null;

    if (title === undefined) searchField.current?.focus();
    else title.focus();
  });

  function reset() {
    setSelected(new Set());
    setPanel({ kind: "browse" });
    setFileMenu(null);
    setRenamingId(null);
    setError(null);
    setNotice(null);
  }

  function browse(id: FolderId | null) {
    reset();
    setSearch("");
    setFolder(id);
  }

  /** Close the form and return to the files it was for. */
  function closePanel() {
    nextFocus.current = [...chosen];
    reset();
  }

  function done(problem: string | null) {
    if (problem !== null) {
      setError(problem);

      return false;
    }

    setNow(currentTimestamp());
    reset();

    return true;
  }

  function save(next: Directory) {
    return done(session.manageFiles(directory, next));
  }

  function open(file: FileEntry) {
    if (done(session.openStored(file))) close();
  }

  function runLibrary(call: FileCall, fallback: string, clearSelection = true) {
    const problem = Effect.runSync(
      session.manageLibrary(call).pipe(
        Effect.match({
          onSuccess: () => null,
          onFailure: (failure) => libraryFailureMessage(failure, fallback, warning),
        }),
      ),
    );

    if (problem !== null) {
      setError(problem);

      return false;
    }

    setNow(currentTimestamp());

    if (clearSelection) reset();
    else {
      setError(null);
      setNotice(null);
    }

    return true;
  }

  function restore(call: Extract<FileCall, { name: "restore_file" | "restore_folder" }>) {
    if (runLibrary(call, "Could not restore this item. Check available storage and reload."))
      nextFocus.current = call.name === "restore_file" ? [call.arguments.fileId] : [];
  }

  function duplicateTargets(targets: ReadonlySet<FileId>) {
    const stamp = currentTimestamp();

    const copies = duplicateFileEntries(all, targets, stamp, () =>
      FileId.make(crypto.randomUUID()),
    );

    if (copies.length === 0) return;

    save({ ...directory, files: [...copies, ...files] });
  }

  function move(parent: FolderId | null, nextFolders = folders) {
    const next = {
      current: chosen.has(current.id) ? { ...current, folder: parent } : current,
      folders: nextFolders,
      files: files.map((file) => (chosen.has(file.id) ? { ...file, folder: parent } : file)),
    };

    if (!save(next)) return;
    nextFocus.current = [...chosen];
    browse(parent);
  }

  function create(name: string, parent: FolderId | null) {
    const id = FolderId.make(crypto.randomUUID());
    const next = addFolder(folders, { id, parent, name: name.trim() });

    if (!next) setError("Choose a unique folder name.");
    else move(id, next);
  }

  function openFile(file: FileEntry) {
    if (file.id === current.id) close();
    else open(file);
  }

  function startRename(file: FileEntry) {
    renameHandledRef.current = false;
    setRenamingId(file.id);
    setError(null);
    setNotice(null);
  }

  function commitRename(file: FileEntry, name: string, restoreFocus: boolean) {
    if (renameHandledRef.current) return;

    renameHandledRef.current = true;

    if (restoreFocus) {
      const ids = visible.map((item) => item.id);
      nextFocus.current = [file.id, ...focusAfterRemoval(ids, new Set([file.id]))];
    }

    const trimmed = name.trim();
    setRenamingId(null);

    if (trimmed === "" || trimmed === file.design.name) return;

    runLibrary(
      { name: "rename_file", arguments: { fileId: file.id, name: trimmed } },
      "Could not rename this file. Check available storage and reload.",
      false,
    );
  }

  function cancelRename(fileId: FileId) {
    if (renameHandledRef.current) return;

    renameHandledRef.current = true;
    nextFocus.current = [fileId];
    setRenamingId(null);
  }

  function startMove(targets: ReadonlySet<FileId>) {
    setError(null);
    setNotice(null);
    setSelected(new Set(targets));
    setPanel({ kind: "move", parent: folder });
  }

  function archiveTargets(targets: ReadonlySet<FileId>) {
    if (targets.has(current.id)) return;

    const [first, ...rest] = all.flatMap((item) => (targets.has(item.id) ? [item.id] : []));

    if (first === undefined) return;

    const call: FileCall =
      rest.length === 0
        ? { name: "archive_file", arguments: { fileId: first } }
        : { name: "archive_resources", arguments: { resourceIds: [first, ...rest] } };

    if (runLibrary(call, "Could not archive this file. Check available storage and reload.")) {
      nextFocus.current = focusAfterRemoval(
        visible.map((item) => item.id),
        targets,
      );
    }
  }

  function copyFileLink(file: FileEntry) {
    const built = buildDashboardFileLink(file, window.location.origin, window.location.pathname);

    void Effect.runPromise(
      writeClipboardText(built.url).pipe(
        Effect.match({
          onSuccess: () => {
            setError(null);
            setNotice(built.notice);
            session.reportNotice(built.notice);
          },
          onFailure: () => {
            setNotice(null);
            setError("Clipboard unavailable. Link not copied.");
          },
        }),
      ),
    );
  }

  function fileMenuGroups(file: FileEntry): readonly (readonly MenuItem[])[] {
    const primary: MenuItem[] = [{ id: "open", label: "Open", run: () => openFile(file) }];

    if (canCopyLink) {
      primary.push({ id: "copy-link", label: "Copy link", run: () => copyFileLink(file) });
    }

    if (readOnly) return [primary];

    const targets = resolveMenuTargets(file.id, chosen);

    return [
      primary,
      [
        { id: "rename", label: "Rename", run: () => startRename(file) },
        { id: "duplicate", label: "Duplicate", run: () => duplicateTargets(targets) },
        { id: "move", label: "Move to\u2026", run: () => startMove(targets) },
      ],
      [
        {
          id: "archive",
          label: "Archive",
          disabled: targets.has(current.id),
          run: () => archiveTargets(targets),
        },
      ],
    ];
  }

  return (
    <dialog
      ref={dialog}
      className="dashboard"
      aria-label="Personal files"
      onCancel={(event) => {
        event.preventDefault();

        if (fileMenu !== null) setFileMenu(null);
        else if (renamingId !== null) cancelRename(renamingId);
        else if (panel.kind === "browse") close();
        else closePanel();
      }}
    >
      <div className="files-header">
        <button type="button" onClick={close} title="Back to editor">
          <ArrowLeft />
          Back to editor
        </button>
        <label>
          <Search />
          <input
            ref={searchField}
            type="search"
            aria-label="Search files"
            placeholder="Search all files and folders"
            value={search}
            onChange={(event) => {
              reset();
              setSearch(event.currentTarget.value);
            }}
          />
        </label>
        {readOnly ? null : (
          <>
            <button
              type="button"
              onClick={() => {
                reset();
                setPanel({ kind: "create", parent: folder });
              }}
            >
              <FolderPlus />
              New folder
            </button>
            <button
              type="button"
              className="files-primary"
              onClick={() => {
                const stamp = currentTimestamp();

                open({
                  id: FileId.make(crypto.randomUUID()),
                  folder,
                  design: fromSheet({ version: 1, name: "Untitled", layers: [] }),
                  createdAt: stamp,
                  updatedAt: stamp,
                });
              }}
            >
              <Plus />
              New file
            </button>
          </>
        )}
      </div>
      <div className="files-body">
        <div className="files-bar">
          <nav aria-label="Folder path">
            <button type="button" onClick={() => browse(null)} aria-label="All files">
              My files
            </button>
            {!query &&
              path.map((item) => (
                <button type="button" key={item.id} onClick={() => browse(item.id)}>
                  <ChevronRight />
                  {item.name}
                </button>
              ))}
            {query && (
              <span>
                <ChevronRight />
                Search results
              </span>
            )}
          </nav>
          <fieldset className="files-view" aria-label="View layout">
            <button
              type="button"
              aria-label="Grid view"
              title="Grid view"
              aria-pressed={view === "grid"}
              onClick={() => dashboardView.update("grid")}
            >
              <LayoutGrid aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="List view"
              title="List view"
              aria-pressed={view === "list"}
              onClick={() => dashboardView.update("list")}
            >
              <List aria-hidden="true" />
            </button>
          </fieldset>
        </div>
        <div className="files-status">
          {alertMessage !== null && <p role="alert">{alertMessage}</p>}
          {notice !== null && <output className="files-notice">{notice}</output>}
          {panel.kind !== "browse" ? (
            <form
              ref={tools}
              className="file-tools"
              onSubmit={(event) => {
                event.preventDefault();

                if (panel.kind === "move") move(panel.parent);
                else create(event.currentTarget.querySelector("input")?.value ?? "", panel.parent);
              }}
            >
              <label>
                {panel.kind === "move" ? "Move to" : "Create in"}{" "}
                <select
                  aria-label="Destination folder"
                  value={panel.parent ?? ""}
                  onChange={(event) =>
                    setPanel({
                      ...panel,
                      parent: event.currentTarget.value
                        ? FolderId.make(event.currentTarget.value)
                        : null,
                    })
                  }
                >
                  <option value="">My files</option>
                  {destinations.map((item) => (
                    <option key={item.id} value={item.id}>
                      {folderPath(folders, item.id)
                        .map((part) => part.name)
                        .join(" / ")}
                    </option>
                  ))}
                </select>
              </label>
              {panel.kind === "move" ? (
                <button
                  type="button"
                  onClick={() => setPanel({ kind: "create", parent: panel.parent })}
                >
                  <FolderPlus />
                  New destination
                </button>
              ) : (
                <input name="folder" aria-label="Folder name" placeholder="Folder name" required />
              )}
              <button className="files-primary" type="submit">
                {panel.kind === "move"
                  ? "Move here"
                  : chosen.size
                    ? "Create and move"
                    : "Create folder"}
              </button>
              <button type="button" onClick={closePanel}>
                Cancel
              </button>
            </form>
          ) : (
            chosen.size > 0 && (
              <div className="file-tools">
                <strong>{chosen.size} selected</strong>
                <button type="button" onClick={() => duplicateTargets(chosen)}>
                  <Copy />
                  Duplicate files
                </button>
                <button type="button" onClick={() => setPanel({ kind: "move", parent: folder })}>
                  <FolderInput />
                  Move
                </button>
                <button type="button" aria-label="Clear selection" onClick={reset}>
                  <X />
                </button>
              </div>
            )
          )}
        </div>
        {!readOnly && !query && (archived.length > 0 || removed.length > 0) && (
          <details className="file-archive">
            <summary>
              <Archive />
              Archived items ({archived.length + removed.length})
            </summary>
            {archived.map((item) => (
              <div key={item.id}>
                <Folder />
                {item.name}
                <button
                  type="button"
                  aria-label={"Restore folder " + item.name}
                  onClick={() =>
                    restore({ name: "restore_folder", arguments: { folderId: item.id } })
                  }
                >
                  Restore
                </button>
              </div>
            ))}
            {removed.map((file) => (
              <div key={file.id}>
                <File />
                {file.design.name}
                <button
                  type="button"
                  aria-label={"Restore file " + file.design.name}
                  onClick={() => restore({ name: "restore_file", arguments: { fileId: file.id } })}
                >
                  Restore
                </button>
              </div>
            ))}
          </details>
        )}
        {children.length > 0 && (
          <div className={view === "list" ? "folders-list" : "files-grid"}>
            {children.map((item) => (
              <button
                type="button"
                className="folder-item"
                key={item.id}
                onClick={() => browse(item.id)}
              >
                <Folder />
                {item.name}
              </button>
            ))}
          </div>
        )}
        {visible.length > 0 && (
          <div className={view === "list" ? "files-list" : "files-grid"} data-view={view}>
            {view === "list" && (
              <div className="files-list-header" aria-hidden="true">
                <span>Name</span>
                <span>Edited</span>
                <span>Created</span>
              </div>
            )}
            {visible.map((file) => (
              <FileItem
                key={file.id}
                view={view}
                readOnly={readOnly}
                file={file}
                location={
                  query
                    ? [
                        "My files",
                        ...folderPath(folders, file.folder).map((item) => item.name),
                      ].join(" / ")
                    : ""
                }
                active={file.id === current.id}
                selected={selected.has(file.id)}
                renaming={renamingId === file.id}
                now={now}
                setTitleRef={(node) => {
                  if (node === null) titleRefs.current.delete(file.id);
                  else titleRefs.current.set(file.id, node);
                }}
                onCommitRename={(name, restoreFocus) => commitRename(file, name, restoreFocus)}
                onCancelRename={() => cancelRename(file.id)}
                select={() => {
                  setPanel({ kind: "browse" });
                  setSelected(selected.symmetricDifference(new Set([file.id])));
                }}
                open={() => openFile(file)}
                cover={(cover) =>
                  save({
                    ...directory,
                    current: current.id === file.id ? { ...current, cover } : current,
                    files:
                      current.id === file.id
                        ? files
                        : files.with(files.indexOf(file), { ...file, cover }),
                  })
                }
                openMenu={(anchor) => setFileMenu({ id: file.id, anchor })}
              />
            ))}
          </div>
        )}
        {visible.length === 0 && children.length === 0 && (
          <p className="files-empty">
            {query ? "No matching files or folders" : "This folder is empty."}
          </p>
        )}
      </div>
      {menuFile !== undefined && fileMenu !== null ? (
        <Menu
          key={menuFile.id}
          label="File menu"
          groups={fileMenuGroups(menuFile)}
          anchor={fileMenu.anchor}
          close={() => setFileMenu(null)}
          passKey={() => false}
        />
      ) : null}
    </dialog>
  );
}
