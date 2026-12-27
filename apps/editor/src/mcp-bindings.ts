import {
  layerModes,
  numberProperties,
  themeTokenValue,
  tokenBindingProperties,
  tokenValue,
  type ColorToken,
  type DesignFile,
  type Layer,
  type ModeValue,
  type NumberProperty,
  type NumberVariable,
  type ThemeModeId,
  type ThemeToken,
  type TokenBindingProperty,
  type TypographyToken,
} from "@draftroom/core";

type Binding<
  Kind extends string,
  Token extends ColorToken | NumberVariable | TypographyToken | ThemeToken,
> = Pick<Token, "id" | "name" | "value"> & {
  readonly kind: Kind;
  readonly alias: Token["id"] | null;
};

type Bindings = {
  fill?: Binding<"color", ColorToken>;
  typography?: Binding<"typography", TypographyToken>;
} & Partial<
  Record<
    NumberProperty | TokenBindingProperty,
    Binding<"number", NumberVariable> | Binding<ThemeToken["kind"], ThemeToken>
  >
>;

function describe<const Kind extends string, Id extends string, Value>(
  kind: Kind,
  token: ModeValue<Value> & { readonly id: Id; readonly name: string; readonly alias?: Id },
  mode: ThemeModeId | null,
) {
  return {
    kind,
    id: token.id,
    name: token.name,
    alias: token.alias ?? null,
    value: tokenValue(token, mode),
  };
}

function describeThemeToken(
  token: ThemeToken,
  mode: ThemeModeId | null,
): Binding<ThemeToken["kind"], ThemeToken> {
  return {
    kind: token.kind,
    id: token.id,
    name: token.name,
    alias: token.alias ?? null,
    value: themeTokenValue(token, mode),
  };
}

export function tokenLists(design: DesignFile) {
  return {
    colorTokens: design.colorTokens ?? [],
    themeTokens: design.themeTokens ?? [],
    numberVariables: design.numberVariables ?? [],
    typographyTokens: design.typographyTokens ?? [],
  };
}

/** Resolve a validated file once per full inspection. Layer IDs are unique across pages. */
export function bindingReader(file: DesignFile) {
  const colors = new Map(file.colorTokens?.map((token) => [token.id, token]));
  const typography = new Map(file.typographyTokens?.map((token) => [token.id, token]));
  const numbers = new Map(file.numberVariables?.map((token) => [token.id, token]));
  const typed = new Map(file.themeTokens?.map((token) => [token.id, token]));

  const modes = layerModes(
    file.pages.flatMap((page) => page.layers),
    file.themeMode,
  );

  return (layer: Layer) => {
    const effectiveModeId = modes.get(layer.id) ?? null;
    const bindings: Bindings = {};
    const fill = layer.fillToken === undefined ? undefined : colors.get(layer.fillToken);

    const type =
      layer.typographyToken === undefined ? undefined : typography.get(layer.typographyToken);

    if (fill) bindings.fill = describe("color", fill, effectiveModeId);

    if (type) bindings.typography = describe("typography", type, effectiveModeId);

    if (layer.numberBindings) {
      for (const property of numberProperties) {
        const id = layer.numberBindings[property];

        if (id === undefined) continue;
        const token = numbers.get(id);

        if (token) bindings[property] = describe("number", token, effectiveModeId);
      }
    }

    if (layer.tokenBindings) {
      for (const property of tokenBindingProperties) {
        const id = layer.tokenBindings[property];

        if (id === undefined) continue;
        const token = typed.get(id);

        if (token) bindings[property] = describeThemeToken(token, effectiveModeId);
      }
    }

    return { effectiveModeId, bindings };
  };
}
