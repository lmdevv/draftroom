import {
  ComponentId,
  defaultShaderFill,
  LayerId,
  newLayer,
  PageId,
  type Layer,
} from "@draftroom/core";
import { expect, test } from "@playwright/test";
import { Schema } from "effect";
import { enable, inOrder, invoke, openDesign } from "./mcp-client.ts";
import { typecheckModules } from "./typecheck-modules.ts";

function id(value: string) {
  return LayerId.make(value);
}

const component = Schema.decodeUnknownSync(
  Schema.Struct({ componentName: Schema.String, jsx: Schema.NonEmptyString }),
);

function main(name: string, y: number, extra: Partial<Layer> = {}): Layer {
  return {
    ...newLayer(id(name), "Frame", { x: 0, y, width: 200, height: 80 }),
    name,
    componentId: ComponentId.make(name),
    ...extra,
  };
}

test("exported component modules type check when names collide", async ({ page }, info) => {
  const linked = ["Button", "CardProps", "React"].map((exportName, index) =>
    main("linked-" + exportName, 1000 + index * 100, {
      componentLink: { importPath: "./linked", exportName },
    }),
  );

  const text: Layer = {
    ...newLayer(id("lines"), "Text", { x: 0, y: 0, width: 150, height: 70 }, id("Lines")),
    text: "line\n",
  };

  const mains = [
    main("Button", 0),
    main("Card", 100),
    main("React", 200),
    main("Mesh Gradient", 300, { fill: defaultShaderFill("mesh-gradient") }),
    main("Lines", 400),
  ];

  await openDesign(page, {
    version: 2,
    name: "Modules",
    activePageId: PageId.make("main"),
    pages: [{ id: PageId.make("main"), name: "Main", layers: [...mains, text, ...linked] }],
  });
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");

    await invoke(client, "write_jsx", {
      targetNodeId: "Card",
      mode: "insert-children",
      jsx: '<div><x-draftroom-instance component-id="linked-CardProps" /><x-draftroom-instance component-id="linked-React" /></div>',
    });
    await invoke(client, "write_jsx", {
      targetNodeId: "Button",
      mode: "insert-children",
      jsx: '<x-draftroom-instance component-id="linked-Button" />',
    });

    const variants = mains.flatMap(({ name }) =>
      ["inline", "tailwind"].flatMap((styles) =>
        [false, true].map((liveShaders) => ({ nodeId: name, styles, liveShaders })),
      ),
    );

    const modules = new Map<string, string>();

    await inOrder(variants, async (variant) => {
      const { jsx } = component(await invoke(client, "export_jsx_component", variant));

      modules.set(
        [
          variant.nodeId.replace(" ", ""),
          variant.styles,
          variant.liveShaders ? "live" : "still",
        ].join("-"),
        jsx,
      );
    });

    expect(modules.get("Button-inline-still")).toContain(
      'import { Button as Button2 } from "./linked";',
    );
    expect(modules.get("Card-tailwind-still")).toContain("CardProps as CardProps2");
    expect(modules.get("MeshGradient-inline-live")).toContain("MeshGradient as MeshGradient2");

    // The blank last line needs both the attribute and the rule that gives it height.
    for (const styles of ["inline", "tailwind"]) {
      const lines = modules.get("Lines-" + styles + "-still");
      expect(lines).toMatch(/<span data-final-line/);
      expect(lines).toContain("[data-final-line]");
    }

    expect(await typecheckModules(info.outputPath(), modules)).toBe("");
  } finally {
    await client.close();
  }
});
