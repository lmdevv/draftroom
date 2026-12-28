import { assert, describe, it } from "vitest";
import {
  COMPACT_SIDEBAR_WIDTH,
  DEFAULT_SIDEBAR_WIDTH,
  MAX_PAGE_LIST_HEIGHT,
  MAX_SIDEBAR_WIDTH,
  MIN_PAGE_LIST_HEIGHT,
  MIN_SIDEBAR_WIDTH,
  RESIZE_LARGE_STEP,
  RESIZE_STEP,
  clampPageListHeight,
  clampSidebarWidth,
  defaultSidebarWidth,
  maxPageListHeight,
  maxSidebarWidth,
  stepResizeValue,
} from "./panel-sizes.ts";

describe("panel sizes", () => {
  it("uses default sidebar widths and clamps to small viewports", () => {
    assert.strictEqual(defaultSidebarWidth(1484), DEFAULT_SIDEBAR_WIDTH);
    assert.strictEqual(defaultSidebarWidth(960), COMPACT_SIDEBAR_WIDTH);
    assert.strictEqual(clampSidebarWidth(null, 1484), 224);
    assert.strictEqual(clampSidebarWidth(null, 900), 184);
    assert.strictEqual(clampSidebarWidth(440, 1484), 440);
    assert.strictEqual(clampSidebarWidth(440, 800), 260);
    assert.strictEqual(clampSidebarWidth(440, 740), 200);
    assert.strictEqual(clampSidebarWidth(90, 1484), MIN_SIDEBAR_WIDTH);
    assert.strictEqual(clampSidebarWidth(999, 1484), MAX_SIDEBAR_WIDTH);
  });

  it("always keeps clamped sidebar width within [min, max] across viewports and preferences", () => {
    const preferences = [null, -200, 0, 120, 180, 184, 224, 300, 480, 900];
    const viewports = [320, 490, 730, 740, 800, 960, 961, 1280, 1484, 2560];

    for (const preferred of preferences) {
      for (const viewportWidth of viewports) {
        const width = clampSidebarWidth(preferred, viewportWidth);
        const max = maxSidebarWidth(viewportWidth);
        assert.isAtLeast(width, MIN_SIDEBAR_WIDTH);
        assert.isAtMost(width, max);
        assert.isAtMost(max, MAX_SIDEBAR_WIDTH);
      }
    }
  });

  it("clamps page list height to available sidebar height while keeping auto default as null", () => {
    assert.isNull(clampPageListHeight(null, 900));
    assert.strictEqual(clampPageListHeight(280, 900), 280);
    assert.strictEqual(clampPageListHeight(280, 320), 140);
    assert.strictEqual(clampPageListHeight(280, 200), MIN_PAGE_LIST_HEIGHT);
    assert.strictEqual(clampPageListHeight(999, 1200), MAX_PAGE_LIST_HEIGHT);
  });

  it("always keeps clamped custom page list height within [min, max]", () => {
    const preferences = [-100, 0, 48, 120, 158, 300, 560, 1000];
    const heights = [120, 200, 320, 500, 800, 1066, 1600];

    for (const preferred of preferences) {
      for (const sidebarHeight of heights) {
        const height = clampPageListHeight(preferred, sidebarHeight);
        const max = maxPageListHeight(sidebarHeight);
        assert.isNotNull(height);
        assert.isAtLeast(height, MIN_PAGE_LIST_HEIGHT);
        assert.isAtMost(height, max);
      }
    }
  });

  it("steps separator values for vertical and horizontal arrow keys, shift, Home, and End", () => {
    assert.strictEqual(
      stepResizeValue({
        current: 224,
        min: 180,
        max: 480,
        key: "ArrowRight",
        shiftKey: false,
        orientation: "vertical",
      }),
      224 + RESIZE_STEP,
    );
    assert.strictEqual(
      stepResizeValue({
        current: 224,
        min: 180,
        max: 480,
        key: "ArrowLeft",
        shiftKey: true,
        orientation: "vertical",
      }),
      180,
    );
    assert.strictEqual(
      stepResizeValue({
        current: 158,
        min: 48,
        max: 400,
        key: "ArrowDown",
        shiftKey: true,
        orientation: "horizontal",
      }),
      158 + RESIZE_LARGE_STEP,
    );
    assert.strictEqual(
      stepResizeValue({
        current: 158,
        min: 48,
        max: 400,
        key: "ArrowUp",
        shiftKey: false,
        orientation: "horizontal",
      }),
      158 - RESIZE_STEP,
    );
    assert.strictEqual(
      stepResizeValue({
        current: 200,
        min: 48,
        max: 400,
        key: "Home",
        shiftKey: false,
        orientation: "horizontal",
      }),
      48,
    );
    assert.strictEqual(
      stepResizeValue({
        current: 200,
        min: 48,
        max: 400,
        key: "End",
        shiftKey: false,
        orientation: "vertical",
      }),
      400,
    );
    assert.isNull(
      stepResizeValue({
        current: 200,
        min: 48,
        max: 400,
        key: "ArrowUp",
        shiftKey: false,
        orientation: "vertical",
      }),
    );
  });
});
