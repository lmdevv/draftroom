import { assert, it } from "@effect/vitest";
import { Effect, Predicate, Schema } from "effect";
import {
  applyCommentAction,
  authorizeCommentAction,
  canDeleteCommentThread,
  CommentAction,
  CommentAttachment,
  CommentAttachmentId,
  CommentAuthorId,
  CommentMessageId,
  CommentThreadId,
  createLayerCommentAnchor,
  filterAndSortCommentThreads,
  fromSheet,
  getCommentThread,
  isCommentThreadUnread,
  isValidCommentAttachmentDataUrl,
  LayerId,
  layerLocalToWorld,
  listCommentThreadAuthors,
  listCommentThreads,
  MAX_ATTACHMENT_BYTES,
  MAX_COMMENT_BODY_LENGTH,
  newLayer,
  PageId,
  readDesign,
  readDesignWithComments,
  resolveCommentAnchor,
  worldToLayerLocal,
  writeDesign,
  writeDesignWithComments,
  type CommentAuthorSnapshot,
  type CommentThread,
  type DesignFile,
  type Layer,
} from "./index.ts";

// Valid 1x1 transparent PNG data URL.
const VALID_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

const VALID_JPEG_DATA_URL = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/";

const VALID_GIF_DATA_URL =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

const VALID_WEBP_DATA_URL =
  "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";

const alice: CommentAuthorSnapshot = {
  id: CommentAuthorId.make("alice-1"),
  name: "Alice",
  color: "#6346ed",
};

const bob: CommentAuthorSnapshot = {
  id: CommentAuthorId.make("bob-1"),
  name: "Bob",
  color: "#e04f5f",
};

function makeTwoPageDesign(): DesignFile {
  const page1 = PageId.make("page-1");
  const page2 = PageId.make("page-2");

  const frame: Layer = {
    ...newLayer(LayerId.make("frame-1"), "Frame", { x: 100, y: 80, width: 400, height: 300 }),
    name: "Hero Frame",
    rotation: 30,
  };

  const child: Layer = {
    ...newLayer(
      LayerId.make("card-1"),
      "Rectangle",
      { x: 50, y: 40, width: 160, height: 100 },
      frame.id,
    ),
    name: "Hero Card",
    rotation: -15,
  };

  const page2Layer: Layer = {
    ...newLayer(LayerId.make("p2-box"), "Rectangle", { x: 20, y: 30, width: 120, height: 80 }),
    name: "Secondary Box",
  };

  return {
    version: 2,
    name: "Comment Spec",
    activePageId: page1,
    pages: [
      { id: page1, name: "Landing", layers: [frame, child] },
      { id: page2, name: "Settings", layers: [page2Layer] },
    ],
  };
}

it.effect("validates attachment MIME types, magic headers, and byte size limits", () =>
  Effect.gen(function* () {
    assert.isTrue(isValidCommentAttachmentDataUrl("image/png", VALID_PNG_DATA_URL));
    assert.isTrue(isValidCommentAttachmentDataUrl("image/jpeg", VALID_JPEG_DATA_URL));
    assert.isTrue(isValidCommentAttachmentDataUrl("image/gif", VALID_GIF_DATA_URL));
    assert.isTrue(isValidCommentAttachmentDataUrl("image/webp", VALID_WEBP_DATA_URL));

    // Reject MIME mismatch (JPEG header with PNG MIME).
    assert.isFalse(
      isValidCommentAttachmentDataUrl(
        "image/png",
        "data:image/png;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/",
      ),
    );

    // Reject SVG even if base64-encoded.
    const decodeAttachment = Schema.decodeUnknownEffect(CommentAttachment);

    const svgFailed = yield* Effect.isFailure(
      decodeAttachment({
        id: "att-svg",
        name: "xss.svg",
        mimeType: "image/svg+xml",
        dataUrl: "data:image/svg+xml;base64,PHN2Zy8+",
      }),
    );

    assert.isTrue(svgFailed);

    // Reject oversized PNG (> 2 MiB decoded).
    const oversizedBytes = Buffer.alloc(MAX_ATTACHMENT_BYTES + 64, 0x41);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(oversizedBytes, 0);
    const oversizedUrl = "data:image/png;base64," + oversizedBytes.toString("base64");
    assert.isFalse(isValidCommentAttachmentDataUrl("image/png", oversizedUrl));

    const validAttachment = yield* decodeAttachment({
      id: "att-1",
      name: "mockup.png",
      mimeType: "image/png",
      dataUrl: VALID_PNG_DATA_URL,
      width: 1,
      height: 1,
    });

    assert.strictEqual(validAttachment.id, CommentAttachmentId.make("att-1"));
  }),
);

