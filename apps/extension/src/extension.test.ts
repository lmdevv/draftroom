import { describe, expect, it, vi } from "vitest";
import { webSnapshotClipboardMarker } from "@draftroom/core";
import {
  activateSnapshotOnTab,
  copySnapshot,
  isCopyRequest,
  isRestrictedTabUrl,
} from "./background.ts";
import type {
  ChromeExtensionApi,
  CopyAnswer,
  ExtensionMessage,
  StillAnswer,
} from "./chrome-api.ts";
import { renderExtensionIconPng } from "./icons.ts";
import { buildManifest } from "./manifest.ts";
import { buildZipArchive } from "./zip.ts";

describe("Draftroom Snapshot extension manifest", () => {
  it("declares Manifest V3 with minimal user-activated permissions and no Paper branding", () => {
    const manifest = buildManifest();
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.permissions).toEqual(["activeTab", "scripting", "clipboardWrite", "offscreen"]);
    expect("host_permissions" in manifest).toBe(false);
    expect(manifest.commands["_execute_action"].suggested_key).toEqual({
      default: "Alt+Shift+D",
    });
    expect(manifest.background).toEqual({ service_worker: "background.js", type: "module" });
    expect(manifest.content_security_policy.extension_pages).toBe(
      "script-src 'self'; object-src 'none'",
    );

    const serialized = JSON.stringify(manifest).toLowerCase();
    expect(serialized).toContain("draftroom");
    expect(serialized).not.toContain("paper");
    expect(serialized).not.toContain("all_urls");
  });
});

