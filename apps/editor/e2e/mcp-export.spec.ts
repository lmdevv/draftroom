import {
  defaultShaderFill,
  LayerId,
  newLayer,
  PageId,
  type DesignFile,
  type Layer,
} from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";
import { Schema } from "effect";
import { enable, inOrder, invoke, openDesign } from "./mcp-client.ts";

function id(value: string) {
  return LayerId.make(value);
}

const board: Layer = {
  ...newLayer(id("board"), "Frame", { x: 0, y: 0, width: 120, height: 80 }),
  name: "Board",
  fill: "#f8fafc",
  exports: [
    { format: "png", size: { kind: "scale", value: 2 }, suffix: "@2x" },
    { format: "webp", size: { kind: "width", pixels: 60 } },
    { format: "svg" },
  ],
};

const plain: Layer = {
  ...newLayer(id("plain"), "Rectangle", { x: 10, y: 10, width: 20, height: 20 }, board.id),
  name: "Plain",
};

const hidden: Layer = {
  ...newLayer(id("hidden"), "Frame", { x: 200, y: 0, width: 40, height: 40 }),
  name: "Hidden",
  hidden: true,
  exports: [{ format: "svg" }],
};

const poster: Layer = {
  ...newLayer(id("poster"), "Frame", { x: 0, y: 0, width: 60, height: 40 }),
  name: "Board",
  fill: "#ddeeff",
  exports: [{ format: "svg" }, { format: "html" }, { format: "tailwind" }],
};

const glow: Layer = {
  ...newLayer(id("glow"), "Frame", { x: 0, y: 900, width: 640, height: 360 }),
  name: "Glow",
  fill: defaultShaderFill("mesh-gradient"),
};

function design(first: readonly Layer[], second: readonly Layer[]): DesignFile {
  return {
    version: 2,
    name: "Prints",
    activePageId: PageId.make("one"),
    pages: [
      { id: PageId.make("one"), name: "One", layers: first },
      { id: PageId.make("two"), name: "Two", layers: second },
    ],
  };
}

const fixture = design([board, plain, hidden, glow], [poster]);

const exported = Schema.decodeUnknownSync(
  Schema.Struct({
    totalBytes: Schema.Int,
    exports: Schema.Array(
      Schema.Struct({
        nodeId: Schema.String,
        name: Schema.String,
        format: Schema.String,
        mimeType: Schema.String,
        byteLength: Schema.Int,
        width: Schema.optionalKey(Schema.Finite),
        height: Schema.optionalKey(Schema.Finite),
      }),
    ),
  }),
);

const imageBlock = Schema.decodeUnknownSync(
  Schema.Tuple([
    Schema.Struct({ type: Schema.Literal("image"), mimeType: Schema.String, data: Schema.String }),
  ]),
);

const resourceBlock = Schema.decodeUnknownSync(
  Schema.Tuple([
    Schema.Struct({
      type: Schema.Literal("resource"),
      resource: Schema.Struct({ mimeType: Schema.String, blob: Schema.String }),
    }),
  ]),
);

