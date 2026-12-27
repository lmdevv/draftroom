import { useContext, useState } from "react";
import {
  themeTokenValue,
  tokenBindingKind,
  type LayerId,
  type ThemeModeId,
  type ThemeToken,
  type ThemeTokenId,
  type TokenBindingProperty,
} from "@draftroom/core";
import { fontFamilyLabel } from "./font-menu-model.ts";
import { SelectField } from "./inspector-fields.tsx";
import { session } from "./session.ts";
import { ActiveMode } from "./token-controls.tsx";

/** Concise human-readable token value shown inside binding dropdowns and the Theme panel. */
export function formatThemeTokenDisplay(token: ThemeToken, modeId?: ThemeModeId | null): string {
  const value = themeTokenValue(token, modeId);

  switch (token.kind) {
    case "opacity":
      return String(Number(Number(value).toFixed(2))) + "%";
    case "radius":
    case "spacing":
    case "container":
    case "breakpoint":
    case "fontSize":
      return String(Number(Number(value).toFixed(2))) + " px";
    case "fontWeight":
      return String(value);
    case "fontFamily":
      return fontFamilyLabel(
        token.overrides?.find((entry) => entry.modeId === modeId)?.value ?? token.value,
      );
    case "lineHeight":
    case "letterSpacing":
      return String(value);
  }

  return token satisfies never;
}

/** Compact inspector selector for binding one layer property to a matching typed theme token. */
export function TokenBindingSelect({
  layerId,
  property,
  label,
  binding,
  tokens,
}: {
  readonly layerId: LayerId;
  readonly property: TokenBindingProperty;
  readonly label: string;
  readonly binding: ThemeTokenId | undefined;
  readonly tokens: readonly ThemeToken[] | undefined;
}) {
  const mode = useContext(ActiveMode);
  const [error, setError] = useState<string>();
  const requiredKind = tokenBindingKind[property];
  const matching = (tokens ?? []).filter((token) => token.kind === requiredKind);

  if (matching.length === 0 && binding === undefined) return null;

  return (
    <div className="token-binding-field">
      <SelectField<ThemeTokenId | "">
        label={label}
        value={binding ?? ""}
        options={[
          { value: "", label: binding !== undefined ? "Detach" : "None" },
          ...matching.map((token) => ({
            value: token.id,
            label: token.name + " · " + formatThemeTokenDisplay(token, mode?.id),
          })),
        ]}
        onChange={(next) => {
          setError(undefined);

          const problem = session.themeToken(
            next === ""
              ? { kind: "detach", layerId, property }
              : { kind: "bind", id: next, layerId, property },
          );

          if (problem !== undefined) setError(problem);
        }}
      />
      {error !== undefined ? <p role="alert">{error}</p> : null}
    </div>
  );
}
