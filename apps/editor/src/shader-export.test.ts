import { parseSync } from "oxc-parser";
import { expect, it } from "vitest";
import {
  ColorTokenId,
  defaultShaderFill,
  LayerId,
  migrateLegacyShaderFill,
  newLayer,
  patchShaderFill,
  shaderDefinition,
  shaderKinds,
  withShaderColorToken,
  type LegacyShaderFill,
  type Sheet,
} from "@draftroom/core";
import { indexScene } from "./geometry.ts";
import { layerCss } from "./layer-css.ts";
import {
  formatShaderReactElement,
  shaderReactLink,
  shaderReactPackage,
  shaderReactProps,
} from "./shader-react.ts";
import { importShaderPaint, shaderDataUrl, shaderMetadata } from "./shader-render.ts";

const samplePng =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

it("emits valid @paper-design/shaders-react JSX and props for all 30 shader kinds", () => {
  for (const kind of shaderKinds) {
    const def = shaderDefinition(kind);
    const fill = defaultShaderFill(kind, def.image !== "none" ? { image: samplePng } : undefined);
    const link = shaderReactLink(fill);

    expect(link).toEqual({
      importPath: shaderReactPackage,
      exportName: def.componentName,
      isDefault: false,
    });

    const props = shaderReactProps(fill);
    const propMap = new Map(props.map((entry) => [entry.name, entry.value]));

    for (const param of def.params) {
      expect(propMap.get(param.key)).toEqual(fill.params[param.key]);
    }

    if (def.colors !== undefined) {
      expect(propMap.get("colors")).toEqual(fill.colors);
    }

    if (def.image !== "none") {
      expect(propMap.get("image")).toBe(samplePng);
    }

    if (def.animated) {
      expect(propMap.get("speed")).toBe(fill.speed);
    }

    const jsx = formatShaderReactElement(link.exportName, {
      fill,
      opacity: 0.8,
      radius: "inherit",
    });

    const moduleSource =
      "import { " +
      link.exportName +
      ' } from "' +
      link.importPath +
      '";\nexport default function Demo() { return ' +
      jsx +
      "; }\n";

    const parsed = parseSync("demo.tsx", moduleSource);
    expect(parsed.errors).toEqual([]);
  }
});

it("maps paused animated shaders to speed=0 and preserves transform props in live React export", () => {
  const base = defaultShaderFill("mesh-gradient");

  const configured = patchShaderFill(base, {
    params: { distortion: 0.45, swirl: 0.7 },
    colors: ["#112233", "#445566"],
    speed: 1.5,
    paused: true,
    frame: 420,
    scale: 1.4,
    rotation: 30,
    offsetX: -0.25,
    offsetY: 0.5,
    fit: "cover",
  });

  expect(configured).toBeDefined();

  if (configured === undefined) return;

  const props = new Map(shaderReactProps(configured).map((entry) => [entry.name, entry.value]));
  expect(props.get("speed")).toBe(0);
  expect(props.get("frame")).toBe(420);
  expect(props.get("distortion")).toBe(0.45);
  expect(props.get("swirl")).toBe(0.7);
  expect(props.get("colors")).toEqual(["#112233", "#445566"]);
  expect(props.get("scale")).toBe(1.4);
  expect(props.get("rotation")).toBe(30);
  expect(props.get("offsetX")).toBe(-0.25);
  expect(props.get("offsetY")).toBe(0.5);
  expect(props.get("fit")).toBe("cover");

  const element = formatShaderReactElement("MeshGradient", {
    fill: configured,
    opacity: 0.75,
    radius: "6px",
  });

  expect(element).toContain("speed={0}");
  expect(element).toContain('"opacity":0.75');
  expect(element).toContain('"borderRadius":"6px"');
});

