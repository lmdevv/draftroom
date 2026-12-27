import { paintEditsAt, paintLayer, primaryIndex, orderedFills } from "./fill-stack.ts";
import { Effect, Predicate, Result } from "effect";
import { GeneratePanel } from "./generate-panel.tsx";
import { placeArtwork, type ImageTarget } from "./generate-image.ts";
import { AiBar, type AiBarMode, type AiPlaceholder } from "./ai-bar.tsx";
import { AiSettingsDialog } from "./ai-settings-dialog.tsx";
import { fetchAiCatalog, getHostAiStatus, type AiHostState } from "./ai-client.ts";
import { resolveCuratedCatalog, type AiCatalogStatus } from "./ai-models.ts";
import { ExtractColorsDialog } from "./extract-colors-dialog.tsx";
import { VectorizeDialog } from "./vectorize-dialog.tsx";
import { imageTypes } from "./import-image.ts";
import { isGradient } from "./gradients.ts";
import "@fontsource-variable/inter/index.css";
import "@fontsource-variable/inter/wght-italic.css";
import "@fontsource-variable/source-serif-4/index.css";
import "@fontsource-variable/source-serif-4/wght-italic.css";
import "@fontsource-variable/jetbrains-mono/index.css";
import "@fontsource-variable/jetbrains-mono/wght-italic.css";
import "./style.css";

import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import {
  ChevronLeft,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Download,
  Eye,
  FilePlus2,
  ImagePlus,
  FolderOpen,
  Globe,
  Layers as Stack,
  Maximize,
  MessageCircle,
  ScanSearch,
  Minus,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Redo2,
  Share2,
  Undo2,
  Grid2X2,
  Magnet,
  GalleryVerticalEnd,
} from "lucide-react";
import {
  activePage,
  defaultShaderFill,
  editableRoots,
  isCommentThreadUnread,
  newLayer,
  shaderDefinition,
  swapPaints,
  themeClipboardMarker,
  toWorld,
  zoomAt,
  type Camera,
  type ClientId,
  type CommentAnchor,
  type CommentAttachment,
  type CommentThreadId,
  type ImageFill,
  type Layer,
  type LayerId,
  type LayerOrder,
  type PageId,
  type Patch,
  type PeerPresence,
  type Point,
  type ShaderKind,
} from "@draftroom/core";
import { ShaderMenu } from "./shader-menu.tsx";
import { Eyedropper, type SampleRequest, type SampleTarget } from "./eyedropper.tsx";
import { PixelGrid, pixelGridThreshold } from "./pixel-grid.tsx";
import { ArtboardPresets } from "./artboard-presets.tsx";
import { nextArtboardX, type ArtboardSpec } from "./artboard.ts";
import { ArtboardNavigator } from "./artboard-navigator.tsx";
import { isVisibleArtboard } from "./artboard-title.tsx";
import { Dashboard } from "./dashboard.tsx";
import { Pages } from "./pages.tsx";
import { foldLayers, type FoldState } from "./layer-folds.ts";
import { Canvas, fresh } from "./canvas.tsx";
import {
  detachBranches,
  placementShortcut,
  styleShortcut,
  type TransferAction,
} from "./layer-transfer.ts";
import { useDeepSelection, useGoogleFontsPreference, useWheelSettings } from "./preferences.ts";
import { usePageGoogleFonts } from "./google-fonts-loader.ts";
import { useNudgeSettings } from "./nudge.ts";
import { resizeShortcut } from "./resize-controls.tsx";
import { resizeEdits, type ResizeAction } from "./resize-selection.ts";
import { freezeFill } from "./sizing.ts";
import { wrapLayers, removeAutoLayout, relativePose, relocate } from "./hierarchy.ts";
import { fit } from "./viewport.ts";
import type { CopyCommit } from "./drag-copy.ts";
import {
  axis,
  copies,
  duplicateOrigins,
  type DuplicateOrigins,
  flowAxis,
  indexScene,
  type Scene,
} from "./geometry.ts";
import { arrowEdits, clippingEdits, navigate, protectionEdits } from "./selection.ts";
import { Inspector, keys, Layers, Toolbar, type Tool } from "./panels.tsx";
import { arrangementEdits, type Arrangement } from "./arrange.ts";
import { stackShortcut } from "./stack-controls.tsx";
import { arrangementShortcut } from "./arrange-controls.tsx";
import { textShortcuts } from "./typography.ts";
import { McpConnection, type McpActivity } from "./mcp-connection.tsx";
import type { ExportRequest } from "./export-layer.ts";
import type { VideoExportOptions } from "./export-video.ts";
import { layerSource, type CopyOptions, type LayerSource } from "./copy-layer.ts";
import type { ExportSize } from "./export-size.ts";
import { copyShortcut } from "./export-controls.tsx";
import { navigationKeys, navigationShortcut } from "./temporary-navigation.ts";
import { changeInterface, interfaceShortcut, type InterfaceMode } from "./interface-mode.ts";
import { numericShortcut } from "./numeric-shortcuts.ts";
import { DesktopFonts, useDesktop } from "./desktop-bridge.ts";
import { DesktopMenu } from "./desktop-menu.tsx";
import { session, type OpacityEntry } from "./session.ts";
import { collab } from "./collab-client.ts";
import { commentStore } from "./comment-store.ts";
import { createCanvasCommentAnchor, resolveCanvasCommentAnchor } from "./comment-geometry.ts";
import {
  CommentOverlay,
  type PendingCommentComposer,
  type ResolvedCommentToast,
} from "./comment-overlay.tsx";
import { CommentPanel, type CommentPanelFilters } from "./comment-panel.tsx";
import { parseInviteFragment, parseRoomLink, type InviteLinkConfig } from "./collab-config.ts";
import { desktopKey } from "./desktop-access.ts";
import { IpcCollabContinuationAction } from "./desktop-protocol.ts";
import { presence } from "./presence.ts";
import {
  AcceptInviteDialog,
  CollabAccessBanner,
  ShareDialog,
  type DesktopShareContext,
  type PendingDesktopUpload,
} from "./share-dialog.tsx";
import {
  CursorChatInput,
  followedCamera,
  PresenceAvatars,
  PresenceOverlay,
} from "./presence-ui.tsx";
import { WebSnapshotDialog, type WebSnapshotSubmission } from "./web-snapshot-dialog.tsx";
import {
  applyResolvedFigmaImages,
  fetchFigmaImages,
  type PendingFigmaImages,
} from "./figma-images.ts";
import { FigmaImagesDialog, type FigmaImagesSubmission } from "./figma-images-dialog.tsx";
import { isSafariBrowser, resolveInitialViewerMode, type ViewerMode } from "./viewer-mode.ts";
import { useDeepLink } from "./use-deep-link.ts";

const initialFolds: FoldState = new Map();

const collabStatusLabels = {
  synced: "Synced",
  syncing: "Syncing",
  offline: "Offline",
  "access-denied": "Access denied",
} as const;

const emptyLayerIds: ReadonlySet<LayerId> = new Set();

const noDesktopFamilies: readonly string[] = [];

const offsets = new Map([
  ["ArrowUp", { x: 0, y: -1 }],
  ["ArrowDown", { x: 0, y: 1 }],
  ["ArrowLeft", { x: -1, y: 0 }],
  ["ArrowRight", { x: 1, y: 0 }],
]);

function isEditing(target: EventTarget | null) {
  return (
    (target instanceof Element &&
      (target.closest("dialog.generate") !== null ||
        target.closest("dialog.share-dialog") !== null)) ||
    target instanceof HTMLSelectElement ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLElement && target.isContentEditable) ||
    (target instanceof Element && target.closest(".range-toolbar") !== null)
  );
}

