import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Schema } from "effect";
import { CommentThreadId, PageId, type CommentAnchor } from "@draftroom/core";
import { loadCommentReadState } from "./comment-storage.ts";
import { CommentStore } from "./comment-store.ts";
import { FileId } from "./file-directory.ts";

const readsKey = "draftroom.comment-reads.v1";

/** How builds from before the unread marks read that key. */
const decodeOlderReads = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Int))),
);

const fileId = FileId.make("shared-by-two-tabs");

const anchor: CommentAnchor = { kind: "page", pageId: PageId.make("canvas"), x: 10, y: 20 };

/** One tab with the file open. Tabs share only the browser's storage. */
function openTab() {
  const store = new CommentStore();
  store.setActiveLocalFile(fileId);

  const add = (body: string) => {
    const created = store.createThread({ anchor, body, attachments: [] });

    if (!created.ok) throw new Error(created.reason);

    return created.threadId;
  };

  const bodies = () => store.getSnapshot().threads.map((thread) => thread.messages[0].body);
  const unread = (id: CommentThreadId) => store.getSnapshot().readState.get(id)?.markedUnread;

  return { store, add, bodies, unread };
}

describe("comments of a local file open in two tabs", () => {
  const items = new Map<string, string>();
  let full = false;

  beforeEach(() => {
    items.clear();
    full = false;
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (full) throw new Error("Browser storage quota exceeded");
        items.set(key, value);
      },
      removeItem: (key: string) => items.delete(key),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("does not bring back a thread the other tab deleted", () => {
    const first = openTab();
    const deleted = first.add("Deleted in the first tab");
    const kept = first.add("Resolved in the second tab");
    const second = openTab();

    expect(first.store.deleteThread(deleted).ok).toBe(true);
    expect(second.store.setThreadStatus(kept, "resolved").ok).toBe(true);

    expect(second.bodies()).toEqual(["Resolved in the second tab"]);
    expect(openTab().bodies()).toEqual(["Resolved in the second tab"]);
    expect(openTab().store.getSnapshot().threads[0]?.status).toBe("resolved");
  });

  it("does not bring back the only thread after the other tab deleted it", () => {
    const first = openTab();
    const only = first.add("Only thread");
    const second = openTab();
    first.store.deleteThread(only);
    second.add("New thread");
    expect(openTab().bodies()).toEqual(["New thread"]);
  });

  it("refuses a reply to a thread the other tab deleted and hides the thread", () => {
    const first = openTab();
    const deleted = first.add("Deleted in the first tab");
    const second = openTab();
    first.store.deleteThread(deleted);

    expect(second.store.addReply(deleted, "Too late", []).ok).toBe(false);
    expect(second.bodies()).toEqual([]);
    expect(second.store.getSnapshot().notice).toMatch(/not found|deleted/i);
  });

  it("only loses a thread to a room that sent all its comments", () => {
    openTab().add("Not in the room yet");
    const room = new CommentStore();
    room.leaveRoomFor(fileId, false);
    expect(room.getThreadsForExport().map((thread) => thread.messages[0].body)).toEqual([
      "Not in the room yet",
    ]);
    const complete = new CommentStore();
    complete.leaveRoomFor(fileId, true);
    expect(complete.getThreadsForExport()).toEqual([]);
  });

  it("keeps threads added in both tabs", () => {
    const first = openTab();
    const second = openTab();
    first.add("From the first tab");
    second.add("From the second tab");
    first.add("Again from the first tab");

    expect(openTab().bodies().toSorted()).toEqual([
      "Again from the first tab",
      "From the first tab",
      "From the second tab",
    ]);
  });

  it("keeps a change that storage had no room for while taking the other tab's changes", () => {
    const first = openTab();
    const deleted = first.add("Deleted in the second tab");
    const second = openTab();

    full = true;
    first.add("Not saved yet");
    full = false;
    second.store.deleteThread(deleted);
    second.add("From the second tab");
    first.add("Saved now");

    expect(openTab().bodies().toSorted()).toEqual([
      "From the second tab",
      "Not saved yet",
      "Saved now",
    ]);
  });

  it("does not count a refused action as an unsaved change", () => {
    const tab = openTab();
    const id = tab.add("Saved in the file");
    tab.store.markSaved(fileId, tab.store.getThreadsForExport());
    expect(tab.store.addReply(CommentThreadId.make("t-missing"), "Nowhere", []).ok).toBe(false);
    expect(tab.store.getSnapshot().unsaved).toBe(false);
    expect(tab.store.deleteThread(id).ok).toBe(true);
    expect(tab.store.getSnapshot().unsaved).toBe(true);
  });

  it("lets a deletion win over a change that was never saved", () => {
    const first = openTab();
    const id = first.add("Deleted in the second tab");
    const second = openTab();
    full = true;
    first.store.setThreadStatus(id, "resolved");
    full = false;
    second.store.deleteThread(id);
    first.add("Next");
    expect(openTab().bodies()).toEqual(["Next"]);
  });

  it("shows a thread as read when another tab already read its latest reply", () => {
    const first = openTab();
    const id = first.add("Read in both tabs");
    const second = openTab();
    first.store.markThreadRead(id, Date.now() + 5000);
    const read = first.store.getSnapshot().readState.get(id);
    second.store.markThreadSeen(id, 1);
    expect(second.store.getSnapshot().readState.get(id)).toEqual(read);
  });

  it("keeps saved reads readable for older builds after marking a thread as unread", () => {
    items.set(readsKey, JSON.stringify({ "file:other": { "t-other": 5678 } }));
    const tab = openTab();
    const id = tab.add("Marked unread");
    tab.store.markThreadRead(id, 9000);
    tab.store.markThreadUnread(id);

    // An older build reads numbers only, and drops the reads of every file when it meets anything else.
    const stored = decodeOlderReads(items.get(readsKey) ?? "{}");
    expect(stored["file:other"]).toEqual({ "t-other": 5678 });
    expect(openTab().unread(id)).toBe(true);
  });

  it("keeps an unread mark when an older build saves its reads", () => {
    const tab = openTab();
    const id = tab.add("Marked unread");
    tab.store.markThreadUnread(id);
    items.set(readsKey, JSON.stringify({ ["file:" + fileId]: { "t-new": 42 } }));

    expect(openTab().unread(id)).toBe(true);
    expect(loadCommentReadState("file:" + fileId).get(CommentThreadId.make("t-new"))).toEqual({
      lastReadAt: 42,
      markedUnread: false,
    });
  });

  it("keeps a manual unread mark when another tab reads a different thread", () => {
    const first = openTab();
    const marked = first.add("Marked in the first tab");
    const other = first.add("Read in the second tab");
    const second = openTab();

    first.store.markThreadUnread(marked);
    second.store.markThreadRead(other, Date.now() + 1000);

    expect(openTab().unread(marked)).toBe(true);
    expect(openTab().unread(other)).toBe(false);
  });

  it("clears a mark made in another tab when the person opens that thread", () => {
    const first = openTab();
    const marked = first.add("Marked in the first tab");
    const second = openTab();
    first.store.markThreadUnread(marked);
    second.store.markThreadRead(marked);
    expect(openTab().unread(marked)).toBe(false);
  });

  it("records new activity on an open thread without clearing its unread mark", () => {
    const tab = openTab();
    const id = tab.add("Open while marked");
    tab.store.markThreadUnread(id);
    tab.store.markThreadSeen(id, Date.now() + 1000);
    expect(tab.unread(id)).toBe(true);
    expect(openTab().unread(id)).toBe(true);
    tab.store.markThreadRead(id);
    expect(openTab().unread(id)).toBe(false);
  });
});
