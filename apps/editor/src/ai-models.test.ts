import { describe, expect, it } from "vitest";
import {
  aiAspectRatios,
  aspectRatioBox,
  buildOpenRouterImageRequest,
  capabilitiesForModel,
  curatedImageChoices,
  curatedSvgChoices,
  defaultModelCapabilities,
  extractSafeLimitSource,
  mapProviderHttpError,
  removeBackgroundModelId,
  resolveCuratedCatalog,
  verifyProviderImageBytes,
} from "./ai-models.ts";

function makePng(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);

  return bytes;
}

function makeGif(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(10);
  bytes.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 0);
  const view = new DataView(bytes.buffer);
  view.setUint16(6, width, true);
  view.setUint16(8, height, true);

  return bytes;
}

function makeJpeg(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array([
    0xff,
    0xd8, // SOI
    0xff,
    0xe0,
    0x00,
    0x04,
    0x00,
    0x00, // APP0
    0xff,
    0xc0,
    0x00,
    0x0b,
    0x08, // SOF0
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    0x03,
    0x01,
    0x11,
    0x00,
    0xff,
    0xd9, // EOI
  ]);

  return bytes;
}

function makeWebpVp8x(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(30);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  bytes.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  bytes.set([0x56, 0x50, 0x38, 0x58], 12); // VP8X
  const w = width - 1;
  const h = height - 1;
  bytes[24] = w & 0xff;
  bytes[25] = (w >> 8) & 0xff;
  bytes[26] = (w >> 16) & 0xff;
  bytes[27] = h & 0xff;
  bytes[28] = (h >> 8) & 0xff;
  bytes[29] = (h >> 16) & 0xff;

  return bytes;
}

describe("curated models and catalog reconciliation", () => {
  it("lists the seven standard aspect ratios and curated pack, image, gif, and svg choices", () => {
    expect(aiAspectRatios).toEqual(["1:1", "3:2", "4:3", "16:9", "2:3", "3:4", "9:16"]);
    expect(curatedImageChoices[0]).toMatchObject({
      key: "pack",
      kind: "pack",
      modelIds: [
        "openai/gpt-image-2.6-flare",
        "google/gemini-nano-banana-3",
        "x-ai/grok-imagine-image-2.0",
        "bytedance-seed/seedream-4.5",
      ],
    });
    expect(curatedImageChoices.some((choice) => choice.kind === "gif")).toBe(true);
    expect(curatedSvgChoices.map((choice) => choice.modelId)).toEqual([
      "recraft/recraft-v4.1-vector",
      "recraft/recraft-v4.1-pro-vector",
    ]);
  });

  it("marks models missing from a reachable catalog as unavailable and updates supported parameters", () => {
    const resolved = resolveCuratedCatalog([
      {
        id: "openai/gpt-image-2.6-flare",
        architecture: { input_modalities: ["text", "image"] },
        supported_parameters: {
          aspect_ratio: { type: "enum", values: ["1:1", "16:9"] },
          output_format: { type: "enum", values: ["png"] },
        },
      },
    ]);

    expect(resolved.reachable).toBe(true);
    const flare = resolved.models.find((item) => item.id === "openai/gpt-image-2.6-flare");
    const flux = resolved.models.find((item) => item.id === "black-forest-labs/flux.2-pro");
    expect(flare?.available).toBe(true);
    expect(flare?.supportedParameters.aspect_ratio).toEqual({
      type: "enum",
      values: ["1:1", "16:9"],
    });
    expect(flux?.available).toBe(false);
  });

  it("falls back to built-in capabilities when the catalog is unreachable", () => {
    const resolved = resolveCuratedCatalog(null);
    expect(resolved.reachable).toBe(false);
    expect(resolved.models.every((item) => item.available)).toBe(true);
  });
});

