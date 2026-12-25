import { fromSheet, LayerId, type DesignFile } from "@draftroom/core";
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Copy,
  File,
  Folder,
  FolderInput,
  FolderPlus,
  Layers,
  Plus,
  Search,
  X,
} from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { isVisibleArtboard } from "./artboard-title.tsx";
import { FolderId, addFolder, folderPath } from "./file-folders.ts";
import { indexScene } from "./geometry.ts";
import { FileId, type Directory, type FileEntry } from "./local-files.ts";
import { renderTree } from "./render-tree.tsx";
import { session } from "./session.ts";
import "./dashboard.css";

function FileCard({
  file,
  location,
  selected,
  active,
  select,
  open,
  cover,
}: {
  file: FileEntry;
  location: string;
  selected: boolean;
  active: boolean;
  select: () => void;
  open: () => void;
  cover: (id: LayerId) => void;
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

  return (
    <article className="file-card" data-selected={selected}>
      <button className="file-preview" aria-label={"Open " + design.name} onClick={open}>
        {board && scene ? (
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
                {renderTree(scene, null, new Set(), 1, null, null)}
              </div>
            </foreignObject>
          </svg>
        ) : (
          <File aria-hidden="true" />
        )}
      </button>
      <button
        className="file-select"
        aria-label={"Select " + design.name}
        aria-pressed={selected}
        onClick={select}
      >
        {selected && <Check />}
      </button>
      <div className="file-info">
        <button onClick={open} title={design.name}>
          <strong>{design.name}</strong>
        </button>
        {active && <small>Current</small>}
      </div>
      <div className="file-meta">
        <Layers />
        {design.pages.length} {design.pages.length === 1 ? "page" : "pages"}
        {boards.length > 1 && (
          <select
            aria-label={"Cover for " + design.name}
            value={board?.id}
            onChange={(event) => cover(LayerId.make(event.currentTarget.value))}
          >
            {boards.map(({ page, layer }) => (
              <option key={layer.id} value={layer.id}>
                {design.pages.length > 1 ? page.name + " / " : ""}
                {layer.name}
              </option>
            ))}
          </select>
        )}
      </div>
      {location && (
        <p className="file-location">
          <Folder />
          {location}
        </p>
      )}
    </article>
  );
}

type Panel =
  | { kind: "browse" }
  | { kind: "move"; parent: FolderId | null }
  | { kind: "create"; parent: FolderId | null };

/** The modal keeps the current canvas mounted so closing the dashboard restores its view. */
export function Dashboard({
  directory,
  design,
  close,
  warning,
}: {
  directory: Directory;
  design: DesignFile;
  close: () => void;
  warning: string | null;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [folder, setFolder] = useState(directory.current.folder);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState(new Set<FileId>());
  const [panel, setPanel] = useState<Panel>({ kind: "browse" });
  const [error, setError] = useState<string | null>(null);
  const { folders, current, files } = directory;
  const path = folderPath(folders, folder);
  const query = search.trim().toLowerCase();
  const all = [{ ...current, design }, ...files];

  const visible = all.filter((file) =>
    query ? file.design.name.toLowerCase().includes(query) : file.folder === folder,
  );

  const children = folders.filter((item) =>
    query ? item.name.toLowerCase().includes(query) : item.parent === folder,
  );

  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    node?.querySelector("input")?.focus();

    return () => node?.close();
  }, []);

  function reset() {
    setSelected(new Set());
    setPanel({ kind: "browse" });
    setError(null);
  }

  function browse(id: FolderId | null) {
    reset();
    setSearch("");
    setFolder(id);
  }

  function save(next: Directory, target?: FileEntry) {
    const problem = session.manageFiles(next, target);

    if (problem !== null) {
      setError(problem);

      return false;
    }

    reset();

    if (target) close();

    return true;
  }

  function duplicate() {
    const copies: FileEntry[] = [];

    for (const file of all) {
      if (selected.has(file.id))
        copies.push({
          ...file,
          id: FileId.make(crypto.randomUUID()),
          design: { ...file.design, name: file.design.name + " copy" },
        });
    }

    save({ ...directory, files: [...copies, ...files] });
  }

  function move(parent: FolderId | null, nextFolders = folders) {
    const next = {
      current: selected.has(current.id) ? { ...current, folder: parent } : current,
      folders: nextFolders,
      files: files.map((file) => (selected.has(file.id) ? { ...file, folder: parent } : file)),
    };

    if (save(next)) browse(parent);
  }

  function create(name: string, parent: FolderId | null) {
    const id = FolderId.make(crypto.randomUUID());
    const next = addFolder(folders, { id, parent, name: name.trim() });

    if (!next) setError("Choose a unique folder name.");
    else move(id, next);
  }

  return (
    <dialog
      ref={dialog}
      className="dashboard"
      aria-label="Personal files"
      onCancel={(event) => {
        event.preventDefault();

        if (panel.kind === "browse") close();
        else reset();
      }}
    >
      <div className="files-header">
        <button onClick={close} title="Back to editor">
          <ArrowLeft />
          Back to editor
        </button>
        <label>
          <Search />
          <input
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
        <button
          onClick={() => {
            reset();
            setPanel({ kind: "create", parent: folder });
          }}
        >
          <FolderPlus />
          New folder
        </button>
        <button
          className="files-primary"
          onClick={() =>
            save(directory, {
              id: FileId.make(crypto.randomUUID()),
              folder,
              design: fromSheet({ version: 1, name: "Untitled", layers: [] }),
            })
          }
        >
          <Plus />
          New file
        </button>
      </div>
      <div className="files-body">
        <nav aria-label="Folder path">
          <button onClick={() => browse(null)} aria-label="All files">
            My files
          </button>
          {!query &&
            path.map((item) => (
              <button key={item.id} onClick={() => browse(item.id)}>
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
        {(error ?? warning) !== null && <p role="alert">{error ?? warning}</p>}
        {panel.kind !== "browse" ? (
          <form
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
                {folders.map((item) => (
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
                : selected.size
                  ? "Create and move"
                  : "Create folder"}
            </button>
            <button type="button" onClick={reset}>
              Cancel
            </button>
          </form>
        ) : (
          selected.size > 0 && (
            <div className="file-tools">
              <strong>{selected.size} selected</strong>
              <button onClick={duplicate}>
                <Copy />
                Duplicate files
              </button>
              <button onClick={() => setPanel({ kind: "move", parent: folder })}>
                <FolderInput />
                Move
              </button>
              <button aria-label="Clear selection" onClick={reset}>
                <X />
              </button>
            </div>
          )
        )}
        {children.length > 0 && (
          <div className="files-grid">
            {children.map((item) => (
              <button className="folder-item" key={item.id} onClick={() => browse(item.id)}>
                <Folder />
                {item.name}
              </button>
            ))}
          </div>
        )}
        <div className="files-grid">
          {visible.map((file) => (
            <FileCard
              key={file.id}
              file={file}
              location={
                query
                  ? ["My files", ...folderPath(folders, file.folder).map((item) => item.name)].join(
                      " / ",
                    )
                  : ""
              }
              active={file.id === current.id}
              selected={selected.has(file.id)}
              select={() => {
                setPanel({ kind: "browse" });
                setSelected(selected.symmetricDifference(new Set([file.id])));
              }}
              open={() => (file.id === current.id ? close() : save(directory, file))}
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
            />
          ))}
        </div>
        {visible.length === 0 && children.length === 0 && (
          <p className="files-empty">
            {query ? "No matching files or folders" : "This folder is empty."}
          </p>
        )}
      </div>
    </dialog>
  );
}
