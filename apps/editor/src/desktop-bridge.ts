import { createContext, useEffect, useEffectEvent, useRef, useState } from "react";
import { Effect, Option, Redacted, Schema } from "effect";
import {
  fromSheet,
  readDesign,
  writeDesign,
  type DesignFile,
  type LocalFamily,
} from "@draftroom/core";
import { desktopKey, desktopPreload } from "./desktop-access.ts";
import {
  DesktopEvent,
  DesktopRequest,
  DesktopCommand,
  type DesktopFont,
  type IpcConfirmPayload,
  type IpcSaveDialogResult,
} from "./desktop-protocol.ts";
import { session } from "./session.ts";

type Command = typeof DesktopCommand.Type;

type Family = typeof LocalFamily.Type;

const parseEvent = Schema.decodeOption(Schema.fromJsonString(DesktopEvent));

const request = DesktopRequest.cases;

const shortcuts = new Map<string, Command>([
  ["n", "New"],
  ["o", "Open"],
  ["s", "Save"],
  ["z", "Undo"],
  ["y", "Redo"],
  ["=", "Zoom In"],
  ["+", "Zoom In"],
  ["-", "Zoom Out"],
  ["0", "Zoom Reset"],
]);

/** Installed families are available only in a connected editor. */
export const DesktopFonts = createContext<readonly Family[]>([]);

function registerFonts(fonts: readonly (typeof DesktopFont.Type)[]) {
  const faces = fonts.map((font) => {
    const face = new FontFace(font.family, 'url("/fonts/' + font.id + '")', {
      style: font.italic ? "italic" : "normal",
      weight: String(font.weight),
    });

    document.fonts.add(face);

    return face;
  });

  return () => {
    for (const face of faces) document.fonts.delete(face);
  };
}

type EditorActions = {
  step: (forward: boolean) => void;
  zoom: (factor: number) => void;
  scale: number;
  busy: () => boolean;
};

async function confirmDialog(options: typeof IpcConfirmPayload.Type): Promise<boolean> {
  if (desktopPreload !== undefined) return await desktopPreload.confirm(options);

  const text =
    options.detail !== undefined ? options.message + "\n\n" + options.detail : options.message;

  return window.confirm(text);
}

function confirmDiscard(): Promise<boolean> {
  return confirmDialog({
    message: "Discard unsaved changes to this document?",
    confirmLabel: "Discard",
    cancelLabel: "Cancel",
  });
}