it("tracks layer anchors across move, resize, rotation, page transfer, and deletion", () => {
  const design = makeTwoPageDesign();
  const page1 = PageId.make("page-1");
  const page2 = PageId.make("page-2");
  const cardId = LayerId.make("card-1");

  const byId = new Map(design.pages[0].layers.map((layer) => [layer.id, layer]));
  const expectedWorld = layerLocalToWorld(byId, cardId, { x: 120, y: 25 });
  assert.isDefined(expectedWorld);

  // Inverse round-trip: world -> local -> world matches within sub-pixel tolerance.
  const roundTrippedLocal = worldToLayerLocal(byId, cardId, expectedWorld);
  assert.isDefined(roundTrippedLocal);
  assert.isBelow(Math.abs(roundTrippedLocal.x - 120), 1e-9);
  assert.isBelow(Math.abs(roundTrippedLocal.y - 25), 1e-9);

  // Anchor at (120/160 = 0.75, 25/100 = 0.25) on Hero Card.
  const anchor = createLayerCommentAnchor(design.pages, page1, cardId, expectedWorld);
  assert.strictEqual(anchor.kind, "layer");

  const initialResolved = resolveCommentAnchor(design.pages, anchor);
  assert.strictEqual(initialResolved.orphaned, false);
  assert.strictEqual(initialResolved.pageId, page1);
  assert.isBelow(Math.abs(initialResolved.x - expectedWorld.x), 1e-9);
  assert.isBelow(Math.abs(initialResolved.y - expectedWorld.y), 1e-9);

  // Move parent frame by (+50, +30), resize card to 320x200, rotate card to +45 deg.
  const movedDesign: DesignFile = {
    ...design,
    pages: [
      {
        ...design.pages[0],
        layers: design.pages[0].layers.map((layer) =>
          layer.id === LayerId.make("frame-1")
            ? { ...layer, x: layer.x + 50, y: layer.y + 30 }
            : layer.id === cardId
              ? { ...layer, width: 320, height: 200, rotation: 45 }
              : layer,
        ),
      },
      ...design.pages.slice(1),
    ],
  };

  const movedById = new Map(movedDesign.pages[0].layers.map((layer) => [layer.id, layer]));
  // Normalized (0.75, 0.25) on resized 320x200 box -> local (240, 50).
  const movedExpected = layerLocalToWorld(movedById, cardId, { x: 240, y: 50 });
  assert.isDefined(movedExpected);
  const movedResolved = resolveCommentAnchor(movedDesign.pages, anchor);
  assert.strictEqual(movedResolved.orphaned, false);
  assert.isBelow(Math.abs(movedResolved.x - movedExpected.x), 1e-9);
  assert.isBelow(Math.abs(movedResolved.y - movedExpected.y), 1e-9);

  // Move layer to page 2 -> pin follows onto page 2.
  const movedCard: Layer = {
    ...newLayer(cardId, "Rectangle", { x: 200, y: 120, width: 160, height: 100 }),
    name: "Hero Card",
  };

  const page2Obj = design.pages[1];
  assert.isDefined(page2Obj);

  const crossPageDesign: DesignFile = {
    ...design,
    pages: [
      {
        ...design.pages[0],
        layers: design.pages[0].layers.filter((layer) => layer.id !== cardId),
      },
      {
        ...page2Obj,
        layers: [...page2Obj.layers, movedCard],
      },
    ],
  };

  const crossPageResolved = resolveCommentAnchor(crossPageDesign.pages, anchor);
  assert.strictEqual(crossPageResolved.orphaned, false);
  assert.strictEqual(crossPageResolved.pageId, page2);
  assert.isBelow(Math.abs(crossPageResolved.x - (200 + 120)), 1e-9);
  assert.isBelow(Math.abs(crossPageResolved.y - (120 + 25)), 1e-9);

  // Delete the layer -> pin stays at fallback coordinates and marks orphaned = true.
  const deletedDesign: DesignFile = {
    ...design,
    pages: [
      {
        ...design.pages[0],
        layers: design.pages[0].layers.filter((layer) => layer.id !== cardId),
      },
      ...design.pages.slice(1),
    ],
  };

  const orphanedResolved = resolveCommentAnchor(deletedDesign.pages, anchor);
  assert.strictEqual(orphanedResolved.orphaned, true);
  assert.strictEqual(orphanedResolved.pageId, page1);
  assert.isBelow(Math.abs(orphanedResolved.x - expectedWorld.x), 1e-9);
  assert.isBelow(Math.abs(orphanedResolved.y - expectedWorld.y), 1e-9);
  assert.strictEqual(orphanedResolved.layerName, "Hero Card");
});