describe("buildOpenRouterImageRequest parameter filtering", () => {
  it("always sends response_format b64_json and strips parameters unsupported by a model", () => {
    const grokCaps = capabilitiesForModel("x-ai/grok-imagine-image-2.0", null);
    expect(grokCaps).toBeDefined();

    if (grokCaps === undefined) return;

    const result = buildOpenRouterImageRequest(
      {
        model: "x-ai/grok-imagine-image-2.0",
        prompt: "A misty harbor at dawn",
        aspectRatio: "16:9",
        outputFormat: "png",
        quality: "high", // unsupported by grok (only low/medium/auto)
        resolution: "4K", // unsupported by grok (only 1K/2K)
        background: "transparent", // unsupported by grok
        seed: 42, // unsupported by grok
        inputReferences: [
          "data:image/png;base64,a",
          "data:image/png;base64,b",
          "data:image/png;base64,c",
          "data:image/png;base64,d",
          "data:image/png;base64,e",
          "data:image/png;base64,f",
        ],
      },
      grokCaps,
    );

    expect(result.ok).toBe(true);

    if (!result.ok) return;
    expect(result.payload).toEqual({
      model: "x-ai/grok-imagine-image-2.0",
      response_format: "b64_json",
      prompt: "A misty harbor at dawn",
      aspect_ratio: "16:9",
      input_references: [
        { type: "image_url", image_url: { url: "data:image/png;base64,a" } },
        { type: "image_url", image_url: { url: "data:image/png;base64,b" } },
        { type: "image_url", image_url: { url: "data:image/png;base64,c" } },
        { type: "image_url", image_url: { url: "data:image/png;base64,d" } },
        { type: "image_url", image_url: { url: "data:image/png;base64,e" } },
      ],
    });
  });

  it("includes GIF frame options only when output_format is gif and supported", () => {
    const flareCaps = defaultModelCapabilities["openai/gpt-image-2.6-flare"];

    const gifResult = buildOpenRouterImageRequest(
      {
        model: "openai/gpt-image-2.6-flare",
        prompt: "Rotating neon compass",
        aspectRatio: "1:1",
        outputFormat: "gif",
        frameCount: 12,
        frameDurationMs: 100,
      },
      flareCaps,
    );

    expect(gifResult).toEqual({
      ok: true,
      payload: {
        model: "openai/gpt-image-2.6-flare",
        response_format: "b64_json",
        prompt: "Rotating neon compass",
        aspect_ratio: "1:1",
        output_format: "gif",
        frame_count: 12,
        frame_duration_ms: 100,
      },
    });

    const fluxCaps = defaultModelCapabilities["black-forest-labs/flux.2-pro"];

    const unsupportedGif = buildOpenRouterImageRequest(
      {
        model: "black-forest-labs/flux.2-pro",
        prompt: "Rotating neon compass",
        outputFormat: "gif",
      },
      fluxCaps,
    );

    expect(unsupportedGif.ok).toBe(false);
  });

  it("omits prompt and requires one input reference for recraft/remove-background", () => {
    const bgCaps = defaultModelCapabilities[removeBackgroundModelId];

    expect(
      buildOpenRouterImageRequest({ model: removeBackgroundModelId, prompt: "ignored" }, bgCaps).ok,
    ).toBe(false);

    const built = buildOpenRouterImageRequest(
      {
        model: removeBackgroundModelId,
        prompt: "should be stripped",
        aspectRatio: "16:9",
        inputReferences: ["data:image/png;base64,first", "data:image/png;base64,second"],
      },
      bgCaps,
    );

    expect(built).toEqual({
      ok: true,
      payload: {
        model: removeBackgroundModelId,
        response_format: "b64_json",
        input_references: [
          { type: "image_url", image_url: { url: "data:image/png;base64,first" } },
        ],
      },
    });
  });

  it("sends output_format svg and caps references to 1 for Recraft vector models", () => {
    const vectorCaps = defaultModelCapabilities["recraft/recraft-v4.1-vector"];

    const built = buildOpenRouterImageRequest(
      {
        model: "recraft/recraft-v4.1-vector",
        prompt: "Minimalist compass badge",
        aspectRatio: "4:3",
        outputFormat: "svg",
        inputReferences: ["data:image/png;base64,one", "data:image/png;base64,two"],
      },
      vectorCaps,
    );

    expect(built).toEqual({
      ok: true,
      payload: {
        model: "recraft/recraft-v4.1-vector",
        response_format: "b64_json",
        prompt: "Minimalist compass badge",
        aspect_ratio: "4:3",
        output_format: "svg",
        input_references: [{ type: "image_url", image_url: { url: "data:image/png;base64,one" } }],
      },
    });
  });
});

