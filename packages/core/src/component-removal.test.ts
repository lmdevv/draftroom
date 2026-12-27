import { assert, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  activePage,
  apply,
  changeComponent,
  changePage,
  fromSheet,
  isDesign,
  LayerId,
  newLayer,
  PageId,
  readDesign,
  withSheet,
  writeDesign,
  type Command,
  type DesignFile,
  type Layer,
} from "./index.ts";

const card = LayerId.make("card");

const title = LayerId.make("title");

const chip = LayerId.make("chip");

const word = LayerId.make("word");

/** The instance of the chip inside the card. */
const nested = LayerId.make("nested");

/** The word inside that instance, which is also its slot in every instance of the card. */
const nestedWord = LayerId.make("nested/word");

const hover = LayerId.make("hover");

const plain = LayerId.make("plain");

const other = LayerId.make("other");

const hovered = LayerId.make("hovered");

const home = PageId.make("canvas");

const away = PageId.make("away");

function layer(id: LayerId, kind: Layer["kind"], parent: LayerId | null, x = 0): Layer {
  return { ...newLayer(id, kind, { x, y: 0, width: 200, height: 100 }, parent), name: id };
}

function find(file: DesignFile, id: LayerId): Layer {
  const found = file.pages.flatMap((page) => page.layers).find((item) => item.id === id);
  assert.isDefined(found, id);

  return found;
}

/** The layer that fills a slot of an instance. */
function slotOf(file: DesignFile, instance: LayerId, slot: LayerId): Layer {
  return find(file, LayerId.make(instance + "/" + slot));
}

function edit(file: DesignFile, command: Command): DesignFile {
  return withSheet(
    file,
    apply({ version: 1, name: file.name, layers: activePage(file).layers }, command),
  );
}

function change(file: DesignFile, id: LayerId, patch: Partial<Layer>): DesignFile {
  return edit(file, { kind: "change", edits: new Map([[id, patch]]) });
}

/** A card with a chip inside, a Hover variant of the card, and instances of both on another page. */
const start = Effect.gen(function* () {
  let file = fromSheet({
    version: 1,
    name: "Cards",
    layers: [
      layer(card, "Frame", null),
      { ...layer(title, "Text", card), text: "Title" },
      layer(chip, "Frame", null, 300),
      { ...layer(word, "Text", chip), text: "Chip" },
    ],
  });

  file = yield* changeComponent(file, { kind: "promote", id: card });
  file = yield* changeComponent(file, { kind: "promote", id: chip });
  file = yield* changeComponent(file, {
    kind: "instantiate",
    id: nested,
    source: chip,
    parent: card,
    x: 10,
    y: 40,
  });
  file = yield* changeComponent(file, {
    kind: "variant",
    id: hover,
    source: card,
    axis: "State",
    option: "Hover",
    defaultValue: "Default",
  });
  file = changePage(file, { kind: "add", id: away, name: "Away" });

  for (const [id, source] of [
    [plain, card],
    [other, card],
    [hovered, hover],
  ] as const)
    file = yield* changeComponent(file, {
      kind: "instantiate",
      id,
      source,
      parent: null,
      x: 0,
      y: 0,
    });

  file = yield* changeComponent(file, {
    kind: "override",
    id: hovered,
    slot: nestedWord,
    value: { text: "Typed by hand" },
  });

  return changePage(file, { kind: "select", id: home });
});

const removals: readonly (readonly [
  string,
  (file: DesignFile) => ReturnType<typeof changeComponent>,
])[] = [
  ["its component is deleted", (file) => changeComponent(file, { kind: "demote", id: chip })],
  [
    "its main frame is deleted",
    (file) => Effect.succeed(edit(file, { kind: "remove", ids: new Set([chip]) })),
  ],
  [
    "it is detached in the variant",
    (file) => changeComponent(file, { kind: "detach", id: LayerId.make("hover/nested") }),
  ],
];

for (const [name, remove] of removals)
  it.effect("keeps text typed inside a nested component of a variant when " + name, () =>
    Effect.gen(function* () {
      const removed = yield* remove(yield* start);
      assert.isTrue(isDesign(removed));
      assert.isUndefined(find(removed, LayerId.make("hover/nested")).instanceOf);
      assert.isDefined(find(removed, hovered).instanceOf);
      assert.equal(slotOf(removed, hovered, nestedWord).text, "Typed by hand");

      const reopened = yield* readDesign(yield* writeDesign(removed));
      assert.deepEqual(reopened, removed);

      // The instance still follows the variant everywhere else.
      const styled = change(reopened, LayerId.make("hover/nested/word"), {
        text: "Variant",
        opacity: 0.5,
      });

      assert.equal(slotOf(styled, hovered, nestedWord).text, "Typed by hand");
      assert.equal(slotOf(styled, hovered, nestedWord).opacity, 0.5);
    }),
  );

it.effect("deletes a component and the component nested in it together", () =>
  Effect.gen(function* () {
    const removed = edit(yield* start, { kind: "remove", ids: new Set([card, chip]) });
    assert.isTrue(isDesign(removed));
    assert.isFalse(activePage(removed).layers.some((item) => item.id === chip));

    for (const item of removed.pages.flatMap((page) => page.layers)) {
      assert.isUndefined(item.instanceOf);
      assert.isUndefined(item.variantOf);
      assert.isUndefined(item.slotId);
    }

    assert.equal(slotOf(removed, hovered, nestedWord).text, "Typed by hand");
  }),
);

it.effect("keeps overrides of a frame in a variant that was a component for a while", () =>
  Effect.gen(function* () {
    const box = LayerId.make("box");
    const copy = LayerId.make("hover/box");

    const base = fromSheet({
      version: 1,
      name: "Box",
      layers: [layer(card, "Frame", null), layer(box, "Frame", card)],
    });

    let file = yield* changeComponent(base, { kind: "promote", id: card });
    file = yield* changeComponent(file, {
      kind: "variant",
      id: hover,
      source: card,
      axis: "State",
      option: "Hover",
      defaultValue: "Default",
    });
    file = yield* changeComponent(file, {
      kind: "instantiate",
      id: hovered,
      source: hover,
      parent: null,
      x: 0,
      y: 0,
    });
    file = yield* changeComponent(file, {
      kind: "override",
      id: hovered,
      slot: box,
      value: { opacity: 0.3 },
    });
    file = yield* changeComponent(file, { kind: "promote", id: copy });
    file = yield* changeComponent(file, { kind: "demote", id: copy });
    assert.equal(slotOf(file, hovered, box).opacity, 0.3);
  }),
);
