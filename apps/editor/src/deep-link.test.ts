import { assert, describe, it } from "vitest";
import { Redacted } from "effect";
import {
  CommentAuthorId,
  CommentMessageId,
  CommentThreadId,
  LayerId,
  PageId,
  RoomId,
  fromSheet,
  newLayer,
  type CommentThread,
  type DesignFile,
} from "@draftroom/core";
import {
  buildDeepLink,
  parseDesktopKey,
  parseUrlFragment,
  resolveLinkInDesign,
} from "./deep-link.ts";
import { FileId } from "./file-directory.ts";

const sampleUuid = "550e8400-e29b-41d4-a716-446655440000";

describe("parseUrlFragment and parseDesktopKey", () => {
  it("parses desktop keys alone and alongside deep-link targets in hash or search", () => {
    const bare = parseUrlFragment("#" + sampleUuid);
    assert.isDefined(bare.desktopKey);
    assert.equal(Redacted.value(bare.desktopKey), sampleUuid);
    assert.isNull(bare.room);
    assert.isNull(bare.target);

    const hashTarget = parseUrlFragment("#" + sampleUuid + "&page=page-2&node=layer-9");
    assert.isDefined(hashTarget.desktopKey);
    assert.equal(Redacted.value(hashTarget.desktopKey), sampleUuid);
    assert.isNull(hashTarget.room);
    assert.deepEqual(hashTarget.target, {
      pageId: PageId.make("page-2"),
      layerId: LayerId.make("layer-9"),
    });

    const queryTarget = parseUrlFragment("#" + sampleUuid, "?page=page-3&node=layer-4");
    assert.isDefined(queryTarget.desktopKey);
    assert.equal(Redacted.value(queryTarget.desktopKey), sampleUuid);
    assert.deepEqual(queryTarget.target, {
      pageId: PageId.make("page-3"),
      layerId: LayerId.make("layer-4"),
    });

    assert.isUndefined(parseDesktopKey("#not-a-uuid"));
  });

  it("parses room fragments cleanly alongside page and layer targets without dropping room auth", () => {
    const parsed = parseUrlFragment(
      "#room=studio_1&token=super-secret&server=ws://127.0.0.1:4199/ws&page=p-2&node=hero-card",
    );

    assert.isUndefined(parsed.desktopKey);
    assert.isNotNull(parsed.room);
    assert.equal(parsed.room.roomId, RoomId.make("studio_1"));
    assert.isDefined(parsed.room.token);
    assert.equal(Redacted.value(parsed.room.token), "super-secret");
    assert.equal(parsed.room.wsUrl, "ws://127.0.0.1:4199/ws");
    assert.deepEqual(parsed.target, {
      roomId: RoomId.make("studio_1"),
      pageId: PageId.make("p-2"),
      layerId: LayerId.make("hero-card"),
    });

    // A copied room link has no token, so room is null while target carries roomId + page + node.
    const tokenless = parseUrlFragment("#room=studio_1&page=p-2&node=hero-card");
    assert.isNull(tokenless.room);
    assert.deepEqual(tokenless.target, {
      roomId: RoomId.make("studio_1"),
      pageId: PageId.make("p-2"),
      layerId: LayerId.make("hero-card"),
    });
  });

  it("parses local file links and ignores empty or non-target fragments", () => {
    const local = parseUrlFragment("#file=file-abc&page=canvas&node=card-1");
    assert.deepEqual(local.target, {
      fileId: FileId.make("file-abc"),
      pageId: PageId.make("canvas"),
      layerId: LayerId.make("card-1"),
    });

    assert.isNull(parseUrlFragment("").target);
    assert.isNull(parseUrlFragment("#file=file-abc").target);
  });
});

describe("buildDeepLink", () => {
  it("never embeds secrets and reports honest context notices for local, room, and desktop files", () => {
    const local = buildDeepLink({
      origin: "http://127.0.0.1:4175",
      pathname: "/",
      context: { kind: "local", fileId: FileId.make("file-1") },
      pageId: PageId.make("page-2"),
      layerId: LayerId.make("rect-1"),
    });

    assert.equal(local.url, "http://127.0.0.1:4175/#file=file-1&page=page-2&node=rect-1");
    assert.match(local.notice, /this browser only/i);
    assert.notInclude(local.url, "token=");

    const room = buildDeepLink({
      origin: "https://draftroom.example",
      pathname: "/app",
      context: {
        kind: "room",
        roomId: RoomId.make("room_42"),
        wsUrl: "wss://rooms.example.test/ws",
      },
      pageId: PageId.make("page-2"),
      layerId: LayerId.make("rect-1"),
    });

    assert.notInclude(room.url, "token");
    assert.match(room.notice, /access to this file/i);

    // The copied link names its server, so a teammate's browser knows which room to join.
    const opened = parseUrlFragment(new URL(room.url).hash);
    assert.equal(opened.room?.roomId, "room_42");
    assert.equal(opened.room?.wsUrl, "wss://rooms.example.test/ws");
    assert.isUndefined(opened.room?.token);
    assert.deepEqual(opened.target, {
      roomId: RoomId.make("room_42"),
      pageId: PageId.make("page-2"),
      layerId: LayerId.make("rect-1"),
    });

    const desktop = buildDeepLink({
      origin: "http://127.0.0.1:4176",
      pathname: "/",
      context: { kind: "desktop" },
      pageId: PageId.make("page-2"),
    });

    assert.equal(desktop.url, "http://127.0.0.1:4176/#page=page-2");
    assert.notInclude(desktop.url, sampleUuid);
    assert.match(desktop.notice, /desktop document/i);
  });
});

