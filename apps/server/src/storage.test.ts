import { expect, it } from "vitest";
import { Effect } from "effect";
import {
  applyPatch,
  changeNumberVariable,
  changeThemeToken,
  changeTypographyToken,
  ClientId,
  designToReplica,
  diffReplica,
  fromSheet,
  isDesign,
  LayerId,
  newLayer,
  normalizeReplica,
  NumberVariableId,
  OperationSeq,
  RoomId,
  ServerSeq,
  ThemeTokenId,
  typographyOf,
  TypographyTokenId,
} from "@draftroom/core";
import { openRoomStore } from "./storage.ts";
import { createTempDb } from "./temp-db.ts";

const box = LayerId.make("box");

const title = LayerId.make("title");

const size = { x: 0, y: 0, width: 120, height: 80 };

const start = Effect.gen(function* () {
  let file = fromSheet({
    version: 1,
    name: "Room",
    layers: [newLayer(box, "Rectangle", size), newLayer(title, "Text", size)],
  });

  for (const [tokenKind, name] of [
    ["fontSize", "large"],
    ["radius", "round"],
    ["container", "narrow"],
  ] as const)
    file = yield* changeThemeToken(file, {
      kind: "define",
      tokenKind,
      id: ThemeTokenId.make(name),
      name,
      value: 40,
    });

  file = yield* changeNumberVariable(file, { kind: "define", id: nine, name: "nine", value: 9 });

  return yield* changeTypographyToken(file, {
    kind: "define",
    id: body,
    name: "Body",
    value: { fontSize: 14, typography: typographyOf({ bold: false }) },
  });
});

const nine = NumberVariableId.make("nine");

const body = TypographyTokenId.make("body");

/** Two people link the same property at once, each through another kind of token. */
const pairs = start.pipe(
  Effect.flatMap((file) => {
    const typed = (name: string, layerId: LayerId, property: "fontSize" | "radius" | "width") =>
      changeThemeToken(file, { kind: "bind", id: ThemeTokenId.make(name), layerId, property });

    const number = (property: "radius" | "width") =>
      changeNumberVariable(file, { kind: "bind", id: nine, layerId: box, property });

    return Effect.all([
      Effect.all([
        changeTypographyToken(file, { kind: "bind", id: body, layerId: title }),
        typed("large", title, "fontSize"),
      ]),
      Effect.all([number("radius"), typed("round", box, "radius")]),
      Effect.all([number("width"), typed("narrow", box, "width")]),
    ]).pipe(Effect.map((edits) => ({ file, edits })));
  }),
);

it("a room accepts both people's links to one property, in either order", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { file, edits } = yield* pairs;
      const tmp = yield* Effect.promise(() => createTempDb());
      const store = openRoomStore({ dbPath: tmp.dbPath });
      const base = designToReplica(file);
      let room = 0;

      for (const pair of edits) {
        for (const order of [pair, pair.toReversed()]) {
          room += 1;
          const id = RoomId.make("links-room-number-" + String(room));
          yield* store.createRoom(id, file);
          let replica = base;

          for (const [index, design] of order.entries()) {
            const patch = diffReplica(base, design, {
              clientId: ClientId.make(String(index).repeat(8)),
              seq: OperationSeq.make(1),
            });

            yield* store.commitPatch(id, patch);
            replica = applyPatch(replica, patch, ServerSeq.make(index + 1));
          }

          expect(isDesign(normalizeReplica(replica))).toBe(true);
        }
      }

      store.close();
    }),
  );
});
