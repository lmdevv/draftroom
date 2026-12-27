import { useContext, useState, type ReactElement } from "react";
import { ArrowDown, ArrowUp, Link2, Minus } from "lucide-react";
import {
  parseOpaqueCssColor,
  tokenValue,
  toSrgbHex,
  type ColorToken,
  type ColorTokenId,
} from "@draftroom/core";
import { NumberInput } from "./number-input.tsx";
import { ActiveMode } from "./token-controls.tsx";

/** RGB `#rrggbb` color split from its 0..100 opacity percentage. */
export type SplitShaderHex = {
  readonly rgb: string;
  readonly alphaPercent: number;
};

/** Parse an sRGB `#rrggbb` or `#rrggbbaa` hex string into RGB and 0..100 opacity percentage. */
export function splitShaderHex(hex: string): SplitShaderHex {
  const rgb = hex.slice(0, 7).toLowerCase();

  if (hex.length === 9) {
    const byte = Number.parseInt(hex.slice(7, 9), 16);

    if (Number.isFinite(byte)) {
      const percent = Math.round((byte / 255) * 1000) / 10;

      return { rgb, alphaPercent: percent };
    }
  }

  return { rgb, alphaPercent: 100 };
}

/** Combine a 6-digit `#rrggbb` hex and a 0..100 opacity percentage into `#rrggbb` or `#rrggbbaa`. */
export function joinShaderHex(rgb: string, alphaPercent: number): string {
  const cleanRgb = rgb.slice(0, 7).toLowerCase();
  const byte = Math.max(0, Math.min(255, Math.round((alphaPercent / 100) * 255)));

  if (byte >= 255) return cleanRgb;

  return cleanRgb + byte.toString(16).padStart(2, "0");
}

type Props = {
  readonly ariaLabel: string;
  readonly value: string | undefined;
  readonly boundTokenId?: ColorTokenId | undefined;
  readonly colorTokens: readonly ColorToken[];
  readonly onCommit: (hex: string) => void;
  /** Mixed colors keep their own hue, so the opacity comes without one. */
  readonly onCommitOpacity: (percent: number) => void;
  readonly onBindToken?: (tokenId: ColorTokenId | null, resolvedRgbHex?: string) => void;
  readonly onRemove?: () => void;
  readonly removeLabel?: string;
  readonly removeDisabled?: boolean;
  readonly onMoveUp?: () => void;
  readonly onMoveDown?: () => void;
  readonly moveUpLabel?: string;
  readonly moveDownLabel?: string;
  readonly moveUpDisabled?: boolean;
  readonly moveDownDisabled?: boolean;
};

/**
 * Single shader color row with swatch, uppercase hex input, alpha percentage,
 * color token link menu, optional reorder buttons, and optional remove button.
 */