describe("resolveLinkInDesign", () => {
  const layerA = newLayer(LayerId.make("layer-a"), "Rectangle", {
    x: 0,
    y: 0,
    width: 100,
    height: 80,
  });

  const layerB = newLayer(LayerId.make("layer-b"), "Text", {
    x: 20,
    y: 30,
    width: 120,
    height: 40,
  });

  const base = fromSheet({ version: 1, name: "Deck", layers: [layerA] });
  const page1 = base.pages[0];
  const page2Id = PageId.make("page-2");

  const doc: DesignFile = {
    ...base,
    pages: [page1, { id: page2Id, name: "Page 2", layers: [layerB] }],
  };

  it("selects an existing layer, follows moved layers, and reports deleted layers or pages", () => {
    assert.deepEqual(resolveLinkInDesign(doc, { pageId: page2Id, layerId: layerB.id }), {
      kind: "select",
      pageId: page2Id,
      layerId: layerB.id,
    });

    // Layer moved from page 1 to page 2 is still found.
    assert.deepEqual(resolveLinkInDesign(doc, { pageId: page1.id, layerId: layerB.id }), {
      kind: "select",
      pageId: page2Id,
      layerId: layerB.id,
    });

    // Page-only link.
    assert.deepEqual(resolveLinkInDesign(doc, { pageId: page2Id }), {
      kind: "page",
      pageId: page2Id,
    });

    // Deleted layer on an existing page.
    assert.deepEqual(
      resolveLinkInDesign(doc, { pageId: page2Id, layerId: LayerId.make("deleted") }),
      { kind: "missing-layer", pageId: page2Id },
    );

    // Deleted page.
    assert.deepEqual(
      resolveLinkInDesign(doc, { pageId: PageId.make("gone"), layerId: LayerId.make("deleted") }),
      { kind: "missing-page" },
    );

    assert.deepEqual(resolveLinkInDesign(doc, { pageId: PageId.make("gone") }), {
      kind: "missing-page",
    });
  });

  it("builds, parses, and resolves comment thread deep links without secrets and reports deleted threads", () => {
    const threadId = CommentThreadId.make("thread-review-1");

    const localComment = buildDeepLink({
      origin: "http://127.0.0.1:4175",
      pathname: "/",
      context: { kind: "local", fileId: FileId.make("file-1") },
      pageId: page2Id,
      commentThreadId: threadId,
    });

    assert.equal(
      localComment.url,
      "http://127.0.0.1:4175/#file=file-1&page=page-2&comment=thread-review-1",
    );
    assert.match(localComment.notice, /this browser only/i);
    assert.notInclude(localComment.url, "token=");
    assert.deepEqual(parseUrlFragment(new URL(localComment.url).hash).target, {
      fileId: FileId.make("file-1"),
      pageId: page2Id,
      commentThreadId: threadId,
    });

    const roomComment = buildDeepLink({
      origin: "https://draftroom.example.test",
      pathname: "/app",
      context: {
        kind: "room",
        roomId: RoomId.make("room_42"),
        wsUrl: "wss://rooms.example.test/ws",
      },
      pageId: page2Id,
      commentThreadId: threadId,
    });

    assert.notInclude(roomComment.url, "token");
    assert.notInclude(roomComment.url, sampleUuid);
    assert.match(roomComment.notice, /access to this file/i);
    const parsedRoom = parseUrlFragment(new URL(roomComment.url).hash);
    assert.equal(parsedRoom.room?.roomId, RoomId.make("room_42"));
    assert.isUndefined(parsedRoom.room?.token);
    assert.deepEqual(parsedRoom.target, {
      roomId: RoomId.make("room_42"),
      pageId: page2Id,
      commentThreadId: threadId,
    });

    const desktopComment = buildDeepLink({
      origin: "http://127.0.0.1:4176",
      pathname: "/",
      context: { kind: "desktop" },
      pageId: page2Id,
      commentThreadId: threadId,
    });

    assert.equal(desktopComment.url, "http://127.0.0.1:4176/#page=page-2&comment=thread-review-1");
    assert.notInclude(desktopComment.url, sampleUuid);
    assert.match(desktopComment.notice, /desktop document/i);

    const movedLayerThread: CommentThread = {
      id: threadId,
      anchor: {
        kind: "layer",
        layerId: layerB.id,
        offsetX: 0.5,
        offsetY: 0.5,
        fallbackPageId: page1.id,
        fallbackX: 10,
        fallbackY: 10,
      },
      status: "open",
      createdAt: 1000,
      updatedAt: 1000,
      messages: [
        {
          id: CommentMessageId.make("m1"),
          threadId,
          author: { id: CommentAuthorId.make("alice"), name: "Alice", color: "#6346ed" },
          body: "Check spacing",
          attachments: [],
          reactions: [],
          createdAt: 1000,
        },
      ],
    };

    // Follows a layer-anchored comment whose layer moved to page 2 even if the URL had page 1.
    assert.deepEqual(
      resolveLinkInDesign(doc, { pageId: page1.id, commentThreadId: threadId }, [movedLayerThread]),
      { kind: "comment", pageId: page2Id, threadId },
    );

    // Deleted comment on an existing page opens the page and reports missing-comment.
    assert.deepEqual(resolveLinkInDesign(doc, { pageId: page2Id, commentThreadId: threadId }, []), {
      kind: "missing-comment",
      pageId: page2Id,
    });

    // Deleted page still reports missing-page.
    assert.deepEqual(
      resolveLinkInDesign(doc, { pageId: PageId.make("gone"), commentThreadId: threadId }, []),
      { kind: "missing-page" },
    );
  });
});
