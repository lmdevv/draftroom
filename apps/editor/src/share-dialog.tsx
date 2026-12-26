import "./share-dialog.css";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type SubmitEvent,
} from "react";
import { Redacted } from "effect";
import {
  AlertTriangle,
  Bot,
  Check,
  Copy,
  Download,
  Globe,
  KeyRound,
  Link2,
  Lock,
  Mail,
  RefreshCw,
  Share2,
  Trash2,
  Upload,
  UserPlus,
  X,
} from "lucide-react";
import {
  canEditRole,
  canManageAccessRole,
  isMultipleInviteInput,
  parseBulkInviteText,
  type AccessRole,
  type AgentCredentialId,
  type DesignFile,
  type EmailAddress,
  type InvitationId,
  type InviteDuplicateReason,
  type LinkAccess,
  type MemberId,
  type RoomId,
} from "@draftroom/core";
import {
  buildShareLink,
  DEFAULT_COLLAB_HTTP_URL,
  INSECURE_SERVER_MESSAGE,
  isAllowedServerTransport,
  parseInviteFragment,
  parseRoomLink,
  peerColorFor,
  validateServerUrl,
  type InviteLinkConfig,
  type RoomConfig,
} from "./collab-config.ts";
import { collab, type CollabAccessError } from "./collab-client.ts";
import { commentStore } from "./comment-store.ts";
import { desktopKey, desktopPreload } from "./desktop-access.ts";
import {
  IpcCollabContinuationAction,
  IpcPrepareCollabServerResult,
  type IpcReloadDocumentState,
} from "./desktop-protocol.ts";
import { session } from "./session.ts";
import {
  acceptInvitation,
  createAgentCredential,
  createAgentSignInCode,
  clearCollabAuthForServer,
  createSharedRoom,
  fetchAgentCredentials,
  fetchRoomSharing,
  fetchServerInfo,
  getCachedRoomShareToken,
  getStoredMemberSession,
  inspectInvitation,
  removeTeamMember,
  revokeAgentCredential,
  revokeRoomInvitation,
  sendRoomInvitations,
  updateRoomSharing,
  updateTeamMemberRole,
  type AgentCredentialItem,
  type InvitationInspectPreview,
  type RoomSharingState,
  type ServerInfo,
  uploadLocalComments,
} from "./share-client.ts";

const AGENT_EXPIRY_OPTIONS = [
  { value: "never", label: "No expiry", ms: null },
  { value: "1h", label: "1 hour", ms: 60 * 60 * 1000 },
  { value: "24h", label: "24 hours", ms: 24 * 60 * 60 * 1000 },
  { value: "7d", label: "7 days", ms: 7 * 24 * 60 * 60 * 1000 },
  { value: "30d", label: "30 days", ms: 30 * 24 * 60 * 60 * 1000 },
] as const;

function formatTimestamp(ms: number): string {
  return new Date(ms).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const ROLE_LABELS: Record<AccessRole, string> = {
  admin: "Admin",
  editor: "Editor",
  viewer: "Viewer",
};

const DUPLICATE_REASON_LABELS: Record<InviteDuplicateReason, string> = {
  duplicate_in_batch: "Duplicate in list",
  already_member: "Already on team",
  already_invited: "Already invited",
};

function currentWebBaseUrl(): string {
  if (!("location" in globalThis)) return "http://127.0.0.1:4175/";

  return location.origin + location.pathname;
}

function updateBrowserRoomHashIfWeb(roomId: RoomId, wsUrl: string): void {
  // Never overwrite Electron's `location.hash`, which holds `desktopKey`.
  if (desktopKey !== undefined || !("history" in globalThis)) return;

  const params = new URLSearchParams();
  params.set("room", roomId);
  params.set("server", wsUrl);
  window.history.replaceState(null, "", "#" + params.toString());
}

function clearBrowserHashIfWeb(): void {
  if (desktopKey !== undefined || !("history" in globalThis)) return;

  window.history.replaceState(null, "", window.location.pathname + window.location.search);
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);

    return true;
  } catch {
    return false;
  }
}

/** Desktop shell hooks supplied to Share and Invite dialogs when running inside Electron. */
export type DesktopShareContext = {
  readonly dirty: boolean;
  readonly activeCollabOrigin: string | undefined;
  readonly captureReloadDocument: () => typeof IpcReloadDocumentState.Type | undefined;
  readonly onEnterRoom: (config: RoomConfig) => void;
  readonly onLeaveRoom: () => void;
  readonly onReleaseUnusedCollabOrigin: () => void;
};

/** Pending upload specification resumed immediately after a desktop CSP reload. */
export type PendingDesktopUpload = typeof IpcCollabContinuationAction.cases.Upload.Type;

type ShareDialogProps = {
  readonly design: DesignFile;
  readonly close: () => void;
  readonly onOpenInviteLink: (invite: InviteLinkConfig) => void;
  readonly onLeaveRoom: () => void;
  readonly desktop?: DesktopShareContext | undefined;
  readonly initialUpload?: PendingDesktopUpload | null | undefined;
  readonly onConsumeInitialUpload?: (() => void) | undefined;
};

