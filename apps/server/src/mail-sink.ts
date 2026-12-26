import { join } from "node:path";
import { Context, Effect, Layer, Schema } from "effect";
import { AccessRole, EmailAddress, PrincipalId, RoomId, TeamId } from "@draftroom/core";
import { listJsonFiles, writeSecureFile } from "./file-io.ts";

/** Recoverable mail delivery error returned by a `MailSender` implementation. */
export class MailDeliveryError extends Schema.TaggedError<
  MailDeliveryError,
  { readonly brand: unique symbol }
>()("MailDeliveryError", {
  recipient: EmailAddress,
  reason: Schema.String,
}) {}

/** Structured invitation email payload delivered through the injectable `MailSender`. */
export const InviteMailMessage = Schema.Struct({
  id: Schema.NonEmptyString,
  to: EmailAddress,
  recipientName: Schema.optionalKey(Schema.String),
  subject: Schema.NonEmptyString,
  text: Schema.NonEmptyString,
  inviteUrl: Schema.NonEmptyString,
  roomId: Schema.optionalKey(RoomId),
  teamId: TeamId,
  role: AccessRole,
  invitedBy: PrincipalId,
  createdAt: Schema.Int,
});

export type InviteMailMessage = typeof InviteMailMessage.Type;

const encodeInviteMail = Schema.encodeSync(Schema.fromJsonString(InviteMailMessage));

const decodeInviteMail = Schema.decodeUnknownEffect(Schema.fromJsonString(InviteMailMessage), {
  onExcessProperty: "error",
});

/** Injectable mail transport for team invitations (defaults to a local file mail sink). */
export interface MailSenderInterface {
  readonly send: (message: InviteMailMessage) => Effect.Effect<void, MailDeliveryError>;
  readonly readSent: Effect.Effect<readonly InviteMailMessage[], MailDeliveryError>;
}

/** Effect Context tag for outgoing invitation mail delivery. */
export class MailSender extends Context.Service<MailSender, MailSenderInterface>()(
  "@draftroom/server/MailSender",
) {}

function sanitizeFileSegment(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64);
}

/**
 * Default local test mail sink that writes one `0o600` JSON file per invitation into `mailDir`.
 * Never opens network connections or sends real email.
 */
export function makeFileMailSink(mailDir: string): MailSenderInterface {
  const send = Effect.fn("MailSender.fileSink.send")(function* (message: InviteMailMessage) {
    const filename =
      String(message.createdAt).padStart(14, "0") + "-" + sanitizeFileSegment(message.id) + ".json";

    const filePath = join(mailDir, filename);
    const payload = encodeInviteMail(message) + "\n";

    yield* Effect.tryPromise({
      try: () => writeSecureFile(filePath, payload),
      catch: (error) =>
        new MailDeliveryError({
          recipient: message.to,
          reason: error instanceof Error ? error.message : "Could not write mail sink file",
        }),
    });
  });

  const readSent = Effect.gen(function* () {
    const files = yield* Effect.tryPromise({
      try: () => listJsonFiles(mailDir),
      catch: (error) =>
        new MailDeliveryError({
          recipient: EmailAddress.make("sink@example.test"),
          reason: error instanceof Error ? error.message : "Could not read mail sink directory",
        }),
    });

    const messages: InviteMailMessage[] = [];

    for (const file of files) {
      const decoded = yield* decodeInviteMail(file.content).pipe(
        Effect.mapError(
          (error) =>
            new MailDeliveryError({
              recipient: EmailAddress.make("sink@example.test"),
              reason: "Malformed mail sink file " + file.name + ": " + error.message,
            }),
        ),
      );

      messages.push(decoded);
    }

    return messages;
  });

  return MailSender.of({ send, readSent });
}

/** Layer providing the default local file-based `MailSender`. */
export function fileMailSinkLayer(mailDir: string): Layer.Layer<MailSender> {
  return Layer.succeed(MailSender, makeFileMailSink(mailDir));
}