it("preserves world-local-world round-trip across nested rotated layers", () => {
  const cases = [
    { r1: 0, r2: 0, lx: 10, ly: 20 },
    { r1: 45, r2: 90, lx: 0, ly: 0 },
    { r1: -135, r2: 27, lx: 180, ly: 95 },
    { r1: 180, r2: -60, lx: -15, ly: 140 },
    { r1: 270, r2: 12.5, lx: 80.25, ly: 44.75 },
  ];

  for (const c of cases) {
    const f1: Layer = {
      ...newLayer(LayerId.make("f1"), "Frame", { x: 40, y: -30, width: 300, height: 220 }),
      rotation: c.r1,
      border: { color: "#000000", width: 4, placement: "inside" },
    };

    const f2: Layer = {
      ...newLayer(LayerId.make("f2"), "Frame", { x: 25, y: 15, width: 180, height: 120 }, f1.id),
      rotation: c.r2,
    };

    const byId = new Map<LayerId, Layer>([
      [f1.id, f1],
      [f2.id, f2],
    ]);

    const world = layerLocalToWorld(byId, f2.id, { x: c.lx, y: c.ly });
    assert.isDefined(world);
    const back = worldToLayerLocal(byId, f2.id, world);
    assert.isDefined(back);
    assert.isBelow(Math.abs(back.x - c.lx), 1e-9);
    assert.isBelow(Math.abs(back.y - c.ly), 1e-9);
  }
});

it("follows pins on flipped layers and layers nested inside flipped and rotated frames", () => {
  const page1 = PageId.make("page-flip");

  const parentFrame: Layer = {
    ...newLayer(LayerId.make("flip-frame"), "Frame", { x: 100, y: 60, width: 320, height: 200 }),
    rotation: 30,
    flipX: true,
    flipY: false,
  };

  const childCard: Layer = {
    ...newLayer(
      LayerId.make("flip-card"),
      "Rectangle",
      { x: 40, y: 20, width: 120, height: 80 },
      parentFrame.id,
    ),
    rotation: -20,
    flipX: false,
    flipY: true,
  };

  const pages = [{ id: page1, name: "Flip Page", layers: [parentFrame, childCard] }];

  const byId = new Map<LayerId, Layer>([
    [parentFrame.id, parentFrame],
    [childCard.id, childCard],
  ]);

  // Point at asymmetric local offset (0.25, 0.25) = (30, 20) inside childCard.
  const localPt = { x: 30, y: 20 };
  const expectedWorld = layerLocalToWorld(byId, childCard.id, localPt);
  assert.isDefined(expectedWorld);

  // Check against direct transform: flipping childCard vertically moves y=20 (20 above center y=40) to +20 below center!
  const unflippedChild: Layer = { ...childCard, flipX: false, flipY: false };
  const unflippedParent: Layer = { ...parentFrame, flipX: false, flipY: false };

  const unflippedById = new Map<LayerId, Layer>([
    [unflippedParent.id, unflippedParent],
    [unflippedChild.id, unflippedChild],
  ]);

  const unflippedWorld = layerLocalToWorld(unflippedById, childCard.id, localPt);
  assert.isDefined(unflippedWorld);

  // Flipped world coordinate MUST differ substantially from unflipped coordinate!
  const distFromUnflipped = Math.hypot(
    expectedWorld.x - unflippedWorld.x,
    expectedWorld.y - unflippedWorld.y,
  );

  assert.isAbove(distFromUnflipped, 20);

  // Round-trip world -> local -> world through flipped + rotated frame and flipped + rotated child.
  const backLocal = worldToLayerLocal(byId, childCard.id, expectedWorld);
  assert.isDefined(backLocal);
  assert.isBelow(Math.abs(backLocal.x - localPt.x), 1e-9);
  assert.isBelow(Math.abs(backLocal.y - localPt.y), 1e-9);

  // Anchor creation and resolution round-trip, then flipping child horizontally moves the pin!
  const anchor = createLayerCommentAnchor(pages, page1, childCard.id, expectedWorld);
  const resolvedInitial = resolveCommentAnchor(pages, anchor);
  assert.strictEqual(resolvedInitial.orphaned, false);
  assert.isBelow(Math.abs(resolvedInitial.x - expectedWorld.x), 1e-9);
  assert.isBelow(Math.abs(resolvedInitial.y - expectedWorld.y), 1e-9);

  const flippedPages = [
    {
      id: page1,
      name: "Flip Page",
      layers: [parentFrame, { ...childCard, flipX: true }],
    },
  ];

  const resolvedAfterFlip = resolveCommentAnchor(flippedPages, anchor);

  const movedDist = Math.hypot(
    resolvedAfterFlip.x - resolvedInitial.x,
    resolvedAfterFlip.y - resolvedInitial.y,
  );

  // Flipping a 120px-wide child horizontally moves offsetX=0.25 (30px from left) to 90px -> 60px delta!
  assert.isBelow(Math.abs(movedDist - 60), 1e-6);
});

