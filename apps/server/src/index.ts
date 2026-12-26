export {
  AccessDenied,
  AccessDeniedCode,
  Service as AccessService,
  hashSecretToken,
  makeTokenAccess,
  tokenAccessLayer,
  type AccessGrant,
  type AuthSource,
  type AuthorizeInput,
  type ConnectionIdentity,
  type Interface as AccessInterface,
} from "./access.ts";

export {
  InvalidPatchError,
  openRoomStore,
  RoomNotFound,
  StorageError,
  type CommitResult,
  type LoadedRoom,
  type RoomStore,
  type RoomStoreOptions,
  type TokenRecord,
} from "./storage.ts";

export {
  LastAdminRequired,
  MemberNotFound,
  openMembersStore,
  RoomSharingNotFound,
  type ActiveShareLinkInfo,
  type MembersStore,
  type RoomSharingInfo,
  type SessionLookupResult,
  type ShareLinkLookupResult,
  type TeamMemberRecord,
} from "./members.ts";

export {
  InvalidInvitation,
  InvitationAlreadyUsed,
  InvitationExpired,
  InvitationNotFound,
  InvitationRevoked,
  openInvitationStore,
  type AcceptedInvitation,
  type InvitationPreview,
  type InvitationStore,
  type InvitationSummary,
  type InviteDeliveryFailure,
  type InviteRecipientInput,
  type SkippedInvitation,
} from "./invitations.ts";

export {
  fileMailSinkLayer,
  InviteMailMessage,
  MailDeliveryError,
  MailSender,
  makeFileMailSink,
  type MailSenderInterface,
} from "./mail-sink.ts";

export {
  AgentAuthDenied,
  AgentCredentialNotFound,
  AgentCredentialRole,
  effectiveAgentRole,
  openAgentCredentialsStore,
  roleRank,
  type AgentAuthGrant,
  type AgentCredentialStatus,
  type AgentCredentialSummary,
  type AgentCredentialsStore,
  type McpIdempotencyRecord,
} from "./agent-credentials.ts";

export {
  isSafeOAuthRedirectUri,
  isValidPkceChallenge,
  OAuthClientLimitReached,
  OAuthCodeReplayed,
  OAuthInvalidClient,
  OAuthInvalidGrant,
  openOAuthStore,
  type OAuthClientRecord,
  type OAuthStore,
} from "./oauth.ts";

export { makeSharingAccess, sharingAccessLayer } from "./sharing.ts";

export {
  startCollabServer,
  type CollabRateLimitOptions,
  type CollabServer,
  type CollabServerOptions,
  type CreatedRoom,
  type ServerExtensionContext,
} from "./server.ts";

export {
  resolveCommentAuthor,
  toAuthorSnapshot,
  type CommentAuthor,
  type CommentAuthorContext,
} from "./comments-author.ts";

export {
  openCommentStore,
  type CommentCommitResult,
  type CommentStore,
  type LoadedComments,
} from "./comments-store.ts";
