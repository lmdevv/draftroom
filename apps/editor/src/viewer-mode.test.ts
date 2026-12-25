import { describe, expect, it } from "vitest";
import { blurFilter, LayerId, newLayer, type Layer } from "@draftroom/core";
import { indexScene } from "./geometry.ts";
import { layerCss } from "./layer-css.ts";
import { layerStyle } from "./layer-style.ts";
import { isSafariBrowser, resolveInitialViewerMode } from "./viewer-mode.ts";

const macSafari =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15";

const iosSafari =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1";

const chromeMac =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

const chromiumLinux =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chromium/134.0.0.0 Safari/537.36";

const headlessChrome =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/134.0.0.0 Safari/537.36";

const edgeDesktop =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36 Edg/134.0.0.0";

const operaDesktop =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36 OPR/118.0.0.0";

const firefoxDesktop =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:136.0) Gecko/20100101 Firefox/136.0";

const chromeIos =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/134.0.6998.99 Mobile/15E148 Safari/604.1";

const firefoxIos =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/136.0 Mobile/15E148 Safari/605.1.15";

const androidBrowser =
  "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Mobile Safari/537.36";

describe("isSafariBrowser", () => {
  it.each([
    ["macOS Safari", macSafari, true],
    ["iOS Safari", iosSafari, true],
    ["Chrome macOS", chromeMac, false],
    ["Chromium Linux", chromiumLinux, false],
    ["HeadlessChrome", headlessChrome, false],
    ["Edge desktop", edgeDesktop, false],
    ["Opera desktop", operaDesktop, false],
    ["Firefox desktop", firefoxDesktop, false],
    ["Chrome iOS", chromeIos, false],
    ["Firefox iOS", firefoxIos, false],
    ["Android browser", androidBrowser, false],
    ["empty user agent", "", false],
  ])("classifies %s as %s", (_label, ua, expected) => {
    expect(isSafariBrowser(ua)).toBe(expected);
  });
});

describe("resolveInitialViewerMode", () => {
  it("defaults to view on Safari and edit on other browsers", () => {
    expect(resolveInitialViewerMode("", macSafari)).toBe("view");
    expect(resolveInitialViewerMode("", iosSafari)).toBe("view");
    expect(resolveInitialViewerMode("", chromeMac)).toBe("edit");
    expect(resolveInitialViewerMode("", chromiumLinux)).toBe("edit");
    expect(resolveInitialViewerMode("", firefoxDesktop)).toBe("edit");
    expect(resolveInitialViewerMode("", edgeDesktop)).toBe("edit");
  });

  it("honors explicit query parameter overrides", () => {
    expect(resolveInitialViewerMode("?mode=view", chromeMac)).toBe("view");
    expect(resolveInitialViewerMode("?viewer=1", chromeMac)).toBe("view");
    expect(resolveInitialViewerMode("?viewer=true", firefoxDesktop)).toBe("view");
    expect(resolveInitialViewerMode("?mode=edit", macSafari)).toBe("edit");
    expect(resolveInitialViewerMode("?mode=edit&viewer=1", macSafari)).toBe("edit");
    expect(resolveInitialViewerMode("?viewer=0", macSafari)).toBe("edit");
    expect(resolveInitialViewerMode("?mode=unknown", macSafari)).toBe("view");
    expect(resolveInitialViewerMode("?mode=unknown", chromeMac)).toBe("edit");
  });
});

describe("WebKit backdrop filter compatibility", () => {
  it("emits WebkitBackdropFilter in layerStyle and -webkit-backdrop-filter in layerCss", () => {
    const glass: Layer = {
      ...newLayer(LayerId.make("glass"), "Frame", { x: 20, y: 30, width: 240, height: 120 }),
      name: "Glass",
      filters: [blurFilter(14, "backdrop")],
    };

    const style = layerStyle(glass, undefined);
    expect(style.backdropFilter).toBe("blur(14px)");
    expect(style.WebkitBackdropFilter).toBe("blur(14px)");

    const css = layerCss(indexScene({ version: 1, name: "Sheet", layers: [glass] }), glass);
    expect(css).toContain("backdrop-filter: blur(14px);");
    expect(css).toContain("-webkit-backdrop-filter: blur(14px);");

    const plain = layerStyle({ ...glass, filters: [] }, undefined);
    expect(plain.backdropFilter).toBeUndefined();
    expect(plain.WebkitBackdropFilter).toBeUndefined();
  });
});
