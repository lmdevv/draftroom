import {
  CommentAction,
  namesInstanceSizeOverrides,
  namesNegativeGap,
  namesNewColorLinks,
  namesSvgGroupStyles,
  ROOM_VERSION,
  type PatchOp,
  type Replica,
  type RoomVersion,
} from "@draftroom/core";

/** Name what a comment action changes, for a message about changes that cannot be shared. */
export function commentActionKind(action: CommentAction): string {
  return CommentAction.match(action, {
    CreateThread: () => "new comments",
    AddReply: () => "replies",
    EditMessage: () => "edited comments",
    DeleteMessage: () => "deleted comments",
    DeleteThread: () => "deleted comment threads",
    ToggleReaction: () => "reactions",
    SetThreadStatus: () => "resolved or reopened comments",
    UpdateAnchorFallback: () => "comment positions",
  });
}

function designChangeKind(op: PatchOp): string {
  if (
    (op.op === "layer.set" &&
      (op.set.field === "contentSlot" || op.set.field === "contentSlotCleared")) ||
    (op.op === "layer.unset" &&
      (op.field === "contentSlot" || op.field === "contentSlotCleared")) ||
    (op.op === "layer.create" &&
      (op.fields.contentSlot !== undefined || op.fields.contentSlotCleared !== undefined))
  )
    return "component slots";

  if (op.op.startsWith("layer.override.")) return "component overrides";

  if (op.op.startsWith("layer.")) return "layer changes";

  if (op.op.startsWith("page.") || op.op.startsWith("divider.")) return "page changes";

  if (op.op.startsWith("doc.")) return "document settings";

  return "theme and variable changes";
}

/**
 * Name what a design edit changes, for a message about changes that cannot be shared.
 *
 * @param roomWithEdit - The room once it has the edit.
 */
export function designChangeKinds(
  ops: readonly PatchOp[],
  roomWithEdit: () => Replica | null,
): string {
  const kinds = new Set(ops.map(designChangeKind));

  if (namesInstanceSizeOverrides({ ops })) {
    return "instance size overrides";
  }

  if (namesNewColorLinks({ ops }, roomWithEdit)) {
    return "color token links";
  }

  if (namesNegativeGap({ ops })) return "negative gaps";

  if (namesSvgGroupStyles({ ops }, roomWithEdit)) {
    return "SVG styles";
  }

  return [...kinds].join(" and ");
}

/** Say that the room's server cannot store this kind of change. */
export function cannotShare(kind: string, serverVersion: RoomVersion | null): string {
  return serverVersion !== null && serverVersion >= ROOM_VERSION
    ? "This room's server could not read " + kind + ", so they cannot be shared here."
    : "This room's server runs an older version of Draftroom, so " +
        kind +
        " cannot be shared here until its owner updates it.";
}
