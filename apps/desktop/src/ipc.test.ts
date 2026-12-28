import { Effect, Exit } from "effect";
import { describe, expect, it } from "vitest";
import {
  decodeCommandPayload,
  decodeConfirmPayload,
  decodeDialogPathPayload,
  decodeOpenExternalPayload,
  decodePrepareCollabServerPayload,
  decodePrintPdfPayload,
  decodeRemoveCollabServerPayload,
  decodeRoomStatePayload,
  decodeSaveResultPayload,
  decodeShellActionPayload,
  decodeSnapshotPayload,
  decodeTabStatePayload,
  ensureDraftroomExtension,
  extractDocumentPaths,
  extractLaunchTargets,
  extractProtocolUrls,
  navigationDecision,
} from "./ipc.ts";
import { buildApplicationMenuTemplate, buildTabContextMenuItems } from "./menu-template.ts";

const noop = () => {};

describe("desktop IPC decoding", () => {
  it("accepts valid command payloads and rejects unknown commands or excess keys", async () => {
    const valid = await Effect.runPromise(decodeCommandPayload({ command: "Save" }));
    expect(valid).toEqual({ command: "Save" });
    expect(await Effect.runPromise(decodeCommandPayload({ command: "Copy Link" }))).toEqual({
      command: "Copy Link",
    });

    const invalidInputs = [
      null,
      undefined,
      "Save",
      {},
      { command: "DeleteEverything" },
      { command: "Save", extra: true },
    ];

    const exits = await Promise.all(
      invalidInputs.map((invalid) => Effect.runPromiseExit(decodeCommandPayload(invalid))),
    );

    for (const exit of exits) expect(Exit.isFailure(exit)).toBe(true);
  });

  it("accepts valid open-external payloads and rejects empty or malformed payloads", async () => {
    const valid = await Effect.runPromise(
      decodeOpenExternalPayload({ url: "https://example.com/docs" }),
    );

    expect(valid).toEqual({ url: "https://example.com/docs" });

    const invalidInputs = [
      null,
      {},
      { url: "" },
      { url: 42 },
      { url: "https://example.com", extra: 1 },
    ];

    const exits = await Promise.all(
      invalidInputs.map((invalid) => Effect.runPromiseExit(decodeOpenExternalPayload(invalid))),
    );

    for (const exit of exits) expect(Exit.isFailure(exit)).toBe(true);
  });

  it("validates file dialog and confirmation IPC payloads", async () => {
    expect(await Effect.runPromise(decodeDialogPathPayload({}))).toEqual({});
    expect(
      await Effect.runPromise(decodeDialogPathPayload({ defaultPath: "/tmp/a.draftroom" })),
    ).toEqual({ defaultPath: "/tmp/a.draftroom" });
    expect(
      await Effect.runPromise(
        decodeConfirmPayload({
          message: "Replace file?",
          detail: "/tmp/a.draftroom",
          confirmLabel: "Replace",
          cancelLabel: "Cancel",
        }),
      ),
    ).toEqual({
      message: "Replace file?",
      detail: "/tmp/a.draftroom",
      confirmLabel: "Replace",
      cancelLabel: "Cancel",
    });

    const invalidDialog = await Promise.all(
      [null, { defaultPath: 42 }, { extra: true }].map((item) =>
        Effect.runPromiseExit(decodeDialogPathPayload(item)),
      ),
    );

    for (const exit of invalidDialog) expect(Exit.isFailure(exit)).toBe(true);

    const invalidConfirm = await Promise.all(
      [
        null,
        {},
        { message: "", confirmLabel: "OK" },
        { message: "OK", confirmLabel: "" },
        { message: "OK", confirmLabel: "Yes", extra: 1 },
      ].map((item) => Effect.runPromiseExit(decodeConfirmPayload(item))),
    );

    for (const exit of invalidConfirm) expect(Exit.isFailure(exit)).toBe(true);
  });

  it("normalizes save dialog paths to end with .draftroom", () => {
    expect(ensureDraftroomExtension("/tmp/Poster")).toBe("/tmp/Poster.draftroom");
    expect(ensureDraftroomExtension("/tmp/Poster.draftroom")).toBe("/tmp/Poster.draftroom");
    expect(ensureDraftroomExtension("/tmp/Poster.DRAFTROOM")).toBe("/tmp/Poster.DRAFTROOM");
  });

  it("validates tab state and shell action IPC payloads", async () => {
    expect(
      await Effect.runPromise(
        decodeTabStatePayload({
          title: "Poster",
          path: "/tmp/poster.draftroom",
          dirty: true,
          openFileDirty: false,
          hasSelection: false,
        }),
      ),
    ).toEqual({
      title: "Poster",
      path: "/tmp/poster.draftroom",
      dirty: true,
      openFileDirty: false,
      hasSelection: false,
    });

    expect(
      await Effect.runPromise(
        decodeShellActionPayload({ _tag: "ReorderTab", tabId: "tab-1", targetIndex: 2 }),
      ),
    ).toEqual({ _tag: "ReorderTab", tabId: "tab-1", targetIndex: 2 });

    const invalidTabStates = await Promise.all(
      [
        null,
        { title: "A", path: "", dirty: "yes", openFileDirty: false, hasSelection: false },
        { title: "A", path: "", dirty: false, openFileDirty: false, hasSelection: false, extra: 1 },
      ].map((item) => Effect.runPromiseExit(decodeTabStatePayload(item))),
    );

    for (const exit of invalidTabStates) expect(Exit.isFailure(exit)).toBe(true);

    const invalidShellActions = await Promise.all(
      [
        null,
        { _tag: "Unknown" },
        { _tag: "ReorderTab", tabId: "t1", targetIndex: -1 },
        { _tag: "RenameTab", tabId: "t1", name: "" },
        { _tag: "NewTab", extra: true },
      ].map((item) => Effect.runPromiseExit(decodeShellActionPayload(item))),
    );

    for (const exit of invalidShellActions) expect(Exit.isFailure(exit)).toBe(true);
  });

  it("validates print PDF IPC payloads and rejects empty, zero-size or excess fields", async () => {
    const valid = await Effect.runPromise(
      decodePrintPdfPayload({
        pages: [{ html: "<!doctype html><html><body>Hi</body></html>", width: 240, height: 144 }],
      }),
    );

    expect(valid.pages).toHaveLength(1);

    const invalid = await Promise.all(
      [
        null,
        {},
        { pages: [] },
        { pages: [{ html: "", width: 240, height: 144 }] },
        { pages: [{ html: "<p>x</p>", width: 0, height: 144 }] },
        { pages: [{ html: "<p>x</p>", width: 240, height: -10 }] },
        { pages: [{ html: "<p>x</p>", width: 240, height: 144, extra: 1 }] },
      ].map((item) => Effect.runPromiseExit(decodePrintPdfPayload(item))),
    );

    for (const exit of invalid) expect(Exit.isFailure(exit)).toBe(true);
  });

  it("validates snapshot and save-result IPC payloads and extracts .draftroom argv paths", async () => {
    const snap = await Effect.runPromise(
      decodeSnapshotPayload({
        requestId: "req-1",
        path: "/tmp/a.draftroom",
        source: '{"version":1,"name":"A","layers":[]}',
        dirty: true,
        conflict: false,
      }),
    );

    expect(snap.dirty).toBe(true);
    expect(await Effect.runPromise(decodeSaveResultPayload({ outcome: "saved" }))).toEqual({
      outcome: "saved",
    });
    expect(await Effect.runPromise(decodeSaveResultPayload({ outcome: "cancelled" }))).toEqual({
      outcome: "cancelled",
    });
    expect(await Effect.runPromise(decodeSaveResultPayload({ outcome: "dirty" }))).toEqual({
      outcome: "dirty",
    });

    const badSave = await Effect.runPromiseExit(decodeSaveResultPayload({ outcome: "timeout" }));
    expect(Exit.isFailure(badSave)).toBe(true);

    expect(
      extractDocumentPaths(
        [
          "/usr/bin/electron",
          "--no-sandbox",
          "dist/main.mjs",
          "relative/one.draftroom",
          "/abs/two.DRAFTROOM",
          "relative/one.draftroom",
          "notes.txt",
          "draftroom://open#room=spoof.draftroom&server=wss://collab.example.test/ws",
          "https://example.com/fake.draftroom",
        ],
        "/workspace",
      ),
    ).toEqual(["/workspace/relative/one.draftroom", "/abs/two.DRAFTROOM"]);
  });

  it("extracts draftroom:// protocol URLs from second-instance argv without treating them as files", () => {
    const roomUrl = "draftroom://open#room=room_1&server=wss%3A%2F%2Fcollab.example.test%2Fws";
    const upperUrl = "DRAFTROOM://open#room=room_2&server=wss%3A%2F%2Fcollab.example.test%2Fws";

    expect(
      extractProtocolUrls([
        "C:\\Program Files\\Draftroom\\Draftroom.exe",
        "--allow-file-access-from-files",
        "--",
        roomUrl,
        roomUrl,
        upperUrl,
        "https://example.com/#room=room_3",
        "file:///etc/passwd",
        "/tmp/local.draftroom",
        "draftroom://open#bad\0null",
      ]),
    ).toEqual([roomUrl, upperUrl]);

    const targets = extractLaunchTargets(
      [
        "/usr/bin/draftroom",
        "--no-sandbox",
        "design.draftroom",
        roomUrl,
        "draftroom://open#room=evil.draftroom&server=wss://collab.example.test/ws",
      ],
      "/home/user",
    );

    expect(targets.paths).toEqual(["/home/user/design.draftroom"]);
    expect(targets.urls).toEqual([
      roomUrl,
      "draftroom://open#room=evil.draftroom&server=wss://collab.example.test/ws",
    ]);
  });

  it("validates collaboration server approval, removal, and room-state IPC payloads", async () => {
    const prep = await Effect.runPromise(
      decodePrepareCollabServerPayload({
        serverUrl: "https://collab.example.test",
        continuation: { _tag: "Join", rawLink: "#room=r1&server=wss://collab.example.test/ws" },
      }),
    );

    expect(prep.serverUrl).toBe("https://collab.example.test");

    const remove = await Effect.runPromise(
      decodeRemoveCollabServerPayload({ serverUrl: "https://collab.example.test" }),
    );

    expect(remove.serverUrl).toBe("https://collab.example.test");

    const roomState = await Effect.runPromise(
      decodeRoomStatePayload({
        room: {
          roomId: "room_1",
          httpOrigin: "https://collab.example.test",
          wsUrl: "wss://collab.example.test/ws",
          title: "Board",
          name: "Alice",
          color: "#6346ed",
        },
      }),
    );

    expect(roomState.room?.roomId).toBe("room_1");

    expect(
      Exit.isFailure(
        await Effect.runPromiseExit(decodePrepareCollabServerPayload({ serverUrl: "" })),
      ),
    ).toBe(true);
    expect(
      Exit.isFailure(
        await Effect.runPromiseExit(
          decodePrepareCollabServerPayload({ serverUrl: "https://a.test", extra: 1 }),
        ),
      ),
    ).toBe(true);
    expect(
      Exit.isFailure(
        await Effect.runPromiseExit(decodeRemoveCollabServerPayload({ serverUrl: "" })),
      ),
    ).toBe(true);
    expect(
      Exit.isFailure(
        await Effect.runPromiseExit(
          decodeRoomStatePayload({ room: { roomId: "bad room!", httpOrigin: "x", wsUrl: "y" } }),
        ),
      ),
    ).toBe(true);
    expect(
      Exit.isFailure(
        await Effect.runPromiseExit(decodeRoomStatePayload({ room: null, extra: true })),
      ),
    ).toBe(true);
  });

  it("builds File, Edit, View, Window, Help menus without invented URLs and disables Copy Link for untitled tabs", () => {
    const appMenu = buildApplicationMenuTemplate({
      isMac: false,
      recent: ["/tmp/a.draftroom"],
      canReopenClosed: true,
      onNewFile: noop,
      onNewTab: noop,
      onNewWindow: noop,
      onOpen: noop,
      onOpenRecent: noop,
      onSave: noop,
      onSaveAs: noop,
      onCopyLink: noop,
      onCloseTab: noop,
      onReopenClosedTab: noop,
      onCloseWindow: noop,
      onUndo: noop,
      onRedo: noop,
      onDashboard: noop,
      onReload: noop,
      onForceReload: noop,
      onZoomIn: noop,
      onZoomOut: noop,
      onZoomReset: noop,
      onNextTab: noop,
      onPreviousTab: noop,
      onMoveTabToNewWindow: noop,
      onShowShortcuts: noop,
    });

    expect(appMenu.map((item) => item.label)).toEqual(["File", "Edit", "View", "Window", "Help"]);
    const fileMenu = appMenu.find((item) => item.label === "File");
    const fileItems = Array.isArray(fileMenu?.submenu) ? fileMenu.submenu : [];
    expect(fileItems.find((item) => item.label === "Copy Link")).toMatchObject({
      label: "Copy Link",
      accelerator: "CmdOrCtrl+L",
    });
    const helpMenu = appMenu.find((item) => item.label === "Help");
    const helpItems = Array.isArray(helpMenu?.submenu) ? helpMenu.submenu : [];
    expect(helpItems.map((item) => item.label)).toEqual(["Keyboard Shortcuts"]);

    const untitledMenu = buildTabContextMenuItems({
      canCopyLink: false,
      canCloseOthers: true,
      canCloseRight: false,
      canMoveToNewWindow: true,
      onRename: noop,
      onReload: noop,
      onCopyLink: noop,
      onMoveToNewWindow: noop,
      onClose: noop,
      onCloseOthers: noop,
      onCloseRight: noop,
    });

    expect(untitledMenu.flatMap((item) => (item.type === "normal" ? [item.label] : []))).toEqual([
      "Rename",
      "Reload",
      "Copy Link",
      "Move to New Window",
      "Close",
      "Close Others",
      "Close to the Right",
    ]);

    const copyUntitled = untitledMenu.find(
      (item) => item.type === "normal" && item.label === "Copy Link",
    );

    expect(copyUntitled).toMatchObject({ type: "normal", label: "Copy Link", enabled: false });

    const savedMenu = buildTabContextMenuItems({
      canCopyLink: true,
      canCloseOthers: true,
      canCloseRight: false,
      canMoveToNewWindow: true,
      onRename: noop,
      onReload: noop,
      onCopyLink: noop,
      onMoveToNewWindow: noop,
      onClose: noop,
      onCloseOthers: noop,
      onCloseRight: noop,
    });

    const copySaved = savedMenu.find(
      (item) => item.type === "normal" && item.label === "Copy Link",
    );

    expect(copySaved).toMatchObject({ type: "normal", label: "Copy Link", enabled: true });
  });
});

