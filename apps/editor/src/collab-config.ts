import { Option, Redacted, Schema } from "effect";
import { RoomId } from "@draftroom/core";

const decodeRoomId = Schema.decodeUnknownOption(RoomId);

const hexColorPattern = /^#[0-9a-fA-F]{6}$/;

const peerPalette = [
  "#6346ed",
  "#e04f5f",
  "#0f9d7a",
  "#d97706",
  "#2563eb",
  "#c026d3",
  "#0891b2",
  "#ea580c",
] as const;

/** Parsed room connection parameters extracted from the URL fragment (never logged). */
export interface RoomConfig {
  readonly roomId: RoomId;
  readonly token: Redacted.Redacted;
  readonly wsUrl: string;
  readonly name: string;
  readonly color: string;
}

/** Deterministic accessible collaborator colour derived from a seed string. */
export function peerColorFor(seed: string): string {
  let hash = 0;

  for (const char of seed) {
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  }

  return peerPalette[hash % peerPalette.length] ?? "#6346ed";
}

function defaultWsUrl(): string {
  if (!("location" in globalThis)) return "ws://127.0.0.1:4176/ws";
  const protocol = location.protocol === "https:" ? "wss://" : "ws://";

  return protocol + location.host + "/ws";
}

/**
 * Parse a multiplayer room link from the URL fragment (`#room=<id>&token=<tok>&server=<ws>`).
 * Returns `null` when running standalone/offline without a room fragment.
 */
export function parseRoomFragment(hash: string, fallbackWsUrl?: string): RoomConfig | null {
  const trimmed = hash.startsWith("#") ? hash.slice(1) : hash;

  if (trimmed.length === 0) return null;
  const params = new URLSearchParams(trimmed);
  const rawRoom = params.get("room");
  const rawToken = params.get("token");

  if (rawRoom === null || rawToken === null || rawToken.trim().length === 0) return null;
  const roomId = decodeRoomId(rawRoom.trim());

  if (Option.isNone(roomId)) return null;

  const rawServer = params.get("server")?.trim();

  const wsUrl =
    rawServer !== undefined && rawServer.length > 0 ? rawServer : (fallbackWsUrl ?? defaultWsUrl());

  const rawName = params.get("name")?.trim();
  const name = rawName !== undefined && rawName.length > 0 ? rawName.slice(0, 80) : "Editor";
  const rawColor = params.get("color")?.trim();

  const color =
    rawColor !== undefined && hexColorPattern.test(rawColor) ? rawColor : peerColorFor(name);

  return {
    roomId: roomId.value,
    token: Redacted.make(rawToken.trim()),
    wsUrl,
    name,
    color,
  };
}

/**
 * Resolve the initial multiplayer room config for this browsing context.
 * Desktop tabs (`isDesktop === true`) stay strictly isolated from browser collaboration rooms and storage.
 */
export function resolveInitialRoomConfig(
  hash: string,
  isDesktop: boolean,
  fallbackWsUrl?: string,
): RoomConfig | null {
  if (isDesktop) return null;

  return parseRoomFragment(hash, fallbackWsUrl);
}