it.effect("enforces comment authorization, reducer lifecycle, reactions, and unread state", () =>
  Effect.gen(function* () {
    const page1 = PageId.make("page-1");
    const t1 = CommentThreadId.make("thread-1");
    const m1 = CommentMessageId.make("msg-1");
    const m2 = CommentMessageId.make("msg-2");

    const createAction = CommentAction.cases.CreateThread.make({
      threadId: t1,
      messageId: m1,
      anchor: { kind: "page", pageId: page1, x: 120, y: 80 },
      body: "Tighten hero spacing",
      attachments: [],
    });

    // Viewers may create threads, reply, react, and edit/delete own messages.
    yield* authorizeCommentAction(bob.id, "viewer", [], createAction);

    let threads: readonly CommentThread[] = yield* applyCommentAction(
      [],
      alice,
      1000,
      createAction,
    );

    assert.strictEqual(threads.length, 1);

    const firstThread = threads[0];
    assert.isDefined(firstThread);

    // Unread for Bob (who hasn't read it yet), read for Alice (author).
    assert.isTrue(isCommentThreadUnread(firstThread, undefined, bob.id));
    assert.isFalse(isCommentThreadUnread(firstThread, undefined, alice.id));

    // Bob replies as viewer.
    const replyAction = CommentAction.cases.AddReply.make({
      threadId: t1,
      messageId: m2,
      body: "On it!",
      attachments: [],
    });

    yield* authorizeCommentAction(bob.id, "viewer", threads, replyAction);
    threads = yield* applyCommentAction(threads, bob, 2000, replyAction);
    const afterReply = threads[0];
    assert.isDefined(afterReply);
    assert.strictEqual(afterReply.messages.length, 2);
    assert.isTrue(isCommentThreadUnread(afterReply, 1000, alice.id));
    assert.isFalse(isCommentThreadUnread(afterReply, 2000, alice.id));

    // Bob cannot edit Alice's message; Alice can edit her own.
    const editAliceMsg = CommentAction.cases.EditMessage.make({
      threadId: t1,
      messageId: m1,
      body: "Updated spacing note",
    });

    assert.isTrue(
      yield* Effect.isFailure(authorizeCommentAction(bob.id, "editor", threads, editAliceMsg)),
    );
    yield* authorizeCommentAction(alice.id, "viewer", threads, editAliceMsg);
    threads = yield* applyCommentAction(threads, alice, 3000, editAliceMsg);
    const afterEdit = threads[0];
    assert.isDefined(afterEdit);
    assert.strictEqual(afterEdit.messages[0].body, "Updated spacing note");
    assert.strictEqual(afterEdit.messages[0].editedAt, 3000);

    // Toggle reaction on and off.
    const reactAction = CommentAction.cases.ToggleReaction.make({
      threadId: t1,
      messageId: m1,
      emoji: "👍",
    });

    threads = yield* applyCommentAction(threads, bob, 3100, reactAction);
    assert.strictEqual(threads[0]?.messages[0].reactions.length, 1);
    threads = yield* applyCommentAction(threads, bob, 3200, reactAction);
    assert.strictEqual(threads[0]?.messages[0].reactions.length, 0);

    // Viewer cannot resolve; editor and admin can resolve and reopen.
    const resolveAction = CommentAction.cases.SetThreadStatus.make({
      threadId: t1,
      status: "resolved",
    });

    assert.isTrue(
      yield* Effect.isFailure(authorizeCommentAction(bob.id, "viewer", threads, resolveAction)),
    );
    yield* authorizeCommentAction(bob.id, "admin", threads, resolveAction);
    yield* authorizeCommentAction(alice.id, "editor", threads, resolveAction);

    // Admin can delete another author's message, but still cannot edit another author's message.
    const deleteAliceByAdmin = CommentAction.cases.DeleteMessage.make({
      threadId: t1,
      messageId: m1,
    });

    assert.isTrue(
      yield* Effect.isFailure(
        authorizeCommentAction(bob.id, "editor", threads, deleteAliceByAdmin),
      ),
    );
    yield* authorizeCommentAction(bob.id, "admin", threads, deleteAliceByAdmin);
    assert.isTrue(
      yield* Effect.isFailure(authorizeCommentAction(bob.id, "admin", threads, editAliceMsg)),
    );

    // Share-link visitors (canComment === false) cannot create, reply, react, or resolve.
    assert.isTrue(
      yield* Effect.isFailure(
        authorizeCommentAction(bob.id, "viewer", threads, createAction, false),
      ),
    );
    assert.isTrue(
      yield* Effect.isFailure(
        authorizeCommentAction(bob.id, "viewer", threads, replyAction, false),
      ),
    );
    assert.isTrue(
      yield* Effect.isFailure(
        authorizeCommentAction(bob.id, "viewer", threads, reactAction, false),
      ),
    );
    threads = yield* applyCommentAction(threads, alice, 4000, resolveAction);
    assert.strictEqual(threads[0]?.status, "resolved");
    assert.strictEqual(threads[0]?.resolvedAt, 4000);
    assert.strictEqual(threads[0]?.resolvedBy?.id, alice.id);

    const reopenAction = CommentAction.cases.SetThreadStatus.make({
      threadId: t1,
      status: "open",
    });

    threads = yield* applyCommentAction(threads, alice, 4500, reopenAction);
    assert.strictEqual(threads[0]?.status, "open");
    assert.strictEqual(threads[0]?.resolvedAt, undefined);

    // Deleting root message while replies exist tombstones root and preserves reply.
    const deleteRoot = CommentAction.cases.DeleteMessage.make({ threadId: t1, messageId: m1 });
    threads = yield* applyCommentAction(threads, alice, 5000, deleteRoot);
    assert.strictEqual(threads.length, 1);
    assert.strictEqual(threads[0]?.messages[0].deleted, true);
    assert.strictEqual(threads[0]?.messages[1]?.body, "On it!");

    // Deleting reply removes it from messages.
    const deleteReply = CommentAction.cases.DeleteMessage.make({ threadId: t1, messageId: m2 });
    threads = yield* applyCommentAction(threads, bob, 5500, deleteReply);
    assert.strictEqual(threads[0]?.messages.length, 1);

    // Rejects body exceeding MAX_COMMENT_BODY_LENGTH via schema.
    const decodeAction = Schema.decodeUnknownEffect(CommentAction);

    const tooLong = yield* Effect.isFailure(
      decodeAction({
        _tag: "CreateThread",
        threadId: "t-long",
        messageId: "m-long",
        anchor: { kind: "page", pageId: page1, x: 0, y: 0 },
        body: "a".repeat(MAX_COMMENT_BODY_LENGTH + 1),
        attachments: [],
      }),
    );

    assert.isTrue(tooLong);
  }),
);