describe("extension icon and ZIP packaging", () => {
  it("renders valid PNG icons at 16, 32, 48, and 128 pixels", () => {
    for (const size of [16, 32, 48, 128]) {
      const bytes = renderExtensionIconPng(size);
      expect(Array.from(bytes.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      expect(view.getUint32(16, false)).toBe(size);
      expect(view.getUint32(20, false)).toBe(size);
    }
  });

  it("packs extension files into a valid PKZIP archive", () => {
    const encoder = new TextEncoder();

    const zip = buildZipArchive([
      { path: "manifest.json", data: encoder.encode(JSON.stringify(buildManifest())) },
      { path: "icons/icon-16.png", data: renderExtensionIconPng(16) },
    ]);

    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint32(zip.length - 22, true)).toBe(0x06054b50);
    expect(view.getUint16(zip.length - 12, true)).toBe(2);
    expect(new TextDecoder().decode(zip)).toContain("manifest.json");
    expect(new TextDecoder().decode(zip)).toContain("icons/icon-16.png");
  });
});

function recordingChromeApi(
  failExecute = false,
  answer?: CopyAnswer,
  still: () => Promise<StillAnswer | undefined> = async () => ({ wanted: true }),
) {
  const injected: { readonly tabId: number; readonly files: readonly string[] }[] = [];
  const badges: { readonly tabId: number; readonly text: string }[] = [];

  const messages: ExtensionMessage[] = [];
  const pages: string[] = [];
  const asked: unknown[] = [];

  const api: ChromeExtensionApi = {
    runtime: {
      id: "own",
      sendMessage: async (message) => {
        messages.push(message);

        return answer;
      },
      onMessage: { addListener: () => undefined, removeListener: () => undefined },
    },
    tabs: {
      sendMessage: (...question) => {
        asked.push(question);

        return still();
      },
    },
    offscreen: {
      createDocument: async ({ url }) => {
        pages.push("open " + url);
      },
      closeDocument: async () => {
        pages.push("close");
      },
    },
    action: {
      onClicked: { addListener: () => undefined },
      setBadgeText: async (details) => {
        badges.push(details);
      },
      setBadgeBackgroundColor: async () => undefined,
    },
    scripting: {
      executeScript: async (injection) => {
        if (failExecute) throw new Error("Cannot access contents of URL");
        injected.push({ tabId: injection.target.tabId, files: injection.files });

        return [{ frameId: 0 }];
      },
    },
  };

  return { api, injected, badges, messages, pages, asked };
}

describe("background service worker activation", () => {
  it("identifies restricted browser URLs while allowing normal web and localhost tabs", () => {
    expect(isRestrictedTabUrl("chrome://extensions/shortcuts")).toBe(true);
    expect(isRestrictedTabUrl("chrome-extension://abcdef/popup.html")).toBe(true);
    expect(isRestrictedTabUrl("edge://settings")).toBe(true);
    expect(isRestrictedTabUrl("about:blank")).toBe(true);
    expect(isRestrictedTabUrl("https://chromewebstore.google.com/detail/xyz")).toBe(true);
    expect(isRestrictedTabUrl("https://example.test/app")).toBe(false);
    expect(isRestrictedTabUrl("http://localhost:5231/")).toBe(false);
    expect(isRestrictedTabUrl("http://127.0.0.1:5231/fixture")).toBe(false);
  });

  it("injects content.js on allowed tabs and flashes a badge without throwing on restricted tabs", async () => {
    const ok = recordingChromeApi();
    expect(await activateSnapshotOnTab(ok.api, { id: 7, url: "http://localhost:5231/" })).toBe(
      true,
    );
    expect(ok.injected).toEqual([{ tabId: 7, files: ["content.js"] }]);
    expect(ok.badges).toEqual([]);

    const restricted = recordingChromeApi();

    expect(await activateSnapshotOnTab(restricted.api, { id: 8, url: "chrome://extensions" })).toBe(
      false,
    );

    expect(restricted.injected).toEqual([]);
    expect(restricted.badges).toEqual([{ tabId: 8, text: "!" }]);

    const blocked = recordingChromeApi(true);
    expect(await activateSnapshotOnTab(blocked.api, { id: 9, url: "https://example.test/" })).toBe(
      false,
    );
    expect(blocked.badges).toEqual([{ tabId: 9, text: "!" }]);
  });
});

describe("copying outside the page", () => {
  const text = webSnapshotClipboardMarker + "1\n{}";
  const request = { kind: "copy", text, copy: 5 } as const;
  const sender = { id: "own", tab: { id: 3 }, documentId: "page" };

  it("only copies snapshots that the picker of this extension sends", () => {
    const tab = { id: 1 };
    expect(isCopyRequest({ kind: "copy", text, copy: 1 }, { id: "own", tab }, "own")).toBe(true);
    expect(isCopyRequest({ kind: "copy", text, copy: 1 }, { id: "other", tab }, "own")).toBe(false);
    expect(isCopyRequest({ kind: "copy", text, copy: 1 }, { id: "own" }, "own")).toBe(false);
    expect(
      isCopyRequest({ kind: "copy", text: "rm -rf", copy: 1 }, { id: "own", tab }, "own"),
    ).toBe(false);
    expect(isCopyRequest({ kind: "write", text }, { id: "own", tab }, "own")).toBe(false);
  });

  it("writes in a page of its own and closes it when the browser has the text", async () => {
    vi.useFakeTimers();

    try {
      const works = recordingChromeApi(false, { copied: true });
      const { copied, closed } = await copySnapshot(works.api, request, sender);
      expect(copied).toBe(true);
      expect(works.messages).toEqual([{ kind: "write", text }]);
      // A page that closes at once can take the text with it.
      await vi.advanceTimersByTimeAsync(500);
      expect(works.pages).toEqual(["close", "open offscreen.html"]);
      await vi.advanceTimersByTimeAsync(1_000);
      await closed;
      expect(works.pages).toEqual(["close", "open offscreen.html", "close"]);
    } finally {
      vi.useRealTimers();
    }

    const silent = recordingChromeApi();
    expect((await copySnapshot(silent.api, request, sender)).copied).toBe(false);
    expect(silent.pages.at(-1)).toBe("close");
  });

  it("asks the page again and writes nothing when nobody waits", async () => {
    const works = recordingChromeApi(false, { copied: true });
    await copySnapshot(works.api, request, sender);
    expect(works.asked).toEqual([[3, { kind: "still", copy: 5 }, { documentId: "page" }]]);

    const answers: readonly (() => Promise<StillAnswer | undefined>)[] = [
      async () => ({ wanted: false }),
      async () => undefined,
      () => Promise.reject(new Error("No tab with id: 3.")),
    ];

    await Promise.all(
      answers.map(async (answer) => {
        const left = recordingChromeApi(false, { copied: true }, answer);
        expect((await copySnapshot(left.api, request, sender)).copied).toBe(false);
        expect(left.messages).toEqual([]);
        expect(left.pages.at(-1)).toBe("close");
      }),
    );
  });
});
