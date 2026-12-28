# 8. Links to the desktop app and offline edits by server

Accepted for `draftroom://` links to rooms, the choice between browser and desktop app, and the storage of edits that a server has not received.

## Context

A room ID is only unique on one server. A copied server has the same IDs, and a link can name any server. Offline edits were saved by room ID alone ([ADR 0002](0002-collaboration.md)), so a second server with the same ID could receive edits made for the first one.

A `draftroom://` link comes from outside the app. A page can send many of them, and a person can close a tab or a window while one opens.

## Decisions

### 1. Offline edits belong to a server and a room

Document edits are in IndexedDB `draftroom.collab.v3` and comment changes in `draftroom.comments.v2`. The keys are the server's HTTP origin, the room ID and, for a tab's queue, the client ID. `room-database.ts` holds the storage code for both, and `room-tab.ts` decides which saved identity a tab takes.

The saved copy of a room also has the room version that the app and the server had in common when the copy arrived in full (`copyVersion`). An app that later applies changes to the copy keeps that version, because the changes build on it. A copy from the earlier database has no version. When a server now has another version in common with the app, the app asks for the room in full again. See [the room decision](0002-collaboration.md).

The same server under another address counts as another server. Its edits wait under the address they were made on.

### 2. Older edits move only when their server is certain

The earlier databases (`draftroom.collab.v2`, `draftroom.comments.v1`) name no server. On the first start of this version the editor writes down which servers it knows for each room ID, from the saved access of desktop tabs and the cached share links of the tab. A room opened later cannot change this list.

- **One known server, and it is this one**: each queue is copied to the new database, then deleted from the old one. A failed copy leaves the old queue in place. Client IDs, operation numbers and lock names stay the same, so a repeated send is not applied twice and a tab of the earlier version that is still open keeps its queue.
- **Only other servers are known**: nothing is read or shown. The edits wait for their own server.
- **No server or several are known**: the edits stay in the old database and are never sent on their own. The room shows how many there are and names its server. The person can send them there, download a copy or leave them for later. A browser tab usually has no record of its server, so this is the normal case there.

Records that cannot be read are never deleted.

### 3. Refused edits stay saved

When access is lost, the edits that the server refused are offered as a download and also stay in the tab's queue. Better access sends them.

### 4. A link never lowers the access of an open tab

A link to a room that is already open selects its tab. If the link has another token, the editor asks the server which role that token gives. It changes the token only when the role is higher, or when the tab has no access now. The unsent edits stay with the tab and are sent with the new access.

### 5. A link never carries a sign-in

A link from a signed-in browser has `member=1`, which only says that its sender is signed in. If the desktop app has no session on that server and cannot edit, it says so and accepts an invitation link, which is the only way to sign in there. An existing member needs an invitation to another email address, because the server does not invite a member twice.

### 6. Links wait for their tab

The main process keeps the links to a tab's room until the editor asks for them, which it does once the room has loaded. The last link with a page decides which page opens. If the saved copy of the room does not have that page, the editor waits for the server.

### 7. Links are limited

`link-queue.ts` opens links one at a time. A link that is already waiting is not added again, at most five wait, and a failed link does not stop the next one. Closing a tab or a window while it loads is not a failure. After a refusal, links to the same server are ignored for five seconds. While five tabs from links have not shown a file in the last 30 seconds, further links open no tab. The app says when it ignored links for these limits.

### 8. The browser keeps the rooms it opened

With **Open links in desktop app** on, a browser tab remembers the rooms that it opened in `sessionStorage`. This covers **Continue here**, a shared file and an accepted invitation. A reload or a step back stays in the browser. Other tabs and other rooms still go to the desktop app.

### 9. The address follows the open document, and a link stays a link

In a browser, the address names the open file or room, its page and a single selected layer. The editor writes it with a mark in the history state and counts every change toward the browser's limit. An address without that mark is a link from a person. It stays until its document is open or another document is opened, and an open tab asks for a reload instead of following a link to another room.

A browser reads the address of a reload before the page can change it once more. The tab therefore keeps its document, page and layer in `sessionStorage` when it is left, without tokens. A reload of an address that the editor wrote opens the document in the browser's storage, and that page and layer if they belong to the document. A room ID counts together with its server here too, so a token never moves to another server.

### 10. Leaving a room never replaces a local file

A browser saves a design only into the file it belongs to. The session keeps the ID of that file next to the design, and it is empty while a room is open. The saving code refuses any other file.

When a browser tab leaves a room, `left-room.ts` decides where the content goes:

- **The room started from a file of this browser**: the file gets the last content of the room. Sharing writes a note for the server and the room, with the file's ID and a fingerprint of its content and comments. A reload and a later visit still find it. If the file was edited, renamed or commented since then, if it or a folder around it is in the archive, or if the note is missing, the file is not the room's anymore.
- **Any other room**: the content becomes a new file with a free name. The message names the file that was open before and says how to get back to it.
- **A person who can only view**: the same as above, because they can already download the room.
- **Access ended** (removed, revoked, expired or a refused link): no copy of another person's room stays. Unsent edits do, because the room offers the same copy as a download. A file that the room started from keeps the last content.
- **A room that is gone from its server**: the content stays, because this can be the last copy.
- **A room that never opened**: the file that was open before opens again, and nothing is written.
- **Storage is full**: the content stays on the canvas without a file. Every later edit tries to make the file again.

The file that was open before is the one that this tab showed when it went into the room, whatever other tabs opened since. A tab that loaded again inside the room no longer knows it and takes the last used file.

Joining a room clears the undo steps, because they belong to the file before it. Sharing the open file keeps them.

The comments of a room go with its content. A room that did not send all its comments cannot remove any from the file.

## Consequences

- An old edit in a browser is sent only after a person confirms its server.
- If a desktop tab used one room ID on two servers before this version, only the last server is known. The edits then move to that server.
- Someone who is a member already cannot sign the desktop app in with their own address. This needs a sign-in method on the server.