it.effect("filters and sorts threads by search, author, page, status, and sort mode", () =>
  Effect.gen(function* () {
    const design = makeTwoPageDesign();
    const page1 = PageId.make("page-1");
    const page2 = PageId.make("page-2");

    let threads: readonly CommentThread[] = [];

    threads = yield* applyCommentAction(
      threads,
      alice,
      1000,
      CommentAction.cases.CreateThread.make({
        threadId: CommentThreadId.make("t-1"),
        messageId: CommentMessageId.make("m-1"),
        anchor: { kind: "page", pageId: page2, x: 10, y: 10 },
        body: "Fix footer padding",
        attachments: [],
      }),
    );

    threads = yield* applyCommentAction(
      threads,
      bob,
      2000,
      CommentAction.cases.CreateThread.make({
        threadId: CommentThreadId.make("t-2"),
        messageId: CommentMessageId.make("m-2"),
        anchor: { kind: "page", pageId: page1, x: 30, y: 40 },
        body: "Check hero contrast",
        attachments: [],
      }),
    );

    threads = yield* applyCommentAction(
      threads,
      alice,
      3000,
      CommentAction.cases.SetThreadStatus.make({
        threadId: CommentThreadId.make("t-1"),
        status: "resolved",
      }),
    );

    assert.deepEqual(
      filterAndSortCommentThreads(threads, design.pages, { status: "open" }).map(
        (r) => r.thread.id,
      ),
      [CommentThreadId.make("t-2")],
    );

    assert.deepEqual(
      filterAndSortCommentThreads(threads, design.pages, { author: "bob" }).map((r) => r.thread.id),
      [CommentThreadId.make("t-2")],
    );

    assert.deepEqual(
      filterAndSortCommentThreads(threads, design.pages, { pageId: page2 }).map((r) => r.thread.id),
      [CommentThreadId.make("t-1")],
    );

    assert.deepEqual(
      filterAndSortCommentThreads(threads, design.pages, { search: "PADDING" }).map(
        (r) => r.thread.id,
      ),
      [CommentThreadId.make("t-1")],
    );

    // Sort: newest first -> t-1 (updatedAt 3000) before t-2 (2000)
    assert.deepEqual(
      filterAndSortCommentThreads(threads, design.pages, { sort: "newest" }).map(
        (r) => r.thread.id,
      ),
      [CommentThreadId.make("t-1"), CommentThreadId.make("t-2")],
    );

    // Sort: oldest first -> t-1 (createdAt 1000) before t-2 (2000)
    assert.deepEqual(
      filterAndSortCommentThreads(threads, design.pages, { sort: "oldest" }).map(
        (r) => r.thread.id,
      ),
      [CommentThreadId.make("t-1"), CommentThreadId.make("t-2")],
    );

    // Sort: page order -> page-1 (t-2) before page-2 (t-1)
    assert.deepEqual(
      filterAndSortCommentThreads(threads, design.pages, { sort: "page" }).map((r) => r.thread.id),
      [CommentThreadId.make("t-2"), CommentThreadId.make("t-1")],
    );
  }),
);

