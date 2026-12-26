import { Effect, Redacted } from "effect";
import { readDesignWithComments } from "@draftroom/core";
import type { CollabServer } from "@draftroom/server";
import { readE2eText } from "./collab-fixture.ts";

/** Read the initial server admin credential string for Playwright collaboration tests. */
export function readAdminToken(server: CollabServer): string {
  const token = server.adminToken;

  if (token === null) throw new Error("Expected server admin token");

  return Redacted.value(token);
}

/** Read outgoing invitations written to the collaboration server's local mail sink. */
export function readSentInvites(server: CollabServer) {
  return Effect.runPromise(server.mailSender.readSent);
}

/** Read a saved `.draftroom` file, comments included. */
export async function readSavedDesign(path: string) {
  return await Effect.runPromise(readDesignWithComments(await readE2eText(path)));
}
