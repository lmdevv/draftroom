import { randomBytes } from "node:crypto";
import { Redacted } from "effect";
import type { MemberId, RoomId } from "@draftroom/core";
import { hashSecretToken } from "./access.ts";

const CODE_TTL_MS = 10 * 60 * 1000;

type SignInCode = {
  readonly memberId: MemberId;
  readonly sessionToken: Redacted.Redacted;
  readonly roomId: RoomId;
  readonly expiresAt: number;
};

/** What a member proves by entering a sign-in code. */
type SignInGrant = Pick<SignInCode, "sessionToken" | "roomId">;

/** One-use codes that carry a member's editor session to the agent sign-in page. */
export interface SignInCodes {
  readonly issue: (grant: {
    readonly memberId: MemberId;
    readonly sessionToken: Redacted.Redacted;
    readonly roomId: RoomId;
  }) => { readonly code: Redacted.Redacted; readonly expiresAt: number };
  readonly redeem: (code: Redacted.Redacted) => SignInGrant | undefined;
}

/** Codes live in memory only: a restart cancels them, and members ask for another. */
export function makeSignInCodes(now: () => number): SignInCodes {
  const codes = new Map<string, SignInCode>();

  return {
    issue: (grant) => {
      const ts = now();

      // Each member has at most one live code, which also bounds the map.
      for (const [hash, entry] of codes) {
        if (entry.expiresAt <= ts || entry.memberId === grant.memberId) codes.delete(hash);
      }

      const code = Redacted.make(randomBytes(18).toString("base64url"));
      const expiresAt = ts + CODE_TTL_MS;
      codes.set(hashSecretToken(code), { ...grant, expiresAt });

      return { code, expiresAt };
    },
    redeem: (code) => {
      const hash = hashSecretToken(code);
      const entry = codes.get(hash);

      if (entry === undefined) return undefined;
      codes.delete(hash);

      return entry.expiresAt > now()
        ? { sessionToken: entry.sessionToken, roomId: entry.roomId }
        : undefined;
    },
  };
}