it.effect(
  "round-trips local files with and without comments while preserving legacy v1/v2 files",
  () =>
    Effect.gen(function* () {
      const design = makeTwoPageDesign();
      const page1 = PageId.make("page-1");

      // Without comments: byte-identical to writeDesign.
      const plain = yield* writeDesign(design);
      const withEmpty = yield* writeDesignWithComments(design, []);
      assert.strictEqual(withEmpty, plain);

      const decodedEmpty = yield* readDesignWithComments(plain);
      assert.deepEqual(decodedEmpty.design, design);
      assert.deepEqual(decodedEmpty.comments, []);

      // Legacy v1 sheet opens cleanly with zero comments.
      const legacyV1 = JSON.stringify({ version: 1, name: "Old Sheet", layers: [] });
      const decodedV1 = yield* readDesignWithComments(legacyV1);
      assert.deepEqual(decodedV1.design, fromSheet({ version: 1, name: "Old Sheet", layers: [] }));
      assert.deepEqual(decodedV1.comments, []);

      // With comments: round-trips losslessly, and readDesign still opens the design cleanly.
      const threads = yield* applyCommentAction(
        [],
        alice,
        1000,
        CommentAction.cases.CreateThread.make({
          threadId: CommentThreadId.make("t-local"),
          messageId: CommentMessageId.make("m-local"),
          anchor: { kind: "page", pageId: page1, x: 50, y: 60 },
          body: "Local review comment",
          attachments: [],
        }),
      );

      const encodedWithComments = yield* writeDesignWithComments(design, threads);
      const decodedWithComments = yield* readDesignWithComments(encodedWithComments);
      assert.deepEqual(decodedWithComments.design, design);
      assert.deepEqual(decodedWithComments.comments, threads);

      const designOnly = yield* readDesign(encodedWithComments);
      assert.deepEqual(designOnly, design);

      // Corrupt comments in a saved file are rejected rather than silently discarded.
      const corrupt = JSON.stringify({
        ...JSON.parse(plain),
        comments: [{ id: "bad-thread", status: "unknown" }],
      });

      assert.isTrue(yield* Effect.isFailure(readDesignWithComments(corrupt)));
      assert.isTrue(yield* Effect.isFailure(readDesign(corrupt)));
    }),
);

