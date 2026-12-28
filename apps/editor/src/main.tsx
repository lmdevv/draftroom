import {
  hasImage,
  paintEditsAt,
  paintRow,
  paintLayer,
  primaryIndex,
  orderedFills,
} from "./fill-stack.ts";
import { useFillNames } from "./use-fill-names.ts";
import { Effect, Predicate, Result } from "effect";
import { ArtworkBar } from "./artwork-bar.tsx";
import { type GenerateHandle, GeneratePanel } from "./generate-panel.tsx";
import { transitionPageView, type PageView } from "./page-views.ts";
import { neighbor } from "./neighbor.ts";
import { placeArtwork } from "./generate-image.ts";
import {
  arrangeArtwork,
  failPlaceholder,
  prunePlaceholderBatches,
  removePlaceholderBatch,
  resolvePlaceholders,
  updatePlaceholderSize,
  type ImagePlaceholderBatch,
} from "./image-placeholders.ts";
import { imageTypes } from "./import-image.ts";
import { isGradient } from "./gradients.ts";
import "@fontsource-variable/inter/index.css";
import "@fontsource-variable/inter/wght-italic.css";
import "@fontsource-variable/source-serif-4/index.css";
import "@fontsource-variable/source-serif-4/wght-italic.css";
import "@fontsource-variable/jetbrains-mono/index.css";
import "@fontsource-variable/jetbrains-mono/wght-italic.css";
import "@fontsource/paper-mono/latin.css";
import "@fontsource/paper-mono/extra.css";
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
} from "lucide-react";
import {
  fillIds,
  activePage,
  apply,
  canBeContentSlot,
  canResetContentSlots,
  canStyleLayer,
  type Command,
  canDeleteCommentThread,
  defaultShaderFill,
  editableRoots,
  enclosingInstanceOf,
  isCommentThreadUnread,
  isFillEnabled,
  clearAxisItemStyles,
  hasFlexItemSizing,
  layerItemStyles,
  isInstanceContentSlot,
  newLayer,
  nextContentSlotName,
  relativePercent,
  relativeSizing,
  shaderDefinition,
  sizingWithMode,
  swapPaints,
  classifyCssTokenPaste,
  themeClipboardMarker,
  toWorld,
  zoomAt,
  type Camera,
  type ClientId,
  type Color,
  type CommentAnchor,
  type CommentAttachment,
  type CommentStatus,
  type CommentThreadId,
  type Layer,
  type FillRenames,
  type LayerId,
  type LayerOrder,
  type PageCommand,
  type PageId,
  type Patch,
  type PeerPresence,
  type Point,
  type ShaderKind,
  canDissolve,
  type Box,
} from "@draftroom/core";
import { ShaderMenu } from "./shader-menu.tsx";
import { ColorPanelProvider } from "./color-panel.tsx";
import { shaderSampleImage } from "./shader-sample.ts";
import { Eyedropper, type SampleRequest, type SampleTarget } from "./eyedropper.tsx";
import { PixelGrid, pixelGridThreshold } from "./pixel-grid.tsx";
import { ArtboardPresets } from "./artboard-presets.tsx";
import { nextArtboardX, readingOrder, type ArtboardSpec } from "./artboard.ts";
import { ArtboardNavigator } from "./artboard-navigator.tsx";
import { isVisibleArtboard } from "./artboard-title.tsx";
import { Dashboard } from "./dashboard.tsx";
import { Pages } from "./pages.tsx";
import { PageSwitcher } from "./page-switcher.tsx";
import { foldLayers, type FoldState } from "./layer-folds.ts";
import { Canvas, fresh, type PanelPreview } from "./canvas.tsx";
import { detachBranches, freePlace, type TransferAction } from "./layer-transfer.ts";
import {
  isOpenLinksInDesktopEnabled,
  useDeepSelection,
  useNumberZoom,
  useGoogleFontsPreference,
  useNavigationPreferences,
  useOpenLinksInDesktop,
  usePanelSizes,
  useWheelSettings,
} from "./preferences.ts";
import { MIN_SIDEBAR_WIDTH, clampSidebarWidth, maxSidebarWidth } from "./panel-sizes.ts";
import { usePageGoogleFonts } from "./google-fonts-loader.ts";
import { useNudgeSettings } from "./nudge.ts";
import { selectionChrome } from "./selection-chrome.ts";
import { holdsInstanceParts, type Side } from "./fit-frame.ts";
import { canResize, resizeEdits, type ResizeAction } from "./resize-selection.ts";
import { measureNow } from "./measure-sheet.tsx";
import { sizeEdits } from "./size-edits.ts";
import { holdFilledStacks } from "./stack-size.ts";
import { freezeFill } from "./sizing.ts";
import type { SizeFieldValue } from "./number-entry.ts";
import {
  addAutoLayout,
  wrapLayers,
  removeAutoLayout,
  relativePose,
  moveRows,
} from "./hierarchy.ts";
import { type FitTarget, nextZoom, fit, reveal, selectionBounds } from "./viewport.ts";
import type { CopyCommit } from "./drag-copy.ts";
import { useRowRename } from "./use-row-rename.ts";
import {
  ancestry,
  axis,
  copies,
  duplicateOrigins,
  type DuplicateOrigins,
  flowAxis,
  indexScene,
  type Scene,
} from "./geometry.ts";
import {
  arrowEdits,
  clippingEdits,
  flowStep,
  navigate,
  protectionEdits,
  type RowClick,
  rowSelection,
} from "./selection.ts";
import { Inspector, Layers, Toolbar, type SizingMode, type Tool } from "./panels.tsx";
import { arrangementEdits, type Arrangement } from "./arrange.ts";
import { orderRoom } from "./stack-controls.tsx";
import { arrangeCommands, matchCommand, orderCommands, type EditorCommand } from "./commands.ts";
import {
  EditorMenus,
  type CommandAction,
  type CommandActions,
  type EditorMenu,
} from "./editor-menus.tsx";
import { MainMenuButton, ZoomMenuButton } from "./menu-buttons.tsx";
import { Menu, type MenuAnchor, type MenuItem } from "./menu.tsx";
import { ShortcutPanel } from "./shortcut-panel.tsx";
import { ComponentsPanel, LeftPanel, ThemePanel, type LeftTab } from "./left-panel.tsx";
import { hasDesignTheme } from "./theme-controls.tsx";
import type { ComponentDropTarget } from "./component-drop.ts";
import { useExportMemory } from "./export-memory.ts";
import { selectedRootLayers } from "./combined-pdf.ts";
import { textShortcuts } from "./typography.ts";
import { McpConnection, type McpActivity } from "./mcp-connection.tsx";
import type { ExportRequest } from "./export-layer.ts";
import {
  hasAnimatedLayers,
  mayAnimate,
  isVideoExportSupported,
  type VideoExportOptions,
} from "./export-video.ts";
import { collectVisibleSubtree } from "./export-html.ts";
import { prepareAnimatedGifs } from "./gif-frames.ts";
import { calmDirections, slowDirections } from "./direction-work.ts";
import { pastedText, pastedWords } from "./pasted-text.ts";
import { drawnLayer } from "./drawn-layer.ts";
import { textDefaults } from "./text-defaults.ts";
import { layerSource, type CopyOptions, type LayerSource, type Paste } from "./copy-layer.ts";
import { sizeLabel } from "./export-size.ts";
import { useExportSettings } from "./export-settings.ts";
import type { ExportSectionRequest } from "./export-controls.tsx";
import { navigationKeys, navigationShortcut } from "./temporary-navigation.ts";
import { AxisPreviewsShown } from "./axis-preview.ts";
import { changeInterface, type InterfaceMode } from "./interface-mode.ts";
import { numericShortcut } from "./numeric-shortcuts.ts";
import { DesktopFonts, ReloadLocalFonts, useDesktop } from "./desktop-bridge.ts";
import { useBrowserLocalFonts } from "./browser-local-fonts.ts";
import {
  buildOpenInDesktopUrl,
  openDesktopUrl,
  rememberBrowserRoom,
  resolveDesktopHandoff,
} from "./desktop-handoff.ts";
import { DesktopHandoffView } from "./desktop-handoff.tsx";
import { DesktopMenu } from "./desktop-menu.tsx";
import { parseUrlFragment, type DeepLinkContext, type LinkTarget } from "./deep-link.ts";
import { session, STRUCTURE_NOTICE, type OpacityEntry } from "./session.ts";
import { collab } from "./collab-client.ts";
import { commentStore } from "./comment-store.ts";
import { CommentDeleteDialog } from "./comment-delete-dialog.tsx";
import { createCanvasCommentAnchor, resolveCanvasCommentAnchor } from "./comment-geometry.ts";
import {
  CommentOverlay,
  type PendingCommentComposer,
  type ResolvedCommentToast,
} from "./comment-overlay.tsx";
import { CommentPanel, type CommentPanelFilters } from "./comment-panel.tsx";
import { parseInviteFragment, parseRoomLink, type InviteLinkConfig } from "./collab-config.ts";
import { desktopFileKey, desktopKey } from "./desktop-access.ts";
import { IpcCollabContinuationAction } from "./desktop-protocol.ts";
import { presence } from "./presence.ts";
import {
  AcceptInviteDialog,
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
import {
  FigmaImagesDialog,
  tokenNotSavedNotice,
  type FigmaImagesOutcome,
  type FigmaImagesSubmission,
} from "./figma-images-dialog.tsx";
import { isSafariBrowser, resolveInitialViewerMode, type ViewerMode } from "./viewer-mode.ts";
import { CollabNotices } from "./collab-notices.tsx";
import { useCommentFocus } from "./use-comment-focus.ts";
import { useDeepLink, type LinkSource } from "./use-deep-link.ts";
import {
  ADDRESS_SYNC_HISTORY_STATE,
  createAddressSync,
  type AddressSyncController,
} from "./address-sync.ts";
import { forgetLeftAddress, keepLeftAddress } from "./address-storage.ts";

const initialFolds: FoldState = new Map();

const collabStatusLabels = {
  synced: "Synced",
  syncing: "Syncing",
  held: "Edits not shared",
  offline: "Offline",
  "access-denied": "Access denied",
} as const;

const emptyLayerIds: ReadonlySet<LayerId> = new Set();

const noDesktopFamilies: readonly string[] = [];

/** Screen pixels that an arrow key moves the view when nothing is selected. */
const panStep = 20;

const offsets = new Map([
  ["ArrowUp", { x: 0, y: -1 }],
  ["ArrowDown", { x: 0, y: 1 }],
  ["ArrowLeft", { x: -1, y: 0 }],
  ["ArrowRight", { x: 1, y: 0 }],
]);

/** Selected layers, nested ones too, unless they or a parent are hidden or locked. */
function selectedLayers(
  layers: readonly Layer[],
  selection: ReadonlySet<LayerId>,
  includeLocked: boolean,
) {
  const blocked = new Set<LayerId>();

  return layers.filter((layer) => {
    if (
      layer.hidden ||
      (layer.locked && !includeLocked) ||
      (layer.parent !== null && blocked.has(layer.parent))
    ) {
      blocked.add(layer.id);

      return false;
    }

    return selection.has(layer.id);
  });
}

function isEditing(target: EventTarget | null) {
  return (
    (target instanceof Element &&
      (target.closest("dialog.generate,dialog.art-bar") !== null ||
        target.closest("dialog.share-dialog") !== null)) ||
    target instanceof HTMLSelectElement ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLElement && target.isContentEditable) ||
    (target instanceof Element && target.closest(".range-toolbar") !== null)
  );
}

/** The row of the chosen fill, which others can move or remove in a room. */
function focusedFill(
  focus: { readonly index: number; readonly id: string | undefined } | undefined,
  count: number,
  names: readonly string[],
): number | undefined {
  if (focus === undefined) return undefined;
  const index = focus.id === undefined ? focus.index : names.indexOf(focus.id);

  return index >= 0 && index < count ? index : undefined;
}

