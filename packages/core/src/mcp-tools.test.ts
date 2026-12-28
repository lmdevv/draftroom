import { Effect, Predicate, Schema } from "effect";
import { assert, describe, it } from "vitest";
import {
  BridgeCall,
  CommentAuthorId,
  CommentMessageId,
  CommentThreadId,
  extractFillImage,
  fromSheet,
  getGuide,
  GuideTopic,
  ImageFill,
  LayerId,
  listCommentThreadAuthors,
  newLayer,
  PageId,
  ReplyAttachment,
  toolResult,
  UNTRUSTED_COMMENT_NOTICE,
  type CommentThread,
} from "./index.ts";

const samplePngBase64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=";

const samplePngDataUrl = "data:image/png;base64," + samplePngBase64;

const sampleWebpBase64 = "UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";

const sampleWebpDataUrl = "data:image/webp;base64," + sampleWebpBase64;

const decodeBridgeCall = Schema.decodeUnknownEffect(BridgeCall, { onExcessProperty: "error" });

describe("getGuide", () => {
  it("returns original Draftroom guides for every declared topic", () => {
    for (const topic of GuideTopic.literals) {
      const guide = getGuide(topic);
      assert.strictEqual(guide.topic, topic);
      assert.isTrue(guide.title.length > 0);
      assert.isTrue(guide.content.length > 40);
      assert.deepEqual(guide.availableTopics, [...GuideTopic.literals]);
    }
  });

  it("rejects unknown topics through the protocol schema", () => {
    const failed = Effect.runSync(
      Effect.isFailure(decodeBridgeCall({ name: "get_guide", arguments: { topic: "unknown" } })),
    );

    assert.isTrue(failed);
  });
});

describe("extractFillImage", () => {
  const imageFill = ImageFill.make({
    kind: "image",
    src: samplePngDataUrl,
    width: 640,
    height: 480,
    fit: "cover",
  });

  const webpFill = ImageFill.make({
    kind: "image",
    src: sampleWebpDataUrl,
    width: 320,
    height: 240,
    fit: "contain",
  });

  const photo = {
    ...newLayer(LayerId.make("photo"), "Rectangle", { x: 0, y: 0, width: 200, height: 150 }),
    name: "Photo",
    fill: imageFill,
    fillStack: {
      above: [{ fill: "#ff0000", fillEnabled: true, fillOpacity: 0.5 }],
      below: [{ fill: webpFill, fillEnabled: true, fillOpacity: 1 }],
    },
  };

  const solid = {
    ...newLayer(LayerId.make("solid"), "Rectangle", { x: 240, y: 0, width: 100, height: 100 }),
    name: "Solid",
    fill: "#114488",
  };

  const design = fromSheet({ version: 1, name: "Gallery", layers: [photo, solid] });

  it("returns the frontmost enabled image fill at original resolution", () => {
    const result = Effect.runSync(extractFillImage(design, LayerId.make("photo")));
    assert.deepEqual(result.attachment, { mimeType: "image/png", data: samplePngBase64 });
    assert.deepEqual(result.data, {
      nodeId: "photo",
      pageId: "canvas",
      fillIndex: 1,
      enabled: true,
      mimeType: "image/png",
      width: 640,
      height: 480,
      fit: "cover",
      byteLength: 68,
    });
  });

  it("supports selecting a specific image fill by fillIndex", () => {
    const result = Effect.runSync(extractFillImage(design, LayerId.make("photo"), 2));
    assert.deepEqual(result.attachment, { mimeType: "image/webp", data: sampleWebpBase64 });
    assert.strictEqual(result.data.width, 320);
    assert.strictEqual(result.data.height, 240);
    assert.strictEqual(result.data.fillIndex, 2);
  });

  it("fails with FillImageLayerNotFound for missing nodes and NoImageFill for non-image fills", () => {
    const missing = Effect.runSync(
      extractFillImage(design, LayerId.make("missing")).pipe(Effect.flip),
    );

    assert.isTrue(Predicate.isTagged(missing, "FillImageLayerNotFound"));

    const noImage = Effect.runSync(
      extractFillImage(design, LayerId.make("solid")).pipe(Effect.flip),
    );

    assert.isTrue(Predicate.isTagged(noImage, "NoImageFill"));

    const solidRow = Effect.runSync(
      extractFillImage(design, LayerId.make("photo"), 0).pipe(Effect.flip),
    );

    assert.isTrue(Predicate.isTagged(solidRow, "NoImageFill"));

    const outOfRange = Effect.runSync(
      extractFillImage(design, LayerId.make("photo"), 9).pipe(Effect.flip),
    );

    assert.isTrue(Predicate.isTagged(outOfRange, "NoImageFill"));
  });
});

