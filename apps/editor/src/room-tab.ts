import { ClientId } from "@draftroom/core";
import type {
  LegacyRoom,
  RoomDatabase,
  ServerRoom,
  TabLockProvider,
  TabQueue,
} from "./room-database.ts";

/** Unsent edits of an earlier version, which did not save the server they were made on. */
export type UnclaimedEdits<Room, Edit> = {
  readonly room: Room | null;
  readonly edits: readonly Edit[];
  /** Delete them, once they are saved with this room. */
  readonly forget: () => Promise<void>;
};

/** One tab's identity in a room, with what closed tabs left behind. */
export type RoomTab<Room, Edit> = {
  readonly clientId: ClientId;
  readonly nextOpSeq: number;
  readonly room: Room | null;
  readonly pending: readonly Edit[];
  readonly unclaimed: UnclaimedEdits<Room, Edit> | null;
  readonly saveError: string | null;
  readonly release: () => void;
};

type LegacyOwner = "this server" | "another server" | "unknown";

function legacyOwner(servers: readonly string[], server: string): LegacyOwner {
  if (servers.length === 0) return "unknown";

  if (!servers.includes(server)) return "another server";

  return servers.length === 1 ? "this server" : "unknown";
}

function noRelease(): void {
  // Without locks there is nothing to release.
}

/**
 * Copy old records of closed tabs to the room, and delete each one only once its copy is saved.
 * Returns why a copy could not be saved.
 */
async function moveLegacy<Room extends ServerRoom, Edit>(
  database: RoomDatabase<Room, Edit>,
  room: ServerRoom,
  oldRoom: Room | null,
  closed: readonly TabQueue<Edit>[],
): Promise<string | null> {
  const [savedRoom, savedTabs] = await Promise.all([
    database.loadRoom(room),
    database.listTabs(room),
  ]);

  if (oldRoom !== null && savedRoom === null) {
    const copied = await database.saveRoom(oldRoom);

    if (!copied.ok) return copied.reason;
  }

  const copies = await Promise.all(
    closed.map(async (tab) => ({
      clientId: tab.clientId,
      // A copy saved before can hold newer edits.
      result: savedTabs.some((saved) => saved.clientId === tab.clientId)
        ? ({ ok: true } as const)
        : await database.saveTab(tab),
    })),
  );

  await database.deleteLegacyTabs(
    room.roomId,
    copies.flatMap(({ clientId, result }) => (result.ok ? [clientId] : [])),
  );

  return copies.reduce<string | null>(
    (reason, { result }) => reason ?? (result.ok ? null : result.reason),
    null,
  );
}

function findUnclaimed<Room extends ServerRoom, Edit>(
  database: RoomDatabase<Room, Edit>,
  room: ServerRoom,
  legacy: LegacyRoom<Room, Edit>,
  closed: readonly TabQueue<Edit>[],
): UnclaimedEdits<Room, Edit> | null {
  const waiting = closed.filter((tab) => tab.pending.length > 0);

  if (waiting.length === 0) return null;

  return {
    room: legacy.room,
    edits: waiting.flatMap((tab) => tab.pending),
    forget: () =>
      database.deleteLegacyTabs(
        room.roomId,
        waiting.map((tab) => tab.clientId),
      ),
  };
}

/**
 * Take an identity in `room` that no other open tab uses. It adopts the unsent edits of closed
 * tabs, so two open tabs, or a duplicated one, never overwrite each other's edits.
 */
export async function openRoomTab<Room extends ServerRoom, Edit>(options: {
  readonly room: ServerRoom;
  readonly database: RoomDatabase<Room, Edit>;
  readonly locks: TabLockProvider;
  readonly lockPrefix: string;
  /** Servers that this browser is known to have used for the room ID before servers were saved. */
  readonly legacyServers: readonly string[];
}): Promise<RoomTab<Room, Edit>> {
  const { database, locks } = options;
  const room: ServerRoom = { server: options.room.server, roomId: options.room.roomId };
  const held = new Map<ClientId, () => void>();

  // Earlier versions use the same lock names, so their open tabs count as open here too.
  async function closedTabs(tabs: readonly TabQueue<Edit>[]): Promise<TabQueue<Edit>[]> {
    await Promise.all(
      tabs.map(async ({ clientId }) => {
        if (held.has(clientId)) return;

        const release = await locks.tryAcquire(options.lockPrefix + room.roomId + "." + clientId);

        if (release !== null) held.set(clientId, release);
      }),
    );

    return tabs.filter((tab) => held.has(tab.clientId));
  }

  const legacy = await database.loadLegacy(room);
  const owner = legacyOwner(options.legacyServers, room.server);
  const legacyClosed = owner === "another server" ? [] : await closedTabs(legacy.tabs);

  let saveError =
    owner === "this server" ? await moveLegacy(database, room, legacy.room, legacyClosed) : null;

  const [savedRoom, savedTabs] = await Promise.all([
    database.loadRoom(room),
    database.listTabs(room),
  ]);

  const closed = await closedTabs(savedTabs);

  // Prefer an identity that still has unsent edits.
  const sorted = closed.toSorted((a, b) => b.pending.length - a.pending.length);
  const [adopted, ...extra] = sorted;
  const pending = sorted.flatMap((tab) => tab.pending);
  const clientId = adopted?.clientId ?? ClientId.make(crypto.randomUUID());
  const nextOpSeq = adopted?.nextOpSeq ?? 1;

  if (adopted === undefined || extra.length > 0) {
    if (adopted === undefined) {
      const fresh = await locks.tryAcquire(options.lockPrefix + room.roomId + "." + clientId);
      held.set(clientId, fresh ?? noRelease);
    }

    const saved = await database.saveTab({ ...room, clientId, nextOpSeq, pending });

    if (saved.ok) await Promise.all(extra.map((tab) => database.deleteTab(room, tab.clientId)));
    else saveError = saved.reason;
  }

  for (const [id, release] of held) if (id !== clientId) release();

  return {
    clientId,
    nextOpSeq,
    room: savedRoom,
    pending,
    unclaimed: owner === "unknown" ? findUnclaimed(database, room, legacy, legacyClosed) : null,
    saveError,
    release: held.get(clientId) ?? noRelease,
  };
}