test("export returns playable MP4 and AVIF files", async ({ page }) => {
  await openDesign(page, fixture);
  const { client } = await enable(page);

  try {
    await page.keyboard.press("Escape");

    const avif = await client.callTool({
      name: "export",
      arguments: { nodeId: "board", format: "avif", scale: 2 },
    });

    expect(avif.isError, JSON.stringify(avif.structuredContent)).toBe(false);
    expect(avif.structuredContent).toMatchObject({
      format: "avif",
      exports: [{ name: "Board.avif", mimeType: "image/avif", width: 240, height: 160 }],
    });
    const [picture] = imageBlock(avif.content);
    expect(picture.mimeType).toBe("image/avif");

    const pictureSize = await page.evaluate(async (data) => {
      const image = new Image();
      image.src = "data:image/avif;base64," + data;
      await image.decode();

      return [image.naturalWidth, image.naturalHeight];
    }, picture.data);

    expect(pictureSize).toEqual([240, 160]);

    const mp4 = await client.callTool({
      name: "export",
      arguments: { nodeId: "board", format: "mp4", durationSeconds: 0.5, fps: 10 },
    });

    expect(mp4.isError, JSON.stringify(mp4.structuredContent)).toBe(false);
    expect(mp4.structuredContent).toMatchObject({
      format: "mp4",
      exports: [
        {
          name: "Board.mp4",
          mimeType: "video/mp4",
          width: 120,
          height: 80,
          fps: 10,
          frameCount: 5,
        },
      ],
    });
    const [{ resource }] = resourceBlock(mp4.content);
    expect(resource.mimeType).toBe("video/mp4");

    const clip = await page.evaluate(async (data) => {
      const video = document.createElement("video");
      video.src = "data:video/mp4;base64," + data;
      await new Promise((loaded, failed) => {
        video.addEventListener("loadeddata", loaded);
        video.addEventListener("error", failed);
      });

      return { width: video.videoWidth, height: video.videoHeight, duration: video.duration };
    }, resource.blob);

    expect(clip).toMatchObject({ width: 120, height: 80 });
    expect(clip.duration).toBeCloseTo(0.5, 1);

    const webm = await client.callTool({
      name: "export",
      arguments: { nodeId: "board", format: "webm", durationSeconds: 0.5, fps: 10 },
    });

    expect(webm.isError, JSON.stringify(webm.structuredContent)).toBe(false);
    expect(webm.structuredContent).toMatchObject({
      format: "webm",
      exports: [
        {
          name: "Board.webm",
          mimeType: "video/webm",
          width: 120,
          height: 80,
          fps: 10,
          frameCount: 5,
        },
      ],
    });
    const [{ resource: webmResource }] = resourceBlock(webm.content);
    expect(webmResource.mimeType).toBe("video/webm");

    const webmClip = await page.evaluate(async (data) => {
      const video = document.createElement("video");
      video.src = "data:video/webm;base64," + data;
      await new Promise((loaded, failed) => {
        video.addEventListener("loadeddata", loaded);
        video.addEventListener("error", failed);
      });

      return { width: video.videoWidth, height: video.videoHeight, duration: video.duration };
    }, webmResource.blob);

    expect(webmClip).toMatchObject({ width: 120, height: 80 });
    expect(webmClip.duration).toBeCloseTo(0.5, 1);

    // Same duration and dimension limits apply to WebM as MP4.
    const tooLong = await client.callTool({
      name: "export",
      arguments: { nodeId: "board", format: "webm", durationSeconds: 120, fps: 10 },
    });

    expect(tooLong.isError).toBe(true);
    expect(tooLong.structuredContent).toMatchObject({ code: "InvalidArguments" });
  } finally {
    await client.close();
  }
});

