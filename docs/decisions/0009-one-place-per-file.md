# 9. One place per file in the browser

Accepted for the files that the browser editor keeps in `localStorage`, and for several tabs that use them at the same time. The desktop app keeps its files on disk and does not use this storage.

## Context

One key, `draftroom.document.v1`, held the design of the open file. A second one, `draftroom.files.v1`, held the list and every other design. Opening a file swapped its design with the one in the first key. That key belonged to a different file each time, so only one tab could save. A tab with another file stopped saving with "Files changed in another tab", and a reload opened whatever file any tab had opened last.

The rules for leaving a shared room, which decide which file a design belongs to, are in [ADR 0008](0008-links-and-offline-edits.md).

## Decisions

### 1. A design never moves

| Key                              | Content                                                                 |
| -------------------------------- | ----------------------------------------------------------------------- |
| `draftroom.files.v2.design:<id>` | The design of one file                                                  |
| `draftroom.files.v2.file:<id>`   | What the list says about it: name, folder, cover, archive, dates, order |
| `draftroom.files.v2.folder:<id>` | One folder                                                              |
| `draftroom.files.v2.last`        | The ID of the file that was opened or changed last                      |
| `draftroom.document.v1`          | The design of the file that `draftroom.files.v1` calls `home`           |
| `draftroom.files.v1`             | The marker of this layout, and files from before that nobody changed    |

`stored-files.ts` knows these keys. `local-files.ts` decides what one tab may write.

A file exists when its design is stored. A design without a record is listed with the name in the design. The name in the record wins over the one in the design, so another tab can rename a file without writing its design.

### 2. Each tab saves the file it shows

A tab remembers the text of its open file as it last read or wrote it. It writes only while storage still has that text. Otherwise both versions stay: the other one in storage, and this one on the canvas with "Files changed in another tab. Download a copy." A different open page or name is not a change of the content.

Two tabs can pass this check at the same moment. The `storage` event has the text that the other tab replaced. If that is not what this tab saved, the other tab never saw it, and this tab shows the same notice.

This only works while the file is still open. If the tab opens another file in the milliseconds before the event arrives, the other version replaces its last edit without a notice.

### 3. The list is changed field by field

A command compares the list before and after it and writes only the fields that differ, over what storage has at that moment. Two tabs that change different files, folders or fields keep both changes. Two changes to the same field keep the last one. If two tabs make two folders with one name, the later one shows with a number.

The `storage` event tells other tabs about the list. They do not follow each edit of a design, because a design can be large. They read it when it is needed, such as when **My files** opens.

### 4. An archived file that is still open

A tab that has a file open keeps saving into it after another tab archives it, and says so. The file stays in the archive. After a reload the tab opens the last used file and says why. If a file is gone from storage, the tab does not write it again and offers a download.

### 5. A tab opens the file in its address

A reload opens the file that the tab showed. Without an address, or when its file is gone or archived, the last used file opens. If that one is archived too, the last edited file opens.

### 6. Undo does not take back the work of another tab

Undo can go back to the file that was open before. It opens that file as storage has it now. If another tab changed it, the older steps for it are dropped.

## Older data and older versions

Loading writes nothing. The first change writes `draftroom.files.v1` in the second layout: `{"version":2,"home":…,"files":[…],"folders":[…]}`. It has the same content in fewer characters, so there is always room for it. Nothing else of this layout is written before it.

The file that was open keeps its design in `draftroom.document.v1`. Another file moves to its own key when it is first changed, and only then leaves the old list. The files that stay in the list keep their place in it. A browser that stops at any point still has every file.

Earlier versions refuse a list that they do not know. They show the home design with "Could not load files. Autosave paused." and write nothing. A tab of an earlier version that is still open finds the list changed and stops saving, as it did before. Until the first change with this layout, both versions can use the same data.

Going back to an earlier version is therefore safe but not useful. After the first change it shows only one file, and it does not say where the others are. They are still stored and show again in this version. The release notes have to say so:

> Files that you change with this version do not open in earlier ones. An earlier version then shows a single file and does not save. Your other files are still there. Open this version again to see them.

A file switch that an earlier version did not finish is finished or undone in memory, by the same rule as before: the design in `draftroom.document.v1` decides.

## Recently used files

**Recents** in the dashboard keeps its own times in `draftroom.recent-files.v1`. They say when a person opened a file. The records here only say when it was last edited, so they cannot replace that list.

## Limits

- All files share the browser's limit for `localStorage`, usually about 5 million characters. A command writes all of its keys or takes them back, and says "Save failed. Download a copy."
- A file from the old list needs room for a second copy while it moves. When there is none, its changes are refused and its old version stays.
- One damaged design, record or folder pauses autosave for all files, as a damaged list did before. The tab still shows its own file if that can be read.
- Two changes to different fields of the same record within a few milliseconds can lose one, because `localStorage` has no lock. The `storage` event shows that it happened, but a tab that writes its field again makes a new event for the other one. Two tabs could answer each other without end, so this needs more than a second write.
