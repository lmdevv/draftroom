import { Redacted } from "effect";
import { describe, expect, it } from "vitest";
import {
  applyPatch,
  canonicalDesignJson,
  ClientId,
  designToReplica,
  diffReplica,
  fromSheet,
  isDesign,
  LayerId,
  newLayer,
  OperationSeq,
  replicaToDesign,
  ServerSeq,
  withSheet,
  apply,
} from "@draftroom/core";
import { parseRoomFragment } from "./collab-config.ts";
import { sample } from "./sample.ts";
import { session } from "./session.ts";

describe("parseRoomFragment", () => {
  it("parses room, token, server, name, and color from URL fragment", () => {
    const config = parseRoomFragment(
      "#room=room_123&token=secret-token&server=ws://127.0.0.1:4199/ws&name=Alice&color=%232563eb",
    );

    expect(config).not.toBeNull();
    expect(config?.roomId).toBe("room_123");
    expect(config ? Redacted.value(config.token) : "").toBe("secret-token");
    expect(config?.wsUrl).toBe("ws://127.0.0.1:4199/ws");
    expect(config?.name).toBe("Alice");
    expect(config?.color).toBe("#2563eb");
  });

  it("returns null when no room or token is in the fragment", () => {
    expect(parseRoomFragment("")).toBeNull();
    expect(parseRoomFragment("#room=abc")).toBeNull();
    expect(parseRoomFragment("#token=xyz")).toBeNull();
  });
});

describe("sample.ts replica round-trip", () => {
  it("preserves fromSheet(sample) identically across designToReplica and replicaToDesign", () => {
    const doc = fromSheet(sample);
    expect(isDesign(doc)).toBe(true);
    const roundTripped = replicaToDesign(designToReplica(doc), doc.activePageId);
    expect(isDesign(roundTripped)).toBe(true);
    expect(canonicalDesignJson(roundTripped)).toBe(canonicalDesignJson(doc));
    expect(roundTripped).toEqual(doc);
  });
});

describe("operation-based undo in session", () => {
  it("reverts only local edits without undoing a remote collaborator's concurrent changes", () => {
    const frame = newLayer(LayerId.make("f1"), "Frame", { x: 0, y: 0, width: 300, height: 300 });

    const rect = newLayer(
      LayerId.make("r1"),
      "Rectangle",
      { x: 10, y: 20, width: 80, height: 60 },
      frame.id,
    );

    session.loadDesktop({
      version: 2,
      name: "Shared",
      activePageId: session.get().design.activePageId,
      pages: [{ id: session.get().design.activePageId, name: "Canvas", layers: [frame, rect] }],
    });

    // Local user moves r1.x from 10 -> 120
    session.dispatch({ kind: "change", edits: new Map([[rect.id, { x: 120 }]]) });
    expect(session.get().sheet.layers.find((l) => l.id === rect.id)?.x).toBe(120);

    // Remote collaborator changes r1.fill and adds r2
    const currentDesign = session.get().design;

    const remoteRect = newLayer(
      LayerId.make("r2"),
      "Rectangle",
      { x: 50, y: 50, width: 40, height: 40 },
      frame.id,
    );

    const remoteDesign = withSheet(
      currentDesign,
      apply(
        apply(session.get().sheet, {
          kind: "change",
          edits: new Map([[rect.id, { fill: "#e04f5f" }]]),
        }),
        { kind: "add", layers: [remoteRect] },
      ),
    );

    const remotePatch = diffReplica(session.get().replica, remoteDesign, {
      clientId: ClientId.make("remote"),
      seq: OperationSeq.make(1),
    });

    const nextRemoteReplica = applyPatch(session.get().replica, remotePatch, ServerSeq.make(1));
    session.applyRemoteReplica(nextRemoteReplica);

    expect(session.get().sheet.layers.find((l) => l.id === rect.id)?.fill).toBe("#e04f5f");
    expect(session.get().sheet.layers.find((l) => l.id === remoteRect.id)).toBeDefined();

    // Local user hits Undo: r1.x reverts to 10, while remote's fill and r2 survive!
    session.undo();
    const afterUndo = session.get().sheet.layers;
    expect(afterUndo.find((l) => l.id === rect.id)?.x).toBe(10);
    expect(afterUndo.find((l) => l.id === rect.id)?.fill).toBe("#e04f5f");
    expect(afterUndo.find((l) => l.id === remoteRect.id)).toBeDefined();

    // Local user hits Redo: r1.x returns to 120, remote's edits still survive!
    session.redo();
    const afterRedo = session.get().sheet.layers;
    expect(afterRedo.find((l) => l.id === rect.id)?.x).toBe(120);
    expect(afterRedo.find((l) => l.id === rect.id)?.fill).toBe("#e04f5f");
    expect(afterRedo.find((l) => l.id === remoteRect.id)).toBeDefined();

    expect(designToReplica(session.get().design)).toBeDefined();
  });
});