it.effect(
  "enforces DeleteThread permissions, removes only the target thread, and blocks late replies",
  () =>
    Effect.gen(function* () {
      const design = makeTwoPageDesign();
      const page1 = PageId.make("page-1");
      const t1 = CommentThreadId.make("t-del-1");
      const t2 = CommentThreadId.make("t-keep-2");

      const admin: CommentAuthorSnapshot = {
        id: CommentAuthorId.make("admin-1"),
        name: "Ada",
        color: "#0f9d7a",
      };

      let threads = yield* applyCommentAction(
        [],
        alice,
        1000,
        CommentAction.cases.CreateThread.make({
          threadId: t1,
          messageId: CommentMessageId.make("m-1"),
          anchor: { kind: "page", pageId: page1, x: 10, y: 20 },
          body: "Thread to delete",
          attachments: [],
        }),
      );

      threads = yield* applyCommentAction(
        threads,
        bob,
        1100,
        CommentAction.cases.AddReply.make({
          threadId: t1,
          messageId: CommentMessageId.make("m-2"),
          body: "Bob replied here",
          attachments: [],
        }),
      );

      threads = yield* applyCommentAction(
        threads,
        bob,
        1200,
        CommentAction.cases.CreateThread.make({
          threadId: t2,
          messageId: CommentMessageId.make("m-3"),
          anchor: { kind: "page", pageId: page1, x: 40, y: 50 },
          body: "Thread to keep",
          attachments: [],
        }),
      );

      const thread1 = threads[0];
      const thread2 = threads[1];
      assert.isDefined(thread1);
      assert.isDefined(thread2);

      // Author of first message (even if viewer) and admins may delete; non-author repliers/viewers/editors and anonymous visitors may not.
      assert.isTrue(canDeleteCommentThread(thread1, alice.id, "viewer", true));
      assert.isTrue(canDeleteCommentThread(thread1, alice.id, "editor", true));
      assert.isTrue(canDeleteCommentThread(thread1, admin.id, "admin", true));
      assert.isFalse(canDeleteCommentThread(thread1, bob.id, "viewer", true));
      assert.isFalse(canDeleteCommentThread(thread1, bob.id, "editor", true));
      assert.isFalse(canDeleteCommentThread(thread1, alice.id, "admin", false));

      // Everyone with the same room token is one author, so replies may be somebody else's.
      const quiet = { ...thread1, messages: [thread1.messages[0]] as const };
      assert.isAbove(thread1.messages.length, 1);
      assert.isFalse(canDeleteCommentThread(thread1, alice.id, "editor", true, "shared"));
      assert.isTrue(canDeleteCommentThread(quiet, alice.id, "editor", true, "shared"));
      assert.isFalse(canDeleteCommentThread(quiet, bob.id, "editor", true, "shared"));
      assert.isTrue(canDeleteCommentThread(thread1, alice.id, "admin", true, "shared"));

      const deleteT1 = CommentAction.cases.DeleteThread.make({ threadId: t1 });

      // Non-author editor (who replied to the thread) is rejected.
      const bobErr = yield* Effect.flip(
        authorizeCommentAction(bob.id, "editor", threads, deleteT1),
      );

      assert.isTrue(Predicate.isTagged(bobErr, "CommentUnauthorizedError"));

      // Non-author viewer is rejected.
      const bobViewerErr = yield* Effect.flip(
        authorizeCommentAction(bob.id, "viewer", threads, deleteT1),
      );

      assert.isTrue(Predicate.isTagged(bobViewerErr, "CommentUnauthorizedError"));

      // Anonymous share-link visitor is rejected even if passing author id.
      const anonErr = yield* Effect.flip(
        authorizeCommentAction(alice.id, "viewer", threads, deleteT1, false),
      );

      assert.isTrue(Predicate.isTagged(anonErr, "CommentUnauthorizedError"));

      // First-message author (even as viewer) and admin are allowed.
      yield* authorizeCommentAction(alice.id, "viewer", threads, deleteT1);
      yield* authorizeCommentAction(admin.id, "admin", threads, deleteT1);

      // Applying DeleteThread removes the whole thread (including replies) and leaves other threads untouched.
      const afterDelete = yield* applyCommentAction(threads, alice, 2000, deleteT1);
      assert.deepEqual(
        afterDelete.map((item) => item.id),
        [t2],
      );

      // Deleting an already-deleted thread fails with CommentNotFoundError.
      const repeatErr = yield* Effect.flip(applyCommentAction(afterDelete, alice, 2100, deleteT1));
      assert.isTrue(Predicate.isTagged(repeatErr, "CommentNotFoundError"));

      // Late reply to the deleted thread fails with CommentNotFoundError and cannot recreate it.
      const lateReplyErr = yield* Effect.flip(
        applyCommentAction(
          afterDelete,
          bob,
          2200,
          CommentAction.cases.AddReply.make({
            threadId: t1,
            messageId: CommentMessageId.make("m-late"),
            body: "Late reply",
            attachments: [],
          }),
        ),
      );

      assert.isTrue(Predicate.isTagged(lateReplyErr, "CommentNotFoundError"));

      // MCP comment helpers must not list or return the deleted thread or its author.
      const listed = listCommentThreads(design, afterDelete, {});
      assert.strictEqual(listed["total"], 1);
      const authors = listCommentThreadAuthors(design, afterDelete, {});
      assert.strictEqual(authors["total"], 1);

      const missingGet = yield* Effect.flip(
        getCommentThread(design, afterDelete, { threadId: t1 }),
      );

      assert.isTrue(Predicate.isTagged(missingGet, "CommentThreadNotFound"));
    }),
);

