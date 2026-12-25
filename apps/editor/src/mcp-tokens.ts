import { Effect } from "effect";
import {
  changeColorToken,
  changeNumberVariable,
  changeTypographyToken,
  ColorTokenId,
  NumberVariableId,
  TypographyTokenId,
  type DesignFile,
  type TokenCommand,
  type ThemeModeId,
} from "@draftroom/core";
import { editable, pageSheet, reject } from "./mcp-pages.ts";
import type { EditCall } from "./mcp-protocol.ts";

type TokenCall = Extract<EditCall, { name: "create_tokens" | "set_tokens" }>;

type Definition<Id, Value> = {
  readonly id: Id;
  readonly name: string;
  readonly value: Value;
  readonly alias?: Id;
};

type Change<Id, Value> =
  | { readonly name: string; readonly value: Value }
  | { readonly id: Id; readonly delete: true }
  | { readonly id: Id; readonly name: string }
  | {
      readonly id: Id;
      readonly name?: string;
      readonly value: Value;
      readonly modeId?: ThemeModeId;
    };

function command<Id extends string, Value>(
  change: Change<Id, Value>,
  items: readonly Definition<Id, Value>[] | undefined,
  fresh: () => Id,
): Effect.Effect<
  Extract<TokenCommand<Id, Value>, { kind: "define" | "edit" | "alias" | "delete" }>,
  ReturnType<typeof reject>
> {
  if (!("id" in change))
    return Effect.succeed({ kind: "define", id: fresh(), name: change.name, value: change.value });
  const { id } = change;

  if ("delete" in change) return Effect.succeed({ kind: "delete", id });
  const current = items?.find((item) => item.id === id);

  if (!current) return Effect.fail(reject("Token not found."));

  if (!("value" in change))
    return Effect.succeed({ kind: "alias", id, name: change.name, target: current.alias ?? null });

  const edit = {
    kind: "edit",
    id,
    name: change.name ?? current.name,
    value: change.value,
  } as const;

  return Effect.succeed(change.modeId === undefined ? edit : { ...edit, modeId: change.modeId });
}

type ChangeRequest =
  | Extract<TokenCall, { name: "create_tokens" }>["arguments"]["tokens"][number]
  | Extract<TokenCall, { name: "set_tokens" }>["arguments"]["updates"][number];

const applyChange = Effect.fn("mcp.applyToken")(function* (
  file: DesignFile,
  change: ChangeRequest,
) {
  if (change.kind === "color")
    return yield* changeColorToken(
      file,
      yield* command(change, file.colorTokens, () => ColorTokenId.make(crypto.randomUUID())),
    );

  if (change.kind === "number")
    return yield* changeNumberVariable(
      file,
      yield* command(change, file.numberVariables, () =>
        NumberVariableId.make(crypto.randomUUID()),
      ),
    );

  return yield* changeTypographyToken(
    file,
    yield* command(change, file.typographyTokens, () =>
      TypographyTokenId.make(crypto.randomUUID()),
    ),
  );
});

/** File-wide propagation can reach protected descendants even through an alias on a different page. */
export const planTokens = Effect.fn("mcp.planTokens")(function* (
  file: DesignFile,
  call: TokenCall,
) {
  const changes = call.name === "create_tokens" ? call.arguments.tokens : call.arguments.updates;
  const seen = new Set<string>();
  let design = file;

  for (const change of changes) {
    if ("id" in change) {
      const key = change.kind + ":" + change.id;

      if (seen.has(key)) return yield* reject("Update a token only once per batch.");
      seen.add(key);
    }

    design = yield* applyChange(design, change).pipe(
      Effect.mapError(({ reason }) => reject(reason)),
    );
  }

  for (const [index, page] of file.pages.entries()) {
    const after = design.pages[index];

    if (after === page) continue;
    const lookup = editable(pageSheet(file, page));

    for (const [offset, layer] of page.layers.entries())
      if (layer !== after?.layers[offset]) yield* lookup(layer.id);
  }

  return { kind: "tokens", design } as const;
});
