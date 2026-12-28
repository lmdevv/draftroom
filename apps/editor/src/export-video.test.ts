import { Effect, Result } from "effect";
import { describe, expect, it } from "vitest";
import { defaultShaderFill, LayerId, newLayer } from "@draftroom/core";
import {
  evenVideoDimensions,
  exportVideo,
  frameTimestampSeconds,
  hasAnimatedLayers,
  isVideoExportSupported,
  selectVideoBitrate,
  totalVideoFrames,
  videoCodecCandidates,
} from "./export-video.ts";
import { indexScene } from "./geometry.ts";

describe("export-video", () => {
  it("pads odd dimensions up by 1 pixel without scaling and keeps even dimensions unchanged", () => {
    expect(evenVideoDimensions(151, 103)).toEqual({
      sourceWidth: 151,
      sourceHeight: 103,
      codedWidth: 152,
      codedHeight: 104,
      paddedX: true,
      paddedY: true,
    });

    expect(evenVideoDimensions(320, 240)).toEqual({
      sourceWidth: 320,
      sourceHeight: 240,
      codedWidth: 320,
      codedHeight: 240,
      paddedX: false,
      paddedY: false,
    });

    expect(evenVideoDimensions(0, 100)).toBeUndefined();
    expect(evenVideoDimensions(100, Number.NaN)).toBeUndefined();
  });

  it("scales bitrate with pixel area so tall frames are not starved", () => {
    const standard = selectVideoBitrate(320, 240, 30);
    const tall = selectVideoBitrate(320, 1920, 30);
    expect(tall).toBeGreaterThan(standard * 3);
  });

  it("selects higher H.264 levels for tall frames and provides VP9/AV1 fallbacks", () => {
    const small = videoCodecCandidates(320, 240, 30);
    expect(small[0]?.codecString).toBe("avc1.64001f");

    const tall = videoCodecCandidates(390, 2400, 30);
    expect(tall[0]?.codecString).toBe("avc1.640033");
    expect(tall.some((entry) => entry.codec === "vp9")).toBe(true);
    expect(tall.some((entry) => entry.codec === "av1")).toBe(true);

    const webm = videoCodecCandidates(320, 240, 30, "webm");
    expect(webm.map((entry) => entry.codec)).toEqual(["vp9", "vp8", "av1"]);
  });

  it("computes deterministic frame counts and exact timestamps", () => {
    expect(totalVideoFrames(2, 30)).toBe(60);
    expect(frameTimestampSeconds(15, 30)).toBe(0.5);
  });

  it("detects animated shaders and ignores paused or static shaders", () => {
    const animated = {
      ...newLayer(LayerId.make("a"), "Rectangle", { x: 0, y: 0, width: 100, height: 100 }),
      fill: defaultShaderFill("mesh-gradient"),
    };

    const paused = {
      ...newLayer(LayerId.make("b"), "Rectangle", { x: 0, y: 0, width: 100, height: 100 }),
      fill: { ...defaultShaderFill("mesh-gradient"), paused: true },
    };

    const staticLayer = newLayer(LayerId.make("c"), "Rectangle", {
      x: 0,
      y: 0,
      width: 100,
      height: 100,
    });

    expect(hasAnimatedLayers([animated], new Map())).toBe(true);
    expect(hasAnimatedLayers([paused], new Map())).toBe(false);
    expect(hasAnimatedLayers([staticLayer], new Map())).toBe(false);
  });

  it("reports UnsupportedBrowser cleanly when WebCodecs VideoEncoder is absent", async () => {
    expect(isVideoExportSupported()).toBe(false);

    const layer = newLayer(LayerId.make("frame"), "Frame", {
      x: 0,
      y: 0,
      width: 200,
      height: 150,
    });

    const scene = indexScene({ version: 1, name: "Video", layers: [layer] });

    const outcome = await Effect.runPromise(
      Effect.result(exportVideo(scene, layer, { scale: 1, duration: 1, fps: 24 })),
    );

    expect(Result.isFailure(outcome)).toBe(true);

    if (Result.isFailure(outcome)) {
      expect(outcome.failure.reason).toBe("UnsupportedBrowser");
    }

    const webmOutcome = await Effect.runPromise(
      Effect.result(
        exportVideo(scene, layer, { container: "webm", scale: 1, duration: 1, fps: 24 }),
      ),
    );

    expect(Result.isFailure(webmOutcome)).toBe(true);

    if (Result.isFailure(webmOutcome)) {
      expect(webmOutcome.failure.reason).toBe("UnsupportedBrowser");
    }
  });
});