it.effect(
  "lets a manual unread mark win even on a person's own thread while keeping numeric timestamps working",
  () =>
    Effect.gen(function* () {
      const page1 = PageId.make("page-1");

      const threads = yield* applyCommentAction(
        [],
        alice,
        1000,
        CommentAction.cases.CreateThread.make({
          threadId: CommentThreadId.make("t-self"),
          messageId: CommentMessageId.make("m-self"),
          anchor: { kind: "page", pageId: page1, x: 10, y: 20 },
          body: "Self note",
          attachments: [],
        }),
      );

      const thread = threads[0];
      assert.isDefined(thread);

      // Own-only thread never counts as unread from timestamps alone.
      assert.isFalse(isCommentThreadUnread(thread, undefined, alice.id));
      assert.isFalse(isCommentThreadUnread(thread, 0, alice.id));
      assert.isFalse(
        isCommentThreadUnread(thread, { lastReadAt: 5000, markedUnread: false }, alice.id),
      );

      // A manual unread mark wins even when all messages belong to selfAuthorId.
      assert.isTrue(
        isCommentThreadUnread(thread, { lastReadAt: 5000, markedUnread: true }, alice.id),
      );

      // For another person (Bob), legacy numeric timestamps and structured read states both work.
      assert.isTrue(isCommentThreadUnread(thread, undefined, bob.id));
      assert.isTrue(isCommentThreadUnread(thread, 500, bob.id));
      assert.isFalse(isCommentThreadUnread(thread, 1000, bob.id));
      assert.isFalse(
        isCommentThreadUnread(thread, { lastReadAt: 1000, markedUnread: false }, bob.id),
      );
      assert.isTrue(
        isCommentThreadUnread(thread, { lastReadAt: 1000, markedUnread: true }, bob.id),
      );
    }),
);