describe("provider error mapping without upstream leakage", () => {
  it("maps documented OpenRouter status codes to plain messages", () => {
    expect(mapProviderHttpError(401).code).toBe("Unauthorized");
    expect(mapProviderHttpError(402).code).toBe("PaymentRequired");
    expect(mapProviderHttpError(402, "openrouter_in_flight_budget").code).toBe("InFlightBudget");
    expect(mapProviderHttpError(403).code).toBe("Forbidden");
    expect(mapProviderHttpError(403, "openrouter_key_limit").message).toContain("spending limit");
    expect(mapProviderHttpError(413).code).toBe("PayloadTooLarge");
    expect(mapProviderHttpError(429).code).toBe("RateLimited");
    expect(mapProviderHttpError(500).code).toBe("ServerError");
    expect(mapProviderHttpError(502).code).toBe("ServerError");
    expect(mapProviderHttpError(524).code).toBe("Timeout");
    expect(mapProviderHttpError(529).code).toBe("Overloaded");
  });

  it("extracts only allowlisted limit_source values and ignores raw upstream text", () => {
    const leaked = JSON.stringify({
      error: {
        message: "Rejected key sk-or-v1-supersecret-123456",
        metadata: { limit_source: "openrouter_key_limit" },
      },
    });

    expect(extractSafeLimitSource(leaked)).toBe("openrouter_key_limit");
    const mapped = mapProviderHttpError(403, extractSafeLimitSource(leaked));
    expect(mapped.message).not.toContain("sk-or-v1");

    const arbitrary = JSON.stringify({
      error: { metadata: { limit_source: "sk-or-v1-secret" } },
    });

    expect(extractSafeLimitSource(arbitrary)).toBeUndefined();
  });
});

describe("verifyProviderImageBytes magic-number and dimension checks", () => {
  it("accepts valid PNG, GIF, JPEG, WebP, and SVG payloads with real dimensions", () => {
    expect(verifyProviderImageBytes(makePng(640, 480), "raster")).toEqual({
      kind: "raster",
      mediaType: "image/png",
      width: 640,
      height: 480,
    });
    expect(verifyProviderImageBytes(makeGif(320, 240), "gif")).toEqual({
      kind: "raster",
      mediaType: "image/gif",
      width: 320,
      height: 240,
    });
    expect(verifyProviderImageBytes(makeJpeg(1024, 768), "raster")).toEqual({
      kind: "raster",
      mediaType: "image/jpeg",
      width: 1024,
      height: 768,
    });
    expect(verifyProviderImageBytes(makeWebpVp8x(800, 600), "raster")).toEqual({
      kind: "raster",
      mediaType: "image/webp",
      width: 800,
      height: 600,
    });

    const svg = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"></svg>',
    );

    expect(verifyProviderImageBytes(svg, "svg")).toEqual({
      kind: "svg",
      mediaType: "image/svg+xml",
      svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"></svg>',
    });
  });

  it("rejects spoofed magic bytes, mismatched formats, oversized images, and non-SVG markup", () => {
    expect(verifyProviderImageBytes(makePng(64, 64), "gif")).toBeUndefined();
    expect(verifyProviderImageBytes(makePng(64, 64), "svg")).toBeUndefined();
    expect(verifyProviderImageBytes(makePng(9000, 64), "raster")).toBeUndefined();
    expect(verifyProviderImageBytes(makePng(6000, 6000), "raster")).toBeUndefined();
    expect(
      verifyProviderImageBytes(
        new TextEncoder().encode("<html><script>alert(1)</script></html>"),
        "svg",
      ),
    ).toBeUndefined();
    expect(
      verifyProviderImageBytes(new TextEncoder().encode("not an image"), "raster"),
    ).toBeUndefined();
  });

  it("computes aspect ratio placeholder dimensions", () => {
    expect(aspectRatioBox("16:9", 512)).toEqual({ width: 512, height: 288 });
    expect(aspectRatioBox("9:16", 512)).toEqual({ width: 288, height: 512 });
    expect(aspectRatioBox("1:1", 512)).toEqual({ width: 512, height: 512 });
  });
});