export function ShaderColorRow({
  ariaLabel,
  value,
  boundTokenId,
  colorTokens,
  onCommit,
  onCommitOpacity,
  onBindToken,
  onRemove,
  removeLabel,
  removeDisabled = false,
  onMoveUp,
  onMoveDown,
  moveUpLabel,
  moveDownLabel,
  moveUpDisabled = false,
  moveDownDisabled = false,
}: Props): ReactElement {
  const mode = useContext(ActiveMode);
  const [tokenMenuOpen, setTokenMenuOpen] = useState(false);
  const [hexDraft, setHexDraft] = useState<string | null>(null);

  const parsed = value === undefined ? undefined : splitShaderHex(value);
  const rgb = parsed?.rgb ?? "#000000";
  const alphaPercent = parsed?.alphaPercent;
  const shownHex = parsed === undefined ? "" : parsed.rgb.slice(1).toUpperCase();

  const boundToken =
    boundTokenId === undefined ? undefined : colorTokens.find((token) => token.id === boundTokenId);

  function commitHexText(raw: string) {
    const trimmed = raw.trim();

    if (trimmed === "") return;
    const candidate = parseOpaqueCssColor(trimmed, { allowBareHex: true });

    if (candidate === undefined) return;
    const nextHex = joinShaderHex(toSrgbHex(candidate), alphaPercent ?? 100);

    if (nextHex.toLowerCase() !== value?.toLowerCase()) onCommit(nextHex);
  }

  return (
    <div className="shader-color-entry">
      <div className="shader-color-line">
        <div className="field shader-color-hex">
          <input
            type="color"
            aria-label={ariaLabel}
            title={value ?? "Mixed"}
            value={rgb}
            onChange={(event) => {
              const nextHex = joinShaderHex(event.currentTarget.value, alphaPercent ?? 100);
              onCommit(nextHex);
            }}
          />
          <input
            type="text"
            aria-label={ariaLabel + " hex"}
            spellCheck={false}
            placeholder={value === undefined ? "–" : undefined}
            title={boundToken !== undefined ? "Token: " + boundToken.name : (value ?? "Mixed")}
            value={hexDraft ?? shownHex}
            onChange={(event) => setHexDraft(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setHexDraft(null);
                event.currentTarget.blur();
              } else if (event.key === "Enter") {
                event.currentTarget.blur();
              }
            }}
            onBlur={(event) => {
              if (hexDraft !== null) {
                commitHexText(event.currentTarget.value);
                setHexDraft(null);
              }
            }}
          />
        </div>
        <div className="field shader-color-alpha">
          <NumberInput
            label={ariaLabel + " opacity"}
            value={alphaPercent}
            percentage
            min={0}
            max={100}
            decimals={1}
            onCommit={(nextAlpha) => {
              if (joinShaderHex(rgb, nextAlpha) !== value?.toLowerCase())
                onCommitOpacity(nextAlpha);
            }}
          />
          <span className="shader-unit">%</span>
        </div>
        {onBindToken !== undefined ? (
          <button
            type="button"
            className="fill-toggle shader-token-btn"
            aria-label={"Link " + ariaLabel.toLowerCase() + " to color token"}
            aria-expanded={tokenMenuOpen}
            aria-pressed={boundToken !== undefined}
            title={
              boundToken !== undefined
                ? "Linked to " + boundToken.name
                : colorTokens.length > 0
                  ? "Link color token"
                  : "No color tokens yet"
            }
            disabled={colorTokens.length === 0 && boundToken === undefined}
            onClick={() => setTokenMenuOpen((open) => !open)}
          >
            <Link2 aria-hidden="true" />
          </button>
        ) : null}
        {onMoveUp !== undefined ? (
          <button
            type="button"
            className="fill-toggle shader-color-icon-btn"
            title="Move color up"
            aria-label={moveUpLabel ?? "Move color up"}
            disabled={moveUpDisabled}
            onClick={onMoveUp}
          >
            <ArrowUp aria-hidden="true" />
          </button>
        ) : null}
        {onMoveDown !== undefined ? (
          <button
            type="button"
            className="fill-toggle shader-color-icon-btn"
            title="Move color down"
            aria-label={moveDownLabel ?? "Move color down"}
            disabled={moveDownDisabled}
            onClick={onMoveDown}
          >
            <ArrowDown aria-hidden="true" />
          </button>
        ) : null}
        {onRemove !== undefined ? (
          <button
            type="button"
            className="fill-toggle shader-color-icon-btn"
            title={removeLabel ?? "Remove color"}
            aria-label={removeLabel ?? "Remove color"}
            disabled={removeDisabled}
            onClick={onRemove}
          >
            <Minus aria-hidden="true" />
          </button>
        ) : null}
      </div>
      {boundToken !== undefined && !tokenMenuOpen ? (
        <div className="shader-token-badge">
          <span>{boundToken.name}</span>
          {onBindToken !== undefined ? (
            <button type="button" className="shader-token-detach" onClick={() => onBindToken(null)}>
              Detach
            </button>
          ) : null}
        </div>
      ) : null}
      {tokenMenuOpen && onBindToken !== undefined ? (
        <div className="shader-token-menu" role="menu" aria-label={ariaLabel + " tokens"}>
          {boundToken !== undefined ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onBindToken(null);
                setTokenMenuOpen(false);
              }}
            >
              Detach token
            </button>
          ) : null}
          {colorTokens.map((token) => {
            const resolved = toSrgbHex(tokenValue(token, mode?.id));

            return (
              <button
                key={token.id}
                type="button"
                role="menuitem"
                data-active={token.id === boundTokenId ? "true" : undefined}
                onClick={() => {
                  onBindToken(token.id, resolved);
                  setTokenMenuOpen(false);
                }}
              >
                <span className="shader-token-swatch" style={{ backgroundColor: resolved }} />
                <span>{token.name}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