describe("listCommentThreadAuthors", () => {
  const baseDesign = fromSheet({
    version: 1,
    name: "Review",
    layers: [newLayer(LayerId.make("card"), "Frame", { x: 0, y: 0, width: 200, height: 100 })],
  });

  const threads: readonly CommentThread[] = [
    {
      id: CommentThreadId.make("t-1"),
      status: "open",
      anchor: { kind: "page", pageId: PageId.make("canvas"), x: 10, y: 20 },
      createdAt: 1000,
      updatedAt: 2500,
      messages: [
        {
          id: CommentMessageId.make("m-1"),
          threadId: CommentThreadId.make("t-1"),
          author: { id: CommentAuthorId.make("u-alice"), name: "Alice", color: "#114488" },
          body: "Check spacing",
          createdAt: 1000,
          reactions: [],
          attachments: [],
        },
        {
          id: CommentMessageId.make("m-2"),
          threadId: CommentThreadId.make("t-1"),
          author: { id: CommentAuthorId.make("u-bob"), name: "Bob", color: "#226644" },
          body: "Will tighten it",
          createdAt: 2500,
          reactions: [],
          attachments: [],
        },
      ],
    },
    {
      id: CommentThreadId.make("t-2"),
      status: "resolved",
      anchor: { kind: "page", pageId: PageId.make("canvas"), x: 50, y: 80 },
      createdAt: 1500,
      updatedAt: 3000,
      resolvedAt: 3000,
      messages: [
        {
          id: CommentMessageId.make("m-3"),
          threadId: CommentThreadId.make("t-2"),
          author: { id: CommentAuthorId.make("u-alice"), name: "Alice M.", color: "#114488" },
          body: "Done",
          createdAt: 1500,
          editedAt: 3000,
          reactions: [],
          attachments: [],
        },
      ],
    },
  ];

  it("aggregates authors, counts, latest display name, and lastActivityAt", () => {
    const result = listCommentThreadAuthors(baseDesign, threads, {});
    assert.strictEqual(result.untrustedUserContent, true);
    assert.strictEqual(result.contentNotice, UNTRUSTED_COMMENT_NOTICE);
    assert.strictEqual(result.total, 2);
    assert.deepEqual(result.authors, [
      {
        userId: "u-alice",
        id: "u-alice",
        userContent: { displayName: "Alice M.", name: "Alice M." },
        threadCount: 2,
        replyCount: 0,
        messageCount: 2,
        openThreadCount: 1,
        resolvedThreadCount: 1,
        participatedThreadCount: 2,
        lastActivityAt: 3000,
      },
      {
        userId: "u-bob",
        id: "u-bob",
        userContent: { displayName: "Bob", name: "Bob" },
        threadCount: 0,
        replyCount: 1,
        messageCount: 1,
        openThreadCount: 0,
        resolvedThreadCount: 0,
        participatedThreadCount: 1,
        lastActivityAt: 2500,
      },
    ]);
  });

  it("respects status filter", () => {
    const openOnly = listCommentThreadAuthors(baseDesign, threads, { status: "open" });
    assert.strictEqual(openOnly.total, 2);
    const resolvedOnly = listCommentThreadAuthors(baseDesign, threads, { status: "resolved" });
    assert.strictEqual(resolvedOnly.total, 1);
  });
});

describe("MCP protocol schemas and toolResult", () => {
  it("validates get_font_family_info single and batch forms while rejecting invalid combinations", () => {
    assert.isTrue(
      Effect.runSync(
        Effect.isSuccess(
          decodeBridgeCall({ name: "get_font_family_info", arguments: { family: "Inter" } }),
        ),
      ),
    );
    assert.isTrue(
      Effect.runSync(
        Effect.isSuccess(
          decodeBridgeCall({
            name: "get_font_family_info",
            arguments: { familyNames: ["Inter", "Playfair Display"] },
          }),
        ),
      ),
    );
    assert.isTrue(
      Effect.runSync(
        Effect.isFailure(decodeBridgeCall({ name: "get_font_family_info", arguments: {} })),
      ),
    );
    assert.isTrue(
      Effect.runSync(
        Effect.isFailure(
          decodeBridgeCall({
            name: "get_font_family_info",
            arguments: { family: "Inter", familyNames: ["Inter"] },
          }),
        ),
      ),
    );
    assert.isTrue(
      Effect.runSync(
        Effect.isFailure(
          decodeBridgeCall({ name: "get_font_family_info", arguments: { familyNames: [] } }),
        ),
      ),
    );
  });

  it("rejects filesystem paths on export and accepts valid export parameters", () => {
    assert.isTrue(
      Effect.runSync(
        Effect.isSuccess(
          decodeBridgeCall({
            name: "export",
            arguments: { nodeIds: ["card"], format: "png", scale: 2 },
          }),
        ),
      ),
    );
    assert.isTrue(
      Effect.runSync(
        Effect.isFailure(
          decodeBridgeCall({
            name: "export",
            arguments: { nodeId: "card", format: "png", outputPath: "/tmp/out.png" },
          }),
        ),
      ),
    );
    assert.isTrue(
      Effect.runSync(
        Effect.isFailure(
          decodeBridgeCall({
            name: "export",
            arguments: { nodeId: "card", nodeIds: ["card"], format: "png" },
          }),
        ),
      ),
    );
  });

  it("validates switch_page arguments", () => {
    assert.isTrue(
      Effect.runSync(
        Effect.isSuccess(
          decodeBridgeCall({ name: "switch_page", arguments: { pageId: "canvas" } }),
        ),
      ),
    );
    assert.isTrue(
      Effect.runSync(Effect.isFailure(decodeBridgeCall({ name: "switch_page", arguments: {} }))),
    );
    assert.isTrue(
      Effect.runSync(
        Effect.isFailure(
          decodeBridgeCall({
            name: "switch_page",
            arguments: { pageId: "canvas", extra: true },
          }),
        ),
      ),
    );
  });

  it("formats single and multiple attachments in toolResult", () => {
    const png = ReplyAttachment.make({ mimeType: "image/png", data: samplePngBase64 });

    const svg = ReplyAttachment.make({
      mimeType: "image/svg+xml",
      data: "PHN2Zz48L3N2Zz4=",
      name: "Card.svg",
    });

    const single = toolResult(false, { ok: true }, png);
    assert.deepEqual(single.content, [
      { type: "image", mimeType: "image/png", data: samplePngBase64 },
    ]);

    const multi = toolResult(false, { ok: true }, undefined, [png, svg]);
    assert.strictEqual(multi.content.length, 2);
    assert.strictEqual(multi.content[0]?.type, "image");
    assert.strictEqual(multi.content[1]?.type, "resource");
  });
});
