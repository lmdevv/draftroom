import "./collab-notices.css";
import { useId, useState, useSyncExternalStore, type ReactElement, type SubmitEvent } from "react";
import { canEditRole, type RoomId } from "@draftroom/core";
import { AlertTriangle, Download, History, LogIn } from "lucide-react";
import { collab } from "./collab-client.ts";
import { parseInviteFragment, type InviteLinkConfig } from "./collab-config.ts";
import { commentStore } from "./comment-store.ts";
import { session } from "./session.ts";

function counted(count: number, noun: string): string {
  return String(count) + " " + noun + (count === 1 ? "" : "s");
}

function DownloadBackupButton(): ReactElement | null {
  const { unsyncedBackup } = useSyncExternalStore(collab.subscribe, collab.getSnapshot);

  if (unsyncedBackup === null) return null;

  return (
    <button
      type="button"
      className="share-btn share-btn-secondary share-btn-icon"
      onClick={() => session.downloadDesign(unsyncedBackup.design, ".unsynced")}
    >
      <Download size={13} aria-hidden="true" />
      Download copy
    </button>
  );
}

/** The browser that sent this link is signed in, and the desktop app is not. */
function SignInNotice({
  server,
  refused,
  onOpenInvite,
  onLeaveRoom,
  onDismiss,
}: {
  readonly server: string;
  readonly refused: boolean;
  readonly onOpenInvite: (invite: InviteLinkConfig) => void;
  readonly onLeaveRoom: () => void;
  readonly onDismiss: () => void;
}): ReactElement {
  const linkId = useId();
  const [link, setLink] = useState("");
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const invite = parseInviteFragment(link.slice(link.indexOf("#") + 1).trim());

    if (invite === null) {
      setError("Paste a whole invitation link. It contains “#invite=”.");

      return;
    }

    if (invite.httpUrl !== server) {
      setError("This invitation is for another server, " + invite.httpUrl + ".");

      return;
    }

    setError(null);
    onOpenInvite(invite);
  }

  return (
    <section
      className="collab-access-banner collab-notice-info"
      aria-label="Sign in on this app"
      data-testid="collab-sign-in"
    >
      <div className="collab-access-banner-body">
        <LogIn aria-hidden="true" />
        <div>
          <strong>
            {refused
              ? "Sign in here to open this file"
              : "You can only view this file until you sign in here"}
          </strong>
          <p>
            You are signed in to {server} in your browser, but not in the desktop app. A link never
            carries your sign-in.
          </p>
          <p>
            The desktop app signs in with a one-time invitation. Ask a team Admin to invite another
            email address of yours, or go on in the browser.
          </p>
        </div>
      </div>
      <form className="share-row" noValidate onSubmit={handleSubmit}>
        <input
          id={linkId}
          className="share-input"
          type="text"
          aria-label="Invitation link"
          placeholder="Paste an invitation link"
          autoComplete="off"
          value={link}
          onChange={(event) => setLink(event.currentTarget.value)}
        />
        <button type="submit" className="share-btn share-btn-primary" disabled={link.trim() === ""}>
          Sign in
        </button>
      </form>
      {error === null ? null : (
        <p className="collab-notice-error" role="alert">
          {error}
        </p>
      )}
      <div className="collab-access-banner-actions">
        <DownloadBackupButton />
        {refused ? (
          <button
            type="button"
            className="share-btn share-btn-secondary share-btn-icon"
            onClick={onLeaveRoom}
          >
            Local editor
          </button>
        ) : (
          <button
            type="button"
            className="share-btn share-btn-secondary share-btn-icon"
            onClick={onDismiss}
          >
            Keep viewing
          </button>
        )}
      </div>
    </section>
  );
}

