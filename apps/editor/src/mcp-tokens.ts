import { Effect } from "effect";
import {
  changeColorToken,
  changeNumberVariable,
  changeThemeToken,
  changeTypographyToken,
  ColorTokenId,
  NumberVariableId,
  ThemeTokenId,
  TypographyTokenId,
  type DesignFile,
  type ThemeTokenCommand,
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

function defineThemeTokenCommand(
  change: Extract<
    Extract<TokenCall, { name: "create_tokens" }>["arguments"]["tokens"][number],
    { kind: Exclude<ChangeRequest["kind"], "color" | "number" | "typography"> }
  >,
): ThemeTokenCommand {
  const id = ThemeTokenId.make(crypto.randomUUID());

  switch (change.kind) {
    case "opacity":
      return { kind: "define", tokenKind: "opacity", id, name: change.name, value: change.value };
    case "radius":
      return { kind: "define", tokenKind: "radius", id, name: change.name, value: change.value };
    case "spacing":
      return { kind: "define", tokenKind: "spacing", id, name: change.name, value: change.value };
    case "container":
      return {
        kind: "define",
        tokenKind: "container",
        id,
        name: change.name,
        value: change.value,
      };
    case "breakpoint":
      return {
        kind: "define",
        tokenKind: "breakpoint",
        id,
        name: change.name,
        value: change.value,
      };
    case "fontFamily":
      return {
        kind: "define",
        tokenKind: "fontFamily",
        id,
        name: change.name,
        value: change.value,
      };
    case "fontWeight":
      return {
        kind: "define",
        tokenKind: "fontWeight",
        id,
        name: change.name,
        value: change.value,
      };
    case "fontSize":
      return {
        kind: "define",
        tokenKind: "fontSize",
        id,
        name: change.name,
        value: change.value,
      };
    case "lineHeight":
      return {
        kind: "define",
        tokenKind: "lineHeight",
        id,
        name: change.name,
        value: change.value,
      };
    case "letterSpacing":
      return {
        kind: "define",
        tokenKind: "letterSpacing",
        id,
        name: change.name,
        value: change.value,
      };
  }

  return change satisfies never;
}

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

  if (change.kind === "typography")
    return yield* changeTypographyToken(
      file,
      yield* command(change, file.typographyTokens, () =>
        TypographyTokenId.make(crypto.randomUUID()),
      ),
    );

  if (!("id" in change)) {
    return yield* changeThemeToken(file, defineThemeTokenCommand(change));
  }

  const current = file.themeTokens?.find(
    (item) => item.id === change.id && item.kind === change.kind,
  );

  if ("delete" in change) {
    if (!current) return yield* reject("Token not found.");

    return yield* changeThemeToken(file, { kind: "delete", id: change.id });
  }

  if (!current) return yield* reject("Token not found.");

  if (!("value" in change)) {
    return yield* changeThemeToken(file, {
      kind: "alias",
      id: change.id,
      name: change.name,
      target: current.alias ?? null,
    });
  }

  return yield* changeThemeToken(file, {
    kind: "edit",
    id: change.id,
    name: change.name ?? current.name,
    value: change.value,
    ...(change.modeId !== undefined && { modeId: change.modeId }),
  });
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
