import { useState, type ReactElement } from "react";
import { ArrowDown, ArrowUp, Minus } from "lucide-react";
import {
  parseOpaqueCssColor,
  toSrgbHex,
  type ColorToken,
  type ColorTokenId,
  type DesignFile,
} from "@draftroom/core";
import { NumberInput } from "./number-input.tsx";
import { ColorSwatchButton } from "./color-panel.tsx";
import type { ColorPanelTarget, ColorPanelTokenTarget } from "./color-panel-target.ts";
import { ColorTokenControl } from "./color-token-control.tsx";
import { session } from "./session.ts";
import { joinShaderHex, splitShaderHex } from "./shader-hex.ts";

type Props = {
  readonly ariaLabel: string;
  /** What the color picker edits. */
  readonly target: ColorPanelTarget;
  readonly value: string | undefined;
  readonly boundTokenId?: ColorTokenId | undefined;
  readonly boundTokenMixed?: boolean;
  readonly colorTokens: readonly ColorToken[];
  readonly design?: DesignFile;
  readonly onCommit: (hex: string) => void;
  /** Mixed colors keep their own hue, so the opacity comes without one. */
  readonly onCommitOpacity: (percent: number) => void;
  readonly onBindToken?: (tokenId: ColorTokenId | null, resolvedRgbHex?: string) => void;
  readonly onCreateToken?: (id: ColorTokenId, name: string, rgb: string) => string | undefined;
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
 * color token link control, optional reorder buttons, and optional remove button.
 */
export function ShaderColorRow({
  ariaLabel,
  target,
  value,
  boundTokenId,
  boundTokenMixed = false,
  colorTokens,
  design,
  onCommit,
  onCommitOpacity,
  onBindToken,
  onCreateToken,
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
  const [hexDraft, setHexDraft] = useState<string | null>(null);

  const parsed = value === undefined ? undefined : splitShaderHex(value);
  const rgb = parsed?.rgb ?? "#000000";
  const alphaPercent = parsed?.alphaPercent;
  const shownHex = parsed === undefined ? "" : parsed.rgb.slice(1).toUpperCase();

  const boundToken =
    boundTokenId === undefined ? undefined : colorTokens.find((token) => token.id === boundTokenId);

  const tokenTarget: ColorPanelTokenTarget | undefined =
    onBindToken !== undefined
      ? {
          label: "Link " + ariaLabel.toLowerCase() + " to color token",
          binding: boundTokenId,
          mixed: boundTokenMixed,
          tokens: colorTokens,
          hexOnly: true,
          onSelect: (id, resolved) => onBindToken(id, resolved),
          onDetach: () => onBindToken(null),
          onCreate: (id, name) =>
            onCreateToken !== undefined
              ? onCreateToken(id, name, rgb)
              : session.colorToken({ kind: "define", id, name, value: rgb }),
        }
      : undefined;

  const panelTarget: ColorPanelTarget =
    tokenTarget === undefined ? target : { ...target, token: tokenTarget };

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
          <ColorSwatchButton ariaLabel={ariaLabel} title={value ?? "Mixed"} target={panelTarget} />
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
        {tokenTarget !== undefined ? (
          <ColorTokenControl
            {...tokenTarget}
            value={rgb}
            badgeClassName="shader-token-badge"
            {...(design !== undefined && { design })}
          />
        ) : null}
      </div>
    </div>
  );
}