/** An earlier version kept these edits without their server, so only the person can place them. */
function UnclaimedEditsNotice({
  server,
  edits,
  comments,
  onDismiss,
}: {
  readonly server: string;
  readonly edits: number;
  readonly comments: number;
  readonly onDismiss: () => void;
}): ReactElement {
  const { connected, role } = useSyncExternalStore(collab.subscribe, collab.getSnapshot);

  const found = [
    ...(edits > 0 ? [counted(edits, "unsent edit")] : []),
    ...(comments > 0 ? [counted(comments, "unsent comment change")] : []),
  ].join(" and ");

  const copy = edits > 0 ? collab.unclaimedDesign() : null;

  return (
    <section
      className="collab-access-banner collab-notice-info"
      aria-label="Unsent edits"
      data-testid="collab-unclaimed"
    >
      <div className="collab-access-banner-body">
        <History aria-hidden="true" />
        <div>
          <strong>This computer has {found} for this file</strong>
          <p>
            An earlier version of Draftroom did not save which server this was made on. Send it only
            if that was {server}. Until then it stays on this computer.
          </p>
        </div>
      </div>
      <div className="collab-access-banner-actions">
        <button
          type="button"
          className="share-btn share-btn-secondary share-btn-icon"
          onClick={onDismiss}
        >
          Not now
        </button>
        {copy === null ? null : (
          <button
            type="button"
            className="share-btn share-btn-secondary share-btn-icon"
            onClick={() => session.downloadDesign(copy, ".unsent")}
          >
            <Download size={13} aria-hidden="true" />
            Download copy
          </button>
        )}
        <button
          type="button"
          className="share-btn share-btn-primary"
          disabled={!connected || !canEditRole(role)}
          onClick={() => {
            void collab.sendUnclaimedPatches();
            void commentStore.sendUnclaimedComments();
          }}
        >
          Send to this server
        </button>
      </div>
    </section>
  );
}

/** Messages about access to the open room and about edits that did not reach it. */
export function CollabNotices({
  inDesktop,
  onOpenInvite,
  onLeaveRoom,
}: {
  readonly inDesktop: boolean;
  readonly onOpenInvite: (invite: InviteLinkConfig) => void;
  readonly onLeaveRoom: () => void;
}): ReactElement | null {
  const { roomId, httpUrl, accessError, needsSignIn, unclaimedCount } = useSyncExternalStore(
    collab.subscribe,
    collab.getSnapshot,
  );

  const comments = useSyncExternalStore(commentStore.subscribe, commentStore.getSnapshot);
  const [viewing, setViewing] = useState<RoomId | null>(null);
  const [postponed, setPostponed] = useState<RoomId | null>(null);

  if (roomId === null || httpUrl === null) return null;
  const signIn = inDesktop && needsSignIn && (accessError !== null || viewing !== roomId);

  const unclaimed = unclaimedCount + comments.unclaimedCount > 0 && postponed !== roomId && !signIn;

  if (accessError === null && !signIn && !unclaimed) return null;

  return (
    <div className="collab-notices">
      {signIn ? (
        <SignInNotice
          server={httpUrl}
          refused={accessError !== null}
          onOpenInvite={onOpenInvite}
          onLeaveRoom={onLeaveRoom}
          onDismiss={() => setViewing(roomId)}
        />
      ) : accessError === null ? null : (
        <div
          className="collab-access-banner"
          role="alert"
          data-testid="collab-access-error"
          data-error-code={accessError.code}
        >
          <div className="collab-access-banner-body">
            <AlertTriangle aria-hidden="true" />
            <div>
              <strong>{accessError.title}</strong>
              <p>{accessError.message}</p>
            </div>
          </div>
          <div className="collab-access-banner-actions">
            <DownloadBackupButton />
            <button
              type="button"
              className="share-btn share-btn-secondary share-btn-icon"
              onClick={onLeaveRoom}
            >
              Local editor
            </button>
          </div>
        </div>
      )}
      {unclaimed ? (
        <UnclaimedEditsNotice
          server={httpUrl}
          edits={unclaimedCount}
          comments={comments.unclaimedCount}
          onDismiss={() => setPostponed(roomId)}
        />
      ) : null}
    </div>
  );
}