describe("navigationDecision", () => {
  const appOrigin = "http://127.0.0.1:41234";

  it("allows only exact same-origin http URLs", () => {
    expect(navigationDecision("http://127.0.0.1:41234/", appOrigin)).toBe("allow");
    expect(navigationDecision("http://127.0.0.1:41234/?tab=1#secret", appOrigin)).toBe("allow");
  });

  it("routes external http and https URLs to the OS browser", () => {
    expect(navigationDecision("https://example.com/path", appOrigin)).toBe("external");
    expect(navigationDecision("http://127.0.0.1:9999/", appOrigin)).toBe("external");
    expect(navigationDecision("http://127.0.0.1.evil.example/", appOrigin)).toBe("external");
    expect(navigationDecision("https://127.0.0.1:41234/", appOrigin)).toBe("external");
  });

  it("routes documented VS Code and Cursor MCP install deeplinks externally and denies other editor URLs", () => {
    expect(
      navigationDecision("vscode:mcp/install?%7B%22name%22%3A%22draftroom%22%7D", appOrigin),
    ).toBe("external");
    expect(
      navigationDecision(
        "cursor://anysphere.cursor-deeplink/mcp/install?name=draftroom&config=e30%3D",
        appOrigin,
      ),
    ).toBe("external");
    expect(navigationDecision("vscode:mcp/install", appOrigin)).toBe("deny");
    expect(navigationDecision("vscode://file/etc/passwd", appOrigin)).toBe("deny");
    expect(navigationDecision("cursor://file/etc/passwd", appOrigin)).toBe("deny");
    expect(navigationDecision("cursor://anysphere.cursor-deeplink/mcp/install", appOrigin)).toBe(
      "deny",
    );
  });

  it("denies non-web schemes and malformed URLs", () => {
    expect(navigationDecision("file:///etc/passwd", appOrigin)).toBe("deny");
    expect(navigationDecision("javascript:alert(1)", appOrigin)).toBe("deny");
    expect(navigationDecision("data:text/html,<script>alert(1)</script>", appOrigin)).toBe("deny");
    expect(navigationDecision("about:blank", appOrigin)).toBe("deny");
    expect(navigationDecision("http://127.0.0.1:41234.evil.example/", appOrigin)).toBe("deny");
    expect(navigationDecision("not a url", appOrigin)).toBe("deny");
  });
});