function DesktopApprovedServersSection({
  servers,
  busy,
  onRemove,
}: {
  readonly servers: readonly string[];
  readonly busy: boolean;
  readonly onRemove: (serverUrl: string) => void;
}): ReactElement | null {
  if (desktopPreload === undefined || servers.length === 0) return null;

  return (
    <div className="share-section" data-testid="desktop-approved-servers">
      <div className="share-section-header">
        <span className="share-section-title">Approved collaboration servers</span>
      </div>
      <div className="share-list">
        {servers.map((origin) => (
          <div key={origin} className="share-list-item" data-server-origin={origin}>
            <div className="share-member-info">
              <span className="share-member-name">{origin}</span>
            </div>
            <button
              type="button"
              className="share-btn share-btn-danger share-btn-icon"
              aria-label={"Remove " + origin}
              data-testid="remove-approved-server"
              disabled={busy}
              onClick={() => onRemove(origin)}
            >
              <Trash2 size={13} aria-hidden="true" />
              Remove
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Paper-style Share modal dialog.
 * - For a local document: asks for explicit upload confirmation showing the target server URL,
 *   creates a room, and promotes the current tab into the room without losing document state or undo.
 * - For a room: manages link access (Anyone / Team), Copy link, link reset/revocation, member
 *   roles and removal, and single + bulk email invitations with pre-send validation preview.
 */
export function ShareDialog({
  design,
  close,
  onOpenInviteLink,
  onLeaveRoom,
  desktop,
  initialUpload,
  onConsumeInitialUpload,
}: ShareDialogProps): ReactElement {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const collabState = useSyncExternalStore(collab.subscribe, collab.getSnapshot);
  const activeRoomId = collabState.roomId;
  const activeHttpUrl = collabState.httpUrl;
  const [approvedServers, setApprovedServers] = useState<readonly string[]>([]);
  const [removingServer, setRemovingServer] = useState(false);

  useLayoutEffect(() => {
    const node = dialogRef.current;
    node?.showModal();

    return () => node?.close();
  }, []);

  useEffect(() => {
    if (desktopPreload === undefined) return undefined;
    const preload = desktopPreload;
    const controller = new AbortController();

    void (async () => {
      const servers = await preload.listCollabServers();

      if (!controller.signal.aborted) setApprovedServers(servers);
    })();

    return () => {
      controller.abort();
    };
  }, [activeRoomId]);

  const handleClose = useCallback(() => {
    if (activeRoomId === null) desktop?.onReleaseUnusedCollabOrigin();
    close();
  }, [activeRoomId, close, desktop]);

  const handleRemoveServer = useCallback(async (serverUrl: string) => {
    if (desktopPreload === undefined) return;
    setRemovingServer(true);
    clearCollabAuthForServer(serverUrl);
    const remaining = await desktopPreload.removeCollabServer(serverUrl);
    setApprovedServers(remaining);
    setRemovingServer(false);
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="share-dialog"
      data-testid="share-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        handleClose();
      }}
    >
      {activeRoomId !== null && activeHttpUrl !== null ? (
        <RoomShareContent
          titleId={titleId}
          designName={design.name}
          roomId={activeRoomId}
          httpUrl={activeHttpUrl}
          wsUrl={collabState.wsUrl ?? "ws://127.0.0.1:4176/ws"}
          role={collabState.role}
          close={handleClose}
          onLeaveRoom={onLeaveRoom}
          approvedServers={approvedServers}
          removingServer={removingServer}
          onRemoveServer={(origin) => {
            void handleRemoveServer(origin);
          }}
        />
      ) : (
        <LocalShareContent
          titleId={titleId}
          design={design}
          close={handleClose}
          onOpenInviteLink={onOpenInviteLink}
          desktop={desktop}
          initialUpload={initialUpload}
          onConsumeInitialUpload={onConsumeInitialUpload}
          approvedServers={approvedServers}
          removingServer={removingServer}
          onRemoveServer={(origin) => {
            void handleRemoveServer(origin);
          }}
        />
      )}
    </dialog>
  );
}

function LocalShareContent({
  titleId,
  design,
  close,
  onOpenInviteLink,
  desktop,
  initialUpload,
  onConsumeInitialUpload,
  approvedServers,
  removingServer,
  onRemoveServer,
}: {
  readonly titleId: string;
  readonly design: DesignFile;
  readonly close: () => void;
  readonly onOpenInviteLink: (invite: InviteLinkConfig) => void;
  readonly desktop?: DesktopShareContext | undefined;
  readonly initialUpload?: PendingDesktopUpload | null | undefined;
  readonly onConsumeInitialUpload?: (() => void) | undefined;
  readonly approvedServers: readonly string[];
  readonly removingServer: boolean;
  readonly onRemoveServer: (origin: string) => void;
}): ReactElement {
  const serverInputId = useId();
  const ownerNameId = useId();
  const ownerEmailId = useId();
  const adminTokenId = useId();
  const joinLinkId = useId();

  const [mode, setMode] = useState<"upload" | "join">("upload");

  const [serverInput, setServerInput] = useState(initialUpload?.httpUrl ?? DEFAULT_COLLAB_HTTP_URL);

  const [serverInfo, setServerInfo] = useState<ServerInfo | null>(null);
  const [ownerName, setOwnerName] = useState(initialUpload?.ownerName ?? "Owner");
  const [ownerEmail, setOwnerEmail] = useState(initialUpload?.ownerEmail ?? "owner@example.test");
  const [adminToken, setAdminToken] = useState(initialUpload?.adminToken ?? "");
  const [linkAccess, setLinkAccess] = useState<LinkAccess>(initialUpload?.linkAccess ?? "team");
  const [joinLink, setJoinLink] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const autoSubmittedRef = useRef(false);

  const serverValidation = useMemo(() => validateServerUrl(serverInput), [serverInput]);
  const normalizedServer = serverValidation.ok ? serverValidation : null;

  const savedSession = useMemo(
    () => (normalizedServer === null ? null : getStoredMemberSession(normalizedServer.httpUrl)),
    [normalizedServer],
  );

  const canFetchServerInfo =
    normalizedServer !== null &&
    (desktopPreload === undefined || desktop?.activeCollabOrigin === normalizedServer.httpUrl);

  useEffect(() => {
    if (normalizedServer === null || !canFetchServerInfo) {
      setServerInfo(null);

      return undefined;
    }

    const controller = new AbortController();

    void (async () => {
      const result = await fetchServerInfo(normalizedServer.httpUrl);

      if (controller.signal.aborted) return;
      setServerInfo(result.ok ? result.data : null);
    })();

    return () => {
      controller.abort();
    };
  }, [normalizedServer, canFetchServerInfo]);

  const commentCount = useSyncExternalStore(
    commentStore.subscribe,
    () => commentStore.getSnapshot().threads.length,
  );

  const needsAdminCredential =
    savedSession === null && (serverInfo === null || serverInfo.requiresAdminTokenForCreate);

  const executeUpload = useCallback(
    async (params: {
      readonly httpUrl: string;
      readonly wsUrl: string;
      readonly ownerName: string;
      readonly ownerEmail: string;
      readonly linkAccess: LinkAccess;
      readonly adminToken: string;
    }) => {
      const existingSession = getStoredMemberSession(params.httpUrl);

      const authToken =
        params.adminToken.trim().length > 0
          ? Redacted.make(params.adminToken.trim())
          : existingSession?.sessionToken;

      setSubmitting(true);
      setError(null);

      const effectiveOwnerName =
        params.ownerName.trim().length > 0
          ? params.ownerName.trim()
          : (existingSession?.displayName ?? "Owner");

      const created = await createSharedRoom({
        httpUrl: params.httpUrl,
        design: session.get().design,
        teamName: session.get().design.name.trim() || "Draftroom Team",
        ownerName: effectiveOwnerName,
        ...(existingSession === null && {
          ownerEmail: params.ownerEmail.trim() || "owner@example.test",
        }),
        linkAccess: params.linkAccess,
        ...(authToken !== undefined && { authToken }),
      });

      if (!created.ok) {
        setSubmitting(false);
        setError(created.error.message);

        return;
      }

      const displayName =
        created.data.member?.displayName ?? existingSession?.displayName ?? params.ownerName.trim();

      const color = peerColorFor(displayName || created.data.roomId);
      const localComments = commentStore.getThreadsForExport();

      const uploadedComments =
        localComments.length === 0
          ? null
          : await uploadLocalComments({
              httpUrl: params.httpUrl,
              roomId: created.data.roomId,
              token: created.data.sessionToken,
              threads: localComments,
              authorColor: color,
            });

      const initialReplica = session.enterRoom();

      const roomConfig: RoomConfig = {
        roomId: created.data.roomId,
        ...(created.data.sessionToken !== undefined && {
          token: created.data.sessionToken,
          tokenKind: "member" as const,
        }),
        wsUrl: params.wsUrl,
        httpUrl: params.httpUrl,
        name: displayName || "Owner",
        color,
      };

      desktop?.onEnterRoom(roomConfig);
      updateBrowserRoomHashIfWeb(roomConfig.roomId, roomConfig.wsUrl);
      await collab.openRoom(roomConfig, { initialReplica });

      if (uploadedComments !== null && !uploadedComments.ok) {
        commentStore.reportNotice(
          "The file is shared, but its comments could not be copied. " +
            uploadedComments.error.message,
        );
      }

      setSubmitting(false);
    },
    [desktop],
  );

  useEffect(() => {
    if (initialUpload === undefined || initialUpload === null || autoSubmittedRef.current) return;
    autoSubmittedRef.current = true;
    onConsumeInitialUpload?.();

    void executeUpload({
      httpUrl: initialUpload.httpUrl,
      wsUrl: initialUpload.wsUrl,
      ownerName: initialUpload.ownerName,
      ownerEmail: initialUpload.ownerEmail,
      linkAccess: initialUpload.linkAccess,
      adminToken: initialUpload.adminToken ?? "",
    });
  }, [initialUpload, onConsumeInitialUpload, executeUpload]);

  async function handleUploadSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (submitting) return;

    if (!serverValidation.ok) {
      setError(serverValidation.message);

      return;
    }

    const validServer = serverValidation;

    if (desktopPreload !== undefined) {
      setSubmitting(true);
      setError(null);
      const docState = desktop?.captureReloadDocument();

      const continuation = IpcCollabContinuationAction.cases.Upload.make({
        httpUrl: validServer.httpUrl,
        wsUrl: validServer.wsUrl,
        ownerName,
        ownerEmail,
        linkAccess,
        ...(adminToken.trim().length > 0 && { adminToken: adminToken.trim() }),
      });

      const prep = await desktopPreload.prepareCollabServer({
        serverUrl: validServer.httpUrl,
        ...(docState !== undefined && { document: docState }),
        continuation,
      });

      if (IpcPrepareCollabServerResult.guards.Invalid(prep)) {
        setSubmitting(false);
        setError(prep.message);

        return;
      }

      if (IpcPrepareCollabServerResult.guards.Denied(prep)) {
        setSubmitting(false);
        setError(prep.message);

        return;
      }

      if (IpcPrepareCollabServerResult.guards.Reloading(prep)) {
        return;
      }
    }

    await executeUpload({
      httpUrl: validServer.httpUrl,
      wsUrl: validServer.wsUrl,
      ownerName,
      ownerEmail,
      linkAccess,
      adminToken,
    });
  }

  async function handleJoinSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (submitting) return;
    const trimmed = joinLink.trim();

    if (trimmed.length === 0) {
      setError("Paste a Draftroom room link or invitation link.");

      return;
    }

    const hashPart = trimmed.includes("#") ? trimmed.slice(trimmed.indexOf("#")) : trimmed;
    const invite = parseInviteFragment(hashPart);

    if (invite !== null) {
      if (!isAllowedServerTransport(invite.httpUrl) || !isAllowedServerTransport(invite.wsUrl)) {
        setError(INSECURE_SERVER_MESSAGE);

        return;
      }

      if (desktopPreload !== undefined) {
        setSubmitting(true);
        setError(null);
        const docState = desktop?.captureReloadDocument();

        const prep = await desktopPreload.prepareCollabServer({
          serverUrl: invite.httpUrl,
          ...(docState !== undefined && { document: docState }),
          continuation: IpcCollabContinuationAction.cases.Invite.make({ rawLink: trimmed }),
        });

        if (
          IpcPrepareCollabServerResult.guards.Invalid(prep) ||
          IpcPrepareCollabServerResult.guards.Denied(prep)
        ) {
          setSubmitting(false);
          setError(prep.message);

          return;
        }

        if (IpcPrepareCollabServerResult.guards.Reloading(prep)) {
          return;
        }

        setSubmitting(false);
      }

      close();
      onOpenInviteLink(invite);

      return;
    }

    const parsedRoom = parseRoomLink(trimmed);

    if (parsedRoom === null) {
      setError("Could not recognize a room or invitation link.");

      return;
    }

    if (
      !isAllowedServerTransport(parsedRoom.httpUrl) ||
      !isAllowedServerTransport(parsedRoom.wsUrl)
    ) {
      setError(INSECURE_SERVER_MESSAGE);

      return;
    }

    if (desktopPreload !== undefined) {
      if (desktop?.dirty === true) {
        const discard = await desktopPreload.confirm({
          message: "Discard unsaved changes before joining this room?",
          detail: "Your unsaved local edits will be lost if you switch this tab into a room.",
          confirmLabel: "Discard",
          cancelLabel: "Cancel",
        });

        if (!discard) return;
      }

      setSubmitting(true);
      setError(null);
      const docState = desktop?.captureReloadDocument();

      const prep = await desktopPreload.prepareCollabServer({
        serverUrl: parsedRoom.httpUrl,
        ...(docState !== undefined && { document: docState }),
        continuation: IpcCollabContinuationAction.cases.Join.make({ rawLink: trimmed }),
      });

      if (
        IpcPrepareCollabServerResult.guards.Invalid(prep) ||
        IpcPrepareCollabServerResult.guards.Denied(prep)
      ) {
        setSubmitting(false);
        setError(prep.message);

        return;
      }

      if (IpcPrepareCollabServerResult.guards.Reloading(prep)) {
        return;
      }
    }

    setSubmitting(true);
    setError(null);
    desktop?.onEnterRoom(parsedRoom);
    updateBrowserRoomHashIfWeb(parsedRoom.roomId, parsedRoom.wsUrl);
    await collab.openRoom(parsedRoom);
    setSubmitting(false);
    close();
  }

  return (
    <div className="share-stack">
      <div className="share-header">
        <div className="share-title-group">
          <h2 id={titleId}>
            <Share2 aria-hidden="true" />
            Share &ldquo;{design.name}&rdquo;
          </h2>
        </div>
        <button
          type="button"
          className="share-close"
          aria-label="Close"
          disabled={submitting}
          onClick={close}
        >
          <X aria-hidden="true" />
        </button>
      </div>

      <div className="share-tabs" role="tablist" aria-label="Share mode">
        <button
          type="button"
          role="tab"
          className="share-tab"
          aria-selected={mode === "upload"}
          onClick={() => {
            setMode("upload");
            setError(null);
          }}
        >
          Share this file
        </button>
        <button
          type="button"
          role="tab"
          className="share-tab"
          aria-selected={mode === "join"}
          onClick={() => {
            setMode("join");
            setError(null);
          }}
        >
          Open shared link
        </button>
      </div>

      {mode === "upload" ? (
        <form
          className="share-stack"
          noValidate
          onSubmit={(event) => {
            void handleUploadSubmit(event);
          }}
        >
          <div className="share-notice" role="note" data-testid="share-upload-notice">
            <Upload aria-hidden="true" />
            <div>
              Uploading will send a copy of <strong>{design.name}</strong> to{" "}
              <code>{normalizedServer?.httpUrl ?? serverInput}</code> so collaborators can access
              it. This tab will move into the shared room without losing your document or undo
              history.
              {commentCount > 0
                ? " Its " +
                  String(commentCount) +
                  (commentCount === 1 ? " comment thread is" : " comment threads are") +
                  " uploaded too."
                : null}
            </div>
          </div>

          <div className="share-section">
            <div className="share-field">
              <label htmlFor={serverInputId}>Collaboration server</label>
              <input
                id={serverInputId}
                className="share-input"
                type="url"
                value={serverInput}
                onChange={(event) => {
                  setServerInput(event.currentTarget.value);
                  setError(null);
                }}
              />
            </div>

            {savedSession !== null ? (
              <p className="share-hint">
                Signed in on this server as <strong>{savedSession.displayName}</strong> (
                {savedSession.email}, {ROLE_LABELS[savedSession.role]}).
              </p>
            ) : (
              <>
                <div className="share-row">
                  <div className="share-field" style={{ flex: 1 }}>
                    <label htmlFor={ownerNameId}>Your name</label>
                    <input
                      id={ownerNameId}
                      className="share-input"
                      type="text"
                      value={ownerName}
                      onChange={(event) => setOwnerName(event.currentTarget.value)}
                    />
                  </div>
                  <div className="share-field" style={{ flex: 1 }}>
                    <label htmlFor={ownerEmailId}>Your email</label>
                    <input
                      id={ownerEmailId}
                      className="share-input"
                      type="email"
                      value={ownerEmail}
                      onChange={(event) => setOwnerEmail(event.currentTarget.value)}
                    />
                  </div>
                </div>

                {needsAdminCredential ? (
                  <div className="share-field">
                    <label htmlFor={adminTokenId}>Server admin credential</label>
                    <input
                      id={adminTokenId}
                      className="share-input"
                      type="password"
                      autoComplete="off"
                      placeholder="Paste server admin token (created on first server start)"
                      value={adminToken}
                      onChange={(event) => {
                        setAdminToken(event.currentTarget.value);
                        setError(null);
                      }}
                    />
                  </div>
                ) : null}
              </>
            )}

            <div
              className="share-access-options"
              role="radiogroup"
              aria-label="Initial link access"
            >
              <label
                className="share-access-option"
                aria-label="Only team members can access"
                data-selected={linkAccess === "team" ? "true" : "false"}
              >
                <input
                  type="radio"
                  name="initial-link-access"
                  checked={linkAccess === "team"}
                  onChange={() => setLinkAccess("team")}
                />
                <span className="share-access-copy">
                  <strong>Only team members can access</strong>
                  <span>Invited teammates sign in with one-time links.</span>
                </span>
              </label>
              <label
                className="share-access-option"
                aria-label="Anyone with the link can access"
                data-selected={linkAccess === "anyone" ? "true" : "false"}
              >
                <input
                  type="radio"
                  name="initial-link-access"
                  checked={linkAccess === "anyone"}
                  onChange={() => setLinkAccess("anyone")}
                />
                <span className="share-access-copy">
                  <strong>Anyone with the link can access</strong>
                  <span>People outside the team can view, inspect CSS, and export.</span>
                </span>
              </label>
            </div>
          </div>

          {!serverValidation.ok && serverValidation.reason === "insecure" ? (
            <p className="share-error" role="alert">
              {serverValidation.message}
            </p>
          ) : error !== null ? (
            <p className="share-error" role="alert">
              {error}
            </p>
          ) : null}

          <div className="share-actions">
            <button
              type="button"
              className="share-btn share-btn-secondary"
              disabled={submitting}
              onClick={close}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="share-btn share-btn-primary"
              data-testid="confirm-upload-share"
              disabled={submitting}
            >
              <Upload aria-hidden="true" />
              {submitting ? "Uploading…" : "Upload & create room"}
            </button>
          </div>
        </form>
      ) : (
        <form
          className="share-stack"
          noValidate
          onSubmit={(event) => {
            void handleJoinSubmit(event);
          }}
        >
          <div className="share-section">
            <div className="share-field">
              <label htmlFor={joinLinkId}>Room or invitation link</label>
              <input
                id={joinLinkId}
                className="share-input"
                type="text"
                placeholder="Paste a shared room link (#room=...) or invitation link (#invite=...)"
                value={joinLink}
                onChange={(event) => {
                  setJoinLink(event.currentTarget.value);
                  setError(null);
                }}
              />
            </div>
          </div>

          {error !== null ? (
            <p className="share-error" role="alert">
              {error}
            </p>
          ) : null}

          <div className="share-actions">
            <button
              type="button"
              className="share-btn share-btn-secondary"
              disabled={submitting}
              onClick={close}
            >
              Cancel
            </button>
            <button type="submit" className="share-btn share-btn-primary" disabled={submitting}>
              <Link2 aria-hidden="true" />
              Open room
            </button>
          </div>
        </form>
      )}

      <DesktopApprovedServersSection
        servers={approvedServers}
        busy={submitting || removingServer}
        onRemove={onRemoveServer}
      />
    </div>
  );
}

function RoomShareContent({
  titleId,
  designName,
  roomId,
  httpUrl,
  wsUrl,
  role,
  close,
  onLeaveRoom,
  approvedServers,
  removingServer,
  onRemoveServer,
}: {
  readonly titleId: string;
  readonly designName: string;
  readonly roomId: RoomId;
  readonly httpUrl: string;
  readonly wsUrl: string;
  readonly role: AccessRole;
  readonly close: () => void;
  readonly onLeaveRoom: () => void;
  readonly approvedServers: readonly string[];
  readonly removingServer: boolean;
  readonly onRemoveServer: (origin: string) => void;
}): ReactElement {
  const quickEmailId = useId();
  const bulkTextareaId = useId();

  const [state, setState] = useState<RoomSharingState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const [cachedShareToken, setCachedShareToken] = useState<Redacted.Redacted | null>(() =>
    getCachedRoomShareToken(httpUrl, roomId),
  );

  // Invite controls
  const [inviteTab, setInviteTab] = useState<"single" | "bulk">("single");
  const [singleInput, setSingleInput] = useState("");
  const [singleRole, setSingleRole] = useState<AccessRole>("editor");
  const [bulkText, setBulkText] = useState("");
  const [bulkDefaultRole, setBulkDefaultRole] = useState<AccessRole>("editor");

  const [bulkRoleOverrides, setBulkRoleOverrides] = useState<ReadonlyMap<string, AccessRole>>(
    () => new Map(),
  );

  const [bulkRemoved, setBulkRemoved] = useState<ReadonlySet<string>>(() => new Set());

  // Remote MCP agent credentials
  const [agentMcpUrl, setAgentMcpUrl] = useState<string>(httpUrl.replace(/\/+$/, "") + "/mcp");
  const [agentCreds, setAgentCreds] = useState<readonly AgentCredentialItem[]>([]);
  const [agentName, setAgentName] = useState("");
  const [agentRole, setAgentRole] = useState<"viewer" | "editor">("editor");
  const [agentExpiry, setAgentExpiry] = useState<string>("never");

  const [revealedAgentToken, setRevealedAgentToken] = useState<{
    readonly name: string;
    readonly role: "viewer" | "editor";
    readonly mcpUrl: string;
    readonly token: Redacted.Redacted;
  } | null>(null);

  const [copiedAgentToken, setCopiedAgentToken] = useState(false);
  const [signInCode, setSignInCode] = useState<Redacted.Redacted | null>(null);

  const effectiveRoleCheck = state?.currentUser.role ?? role;
  const isAdmin = canManageAccessRole(effectiveRoleCheck);
  const canManageAgents = canEditRole(effectiveRoleCheck);

  const loadSharing = useCallback(async () => {
    const auth = collab.resolveAuthTokens();

    const result = await fetchRoomSharing({
      httpUrl,
      roomId,
      ...(auth.token !== undefined && { token: auth.token }),
      ...(auth.shareToken !== undefined && { shareToken: auth.shareToken }),
    });

    setLoading(false);

    if (!result.ok) {
      setError(result.error.message);

      return;
    }

    setState(result.data);

    if (auth.token !== undefined && result.data.teamId !== null) {
      const creds = await fetchAgentCredentials({
        httpUrl,
        roomId,
        token: auth.token,
      });

      if (creds.ok) {
        setAgentMcpUrl(creds.data.mcpUrl);
        setAgentCreds(creds.data.credentials);
      }
    }
  }, [httpUrl, roomId]);

  useEffect(() => {
    void loadSharing();
  }, [loadSharing]);

  const existingEmails = useMemo(() => {
    const memberEmails = new Set<string>();
    const pendingInviteEmails = new Set<string>();

    if (state !== null) {
      for (const member of state.members) memberEmails.add(member.email);

      for (const inv of state.invitations) pendingInviteEmails.add(inv.email);
    }

    return { memberEmails, pendingInviteEmails };
  }, [state]);

  const parsedBulk = useMemo(
    () => parseBulkInviteText(bulkText, existingEmails),
    [bulkText, existingEmails],
  );

  const bulkRecipientsReady = useMemo(
    () => parsedBulk.valid.filter((entry) => !bulkRemoved.has(entry.email)),
    [parsedBulk.valid, bulkRemoved],
  );

  const effectiveShareWsUrl = state?.publicWsUrl ?? wsUrl;

  function buildCurrentShareUrl(): string | null {
    const linkAccess = state?.linkAccess ?? "team";

    if (linkAccess === "team") {
      return buildShareLink({
        webBaseUrl: currentWebBaseUrl(),
        roomId,
        wsUrl: effectiveShareWsUrl,
      });
    }

    const shareToken =
      state?.activeShareLink?.token !== undefined
        ? Redacted.make(state.activeShareLink.token)
        : cachedShareToken;

    if (shareToken === null) return null;

    return buildShareLink({
      webBaseUrl: currentWebBaseUrl(),
      roomId,
      wsUrl: effectiveShareWsUrl,
      shareToken,
    });
  }

  async function handleCopyLink() {
    setError(null);
    let url = buildCurrentShareUrl();

    // If an admin switched to "anyone" in a fresh browser tab without the cached secret, rotate to mint one.
    if (url === null && isAdmin) {
      const auth = collab.resolveAuthTokens();

      if (auth.token !== undefined) {
        setBusy(true);

        const rotated = await updateRoomSharing({
          httpUrl,
          roomId,
          token: auth.token,
          rotateShareLink: true,
        });

        setBusy(false);

        if (rotated.ok && rotated.data.newShareToken !== null) {
          setCachedShareToken(rotated.data.newShareToken);
          url = buildShareLink({
            webBaseUrl: currentWebBaseUrl(),
            roomId,
            wsUrl: effectiveShareWsUrl,
            shareToken: rotated.data.newShareToken,
          });
          void loadSharing();
        }
      }
    }

    if (url === null) {
      setError("Ask a team Admin to generate a share link.");

      return;
    }

    const ok = await copyToClipboard(url);
    setCopiedLink(ok);
    setFeedback(ok ? "Share link copied to clipboard." : "Share link: " + url);

    if (ok) {
      setTimeout(() => setCopiedLink(false), 2000);
    }
  }

  async function handleLinkAccessChange(next: LinkAccess) {
    const auth = collab.resolveAuthTokens();

    if (!isAdmin || auth.token === undefined || busy) return;
    setBusy(true);
    setError(null);
    setFeedback(null);

    const result = await updateRoomSharing({
      httpUrl,
      roomId,
      token: auth.token,
      linkAccess: next,
    });

    setBusy(false);

    if (!result.ok) {
      setError(result.error.message);

      return;
    }

    if (result.data.newShareToken !== null) {
      setCachedShareToken(result.data.newShareToken);
    }

    setFeedback(
      next === "anyone"
        ? "Anyone with the link can now view this document."
        : "Restricted to team members only. Anonymous visitors were disconnected.",
    );

    await loadSharing();
  }

  async function handleRotateLink() {
    const auth = collab.resolveAuthTokens();

    if (!isAdmin || auth.token === undefined || busy) return;
    setBusy(true);
    setError(null);

    const result = await updateRoomSharing({
      httpUrl,
      roomId,
      token: auth.token,
      rotateShareLink: true,
    });

    setBusy(false);

    if (!result.ok) {
      setError(result.error.message);

      return;
    }

    setCachedShareToken(result.data.newShareToken);
    setFeedback("Created a new public link and revoked the previous link.");
    await loadSharing();
  }

  async function handleRevokeLink() {
    const auth = collab.resolveAuthTokens();

    if (!isAdmin || auth.token === undefined || busy) return;
    setBusy(true);
    setError(null);

    const result = await updateRoomSharing({
      httpUrl,
      roomId,
      token: auth.token,
      revokeShareLink: true,
    });

    setBusy(false);

    if (!result.ok) {
      setError(result.error.message);

      return;
    }

    setCachedShareToken(null);
    setFeedback("Public share link revoked. Anonymous visitors were disconnected.");
    await loadSharing();
  }

  async function handleRoleChange(memberId: MemberId, nextRole: AccessRole) {
    const auth = collab.resolveAuthTokens();

    if (!isAdmin || auth.token === undefined || busy) return;
    setBusy(true);
    setError(null);

    const result = await updateTeamMemberRole({
      httpUrl,
      roomId,
      token: auth.token,
      memberId,
      role: nextRole,
    });

    setBusy(false);

    if (!result.ok) {
      setError(result.error.message);

      return;
    }

    setFeedback("Updated " + result.data.member.displayName + " to " + ROLE_LABELS[nextRole] + ".");
    await loadSharing();
  }

  async function handleRemoveMember(memberId: MemberId, displayName: string) {
    const auth = collab.resolveAuthTokens();

    if (!isAdmin || auth.token === undefined || busy) return;
    setBusy(true);
    setError(null);

    const result = await removeTeamMember({
      httpUrl,
      roomId,
      token: auth.token,
      memberId,
    });

    setBusy(false);

    if (!result.ok) {
      setError(result.error.message);

      return;
    }

    setFeedback("Removed " + displayName + " from the team.");
    await loadSharing();
  }

  async function submitInvitations(
    recipients: readonly {
      readonly email: EmailAddress;
      readonly displayName?: string;
      readonly role: AccessRole;
    }[],
  ) {
    const auth = collab.resolveAuthTokens();

    if (!isAdmin || auth.token === undefined || busy || recipients.length === 0) return;
    setBusy(true);
    setError(null);
    setFeedback(null);

    const result = await sendRoomInvitations({
      httpUrl,
      roomId,
      token: auth.token,
      recipients,
      editorBaseUrl: currentWebBaseUrl(),
    });

    setBusy(false);

    if (!result.ok) {
      setError(result.error.message);

      return;
    }

    const sentCount = result.data.created.length;
    const skippedCount = result.data.skipped.length;

    setFeedback(
      "Sent " +
        String(sentCount) +
        (sentCount === 1 ? " invitation" : " invitations") +
        (skippedCount > 0 ? " (" + String(skippedCount) + " duplicate skipped)." : "."),
    );

    setSingleInput("");
    setBulkText("");
    setBulkRemoved(new Set());
    setBulkRoleOverrides(new Map());
    await loadSharing();
  }

  async function handleSingleInviteSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (singleInput.trim().length === 0) return;

    if (isMultipleInviteInput(singleInput)) {
      setBulkText(singleInput);
      setBulkDefaultRole(singleRole);
      setSingleInput("");
      setInviteTab("bulk");

      return;
    }

    const parsed = parseBulkInviteText(singleInput, existingEmails);

    if (parsed.malformed.length > 0) {
      setError(parsed.malformed[0]?.reason ?? "Enter a valid email address.");

      return;
    }

    if (parsed.duplicates.length > 0) {
      const dup = parsed.duplicates[0];
      setError(
        dup !== undefined
          ? dup.email + ": " + DUPLICATE_REASON_LABELS[dup.reason] + "."
          : "Address already invited.",
      );

      return;
    }

    const recipient = parsed.valid[0];

    if (recipient === undefined) return;

    await submitInvitations([
      {
        email: recipient.email,
        ...(recipient.displayName !== undefined && { displayName: recipient.displayName }),
        role: singleRole,
      },
    ]);
  }

  async function handleBulkSend() {
    await submitInvitations(
      bulkRecipientsReady.map((entry) => ({
        email: entry.email,
        ...(entry.displayName !== undefined && { displayName: entry.displayName }),
        role: bulkRoleOverrides.get(entry.email) ?? bulkDefaultRole,
      })),
    );
  }

  async function handleRevokeInvitation(invitationId: InvitationId) {
    const auth = collab.resolveAuthTokens();

    if (!isAdmin || auth.token === undefined || busy) return;
    setBusy(true);
    setError(null);

    const result = await revokeRoomInvitation({
      httpUrl,
      roomId,
      token: auth.token,
      invitationId,
    });

    setBusy(false);

    if (!result.ok) {
      setError(result.error.message);

      return;
    }

    setFeedback("Invitation revoked.");
    await loadSharing();
  }

  async function handleCreateAgentCredential(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const auth = collab.resolveAuthTokens();
    const trimmed = agentName.trim();

    if (!canManageAgents || auth.token === undefined || busy || trimmed.length === 0) return;

    const expiryEntry = AGENT_EXPIRY_OPTIONS.find((opt) => opt.value === agentExpiry);
    const expiresInMs = expiryEntry?.ms ?? null;

    setBusy(true);
    setError(null);
    setFeedback(null);

    const result = await createAgentCredential({
      httpUrl,
      roomId,
      token: auth.token,
      name: trimmed,
      role: agentRole,
      ...(expiresInMs !== null && { expiresInMs }),
    });

    setBusy(false);

    if (!result.ok) {
      setError(result.error.message);

      return;
    }

    setAgentName("");
    setRevealedAgentToken({
      name: result.data.credential.name,
      role: result.data.credential.role,
      mcpUrl: result.data.mcpUrl,
      token: result.data.token,
    });
    setCopiedAgentToken(false);
    setFeedback("Created remote MCP token for " + result.data.credential.name + ".");
    await loadSharing();
  }

  async function handleCopyAgentToken() {
    if (revealedAgentToken === null) return;
    const ok = await copyToClipboard(Redacted.value(revealedAgentToken.token));
    setCopiedAgentToken(ok);
    setFeedback(
      ok
        ? "Agent token copied to clipboard."
        : "Copy failed; select the token manually before closing.",
    );

    if (ok) setTimeout(() => setCopiedAgentToken(false), 2000);
  }

  async function handleCreateSignInCode() {
    const auth = collab.resolveAuthTokens();

    if (!canManageAgents || auth.token === undefined || busy) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    const result = await createAgentSignInCode({ httpUrl, roomId, token: auth.token });
    setBusy(false);

    if (!result.ok) {
      setError(result.error.message);

      return;
    }

    setSignInCode(result.code);
  }

  async function handleCopySignInCode(code: Redacted.Redacted) {
    const ok = await copyToClipboard(Redacted.value(code));

    setFeedback(
      ok ? "Sign-in code copied to clipboard." : "Copy failed; select the code to copy it.",
    );
  }

  async function handleRevokeAgentCredential(credentialId: AgentCredentialId, name: string) {
    const auth = collab.resolveAuthTokens();

    if (auth.token === undefined || busy) return;
    setBusy(true);
    setError(null);
    setFeedback(null);

    const result = await revokeAgentCredential({
      httpUrl,
      roomId,
      token: auth.token,
      credentialId,
    });

    setBusy(false);

    if (!result.ok) {
      setError(result.error.message);

      return;
    }

    setRevealedAgentToken((current) => (current?.name === name ? null : current));
    setFeedback("Revoked remote MCP token for " + name + ".");
    await loadSharing();
  }

  const effectiveRole = state?.currentUser.role ?? role;
  const linkAccess = state?.linkAccess ?? "team";
  const adminCount = state?.members.filter((m) => m.role === "admin").length ?? 0;

  return (
    <div className="share-stack">
      <div className="share-header">
        <div className="share-title-group">
          <h2 id={titleId}>
            <Share2 aria-hidden="true" />
            Share &ldquo;{designName}&rdquo;
          </h2>
          <span className="share-role-badge" data-role={effectiveRole}>
            {ROLE_LABELS[effectiveRole]}
          </span>
        </div>
        <button type="button" className="share-close" aria-label="Close" onClick={close}>
          <X aria-hidden="true" />
        </button>
      </div>

      {loading ? <p className="share-hint">Loading sharing settings…</p> : null}

      <div className="share-section">
        <div className="share-section-header">
          <span className="share-section-title">General access</span>
        </div>

        <div className="share-access-options" role="radiogroup" aria-label="Link access">
          <label
            className="share-access-option"
            aria-label="Anyone with the link can access"
            data-selected={linkAccess === "anyone" ? "true" : "false"}
            data-disabled={!isAdmin ? "true" : "false"}
          >
            <input
              type="radio"
              name="room-link-access"
              checked={linkAccess === "anyone"}
              disabled={!isAdmin || busy}
              onChange={() => {
                void handleLinkAccessChange("anyone");
              }}
            />
            <Globe size={15} aria-hidden="true" />
            <span className="share-access-copy">
              <strong>Anyone with the link can access</strong>
              <span>People outside the team and anonymous visitors can view only.</span>
            </span>
          </label>

          <label
            className="share-access-option"
            aria-label="Only team members can access"
            data-selected={linkAccess === "team" ? "true" : "false"}
            data-disabled={!isAdmin ? "true" : "false"}
          >
            <input
              type="radio"
              name="room-link-access"
              checked={linkAccess === "team"}
              disabled={!isAdmin || busy}
              onChange={() => {
                void handleLinkAccessChange("team");
              }}
            />
            <Lock size={15} aria-hidden="true" />
            <span className="share-access-copy">
              <strong>Only team members can access</strong>
              <span>Invited team members can open this document with their role.</span>
            </span>
          </label>
        </div>

        <div className="share-actions" style={{ justifyContent: "space-between" }}>
          <button
            type="button"
            className="share-btn share-btn-primary"
            data-testid="copy-share-link"
            disabled={busy || loading}
            onClick={() => {
              void handleCopyLink();
            }}
          >
            {copiedLink ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            {copiedLink ? "Copied link" : "Copy link"}
          </button>

          {isAdmin && linkAccess === "anyone" ? (
            <div className="share-row">
              <button
                type="button"
                className="share-btn share-btn-secondary share-btn-icon"
                data-testid="rotate-share-link"
                disabled={busy}
                onClick={() => {
                  void handleRotateLink();
                }}
              >
                <RefreshCw size={13} aria-hidden="true" />
                Reset link
              </button>
              <button
                type="button"
                className="share-btn share-btn-danger share-btn-icon"
                data-testid="revoke-share-link"
                disabled={busy}
                onClick={() => {
                  void handleRevokeLink();
                }}
              >
                <Trash2 size={13} aria-hidden="true" />
                Revoke link
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {isAdmin && state?.teamId !== null ? (
        <div className="share-section">
          <div className="share-section-header">
            <span className="share-section-title">Invite teammates</span>
            <div className="share-tabs" role="tablist" aria-label="Invite mode">
              <button
                type="button"
                role="tab"
                className="share-tab"
                aria-selected={inviteTab === "single"}
                onClick={() => {
                  setInviteTab("single");
                  setError(null);
                }}
              >
                Single
              </button>
              <button
                type="button"
                role="tab"
                className="share-tab"
                data-testid="bulk-invite-tab"
                aria-selected={inviteTab === "bulk"}
                onClick={() => {
                  setInviteTab("bulk");
                  setError(null);
                }}
              >
                Bulk invite
              </button>
            </div>
          </div>

          {inviteTab === "single" ? (
            <form
              className="share-row"
              noValidate
              onSubmit={(event) => {
                void handleSingleInviteSubmit(event);
              }}
            >
              <input
                id={quickEmailId}
                className="share-input"
                type="text"
                aria-label="Invite email address"
                placeholder="teammate@example.test or paste a list…"
                value={singleInput}
                onChange={(event) => {
                  const val = event.currentTarget.value;
                  setError(null);

                  if (isMultipleInviteInput(val)) {
                    setBulkText(val);
                    setBulkDefaultRole(singleRole);
                    setSingleInput("");
                    setInviteTab("bulk");

                    return;
                  }

                  setSingleInput(val);
                }}
              />
              <select
                className="share-select"
                aria-label="Invite role"
                value={singleRole}
                onChange={(event) => {
                  const val = event.currentTarget.value;

                  if (val === "admin" || val === "editor" || val === "viewer") setSingleRole(val);
                }}
              >
                <option value="editor">Editor</option>
                <option value="viewer">Viewer</option>
                <option value="admin">Admin</option>
              </select>
              <button
                type="submit"
                className="share-btn share-btn-primary"
                disabled={busy || singleInput.trim().length === 0}
              >
                <UserPlus size={14} aria-hidden="true" />
                Invite
              </button>
            </form>
          ) : (
            <div className="share-stack" style={{ gap: 10 }}>
              <div className="share-field">
                <label htmlFor={bulkTextareaId}>
                  Paste email addresses (commas, semicolons, new lines, or &ldquo;Name
                  &lt;address&gt;&rdquo;)
                </label>
                <textarea
                  id={bulkTextareaId}
                  className="share-textarea"
                  data-testid="bulk-invite-input"
                  placeholder={
                    "Alice Example <alice@example.test>, bob@example.com\ncarol@example.test"
                  }
                  value={bulkText}
                  onChange={(event) => {
                    setBulkText(event.currentTarget.value);
                    setBulkRemoved(new Set());
                    setError(null);
                  }}
                />
              </div>

              <div className="share-row" style={{ justifyContent: "space-between" }}>
                <label
                  className="share-hint"
                  style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                >
                  Default role:
                  <select
                    className="share-select"
                    aria-label="Bulk default role"
                    value={bulkDefaultRole}
                    onChange={(event) => {
                      const val = event.currentTarget.value;

                      if (val === "admin" || val === "editor" || val === "viewer") {
                        setBulkDefaultRole(val);
                      }
                    }}
                  >
                    <option value="editor">Editor</option>
                    <option value="viewer">Viewer</option>
                    <option value="admin">Admin</option>
                  </select>
                </label>
              </div>

              {bulkRecipientsReady.length > 0 ? (
                <div className="share-preview-group" data-testid="bulk-invite-valid">
                  <span className="share-preview-heading">
                    Ready to invite ({bulkRecipientsReady.length})
                  </span>
                  <div className="share-list">
                    {bulkRecipientsReady.map((entry) => {
                      const entryRole = bulkRoleOverrides.get(entry.email) ?? bulkDefaultRole;

                      return (
                        <div key={entry.email} className="share-list-item">
                          <div className="share-member-info">
                            {entry.displayName !== undefined ? (
                              <span className="share-member-name">{entry.displayName}</span>
                            ) : null}
                            <span className="share-member-email">{entry.email}</span>
                          </div>
                          <div className="share-item-actions">
                            <select
                              className="share-select"
                              aria-label={"Role for " + entry.email}
                              value={entryRole}
                              onChange={(event) => {
                                const val = event.currentTarget.value;

                                if (val === "admin" || val === "editor" || val === "viewer") {
                                  setBulkRoleOverrides((prev) => {
                                    const next = new Map(prev);
                                    next.set(entry.email, val);

                                    return next;
                                  });
                                }
                              }}
                            >
                              <option value="editor">Editor</option>
                              <option value="viewer">Viewer</option>
                              <option value="admin">Admin</option>
                            </select>
                            <button
                              type="button"
                              className="share-btn share-btn-secondary share-btn-icon"
                              aria-label={"Remove " + entry.email}
                              onClick={() => {
                                setBulkRemoved((prev) => new Set(prev).add(entry.email));
                              }}
                            >
                              <X size={13} aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {parsedBulk.duplicates.length > 0 ? (
                <div className="share-preview-group" data-testid="bulk-invite-duplicates">
                  <span className="share-preview-heading" data-kind="duplicate">
                    Duplicates skipped ({parsedBulk.duplicates.length})
                  </span>
                  <div className="share-list">
                    {parsedBulk.duplicates.map((dup, index) => (
                      <div
                        key={dup.email + "-" + String(index)}
                        className="share-issue-item"
                        data-kind="duplicate"
                      >
                        <span>{dup.raw}</span>
                        <span>{DUPLICATE_REASON_LABELS[dup.reason]}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {parsedBulk.malformed.length > 0 ? (
                <div className="share-preview-group" data-testid="bulk-invite-malformed">
                  <span className="share-preview-heading" data-kind="malformed">
                    Malformed entries ({parsedBulk.malformed.length})
                  </span>
                  <div className="share-list">
                    {parsedBulk.malformed.map((bad, index) => (
                      <div
                        key={bad.raw + "-" + String(index)}
                        className="share-issue-item"
                        data-kind="malformed"
                      >
                        <span>{bad.raw}</span>
                        <span>{bad.reason}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="share-actions">
                <button
                  type="button"
                  className="share-btn share-btn-primary"
                  data-testid="send-bulk-invites"
                  disabled={busy || bulkRecipientsReady.length === 0}
                  onClick={() => {
                    void handleBulkSend();
                  }}
                >
                  <Mail size={14} aria-hidden="true" />
                  Send {bulkRecipientsReady.length}{" "}
                  {bulkRecipientsReady.length === 1 ? "invitation" : "invitations"}
                </button>
              </div>
            </div>
          )}
        </div>
      ) : null}

      {state !== null && state.members.length > 0 ? (
        <div className="share-section">
          <div className="share-section-header">
            <span className="share-section-title">Team members ({state.members.length})</span>
          </div>
          <div className="share-list" data-testid="share-members-list">
            {state.members.map((member) => {
              const isSelf = member.principalId === state.currentUser.principalId;
              const isLastAdmin = member.role === "admin" && adminCount <= 1;

              return (
                <div
                  key={member.memberId}
                  className="share-list-item"
                  data-member-email={member.email}
                >
                  <div className="share-member-info">
                    <span className="share-member-name">
                      {member.displayName}
                      {isSelf ? " (You)" : ""}
                    </span>
                    <span className="share-member-email">{member.email}</span>
                  </div>
                  <div className="share-item-actions">
                    {isAdmin ? (
                      <>
                        <select
                          className="share-select"
                          aria-label={"Role for " + member.displayName}
                          value={member.role}
                          disabled={busy || isLastAdmin}
                          onChange={(event) => {
                            const val = event.currentTarget.value;

                            if (val === "admin" || val === "editor" || val === "viewer") {
                              void handleRoleChange(member.memberId, val);
                            }
                          }}
                        >
                          <option value="admin">Admin</option>
                          <option value="editor">Editor</option>
                          <option value="viewer">Viewer</option>
                        </select>
                        <button
                          type="button"
                          className="share-btn share-btn-danger share-btn-icon"
                          aria-label={"Remove " + member.displayName}
                          disabled={busy || isLastAdmin}
                          onClick={() => {
                            void handleRemoveMember(member.memberId, member.displayName);
                          }}
                        >
                          <Trash2 size={13} aria-hidden="true" />
                        </button>
                      </>
                    ) : (
                      <span className="share-role-badge" data-role={member.role}>
                        {ROLE_LABELS[member.role]}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {isAdmin && state !== null && state.invitations.length > 0 ? (
        <div className="share-section">
          <div className="share-section-header">
            <span className="share-section-title">
              Pending invitations ({state.invitations.length})
            </span>
          </div>
          <div className="share-list" data-testid="share-pending-invitations">
            {state.invitations.map((inv) => (
              <div key={inv.invitationId} className="share-list-item">
                <div className="share-member-info">
                  <span className="share-member-name">{inv.displayName ?? inv.email}</span>
                  <span className="share-member-email">
                    {inv.email} · {ROLE_LABELS[inv.role]}
                  </span>
                </div>
                <button
                  type="button"
                  className="share-btn share-btn-danger share-btn-icon"
                  disabled={busy}
                  onClick={() => {
                    void handleRevokeInvitation(inv.invitationId);
                  }}
                >
                  Revoke
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {(canManageAgents || agentCreds.length > 0) && state !== null && state.teamId !== null ? (
        <div className="share-section" data-testid="agent-credentials-section">
          <div className="share-section-header">
            <span className="share-section-title">
              <Bot size={13} aria-hidden="true" style={{ verticalAlign: "-2px", marginRight: 5 }} />
              Remote MCP agents
            </span>
            <code className="share-agent-url" data-testid="agent-mcp-url">
              {agentMcpUrl}
            </code>
          </div>

          {canManageAgents ? (
            <>
              <p className="share-hint">
                Issue a document-scoped token so a cloud MCP agent can read or edit this file while
                no editor is open. Send it in the <code>Authorization: Bearer</code> header.
              </p>

              <form
                className="share-agent-form"
                noValidate
                onSubmit={(event) => {
                  void handleCreateAgentCredential(event);
                }}
              >
                <input
                  className="share-input"
                  type="text"
                  aria-label="Agent name"
                  placeholder="Agent name"
                  value={agentName}
                  onChange={(event) => setAgentName(event.currentTarget.value)}
                />
                <select
                  className="share-select"
                  aria-label="Agent role"
                  value={agentRole}
                  onChange={(event) => {
                    const val = event.currentTarget.value;

                    if (val === "viewer" || val === "editor") setAgentRole(val);
                  }}
                >
                  <option value="editor">Editor</option>
                  <option value="viewer">Viewer</option>
                </select>
                <select
                  className="share-select"
                  aria-label="Agent expiry"
                  value={agentExpiry}
                  onChange={(event) => setAgentExpiry(event.currentTarget.value)}
                >
                  {AGENT_EXPIRY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="share-btn share-btn-primary"
                  data-testid="create-agent-credential"
                  disabled={busy || agentName.trim().length === 0}
                >
                  <KeyRound size={13} aria-hidden="true" />
                  Create token
                </button>
              </form>

              {revealedAgentToken !== null ? (
                <output className="share-agent-reveal" data-testid="agent-token-reveal">
                  <div className="share-agent-reveal-header">
                    <strong>
                      Token for {revealedAgentToken.name} ({ROLE_LABELS[revealedAgentToken.role]})
                    </strong>
                    <span>Shown once — copy it now.</span>
                  </div>
                  <div className="share-row">
                    <code className="share-agent-token-code" data-testid="agent-token-value">
                      {Redacted.value(revealedAgentToken.token)}
                    </code>
                    <button
                      type="button"
                      className="share-btn share-btn-primary share-btn-icon"
                      data-testid="copy-agent-token"
                      onClick={() => {
                        void handleCopyAgentToken();
                      }}
                    >
                      {copiedAgentToken ? (
                        <Check size={13} aria-hidden="true" />
                      ) : (
                        <Copy size={13} aria-hidden="true" />
                      )}
                      {copiedAgentToken ? "Copied" : "Copy token"}
                    </button>
                    <button
                      type="button"
                      className="share-btn share-btn-secondary share-btn-icon"
                      onClick={() => setRevealedAgentToken(null)}
                    >
                      Dismiss
                    </button>
                  </div>
                </output>
              ) : null}

              <div className="share-row">
                <p className="share-hint">
                  Some agents open a sign-in page instead of taking a token. Enter a code there.
                </p>
                <button
                  type="button"
                  className="share-btn share-btn-secondary"
                  disabled={busy}
                  onClick={() => {
                    void handleCreateSignInCode();
                  }}
                >
                  Get sign-in code
                </button>
              </div>

              {signInCode !== null ? (
                <output className="share-agent-reveal" data-testid="agent-sign-in-code">
                  <div className="share-agent-reveal-header">
                    <strong>Sign-in code</strong>
                    <span>Works once, for 10 minutes.</span>
                  </div>
                  <div className="share-row">
                    <code className="share-agent-token-code">{Redacted.value(signInCode)}</code>
                    <button
                      type="button"
                      className="share-btn share-btn-primary share-btn-icon"
                      onClick={() => {
                        void handleCopySignInCode(signInCode);
                      }}
                    >
                      <Copy size={13} aria-hidden="true" />
                      Copy code
                    </button>
                  </div>
                </output>
              ) : null}
            </>
          ) : (
            <p className="share-hint">
              You are a Viewer now, so your agents can only read. You can still revoke them.
            </p>
          )}

          {agentCreds.length > 0 ? (
            <div className="share-list" data-testid="agent-credentials-list">
              {agentCreds.map((cred) => (
                <div
                  key={cred.credentialId}
                  className="share-list-item"
                  data-agent-credential-id={cred.credentialId}
                  data-agent-status={cred.status}
                >
                  <div className="share-member-info">
                    <span className="share-member-name">
                      {cred.name}{" "}
                      <span className="share-role-badge" data-role={cred.role}>
                        {ROLE_LABELS[cred.role]}
                      </span>
                      {cred.status !== "active" ? (
                        <span className="share-status-badge" data-status={cred.status}>
                          {cred.status === "revoked" ? "Revoked" : "Expired"}
                        </span>
                      ) : null}
                    </span>
                    <span className="share-member-email">
                      By {cred.createdByName} ·{" "}
                      {cred.lastUsedAt !== null
                        ? "Last used " + formatTimestamp(cred.lastUsedAt)
                        : "Never used"}
                      {cred.expiresAt !== null
                        ? " · Expires " + formatTimestamp(cred.expiresAt)
                        : ""}
                    </span>
                  </div>
                  {cred.status === "active" && cred.canRevoke ? (
                    <button
                      type="button"
                      className="share-btn share-btn-danger share-btn-icon"
                      data-testid="revoke-agent-credential"
                      aria-label={"Revoke " + cred.name}
                      disabled={busy}
                      onClick={() => {
                        void handleRevokeAgentCredential(cred.credentialId, cred.name);
                      }}
                    >
                      Revoke
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          ) : (
            <p className="share-hint">No agent tokens created for this document yet.</p>
          )}
        </div>
      ) : null}

      {error !== null ? (
        <p className="share-error" role="alert">
          {error}
        </p>
      ) : null}

      {feedback !== null ? <output className="share-success">{feedback}</output> : null}

      <DesktopApprovedServersSection
        servers={approvedServers}
        busy={busy || removingServer}
        onRemove={onRemoveServer}
      />

      <div className="share-actions" style={{ justifyContent: "space-between" }}>
        <button
          type="button"
          className="share-btn share-btn-secondary"
          data-testid="leave-room-button"
          disabled={busy || removingServer}
          onClick={() => {
            onLeaveRoom();
            close();
          }}
        >
          Leave room
        </button>
        <button type="button" className="share-btn share-btn-secondary" onClick={close}>
          Done
        </button>
      </div>
    </div>
  );
}

/** Modal dialog for inspecting and redeeming a one-time invitation link (`#invite=...`). */
export function AcceptInviteDialog({
  invite,
  close,
  desktop,
}: {
  readonly invite: InviteLinkConfig;
  readonly close: () => void;
  readonly desktop?: DesktopShareContext | undefined;
}): ReactElement {
  const titleId = useId();
  const nameId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [loading, setLoading] = useState(true);
  const [preview, setPreview] = useState<InvitationInspectPreview | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useLayoutEffect(() => {
    const node = dialogRef.current;
    node?.showModal();

    return () => node?.close();
  }, []);

  useEffect(() => {
    // Strip the one-time token from the browser hash immediately so it never sits in history.
    clearBrowserHashIfWeb();
    const controller = new AbortController();

    void (async () => {
      const result = await inspectInvitation({
        httpUrl: invite.httpUrl,
        inviteToken: invite.inviteToken,
      });

      if (controller.signal.aborted) return;
      setLoading(false);

      if (!result.ok) {
        setError(result.error.message);

        return;
      }

      setPreview(result.data);
      setDisplayName(result.data.displayName ?? "");
    })();

    return () => {
      controller.abort();
    };
  }, [invite]);

  async function handleAccept(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (submitting || preview === null) return;

    if (desktopPreload !== undefined && desktop?.dirty === true && !collab.isCollaborative()) {
      const discard = await desktopPreload.confirm({
        message: "Discard unsaved changes before joining this room?",
        detail: "Your unsaved local edits will be lost if you switch this tab into a room.",
        confirmLabel: "Discard",
        cancelLabel: "Cancel",
      });

      if (!discard) return;
    }

    setSubmitting(true);
    setError(null);

    const accepted = await acceptInvitation({
      httpUrl: invite.httpUrl,
      inviteToken: invite.inviteToken,
      ...(displayName.trim().length > 0 && { displayName: displayName.trim() }),
    });

    if (!accepted.ok) {
      setSubmitting(false);
      setError(accepted.error.message);

      return;
    }

    const targetRoomId = accepted.data.roomId ?? invite.roomId;

    if (targetRoomId !== null) {
      const config: RoomConfig = {
        roomId: targetRoomId,
        token: accepted.data.sessionToken,
        tokenKind: "member",
        wsUrl: invite.wsUrl,
        httpUrl: invite.httpUrl,
        name: accepted.data.member.displayName,
        color: peerColorFor(accepted.data.member.principalId),
      };

      desktop?.onEnterRoom(config);
      updateBrowserRoomHashIfWeb(targetRoomId, invite.wsUrl);
      await collab.openRoom(config);
    }

    setSubmitting(false);
    close();
  }

  function handleCancel() {
    if (!collab.isCollaborative()) desktop?.onReleaseUnusedCollabOrigin();
    close();
  }

  return (
    <dialog
      ref={dialogRef}
      className="share-dialog"
      data-testid="accept-invite-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();

        if (!submitting) handleCancel();
      }}
    >
      <div className="share-stack">
        <div className="share-header">
          <div className="share-title-group">
            <h2 id={titleId}>
              <Mail aria-hidden="true" />
              Team invitation
            </h2>
          </div>
          <button
            type="button"
            className="share-close"
            aria-label="Close"
            disabled={submitting}
            onClick={handleCancel}
          >
            <X aria-hidden="true" />
          </button>
        </div>

        {loading ? <p className="share-hint">Checking invitation link…</p> : null}

        {!loading && error !== null ? (
          <>
            <p className="share-error" role="alert" data-testid="invite-error">
              {error}
            </p>
            <div className="share-actions">
              <button
                type="button"
                className="share-btn share-btn-secondary"
                onClick={handleCancel}
              >
                Close
              </button>
            </div>
          </>
        ) : null}

        {!loading && preview !== null ? (
          <form
            className="share-stack"
            noValidate
            onSubmit={(event) => {
              void handleAccept(event);
            }}
          >
            <div className="share-notice" role="note">
              <UserPlus aria-hidden="true" />
              <div>
                You&rsquo;re invited to join <strong>{preview.teamName}</strong> as{" "}
                <strong>{ROLE_LABELS[preview.role]}</strong> ({preview.email}).
              </div>
            </div>

            <div className="share-field">
              <label htmlFor={nameId}>Display name</label>
              <input
                id={nameId}
                className="share-input"
                type="text"
                placeholder="How teammates will see you"
                value={displayName}
                onChange={(event) => setDisplayName(event.currentTarget.value)}
              />
            </div>

            <div className="share-actions">
              <button
                type="button"
                className="share-btn share-btn-secondary"
                disabled={submitting}
                onClick={handleCancel}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="share-btn share-btn-primary"
                data-testid="accept-invite-submit"
                disabled={submitting}
              >
                {submitting ? "Joining…" : "Accept invitation"}
              </button>
            </div>
          </form>
        ) : null}
      </div>
    </dialog>
  );
}

/** Prominent alert banner rendered when a room link is invalid, revoked, expired, or team-only. */
export function CollabAccessBanner({
  error,
  hasUnsyncedBackup,
  onDownloadBackup,
  onLeaveRoom,
}: {
  readonly error: CollabAccessError;
  readonly hasUnsyncedBackup: boolean;
  readonly onDownloadBackup: () => void;
  readonly onLeaveRoom: () => void;
}): ReactElement {
  return (
    <div
      className="collab-access-banner"
      role="alert"
      data-testid="collab-access-error"
      data-error-code={error.code}
    >
      <div className="collab-access-banner-body">
        <AlertTriangle aria-hidden="true" />
        <div>
          <strong>{error.title}</strong>
          <p>{error.message}</p>
        </div>
      </div>
      <div className="collab-access-banner-actions">
        {hasUnsyncedBackup ? (
          <button
            type="button"
            className="share-btn share-btn-secondary share-btn-icon"
            onClick={onDownloadBackup}
          >
            <Download size={13} aria-hidden="true" />
            Download copy
          </button>
        ) : null}
        <button
          type="button"
          className="share-btn share-btn-secondary share-btn-icon"
          onClick={onLeaveRoom}
        >
          Local editor
        </button>
      </div>
    </div>
  );
}