function Editor() {
  const {
    sheet,
    design,
    autosave,
    localFileOpen,
    message,
    past,
    future,
    file: activeFile,
    directory,
    replica: sharedReplica,
  } = useSyncExternalStore(session.subscribe, session.get);

  const collabState = useSyncExternalStore(collab.subscribe, collab.getSnapshot);
  const commentsState = useSyncExternalStore(commentStore.subscribe, commentStore.getSnapshot);
  const presenceState = useSyncExternalStore(presence.subscribe, presence.getSnapshot);
  const nudge = useNudgeSettings();
  const deepSelection = useDeepSelection();
  const numberZoom = useNumberZoom();
  const wheel = useWheelSettings();
  const navigationPreferences = useNavigationPreferences();
  const openLinksInDesktop = useOpenLinksInDesktop();
  const googleFonts = useGoogleFontsPreference();
  const panelSizes = usePanelSizes();
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  const [draftSidebarWidth, setDraftSidebarWidth] = useState<number | null>(null);

  useEffect(() => {
    function handleResize() {
      setViewportWidth(window.innerWidth);
    }

    window.addEventListener("resize", handleResize);

    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const effectiveSidebarWidth = clampSidebarWidth(
    draftSidebarWidth ?? panelSizes.value.sidebarWidth,
    viewportWidth,
  );

  const sidebarMaxWidth = maxSidebarWidth(viewportWidth);

  useLayoutEffect(() => {
    const rootEl = document.getElementById("root");

    if (rootEl === null) return undefined;
    rootEl.style.setProperty("--left-sidebar-width", String(effectiveSidebarWidth) + "px");

    return () => {
      rootEl.style.removeProperty("--left-sidebar-width");
    };
  }, [effectiveSidebarWidth]);
  const [desktopLinkTarget, setDesktopLinkTarget] = useState<LinkTarget | null>(null);
  const safariBrowser = useMemo(() => isSafariBrowser(navigator.userAgent), []);

  const [viewerMode, setViewerMode] = useState<ViewerMode>(() =>
    resolveInitialViewerMode(window.location.search, navigator.userAgent),
  );

  const collabViewer = collabState.status !== "local" && collabState.role === "viewer";
  const viewer = viewerMode === "view" || collabViewer;
  const [dashboard, setDashboard] = useState(false);
  const [snapshotDialog, setSnapshotDialog] = useState(false);
  const [shaderMenuOpen, setShaderMenuOpen] = useState(false);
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
    /** The stable ID of the focused fill across reorders and remote edits. */
    id: string | undefined;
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

  const [commentMenu, setCommentMenu] = useState<{
    readonly threadId: CommentThreadId;
    readonly anchor: MenuAnchor;
  } | null>(null);

  const [pendingDeleteThreadId, setPendingDeleteThreadId] = useState<CommentThreadId | null>(null);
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
          commentsState.readState.get(thread.id),
          commentsState.selfAuthorId,
        )
      ) {
        count += 1;
      }
    }

    return count;
  }, [commentsState.threads, commentsState.readState, commentsState.selfAuthorId]);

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
  const [menu, setMenu] = useState<EditorMenu | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [leftTab, setLeftTab] = useState<LeftTab>("design");
  const [componentDrop, setComponentDrop] = useState<ComponentDropTarget | null>(null);

  const [exportRequest, setExportRequest] = useState<ExportSectionRequest | null>(null);

  const [uploadPlaceholders, setUploadPlaceholders] = useState<readonly ImagePlaceholderBatch[]>(
    [],
  );

  const [artworkPlaceholders, setArtworkPlaceholders] = useState<readonly ImagePlaceholderBatch[]>(
    [],
  );

  useEffect(() => {
    setUploadPlaceholders((current) =>
      prunePlaceholderBatches(current, activeFile, design.activePageId),
    );
  }, [activeFile, design.activePageId]);

  const shownArtwork = useMemo(
    () =>
      arrangeArtwork(
        prunePlaceholderBatches(artworkPlaceholders, activeFile, design.activePageId),
        sheet.layers,
      ),
    [artworkPlaceholders, activeFile, design.activePageId, sheet.layers],
  );

  const canvasPlaceholders = useMemo(
    () =>
      resolvePlaceholders(
        [...uploadPlaceholders, ...shownArtwork],
        activeFile,
        design.activePageId,
      ),
    [uploadPlaceholders, shownArtwork, activeFile, design.activePageId],
  );

  const main = useRef<HTMLElement>(null);
  useEffect(
    () => session.measureWith((source) => measureNow(source, main.current ?? undefined)),
    [],
  );
  const input = useRef<HTMLInputElement>(null);
  const images = useRef<HTMLInputElement>(null);
  const generator = useRef<GenerateHandle>(null);
  const offline = useRef<GenerateHandle>(null);
  const opacityEntry = useRef<OpacityEntry | undefined>(undefined);
  const temporaryNavigation = navigation?.mode ?? null;

  const reduceAgentMotion = navigationPreferences.value.reduceAgentMotion;

  useLayoutEffect(() => {
    document.documentElement.toggleAttribute("data-reduce-agent-motion", reduceAgentMotion);
  }, [reduceAgentMotion]);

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
      document.querySelector(".layer-tree[data-row-drag]") !== null
    );
  }

  function center(target: FitTarget, bottomInset = 0) {
    const element = main.current;

    if (element === null || (target !== "page" && target !== "all" && target.size === 0))
      return undefined;
    const scene = indexScene(session.get().sheet, element);

    const next = fit(scene, element.clientWidth, element.clientHeight - bottomInset, target);

    if (next !== undefined) setCamera(next);

    return next;
  }

  const visited = useRef<{ readonly id: LayerId; readonly camera: Camera } | null>(null);

  const views = useRef({
    file: activeFile,
    page: design.activePageId,
    pages: new Map<PageId, PageView>(),
  });

  const restoredSelection = useRef<{
    readonly restored: Set<LayerId>;
    readonly departing: ReadonlySet<LayerId>;
  } | null>(null);

  const restoreView = useEffectEvent(() => {
    const pendingRestore = restoredSelection.current;

    const transition = transitionPageView(views.current, {
      file: activeFile,
      page: design.activePageId,
      camera,
      selection,
      layers: sheet.layers,
      restoredSelection: pendingRestore?.restored,
      departingSelection: pendingRestore?.departing,
    });

    views.current = transition.memory;

    if (transition.resetFolds) fold({ kind: "reset" });

    if (followingId === null) {
      if (transition.camera === undefined) center("page");
      else setCameraRaw(transition.camera);
    }

    setBreakpointPreview(new Set());
    clear();

    if (transition.selection.size > 0) setSelection(transition.selection);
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
      onJoin: () => {
        session.joinRoom();
      },
      onRemoteReplica: (
        replica: Parameters<typeof session.applyRemoteReplica>[0],
        notice?: string,
      ) => {
        session.applyRemoteReplica(replica, notice);
      },
      onFillsRenamed: (renames: FillRenames) => {
        session.renameFills(renames);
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

  useEffect(() => {
    const ids = new Set(commentsState.threads.map((item) => item.id));

    if (activeThreadId !== null && !ids.has(activeThreadId)) setActiveThreadId(null);

    if (commentMenu !== null && !ids.has(commentMenu.threadId)) setCommentMenu(null);

    if (pendingDeleteThreadId !== null && !ids.has(pendingDeleteThreadId)) {
      setPendingDeleteThreadId(null);
    }
  }, [commentsState.threads, activeThreadId, commentMenu, pendingDeleteThreadId]);

  useCommentFocus(commentsState.threads);

  const openCommentThread = useCallback(
    (threadId: CommentThreadId, link?: LinkSource) => {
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
        setCamera((current) => {
          const sx = resolved.x * current.zoom + current.x;
          const sy = resolved.y * current.zoom + current.y;
          const pad = 48;

          if (
            link !== undefined ||
            sx < pad ||
            sx > stage.clientWidth - pad ||
            sy < pad ||
            sy > stage.clientHeight - pad
          ) {
            return {
              zoom: current.zoom,
              x: stage.clientWidth / 2 - resolved.x * current.zoom,
              y: stage.clientHeight / 2 - resolved.y * current.zoom,
            };
          }

          return current;
        });
      }

      if (thread.status === "resolved") {
        setCommentFilters((current) =>
          current.showResolved ? current : { ...current, showResolved: true },
        );
      }

      setCommentsHidden(false);
      setPendingComposer(null);
      setActiveThreadId(threadId);

      // A reload repeats the address, so only a link the person follows counts as opening it.
      if (link !== "startup") commentStore.markThreadRead(threadId);
    },
    [setCamera, viewer],
  );

  const handleOpenCommentMenu = useCallback((threadId: CommentThreadId, anchor: MenuAnchor) => {
    setMenu(null);
    setCommentMenu({ threadId, anchor });
  }, []);

  const handleMarkThreadUnread = useCallback((threadId: CommentThreadId) => {
    commentStore.markThreadUnread(threadId);
  }, []);

  const handleConfirmDeleteThread = useCallback((threadId: CommentThreadId) => {
    const result = commentStore.deleteThread(threadId);
    setPendingDeleteThreadId(null);

    if (result.ok) {
      setActiveThreadId((current) => (current === threadId ? null : current));
      setResolvedToast((current) =>
        current !== null && current.threadId === threadId ? null : current,
      );
    }
  }, []);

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
    setActiveThreadId((current) => (current === threadId ? null : current));
    setResolvedToast({ threadId });

    if (resolvedToastTimer.current !== null) clearTimeout(resolvedToastTimer.current);
    resolvedToastTimer.current = setTimeout(() => {
      resolvedToastTimer.current = null;
      setResolvedToast(null);
    }, 8_000);
  }, []);

  const handleSetThreadStatus = useCallback(
    (threadId: CommentThreadId, status: CommentStatus) => {
      const result = commentStore.setThreadStatus(threadId, status);

      if (result.ok && status === "resolved") handleThreadResolved(threadId);
    },
    [handleThreadResolved],
  );

  const handleUndoResolved = useCallback((threadId: CommentThreadId) => {
    if (resolvedToastTimer.current !== null) {
      clearTimeout(resolvedToastTimer.current);
      resolvedToastTimer.current = null;
    }

    setResolvedToast(null);
    commentStore.setThreadStatus(threadId, "open");
  }, []);

  useLayoutEffect(() => {
    restoredSelection.current = null;
    session.select(selection);
  }, [selection]);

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

  useEffect(() => {
    const stage = main.current;

    if (stage === null) return undefined;

    function onLeave() {
      if (collab.isCollaborative()) presence.setLocalCursor(null);
    }

    stage.addEventListener("pointermove", handleStagePointerMove);
    stage.addEventListener("pointerleave", onLeave);

    return () => {
      stage.removeEventListener("pointermove", handleStagePointerMove);
      stage.removeEventListener("pointerleave", onLeave);
    };
  }, []);

  function changePage(command: PageCommand) {
    if (!viewer) session.pageCommand(command);
    else if (command.kind === "select") selectViewerPage(command.id);
  }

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
    const saved = views.current.pages;

    for (const [id, view] of saved) saved.set(id, { ...view, camera: shift(view.camera) });
    setCamera(shift);
  }

  /** Buttons and keys move between powers of two: 50%, 100%, 200%. */
  function stepZoom(direction: "in" | "out") {
    zoom(nextZoom(camera.zoom, direction) / camera.zoom);
  }

  function zoom(factor: number) {
    const element = main.current;

    if (element === null) return;
    const middle = { x: element.clientWidth / 2, y: element.clientHeight / 2 };
    const next = zoomAt(camera, middle, factor);

    const bounds = navigationPreferences.value.zoomCentersSelection
      ? selectionBounds(indexScene(sheet, element), selection)
      : undefined;

    setCamera(
      bounds === undefined
        ? next
        : {
            zoom: next.zoom,
            x: middle.x - (bounds.x + bounds.width / 2) * next.zoom,
            y: middle.y - (bounds.y + bounds.height / 2) * next.zoom,
          },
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

  function select(layer: Layer) {
    setSelection(new Set([layer.id]));
    choose("Select");
  }

  function jump(layer: Layer) {
    if (hasActiveGesture() || sample !== null) return;
    select(layer);
    center(new Set([layer.id]));
  }

  function addArtboard(spec: ArtboardSpec) {
    const stage = main.current;

    if (!stage || hasActiveGesture() || sample !== null) return;
    const { clientWidth, clientHeight } = stage;
    const middle = toWorld(camera, { x: clientWidth / 2, y: clientHeight / 2 });
    const { name, ...size } = spec;
    const start = { x: Math.round(middle.x), y: Math.round(middle.y), ...size };
    const box = { ...start, ...freePlace(indexScene(sheet, stage), start) };
    const frame = { ...newLayer(fresh(), "Frame", box), name };
    session.dispatch({ kind: "add", layers: [frame] });

    if (session.get().sheet === sheet) return;
    select(frame);
    setCamera(reveal(camera, box, clientWidth, clientHeight));
  }

  function placeShader(kind: ShaderKind) {
    const stage = main.current;

    if (!stage || hasActiveGesture() || sample !== null) return;
    setShaderMenuOpen(false);
    const def = shaderDefinition(kind);
    const width = 800;
    const height = 600;

    const midpoint = toWorld(camera, {
      x: stage.clientWidth / 2,
      y: stage.clientHeight / 2,
    });

    const origin = {
      x: Math.round(midpoint.x - width / 2),
      y: Math.round(midpoint.y - height / 2),
    };

    const sampleSrc = shaderSampleImage(kind);

    const layer: Layer = {
      ...newLayer(fresh(), "Rectangle", { x: origin.x, y: origin.y, width, height }, null),
      name: def.label,
      fill: defaultShaderFill(kind, sampleSrc !== undefined ? { image: sampleSrc } : undefined),
    };

    session.dispatch({ kind: "add", layers: [layer] });

    if (session.get().sheet !== sheet) {
      setSelection(new Set([layer.id]));
      choose("Select");
    }
  }

  function step(forward: boolean) {
    const departing = selection;
    const restored = forward ? session.redo() : session.undo();

    if (restored === undefined) return;
    const present = new Set(session.get().sheet.layers.map((layer) => layer.id));
    const ids = restored.filter((id) => present.has(id));

    // The same selection keeps its chosen fill, and an open color picker stays open.
    const same =
      session.get().design.activePageId === design.activePageId &&
      ids.length === selection.size &&
      ids.every((id) => selection.has(id));

    const kept = same ? selection : new Set(ids);
    clear();
    setSelection(kept);

    if (!same) restoredSelection.current = { restored: kept, departing };
    selectionChrome.hideTemporarily();
  }

  function setAbsolute(layers: readonly Layer[], mode: "flow" | "absolute") {
    const scene = indexScene(sheet, main.current ?? undefined);
    const edits = new Map<LayerId, Patch>();

    for (const layer of layers) {
      if ((layer.pins == null) === (mode === "flow")) continue;
      const measured = scene.byId.get(layer.id) ?? layer;

      const patch: Patch =
        mode === "flow"
          ? { ...freezeFill(measured), pins: null }
          : {
              ...freezeFill(measured),
              pins: { horizontal: "start", vertical: "start" },
              x: measured.x,
              y: measured.y,
            };

      edits.set(layer.id, patch);
    }

    if (edits.size === 0) return;

    // An absolute layer paints above its siblings, and one that rejoins the flow becomes the last.
    session.dispatch({ kind: "change", edits, raise: new Set(edits.keys()) });
  }

  function selected() {
    return new Set(members.map((layer) => layer.id));
  }

  const reparent = useCallback(
    (ids: ReadonlySet<LayerId>, parent: LayerId | null, before?: LayerId | null) => {
      const roots = editableRoots(sheet.layers, ids);
      const scene = indexScene(sheet, main.current ?? undefined);
      const command = moveRows(scene, roots, parent, before);

      if (command === null) return;
      session.dispatch(command);
      choose("Select");
      setSelection(new Set(roots.map((layer) => layer.id)));
    },
    [sheet],
  );

  const tree = useMemo(() => indexScene(sheet), [sheet]);
  const page = design.activePageId;
  const emptyFolds = useMemo(() => new Set<LayerId>(), []);
  const folded = folds.get(page) ?? emptyFolds;

  const clickedRow = useRef<LayerId | null>(null);

  const selectRow = useCallback(
    ({ id }: Layer, click: RowClick) => {
      const anchor = clickedRow.current;
      clickedRow.current = id;
      setSelection((current) => rowSelection(tree, current, { id, click, anchor }, folded));
      choose("Select");
    },
    [tree, folded],
  );

  const toggleFold = useCallback((id: LayerId) => fold({ kind: "toggle", page, id }), [page]);

  const openFolds = useCallback(
    (ids: readonly LayerId[]) => fold({ kind: "open", page, ids }),
    [page],
  );

  const { renamingId, startRename, typeName, stopRename } = useRowRename({
    design,
    tree,
    folded,
    viewer,
  });

  // Collapsing keeps the branches of selected layers open.
  const openFor = new Set(
    [...selection].flatMap((id) =>
      ancestry(tree, tree.byId.get(id)?.parent ?? null).map((layer) => layer.id),
    ),
  );

  const allClosed =
    folded.size > 0 &&
    tree.children.keys().every((id) => id === null || folded.has(id) || openFor.has(id));

  function openSelectedBranches() {
    if (selection.size > 0) fold({ kind: "reveal", page, scene: tree, ids: selection });
  }

  const revealSelection = useEffectEvent(openSelectedBranches);

  // The layer list opens to show what was just selected. It can still be closed by hand.
  useEffect(() => {
    revealSelection();
  }, [selection]);

  function collapseTree() {
    if (hasActiveGesture()) return;
    fold({ kind: "collapse", page, scene: tree });
    openSelectedBranches();
  }

  const members = editableRoots(sheet.layers, selection);
  const selectedRoots = selectedRootLayers(sheet.layers, selection);

  const exportTargets = viewer
    ? (() => {
        const blocked = new Set<LayerId>();
        const visible: Layer[] = [];

        for (const layer of sheet.layers) {
          if (layer.hidden || (layer.parent !== null && blocked.has(layer.parent))) {
            blocked.add(layer.id);
            continue;
          }

          if (selection.has(layer.id)) {
            blocked.add(layer.id);
            visible.push(layer);
          }
        }

        return visible;
      })()
    : members;

  // Other exports draw a selected layer with its parent. Saved rows are files of their own.
  const savedRows = selectedLayers(sheet.layers, selection, viewer).flatMap((layer) =>
    (layer.exports ?? []).map((row) => ({ layer, row })),
  );

  // New text copies the style of the text that was selected last.
  const lastText = useRef<Layer | null>(null);

  useEffect(() => {
    const text = sheet.layers.findLast((layer) => layer.kind === "Text" && selection.has(layer.id));

    if (text !== undefined) lastText.current = text;
  }, [sheet, selection]);

  const [marked, setMarked] = useState<ReadonlySet<LayerId> | null>(null);

  const previewSelection = useCallback((ids: ReadonlySet<LayerId> | null) => {
    setMarked((current) =>
      current !== null &&
      ids !== null &&
      current.size === ids.size &&
      [...ids].every((id) => current.has(id))
        ? current
        : ids,
    );
  }, []);

  const exportSettings = useExportSettings(activeFile, exportTargets);
  const { scale } = exportSettings.settings;

  function beginSample(target: SampleTarget, layers: readonly Layer[] = members) {
    const stage = main.current;

    if (
      stage === null ||
      hasActiveGesture() ||
      temporaryNavigation !== null ||
      document.querySelector("dialog[open]:not(.color-popover, .ct-edit), :popover-open") !==
        null ||
      (target !== "clipboard" && !layers.some((layer) => canStyleLayer(layer, tree.svgGroups)))
    )
      return;
    const surface = stage.querySelector(".stage");

    if (surface === null) return;
    setSample({
      sheet,
      layers,
      fillIndex,
      target,
      camera,
      scene: indexScene(sheet, stage),
      rect: stage.getBoundingClientRect(),
      background: getComputedStyle(surface).backgroundColor,
      stage,
    });
  }

  function beginColorSample(onPick: (color: Color) => void) {
    const stage = main.current;

    if (
      stage === null ||
      hasActiveGesture() ||
      temporaryNavigation !== null ||
      document.querySelector(
        "dialog[open]:not(.color-popover, .theme-popover, .ct-edit), :popover-open",
      ) !== null
    )
      return;
    const surface = stage.querySelector(".stage");

    if (surface === null) return;
    setSample({
      sheet,
      layers: members,
      fillIndex,
      target: "fill",
      camera,
      scene: indexScene(sheet, stage),
      rect: stage.getBoundingClientRect(),
      background: getComputedStyle(surface).backgroundColor,
      stage,
      onPick,
    });
  }

  const colorSelectionKey = useMemo(
    () =>
      directory.current.id +
      "::" +
      design.activePageId +
      "::" +
      Array.from(selection).toSorted().join(","),
    [directory.current.id, design.activePageId, selection],
  );

  const first = members[0];

  const firstSurface = members.find((item) => canStyleLayer(item, tree.svgGroups));

  const fillRecord =
    selection.size === 1 && firstSurface !== undefined
      ? sharedReplica?.layers[firstSurface.id]
      : undefined;

  const { fillNames, noteFillMove } = useFillNames(activeFile, firstSurface, fillRecord);

  const fillIndex = firstSurface
    ? (focusedFill(
        paintFocus?.selection === selection ? paintFocus : undefined,
        orderedFills(firstSurface).length,
        fillNames,
      ) ?? primaryIndex(firstSurface))
    : 0;

  const fillName = fillNames[fillIndex];

  const activePaint = first && paintLayer(first, fillIndex);

  const imageTarget =
    selection.size === 1 &&
    first &&
    activePaint &&
    !Predicate.isString(activePaint.fill) &&
    activePaint.fill.kind === "image"
      ? { layer: first, index: fillIndex, image: activePaint.fill }
      : undefined;

  function focusPaint(index: number, id?: string) {
    const latestRecord =
      selection.size === 1 && firstSurface !== undefined
        ? session.get().replica?.layers[firstSurface.id]
        : undefined;

    const latestNames = latestRecord === undefined ? undefined : fillIds(latestRecord);
    setPaintFocus({ selection, index, id: id ?? latestNames?.[index] });
    setGradientSelection(null);
  }

  const hasGradient =
    selection.size === 1 &&
    activePaint !== undefined &&
    isGradient(activePaint.fill) &&
    isFillEnabled(activePaint);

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

  function toggleComments() {
    if (!commentsHidden) {
      setActiveThreadId(null);
      setPendingComposer(null);
    }

    setCommentsHidden(!commentsHidden);
  }

  function turnPage(by: 1 | -1) {
    const target = neighbor(
      design.pages,
      design.pages.find((item) => item.id === design.activePageId),
      by,
    );

    if (target === undefined || target.id === design.activePageId) return;

    if (viewer) session.viewPage(target.id);
    else session.pageCommand({ kind: "select", id: target.id });
  }

  const artboards = tree.children.get(null)?.filter(isVisibleArtboard) ?? [];

  function visitArtboard(by: 1 | -1) {
    if (hasActiveGesture() || sample !== null) return;
    const ordered = readingOrder(artboards);
    const last = visited.current;

    // The keys walk on only while the view stays where they left it.
    const shown = last?.camera === camera ? ordered.find((item) => item.id === last.id) : undefined;

    // A locked artboard can be selected, so look past the editable layers.
    const chosen = sheet.layers.find((layer) => selection.has(layer.id));
    const root = chosen && (ancestry(tree, chosen.id).at(-1)?.id ?? chosen.id);

    const next =
      shown === undefined
        ? (ordered.find((item) => item.id === root) ?? ordered[0])
        : neighbor(ordered, shown, by);

    if (next === undefined) return;

    if (chosen !== undefined) select(next);
    const view = center(new Set([next.id]));
    visited.current = view === undefined ? null : { id: next.id, camera: view };
  }

  function swapSelectionPaints() {
    if (hasActiveGesture()) return;

    const edits = paintEditsAt(members, paintRow(members, fillIndex, tree.svgGroups), (targets) =>
      swapPaints(targets, tree.svgGroups),
    );

    if (edits.size > 0) session.dispatch({ kind: "change", edits });
  }

  function order(direction: LayerOrder) {
    if (members.length === 0 || hasActiveGesture()) return;

    session.dispatch({ kind: "order", ids: selection, direction });
  }

  function resizeSelection(action: ResizeAction, side?: Side) {
    const stage = main.current;

    if (sample !== null || stage === null || members.length === 0 || hasActiveGesture()) return;
    const scene = indexScene(sheet, stage);
    const edits = holdFilledStacks(scene, resizeEdits(scene, members, action, side));

    if (edits.size > 0) session.dispatch({ kind: "change", edits });
    else if (
      members.some((layer) => !canResize(scene, layer, action) && holdsInstanceParts(scene, layer))
    )
      session.reportNotice(STRUCTURE_NOTICE);
  }

  function setSizing(
    layers: readonly Layer[],
    field: "widthSizing" | "heightSizing",
    mode: SizingMode,
  ) {
    if (layers.length === 0) return;
    const side = field === "widthSizing" ? "width" : "height";
    const scene = indexScene(sheet, main.current ?? undefined);
    const edits = new Map<LayerId, Patch>();

    for (const layer of layers) {
      const measured = scene.byId.get(layer.id) ?? layer;
      const container = layer.parent === null ? undefined : scene.byId.get(layer.parent);
      const cleared = clearAxisItemStyles(layer, container?.layout?.direction, side, mode);

      if (mode === "relative") {
        if (container === undefined) continue;

        const percent = relativePercent(
          measured[side],
          container,
          side,
          flowAxis(container, layer) !== undefined,
        );

        edits.set(layer.id, { ...cleared, [field]: relativeSizing(percent, layer[field]) });
      } else if (
        mode === "fixed" &&
        (layer[field]?.mode === "relative" || hasFlexItemSizing(layerItemStyles(layer)))
      ) {
        edits.set(layer.id, {
          ...cleared,
          [side]: Math.max(1, measured[side]),
          [field]: sizingWithMode(layer[field], "fixed"),
        });
      } else {
        edits.set(layer.id, { ...cleared, [field]: sizingWithMode(layer[field], mode) });
      }
    }

    if (edits.size === 0) return;
    session.dispatch({ kind: "change", edits: holdFilledStacks(scene, edits) });
  }

  /** The scene at the start of a label drag. After that the canvas shows the preview. */
  const resizingFrom = useRef<Scene | null>(null);
  const [panelPreview, setPanelPreview] = useState<PanelPreview | null>(null);

  function setSize(layers: readonly Layer[], field: "width" | "height", next: SizeFieldValue) {
    const scene = resizingFrom.current ?? indexScene(sheet, main.current ?? undefined);
    const edits = sizeEdits(scene, layers, field, next);
    previewSize(layers, field, null);

    if (edits.size > 0) session.dispatch({ kind: "change", edits }, { scene });
  }

  /** Show a size while its label is dragged. Only the release saves it, as for canvas gestures. */
  function previewSize(
    layers: readonly Layer[],
    field: "width" | "height",
    next: SizeFieldValue | null,
  ) {
    if (next === null) {
      resizingFrom.current = null;
      setPanelPreview(null);

      return;
    }

    const scene = (resizingFrom.current ??= indexScene(sheet, main.current ?? undefined));
    const edits = sizeEdits(scene, layers, field, next);
    setPanelPreview({ command: { kind: "change", edits }, scene });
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
  const canUngroup = members.some(canDissolve);
  const canAddLayout = members.length === 1 && first?.kind === "Frame" && axis(first) === undefined;
  const canRemoveLayout = selection.size === 1 && axis(first) !== undefined;

  function exportSelection(request: ExportRequest) {
    if (selection.size !== 1 && request.destination === "clipboard") return Promise.resolve(false);

    // CSS keeps the authored flex and sizing constraints, even for a protected layer.
    if (request.format === "css" && selection.size === 1) {
      const [id] = selection;
      const layer = id === undefined ? undefined : tree.byId.get(id);

      if (!layer || hasActiveGesture()) return Promise.resolve(false);

      return session.exportSelection(tree, [layer], request);
    }

    const scene = request.format === "css" ? tree : indexScene(sheet, main.current ?? undefined);

    if (
      request.destination === "download" &&
      request.format === "pdf" &&
      request.combine === true
    ) {
      return session.exportSelection(scene, selectedRoots, request);
    }

    return session.exportSelection(scene, exportTargets, request);
  }

  function exportSavedRowsSelection() {
    const skipped = exportTargets.filter((layer) => (layer.exports?.length ?? 0) === 0);

    return session.exportSavedRows(
      indexScene(sheet, main.current ?? undefined),
      savedRows,
      skipped.map((layer) => layer.name),
    );
  }

  function exportVideoSelection(options: VideoExportOptions) {
    return session.exportVideoSelection(
      indexScene(sheet, main.current ?? undefined),
      exportTargets,
      options,
    );
  }

  /** Copy one image of every selected layer in its place, without adding a frame to the document. */
  function copyImage() {
    if (selection.size === 1 || members.length === 0)
      return exportSelection({ destination: "clipboard", format: "png", scale });

    const layers = detachBranches(sheet, indexScene(sheet, main.current ?? undefined), members);
    const detached = { ...sheet, layers };
    const roots = layers.filter((layer) => layer.parent === null);
    const command = wrapLayers(indexScene(detached), roots, fresh(), "frame");
    const scene = indexScene(apply(detached, command));

    return session.exportSelection(scene, [command.frame], {
      destination: "clipboard",
      format: "png",
      scale,
    });
  }

  function showExport(request: ExportSectionRequest) {
    setCommentsPanelOpen(false);

    if (tool === "Frame") choose("Select");
    showInterface("full");
    setExportRequest(request);
  }

  /** Export saved layer rows when present, or repeat last one-off exports otherwise. */
  async function exportSaved() {
    if (exportTargets.length === 0) {
      session.reportNotice("Select a layer to export it.");

      return;
    }

    if (savedRows.length > 0) {
      await exportSavedRowsSelection();

      return;
    }

    const exports = exportTargets.flatMap((layer) => {
      const settings = exportMemory.find(layer.id);

      return settings === undefined ? [] : [{ layer, settings }];
    });

    if (exports.length < exportTargets.length) {
      if (exportTargets.length === 1) showExport({ kind: "open" });
      else session.reportNotice("Export each of these layers once to choose its settings.");

      return;
    }

    const scene = indexScene(sheet, main.current ?? undefined);
    const firstSaved = exports[0]?.settings;

    if (
      exports.length > 1 &&
      firstSaved !== undefined &&
      firstSaved.format === "pdf" &&
      firstSaved.combine === true &&
      exports.every(
        ({ settings }) =>
          settings.format === "pdf" &&
          settings.combine === true &&
          settings.quality === firstSaved.quality,
      )
    ) {
      await session.exportSelection(scene, selectedRoots, {
        destination: "download",
        ...firstSaved,
      });

      return;
    }

    async function exportAgain({ layer, settings }: (typeof exports)[number]) {
      if (settings.format !== "mp4")
        await session.exportSelection(scene, [layer], {
          destination: "download",
          ...settings,
        });
      else if (exportTargets.length === 1) showExport({ kind: "video", settings });
      else session.reportNotice("Select " + layer.name + " alone to export its video.");
    }

    await Promise.all(exports.map(exportAgain));
  }

  async function startVideo() {
    if (first === undefined || selection.size !== 1) {
      session.reportNotice("Select one animated layer to export a video.");

      return;
    }

    if (!isVideoExportSupported()) {
      session.reportNotice("This browser cannot export videos.");

      return;
    }

    const ticket = Symbol();
    pendingTransfer.current = ticket;
    const layers = collectVisibleSubtree(tree, first);
    const animated = hasAnimatedLayers(layers, await prepareAnimatedGifs(layers));

    if (pendingTransfer.current !== ticket) return;

    if (!animated) {
      session.reportNotice(first.name + " has no animated shader or GIF to export as a video.");

      return;
    }

    const saved = exportMemory.find(first.id);
    showExport({ kind: "video", settings: saved?.format === "mp4" ? saved : undefined });
  }

  function wrap(mode: "frame" | "flex" | "group") {
    if (!canWrap || (mode === "group" && !canGroup)) return;
    const scene = indexScene(sheet, main.current ?? undefined);

    if (mode === "flex" && canAddLayout) {
      const stack = addAutoLayout(scene, first);

      if (stack !== null) session.dispatch(stack);

      return;
    }

    const command = wrapLayers(scene, members, fresh(), mode);
    session.dispatch(command);
    setSelection(new Set([command.frame.id]));
    choose("Select");
  }

  /** One plain rectangle becomes the frame. Pictures and other layers go inside a new one. */
  /** A plain rectangle can turn into a frame. Anything else gets a frame around it. */
  const becomesFrame =
    members.length === 1 &&
    first?.kind === "Rectangle" &&
    first.sourceNodeId === undefined &&
    !hasImage(first);

  function makeFrame() {
    if (becomesFrame) {
      session.dispatch({ kind: "shape", ids: new Set([first.id]), layerKind: "Frame" });
      choose("Select");
    } else wrap("frame");
  }

  const isPlainFrame =
    first?.kind === "Frame" &&
    first.group !== true &&
    first.componentId === undefined &&
    first.variantOf === undefined &&
    first.sourceNodeId === undefined;

  /** Only a frame can be a component, so another layer becomes one, or gets one, in the same step. */
  function createComponent() {
    if (first === undefined) return;

    if (first.kind === "Frame") {
      const error = session.component({ kind: "promote", id: first.id });

      if (error === undefined) session.reportNotice("Created component " + first.name + ".");

      return;
    }

    if (!canWrap) return;

    const framing: Command = becomesFrame
      ? { kind: "shape", ids: new Set([first.id]), layerKind: "Frame" }
      : wrapLayers(indexScene(sheet, main.current ?? undefined), members, fresh(), "frame");

    const id = framing.kind === "wrap" ? framing.frame.id : first.id;
    const error = session.promoteAs({ kind: "promote", framing, id });
    setSelection(new Set([id]));
    choose("Select");

    if (error === undefined) {
      const created = session.get().sheet.layers.find((layer) => layer.id === id);
      session.reportNotice("Created component " + (created?.name ?? first.name) + ".");
    }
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

    const frames = members.filter(canDissolve);
    const next = new Set(members.flatMap((layer) => (canDissolve(layer) ? [] : [layer.id])));

    for (const frame of frames) {
      for (const child of scene.children.get(frame.id) ?? []) {
        const measured = scene.byId.get(child.id) ?? child;
        next.add(child.id);
        placements.set(child.id, {
          ...relativePose(scene, measured, frame.parent, { x: 0, y: 0 }),
          ...freezeFill(measured),
        });
      }
    }

    session.dispatch({
      kind: "ungroup",
      ids: new Set(frames.map((frame) => frame.id)),
      placements,
    });
    setSelection(next);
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
    // Nothing was placed, so the selection stays as it was.
    if (roots === undefined || roots.length === 0) return;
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
      if (first !== undefined && selection.size === 1 && canStyleLayer(first, tree.svgGroups))
        await session.copyStyles(first);

      return;
    }

    if (action === "pasteStyles") {
      if (!members.some((item) => canStyleLayer(item, tree.svgGroups))) {
        session.reportNotice("A group of other layers has no styles to paste over");

        return;
      }

      const text = await session.readStyles();

      if (text !== undefined && current()) session.pasteStyles(text, selection);

      return;
    }

    if (action === "overlay" || action === "replace") {
      const paste = await session.readPaste();

      if (paste !== undefined && current()) {
        const outcome = await session.pasteAt(
          paste.source,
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

  function commitCopies({ command, roots, sources }: CopyCommit, scene?: Scene) {
    if (roots.length === 0) return;
    session.dispatch(command, { scene });

    if (session.get().sheet === sheet) return;
    const next = new Set(roots);
    repeat.current = { selected: next, origins: duplicateOrigins(sources, roots) };
    setSelection(next);
  }

  function duplicate() {
    if (hasActiveGesture()) return;
    const previous = repeat.current?.selected === selection ? repeat.current.origins : undefined;
    const { layers, roots } = copies(sheet, selected(), fresh, previous);

    const above = new Map(
      roots.flatMap((root, index) => {
        const source = members[index];

        return source === undefined ? [] : [[root, source.id] as const];
      }),
    );

    commitCopies({
      command: { kind: "duplicate", layers, sources: above },
      roots,
      sources: members,
    });
  }

  async function addImages(files: readonly File[], point?: { x: number; y: number }) {
    const stage = main.current;

    if (viewer || !stage || !files.length || hasActiveGesture() || sample !== null) return;
    const at = toWorld(camera, point ?? { x: stage.clientWidth / 2, y: stage.clientHeight / 2 });
    const snapshot = session.get();
    const batchId = crypto.randomUUID();

    const batch: ImagePlaceholderBatch = {
      id: batchId,
      file: snapshot.file,
      pageId: snapshot.design.activePageId,
      at,
      gap: 24,
      align: "center",
      source: "upload",
      items: files.map((file, index) => ({
        id: batchId + ":" + String(index),
        label: file.name.replace(/\.[^.]+$/, "") || "Image",
        size: undefined,
      })),
    };

    setUploadPlaceholders((current) => [...current, batch]);

    try {
      const ids = await session.importImages(files, {
        kind: "add",
        at,
        density: devicePixelRatio,
        fresh,
        onMeasure: (index, size) => {
          setUploadPlaceholders((current) => updatePlaceholderSize(current, batchId, index, size));
        },
        onFail: (index) => {
          setUploadPlaceholders((current) => failPlaceholder(current, batchId, index));
        },
      });

      selectPasted(ids);
    } finally {
      setUploadPlaceholders((current) => removePlaceholderBatch(current, batchId));
    }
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

  async function fetchMissingFigmaImages(
    submission: FigmaImagesSubmission,
  ): Promise<FigmaImagesOutcome> {
    if (activePendingImages === null) {
      return { ok: false, reason: "No pending Figma images remain on this page." };
    }

    const result = await Effect.runPromise(
      Effect.result(
        fetchFigmaImages({
          fileKey: submission.fileKey,
          token: submission.token,
          ...(submission.rememberToken === true && { rememberToken: true }),
          ...(submission.useSavedToken === true && { useSavedToken: true }),
          items: activePendingImages.items,
        }),
      ),
    );

    if (Result.isFailure(result)) {
      return { ok: false, reason: result.failure.reason };
    }

    const { tokenSaved } = result.success;
    const saving = tokenSaved === undefined ? {} : { tokenSaved };
    const current = session.get();
    const applied = applyResolvedFigmaImages(current.design, result.success.resolved);

    if (applied.appliedCount === 0) {
      return {
        ...saving,
        ok: false,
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
      tokenSaved === false ? summary + ". " + tokenNotSavedNotice : summary,
    );

    if (!committed) {
      return { ...saving, ok: false, reason: "Document changed while fetching images. Try again." };
    }

    setPendingFigmaImages(
      remaining.length > 0 ? { fileKey: submission.fileKey, items: remaining } : null,
    );

    return { ...saving, ok: true };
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
    view: Box,
  ) {
    const outcome = await session.pasteLayers(source, scene, selectedMembers, view, fresh);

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

  async function addWords(words: string, stage: HTMLElement) {
    const middle = { x: stage.clientWidth / 2, y: stage.clientHeight / 2 };
    const { file, design: target } = session.get();
    const at = toWorld(camera, middle);
    const scene = indexScene(sheet, stage);

    const draft = textDefaults(
      drawnLayer(fresh(), "Text", at, null, (point) => point),
      lastText.current,
      scene,
      activePage(target).fill,
    );

    const layer = await pastedText(draft, words, at);
    const current = session.get();

    // Another page or file may have opened while the font loaded.
    if (current.file !== file || current.design.activePageId !== target.activePageId) return;
    session.dispatch({ kind: "add", layers: [layer] });

    if (session.get().sheet !== current.sheet) selectPasted([layer.id]);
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
    const plain = data.getData("text/plain");

    const placed = place(
      {
        plain,
        source: layerSource(plain, data.getData("text/html"), data.getData("image/svg+xml")),
        files: Array.from(data.files),
      },
      stage,
    );

    if (placed) event.preventDefault();
  });

  /** Put clipboard contents on the page. Returns whether there was anything to use. */
  function place({ plain, source, files }: Paste, stage: HTMLElement): boolean {
    pendingTransfer.current = null;

    if (plain.startsWith(themeClipboardMarker)) {
      session.pasteThemeText(plain);

      return true;
    }

    if (classifyCssTokenPaste(plain) !== "not-tokens") {
      session.pasteCssTokensText(plain);

      return true;
    }

    if ((source.format === "html" || source.format === "unsupported") && files.length > 0) {
      void addImages(files);

      return true;
    }

    const words = pastedWords(plain, source);

    if (words !== undefined) {
      const calm = calmDirections(words);

      if (calm === undefined) session.reportNotice(slowDirections);
      else void addWords(calm, stage);

      return true;
    }

    if (source.format === "unsupported") return false;

    if (source.format === "native" || source.format === "figma" || source.format === "snapshot") {
      if (selection.size > 0 && members.length === 0) return true;
      const { x, y } = toWorld(camera, { x: 0, y: 0 });
      const end = toWorld(camera, { x: stage.clientWidth, y: stage.clientHeight });
      const view = { x, y, width: end.x - x, height: end.y - y };
      void pasteBranchesFromClipboard(source, indexScene(sheet, stage), members, view);

      return true;
    }

    void addHtml(source.text, stage);

    return true;
  }

  /** Paste from a menu, which has to read the clipboard itself. */
  async function pasteClipboard() {
    const stage = main.current;

    if (stage === null) return;
    const ticket = Symbol();
    pendingTransfer.current = ticket;
    const paste = await session.readPaste();

    if (paste === undefined || pendingTransfer.current !== ticket) return;

    if (!place(paste, stage)) session.reportNotice("Nothing to paste.");
  }

  function renameLayer() {
    if (hasActiveGesture() || selection.size !== 1 || first === undefined) return;
    showInterface("full");
    setLeftTab("design");
    const parents = ancestry(tree, first.parent).map((layer) => layer.id);

    if (parents.some((id) => folded.has(id))) openFolds(parents);
    startRename(first.id);
  }

  const desktopActionsRef = useRef<Pick<
    NonNullable<ReturnType<typeof useDesktop>>,
    "enterRoom"
  > | null>(null);

  const desktop = useDesktop(design, directory, {
    moved: (from, to) => exportMemory.copy(desktopFileKey(from), desktopFileKey(to)),
    step,
    stepZoom,
    zoom,
    scale: camera.zoom,
    busy: () => sample !== null || hasActiveGesture(),
    hasSelection: !viewer && !dashboard && !snapshotDialog && selection.size > 0,
    openDashboard: () => {
      if (!hasActiveGesture()) setDashboard((current) => !current);
    },
    renameSelection: () => {
      if (!viewer && !dashboard && !snapshotDialog && !isEditing(document.activeElement))
        renameLayer();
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
          const hashPart = rawLink.includes("#") ? rawLink.slice(rawLink.indexOf("#")) : rawLink;
          const parsedTarget = parseUrlFragment(hashPart).target;

          if (parsedTarget !== null) {
            setDesktopLinkTarget(parsedTarget);
          }
        },
        Invite: ({ rawLink }) => {
          const hashPart = rawLink.includes("#") ? rawLink.slice(rawLink.indexOf("#")) : rawLink;
          const invite = parseInviteFragment(hashPart);

          if (invite !== null) setPendingInvite(invite);
        },
      });
    },
    onRoomLink: ({ roomId, pageId, layerId }) => {
      setDesktopLinkTarget({
        roomId,
        ...(pageId !== undefined && { pageId }),
        ...(layerId !== undefined && { layerId }),
      });
    },
  });

  // Desktop files and rooms all use the same directory entry, so they need a key of their own.
  const exportMemory = useExportMemory(
    collabState.roomId ?? (desktop === null ? directory.current.id : desktopFileKey(desktop.path)),
  );

  const preferenceWarning =
    navigationPreferences.warning ??
    openLinksInDesktop.warning ??
    numberZoom.warning ??
    exportMemory.warning;

  useEffect(() => {
    if (preferenceWarning !== null) session.reportNotice(preferenceWarning);
  }, [preferenceWarning]);

  const {
    copyPageLink,
    copyLayerLink,
    copyCommentLink,
    pending: deepLinkPending,
    ownAddress,
  } = useDeepLink({
    design,
    directory,
    localFileOpen,
    room:
      collabState.roomId === null || collabState.wsUrl === null
        ? null
        : {
            id: collabState.roomId,
            wsUrl: collabState.wsUrl,
            connected: collabState.connected,
            offline: collabState.status === "offline",
          },
    roomLoaded: collabState.documentLoaded,
    desktopReady: desktop === null ? null : desktop.ready,
    externalTarget: desktopLinkTarget,
    onConsumeExternalTarget: () => setDesktopLinkTarget(null),
    threads: commentsState.threads,
    commentsLoaded: commentsState.loaded,
    commentsComplete: commentsState.complete,
    commentsFileId: commentsState.activeFileId,
    onExpandPage: (pageId) => fold({ kind: "expand", page: pageId }),
    onSelect: setSelection,
    onCenter: center,
    onOpenComment: openCommentThread,
  });

  const handleCopyCommentLink = useCallback(
    (threadId: CommentThreadId) => {
      const thread = commentStore.getSnapshot().threads.find((item) => item.id === threadId);

      if (thread === undefined) return;
      const stage = main.current;

      const resolved = resolveCanvasCommentAnchor(
        session.get().design,
        thread.anchor,
        stage === null ? undefined : indexScene(session.get().sheet, stage),
      );

      copyCommentLink(thread.id, resolved.pageId);
    },
    [copyCommentLink],
  );

  desktopActionsRef.current = desktop;

  const addressSync = useRef<AddressSyncController | null>(null);

  useEffect(() => {
    if (desktopKey !== undefined) return undefined;

    const controller = createAddressSync({
      history: {
        currentHash: () => window.location.hash,
        replaceHash: (hash) => {
          const before = window.location.hash;

          // Above their limits, Safari throws and Chromium does nothing.
          try {
            window.history.replaceState(
              ADDRESS_SYNC_HISTORY_STATE,
              "",
              window.location.pathname + window.location.search + hash,
            );
          } catch {
            return false;
          }

          return window.location.hash !== before;
        },
      },
      ownAddress,
      clock: {
        now: () => performance.now(),
        schedule: (callback, delayMs) => {
          const timer = window.setTimeout(callback, delayMs);

          return () => window.clearTimeout(timer);
        },
      },
    });

    addressSync.current = controller;

    forgetLeftAddress();

    // A person can cancel leaving, and a later reload must not use what was kept then.
    function handleBeforeUnload() {
      const left = controller.leave("asked");

      if (left === null) forgetLeftAddress();
      else keepLeftAddress(left);
    }

    // The page can open another file until the browser has the next page.
    function handlePageHide() {
      const left = controller.leave("gone");

      if (left !== null) keepLeftAddress(left);
    }

    window.addEventListener("hashchange", controller.followed);
    window.addEventListener("beforeunload", handleBeforeUnload);
    window.addEventListener("pagehide", handlePageHide);

    return () => {
      window.removeEventListener("hashchange", controller.followed);
      window.removeEventListener("beforeunload", handleBeforeUnload);
      window.removeEventListener("pagehide", handlePageHide);
      controller.dispose();
      addressSync.current = null;
    };
  }, [ownAddress]);

  useEffect(() => {
    const controller = addressSync.current;

    if (desktopKey !== undefined || controller === null) return;

    const context: DeepLinkContext =
      collabState.roomId !== null && collabState.wsUrl !== null
        ? { kind: "room", roomId: collabState.roomId, wsUrl: collabState.wsUrl }
        : { kind: "local", fileId: directory.current.id };

    if (
      deepLinkPending ||
      pendingInvite !== null ||
      (collabState.roomId === null ? !localFileOpen : !collabState.documentLoaded)
    ) {
      controller.pause(context);

      return;
    }

    const singleId = selection.size === 1 ? selection.values().next().value : undefined;
    const validLayerId = singleId !== undefined && tree.byId.has(singleId) ? singleId : undefined;

    controller.sync({
      context,
      pageId: design.activePageId,
      ...(validLayerId !== undefined && { layerId: validLayerId }),
    });
  }, [
    collabState.documentLoaded,
    collabState.roomId,
    collabState.wsUrl,
    deepLinkPending,
    design.activePageId,
    directory.current.id,
    localFileOpen,
    pendingInvite,
    selection,
    tree,
  ]);

  useEffect(() => {
    if (desktopKey !== undefined || collabState.roomId === null || collabState.wsUrl === null)
      return;
    rememberBrowserRoom({ roomId: collabState.roomId, wsUrl: collabState.wsUrl });
  }, [collabState.roomId, collabState.wsUrl]);

  const leaveActiveRoom = useCallback(() => {
    if (desktop !== null) {
      desktop.leaveRoom();

      return;
    }

    session.closeRoom();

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

  const browserFonts = useBrowserLocalFonts(design.pages, desktop === null);

  const pageFonts = usePageGoogleFonts(sheet, {
    enabled: googleFonts.enabled,
    desktopFamilies: desktop?.families ?? noDesktopFamilies,
  });

  const [selectedId] = selection;

  /** The only selected layer, even when it is locked or hidden. */
  const inspected = selection.size === 1 && selectedId ? tree.byId.get(selectedId) : undefined;

  /** Commands that would interrupt a drag wait for its end. */
  const idle = (run: () => void) => () => {
    if (!hasActiveGesture()) run();
  };

  const pickTool = (next: Tool): CommandAction => ({
    run: () => {
      setShaderMenuOpen(false);
      selectTool(next);
    },
  });

  const openTab = (tab: LeftTab): CommandAction => ({
    run: idle(() => {
      showInterface("full");
      setLeftTab(tab);
    }),
  });

  const room = orderRoom(tree, members);

  const reorder = (id: keyof typeof orderCommands): CommandAction => {
    const direction = orderCommands[id];
    const open = direction === "front" || direction === "forward" ? room.up : room.down;

    return { run: () => order(direction), enabled: () => open };
  };

  const align = (id: keyof typeof arrangeCommands): CommandAction => {
    const action = arrangeCommands[id];

    return {
      run: () => arrange(action),
      enabled: () => canAlign && (action.mode !== "distribute" || canDistribute),
    };
  };

  const transferring = (action: TransferAction, enabled: () => boolean): CommandAction => ({
    run: () => {
      void transfer(action);
    },
    enabled,
  });

  const copying = (options: CopyOptions, enabled: () => boolean): CommandAction => ({
    run: idle(() => {
      void exportSelection({ destination: "clipboard", ...options });
    }),
    enabled,
  });

  const protecting = (field: "locked" | "hidden", unlockAll: boolean) =>
    protectionEdits(sheet.layers, selection, field, unlockAll);

  const protect = (field: "locked" | "hidden", unlockAll = false): CommandAction => ({
    run: idle(() => {
      const edits = protecting(field, unlockAll);

      if (edits.size > 0) session.dispatch({ kind: "change", edits });
    }),
    enabled: () => protecting(field, unlockAll).size > 0,
  });

  const visitSibling = (direction: "next" | "previous"): CommandAction => ({
    run: () => setSelection(navigate(tree, selection, direction)),
    enabled: () => tool === "Select" && navigate(tree, selection, direction).size > 0,
  });

  const navigating = navigationPreferences.value;

  const setting = (key: keyof typeof navigating): CommandAction => ({
    run: () => navigationPreferences.update({ ...navigating, [key]: !navigating[key] }),
    checked: () => navigating[key],
  });

  const stacked = members.filter(
    (layer) => layer.parent !== null && axis(tree.byId.get(layer.parent)) !== undefined,
  );

  const chosen = () => members.length > 0;
  const styled = () => members.some((layer) => canStyleLayer(layer, tree.svgGroups));
  const single = () => selection.size === 1 && first !== undefined;

  const instance =
    first === undefined || selection.size !== 1 ? undefined : enclosingInstanceOf(tree.byId, first);

  const slotOwner =
    first === undefined || selection.size !== 1 ? undefined : canBeContentSlot(tree.byId, first);

  /** What each command does now. The menus and the keyboard run the same entry. */
  const actions: CommandActions = {
    "tool-select": pickTool("Select"),
    "tool-hand": pickTool("Hand"),
    "tool-frame": pickTool("Frame"),
    "tool-rectangle": pickTool("Rectangle"),
    "tool-ellipse": pickTool("Ellipse"),
    "tool-pen": pickTool("Path"),
    "tool-text": pickTool("Text"),
    "tool-comment": {
      ...pickTool("Comment"),
      enabled: () => commentsState.canComment && (!viewer || collabViewer),
    },
    eyedropper: {
      run: () => beginSample(viewer || selection.size === 0 ? "clipboard" : "fill"),
    },
    shaders: { run: idle(() => setShaderMenuOpen((open) => !open)) },
    "create-image": { run: idle(() => generator.current?.open("png")) },
    "create-vector": { run: idle(() => generator.current?.open("svg")) },
    "place-image": { run: idle(() => images.current?.click()) },

    dashboard: { run: idle(() => setDashboard(true)) },
    "open-in-desktop": {
      run: idle(() => {
        const url = buildOpenInDesktopUrl({
          config: collab.getConfig(),
          pageId: design.activePageId,
          ...(selection.size === 1 && selectedId !== undefined && { layerId: selectedId }),
        });

        if (url === null) {
          session.reportNotice("Could not build a desktop link for this shared file.");

          return;
        }

        openDesktopUrl(url);
        session.reportNotice("Opening in the desktop app…");
      }),
      enabled: () => desktop === null && collabState.roomId !== null && collabState.wsUrl !== null,
      detail: () => (collabState.roomId === null ? "Shared files only" : undefined),
    },
    "open-links-in-desktop": {
      run: () => openLinksInDesktop.update(!openLinksInDesktop.value),
      checked: () => openLinksInDesktop.value,
    },
    "duplicate-file": {
      run: idle(session.duplicateFile),
      // The desktop app keeps files on disk, where Save As makes the copy.
      enabled: () => desktop === null && !collab.isCollaborative(),
    },
    "set-cover": {
      run: idle(() => {
        if (first === undefined) return;

        const problem = session.manageFiles(directory, {
          ...directory,
          current: { ...directory.current, cover: first.id },
        });

        if (problem === null) desktop?.chooseCover(directory.current.id, first.id);
      }),
      // Both browser and desktop dashboards show file thumbnails; shared rooms stay without it.
      shown: () =>
        single() && first !== undefined && isVisibleArtboard(first) && !collab.isCollaborative(),
    },
    "next-page": { run: idle(() => turnPage(1)) },
    "previous-page": { run: idle(() => turnPage(-1)) },
    "next-artboard": { run: idle(() => visitArtboard(1)), enabled: () => artboards.length > 0 },
    "previous-artboard": {
      run: idle(() => visitArtboard(-1)),
      enabled: () => artboards.length > 0,
    },
    "cursor-chat": {
      run: idle(() => {
        const stage = main.current?.getBoundingClientRect();

        openCursorChat(
          menu === null || stage === undefined
            ? undefined
            : { x: menu.anchor.x - stage.left, y: menu.anchor.y - stage.top },
        );
      }),
      enabled: () => collab.isCollaborative(),
    },

    "tab-design": openTab("design"),
    "tab-components": openTab("components"),
    "tab-theme": openTab("theme"),
    "collapse-all": { run: collapseTree },
    "hide-interface": { run: () => showInterface(changeInterface(interfaceMode, "hide")) },
    "minimize-interface": { run: () => showInterface(changeInterface(interfaceMode, "minimize")) },
    shortcuts: { run: () => setShortcutsOpen((open) => !open) },

    "zoom-in": { run: () => stepZoom("in") },
    "zoom-out": { run: () => stepZoom("out") },
    "zoom-actual": { run: idle(() => zoom(1 / camera.zoom)) },
    "zoom-fit": { run: idle(() => center("all")) },
    "zoom-selection": { run: idle(() => center(selection.size === 0 ? "all" : selection)) },
    "zoom-centers-selection": setting("zoomCentersSelection"),
    "zoom-number-keys": {
      run: () => numberZoom.update(!numberZoom.value),
      checked: () => numberZoom.value,
    },
    "invert-zoom": {
      run: () => wheel.update({ ...wheel.value, invert: !wheel.value.invert }),
      checked: () => wheel.value.invert,
      enabled: () => wheel.value.zoom,
    },
    "wheel-zoom": {
      run: () => wheel.update({ ...wheel.value, zoom: !wheel.value.zoom }),
      checked: () => wheel.value.zoom,
    },
    "right-click-pan": setting("rightClickPan"),

    "pixel-grid": { run: () => setShowGrid((shown) => !shown), checked: () => showGrid },
    "snap-pixels": { run: () => setSnapPixels((enabled) => !enabled), checked: () => snapPixels },
    "layout-guides": {
      run: idle(() => setShowGuides((shown) => !shown)),
      checked: () => showGuides,
    },
    "multiplayer-cursors": {
      run: () => setCursorsHidden((hidden) => !hidden),
      checked: () => !cursorsHidden,
    },
    "show-comments": { run: idle(toggleComments), checked: () => !commentsHidden },
    "reduce-agent-motion": setting("reduceAgentMotion"),

    "select-all": { run: () => setSelection(navigate(tree, selection, "all")) },
    "select-others": { run: () => setSelection(navigate(tree, selection, "others")) },
    "select-parent": {
      run: () => {
        if (pendingComposer !== null) setPendingComposer(null);
        else if (activeThreadId !== null) setActiveThreadId(null);
        else if (tool !== "Select") clear();
        else setSelection(navigate(tree, selection, "parent"));
      },
    },
    "select-children": {
      run: () => {
        const children = navigate(tree, selection, "children");

        if (children.size > 0) setSelection(children);
      },
      enabled: () => selection.size > 0 && tool === "Select",
    },
    "select-next": visitSibling("next"),
    "select-previous": visitSibling("previous"),
    "clear-selection": { run: clear },
    "deep-selection": {
      run: () => deepSelection.update(!deepSelection.enabled),
      checked: () => deepSelection.enabled,
    },

    undo: { run: () => step(false), enabled: () => past.length > 0 },
    redo: { run: () => step(true), enabled: () => future.length > 0 },
    copy: transferring("copy", chosen),
    "copy-link": {
      run: () => {
        if (selectedId !== undefined) copyLayerLink(selectedId);
      },
      enabled: () => selection.size === 1,
    },
    cut: transferring("cut", chosen),
    paste: {
      run: () => {
        void pasteClipboard();
      },
    },
    "paste-over": transferring("overlay", chosen),
    "paste-replace": transferring("replace", chosen),
    duplicate: { run: duplicate, enabled: chosen },
    "copy-styles": transferring("copyStyles", () => selection.size === 1 && styled()),
    "paste-styles": transferring("pasteStyles", chosen),
    "copy-theme": {
      run: () => {
        void session.copyTheme();
      },
      enabled: () => hasDesignTheme(design),
    },
    "paste-theme": {
      run: () => {
        void session.pasteTheme();
      },
    },
    delete: { run: remove, enabled: chosen },
    rename: { run: renameLayer, enabled: single },
    download: { run: session.download },

    "bring-front": reorder("bring-front"),
    "send-back": reorder("send-back"),
    "move-forward": reorder("move-forward"),
    "move-backward": reorder("move-backward"),
    "toggle-hidden": protect("hidden"),
    "toggle-locked": protect("locked"),
    "unlock-all": protect("locked", true),

    "align-left": align("align-left"),
    "align-center": align("align-center"),
    "align-right": align("align-right"),
    "align-top": align("align-top"),
    "align-middle": align("align-middle"),
    "align-bottom": align("align-bottom"),
    "distribute-horizontal": align("distribute-horizontal"),
    "distribute-vertical": align("distribute-vertical"),

    "frame-selection": { run: idle(() => wrap("frame")), enabled: () => canWrap },
    "make-frame": {
      run: idle(makeFrame),
      enabled: () => canWrap,
      label: () => "Frame selection",
    },
    "wrap-flex": {
      run: idle(() => wrap("flex")),
      enabled: () => canWrap,
      label: () => (canAddLayout ? "Add flex layout" : "Wrap in flex"),
    },
    "remove-flex": { run: idle(removeLayout), enabled: () => canRemoveLayout },
    group: { run: idle(() => wrap("group")), enabled: () => canGroup },
    ungroup: { run: idle(ungroup), enabled: () => canUngroup, shown: () => canUngroup },
    "fit-content": { run: () => resizeSelection("fit"), enabled: chosen },
    "fill-container": { run: () => resizeSelection("fill"), enabled: chosen },
    "toggle-absolute": {
      run: idle(() => {
        const flowing = stacked.some((layer) => layer.pins == null);
        setAbsolute(stacked, flowing ? "absolute" : "flow");
      }),
      enabled: () => stacked.length > 0,
    },
    "clip-content": {
      run: idle(() => session.dispatch({ kind: "change", edits: clippingEdits(members) })),
      enabled: () => clippingEdits(members).size > 0,
    },

    "create-component": {
      run: idle(createComponent),
      enabled: () =>
        single() &&
        (isPlainFrame || (canWrap && first?.kind !== "Frame" && instance === undefined)),
    },
    "use-as-slot": {
      run: idle(() => {
        if (first === undefined || slotOwner === undefined) return;
        const name = nextContentSlotName(design, slotOwner, first.name);
        const error = session.component({ kind: "setContentSlot", id: first.id, name });

        if (error !== undefined) session.reportNotice(error);
      }),
      shown: () => slotOwner !== undefined && first?.contentSlot === undefined,
      enabled: () => slotOwner !== undefined && first?.contentSlot === undefined,
    },
    "stop-using-as-slot": {
      run: idle(() => {
        if (first === undefined || slotOwner === undefined) return;
        const error = session.component({ kind: "setContentSlot", id: first.id, name: null });

        if (error !== undefined) session.reportNotice(error);
      }),
      shown: () => slotOwner !== undefined && first?.contentSlot !== undefined,
      enabled: () => slotOwner !== undefined && first?.contentSlot !== undefined,
    },
    "detach-instance": {
      run: idle(() => {
        if (instance !== undefined) session.component({ kind: "detach", id: instance.id });
      }),
      enabled: () => instance !== undefined,
    },
    "reset-instance": {
      run: idle(() => {
        if (instance !== undefined) session.component({ kind: "reset", id: instance.id });
      }),
      enabled: () =>
        instance !== undefined &&
        (instance.variantProps !== undefined || Object.keys(instance.overrides ?? {}).length > 0),
    },
    "reset-slots": {
      run: idle(() => {
        if (instance === undefined || first === undefined) return;
        const slotLayerId = first === instance ? undefined : first.id;
        session.component({
          kind: "resetContentSlots",
          id: instance.id,
          ...(slotLayerId !== undefined && { slotLayerId }),
        });
      }),
      shown: () =>
        instance !== undefined &&
        first !== undefined &&
        (first === instance || isInstanceContentSlot(first)) &&
        canResetContentSlots(design, instance.id, first === instance ? undefined : first.id),
      enabled: () =>
        instance !== undefined &&
        first !== undefined &&
        (first === instance || isInstanceContentSlot(first)) &&
        canResetContentSlots(design, instance.id, first === instance ? undefined : first.id),
    },
    "swap-paints": { run: swapSelectionPaints, enabled: chosen },
    "edit-gradient": { run: toggleGradient, enabled: () => hasGradient },

    export: {
      run: idle(() => {
        void exportSaved();
      }),
    },
    "export-video": {
      run: idle(() => {
        void startVideo();
      }),
      // The same keys align text right, unless the selection moves.
      enabled: () =>
        !members.some((layer) => layer.kind === "Text") ||
        (first !== undefined && mayAnimate(collectVisibleSubtree(tree, first))),
    },
    "copy-png": {
      run: idle(() => {
        void copyImage();
      }),
      enabled: chosen,
    },
    "copy-tailwind": copying({ format: "tailwind" }, single),
    "copy-react": copying({ format: "react" }, single),
    "copy-css": copying({ format: "css" }, () => selection.size === 1),
    "copy-clone": copying({ format: "clone" }, single),

    "nudge-settings": {
      run: () => {
        flushSync(() => {
          clear();
          setCommentsPanelOpen(false);
        });
        showInterface("full");
        document.querySelector<HTMLInputElement>('input[aria-label="Small nudge"]')?.focus();
      },
    },
  };

  /** Whether a key press may run a command in the current mode. */
  function usable(command: EditorCommand) {
    if (viewer && command.view !== true) return false;

    // Selected text on the page copies as text.
    if (
      (command.id === "copy" || command.id === "cut") &&
      window.getSelection()?.isCollapsed === false
    )
      return false;

    return actions[command.id].enabled?.() !== false;
  }

  const openTreeMenu = useCallback((anchor: Point) => setMenu({ kind: "tree", anchor }), []);

  /** Open the menu for the focused Layers row, the selected layer or the empty canvas. */
  function openMenuFromKeyboard(focused: EventTarget | null) {
    const stage = main.current;

    if (stage === null || hasActiveGesture()) return;
    const row = focused instanceof HTMLElement ? focused.closest<HTMLElement>("[data-row]") : null;
    const rowLayer = sheet.layers.find((layer) => layer.id === row?.dataset.row);

    if (row !== null && rowLayer !== undefined) {
      const box = row.getBoundingClientRect();

      if (!selection.has(rowLayer.id)) select(rowLayer);
      setMenu({ kind: "tree", anchor: { x: box.left + 24, y: box.bottom } });

      return;
    }

    const view = stage.getBoundingClientRect();

    const box =
      selectedId === undefined
        ? undefined
        : stage
            .querySelector('.stage [data-id="' + CSS.escape(selectedId) + '"]')
            ?.getBoundingClientRect();

    setMenu({
      kind: selection.size === 0 ? "canvas" : "layers",
      anchor: {
        x: Math.max(view.left, Math.min(box?.left ?? view.left + view.width / 2, view.right)),
        y: Math.max(view.top, Math.min(box?.top ?? view.top + view.height / 2, view.bottom)),
      },
    });
  }

  // Leaving a field saves it, so read the rows after that.
  const exportLatest = useEffectEvent(() => {
    actions.export.run();
  });

  const shortcut = useEffectEvent((e: KeyboardEvent) => {
    const previous = opacityEntry.current;

    if (!e.repeat) opacityEntry.current = undefined;

    if (
      dashboard ||
      snapshotDialog ||
      figmaImagesDialog ||
      pendingDeleteThreadId !== null ||
      sample !== null ||
      e.defaultPrevented ||
      e.isComposing ||
      e.key === "Process"
    )
      return;

    const key = e.key.toLowerCase();
    const command = e.ctrlKey || e.metaKey;

    if (isEditing(e.target)) {
      if (desktop && command && !e.altKey && ["n", "o", "s"].includes(key)) {
        if (e.target instanceof HTMLElement) e.target.blur();
        desktop.shortcut(e);
      }

      // The Export panel shows this shortcut, so it works from the panel's own fields.
      if (
        e.target instanceof HTMLElement &&
        e.target.closest(".export-section") !== null &&
        matchCommand(e, () => true)?.command.id === "export"
      ) {
        e.preventDefault();
        e.target.blur();
        setTimeout(exportLatest);
      }

      return;
    }

    if (e.target instanceof Element && e.target.closest("dialog.color-popover") !== null) return;

    if (desktop?.shortcut(e) === true) return;

    if (key === "contextmenu" || (key === "f10" && e.shiftKey && !command && !e.altKey)) {
      e.preventDefault();

      if (!e.repeat) openMenuFromKeyboard(e.target);

      return;
    }

    if (key === "escape" && followingId !== null) {
      e.preventDefault();
      setFollowingId(null);

      return;
    }

    if (key === "escape" && !command && !e.altKey && !e.shiftKey && gradientEditing) {
      e.preventDefault();

      if (!e.repeat) toggleGradient();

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

    const match = matchCommand(e, usable, selection.size > 0);

    if (match !== undefined) {
      // Viewers keep the browser's own shortcuts, except the one that leaves the page in Safari.
      if (viewer && !match.available && match.command.id !== "delete") return;
      e.preventDefault();

      if (match.available && (!e.repeat || match.command.repeat === true))
        actions[match.command.id].run();

      return;
    }

    const numeric = numericShortcut(e, numberZoom.value);

    if (numeric !== undefined && (numeric.kind === "zoom" || !viewer)) {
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
      } else if (numeric.target === "actual") actions["zoom-actual"].run();
      else actions[numeric.target === "selection" ? "zoom-selection" : "zoom-fit"].run();

      return;
    }

    if (!viewer && (command || e.altKey)) {
      const edits = textShortcuts(e, members);

      if (edits.size > 0) {
        e.preventDefault();
        session.dispatch({ kind: "change", edits });

        return;
      }
    }

    const arrow = offsets.get(e.key);

    if (e.altKey && (arrow === undefined || command || e.shiftKey)) return;

    if (arrow !== undefined) {
      const amount = e.shiftKey ? nudge.steps.large : nudge.steps.small;
      const delta = { x: arrow.x * amount, y: arrow.y * amount };

      if (viewer || selection.size === 0) {
        if (command) return;
        // The view moves by the same distance with and without Shift, as in Paper.
        setCamera((current) => ({
          ...current,
          x: current.x - arrow.x * panStep,
          y: current.y - arrow.y * panStep,
        }));
      } else {
        const direction = command ? undefined : flowStep(tree, members, arrow);

        if (direction !== undefined) {
          session.dispatch({ kind: "order", ids: selection, direction, flow: true });
          selectionChrome.hideTemporarily();
          e.preventDefault();

          return;
        }

        // The saved pixels of a Stretch layer can be older than its place on screen.
        const measures =
          command ||
          members.some(({ pins }) => pins?.horizontal === "scale" || pins?.vertical === "scale");

        const scene = measures ? indexScene(sheet, main.current ?? undefined) : tree;
        const edits = arrowEdits(scene, members, command ? "resize" : "move", delta);

        if (edits.size > 0) {
          const burst = (command ? "resize " : "nudge ") + JSON.stringify([...edits.keys()]);
          session.dispatch({ kind: "change", edits }, { merge: burst });

          if (!command) selectionChrome.hideTemporarily();
        }
      }

      e.preventDefault();

      return;
    }

    // With text selected the same keys strike it through.
    if (command && key === "s") {
      session.download();
      e.preventDefault();
    }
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

    // Linux pastes the last selected text after a middle click, also at the end of a pan.
    function endMiddleClick(event: MouseEvent) {
      if (event.button === 1 && !isEditing(event.target)) event.preventDefault();
    }

    window.addEventListener("mouseup", endMiddleClick);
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
      window.removeEventListener("mouseup", endMiddleClick);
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

  function focusLayer(id: LayerId) {
    const current = session.get().design;
    const owner = current.pages.find((item) => item.layers.some((node) => node.id === id));

    if (owner && owner.id !== current.activePageId) {
      if (viewer) flushSync(() => session.viewPage(owner.id));
      else flushSync(() => session.pageCommand({ kind: "select", id: owner.id }));
    }

    const node = session.get().sheet.layers.find((item) => item.id === id);

    if (node) jump(node);
  }

  const zoomMenu = (
    <ZoomMenuButton
      expanded={menu?.kind === "zoom"}
      open={(anchor) => setMenu({ kind: "zoom", anchor })}
    />
  );

  return (
    <ColorPanelProvider
      selectionKey={colorSelectionKey}
      onStartSample={beginColorSample}
      onStep={step}
      sampling={sample !== null}
      readOnly={viewer}
    >
      {dashboard && (
        <Dashboard
          readOnly={viewer}
          directory={directory}
          design={design}
          warning={autosave === "ready" ? null : message}
          close={() => setDashboard(false)}
          coverChosen={desktop?.chooseCover}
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
      <CollabNotices
        inDesktop={desktop !== null}
        onOpenInvite={setPendingInvite}
        onLeaveRoom={leaveActiveRoom}
      />
      <header>
        {desktop ? <DesktopMenu desktop={desktop} design={design} /> : null}
        <MainMenuButton
          compact={desktop !== null}
          expanded={menu?.kind === "main"}
          open={(anchor) => setMenu({ kind: "main", anchor })}
        />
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
        {interfaceMode === "minimal" ? (
          <PageSwitcher design={design} readOnly={viewer} change={changePage} />
        ) : null}
        <output
          className="status"
          data-autosave={
            collabState.storageWarning !== null ||
            collabState.heldWarning !== null ||
            collabState.unsyncedBackup !== null
              ? "failed"
              : autosave
          }
        >
          {desktop
            ? message ||
              (commentsState.notice ??
                (collabState.status !== "local"
                  ? (collabState.storageWarning ??
                    collabState.heldWarning ??
                    collabState.unsyncedBackup?.reason ??
                    "")
                  : desktop.dirty
                    ? "Unsaved changes"
                    : desktop.path
                      ? "Saved"
                      : "Local document"))
            : message !== ""
              ? message
              : (commentsState.notice ??
                collabState.storageWarning ??
                collabState.heldWarning ??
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
              (file.type.startsWith("image/") ||
                /\.(?:png|webp|jpe?g|gif|svg|heic|heif)$/i.test(file.name))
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
            <ArtworkBar
              key={"artwork:" + directory.current.id}
              ref={generator}
              stage={main}
              sheet={sheet}
              members={members}
              index={fillIndex}
              target={imageTarget}
              fresh={fresh}
              onPlaceholders={setArtworkPlaceholders}
              offline={(format) => offline.current?.open(format)}
              focus={(ids) => {
                selectPasted(ids);
                // The bar floats above the bottom edge and covers everything below its top.
                const bar = main.current?.querySelector(".art-bar")?.getBoundingClientRect();
                const stage = main.current?.getBoundingClientRect();
                center(new Set(ids), bar && stage ? stage.bottom - bar.top : 0);
              }}
            />
            <GeneratePanel
              ref={offline}
              key={directory.current.id}
              fresh={fresh}
              target={imageTarget}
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
      {pageFonts.missing.length > 0 || browserFonts.missing.length > 0 ? (
        <div className="font-notices">
          <output>
            Missing font · {[...pageFonts.missing, ...browserFonts.missing].join(", ")}.
            {pageFonts.disabled ? " Google Fonts disabled in preferences." : " Using fallback."}
            {browserFonts.problem === undefined ? null : " " + browserFonts.problem}
          </output>
          {pageFonts.missing.length > 0 ? (
            <button type="button" onClick={pageFonts.retry}>
              Retry
            </button>
          ) : null}
          {browserFonts.missing.length > 0 && browserFonts.reload !== undefined ? (
            <button
              type="button"
              onClick={() => {
                void browserFonts.reload?.();
              }}
            >
              Reload fonts
            </button>
          ) : null}
        </div>
      ) : null}
      <LeftPanel
        tab={leftTab}
        choose={setLeftTab}
        resize={{
          width: effectiveSidebarWidth,
          min: MIN_SIDEBAR_WIDTH,
          max: sidebarMaxWidth,
          onPreview: setDraftSidebarWidth,
          onCommit: (width) => {
            panelSizes.change((current) => ({ ...current, sidebarWidth: width }));
          },
          onReset: () => {
            panelSizes.change((current) => ({ ...current, sidebarWidth: null }));
          },
        }}
        components={
          <ComponentsPanel
            design={design}
            scene={tree}
            target={inspected}
            editable={first !== undefined}
            readOnly={viewer}
            open={leftTab === "components" && interfaceMode === "full"}
            camera={camera}
            stage={main}
            snapPixels={snapPixels}
            focusLayer={focusLayer}
            selectLayer={(id) => setSelection(new Set([id]))}
            onDropPreview={setComponentDrop}
          />
        }
        theme={
          <ThemePanel
            design={design}
            scene={tree}
            target={inspected}
            editable={first !== undefined}
            googleFontsEnabled={googleFonts.enabled}
            visible={leftTab === "theme" && interfaceMode === "full" && !dashboard}
            readOnly={viewer}
          />
        }
        design={
          <>
            <Pages
              design={design}
              readOnly={viewer}
              onCopyLink={copyPageLink}
              canCopyTheme={hasDesignTheme(design)}
              onCopyTheme={() => {
                void session.copyTheme();
              }}
              onPasteTheme={() => {
                void session.pasteTheme();
              }}
              change={changePage}
              resize={{
                height: panelSizes.value.pageListHeight,
                onCommit: (height) => {
                  panelSizes.change((current) => ({ ...current, pageListHeight: height }));
                },
                onReset: () => {
                  panelSizes.change((current) => ({ ...current, pageListHeight: null }));
                },
              }}
            />
            <div className="layers-bar">
              <h2>
                <Stack />
                Layers <span>{sheet.layers.length}</span>
              </h2>
              <ArtboardNavigator
                key={page}
                artboards={artboards}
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
                design={design}
                key={design.activePageId}
                folded={folded}
                toggleFold={toggleFold}
                openFolds={openFolds}
                scene={tree}
                selected={marked ?? selection}
                marqueeActive={marked !== null}
                select={selectRow}
                reparent={reparent}
                renamingId={renamingId}
                startRename={startRename}
                typeName={typeName}
                stopRename={stopRename}
                openMenu={openTreeMenu}
              />
            )}
          </>
        }
      />
      <main
        ref={main}
        data-viewer-mode={viewer ? "true" : undefined}
        data-comment-tool={tool === "Comment" ? "true" : undefined}
        data-cursors-hidden={cursorsHidden ? "true" : undefined}
        data-sampling={sample === null ? undefined : true}
        data-interface={
          interfaceMode === "full" || interfaceMode === "minimal" ? interfaceMode : "hidden"
        }
        data-panel={
          selection.size > 0 || tool === "Frame" || commentsPanelOpen ? "true" : undefined
        }
      >
        <Canvas
          readOnly={viewer}
          lastText={lastText}
          previewSelection={previewSelection}
          panelPreview={panelPreview}
          pageFill={activePage(design).fill}
          working={activity?.file === activeFile ? activity.boards : undefined}
          placeholders={canvasPlaceholders}
          dropImages={addImages}
          cssHost={cssHost}
          fillIndex={fillIndex}
          gradientEditing={!viewer && gradientEditing && sample === null}
          commitCopies={commitCopies}
          componentDrop={viewer ? null : componentDrop}
          key={design.activePageId}
          resizeSelection={resizeSelection}
          rightClickPan={navigationPreferences.value.rightClickPan}
          openMenu={(kind, anchor, under) => setMenu({ kind, anchor, under })}
          design={design}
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
        <CommentOverlay
          design={design}
          sheet={sheet}
          camera={camera}
          stage={main.current}
          commentsState={commentsState}
          commentsHidden={commentsHidden}
          showResolved={commentFilters.showResolved}
          activeThreadId={activeThreadId}
          openMenuThreadId={commentMenu?.threadId ?? null}
          suppressPopoverEscape={commentMenu !== null || pendingDeleteThreadId !== null}
          pendingComposer={pendingComposer}
          resolvedToast={resolvedToast}
          onSelectThread={(threadId) => openCommentThread(threadId)}
          onOpenThreadMenu={handleOpenCommentMenu}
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
                onClick={() => stepZoom("out")}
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
              {zoomMenu}
              <button
                type="button"
                title="Zoom in"
                aria-label="Zoom in"
                onClick={() => stepZoom("in")}
              >
                <Plus />
              </button>
              <button
                type="button"
                title="Zoom to fit (Shift+1)"
                aria-label="Zoom to fit"
                onClick={() => center("all")}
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
              <button title="Zoom out" aria-label="Zoom out" onClick={() => stepZoom("out")}>
                <Minus />
              </button>
              <button
                title="Actual size"
                aria-label="Actual size"
                onClick={() => zoom(1 / camera.zoom)}
              >
                {Math.round(camera.zoom * 100)}%
              </button>
              {zoomMenu}
              <button title="Zoom in" aria-label="Zoom in" onClick={() => stepZoom("in")}>
                <Plus />
              </button>
              <button
                title="Zoom to fit (Shift+1)"
                aria-label="Zoom to fit"
                onClick={() => center("all")}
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
                  title="Pixel grid (Shift + ')"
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
            <Toolbar
              tool={temporaryNavigation === "pan" ? "Hand" : tool}
              choose={(next) => {
                setShaderMenuOpen(false);
                selectTool(next);
              }}
              shadersOpen={shaderMenuOpen}
              onToggleShaders={() => setShaderMenuOpen((open) => !open)}
            />
          </>
        )}
      </main>
      {sample === null ? null : (
        <Eyedropper request={sample} sheet={sheet} dismiss={() => setSample(null)} />
      )}
      {commentsPanelOpen ? (
        <CommentPanel
          design={design}
          activeScene={tree}
          threads={commentsState.threads}
          filters={commentFilters}
          commentsHidden={commentsHidden}
          activeThreadId={activeThreadId}
          openMenuThreadId={commentMenu?.threadId ?? null}
          selfAuthorId={commentsState.selfAuthorId}
          role={commentsState.role}
          canComment={commentsState.canComment}
          readState={commentsState.readState}
          onChangeFilters={setCommentFilters}
          onToggleHidden={() => setCommentsHidden((hidden) => !hidden)}
          onSelectThread={(threadId) => openCommentThread(threadId)}
          onSetThreadStatus={handleSetThreadStatus}
          onOpenThreadMenu={handleOpenCommentMenu}
          onClose={() => setCommentsPanelOpen(false)}
        />
      ) : !viewer && tool === "Frame" ? (
        <ArtboardPresets create={addArtboard} cancel={() => selectTool("Select")} />
      ) : (
        <DesktopFonts value={desktop?.families ?? browserFonts.families}>
          <ReloadLocalFonts value={desktop !== null ? desktop.refreshFonts : browserFonts.reload}>
            <AxisPreviewsShown value={interfaceMode === "full" || interfaceMode === "minimal"}>
              <Inspector
                readOnly={viewer}
                focusLayer={focusLayer}
                selectLayers={(ids) => setSelection(new Set(ids))}
                design={design}
                cssHostRef={setCssHost}
                paintMode={{
                  active: gradientEditing,
                  toggle: toggleGradient,
                  index: fillIndex,
                  ...(fillName !== undefined && { id: fillName }),
                  ids: fillNames,
                  onMoveFill: noteFillMove,
                  select: focusPaint,
                }}
                guides={{ shown: showGuides, setShown: setShowGuides }}
                stage={main}
                resizeSelection={resizeSelection}
                sample={beginSample}
                styles={(action) => {
                  void transfer(action);
                }}
                swap={swapSelectionPaints}
                exportControls={{
                  ...exportSettings,
                  onExport: exportSelection,
                  onExportSaved: exportSavedRowsSelection,
                  savedFiles: savedRows.length,
                  selectedArtboards: selectedRoots.filter(
                    (layer) =>
                      layer.parent === null && layer.kind === "Frame" && layer.group !== true,
                  ).length,
                  onExportVideo: exportVideoSelection,
                  saved:
                    exportTargets.length === 1 && exportTargets[0] !== undefined
                      ? exportMemory.find(exportTargets[0].id)
                      : undefined,
                  save: (settings) =>
                    exportMemory.save(
                      exportTargets.map((layer) => layer.id),
                      settings,
                    ),
                  request: exportRequest,
                  answer: () => setExportRequest(null),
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
                addsFlex={canAddLayout}
                removeLayout={canRemoveLayout ? removeLayout : undefined}
                group={canGroup ? () => wrap("group") : undefined}
                ungroup={canUngroup ? ungroup : undefined}
                setAbsolute={setAbsolute}
                setSizing={setSizing}
                setSize={setSize}
                previewSize={previewSize}
                scene={tree}
                layers={members}
                selection={selection}
                duplicate={duplicate}
                remove={remove}
              />
            </AxisPreviewsShown>
          </ReloadLocalFonts>
        </DesktopFonts>
      )}
      {shortcutsOpen ? <ShortcutPanel close={() => setShortcutsOpen(false)} /> : null}
      {menu === null ? null : (
        <EditorMenus
          menu={menu}
          actions={actions}
          viewer={viewer}
          desktop={desktop !== null}
          instance={instance !== undefined}
          count={selection.size}
          nested={first !== undefined && first.parent !== null}
          choose={(id) => {
            setSelection(new Set([id]));
            choose("Select");
          }}
          pngDetail={sizeLabel(scale)}
          close={() => setMenu(null)}
        />
      )}
      {(() => {
        if (commentMenu === null) return null;
        const thread = commentsState.threads.find((item) => item.id === commentMenu.threadId);

        if (thread === undefined) return null;

        const canDelete = canDeleteCommentThread(
          thread,
          commentsState.selfAuthorId,
          commentsState.role,
          commentsState.canComment,
          commentsState.commentIdentity,
        );

        const groups: readonly (readonly MenuItem[])[] = [
          [
            {
              id: "mark-unread",
              label: "Mark as unread",
              run: () => handleMarkThreadUnread(thread.id),
            },
            {
              id: "copy-link",
              label: "Copy link",
              run: () => handleCopyCommentLink(thread.id),
            },
          ],
          ...(canDelete
            ? [
                [
                  {
                    id: "delete-comment",
                    label: "Delete comment",
                    danger: true,
                    run: () => setPendingDeleteThreadId(thread.id),
                  },
                ],
              ]
            : []),
        ];

        return (
          <Menu
            label="Comment thread actions"
            groups={groups}
            anchor={commentMenu.anchor}
            close={() => setCommentMenu(null)}
            passKey={() => false}
          />
        );
      })()}
      {(() => {
        if (pendingDeleteThreadId === null) return null;
        const thread = commentsState.threads.find((item) => item.id === pendingDeleteThreadId);

        if (thread === undefined) return null;

        return (
          <CommentDeleteDialog
            thread={thread}
            isCollaborative={commentsState.isCollaborative}
            onCancel={() => setPendingDeleteThreadId(null)}
            onConfirm={() => handleConfirmDeleteThread(thread.id)}
          />
        );
      })()}
    </ColorPanelProvider>
  );
}

function App() {
  const [handoffUrl, setHandoffUrl] = useState<string | null>(() => {
    const decision = resolveDesktopHandoff({
      hash: window.location.hash,
      search: window.location.search,
      isDesktop: desktopKey !== undefined,
      openLinksInDesktop: isOpenLinksInDesktopEnabled(),
    });

    return decision.kind === "handoff" ? decision.desktopUrl : null;
  });

  if (handoffUrl !== null) {
    return (
      <DesktopHandoffView desktopUrl={handoffUrl} onContinueHere={() => setHandoffUrl(null)} />
    );
  }

  return <Editor />;
}

const root = document.getElementById("root");

if (root !== null) createRoot(root).render(<App />);
