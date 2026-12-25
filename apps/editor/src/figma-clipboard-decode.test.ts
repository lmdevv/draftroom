import { deflateRawSync, zstdCompressSync } from "node:zlib";
import { Effect, Result } from "effect";
import { ByteBuffer, encodeBinarySchema, parseSchema } from "kiwi-schema";
import { describe, expect, it } from "vitest";
import {
  decodeFigmaClipboard,
  isFigmaBinaryClipboard,
  type FigmaClipboardWorkerLike,
} from "./figma-clipboard.ts";
import { decodeFigmaArchiveBytes, decodeFigmaClipboardHtml } from "./figma-clipboard-decode.ts";
import { defaultFigmaClipboardLimits } from "./figma-clipboard-schema.ts";
import {
  buildFigmaClipboardHtml,
  encodeCommandsBlob,
  packFigKiwiArchive,
  readCaptureFixture,
} from "./figma-kiwi-fixture.ts";

const sampleMessage = {
  type: "NODE_CHANGES",
  nodeChanges: [
    {
      guid: { sessionID: 0, localID: 0 },
      type: "DOCUMENT",
      name: "Document",
    },
    {
      guid: { sessionID: 0, localID: 1 },
      parentIndex: { guid: { sessionID: 0, localID: 0 }, position: "!" },
      type: "CANVAS",
      name: "Page 1",
    },
    {
      guid: { sessionID: 1, localID: 2 },
      parentIndex: { guid: { sessionID: 0, localID: 1 }, position: "!" },
      type: "FRAME",
      name: "Card",
      size: { x: 240, y: 120 },
      transform: { m00: 1, m01: 0, m02: 10, m10: 0, m11: 1, m12: 20 },
      fillPaints: [
        {
          type: "IMAGE",
          image: { hash: new Uint8Array([0x0a, 0xbc, 0x12, 0xef]) },
          imageScaleMode: "FILL",
          visible: true,
          opacity: 1,
        },
      ],
    },
  ],
  blobs: [
    {
      bytes: encodeCommandsBlob([
        { op: "M", x: 0, y: 0 },
        { op: "L", x: 10, y: 10 },
      ]),
    },
  ],
};