/** The disk baseline remains independent of undo history and browser autosave. */
export function useDesktop(design: DesignFile, actions: EditorActions) {
  const socket = useRef<WebSocket | null>(null);
  const pending = useRef<DesignFile | null>(null);
  const dialogActive = useRef(false);
  const [saved, setSaved] = useState<DesignFile | null>(desktopKey ? design : null);
  const [path, setPath] = useState("");
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [ready, setReady] = useState(false);
  const [recent, setRecent] = useState<readonly string[]>([]);
  const [families, setFamilies] = useState<readonly Family[]>([]);
  const dirty = saved !== design;

  function send(message: typeof DesktopRequest.Type) {
    if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify(message));
    else setError("Desktop disconnected. Download a copy before closing.");
  }

  function command(next: Command) {
    if (!actions.busy()) send(request.Command.make({ command: next }));
  }

  function shortcut(e: KeyboardEvent) {
    if (e.altKey || !(e.ctrlKey || e.metaKey)) return false;
    const key = e.key.toLowerCase();

    const next =
      e.shiftKey && key === "s"
        ? "Save As"
        : e.shiftKey && key === "z"
          ? "Redo"
          : shortcuts.get(key);

    if (!next) return false;
    e.preventDefault();
    command(next);

    return true;
  }

  async function open(target: string) {
    if (!target || pending.current || dialogActive.current) return;

    if (dirty) {
      dialogActive.current = true;

      try {
        if (!(await confirmDiscard())) return;
      } finally {
        dialogActive.current = false;
      }
    }

    pending.current = session.get().design;
    send(request.Open.make({ path: target }));
  }

  function save(target: string, overwrite: boolean) {
    const current = session.get().design;
    const encoded = Effect.runSync(Effect.option(writeDesign(current)));

    if (Option.isNone(encoded)) {
      setError("Could not encode this document.");

      return;
    }

    pending.current = current;
    send(request.Save.make({ path: target, source: encoded.value, overwrite }));
  }

  async function perform(next: Command) {
    if (actions.busy() || pending.current || dialogActive.current) return;
    setError("");

    switch (next) {
      case "New": {
        if (dirty) {
          dialogActive.current = true;

          try {
            if (!(await confirmDiscard())) return;
          } finally {
            dialogActive.current = false;
          }
        }

        const blank = fromSheet({ version: 1, name: "Untitled", layers: [] });
        send(request.Detach.make({}));
        setPath("");
        setConflict(false);
        setSaved(blank);
        session.loadDesktop(blank);
        break;
      }

      case "Open": {
        if (desktopPreload === undefined) {
          setError("Native file dialogs require the Draftroom desktop app.");
          break;
        }

        dialogActive.current = true;

        let chosen: string | null = null;

        try {
          if (dirty && !(await confirmDiscard())) return;
          chosen = await desktopPreload.chooseOpenFile(path || undefined);
        } finally {
          dialogActive.current = false;
        }

        if (chosen !== null) {
          pending.current = session.get().design;
          send(request.Open.make({ path: chosen }));
        }

        break;
      }

      case "Save":
      case "Save As": {
        if (next === "Save" && path) {
          save(path, false);
          break;
        }

        if (desktopPreload === undefined) {
          setError("Native file dialogs require the Draftroom desktop app.");
          break;
        }

        dialogActive.current = true;

        let chosen: typeof IpcSaveDialogResult.Type = {
          path: null,
          overwrite: false,
        };

        try {
          const defaultPath =
            path ||
            (session.get().design.name.trim() || "Untitled").replaceAll(/[/\\:*?"<>|]/g, "-") +
              ".draftroom";

          chosen = await desktopPreload.chooseSaveFile(defaultPath);
        } finally {
          dialogActive.current = false;
        }

        if (chosen.path !== null) {
          save(
            /\.draftroom$/i.test(chosen.path) ? chosen.path : chosen.path + ".draftroom",
            chosen.overwrite,
          );
        }

        break;
      }

      case "Undo":
        actions.step(false);
        break;
      case "Redo":
        actions.step(true);
        break;
      case "Zoom In":
        actions.zoom(1.25);
        break;
      case "Zoom Out":
        actions.zoom(0.8);
        break;
      case "Zoom Reset":
        actions.zoom(1 / actions.scale);
        break;
    }
  }

  const receive = useEffectEvent((message: typeof DesktopEvent.Type) => {
    DesktopEvent.match(message, {
      Ready: (next) => {
        setFamilies([...new Set(next.fonts.map((font) => font.family))]);
        setRecent(next.recent);
        send(request.Detach.make({}));
        setReady(true);
      },
      Command: ({ command: next }) => {
        void perform(next);
      },
      Opened: (next) => {
        const expected = pending.current;
        pending.current = null;
        const parsed = Effect.runSync(Effect.option(readDesign(next.source)));

        const applyOpen = async () => {
          if (Option.isNone(parsed)) {
            send(request.Detach.make({}));
            setPath("");
            setSaved(null);
            setError("Open canceled. Save a copy of your changes.");

            return;
          }

          if (session.get().design !== expected && !(await confirmDiscard())) {
            send(request.Detach.make({}));
            setPath("");
            setSaved(null);
            setError("Open canceled. Save a copy of your changes.");

            return;
          }

          setPath(next.path);
          setSaved(parsed.value);
          setRecent(next.recent);
          setConflict(false);
          setError("");
          session.loadDesktop(parsed.value);
        };

        void applyOpen();
      },
      Exists: (next) => {
        pending.current = null;

        const askOverwrite = async () => {
          const accepted = await confirmDialog({
            message: "Replace the existing document?",
            detail: next.path,
            confirmLabel: "Replace",
            cancelLabel: "Cancel",
          });

          if (accepted) save(next.path, true);
        };

        void askOverwrite();
      },
      Saved: (next) => {
        session.clearMessage();
        send(request.Dirty.make({ dirty: pending.current !== session.get().design }));
        setSaved(pending.current);
        pending.current = null;
        setPath(next.path);
        setRecent(next.recent);
        setConflict(false);
      },
      Changed: (next) => {
        if (next.path === path) setConflict(true);
      },
      SaveConflict: () => {
        pending.current = null;
        setConflict(true);
      },
      Warning: (next) => setError(next.message),
      Kept: () => {
        setSaved(null);
        setConflict(false);
        setError("");
      },
      Error: (next) => {
        pending.current = null;
        setError(next.message);
      },
    });
  });

  const nativeCommand = useEffectEvent((detail: string) => {
    const item = Schema.decodeUnknownOption(DesktopCommand)(detail);

    if (Option.isSome(item)) command(item.value);
  });

  useEffect(() => {
    if (!desktopKey) return undefined;
    const ws = new WebSocket("ws://" + location.host + "/desktop", Redacted.value(desktopKey));
    socket.current = ws;
    let unregister = () => {};

    let last = "";

    function bounds() {
      if (ws.readyState !== WebSocket.OPEN || window.outerWidth <= 0 || window.outerHeight <= 0)
        return;

      const data = JSON.stringify(
        request.Bounds.make({
          bounds: {
            x: window.screenX,
            y: window.screenY,
            width: window.outerWidth,
            height: window.outerHeight,
          },
        }),
      );

      if (data !== last) ws.send(data);
      last = data;
    }

    ws.addEventListener("message", (event: MessageEvent<string>) => {
      const parsed = parseEvent(event.data);

      if (Option.isNone(parsed)) return ws.close();

      if (DesktopEvent.guards.Ready(parsed.value)) {
        unregister = registerFonts(parsed.value.fonts);
        bounds();
      }

      receive(parsed.value);
    });

    function disconnected() {
      setReady(false);
      setError("Desktop disconnected. Download a copy before closing.");
    }

    ws.addEventListener("close", disconnected);
    const timer = window.setInterval(bounds, 500);
    window.addEventListener("pagehide", bounds);
    const unsubscribeCommand = desktopPreload?.onCommand(nativeCommand);

    return () => {
      unsubscribeCommand?.();
      window.removeEventListener("pagehide", bounds);
      window.clearInterval(timer);
      unregister();
      ws.removeEventListener("close", disconnected);
      ws.close();
    };
  }, []);

  useEffect(() => {
    if (!desktopKey) return undefined;

    if (ready) send(request.Dirty.make({ dirty }));
    document.title = (dirty ? "• " : "") + design.name + " — Draftroom";

    if (!dirty || desktopPreload !== undefined) return undefined;

    function protect(event: BeforeUnloadEvent) {
      event.preventDefault();
    }

    window.addEventListener("beforeunload", protect);

    return () => window.removeEventListener("beforeunload", protect);
  }, [dirty, ready, design.name]);

  if (!desktopKey) return null;

  return {
    ready,
    dirty,
    path,
    recent,
    families,
    error,
    conflict,
    command,
    shortcut,
    open: (target: string) => {
      void open(target);
    },
    keep: () => send(request.Keep.make({ path })),
    dismiss: () => setError(""),
  };
}