function Editor() {
  const {
    sheet,
    design,
    autosave,
    message,
    past,
    future,
    file: activeFile,
    directory,
  } = useSyncExternalStore(session.subscribe, session.get);

  const collabState = useSyncExternalStore(collab.subscribe, collab.getSnapshot);
  const commentsState = useSyncExternalStore(commentStore.subscribe, commentStore.getSnapshot);
  const presenceState = useSyncExternalStore(presence.subscribe, presence.getSnapshot);
  const nudge = useNudgeSettings();
  const deepSelection = useDeepSelection();
  const wheel = useWheelSettings();
  const googleFonts = useGoogleFontsPreference();
  const safariBrowser = useMemo(() => isSafariBrowser(navigator.userAgent), []);

  const [viewerMode, setViewerMode] = useState<ViewerMode>(() =>
    resolveInitialViewerMode(window.location.search, navigator.userAgent),
  );

  const collabViewer = collabState.status !== "local" && collabState.role === "viewer";
  const viewer = viewerMode === "view" || collabViewer;
  const [dashboard, setDashboard] = useState(false);
  const [snapshotDialog, setSnapshotDialog] = useState(false);
  const [shaderMenuOpen, setShaderMenuOpen] = useState(false);
  const [aiMode, setAiMode] = useState<AiBarMode | null>(null);
  const [aiSettingsOpen, setAiSettingsOpen] = useState(false);

  const [aiHostState, setAiHostState] = useState<AiHostState>({
    hostAvailable: false,
    configured: false,
    source: "none",
    encryptionAvailable: false,
  });

  const [aiCatalog, setAiCatalog] = useState<AiCatalogStatus>(() => resolveCuratedCatalog(null));
  const [aiConsentAcknowledged, setAiConsentAcknowledged] = useState(false);
  const [aiPlaceholders, setAiPlaceholders] = useState<readonly AiPlaceholder[]>([]);
  const [offlineGeneratorSignal, setOfflineGeneratorSignal] = useState(0);
  const [removeBgSignal, setRemoveBgSignal] = useState(0);

  const [extractColorsTarget, setExtractColorsTarget] = useState<{
    readonly layer: Layer;
    readonly fill: ImageFill;
  } | null>(null);

  const [aiVectorizeTarget, setAiVectorizeTarget] = useState<{
    readonly layer: Layer;
    readonly fill: ImageFill;
    readonly inFlow: boolean;
  } | null>(null);

  const [figmaImagesDialog, setFigmaImagesDialog] = useState(false);
  const [shareDialog, setShareDialog] = useState(false);

  const [pendingDesktopUpload, setPendingDesktopUpload] = useState<PendingDesktopUpload | null>(
    null,
  );

  const [pendingInvite, setPendingInvite] = useState<InviteLinkConfig | null>(() =>
    desktopKey === undefined ? parseInviteFragment(window.location.hash) : null,
  );

  const [pendingFigmaImages, setPendingFigmaImages] = useState<PendingFigmaImages | null>(null);
  const [direct, setDirect] = useState(false);
  const [selection, setSelection] = useState(new Set<LayerId>());
  const [activity, setActivity] = useState<McpActivity | null>(null);
  const [folds, fold] = useReducer(foldLayers, initialFolds);
  const [tool, choose] = useState<Tool>("Select");

  const [paintFocus, setPaintFocus] = useState<{
    selection: ReadonlySet<LayerId>;
    index: number;
  }>();

  const [gradientSelection, setGradientSelection] = useState<ReadonlySet<LayerId> | null>(null);
  const [sample, setSample] = useState<SampleRequest | null>(null);
  const [showGrid, setShowGrid] = useState(true);
  const [measuring, setMeasuring] = useState(false);
  const [showGuides, setShowGuides] = useState(true);

  const [breakpointPreview, setBreakpointPreview] = useState<ReadonlySet<LayerId>>(() => new Set());

  const [snapPixels, setSnapPixels] = useState(true);
  const [camera, setCameraRaw] = useState<Camera>({ x: 0, y: 0, zoom: 1 });
  const [cursorsHidden, setCursorsHidden] = useState(false);
  const [followingId, setFollowingId] = useState<ClientId | null>(null);

  const [cursorChat, setCursorChat] = useState<{
    readonly at: Point;
    readonly text: string;
  } | null>(null);

  const [commentsPanelOpen, setCommentsPanelOpen] = useState(false);
  const [commentsHidden, setCommentsHidden] = useState(false);

  const [commentFilters, setCommentFilters] = useState<CommentPanelFilters>({
    search: "",
    author: "",
    pageFilter: "all",
    showResolved: false,
    sort: "newest",
  });

  const [activeThreadId, setActiveThreadId] = useState<CommentThreadId | null>(null);
  const [pendingComposer, setPendingComposer] = useState<PendingCommentComposer | null>(null);
  const [resolvedToast, setResolvedToast] = useState<ResolvedCommentToast | null>(null);
  const resolvedToastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const unreadCommentCount = useMemo(() => {
    let count = 0;

    for (const thread of commentsState.threads) {
      if (
        thread.status === "open" &&
        isCommentThreadUnread(
          thread,
          commentsState.readTimestamps.get(thread.id),
          commentsState.selfAuthorId,
        )
      ) {
        count += 1;
      }
    }

    return count;
  }, [commentsState.threads, commentsState.readTimestamps, commentsState.selfAuthorId]);

  const selectTool = useCallback(
    (next: Tool) => {
      if (next === "Comment" && !commentsState.canComment) return;
      choose(next);

      if (next === "Comment") {
        setCommentsHidden(false);
      } else {
        setPendingComposer(null);
      }
    },
    [commentsState.canComment],
  );

  useEffect(() => {
    if (!commentsState.canComment && tool === "Comment") {
      choose("Select");
      setPendingComposer(null);
    }
  }, [commentsState.canComment, tool]);

  const [interfaceMode, setInterfaceMode] = useState<InterfaceMode>("full");
  const [navigation, navigateWithKey] = useReducer(navigationKeys, null);
  const [cssHost, setCssHost] = useState<HTMLDivElement | null>(null);
  const [scale, setScale] = useState<ExportSize>(2);
  const main = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const images = useRef<HTMLInputElement>(null);
  const layerName = useRef<HTMLInputElement>(null);
  const opacityEntry = useRef<OpacityEntry | undefined>(undefined);
  const temporaryNavigation = navigation?.mode ?? null;

  /** Any user-driven camera motion cancels viewport follow mode immediately. */
  const setCamera: typeof setCameraRaw = useCallback((next) => {
    setFollowingId(null);
    setCameraRaw(next);
  }, []);

  const openCursorChat = useCallback(
    (at?: Point) => {
      if (!collab.isCollaborative()) return;
      const stage = main.current;

      if (stage === null) return;
      const worldCursor = presence.getLocalCursor();

      const anchor =
        at ??
        (worldCursor === null
          ? { x: stage.clientWidth / 2, y: stage.clientHeight / 2 }
          : {
              x: worldCursor.x * camera.zoom + camera.x,
              y: worldCursor.y * camera.zoom + camera.y,
            });

      setCursorChat({ at: anchor, text: "" });
    },
    [camera.x, camera.y, camera.zoom],
  );

  const toggleFollow = useCallback((peer: PeerPresence) => {
    setFollowingId((current) => (current === peer.clientId ? null : peer.clientId));
  }, []);

  function hasActiveGesture() {
    return (
      main.current?.querySelector("[data-gesture]") != null ||
      document.querySelector(".item[data-dragging]") !== null
    );
  }

  function center(target: "page" | ReadonlySet<LayerId>) {
    const element = main.current;

    if (element === null || (target !== "page" && target.size === 0)) return;
    const scene = indexScene(session.get().sheet, element);

    const next = fit(scene, element.clientWidth, element.clientHeight, target);

    if (next !== undefined) setCamera(next);
  }

  const views = useRef({
    file: activeFile,
    page: design.activePageId,
    cameras: new Map<PageId, Camera>(),
  });

  const restoreView = useEffectEvent(() => {
    const previous = views.current;

    if (previous.file !== activeFile) {
      previous.cameras.clear();
      fold({ kind: "reset" });
    } else if (previous.page !== design.activePageId) previous.cameras.set(previous.page, camera);
    views.current = { file: activeFile, page: design.activePageId, cameras: previous.cameras };

    if (followingId === null) {
      const saved = previous.cameras.get(design.activePageId);

      if (saved === undefined) center("page");
      else setCameraRaw(saved);
    }

    setBreakpointPreview(new Set());
    clear();
  });

  useLayoutEffect(() => {
    restoreView();
  }, [activeFile, design.activePageId]);

  useEffect(() => {
    if (collabState.roomId === null) return undefined;

    void commentStore.startCollab(collab);

    return () => {
      commentStore.stopCollab();
    };
  }, [collabState.roomId]);

  useEffect(() => {
    const handlers = {
      onRemoteReplica: (
        replica: Parameters<typeof session.applyRemoteReplica>[0],
        notice?: string,
      ) => {
        session.applyRemoteReplica(replica, notice);
      },
      onPeersSnapshot: (peers: readonly PeerPresence[]) => {
        presence.setRemotePeers(peers);
        presence.resyncLocalAgent();
      },
      onPeerUpdate: (peer: PeerPresence) => {
        presence.upsertRemotePeer(peer);
      },
      onPeerLeft: (clientId: ClientId) => {
        presence.removeRemotePeer(clientId);
      },
      getInitialPresence: () => presence.buildLocalPayload(),
      onNotice: (notice: string) => {
        session.reportNotice(notice);
      },
    };

    collab.attachHandlers(handlers);

    if (collab.isCollaborative()) {
      void collab.start(handlers);
    }

    return () => {
      collab.stop();
    };
  }, []);

  useEffect(() => {
    if (collabState.roomId !== null) return;
    commentStore.setActiveLocalFile(directory.current.id);
  }, [collabState.roomId, directory.current.id]);

  useEffect(
    () => () => {
      if (resolvedToastTimer.current !== null) clearTimeout(resolvedToastTimer.current);
    },
    [],
  );

  const openCommentThread = useCallback(
    (threadId: CommentThreadId) => {
      const currentDesign = session.get().design;
      const thread = commentStore.getSnapshot().threads.find((item) => item.id === threadId);

      if (thread === undefined) return;
      const stage = main.current;

      const resolved = resolveCanvasCommentAnchor(
        currentDesign,
        thread.anchor,
        stage === null ? undefined : indexScene(session.get().sheet, stage),
      );

      if (resolved.pageId !== currentDesign.activePageId) {
        if (viewer) flushSync(() => session.viewPage(resolved.pageId));
        else flushSync(() => session.pageCommand({ kind: "select", id: resolved.pageId }));
      }

      if (stage !== null) {
        const sx = resolved.x * camera.zoom + camera.x;
        const sy = resolved.y * camera.zoom + camera.y;
        const pad = 48;

        if (sx < pad || sx > stage.clientWidth - pad || sy < pad || sy > stage.clientHeight - pad) {
          setCamera({
            zoom: camera.zoom,
            x: stage.clientWidth / 2 - resolved.x * camera.zoom,
            y: stage.clientHeight / 2 - resolved.y * camera.zoom,
          });
        }
      }

      setCommentsHidden(false);
      setPendingComposer(null);
      setActiveThreadId(threadId);
      commentStore.markThreadRead(threadId);
    },
    [camera.x, camera.y, camera.zoom, setCamera, viewer],
  );

  const handleCommentCanvasClick = useCallback(
    (click: {
      readonly world: Point;
      readonly screen: Point;
      readonly layerId: LayerId | null;
      readonly scene: Scene;
    }) => {
      const anchor = createCanvasCommentAnchor(
        session.get().design,
        click.world,
        click.layerId,
        click.scene,
      );

      setCommentsHidden(false);
      setActiveThreadId(null);
      setPendingComposer({ anchor, screen: click.screen });
    },
    [],
  );

  const handleSubmitComposer = useCallback(
    (anchor: CommentAnchor, body: string, attachments: readonly CommentAttachment[]) => {
      const result = commentStore.createThread({ anchor, body, attachments });

      if (!result.ok) return result;
      setCommentsHidden(false);
      setPendingComposer(null);
      setActiveThreadId(result.threadId);

      return { ok: true as const };
    },
    [],
  );

  const handleThreadResolved = useCallback((threadId: CommentThreadId) => {
    setActiveThreadId(null);
    setResolvedToast({ threadId });

    if (resolvedToastTimer.current !== null) clearTimeout(resolvedToastTimer.current);
    resolvedToastTimer.current = setTimeout(() => {
      resolvedToastTimer.current = null;
      setResolvedToast(null);
    }, 8_000);
  }, []);

  const handleUndoResolved = useCallback((threadId: CommentThreadId) => {
    if (resolvedToastTimer.current !== null) {
      clearTimeout(resolvedToastTimer.current);
      resolvedToastTimer.current = null;
    }

    setResolvedToast(null);
    commentStore.setThreadStatus(threadId, "open");
  }, []);

  useEffect(() => {
    const stage = main.current;

    const viewport =
      stage === null
        ? undefined
        : {
            x: camera.x,
            y: camera.y,
            zoom: camera.zoom,
            width: stage.clientWidth,
            height: stage.clientHeight,
          };

    presence.setLocalContext(design.activePageId, [...selection], viewport);
  }, [design.activePageId, selection, camera]);

  // Follow another collaborator's page and viewport until the local user moves.
  useEffect(() => {
    if (followingId === null) return;
    const target = presenceState.peers.find((peer) => peer.clientId === followingId);

    if (target === undefined) {
      setFollowingId(null);

      return;
    }

    if (target.pageId !== design.activePageId) {
      session.viewPage(target.pageId);
    }

    const stage = main.current;

    if (target.viewport !== undefined && stage !== null) {
      setCameraRaw(followedCamera(target.viewport, stage.clientWidth, stage.clientHeight));
    }
  }, [followingId, presenceState.peers, design.activePageId]);

  const handleStagePointerMove = useEffectEvent((event: PointerEvent) => {
    const stage = main.current;

    if (stage === null || !collab.isCollaborative()) return;
    const rect = stage.getBoundingClientRect();

    presence.setLocalCursor(
      toWorld(camera, { x: event.clientX - rect.left, y: event.clientY - rect.top }),
    );
  });

  const handleStageContextMenu = useEffectEvent((event: MouseEvent) => {
    const stage = main.current;

    if (stage === null || event.defaultPrevented || !collab.isCollaborative() || hasActiveGesture())
      return;
    event.preventDefault();
    const rect = stage.getBoundingClientRect();
    openCursorChat({ x: event.clientX - rect.left, y: event.clientY - rect.top });
  });

  useEffect(() => {
    const stage = main.current;

    if (stage === null) return undefined;

    function onLeave() {
      if (collab.isCollaborative()) presence.setLocalCursor(null);
    }

    stage.addEventListener("pointermove", handleStagePointerMove);
    stage.addEventListener("pointerleave", onLeave);
    stage.addEventListener("contextmenu", handleStageContextMenu);

    return () => {
      stage.removeEventListener("pointermove", handleStagePointerMove);
      stage.removeEventListener("pointerleave", onLeave);
      stage.removeEventListener("contextmenu", handleStageContextMenu);
    };
  }, []);

  function showInterface(next: InterfaceMode) {
    const stage = main.current;

    if (stage === null || interfaceMode === next || hasActiveGesture()) return;

    const before = stage.getBoundingClientRect();
    flushSync(() => setInterfaceMode(next));
    const after = stage.getBoundingClientRect();
    const dx = before.x - after.x;
    const dy = before.y - after.y;

    if (dx === 0 && dy === 0) return;
    const shift = (view: Camera) => ({ ...view, x: view.x + dx, y: view.y + dy });
    const saved = views.current.cameras;

    for (const [id, view] of saved) saved.set(id, shift(view));
    setCamera(shift);
  }

  function zoom(factor: number) {
    const element = main.current;

    if (element !== null)
      setCamera(
        zoomAt(camera, { x: element.clientWidth / 2, y: element.clientHeight / 2 }, factor),
      );
  }

  function toggleBreakpointPreview(id: LayerId) {
    setBreakpointPreview((current) => {
      const next = new Set(current);

      if (next.has(id)) next.delete(id);
      else next.add(id);

      return next;
    });
  }

  function clear() {
    setSample(null);
    setShaderMenuOpen(false);
    setSelection(new Set());
    choose("Select");
  }

  const select = useCallback((layer: Layer, extend: boolean) => {
    setSelection((current) => {
      const next = new Set(extend ? current : []);

      if (next.has(layer.id)) next.delete(layer.id);
      else next.add(layer.id);

      return next;
    });
    choose("Select");
  }, []);

  function jump(layer: Layer) {
    if (hasActiveGesture() || sample !== null) return;
    select(layer, false);
    center(new Set([layer.id]));
  }

  function addArtboard(spec: ArtboardSpec) {
    const stage = main.current;

    if (!stage || hasActiveGesture() || sample !== null) return;
    const x = nextArtboardX(indexScene(sheet, stage).byId.values());
    const { name, width, height } = spec;
    const frame = { ...newLayer(fresh(), "Frame", { x, y: 0, width, height }), name };
    session.dispatch({ kind: "add", layers: [frame] });

    if (session.get().sheet !== sheet) jump(frame);
  }

  function placeShader(kind: ShaderKind) {
    const stage = main.current;

    if (!stage || hasActiveGesture() || sample !== null) return;
    setShaderMenuOpen(false);
    const def = shaderDefinition(kind);

    if (
      selection.size === 1 &&
      first !== undefined &&
      first.group !== true &&
      def.image !== "none" &&
      !Predicate.isString(first.fill) &&
      first.fill.kind === "image"
    ) {
      const fill = defaultShaderFill(kind, { image: first.fill.src });
      session.dispatch({
        kind: "change",
        edits: new Map([[first.id, { fill, fillEnabled: true }]]),
      });
      choose("Select");

      return;
    }

    const parentFrame =
      selection.size === 1 && first !== undefined && first.kind === "Frame" && first.group !== true
        ? first
        : undefined;

    const width = 320;
    const height = 240;

    const midpoint = toWorld(camera, {
      x: stage.clientWidth / 2,
      y: stage.clientHeight / 2,
    });

    const origin =
      parentFrame !== undefined
        ? {
            x: Math.round((parentFrame.width - width) / 2),
            y: Math.round((parentFrame.height - height) / 2),
          }
        : {
            x: Math.round(midpoint.x - width / 2),
            y: Math.round(midpoint.y - height / 2),
          };

    const layer: Layer = {
      ...newLayer(
        fresh(),
        "Rectangle",
        { x: origin.x, y: origin.y, width, height },
        parentFrame?.id ?? null,
      ),
      name: def.label,
      fill: defaultShaderFill(kind),
    };

    session.dispatch({ kind: "add", layers: [layer] });

    if (session.get().sheet !== sheet) {
      setSelection(new Set([layer.id]));
      choose("Select");
    }
  }

  function step(forward: boolean) {
    if (forward) session.redo();
    else session.undo();

    if (session.get().sheet.layers !== sheet.layers) clear();
  }

  function setAbsolute(layer: Layer, mode: "flow" | "absolute") {
    const measured = indexScene(sheet, main.current ?? undefined).byId.get(layer.id) ?? layer;

    const patch: Patch =
      mode === "flow"
        ? { pins: null }
        : {
            ...freezeFill(measured),
            pins: { horizontal: "start", vertical: "start" },
            x: measured.x,
            y: measured.y,
          };

    session.dispatch({ kind: "change", edits: new Map([[layer.id, patch]]) });
  }

  function selected() {
    return new Set(members.map((layer) => layer.id));
  }

  const reparent = useCallback(
    (id: LayerId, parent: LayerId | null) => {
      const scene = indexScene(sheet, main.current ?? undefined);
      const command = relocate(scene, id, parent, { x: 0, y: 0 });

      if (command === null) return;
      session.dispatch(command);
      choose("Select");
      setSelection(new Set([id]));
    },
    [sheet],
  );

  const tree = useMemo(() => indexScene(sheet), [sheet]);
  const page = design.activePageId;
  const emptyFolds = useMemo(() => new Set<LayerId>(), []);
  const folded = folds.get(page) ?? emptyFolds;

  const toggleFold = useCallback((id: LayerId) => fold({ kind: "toggle", page, id }), [page]);
  const allClosed = tree.children.keys().every((id) => id === null || folded.has(id));

  function collapseTree() {
    if (hasActiveGesture()) return;
    fold({ kind: "collapse", page, scene: tree });
  }

  const members = editableRoots(sheet.layers, selection);

  function beginSample(target: SampleTarget) {
    const stage = main.current;

    if (
      stage === null ||
      hasActiveGesture() ||
      temporaryNavigation !== null ||
      document.querySelector("dialog[open], :popover-open") !== null ||
      (target !== "clipboard" && !members.some((layer) => layer.group !== true))
    )
      return;
    const surface = stage.querySelector(".stage");

    if (surface === null) return;
    setSample({
      sheet,
      layers: members,
      fillIndex,
      target,
      camera,
      scene: indexScene(sheet, stage),
      rect: stage.getBoundingClientRect(),
      background: getComputedStyle(surface).backgroundColor,
    });
  }

  const first = members[0];

  const fillIndex =
    first && selection.size === 1
      ? paintFocus?.selection === selection && orderedFills(first)[paintFocus.index]
        ? paintFocus.index
        : primaryIndex(first)
      : 0;

  const activePaint = first && paintLayer(first, fillIndex);

  function focusPaint(index: number) {
    setPaintFocus({ selection, index });
    setGradientSelection(null);
  }

  const hasGradient =
    selection.size === 1 &&
    activePaint !== undefined &&
    isGradient(activePaint.fill) &&
    activePaint.fillEnabled !== false;

  const gradientEditing = hasGradient && selection === gradientSelection && tool === "Select";

  function toggleGradient() {
    if (!hasGradient || hasActiveGesture()) return;
    choose("Select");
    setGradientSelection(gradientEditing ? null : selection);
  }

  const common = first?.parent ?? null;
  const parent = common === null ? undefined : tree.byId.get(common);

  const movable = members.filter(
    (layer) => layer.parent === null || flowAxis(tree.byId.get(layer.parent), layer) === undefined,
  );

  const canAlign =
    movable.length > 1 || (selection.size === 1 && movable.length === 1 && parent !== undefined);

  const canDistribute = movable.length >= 3;

  function swapSelectionPaints() {
    if (hasActiveGesture()) return;
    const edits = paintEditsAt(members, fillIndex, swapPaints);

    if (edits.size > 0) session.dispatch({ kind: "change", edits });
  }

  function order(direction: LayerOrder) {
    if (members.length === 0 || hasActiveGesture()) return;

    session.dispatch({ kind: "order", ids: selection, direction });
  }

  function resizeSelection(action: ResizeAction) {
    const stage = main.current;

    if (sample !== null || stage === null || members.length === 0 || hasActiveGesture()) return;
    const edits = resizeEdits(indexScene(sheet, stage), members, action);

    if (edits.size > 0) session.dispatch({ kind: "change", edits });
  }

  function arrange(action: Arrangement) {
    if (!canAlign || (action.mode === "distribute" && !canDistribute) || hasActiveGesture()) return;
    const scene = indexScene(sheet, main.current ?? undefined);
    const edits = arrangementEdits(scene, movable, action);

    if (edits.size > 0) session.dispatch({ kind: "change", edits });
  }

  const canWrap =
    members.length > 0 &&
    members.length === selection.size &&
    members.every((item) => item.parent === common);

  const canGroup = canWrap && members.length > 1 && axis(parent) === undefined;
  const canUngroup = members.length === 1 && first?.group === true && axis(parent) === undefined;
  const canRemoveLayout = selection.size === 1 && axis(first) !== undefined;

  function exportSelection(request: ExportRequest) {
    if (selection.size !== 1) return Promise.resolve();

    // CSS keeps the authored flex and sizing constraints, even for a protected layer.
    if (request.format === "css") {
      const [id] = selection;
      const layer = id === undefined ? undefined : tree.byId.get(id);

      if (!layer || hasActiveGesture()) return Promise.resolve();

      return session.exportSelection(tree, layer, request);
    }

    if (first === undefined) return Promise.resolve();
    const scene = indexScene(sheet, main.current ?? undefined);

    return session.exportSelection(scene, scene.byId.get(first.id) ?? first, request);
  }

  function exportVideoSelection(options: VideoExportOptions) {
    if (selection.size !== 1 || first === undefined) return Promise.resolve();
    const scene = indexScene(sheet, main.current ?? undefined);

    return session.exportVideoSelection(scene, scene.byId.get(first.id) ?? first, options);
  }

  function wrap(mode: "frame" | "flex" | "group") {
    if (!canWrap || (mode === "group" && !canGroup)) return;
    const scene = indexScene(sheet, main.current ?? undefined);
    const command = wrapLayers(scene, members, fresh(), mode);
    session.dispatch(command);
    setSelection(new Set([command.frame.id]));
    choose("Select");
  }

  function removeLayout() {
    if (!canRemoveLayout || first === undefined) return;
    const scene = indexScene(sheet, main.current ?? undefined);
    const command = removeAutoLayout(scene, first);

    if (command !== null) session.dispatch(command);
  }

  function ungroup() {
    if (!canUngroup) return;
    const scene = indexScene(sheet, main.current ?? undefined);
    const placements = new Map<LayerId, Pick<Layer, "x" | "y" | "rotation">>();

    for (const child of scene.children.get(first.id) ?? []) {
      const measured = scene.byId.get(child.id) ?? child;
      placements.set(child.id, {
        ...relativePose(scene, measured, common, { x: 0, y: 0 }),
        ...freezeFill(measured),
      });
    }

    session.dispatch({ kind: "ungroup", id: first.id, placements });
    setSelection(new Set(placements.keys()));
  }

  function remove() {
    const ids = selected();

    if (ids.size === 0) return;
    session.dispatch({ kind: "remove", ids });
    clear();
  }

  const pendingTransfer = useRef<symbol | null>(null);
  useLayoutEffect(
    () => () => {
      pendingTransfer.current = null;
    },
    [sheet, selection, sample],
  );

  function selectPasted(roots: readonly LayerId[] | void) {
    if (roots === undefined) return;
    setSelection(new Set(roots));
    choose("Select");
  }

  async function transfer(action: TransferAction) {
    const stage = main.current;

    if (sample !== null || stage === null || members.length === 0 || hasActiveGesture()) return;
    const ticket = Symbol();
    pendingTransfer.current = ticket;

    function current() {
      return (
        pendingTransfer.current === ticket &&
        session.get().sheet === sheet &&
        !hasActiveGesture() &&
        !isEditing(document.activeElement)
      );
    }

    if (action === "copyStyles") {
      if (first !== undefined && selection.size === 1 && first.group !== true)
        await session.copyStyles(first);

      return;
    }

    if (action === "pasteStyles") {
      if (!members.some((item) => item.group !== true)) return;
      const text = await session.readStyles();

      if (text !== undefined && current()) session.pasteStyles(text, selection);

      return;
    }

    if (action === "overlay" || action === "replace") {
      const source = await session.readSource();

      if (source !== undefined && current()) {
        const outcome = await session.pasteAt(
          source,
          action,
          selection,
          indexScene(sheet, stage),
          fresh,
        );

        if (outcome !== undefined) {
          selectPasted(outcome.roots);

          if (outcome.pendingImages !== null) setPendingFigmaImages(outcome.pendingImages);
        }
      }

      return;
    }

    const layers = detachBranches(sheet, indexScene(sheet, stage), members);
    const copied = await session.copyBranches(layers);

    if (action === "cut" && copied && current()) remove();
  }

  const repeat = useRef<{ selected: ReadonlySet<LayerId>; origins: DuplicateOrigins } | null>(null);

  function commitCopies({ command, roots, sources }: CopyCommit) {
    if (roots.length === 0) return;
    session.dispatch(command);

    if (session.get().sheet === sheet) return;
    const next = new Set(roots);
    repeat.current = { selected: next, origins: duplicateOrigins(sources, roots) };
    setSelection(next);
  }

  function duplicate() {
    if (hasActiveGesture()) return;
    const previous = repeat.current?.selected === selection ? repeat.current.origins : undefined;
    const { layers, roots } = copies(sheet, selected(), fresh, previous);
    commitCopies({ command: { kind: "add", layers }, roots, sources: members });
  }

  async function addImages(files: readonly File[], point?: { x: number; y: number }) {
    const stage = main.current;

    if (!stage || !files.length || hasActiveGesture() || sample !== null) return;
    const at = toWorld(camera, point ?? { x: stage.clientWidth / 2, y: stage.clientHeight / 2 });
    const ids = await session.importImages(files, { kind: "add", at, fresh });
    selectPasted(ids);
  }

  async function importWebSnapshot(submission: WebSnapshotSubmission) {
    const stage = main.current;

    if (stage === null) return { ok: false as const, reason: "Canvas unavailable." };
    const x = nextArtboardX(indexScene(session.get().sheet, stage).byId.values());

    const options =
      submission.name === undefined
        ? { viewportWidth: submission.viewportWidth, origin: { x, y: 0 } }
        : {
            viewportWidth: submission.viewportWidth,
            origin: { x, y: 0 },
            name: submission.name,
          };

    const result = await session.importWebSnapshot(submission.source, options, fresh);

    if (!result.ok) return result;
    const rootLayer = session.get().sheet.layers.find((layer) => layer.id === result.root);

    if (rootLayer !== undefined) {
      setSelection(new Set([rootLayer.id]));
      choose("Select");
      center(new Set([rootLayer.id]));
    }

    return { ok: true as const };
  }

  const activePendingImages = useMemo<PendingFigmaImages | null>(() => {
    if (pendingFigmaImages === null) return null;
    const ids = new Set(sheet.layers.map((layer) => layer.id));
    const items = pendingFigmaImages.items.filter((item) => ids.has(item.layerId));

    return items.length > 0 ? { fileKey: pendingFigmaImages.fileKey, items } : null;
  }, [pendingFigmaImages, sheet.layers]);

  async function fetchMissingFigmaImages(submission: FigmaImagesSubmission) {
    if (activePendingImages === null) {
      return { ok: false as const, reason: "No pending Figma images remain on this page." };
    }

    const result = await Effect.runPromise(
      Effect.result(
        fetchFigmaImages({
          fileKey: submission.fileKey,
          token: submission.token,
          items: activePendingImages.items,
        }),
      ),
    );

    if (Result.isFailure(result)) {
      return { ok: false as const, reason: result.failure.reason };
    }

    const current = session.get();
    const applied = applyResolvedFigmaImages(current.design, result.success.resolved);

    if (applied.appliedCount === 0) {
      return {
        ok: false as const,
        reason: "Figma returned no matching image URLs for these layers.",
      };
    }

    const remaining = result.success.unresolved;

    const summary =
      remaining.length === 0
        ? "Fetched " +
          String(applied.appliedCount) +
          (applied.appliedCount === 1 ? " Figma image" : " Figma images")
        : "Fetched " +
          String(applied.appliedCount) +
          " of " +
          String(activePendingImages.items.length) +
          " Figma images";

    const committed = session.applyFigmaImages(
      current.file,
      current.design,
      applied.design,
      summary,
    );

    if (!committed) {
      return { ok: false as const, reason: "Document changed while fetching images. Try again." };
    }

    setPendingFigmaImages(
      remaining.length > 0 ? { fileKey: submission.fileKey, items: remaining } : null,
    );

    return { ok: true as const };
  }

  async function openPickedFile(file: File) {
    const missing = await session.open(file, fresh);
    setPendingFigmaImages(
      missing !== undefined && missing.length > 0 ? { fileKey: null, items: missing } : null,
    );
  }

  async function pasteBranchesFromClipboard(
    source: LayerSource,
    scene: Scene,
    selectedMembers: readonly Layer[],
    at: { readonly x: number; readonly y: number },
  ) {
    const outcome = await session.pasteLayers(source, scene, selectedMembers, at, fresh);

    if (outcome === undefined) return;
    selectPasted(outcome.roots);

    if (outcome.pendingImages !== null) setPendingFigmaImages(outcome.pendingImages);
  }

  async function addHtml(source: string | File, stage: HTMLElement) {
    const at = toWorld(camera, { x: stage.clientWidth / 2, y: stage.clientHeight / 2 });
    const id = await session.importHtml(source, at, fresh);

    if (id !== undefined) {
      setSelection(new Set([id]));
      choose("Select");
    }
  }

  const clipboard = useEffectEvent((event: ClipboardEvent) => {
    const stage = main.current;
    const data = event.clipboardData;

    if (
      dashboard ||
      snapshotDialog ||
      figmaImagesDialog ||
      sample !== null ||
      stage === null ||
      hasActiveGesture() ||
      event.defaultPrevented ||
      isEditing(event.target)
    )
      return;

    if (event.type === "copy" || event.type === "cut") {
      if (viewer && event.type === "cut") return;

      if (members.length === 0 || window.getSelection()?.isCollapsed === false) return;
      event.preventDefault();
      void transfer(event.type);

      return;
    }

    if (viewer || data === null) return;
    pendingTransfer.current = null;
    const plain = data.getData("text/plain");

    if (plain.startsWith(themeClipboardMarker)) {
      event.preventDefault();
      session.pasteThemeText(plain);

      return;
    }

    const source = layerSource(plain, data.getData("text/html"), data.getData("image/svg+xml"));

    if ((source.format === "html" || source.format === "unsupported") && data.files.length > 0) {
      event.preventDefault();
      void addImages(Array.from(data.files));

      return;
    }

    if (source.format === "unsupported") return;
    event.preventDefault();

    if (source.format === "native" || source.format === "figma") {
      if (selection.size > 0 && members.length === 0) return;
      const at = toWorld(camera, { x: stage.clientWidth / 2, y: stage.clientHeight / 2 });
      void pasteBranchesFromClipboard(source, indexScene(sheet, stage), members, at);

      return;
    }

    void addHtml(source.text, stage);
  });

  const desktopActionsRef = useRef<Pick<
    NonNullable<ReturnType<typeof useDesktop>>,
    "enterRoom"
  > | null>(null);

  const desktop = useDesktop(design, {
    step,
    zoom,
    scale: camera.zoom,
    busy: () => sample !== null || hasActiveGesture(),
    hasSelection: !viewer && !dashboard && !snapshotDialog && selection.size > 0,
    openDashboard: () => {
      if (!hasActiveGesture()) setDashboard((current) => !current);
    },
    renameSelection: () => {
      if (
        !viewer &&
        !dashboard &&
        !snapshotDialog &&
        !hasActiveGesture() &&
        !isEditing(document.activeElement) &&
        selection.size === 1 &&
        layerName.current !== null
      ) {
        showInterface("full");
        layerName.current.focus();
        layerName.current.select();
      }
    },
    pasteReplace: () => {
      if (
        !viewer &&
        !dashboard &&
        !snapshotDialog &&
        !hasActiveGesture() &&
        !isEditing(document.activeElement) &&
        selection.size > 0
      ) {
        void transfer("replace");
      }
    },
    renameDocument: (nextName: string) => {
      if (viewer) return;
      const trimmed = nextName.trim() || "Untitled";

      if (trimmed !== sheet.name) session.dispatch({ kind: "rename", name: trimmed });
    },
    onCollabContinuation: (continuation) => {
      if (continuation.past.length > 0 || continuation.future.length > 0) {
        session.restoreDesktopHistory(continuation.past, continuation.future);
      }

      IpcCollabContinuationAction.match(continuation.action, {
        Upload: (upload) => {
          setPendingDesktopUpload(upload);
          setShareDialog(true);
        },
        Join: ({ rawLink }) => {
          const parsedRoom = parseRoomLink(rawLink);

          if (parsedRoom === null) return;
          desktopActionsRef.current?.enterRoom(parsedRoom);
          void collab.openRoom(parsedRoom);
        },
        Invite: ({ rawLink }) => {
          const hashPart = rawLink.includes("#") ? rawLink.slice(rawLink.indexOf("#")) : rawLink;
          const invite = parseInviteFragment(hashPart);

          if (invite !== null) setPendingInvite(invite);
        },
      });
    },
  });

  const { copyPageLink, copyLayerLink } = useDeepLink({
    design,
    directory,
    room:
      collabState.roomId === null || collabState.wsUrl === null
        ? null
        : { id: collabState.roomId, wsUrl: collabState.wsUrl },
    roomLoaded: collabState.documentLoaded,
    desktopReady: desktop === null ? null : desktop.ready,
    onExpandPage: (pageId) => fold({ kind: "expand", page: pageId }),
    onSelect: setSelection,
    onCenter: center,
  });

  desktopActionsRef.current = desktop;

  const leaveActiveRoom = useCallback(() => {
    if (desktop !== null) {
      desktop.leaveRoom();

      return;
    }

    collab.leaveRoom();
    session.leaveRoom();

    if (desktopKey === undefined) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  }, [desktop]);

  const desktopShareContext: DesktopShareContext | undefined =
    desktop === null
      ? undefined
      : {
          dirty: desktop.dirty,
          activeCollabOrigin: desktop.activeCollabOrigin,
          captureReloadDocument: desktop.captureReloadDocument,
          onEnterRoom: desktop.enterRoom,
          onLeaveRoom: desktop.leaveRoom,
          onReleaseUnusedCollabOrigin: desktop.releaseUnusedCollabOrigin,
        };

  const pageFonts = usePageGoogleFonts(sheet, {
    enabled: googleFonts.enabled,
    desktopFamilies: desktop?.families ?? noDesktopFamilies,
  });

  useEffect(() => {
    if (aiMode === null && !aiSettingsOpen) return undefined;
    let cancelled = false;

    void Effect.runPromise(getHostAiStatus()).then((status) => {
      if (!cancelled) setAiHostState(status);

      return undefined;
    });

    if (aiMode !== null) {
      void Effect.runPromise(fetchAiCatalog()).then((catalog) => {
        if (!cancelled) setAiCatalog(catalog);

        return undefined;
      });
    }

    return () => {
      cancelled = true;
    };
  }, [aiMode, aiSettingsOpen]);

  useEffect(() => {
    if (viewer) {
      setAiMode(null);
      setAiSettingsOpen(false);
      setAiPlaceholders([]);
    }
  }, [viewer]);

  const toggleAiMode = useCallback((next: AiBarMode) => {
    setShaderMenuOpen(false);
    setAiMode((current) => (current === next ? null : next));
  }, []);

  const triggerRemoveBackground = useCallback(() => {
    setShaderMenuOpen(false);
    setAiMode((current) => current ?? "image");
    setRemoveBgSignal((count) => count + 1);
  }, []);

  const shortcut = useEffectEvent((e: KeyboardEvent) => {
    const previous = opacityEntry.current;

    if (!e.repeat) opacityEntry.current = undefined;

    if (
      dashboard ||
      snapshotDialog ||
      figmaImagesDialog ||
      aiSettingsOpen ||
      extractColorsTarget !== null ||
      aiVectorizeTarget !== null ||
      sample !== null ||
      e.defaultPrevented ||
      e.isComposing ||
      e.key === "Process"
    )
      return;

    const key = e.key.toLowerCase();
    const command = e.ctrlKey || e.metaKey;

    if (!viewer && command && e.shiftKey && !e.altKey && (e.code === "KeyI" || e.code === "KeyJ")) {
      e.preventDefault();

      if (!e.repeat && !hasActiveGesture()) {
        toggleAiMode(e.code === "KeyJ" ? "svg" : "image");
      }

      return;
    }

    if (isEditing(e.target)) {
      if (desktop && command && !e.altKey && ["n", "o", "s"].includes(key)) {
        if (e.target instanceof HTMLElement) e.target.blur();
        desktop.shortcut(e);
      }

      return;
    }

    if (desktop?.shortcut(e) === true) return;

    if (!command && !e.altKey && e.shiftKey && e.code === "KeyM") {
      e.preventDefault();

      if (!e.repeat) setCursorsHidden((hidden) => !hidden);

      return;
    }

    if (!command && !e.altKey && !e.shiftKey && e.key === "/" && collab.isCollaborative()) {
      e.preventDefault();

      if (!e.repeat && !hasActiveGesture()) openCursorChat();

      return;
    }

    if (key === "escape" && followingId !== null) {
      e.preventDefault();
      setFollowingId(null);

      return;
    }

    if (viewer) {
      if (command && e.shiftKey && !e.altKey && e.code === "KeyD") {
        e.preventDefault();

        if (!e.repeat && !hasActiveGesture()) setDashboard(true);

        return;
      }

      if (!command && !e.altKey && !e.shiftKey && e.code === "KeyI") {
        e.preventDefault();

        if (!e.repeat) beginSample("clipboard");

        return;
      }

      if (
        command &&
        !e.altKey &&
        !e.shiftKey &&
        key === "c" &&
        members.length > 0 &&
        window.getSelection()?.isCollapsed !== false
      ) {
        e.preventDefault();

        if (!e.repeat) void transfer("copy");

        return;
      }

      const reserved = navigationShortcut(e);
      const modifier = key === "alt" || key === "control" || key === "meta" || key === "altgraph";

      if ((reserved || modifier) && !e.repeat && !hasActiveGesture()) {
        navigateWithKey(e);

        if (key === "alt") setMeasuring(true);
      }

      if (reserved || (key === "alt" && navigation?.zoomCode != null)) {
        e.preventDefault();

        return;
      }

      if (command && !e.altKey && !e.shiftKey && (e.key === "'" || e.code === "Quote")) {
        e.preventDefault();

        if (!e.repeat) setShowGrid((enabled) => !enabled);

        return;
      }

      if (!command && !e.altKey && e.shiftKey && e.code === "KeyG") {
        e.preventDefault();

        if (!e.repeat && !hasActiveGesture()) setShowGuides((shown) => !shown);

        return;
      }

      const numeric = numericShortcut(e);

      if (numeric !== undefined && numeric.kind === "zoom") {
        e.preventDefault();

        if (e.repeat || hasActiveGesture()) return;

        if (numeric.target === "actual") zoom(1 / camera.zoom);
        else center(numeric.target === "selection" ? selection : "page");

        return;
      }

      const visibility = interfaceShortcut(e);

      if (visibility !== undefined) {
        e.preventDefault();

        if (!e.repeat) showInterface(changeInterface(interfaceMode, visibility));

        return;
      }

      if (!command && !e.shiftKey && e.altKey && e.code === "KeyL") {
        e.preventDefault();

        if (!e.repeat) collapseTree();

        return;
      }

      const format = copyShortcut(e);

      if (format !== undefined) {
        if (first === undefined || selection.size !== 1) return;
        e.preventDefault();

        if (e.repeat || hasActiveGesture()) return;
        const options: CopyOptions = format === "png" ? { format, scale } : { format };
        void exportSelection({ destination: "clipboard", ...options });

        return;
      }

      const arrow = offsets.get(e.key);

      if (arrow !== undefined && !command && !e.altKey) {
        const amount = e.shiftKey ? nudge.steps.large : nudge.steps.small;
        setCamera((current) => ({
          ...current,
          x: current.x - arrow.x * amount,
          y: current.y - arrow.y * amount,
        }));
        e.preventDefault();

        return;
      }

      if (key === "+" || key === "=") zoom(1.25);
      else if (key === "-") zoom(0.8);
      else if ((command || e.shiftKey) && key === "escape") clear();
      else if (command) {
        if (key === "a") setSelection(navigate(tree, selection, e.shiftKey ? "others" : "all"));
        else if (key === "s") session.download();
        else return;
      } else if (key === "escape" || key === "\\" || (key === "enter" && e.shiftKey)) {
        if (pendingComposer !== null) setPendingComposer(null);
        else if (activeThreadId !== null) setActiveThreadId(null);
        else if (tool !== "Select") clear();
        else setSelection(navigate(tree, selection, "parent"));
      } else if (key === "enter" && selection.size > 0 && tool === "Select") {
        const children = navigate(tree, selection, "children");

        if (children.size > 0) setSelection(children);
      } else if (key === "tab" && selection.size > 0 && tool === "Select") {
        const nextSelection = navigate(tree, selection, e.shiftKey ? "previous" : "next");

        if (nextSelection.size === 0) return;
        setSelection(nextSelection);
      } else if (key === "v") selectTool("Select");
      else if (key === "h") selectTool("Hand");
      else if (key === "c" && collabViewer && commentsState.canComment) selectTool("Comment");
      else if (key === "backspace" || key === "delete") {
        // Prevent Safari/WebKit from navigating back in history when Backspace is pressed on canvas.
      } else return;

      e.preventDefault();

      return;
    }

    if (command && e.shiftKey && !e.altKey && e.code === "KeyD") {
      e.preventDefault();

      if (!e.repeat && !hasActiveGesture()) setDashboard(true);

      return;
    }

    if (command && e.shiftKey && !e.altKey && e.code === "KeyK") {
      e.preventDefault();

      if (!e.repeat && !hasActiveGesture()) images.current?.click();

      return;
    }

    if (!command && !e.altKey && !e.shiftKey && e.code === "KeyI") {
      e.preventDefault();

      if (!e.repeat) beginSample(selection.size === 0 ? "clipboard" : "fill");

      return;
    }

    if (
      command &&
      !e.altKey &&
      !e.shiftKey &&
      (key === "c" || key === "x") &&
      members.length > 0 &&
      window.getSelection()?.isCollapsed !== false
    ) {
      e.preventDefault();

      if (!e.repeat) void transfer(key === "x" ? "cut" : "copy");

      return;
    }

    const resize = resizeShortcut(e);

    if (resize !== undefined && selection.size > 0) {
      e.preventDefault();

      if (!e.repeat) resizeSelection(resize);

      return;
    }

    const transferAction = placementShortcut(e) ?? styleShortcut(e);

    if (transferAction !== undefined && selection.size > 0) {
      e.preventDefault();

      if (!e.repeat) void transfer(transferAction);

      return;
    }

    const reserved = navigationShortcut(e);
    const modifier = key === "alt" || key === "control" || key === "meta" || key === "altgraph";

    if ((reserved || modifier) && !e.repeat && !hasActiveGesture()) {
      navigateWithKey(e);

      if (key === "alt") setMeasuring(true);
    }

    if (reserved || (key === "alt" && navigation?.zoomCode != null)) {
      e.preventDefault();

      return;
    }

    if (command && !e.altKey && (e.key === "'" || e.code === "Quote")) {
      e.preventDefault();

      if (e.repeat) return;

      if (e.shiftKey) setSnapPixels((enabled) => !enabled);
      else setShowGrid((enabled) => !enabled);

      return;
    }

    if (!command && !e.altKey && e.shiftKey && e.code === "KeyG") {
      e.preventDefault();

      if (!e.repeat && !hasActiveGesture()) setShowGuides((shown) => !shown);

      return;
    }

    if (
      !command &&
      !e.altKey &&
      !e.shiftKey &&
      ((e.code === "KeyG" && hasGradient) || (key === "escape" && gradientEditing))
    ) {
      e.preventDefault();

      if (!e.repeat) toggleGradient();

      return;
    }

    const numeric = numericShortcut(e);

    if (numeric !== undefined) {
      if (numeric.kind === "opacity" && members.length === 0) return;
      e.preventDefault();

      if (e.repeat || hasActiveGesture()) return;

      if (numeric.kind === "opacity") {
        opacityEntry.current = session.setOpacity(selection, {
          kind: "digit",
          digit: numeric.digit,
          at: e.timeStamp,
          previous,
        });
      } else if (numeric.target === "actual") zoom(1 / camera.zoom);
      else center(numeric.target === "selection" ? selection : "page");

      return;
    }

    if (!command && !e.altKey && e.shiftKey && e.code === "KeyX" && members.length > 0) {
      e.preventDefault();

      if (!e.repeat) swapSelectionPaints();

      return;
    }

    const visibility = interfaceShortcut(e);

    if (visibility !== undefined) {
      e.preventDefault();

      if (!e.repeat) showInterface(changeInterface(interfaceMode, visibility));

      return;
    }

    if (!command && !e.shiftKey && e.altKey && e.code === "KeyL") {
      e.preventDefault();

      if (!e.repeat) collapseTree();

      return;
    }

    if (command && !e.shiftKey && !e.altKey && key === "r" && selection.size > 0) {
      e.preventDefault();

      if (!e.repeat && selection.size === 1 && !hasActiveGesture() && layerName.current !== null) {
        showInterface("full");
        layerName.current.focus();
        layerName.current.select();
      }

      return;
    }

    if (command && e.shiftKey && (e.code === "KeyL" || (!e.altKey && e.code === "KeyH"))) {
      e.preventDefault();

      if (e.repeat || hasActiveGesture()) return;

      const edits = protectionEdits(
        sheet.layers,
        selection,
        e.code === "KeyL" ? "locked" : "hidden",
        e.altKey,
      );

      if (edits.size > 0) session.dispatch({ kind: "change", edits });

      return;
    }

    if (!command && e.shiftKey && (e.code === "KeyA" || (e.code === "KeyF" && !e.altKey))) {
      e.preventDefault();

      if (e.altKey) removeLayout();
      else wrap(e.code === "KeyA" ? "flex" : "frame");

      return;
    }

    if (
      !command &&
      !e.shiftKey &&
      e.altKey &&
      e.code === "KeyC" &&
      !e.getModifierState("AltGraph")
    ) {
      if (e.repeat || hasActiveGesture()) return;
      const edits = clippingEdits(members);

      if (edits.size > 0) {
        e.preventDefault();
        session.dispatch({ kind: "change", edits });
      }

      return;
    }

    if (command && !e.altKey && (e.shiftKey ? key === "g" : key === "backspace")) {
      if (canUngroup) {
        e.preventDefault();

        if (!e.repeat && !hasActiveGesture()) ungroup();
      }

      return;
    }

    const direction = stackShortcut(e);

    if (direction !== undefined && selection.size > 0) {
      e.preventDefault();
      order(direction);

      return;
    }

    const action = arrangementShortcut(e);

    if (action !== undefined && canAlign) {
      e.preventDefault();

      if (!e.repeat) arrange(action);

      return;
    }

    const format = copyShortcut(e);

    if (format !== undefined) {
      if (first === undefined || selection.size !== 1) return;
      e.preventDefault();

      if (e.repeat || hasActiveGesture()) return;

      const options: CopyOptions = format === "png" ? { format, scale } : { format };

      void exportSelection({ destination: "clipboard", ...options });

      return;
    }

    if (command || e.altKey) {
      const edits = textShortcuts(e, members);

      if (edits.size > 0) {
        e.preventDefault();
        session.dispatch({ kind: "change", edits });

        return;
      }

      if (e.altKey) return;
    }

    const arrow = offsets.get(e.key);

    if (arrow !== undefined) {
      const amount = e.shiftKey ? nudge.steps.large : nudge.steps.small;
      const delta = { x: arrow.x * amount, y: arrow.y * amount };

      if (selection.size === 0) {
        if (command) return;
        setCamera((current) => ({ ...current, x: current.x - delta.x, y: current.y - delta.y }));
      } else {
        const scene = command ? indexScene(sheet, main.current ?? undefined) : tree;
        const edits = arrowEdits(scene, members, command ? "resize" : "move", delta);

        if (edits.size > 0) session.dispatch({ kind: "change", edits });
      }

      e.preventDefault();

      return;
    }

    if (key === "+" || key === "=") zoom(1.25);
    else if (key === "-") zoom(0.8);
    else if ((command || e.shiftKey) && key === "escape") clear();
    else if (command) {
      if (key === "g") {
        if (e.repeat || hasActiveGesture()) return;

        wrap("group");
      } else if (key === "d") duplicate();
      else if (key === "z" || key === "y") step(key === "y" || e.shiftKey);
      else if (key === "a") setSelection(navigate(tree, selection, e.shiftKey ? "others" : "all"));
      else if (key === "s") session.download();
      else return;
    } else {
      const next = keys.get(key);

      if (key === "escape" || key === "\\" || (key === "enter" && e.shiftKey)) {
        if (pendingComposer !== null) setPendingComposer(null);
        else if (activeThreadId !== null) setActiveThreadId(null);
        else if (tool !== "Select") clear();
        else setSelection(navigate(tree, selection, "parent"));
      } else if (key === "enter" && selection.size > 0 && tool === "Select") {
        const children = navigate(tree, selection, "children");

        if (children.size > 0) setSelection(children);
      } else if (key === "tab" && selection.size > 0 && tool === "Select") {
        const nextSelection = navigate(tree, selection, e.shiftKey ? "previous" : "next");

        if (nextSelection.size === 0) return;
        setSelection(nextSelection);
      } else if (key === "backspace" || key === "delete") remove();
      else if (key === "s" && !e.shiftKey) {
        if (!e.repeat && !hasActiveGesture()) setShaderMenuOpen((open) => !open);
      } else if (next !== undefined) {
        setShaderMenuOpen(false);
        selectTool(next);
      } else return;
    }

    e.preventDefault();
  });

  useEffect(() => {
    function press(e: KeyboardEvent) {
      if (e.key === "Control" || e.key === "Meta") setDirect(true);
      shortcut(e);
    }

    function release(e: KeyboardEvent) {
      if (!e.ctrlKey && !e.metaKey) setDirect(false);

      if (!e.altKey) setMeasuring(false);
      navigateWithKey(e);
    }

    function endOpacityEntry() {
      opacityEntry.current = undefined;
    }

    function resetNavigation() {
      endOpacityEntry();
      setSample(null);
      setMeasuring(false);
      setDirect(false);
      navigateWithKey(null);
    }

    function focusIn(e: FocusEvent) {
      if (isEditing(e.target)) resetNavigation();
    }

    function visibilityChange() {
      if (document.hidden) resetNavigation();
    }

    function onClipboard(event: ClipboardEvent) {
      clipboard(event);
    }

    window.addEventListener("paste", onClipboard);
    window.addEventListener("copy", onClipboard);
    window.addEventListener("cut", onClipboard);
    window.addEventListener("pointerdown", endOpacityEntry, true);
    window.addEventListener("keydown", press);
    window.addEventListener("keyup", release);
    window.addEventListener("blur", resetNavigation);
    window.addEventListener("focusin", focusIn);
    document.addEventListener("visibilitychange", visibilityChange);

    return () => {
      window.removeEventListener("paste", onClipboard);
      window.removeEventListener("copy", onClipboard);
      window.removeEventListener("cut", onClipboard);
      window.removeEventListener("pointerdown", endOpacityEntry, true);
      window.removeEventListener("keydown", press);
      window.removeEventListener("keyup", release);
      window.removeEventListener("blur", resetNavigation);
      window.removeEventListener("focusin", focusIn);
      document.removeEventListener("visibilitychange", visibilityChange);
    };
  }, []);

  const activePageIndex = design.pages.findIndex((item) => item.id === design.activePageId);

  function selectViewerPage(id: PageId) {
    if (hasActiveGesture()) return;
    session.viewPage(id);
  }

  return (
    <>
      {dashboard && (
        <Dashboard
          readOnly={viewer}
          directory={directory}
          design={design}
          warning={autosave === "ready" ? null : message}
          close={() => setDashboard(false)}
        />
      )}
      {snapshotDialog && (
        <WebSnapshotDialog onImport={importWebSnapshot} close={() => setSnapshotDialog(false)} />
      )}
      {figmaImagesDialog && activePendingImages !== null && (
        <FigmaImagesDialog
          pending={activePendingImages}
          onFetch={fetchMissingFigmaImages}
          close={() => setFigmaImagesDialog(false)}
        />
      )}
      {shareDialog && (
        <ShareDialog
          design={design}
          close={() => setShareDialog(false)}
          onOpenInviteLink={(invite) => setPendingInvite(invite)}
          onLeaveRoom={leaveActiveRoom}
          desktop={desktopShareContext}
          initialUpload={pendingDesktopUpload}
          onConsumeInitialUpload={() => setPendingDesktopUpload(null)}
        />
      )}
      {pendingInvite !== null && (
        <AcceptInviteDialog
          invite={pendingInvite}
          close={() => setPendingInvite(null)}
          desktop={desktopShareContext}
        />
      )}
      {collabState.accessError !== null && (
        <CollabAccessBanner
          error={collabState.accessError}
          hasUnsyncedBackup={collabState.unsyncedBackup !== null}
          onDownloadBackup={() => {
            const backup = collabState.unsyncedBackup;

            if (backup !== null) session.downloadDesign(backup.design, ".unsynced");
          }}
          onLeaveRoom={leaveActiveRoom}
        />
      )}
      <header>
        {desktop ? (
          <DesktopMenu desktop={desktop} design={design} />
        ) : (
          <button
            className="brand"
            title="My files (⌘ / Ctrl + Shift + D)"
            aria-label="My files"
            onClick={() => setDashboard(true)}
          >
            <GalleryVerticalEnd size={21} />
            Draftroom
          </button>
        )}
        <input
          className="name"
          aria-label="Document name"
          readOnly={viewer}
          key={sheet.name}
          defaultValue={sheet.name}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
          onBlur={(e) => {
            if (viewer) return;
            const name = e.currentTarget.value.trim() || "Untitled";
            e.currentTarget.value = name;

            if (name !== sheet.name) session.dispatch({ kind: "rename", name });
          }}
        />
        <output
          className="status"
          data-autosave={
            collabState.storageWarning !== null || collabState.unsyncedBackup !== null
              ? "failed"
              : autosave
          }
        >
          {desktop
            ? message ||
              (commentsState.notice ??
                (collabState.status !== "local"
                  ? (collabState.storageWarning ?? collabState.unsyncedBackup?.reason ?? "")
                  : desktop.dirty
                    ? "Unsaved changes"
                    : desktop.path
                      ? "Saved"
                      : "Local document"))
            : message !== ""
              ? message
              : (commentsState.notice ??
                collabState.storageWarning ??
                collabState.unsyncedBackup?.reason ??
                "")}
        </output>
        {collabState.unsyncedBackup === null ? null : (
          <button
            type="button"
            className="collab-backup"
            data-testid="download-unsynced-backup"
            title={collabState.unsyncedBackup.reason}
            onClick={() => {
              const backup = collabState.unsyncedBackup;

              if (backup !== null) session.downloadDesign(backup.design, ".unsynced");
            }}
          >
            <Download />
            <span>Download unsynced copy</span>
          </button>
        )}
        {!viewer && activePendingImages !== null ? (
          <button
            type="button"
            className="status-action"
            onClick={() => setFigmaImagesDialog(true)}
          >
            Fetch Figma images
          </button>
        ) : null}
        {collabState.status === "local" ? null : (
          <output
            className="collab-status"
            data-collab-status={collabState.status}
            data-access-error={collabState.accessError?.code}
            aria-label={
              "Collaboration status: " +
              (collabState.accessError?.title ?? collabStatusLabels[collabState.status])
            }
          >
            <span className="collab-dot" aria-hidden="true" />
            <span>{collabState.accessError?.title ?? collabStatusLabels[collabState.status]}</span>
          </output>
        )}
        <PresenceAvatars
          peers={presenceState.peers}
          followingId={followingId}
          onToggleFollow={toggleFollow}
        />
        <button
          type="button"
          className="comments-toggle"
          data-testid="comments-panel-toggle"
          aria-label="Comments"
          aria-pressed={commentsPanelOpen}
          title="Comments panel (C to add comment)"
          onClick={() => setCommentsPanelOpen((open) => !open)}
        >
          <MessageCircle size={15} aria-hidden="true" />
          <span>Comments</span>
          {unreadCommentCount > 0 ? (
            <span
              className="comments-unread-badge"
              data-testid="comments-unread-badge"
              aria-label={String(unreadCommentCount) + " unread comments"}
            >
              {unreadCommentCount}
            </span>
          ) : null}
        </button>
        <button
          type="button"
          className="share-trigger"
          data-testid="share-button"
          aria-label="Share"
          title="Share document"
          onClick={() => setShareDialog(true)}
        >
          <Share2 size={14} aria-hidden="true" />
          <span>Share</span>
        </button>
        <McpConnection
          readOnly={viewer}
          workingBoards={activity?.file === activeFile ? activity.boards : undefined}
          setActivity={setActivity}
          design={design}
          file={activeFile}
          busy={() =>
            dashboard ||
            snapshotDialog ||
            figmaImagesDialog ||
            shareDialog ||
            pendingInvite !== null ||
            sample !== null ||
            isEditing(document.activeElement) ||
            hasActiveGesture()
          }
          removeFromSelection={(removed) => setSelection((current) => current.difference(removed))}
          sheet={sheet}
          selection={selection}
          camera={camera}
          stage={main}
        />
        {viewer ? null : (
          <>
            <div className="group">
              <button
                title="Undo"
                aria-label="Undo"
                disabled={past.length === 0}
                onClick={() => step(false)}
              >
                <Undo2 />
              </button>
              <button
                title="Redo"
                aria-label="Redo"
                disabled={future.length === 0}
                onClick={() => step(true)}
              >
                <Redo2 />
              </button>
            </div>
            <button
              title="New document"
              aria-label="New document"
              onClick={() => (desktop ? desktop.command("New") : session.empty())}
            >
              <FilePlus2 />
            </button>
          </>
        )}
        <button
          title={
            desktop
              ? "Open a .draftroom file"
              : viewer
                ? "Open a Draftroom document"
                : "Open a Draftroom document, Figma JSON, HTML or image"
          }
          aria-label="Open document"
          onClick={() => (desktop ? desktop.command("Open") : input.current?.click())}
        >
          <FolderOpen />
        </button>
        <input
          type="file"
          aria-label="Open file"
          hidden
          ref={input}
          accept={viewer ? ".json" : ".json,.html,.htm,.svg,image/svg+xml," + imageTypes}
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = "";

            if (file === undefined) return;

            if (!viewer && /\.html?$/i.test(file.name) && main.current !== null)
              void addHtml(file, main.current);
            else if (
              !viewer &&
              (file.type.startsWith("image/") || /\.(?:png|webp|jpe?g|gif|svg)$/i.test(file.name))
            )
              void addImages([file]);
            else void openPickedFile(file);
          }}
        />
        {viewer ? null : (
          <>
            <input
              type="file"
              accept={".svg,image/svg+xml," + imageTypes}
              multiple
              hidden
              ref={images}
              aria-label="Image files"
              onChange={(event) => {
                const files = Array.from(event.currentTarget.files ?? []);
                event.currentTarget.value = "";
                void addImages(files);
              }}
            />
            <button
              type="button"
              title="Import images (Ctrl or Command + Shift + K)"
              aria-label="Import images"
              aria-keyshortcuts="Control+Shift+K Meta+Shift+K"
              onClick={() => images.current?.click()}
            >
              <ImagePlus />
            </button>
            <button
              type="button"
              title="Import web snapshot"
              aria-label="Import web snapshot"
              onClick={() => setSnapshotDialog(true)}
            >
              <Globe />
            </button>
            <GeneratePanel
              key={directory.current.id}
              fresh={fresh}
              openSignal={offlineGeneratorSignal}
              target={
                selection.size === 1 &&
                first &&
                activePaint &&
                !Predicate.isString(activePaint.fill) &&
                activePaint.fill.kind === "image"
                  ? { layer: first, index: fillIndex, image: activePaint.fill }
                  : undefined
              }
              commit={(preview, target) => {
                const stage = main.current;

                if (!stage) return;

                const midpoint = toWorld(camera, {
                  x: stage.clientWidth / 2,
                  y: stage.clientHeight / 2,
                });

                const [root] = preview.layers;

                const { command } = placeArtwork(
                  preview,
                  { x: midpoint.x - root.width / 2, y: midpoint.y - root.height / 2 },
                  null,
                  target,
                );

                session.dispatch(command);
                selectPasted([target?.layer.id ?? root.id]);
              }}
            />
          </>
        )}
        {desktop?.ready === true ? (
          <button
            className="download"
            aria-label={collabState.status !== "local" ? "Save copy" : "Save document"}
            title={
              collabState.status !== "local"
                ? "Save a local .draftroom copy"
                : desktop.path || "Save document"
            }
            onClick={() => desktop.command(collabState.status !== "local" ? "Save As" : "Save")}
          >
            {collabState.status !== "local" ? "Save copy" : "Save"}
          </button>
        ) : (
          <button
            className="download"
            data-autosave={autosave}
            title={
              autosave === "ready"
                ? "Download document"
                : "Autosave unavailable. Download a copy before leaving."
            }
            aria-label="Download document"
            onClick={session.download}
          >
            <Download />
            <span>{autosave === "ready" ? "Download" : "Download a copy"}</span>
          </button>
        )}
      </header>
      {pageFonts.missing.length > 0 ? (
        <div className="font-notices">
          <output>
            Missing font · {pageFonts.missing.join(", ")}.
            {pageFonts.disabled ? " Google Fonts disabled in preferences." : " Using fallback."}
          </output>
          <button type="button" onClick={pageFonts.retry}>
            Retry
          </button>
        </div>
      ) : null}
      <aside className="left">
        <Pages
          design={design}
          readOnly={viewer}
          onCopyLink={copyPageLink}
          change={
            viewer
              ? (command) => {
                  if (command.kind === "select") selectViewerPage(command.id);
                }
              : session.pageCommand
          }
        />
        <div className="layers-bar">
          <h2>
            <Stack />
            Layers <span>{sheet.layers.length}</span>
          </h2>
          <ArtboardNavigator
            key={page}
            artboards={tree.children.get(null)?.filter(isVisibleArtboard) ?? []}
            stage={main}
            selection={selection}
            jump={jump}
          />
          {tree.children.size > 1 ? (
            <button
              aria-label={allClosed ? "Expand all layers" : "Collapse all layers"}
              aria-keyshortcuts={allClosed ? undefined : "Alt+L"}
              title={allClosed ? "Expand all layers" : "Collapse all layers (Alt / Option L)"}
              onClick={allClosed ? () => fold({ kind: "expand", page }) : collapseTree}
            >
              {allClosed ? <ChevronsUpDown /> : <ChevronsDownUp />}
            </button>
          ) : null}
        </div>
        {sheet.layers.length === 0 ? (
          <p>{viewer ? "No layers on this page." : "Choose a tool and draw on the canvas."}</p>
        ) : (
          <Layers
            readOnly={viewer}
            key={design.activePageId}
            folded={folded}
            toggleFold={toggleFold}
            scene={tree}
            selected={selection}
            select={select}
            reparent={reparent}
            onCopyLink={copyLayerLink}
          />
        )}
      </aside>
      <main
        ref={main}
        data-viewer-mode={viewer ? "true" : undefined}
        data-comment-tool={tool === "Comment" ? "true" : undefined}
        data-cursors-hidden={cursorsHidden ? "true" : undefined}
        data-sampling={sample === null ? undefined : true}
        data-interface={
          interfaceMode === "full" || interfaceMode === "minimal" ? interfaceMode : "hidden"
        }
      >
        <Canvas
          readOnly={viewer}
          pageFill={activePage(design).fill}
          working={activity?.file === activeFile ? activity.boards : undefined}
          dropImages={addImages}
          cssHost={cssHost}
          fillIndex={fillIndex}
          gradientEditing={!viewer && gradientEditing && sample === null}
          commitCopies={commitCopies}
          key={design.activePageId}
          exportScale={scale}
          resizeSelection={resizeSelection}
          transfer={(action) => {
            void transfer(action);
          }}
          copySelection={(options) => {
            void exportSelection({ destination: "clipboard", ...options });
          }}
          doc={sheet}
          tool={
            viewer
              ? tool === "Hand"
                ? "Hand"
                : collabViewer && commentsState.canComment && tool === "Comment"
                  ? "Comment"
                  : "Select"
              : tool
          }
          camera={camera}
          temporaryNavigation={temporaryNavigation}
          snapPixels={snapPixels}
          showGuides={showGuides}
          breakpointPreview={viewer ? emptyLayerIds : breakpointPreview}
          measuring={measuring}
          deepSelection={deepSelection.enabled || direct}
          wheelOptions={wheel.value}
          selection={selection}
          setSelection={setSelection}
          setCamera={setCamera}
          copyLayerLink={copyLayerLink}
          choose={selectTool}
          onCommentClick={handleCommentCanvasClick}
        />
        {showGrid && sample === null && camera.zoom >= pixelGridThreshold ? (
          <PixelGrid camera={camera} />
        ) : null}
        <PresenceOverlay
          peers={presenceState.peers}
          activePageId={design.activePageId}
          sheet={sheet}
          camera={camera}
          stage={main.current}
          cursorsHidden={cursorsHidden}
        />
        {aiPlaceholders.map((item) => {
          const labelByState: Record<AiPlaceholder["state"], string> = {
            generating: "Generating…",
            done: "Ready",
            failed: "Failed",
          };

          return (
            <div
              key={item.id}
              className="ai-placeholder"
              data-ai-placeholder={item.id}
              data-ai-placeholder-state={item.state}
              style={{
                left: String(item.x * camera.zoom + camera.x) + "px",
                top: String(item.y * camera.zoom + camera.y) + "px",
                width: String(Math.max(48, item.width * camera.zoom)) + "px",
                height: String(Math.max(48, item.height * camera.zoom)) + "px",
              }}
            >
              <span className="ai-placeholder-label">{item.label}</span>
              <span className="ai-placeholder-state">{labelByState[item.state]}</span>
            </div>
          );
        })}
        <CommentOverlay
          design={design}
          sheet={sheet}
          camera={camera}
          stage={main.current}
          commentsState={commentsState}
          commentsHidden={commentsHidden}
          showResolved={commentFilters.showResolved}
          activeThreadId={activeThreadId}
          pendingComposer={pendingComposer}
          resolvedToast={resolvedToast}
          onSelectThread={openCommentThread}
          onCloseThread={() => setActiveThreadId(null)}
          onSubmitComposer={handleSubmitComposer}
          onCancelComposer={() => setPendingComposer(null)}
          onThreadResolved={handleThreadResolved}
          onUndoResolved={handleUndoResolved}
          onDismissToast={() => setResolvedToast(null)}
        />
        {cursorChat === null ? null : (
          <CursorChatInput
            at={cursorChat.at}
            color={collabState.color}
            value={cursorChat.text}
            onChange={(text) => {
              setCursorChat((current) => (current === null ? null : { ...current, text }));
              presence.setLocalChat(text);
            }}
            onClose={(clearChat) => {
              if (clearChat) presence.setLocalChat(null);
              setCursorChat(null);
            }}
          />
        )}
        {viewer ? (
          <div className="viewer-bar" data-viewer-mode="true">
            <output className="viewer-badge">
              <Eye size={14} aria-hidden="true" />
              <span>{safariBrowser ? "Safari view-only mode" : "View-only mode"}</span>
            </output>
            <div className="viewer-group" aria-label="Page navigation">
              <button
                type="button"
                title="Previous page"
                aria-label="Previous page"
                disabled={activePageIndex <= 0}
                onClick={() => {
                  const target = design.pages[activePageIndex - 1];

                  if (target !== undefined) selectViewerPage(target.id);
                }}
              >
                <ChevronLeft />
              </button>
              <select
                className="viewer-page-select"
                aria-label="Active page"
                value={design.activePageId}
                onChange={(event) => {
                  const target = design.pages.find((item) => item.id === event.currentTarget.value);

                  if (target !== undefined) selectViewerPage(target.id);
                }}
              >
                {design.pages.map((item, index) => (
                  <option key={item.id} value={item.id}>
                    {item.name} ({index + 1}/{design.pages.length})
                  </option>
                ))}
              </select>
              <button
                type="button"
                title="Next page"
                aria-label="Next page"
                disabled={activePageIndex < 0 || activePageIndex >= design.pages.length - 1}
                onClick={() => {
                  const target = design.pages[activePageIndex + 1];

                  if (target !== undefined) selectViewerPage(target.id);
                }}
              >
                <ChevronRight />
              </button>
            </div>
            <div className="viewer-group" aria-label="Zoom controls">
              <button
                type="button"
                title="Zoom out"
                aria-label="Zoom out"
                onClick={() => zoom(0.8)}
              >
                <Minus />
              </button>
              <button
                type="button"
                className="viewer-zoom-readout"
                title="Actual size"
                aria-label="Actual size"
                onClick={() => zoom(1 / camera.zoom)}
              >
                {Math.round(camera.zoom * 100)}%
              </button>
              <button type="button" title="Zoom in" aria-label="Zoom in" onClick={() => zoom(1.25)}>
                <Plus />
              </button>
              <button
                type="button"
                title="Zoom to fit (Shift+1)"
                aria-label="Zoom to fit"
                onClick={() => center("page")}
              >
                <Maximize />
              </button>
              {selection.size > 0 ? (
                <button
                  type="button"
                  title="Zoom to selection (Shift+2)"
                  aria-label="Zoom to selection"
                  onClick={() => center(selection)}
                >
                  <ScanSearch />
                </button>
              ) : null}
              <button
                type="button"
                title={
                  interfaceMode === "full"
                    ? "Minimize interface (Shift+.)"
                    : "Restore panels (Shift+.)"
                }
                aria-label={interfaceMode === "full" ? "Minimize interface" : "Restore panels"}
                aria-keyshortcuts="Shift+. Shift+&#92;"
                onClick={() => showInterface(changeInterface(interfaceMode, "minimize"))}
              >
                {interfaceMode === "full" ? <PanelLeftClose /> : <PanelLeftOpen />}
              </button>
            </div>
            {collabViewer ? (
              commentsState.canComment ? (
                <button
                  type="button"
                  aria-label="Comment"
                  aria-pressed={tool === "Comment"}
                  title="Comment (C)"
                  onClick={() => selectTool(tool === "Comment" ? "Select" : "Comment")}
                >
                  <MessageCircle size={15} aria-hidden="true" />
                </button>
              ) : null
            ) : (
              <button
                type="button"
                className="viewer-edit-button"
                onClick={() => {
                  setViewerMode("edit");
                  selectTool("Select");
                }}
              >
                Switch to editing
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="zoom">
              <button title="Zoom out" aria-label="Zoom out" onClick={() => zoom(0.8)}>
                <Minus />
              </button>
              <button
                title="Actual size"
                aria-label="Actual size"
                onClick={() => zoom(1 / camera.zoom)}
              >
                {Math.round(camera.zoom * 100)}%
              </button>
              <button title="Zoom in" aria-label="Zoom in" onClick={() => zoom(1.25)}>
                <Plus />
              </button>
              <button
                title="Zoom to fit (Shift+1)"
                aria-label="Zoom to fit"
                onClick={() => center("page")}
              >
                <Maximize />
              </button>
              <button
                title="Snap to pixels (Ctrl or Command + Shift + ')"
                aria-label="Snap to pixels"
                aria-pressed={snapPixels}
                onClick={() => setSnapPixels((enabled) => !enabled)}
              >
                <Magnet />
              </button>
              {camera.zoom >= pixelGridThreshold ? (
                <button
                  title="Pixel grid (Ctrl or Command + ')"
                  aria-label="Pixel grid"
                  aria-pressed={showGrid}
                  onClick={() => setShowGrid((enabled) => !enabled)}
                >
                  <Grid2X2 />
                </button>
              ) : null}
              {selection.size > 0 ? (
                <button
                  title="Zoom to selection (Shift+2)"
                  aria-label="Zoom to selection"
                  onClick={() => center(selection)}
                >
                  <ScanSearch />
                </button>
              ) : null}
              <button
                title={
                  interfaceMode === "full"
                    ? "Minimize interface (Shift+.)"
                    : "Restore panels (Shift+.)"
                }
                aria-label={interfaceMode === "full" ? "Minimize interface" : "Restore panels"}
                aria-keyshortcuts="Shift+. Shift+&#92;"
                onClick={() => showInterface(changeInterface(interfaceMode, "minimize"))}
              >
                {interfaceMode === "full" ? <PanelLeftClose /> : <PanelLeftOpen />}
              </button>
            </div>
            {shaderMenuOpen ? (
              <ShaderMenu onSelect={placeShader} onClose={() => setShaderMenuOpen(false)} />
            ) : null}
            {aiMode !== null ? (
              <AiBar
                mode={aiMode}
                onModeChange={setAiMode}
                onClose={() => setAiMode(null)}
                hostState={aiHostState}
                catalog={aiCatalog}
                consentAcknowledged={aiConsentAcknowledged}
                onAcknowledgeConsent={() => setAiConsentAcknowledged(true)}
                onOpenSettings={() => setAiSettingsOpen(true)}
                onOpenOfflineGenerator={() => setOfflineGeneratorSignal((count) => count + 1)}
                scene={tree}
                selectedLayers={members}
                selectedImageTarget={
                  selection.size === 1 &&
                  first &&
                  activePaint &&
                  !Predicate.isString(activePaint.fill) &&
                  activePaint.fill.kind === "image"
                    ? ({
                        layer: first,
                        index: fillIndex,
                        image: activePaint.fill,
                      } satisfies ImageTarget)
                    : undefined
                }
                selectedImageHasChildren={first !== undefined && tree.children.has(first.id)}
                viewportCenter={() => {
                  const stage = main.current;

                  return stage === null
                    ? { x: 256, y: 256 }
                    : toWorld(camera, {
                        x: stage.clientWidth / 2,
                        y: stage.clientHeight / 2,
                      });
                }}
                fresh={fresh}
                readOnly={viewer}
                fileToken={activeFile}
                pageId={design.activePageId}
                onPlaceholdersChange={setAiPlaceholders}
                onSelectPlaced={selectPasted}
                onVectorizeSelected={() => {
                  if (
                    first !== undefined &&
                    activePaint !== undefined &&
                    !Predicate.isString(activePaint.fill) &&
                    activePaint.fill.kind === "image"
                  ) {
                    const renderedLayer = tree.byId.get(first.id) ?? first;

                    const parentLayer =
                      first.parent === null ? undefined : tree.byId.get(first.parent);

                    const inFlow = parentLayer?.layout !== undefined && first.pins == null;

                    setAiVectorizeTarget({
                      layer: renderedLayer,
                      fill: activePaint.fill,
                      inFlow,
                    });
                  }
                }}
                onExtractColorsSelected={() => {
                  if (
                    first !== undefined &&
                    activePaint !== undefined &&
                    !Predicate.isString(activePaint.fill) &&
                    activePaint.fill.kind === "image"
                  ) {
                    setExtractColorsTarget({
                      layer: tree.byId.get(first.id) ?? first,
                      fill: activePaint.fill,
                    });
                  }
                }}
                removeBgSignal={removeBgSignal}
              />
            ) : null}
            <Toolbar
              tool={temporaryNavigation === "pan" ? "Hand" : tool}
              choose={(next) => {
                setShaderMenuOpen(false);
                setAiMode(null);
                selectTool(next);
              }}
              shadersOpen={shaderMenuOpen}
              onToggleShaders={() => {
                setAiMode(null);
                setShaderMenuOpen((open) => !open);
              }}
              aiMode={aiMode}
              onToggleAi={toggleAiMode}
            />
          </>
        )}
      </main>
      {sample === null ? null : <Eyedropper request={sample} dismiss={() => setSample(null)} />}
      {commentsPanelOpen ? (
        <CommentPanel
          design={design}
          activeScene={tree}
          threads={commentsState.threads}
          filters={commentFilters}
          commentsHidden={commentsHidden}
          activeThreadId={activeThreadId}
          selfAuthorId={commentsState.selfAuthorId}
          canComment={commentsState.canComment}
          readTimestamps={commentsState.readTimestamps}
          onChangeFilters={setCommentFilters}
          onToggleHidden={() => setCommentsHidden((hidden) => !hidden)}
          onSelectThread={openCommentThread}
          onClose={() => setCommentsPanelOpen(false)}
        />
      ) : !viewer && tool === "Frame" ? (
        <ArtboardPresets create={addArtboard} cancel={() => selectTool("Select")} />
      ) : (
        <DesktopFonts value={desktop?.families ?? []}>
          <Inspector
            readOnly={viewer}
            focusLayer={(id) => {
              const current = session.get().design;

              const owner = current.pages.find((item) =>
                item.layers.some((node) => node.id === id),
              );

              if (owner && owner.id !== current.activePageId) {
                if (viewer) flushSync(() => session.viewPage(owner.id));
                else flushSync(() => session.pageCommand({ kind: "select", id: owner.id }));
              }

              const node = session.get().sheet.layers.find((item) => item.id === id);

              if (node) jump(node);
            }}
            design={design}
            cssHostRef={setCssHost}
            paintMode={{
              active: gradientEditing,
              toggle: toggleGradient,
              index: fillIndex,
              select: focusPaint,
            }}
            guides={{ shown: showGuides, setShown: setShowGuides }}
            stage={main}
            resizeSelection={resizeSelection}
            sample={beginSample}
            nameRef={layerName}
            styles={(action) => {
              void transfer(action);
            }}
            swap={swapSelectionPaints}
            exportControls={{
              scale,
              setScale,
              onExport: exportSelection,
              onExportVideo: exportVideoSelection,
            }}
            breakpointPreview={breakpointPreview}
            toggleBreakpointPreview={toggleBreakpointPreview}
            nudge={nudge}
            deepSelection={deepSelection}
            wheel={wheel}
            googleFonts={googleFonts}
            order={order}
            arrangement={canAlign ? { arrange, distribute: canDistribute } : undefined}
            wrap={canWrap ? wrap : undefined}
            removeLayout={canRemoveLayout ? removeLayout : undefined}
            group={canGroup ? () => wrap("group") : undefined}
            ungroup={canUngroup ? ungroup : undefined}
            setAbsolute={setAbsolute}
            scene={tree}
            layers={members}
            selection={selection}
            duplicate={duplicate}
            remove={remove}
            onExtractColors={(layer, fill) => setExtractColorsTarget({ layer, fill })}
            onRemoveBackground={triggerRemoveBackground}
          />
        </DesktopFonts>
      )}
      {aiSettingsOpen ? (
        <AiSettingsDialog
          hostState={aiHostState}
          onHostStateChange={setAiHostState}
          onOpenOfflineGenerator={() => setOfflineGeneratorSignal((count) => count + 1)}
          onClose={() => setAiSettingsOpen(false)}
        />
      ) : null}
      {extractColorsTarget !== null ? (
        <ExtractColorsDialog
          layer={extractColorsTarget.layer}
          fill={extractColorsTarget.fill}
          fresh={fresh}
          onPlaced={(rootId) => selectPasted([rootId])}
          onClose={() => setExtractColorsTarget(null)}
        />
      ) : null}
      {aiVectorizeTarget !== null ? (
        <VectorizeDialog
          layer={aiVectorizeTarget.layer}
          fill={aiVectorizeTarget.fill}
          inFlow={aiVectorizeTarget.inFlow}
          fresh={fresh}
          onCommit={async (built) => {
            const createdId = await session.vectorizeLayer(aiVectorizeTarget.layer.id, built);

            if (createdId !== undefined) selectPasted([createdId]);
          }}
          onClose={() => setAiVectorizeTarget(null)}
        />
      ) : null}
    </>
  );
}

const root = document.getElementById("root");

if (root !== null) createRoot(root).render(<Editor />);