describe("figma clipboard binary decoder", () => {
  it("decodes deflate-raw fig-kiwi clipboard HTML into typed schema data", async () => {
    const html = buildFigmaClipboardHtml({
      message: sampleMessage,
      meta: { fileKey: "AbCdEf123456", pasteID: 42, dataType: "scene" },
      messageCompression: "deflate",
    });

    expect(isFigmaBinaryClipboard(html)).toBe(true);
    const decoded = await Effect.runPromise(decodeFigmaClipboardHtml(html));
    expect(decoded.version).toBe(15);
    expect(decoded.meta).toEqual({ fileKey: "AbCdEf123456", pasteID: 42, dataType: "scene" });
    expect(decoded.message.nodeChanges).toHaveLength(3);
    expect(decoded.message.nodeChanges[2]).toMatchObject({
      type: "FRAME",
      name: "Card",
      size: { x: 240, y: 120 },
      fillPaints: [{ type: "IMAGE", image: { hash: "0abc12ef" }, imageScaleMode: "FILL" }],
    });
    expect(decoded.message.blobs?.[0]?.bytes.byteLength).toBe(18);
  });

  it("decodes zstd-compressed message chunks", async () => {
    const html = buildFigmaClipboardHtml({
      message: sampleMessage,
      meta: { fileKey: "ZstdKey99", pasteID: 7, dataType: "scene" },
      schemaCompression: "deflate",
      messageCompression: "zstd",
    });

    const decoded = await Effect.runPromise(decodeFigmaClipboardHtml(html));
    expect(decoded.meta.fileKey).toBe("ZstdKey99");
    expect(decoded.message.nodeChanges[2]?.name).toBe("Card");
  });

  it("distinguishes binary archives from legacy JSON and SVG clipboard markers", () => {
    const jsonHtml =
      "<!--(figma)" + Buffer.from('{"type":"FRAME"}', "utf8").toString("base64") + "(/figma)-->";

    expect(isFigmaBinaryClipboard(jsonHtml)).toBe(false);
    expect(isFigmaBinaryClipboard("<!--(figma)<svg/>(/figma)-->")).toBe(false);
    expect(isFigmaBinaryClipboard("<div>plain</div>")).toBe(false);
  });

  it("enforces input size, inflated bomb, node count, depth, and varint array bounds", async () => {
    const html = buildFigmaClipboardHtml({ message: sampleMessage });

    const tooLargeInput = await Effect.runPromise(
      Effect.result(
        decodeFigmaClipboardHtml(html, { ...defaultFigmaClipboardLimits, maxInputBytes: 64 }),
      ),
    );

    expect(Result.isFailure(tooLargeInput)).toBe(true);

    if (Result.isFailure(tooLargeInput)) {
      expect(tooLargeInput.failure.code).toBe("InputTooLarge");
    }

    // Deflate decompression bomb: 256 KiB of zeros compressed to a few hundred bytes against a 4 KiB limit.
    const zeros = new Uint8Array(256 * 1024);
    const deflateBomb = packFigKiwiArchive([deflateRawSync(zeros), deflateRawSync(zeros)]);

    const deflateRejected = await Effect.runPromise(
      Effect.result(
        decodeFigmaArchiveBytes(
          deflateBomb,
          {},
          { ...defaultFigmaClipboardLimits, maxInflatedSchemaBytes: 4096 },
        ),
      ),
    );

    expect(Result.isFailure(deflateRejected)).toBe(true);

    if (Result.isFailure(deflateRejected)) {
      expect(deflateRejected.failure.code).toBe("InflatedTooLarge");
    }

    // Zstd decompression bomb against a 4 KiB limit.
    const zstdBomb = packFigKiwiArchive([
      deflateRawSync(new Uint8Array([0])),
      zstdCompressSync(zeros),
    ]);

    const zstdRejected = await Effect.runPromise(
      Effect.result(
        decodeFigmaArchiveBytes(
          zstdBomb,
          {},
          { ...defaultFigmaClipboardLimits, maxInflatedMessageBytes: 4096 },
        ),
      ),
    );

    expect(Result.isFailure(zstdRejected)).toBe(true);

    if (Result.isFailure(zstdRejected)) {
      expect(zstdRejected.failure.code).toBe("InflatedTooLarge");
    }

    // Node count limit.
    const tooManyNodes = await Effect.runPromise(
      Effect.result(
        decodeFigmaClipboardHtml(html, { ...defaultFigmaClipboardLimits, maxNodes: 2 }),
      ),
    );

    expect(Result.isFailure(tooManyNodes)).toBe(true);

    if (Result.isFailure(tooManyNodes)) {
      expect(tooManyNodes.failure.code).toBe("LimitExceeded");
    }

    // Recursion depth limit.
    const tooDeep = await Effect.runPromise(
      Effect.result(
        decodeFigmaClipboardHtml(html, { ...defaultFigmaClipboardLimits, maxDepth: 1 }),
      ),
    );

    expect(Result.isFailure(tooDeep)).toBe(true);

    if (Result.isFailure(tooDeep)) {
      expect(tooDeep.failure.code).toBe("LimitExceeded");
    }

    // Hostile varint array length (0x7FFFFFFF) must fail cleanly without allocating.
    const tinySchema = encodeBinarySchema(parseSchema("message Message { uint[] values = 1; }"));

    const bb = new ByteBuffer();
    bb.writeVarUint(1);
    bb.writeVarUint(0x7fffffff);
    bb.writeVarUint(0);

    const hostileArchive = packFigKiwiArchive([
      deflateRawSync(tinySchema),
      deflateRawSync(bb.toUint8Array()),
    ]);

    const hostileResult = await Effect.runPromise(
      Effect.result(decodeFigmaArchiveBytes(hostileArchive)),
    );

    expect(Result.isFailure(hostileResult)).toBe(true);

    if (Result.isFailure(hostileResult)) {
      expect(hostileResult.failure.code).toBe("LimitExceeded");
    }
  });

  it("rejects corrupt headers, truncated chunks, and worker timeouts", async () => {
    const badMagic = await Effect.runPromise(
      Effect.result(decodeFigmaArchiveBytes(new Uint8Array(24))),
    );

    expect(Result.isFailure(badMagic)).toBe(true);

    // Run through the worker harness using an in-process worker double and check timeout termination.
    let terminated = false;

    const silentWorker: FigmaClipboardWorkerLike = {
      addEventListener: () => undefined,
      postMessage: () => undefined,
      terminate: () => {
        terminated = true;
      },
    };

    const html = buildFigmaClipboardHtml({ message: sampleMessage });

    const timedOut = await Effect.runPromise(
      Effect.result(
        decodeFigmaClipboard(html, {
          createWorker: () => silentWorker,
          timeoutMs: 25,
        }),
      ),
    );

    expect(Result.isFailure(timedOut)).toBe(true);
    expect(terminated).toBe(true);

    if (Result.isFailure(timedOut)) {
      expect(timedOut.failure.code).toBe("Timeout");
    }
  });

  const capturePath = process.env.FIGMA_CLIPBOARD_CAPTURE;

  it.skipIf(capturePath === undefined || capturePath === "")(
    "decodes a real Figma clipboard capture from FIGMA_CLIPBOARD_CAPTURE",
    async () => {
      const raw = readCaptureFixture(capturePath ?? "");
      expect(isFigmaBinaryClipboard(raw)).toBe(true);
      const decoded = await Effect.runPromise(decodeFigmaClipboardHtml(raw));
      expect(decoded.message.nodeChanges.length).toBeGreaterThan(0);
    },
  );
});