it("emits deterministic CSS fallback and metadata comment for shader layers", () => {
  const fill = defaultShaderFill("fluted-glass", { image: samplePng });

  const layer = {
    ...newLayer(LayerId.make("glass"), "Rectangle", { x: 0, y: 0, width: 200, height: 120 }),
    name: "Glass Card",
    fill,
    fillOpacity: 0.9,
    radius: 16,
  };

  const sheet: Sheet = { version: 1, name: "Export", layers: [layer] };
  const rule = layerCss(indexScene(sheet), layer);

  expect(rule).toContain("/* draftroom-shader: ");
  expect(rule).toContain('"kind":"fluted-glass"');
  expect(rule).toContain('"opacity":0.9');
  expect(rule).toContain('background-image: url("data:image/png;base64,iVBORw0KGgo');
  expect(rule).toContain("border-radius: 16px;");
});

it("round-trips modern and legacy shader HTML metadata", () => {
  const modern = patchShaderFill(defaultShaderFill("halftone-dots", { image: samplePng }), {
    params: { radius: 1.4, inverted: true },
    scale: 1.25,
    rotation: 15,
  });

  expect(modern).toBeDefined();

  if (modern === undefined) return;

  const dataUrl = shaderDataUrl(modern, 64, 48, 0.85);

  const modernStub = {
    getAttribute: (name: string) =>
      name === "data-draftroom-shader" ? shaderMetadata(modern, 0.85) : null,
    style: { backgroundImage: 'url("' + dataUrl + '")' },
  };

  const importedModern = importShaderPaint(modernStub);
  expect(importedModern).toEqual({ fill: modern, opacity: 0.85 });

  const legacy: LegacyShaderFill = {
    kind: "mesh",
    colors: ["#6346ed", "#f472b6", "#38bdf8"],
    scale: 1.5,
    intensity: 0.8,
    seed: 12,
    speed: 0.75,
    paused: true,
  };

  const legacyStub = {
    getAttribute: (name: string) =>
      name === "data-draftroom-shader" ? JSON.stringify({ ...legacy, opacity: 0.7 }) : null,
    style: { backgroundImage: 'url("' + dataUrl + '")' },
  };

  const importedLegacy = importShaderPaint(legacyStub);
  expect(importedLegacy).toEqual({ fill: migrateLegacyShaderFill(legacy), opacity: 0.7 });

  // Old exported HTML without sizing fields preserves old implicit defaults on re-import.
  const paperDef = defaultShaderFill("paper-texture");

  const {
    scale: _s,
    rotation: _r,
    offsetX: _ox,
    offsetY: _oy,
    fit: _f,
    ...oldHtmlPaper
  } = paperDef;

  const oldHtmlStub = {
    getAttribute: (name: string) =>
      name === "data-draftroom-shader" ? JSON.stringify({ ...oldHtmlPaper, opacity: 1 }) : null,
    style: { backgroundImage: 'url("' + dataUrl + '")' },
  };

  const importedOldHtml = importShaderPaint(oldHtmlStub);
  expect(importedOldHtml?.fill.scale).toBe(1);
  expect(importedOldHtml?.fill.fit).toBe("cover");

  // React JSX export emits explicit sizing props when an unmigrated old fill differs from new defaults.
  const oldProps = new Map(
    shaderReactProps(oldHtmlPaper).map((entry) => [entry.name, entry.value]),
  );

  expect(oldProps.get("scale")).toBe(1);
  expect(oldProps.get("fit")).toBe("cover");
});

it("keeps shader color links in the settings of copied code and names them in live code", () => {
  const ink = ColorTokenId.make("ink");
  const plain = defaultShaderFill("mesh-gradient");
  const linked = withShaderColorToken(plain, "colors.0", ink);

  const pasted = importShaderPaint({
    getAttribute: (name) => (name === "data-draftroom-shader" ? shaderMetadata(linked) : null),
    style: { backgroundImage: 'url("' + samplePng + '")' },
  });

  expect(pasted?.fill.colorTokens).toEqual({ "colors.0": ink });

  // The live component takes plain colors, so the code says which ones followed a token.
  const live = (fill: typeof plain) =>
    formatShaderReactElement("MeshGradient", { fill, opacity: 1, radius: "0px" });

  expect(live(linked)).toContain("follow color tokens in Draftroom, but not here: colors.0 */}");
  expect(live(plain)).not.toContain("{/*");
  const code = "export default () => <div>" + live(linked) + "</div>;";
  expect(parseSync("live.tsx", code).errors).toEqual([]);
});