test("export uses the rows saved on a layer, or every saved row in the file", async ({ page }) => {
  await openDesign(page, fixture);
  const { client } = await enable(page);

  try {
    await page.keyboard.press("Escape");

    const one = exported(await invoke(client, "export", { nodeId: "board", savedExports: true }));
    expect(one.exports).toMatchObject([
      { name: "Board@2x.png", format: "png", mimeType: "image/png", width: 240, height: 160 },
      { name: "Board.webp", format: "webp", mimeType: "image/webp", width: 60, height: 40 },
      { name: "Board.svg", format: "svg", mimeType: "image/svg+xml" },
    ]);
    expect(one.totalBytes).toBe(one.exports.reduce((sum, item) => sum + item.byteLength, 0));

    // Two layers are called Board, so the second set of files gets names of its own.
    const all = await client.callTool({ name: "export", arguments: { savedExports: true } });
    expect(all.isError, JSON.stringify(all.structuredContent)).toBe(false);
    expect(all.content).toHaveLength(6);
    expect(
      exported(all.structuredContent).exports.map(({ nodeId, name, mimeType }) => [
        nodeId,
        name,
        mimeType,
      ]),
    ).toEqual([
      ["board", "Board@2x.png", "image/png"],
      ["board", "Board.webp", "image/webp"],
      ["board", "Board.svg", "image/svg+xml"],
      ["poster", "Board-2.svg", "image/svg+xml"],
      ["poster", "Board.html", "text/html"],
      ["poster", "Board.tsx", "text/plain"],
    ]);

    const missing = await client.callTool({
      name: "export",
      arguments: { nodeIds: ["board", "plain"], savedExports: true },
    });

    expect(missing.isError).toBe(true);
    expect(missing.structuredContent).toMatchObject({
      code: "NoSavedExports",
      message: expect.stringContaining("These nodes have no saved exports: plain."),
    });

    const invalid = [
      { nodeId: "board" },
      { nodeId: "board", savedExports: true, format: "png" },
      { nodeId: "board", savedExports: true, scale: 2 },
      { format: "png" },
    ];

    await inOrder(invalid, async (args) => {
      const mixed = await client.callTool({ name: "export", arguments: args });
      expect(mixed.isError, JSON.stringify(args)).toBe(true);
      expect(mixed.structuredContent).toMatchObject({ code: "InvalidArguments" });
    });
  } finally {
    await client.close();
  }
});

test("export reports a file without saved rows", async ({ page }) => {
  await openDesign(page, design([glow, hidden], []));
  const { client } = await enable(page);

  try {
    await page.keyboard.press("Escape");
    const none = await client.callTool({ name: "export", arguments: { savedExports: true } });
    expect(none.isError).toBe(true);
    expect(none.structuredContent).toMatchObject({
      code: "NoSavedExports",
      message:
        "No visible layer in this file has saved exports. Save rows with set_exports, or pass a format.",
    });
  } finally {
    await client.close();
  }
});

/** Count encoded frames on the page's root element, where the test can read them. */
async function countFrames(page: Page) {
  await page.addInitScript(() => {
    let frames = 0;

    globalThis.VideoEncoder = class extends VideoEncoder {
      override encode(frame: VideoFrame, options?: VideoEncoderEncodeOptions) {
        frames += 1;
        document.documentElement.dataset.frames = String(frames);
        super.encode(frame, options);
      }
    };
  });

  return () => page.evaluate(() => Number(document.documentElement.dataset.frames ?? 0));
}

/** A busy machine can take seconds for the first frames. */
const encoding = { timeout: 25_000 };

test("cancelling an export or closing the client stops the encoder", async ({ page }) => {
  test.setTimeout(120_000);
  const frames = await countFrames(page);
  await openDesign(page, fixture);
  const { client } = await enable(page);
  const long = { nodeId: "glow", format: "mp4", durationSeconds: 60, fps: 60 };

  async function expectStopped() {
    await expect
      .poll(async () => {
        const before = await frames();
        await page.waitForTimeout(500);

        return (await frames()) - before;
      })
      .toBe(0);
  }

  await page.keyboard.press("Escape");
  const cancel = new AbortController();

  const cancelled = expect(
    client.callTool({ name: "export", arguments: long }, undefined, { signal: cancel.signal }),
  ).rejects.toThrow();

  await expect.poll(frames, encoding).toBeGreaterThan(2);
  cancel.abort();
  await cancelled;
  await expectStopped();
  const first = await frames();
  expect(first).toBeLessThan(3600);

  // The tab still serves the client after a cancelled call.
  await invoke(client, "export", { nodeId: "board", format: "svg" });

  const closed = expect(client.callTool({ name: "export", arguments: long })).rejects.toThrow();
  await expect.poll(frames, encoding).toBeGreaterThan(first + 2);
  await client.close();
  await closed;
  await expectStopped();
  expect(await frames()).toBeLessThan(first + 3600);
});
