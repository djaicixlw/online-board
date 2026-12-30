import {
  CaptureUpdateAction,
  Excalidraw,
  MainMenu,
  WelcomeScreen,
  reconcileElements as excalidrawReconcileElements,
  restoreElements,
} from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BINDABLE_TRANSPARENT_BG,
  BoardCollabClient,
  compressImageFile,
  dataUrlToBlob,
  ensureBindableElements,
  getOrCreateClientId,
  ImageDownloadManager,
  isFileUploaded,
  loadSavedNickname,
  markFileUploaded,
  MAX_EXCALIDRAW_FILE_BYTES,
  mergeSceneElements,
  parseExcalidrawDocument,
  pickCollaboratorColor,
  protectImagesFromEraser,
  sanitizeNickname,
  saveNickname,
  serializeExcalidrawDocument,
  uploadBoardFile,
  type CollaboratorInfo,
  type ConnectionStatus,
  type CursorToolKind,
  type ExcalidrawElementLike,
  type InterpolatedCursor,
  type PointerKind,
  type ReconcileElementsFn,
  type ViewportSyncMessage,
} from "../collab/index.js";
import { PoleLogo } from "../components/PoleLogo.js";
import { RU_LOCALE_CODE, RU_STRINGS } from "../i18n/ru.js";
import {
  isExcalidrawUiTarget,
  normalizePointerKind,
  shouldSuppressTouchOrPalmDrawing,
} from "../input/pen-guard.js";
import {
  loadCanvasPattern,
  loadUiTheme,
  saveCanvasPattern,
  saveUiTheme,
  type BoardUiTheme,
  type CanvasPattern,
} from "./canvas-pattern.js";
import { BOARD_STROKE_COLORS, registerUnifiedBoardActions } from "./custom-actions.js";
import {
  buildErasableIndex,
  commitErasedElements,
  expandRelatedEraseIds,
  findHitElementsAlongSegment,
  renderEraserOverlay,
  type ErasableItem,
  type EraserTrailPoint,
} from "./fast-eraser.js";
import { extractSelectedElementsForPreset } from "../library/builders.js";
import { PdfImportModal } from "./PdfImportModal.js";
import { RemoteOverlays } from "./RemoteOverlays.js";

const StemLibraryDrawer = lazy(() => import("../library/StemLibraryDrawer.js"));
import {
  computePdfPagePlacements,
  PDF_PAGE_GAP_PX,
  PDF_PAGE_WORLD_WIDTH,
  type PdfLayoutMode,
  type RenderedPdfPage,
} from "../pdf/pdf-import.js";

interface ExcalidrawImperativeAPILike {
  updateScene: (sceneData: {
    elements?: readonly ExcalidrawElementLike[];
    appState?: Record<string, unknown>;
    collaborators?: Map<string, Record<string, unknown>>;
    captureUpdate?: unknown;
  }) => void;
  getSceneElementsIncludingDeleted: () => readonly ExcalidrawElementLike[];
  getAppState: () => Record<string, unknown>;
  getFiles?: () => Record<
    string,
    { id: string; dataURL: string; mimeType: string; created: number }
  >;
  addFiles?: (
    files: Array<{ id: string; dataURL: string; mimeType: string; created: number }>,
  ) => void;
  registerAction?: (action: Record<string, unknown>) => void;
}

const TEACHER_TOKEN_STORAGE_KEY = "board.teacherToken";
const PEN_PALM_GUARD_WINDOW_MS = 450;
const STALE_TOUCH_POINTER_MS = 8000;
const CURSOR_EXPIRY_POLL_MS = 5000;

const wrappedReconcile: ReconcileElementsFn = (localElements, remoteElements, localAppState) => {
  const safeRemote = ensureBindableElements(
    restoreElements(remoteElements as unknown as Parameters<typeof restoreElements>[0], null),
  ).elements;
  let reconciled: ExcalidrawElementLike[];
  if (typeof excalidrawReconcileElements === "function") {
    try {
      const fn = excalidrawReconcileElements as unknown as (
        local: readonly ExcalidrawElementLike[],
        remote: readonly ExcalidrawElementLike[],
        appState: Record<string, unknown>,
      ) => ExcalidrawElementLike[];
      const res = fn(localElements, safeRemote, localAppState);
      if (Array.isArray(res) && res.length >= Math.max(localElements.length, safeRemote.length)) {
        reconciled = res;
      } else {
        reconciled = mergeSceneElements(localElements, safeRemote, localAppState);
      }
    } catch {
      reconciled = mergeSceneElements(localElements, safeRemote, localAppState);
    }
  } else {
    reconciled = mergeSceneElements(localElements, safeRemote, localAppState);
  }

  // T5 Part B: Preserve local in-progress text editing element against remote overwrites
  const editing = localAppState?.editingTextElement as
    (ExcalidrawElementLike & { text?: string; originalText?: string }) | null | undefined;
  if (editing && editing.id) {
    const localEditing = (localElements.find((el) => el.id === editing.id) || editing) as
      (ExcalidrawElementLike & { text?: string; originalText?: string }) | undefined;
    reconciled = reconciled.map((el) => {
      if (el.id === editing.id) {
        if (el === localEditing) {
          return el;
        }
        return {
          ...el,
          ...localEditing,
          text: editing.text ?? localEditing?.text ?? (el as { text?: string }).text ?? "",
          originalText:
            editing.originalText ??
            localEditing?.originalText ??
            (el as { originalText?: string }).originalText ??
            "",
          version: Math.max(el.version, localEditing?.version ?? 0, editing.version ?? 0),
        };
      }
      return el;
    });
  }

  return reconciled;
};

export default function BoardView({ boardId }: { boardId: string }) {
  const [savedNick, setSavedNick] = useState<string | null>(() => loadSavedNickname());
  const initialNickRef = useRef<string | null>(savedNick);
  const [isNickDialogOpen, setIsNickDialogOpen] = useState<boolean>(
    () => loadSavedNickname() === null,
  );
  const [nickDraft, setNickDraft] = useState<string>(() => loadSavedNickname() ?? "");
  const [nickError, setNickError] = useState<string | null>(null);

  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>("idle");
  const [collaborators, setCollaborators] = useState<CollaboratorInfo[]>([]);
  const [remoteCursors, setRemoteCursors] = useState<InterpolatedCursor[]>([]);
  const [sceneElementCount, setSceneElementCount] = useState<number>(0);
  // Auto pen mode: starts off (`false`) so finger drawing works by default, automatically activates
  // on the first stylus (`pointerType === "pen"`) contact, and remains manually toggleable (T2.5b section B.10).
  const [penMode, setPenMode] = useState<boolean>(false);
  const [persistentBoardError, setPersistentBoardError] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);

  // T5.1: Follow Mode & off-screen indicators
  const [isLeading, setIsLeading] = useState<boolean>(false);
  const isLeadingRef = useRef<boolean>(false);
  isLeadingRef.current = isLeading;

  const [followingLeader, setFollowingLeader] = useState<{ leaderId: string; nick: string } | null>(
    null,
  );
  const followingLeaderRef = useRef<{ leaderId: string; nick: string } | null>(null);
  followingLeaderRef.current = followingLeader;
  const [isDetached, setIsDetached] = useState<boolean>(false);
  const isDetachedRef = useRef<boolean>(false);
  isDetachedRef.current = isDetached;

  const [viewport, setViewport] = useState<{ scrollX: number; scrollY: number; zoom: number }>({
    scrollX: 0,
    scrollY: 0,
    zoom: 1,
  });
  const [containerSize, setContainerSize] = useState<{ width: number; height: number }>({
    width: typeof window !== "undefined" ? window.innerWidth : 1200,
    height: typeof window !== "undefined" ? Math.max(200, window.innerHeight - 44) : 756,
  });

  const [isCollabDropdownOpen, setIsCollabDropdownOpen] = useState<boolean>(false);
  const [collabMenuPos, setCollabMenuPos] = useState<{ top: number; left: number } | null>(null);
  const collabButtonRef = useRef<HTMLButtonElement | null>(null);
  const collabMenuRef = useRef<HTMLDivElement | null>(null);
  const [isHelpOpen, setIsHelpOpen] = useState<boolean>(false);
  const [isLibraryOpen, setIsLibraryOpen] = useState<boolean>(false);
  const libraryInsertCascadeRef = useRef<{
    count: number;
    scrollX: number;
    scrollY: number;
    zoom: number;
  }>({
    count: 0,
    scrollX: 0,
    scrollY: 0,
    zoom: 1,
  });
  const [isTeacher, setIsTeacher] = useState<boolean>(false);
  const [boardTheme, setBoardTheme] = useState<BoardUiTheme>(() => loadUiTheme());

  const handleToggleTheme = useCallback(() => {
    setBoardTheme((prev) => {
      const next: BoardUiTheme = prev === "dark" ? "light" : "dark";
      saveUiTheme(next);
      return next;
    });
  }, []);
  const [canvasPattern, setCanvasPattern] = useState<CanvasPattern>(() => loadCanvasPattern());
  const [pendingPdfFile, setPendingPdfFile] = useState<File | null>(null);

  useEffect(() => {
    const prevTitle = document.title;
    document.title = RU_STRINGS.boardPageTitle;
    return () => {
      document.title = prevTitle;
    };
  }, []);

  const handleSelectCanvasPattern = useCallback((next: CanvasPattern) => {
    setCanvasPattern(next);
    saveCanvasPattern(next);
    excalidrawApiRef.current?.updateScene({
      appState: { viewBackgroundColor: "transparent" },
    });
  }, []);
  const boardIdRef = useRef<string>(boardId);
  boardIdRef.current = boardId;
  const previousEditingTextIdRef = useRef<string | null>(null);
  const activeTouchPointersRef = useRef<Map<number, number>>(new Map());
  const lastPenContactAtRef = useRef<number>(0);
  const hadLaserCollaboratorsRef = useRef<boolean>(false);
  const hasRemoteCursorsRef = useRef<boolean>(false);
  const hasRemoteCursors = remoteCursors.length > 0;
  hasRemoteCursorsRef.current = hasRemoteCursors;
  const visualGridRef = useRef<HTMLDivElement | null>(null);
  const lastGridStyleRef = useRef<{ scrollX: number; scrollY: number; zoom: number } | null>(null);
  const eraserCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const isSpacePressedRef = useRef<boolean>(false);
  const eraserStateRef = useRef<{
    active: boolean;
    pointerId: number | null;
    index: ErasableItem[];
    indexById: Map<string, ErasableItem>;
    pendingIds: Set<string>;
    lastWorldX: number;
    lastWorldY: number;
    trail: EraserTrailPoint[];
    rafId: number;
    cleanupListeners: (() => void) | null;
  }>({
    active: false,
    pointerId: null,
    index: [],
    indexById: new Map(),
    pendingIds: new Set(),
    lastWorldX: 0,
    lastWorldY: 0,
    trail: [],
    rafId: 0,
    cleanupListeners: null,
  });
  const cursorRafIdRef = useRef<number>(0);
  const cursorRafPrevTimeRef = useRef<number>(0);
  const cursorExpiryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastProcessedFilesRef = useRef<unknown>(null);
  const lastCountedElementsRef = useRef<unknown>(null);
  const lastViewportBroadcastRef = useRef<number>(0);
  const lastBroadcastViewportRef = useRef<{
    scrollX: number;
    scrollY: number;
    zoom: number;
  } | null>(null);
  const lastFollowerTargetRef = useRef<{
    scrollX: number;
    scrollY: number;
    zoom: number;
  } | null>(null);
  const isApplyingFollowerSyncRef = useRef<boolean>(false);
  const followerSyncTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const excalidrawApiRef = useRef<ExcalidrawImperativeAPILike | null>(null);
  const latestElementsRef = useRef<readonly ExcalidrawElementLike[]>([]);
  const latestAppStateRef = useRef<Record<string, unknown>>({
    exportEmbedScene: true,
    penMode: false,
    penDetected: false,
    viewBackgroundColor: "transparent",
    scrollX: 0,
    scrollY: 0,
    zoom: { value: 1 },
  });
  const collabClientRef = useRef<BoardCollabClient | null>(null);
  const downloadManagerRef = useRef<ImageDownloadManager | null>(null);
  const activePointerKindRef = useRef<PointerKind>("mouse");
  const isApplyingRemoteRef = useRef<boolean>(false);
  const applyRemoteSeqRef = useRef<number>(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);

  const syncViewportState = useCallback(
    (nextScrollX: number, nextScrollY: number, nextZoom: number) => {
      // Update visual grid directly in DOM only when camera actually changed (zero DOM writes while drawing/erasing)
      const gridEl = visualGridRef.current;
      const prevGrid = lastGridStyleRef.current;
      if (
        gridEl &&
        (!prevGrid ||
          Math.abs(prevGrid.scrollX - nextScrollX) > 0.01 ||
          Math.abs(prevGrid.scrollY - nextScrollY) > 0.01 ||
          Math.abs(prevGrid.zoom - nextZoom) > 0.0001)
      ) {
        lastGridStyleRef.current = { scrollX: nextScrollX, scrollY: nextScrollY, zoom: nextZoom };
        const cell = 20 * nextZoom;
        const posX = (((nextScrollX * nextZoom) % cell) + cell) % cell;
        const posY = (((nextScrollY * nextZoom) % cell) + cell) % cell;
        gridEl.style.backgroundPosition = `${posX.toFixed(2)}px ${posY.toFixed(2)}px`;
        gridEl.style.backgroundSize = `${cell.toFixed(2)}px ${cell.toFixed(2)}px`;
      }

      if (!hasRemoteCursorsRef.current) {
        return;
      }

      setViewport((prev) => {
        if (
          Math.abs(prev.scrollX - nextScrollX) < 0.01 &&
          Math.abs(prev.scrollY - nextScrollY) < 0.01 &&
          Math.abs(prev.zoom - nextZoom) < 0.0001
        ) {
          return prev;
        }
        return { scrollX: nextScrollX, scrollY: nextScrollY, zoom: nextZoom };
      });
    },
    [],
  );

  // Sync React viewport state once when remote cursors appear so overlays immediately align with current camera
  useEffect(() => {
    if (hasRemoteCursors) {
      const appState = excalidrawApiRef.current?.getAppState?.() ?? latestAppStateRef.current;
      const sX = typeof appState.scrollX === "number" ? appState.scrollX : 0;
      const sY = typeof appState.scrollY === "number" ? appState.scrollY : 0;
      const zObj = appState.zoom as { value?: number } | undefined;
      const zVal = zObj && typeof zObj.value === "number" && zObj.value > 0 ? zObj.value : 1;
      setViewport((prev) =>
        Math.abs(prev.scrollX - sX) < 0.01 &&
        Math.abs(prev.scrollY - sY) < 0.01 &&
        Math.abs(prev.zoom - zVal) < 0.0001
          ? prev
          : { scrollX: sX, scrollY: sY, zoom: zVal },
      );
    }
  }, [hasRemoteCursors]);

  const updateContainerSize = useCallback(() => {
    const container = document.querySelector(".board-canvas-container");
    if (container) {
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || Math.max(200, window.innerHeight - 44);
      setContainerSize((prev) =>
        prev.width === w && prev.height === h ? prev : { width: w, height: h },
      );
    }
  }, []);

  useEffect(() => {
    updateContainerSize();
    window.addEventListener("resize", updateContainerSize);
    return () => window.removeEventListener("resize", updateContainerSize);
  }, [updateContainerSize]);

  // Verify whether current browser holds a valid teacher session token
  useEffect(() => {
    let cancelled = false;
    let token: string | null = null;
    try {
      token = window.localStorage.getItem(TEACHER_TOKEN_STORAGE_KEY);
    } catch {
      token = null;
    }
    if (!token) {
      setIsTeacher(false);
      return;
    }
    fetch("/api/me", {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => {
        if (!cancelled) {
          setIsTeacher(res.ok);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setIsTeacher(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Forward remote laser pointer updates into Excalidraw's built-in LaserTrails renderer
  useEffect(() => {
    const api = excalidrawApiRef.current;
    if (!api) {
      return;
    }
    const laserPeers = remoteCursors.filter((cursor) => cursor.tool === "laser");
    if (laserPeers.length === 0 && !hadLaserCollaboratorsRef.current) {
      return;
    }
    const collabMap = new Map<string, Record<string, unknown>>();
    for (const peer of laserPeers) {
      collabMap.set(peer.clientId, {
        pointer: {
          x: peer.x,
          y: peer.y,
          tool: "laser",
          laserColor: peer.color,
        },
        button: peer.button,
        username: peer.nick,
        color: {
          background: peer.color,
          stroke: "#ffffff",
        },
      });
    }
    hadLaserCollaboratorsRef.current = laserPeers.length > 0;
    api.updateScene({
      collaborators: collabMap,
      ...(CaptureUpdateAction && "NEVER" in CaptureUpdateAction
        ? { captureUpdate: (CaptureUpdateAction as { NEVER: unknown }).NEVER }
        : {}),
    });
  }, [remoteCursors]);

  const handleJumpToUser = useCallback(
    (targetX: number, targetY: number) => {
      const container = document.querySelector(".board-canvas-container");
      const rect = container?.getBoundingClientRect();
      const width = rect?.width ?? window.innerWidth;
      const height = rect?.height ?? window.innerHeight;
      const appState = excalidrawApiRef.current?.getAppState?.() ?? latestAppStateRef.current;
      const zoomObj = appState.zoom as { value?: number } | undefined;
      const curZoom =
        zoomObj && typeof zoomObj.value === "number" && zoomObj.value > 0 ? zoomObj.value : 1;

      const newScrollX = width / 2 / curZoom - targetX;
      const newScrollY = height / 2 / curZoom - targetY;

      excalidrawApiRef.current?.updateScene({
        appState: {
          scrollX: newScrollX,
          scrollY: newScrollY,
        },
      });
      latestAppStateRef.current = {
        ...latestAppStateRef.current,
        scrollX: newScrollX,
        scrollY: newScrollY,
      };
      syncViewportState(newScrollX, newScrollY, curZoom);
    },
    [syncViewportState],
  );

  const handleRemoteViewportSync = useCallback(
    (msg: ViewportSyncMessage) => {
      if (isLeadingRef.current) {
        return;
      }
      if (msg.active && msg.leader_id && msg.nick) {
        const leaderId = msg.leader_id;
        const leaderNick = msg.nick;
        setFollowingLeader((prev) => {
          if (!prev || prev.leaderId !== leaderId) {
            setIsDetached(false);
            return { leaderId, nick: leaderNick };
          }
          return prev;
        });

        if (!isDetachedRef.current) {
          const container = document.querySelector(".board-canvas-container");
          const rect = container?.getBoundingClientRect();
          const width = rect?.width ?? window.innerWidth;
          const height = rect?.height ?? Math.max(200, window.innerHeight - 44);

          let nextZoom = typeof msg.zoom === "number" && msg.zoom > 0 ? msg.zoom : 1;
          let nextScrollX = typeof msg.scrollX === "number" ? msg.scrollX : 0;
          let nextScrollY = typeof msg.scrollY === "number" ? msg.scrollY : 0;

          if (
            typeof msg.visibleWidth === "number" &&
            msg.visibleWidth > 0 &&
            typeof msg.visibleHeight === "number" &&
            msg.visibleHeight > 0 &&
            typeof msg.centerX === "number" &&
            typeof msg.centerY === "number"
          ) {
            // Fit the leader's visible world region cleanly inside any screen size/aspect ratio (e.g. 27" -> 11" tablet)
            const fitZoom = Math.min(width / msg.visibleWidth, height / msg.visibleHeight);
            nextZoom = Math.max(0.1, Math.min(10, fitZoom));
            nextScrollX = width / (2 * nextZoom) - msg.centerX;
            nextScrollY = height / (2 * nextZoom) - msg.centerY;
          } else if (typeof msg.centerX === "number" && typeof msg.centerY === "number") {
            nextScrollX = width / (2 * nextZoom) - msg.centerX;
            nextScrollY = height / (2 * nextZoom) - msg.centerY;
          }

          lastFollowerTargetRef.current = {
            scrollX: nextScrollX,
            scrollY: nextScrollY,
            zoom: nextZoom,
          };
          isApplyingFollowerSyncRef.current = true;
          if (followerSyncTimeoutRef.current !== null) {
            clearTimeout(followerSyncTimeoutRef.current);
          }
          excalidrawApiRef.current?.updateScene({
            appState: {
              scrollX: nextScrollX,
              scrollY: nextScrollY,
              zoom: { value: nextZoom },
            },
          });
          latestAppStateRef.current = {
            ...latestAppStateRef.current,
            scrollX: nextScrollX,
            scrollY: nextScrollY,
            zoom: { value: nextZoom },
          };
          syncViewportState(nextScrollX, nextScrollY, nextZoom);
          followerSyncTimeoutRef.current = setTimeout(() => {
            followerSyncTimeoutRef.current = null;
            isApplyingFollowerSyncRef.current = false;
          }, 300);
        }
      } else if (msg.leader_id) {
        const leaderId = msg.leader_id;
        lastFollowerTargetRef.current = null;
        setFollowingLeader((prev) => {
          if (prev && prev.leaderId === leaderId) {
            setIsDetached(false);
            return null;
          }
          return prev;
        });
      }
    },
    [syncViewportState],
  );

  const applyRemoteScene = useCallback(
    (mergedElements: ExcalidrawElementLike[], nextCollaborators?: CollaboratorInfo[]) => {
      latestElementsRef.current = mergedElements;
      setSceneElementCount(mergedElements.filter((el) => el.isDeleted !== true).length);
      const api = excalidrawApiRef.current;
      if (!api) {
        // Even if api is not yet mounted, request missing files in the background
        const neededFileIds: string[] = [];
        for (const el of mergedElements) {
          if (!el.isDeleted && el.type === "image" && typeof el.fileId === "string" && el.fileId) {
            neededFileIds.push(el.fileId);
          }
        }
        if (neededFileIds.length > 0) {
          downloadManagerRef.current?.requestFiles(neededFileIds);
        }
        return;
      }

      const seq = ++applyRemoteSeqRef.current;
      isApplyingRemoteRef.current = true;
      let finalElements: readonly ExcalidrawElementLike[] = mergedElements;
      try {
        // Preserve local in-progress text editing element and active element references during remote updates
        const currentAppState = api.getAppState?.() as Record<string, unknown> | undefined;
        const preElements = api.getSceneElementsIncludingDeleted?.() ?? latestElementsRef.current;
        const unsentIds = new Set<string>();
        const tracker = collabClientRef.current?.versionTracker;
        if (tracker) {
          for (const changed of tracker.getChangedElements(preElements)) {
            unsentIds.add(changed.id);
          }
        }
        for (const key of [
          "newElement",
          "draggingElement",
          "resizingElement",
          "editingTextElement",
          "multiElement",
        ] as const) {
          const activeEl = currentAppState?.[key] as { id?: unknown } | null | undefined;
          if (activeEl && typeof activeEl.id === "string") {
            unsentIds.add(activeEl.id);
          }
        }

        const editing = currentAppState?.editingTextElement as
          (ExcalidrawElementLike & { text?: string; originalText?: string }) | null | undefined;

        if (editing && editing.id) {
          finalElements = mergedElements.map((el) => {
            if (
              el.id === editing.id &&
              el !== editing &&
              (el as { text?: string }).text !== editing.text
            ) {
              return {
                ...el,
                text: editing.text ?? (el as { text?: string }).text ?? "",
                originalText:
                  editing.originalText ?? (el as { originalText?: string }).originalText ?? "",
                version: Math.max(el.version, editing.version ?? 0),
              };
            }
            return el;
          });
        }
        latestElementsRef.current = finalElements;

        const updatePayload: {
          elements: readonly ExcalidrawElementLike[];
          captureUpdate?: unknown;
        } = {
          elements: finalElements,
        };
        if (
          CaptureUpdateAction &&
          typeof CaptureUpdateAction === "object" &&
          "NEVER" in CaptureUpdateAction
        ) {
          updatePayload.captureUpdate = (CaptureUpdateAction as { NEVER: unknown }).NEVER;
        }
        api.updateScene(updatePayload);

        // Immediately sync tracker with post-updateScene elements (excluding unsent/in-progress local elements)
        // so Excalidraw's async onChange never echoes remote elements back to peers or skips local completion.
        const postUpdateElements = api.getSceneElementsIncludingDeleted?.() ?? finalElements;
        latestElementsRef.current = postUpdateElements;
        collabClientRef.current?.versionTracker.markSynced(
          postUpdateElements.filter((el) => !unsentIds.has(el.id)),
        );

        if (nextCollaborators) {
          setCollaborators(nextCollaborators);
        }
      } finally {
        queueMicrotask(() => {
          if (applyRemoteSeqRef.current === seq) {
            isApplyingRemoteRef.current = false;
          }
        });
      }

      // T4: Identify remote image elements that are not yet loaded in Excalidraw
      const existingFiles = api.getFiles?.() || {};
      const neededFileIds: string[] = [];
      for (const el of finalElements) {
        if (!el.isDeleted && el.type === "image" && typeof el.fileId === "string" && el.fileId) {
          if (!existingFiles[el.fileId]) {
            neededFileIds.push(el.fileId);
          }
        }
      }
      if (neededFileIds.length > 0) {
        downloadManagerRef.current?.requestFiles(neededFileIds);
      }
    },
    [],
  );

  // Initialize BoardCollabClient and ImageDownloadManager once per boardId
  useEffect(() => {
    if (!boardId) {
      return;
    }

    downloadManagerRef.current = new ImageDownloadManager(boardId, (file) => {
      // Mark downloaded file as uploaded for THIS board so Excalidraw's addFiles/onChange
      // never re-PUTs the remote file back to the server.
      markFileUploaded(file.id, boardId);
      const api = excalidrawApiRef.current;
      if (api) {
        const seq = ++applyRemoteSeqRef.current;
        isApplyingRemoteRef.current = true;
        try {
          api.addFiles?.([file]);
          const redrawPayload: {
            elements: readonly ExcalidrawElementLike[];
            captureUpdate?: unknown;
          } = {
            elements: api.getSceneElementsIncludingDeleted(),
          };
          if (
            CaptureUpdateAction &&
            typeof CaptureUpdateAction === "object" &&
            "NEVER" in CaptureUpdateAction
          ) {
            redrawPayload.captureUpdate = (CaptureUpdateAction as { NEVER: unknown }).NEVER;
          }
          api.updateScene(redrawPayload);
        } finally {
          queueMicrotask(() => {
            if (applyRemoteSeqRef.current === seq) {
              isApplyingRemoteRef.current = false;
            }
          });
        }
      }
    });

    const clientId = getOrCreateClientId();
    const initialNick = initialNickRef.current;
    const client = new BoardCollabClient({
      boardId,
      clientId,
      nick: initialNick,
      reconcileElements: wrappedReconcile,
      getLocalElements: () => {
        const api = excalidrawApiRef.current;
        if (api && typeof api.getSceneElementsIncludingDeleted === "function") {
          return api.getSceneElementsIncludingDeleted();
        }
        return latestElementsRef.current;
      },
      getLocalAppState: () => {
        const api = excalidrawApiRef.current;
        if (api && typeof api.getAppState === "function") {
          return api.getAppState();
        }
        return latestAppStateRef.current;
      },
      onRemoteSceneApplied: applyRemoteScene,
      onStatusChange: (nextStatus) => setConnectionStatus(nextStatus),
      onCollaboratorsChange: (nextCollabs) => setCollaborators(nextCollabs),
      onRemoteCursorsChange: (cursors) => {
        setRemoteCursors(cursors);
        if (cursors.length > 0) {
          scheduleCursorRaf();
        }
      },
      onFileUploaded: (fileId) => {
        downloadManagerRef.current?.onFileUploaded(fileId);
      },
      onViewportSync: (msg) => {
        handleRemoteViewportSync(msg);
      },
      onServerError: (code) => {
        if (code === "board_not_saved") {
          setPersistentBoardError(RU_STRINGS.boardNotSavedError);
        } else if (code === "board_too_large") {
          setBannerError(RU_STRINGS.boardTooLargeError);
        }
      },
    });

    collabClientRef.current = client;

    if (initialNick) {
      client.connect();
    }

    return () => {
      downloadManagerRef.current?.dispose();
      downloadManagerRef.current = null;
      client.disconnect();
      collabClientRef.current = null;
    };
  }, [boardId, applyRemoteScene, handleRemoteViewportSync]);

  // Security: eliminate external promotional/tracking links from Excalidraw subtrees
  // and guarantee rel="noopener noreferrer" for any valid external anchors in the DOM.
  // Inspect only newly added HTML elements (skipping SVG laser/eraser trails) to avoid eraser lag.
  useEffect(() => {
    const BLOCKED_DOMAINS = [
      "twitter.com",
      "x.com",
      "discord.gg",
      "plus.excalidraw.com",
      "docs.excalidraw.com",
      "youtube.com",
      "youtu.be",
    ];

    const sanitizeAnchor = (a: HTMLAnchorElement) => {
      try {
        const rawHref = (a.getAttribute("href") ?? "").trim();
        if (!rawHref) return;
        const parsed = new URL(rawHref, window.location.href);
        const protocol = parsed.protocol.toLowerCase();
        if (protocol !== "http:" && protocol !== "https:" && protocol !== "mailto:") {
          a.removeAttribute("href");
          return;
        }
        const host = parsed.hostname.toLowerCase();
        if (parsed.origin !== window.location.origin) {
          const isBlockedHost = BLOCKED_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
          const isExcalidrawGithub =
            host === "github.com" && parsed.pathname.toLowerCase().startsWith("/excalidraw");
          if (isBlockedHost || isExcalidrawGithub) {
            a.remove();
            return;
          }
          a.rel = "noopener noreferrer";
        } else if (a.target === "_blank") {
          a.rel = "noopener noreferrer";
        }
      } catch {
        a.removeAttribute("href");
      }
    };

    const sanitizeSubtree = (root: ParentNode) => {
      if (root instanceof HTMLAnchorElement) {
        sanitizeAnchor(root);
      }
      const anchors = root.querySelectorAll<HTMLAnchorElement>("a[href]");
      for (const a of anchors) {
        sanitizeAnchor(a);
      }
    };

    sanitizeSubtree(document);
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === "attributes" && mutation.target instanceof HTMLAnchorElement) {
          sanitizeAnchor(mutation.target);
          continue;
        }
        for (const node of mutation.addedNodes) {
          if (node instanceof HTMLElement) {
            sanitizeSubtree(node);
          }
        }
      }
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["href", "target"],
    });
    return () => observer.disconnect();
  }, []);

  // On-demand RAF cursor interpolation loop: only runs while remote cursors are moving/unsettled
  // (0% idle CPU usage on weak tablets), with a lightweight 5s expiry check so inactive cursors still fade out.
  const scheduleCursorRaf = useCallback(() => {
    if (cursorExpiryTimerRef.current !== null) {
      clearTimeout(cursorExpiryTimerRef.current);
      cursorExpiryTimerRef.current = null;
    }
    if (cursorRafIdRef.current !== 0) {
      return;
    }
    cursorRafPrevTimeRef.current = performance.now();
    const tick = (nowPerf: number) => {
      cursorRafIdRef.current = 0;
      const dt = Math.max(0, nowPerf - cursorRafPrevTimeRef.current);
      cursorRafPrevTimeRef.current = nowPerf;

      const client = collabClientRef.current;
      if (client) {
        const { cursors, changed } = client.cursorInterpolator.stepWithDiff(dt, Date.now());
        if (changed) {
          setRemoteCursors(cursors);
          cursorRafIdRef.current = window.requestAnimationFrame(tick);
        } else if (cursors.length > 0 && cursorExpiryTimerRef.current === null) {
          cursorExpiryTimerRef.current = setTimeout(() => {
            cursorExpiryTimerRef.current = null;
            scheduleCursorRaf();
          }, CURSOR_EXPIRY_POLL_MS);
        }
      }
    };
    cursorRafIdRef.current = window.requestAnimationFrame(tick);
  }, []);

  useEffect(() => {
    return () => {
      if (cursorRafIdRef.current !== 0) {
        window.cancelAnimationFrame(cursorRafIdRef.current);
        cursorRafIdRef.current = 0;
      }
      if (cursorExpiryTimerRef.current !== null) {
        clearTimeout(cursorExpiryTimerRef.current);
        cursorExpiryTimerRef.current = null;
      }
    };
  }, []);

  // Track Spacebar state so Space+drag panning works even when our fast spatial eraser is active
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        isSpacePressedRef.current = true;
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        isSpacePressedRef.current = false;
      }
    };
    const onBlur = () => {
      isSpacePressedRef.current = false;
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", onBlur);
      const st = eraserStateRef.current;
      st.cleanupListeners?.();
      if (st.rafId !== 0) {
        window.cancelAnimationFrame(st.rafId);
        st.rafId = 0;
      }
    };
  }, []);

  // Global touch cleanup so Huawei/Android browsers never leave stale pointer IDs stuck in activeTouchPointersRef
  useEffect(() => {
    const clearTouchPointer = (e: PointerEvent) => {
      if (e.pointerType === "touch") {
        activeTouchPointersRef.current.delete(e.pointerId);
      }
    };
    window.addEventListener("pointerup", clearTouchPointer, true);
    window.addEventListener("pointercancel", clearTouchPointer, true);
    return () => {
      window.removeEventListener("pointerup", clearTouchPointer, true);
      window.removeEventListener("pointercancel", clearTouchPointer, true);
    };
  }, []);

  // T5.1: Native mouse wheel zoom without requiring Ctrl key
  useEffect(() => {
    const container = document.querySelector(".board-canvas-container");
    if (!container) {
      return;
    }

    const handleWheel = (e: WheelEvent) => {
      // If ctrl, meta, shift, or alt is already pressed, let Excalidraw's built-in handlers process it
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) {
        return;
      }
      // Do not hijack wheel scrolling inside sidebars, dropdowns, modals, or UI overlays
      if (isExcalidrawUiTarget(e.target)) {
        return;
      }
      const targetEl = e.target as { closest?: (s: string) => unknown } | null;
      if (
        targetEl &&
        typeof targetEl.closest === "function" &&
        targetEl.closest(
          ".sidebar, .Modal, .popover, .dropdown-menu, .excalidraw-modal-container, .pole-library-drawer",
        )
      ) {
        return;
      }
      // Preserve pure horizontal trackpad pan gestures
      if (e.deltaY === 0 && Math.abs(e.deltaX) > 0) {
        return;
      }
      // Re-dispatch as a synthetic WheelEvent with ctrlKey: true to invoke Excalidraw's built-in cursor-centric zoom
      e.preventDefault();
      e.stopPropagation();

      const syntheticWheel = new WheelEvent("wheel", {
        bubbles: true,
        cancelable: true,
        clientX: e.clientX,
        clientY: e.clientY,
        screenX: e.screenX,
        screenY: e.screenY,
        deltaX: e.deltaX,
        deltaY: e.deltaY,
        deltaZ: e.deltaZ,
        deltaMode: e.deltaMode,
        ctrlKey: true,
      });

      e.target?.dispatchEvent(syntheticWheel);
    };

    container.addEventListener("wheel", handleWheel as EventListener, {
      passive: false,
      capture: true,
    });
    return () => {
      container.removeEventListener("wheel", handleWheel as EventListener, {
        capture: true,
      });
    };
  }, []);

  const handleNickSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = sanitizeNickname(nickDraft);
    if (!cleaned) {
      setNickError(RU_STRINGS.nickValidationError);
      return;
    }
    saveNickname(cleaned);
    initialNickRef.current = cleaned;
    setNickError(null);
    setSavedNick(cleaned);
    setNickDraft(cleaned);
    setIsNickDialogOpen(false);
    // Connect (if previously idle) or send updated `hello` over the open WebSocket
    collabClientRef.current?.setNick(cleaned);
  };

  const handleOpenNickDialog = () => {
    setNickDraft(savedNick ?? "");
    setNickError(null);
    setIsNickDialogOpen(true);
  };

  const handleTogglePenMode = () => {
    const nextPenMode = !penMode;
    setPenMode(nextPenMode);
    latestAppStateRef.current = {
      ...latestAppStateRef.current,
      penMode: nextPenMode,
    };
    excalidrawApiRef.current?.updateScene({
      appState: {
        penMode: nextPenMode,
      },
    });
  };

  const triggerExcalidrawHistory = (direction: "undo" | "redo") => {
    const selector =
      direction === "undo"
        ? '[data-testid="button-undo"], .undo-button-container button'
        : '[data-testid="button-redo"], .redo-button-container button';
    const nativeBtn = document.querySelector<HTMLButtonElement>(selector);
    if (nativeBtn && !nativeBtn.disabled) {
      nativeBtn.click();
      return;
    }

    const container = document.querySelector<HTMLElement>(".excalidraw");
    container?.focus();
    const isApple =
      typeof navigator !== "undefined" &&
      /Mac|iPad|iPhone|iPod/i.test(navigator.platform || navigator.userAgent);
    const keyEvent = new KeyboardEvent("keydown", {
      key: "z",
      code: "KeyZ",
      ctrlKey: !isApple,
      metaKey: isApple,
      shiftKey: direction === "redo",
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(keyEvent);
  };

  const pruneAndCountTouches = (): number => {
    const now = Date.now();
    const map = activeTouchPointersRef.current;
    for (const [id, ts] of map.entries()) {
      if (now - ts > STALE_TOUCH_POINTER_MS) {
        map.delete(id);
      }
    }
    return map.size;
  };

  const scheduleEraserOverlayRender = useCallback(() => {
    const st = eraserStateRef.current;
    if (st.rafId !== 0) {
      return;
    }
    const tick = (nowPerf: number) => {
      st.rafId = 0;
      // Prune expired trail points (> 220ms)
      let firstFresh = 0;
      while (firstFresh < st.trail.length && nowPerf - (st.trail[firstFresh]?.t ?? 0) > 220) {
        firstFresh++;
      }
      if (firstFresh > 0) {
        st.trail.splice(0, firstFresh);
      }

      const canvas = eraserCanvasRef.current;
      if (canvas) {
        const appState = excalidrawApiRef.current?.getAppState?.() ?? latestAppStateRef.current;
        const sX = typeof appState.scrollX === "number" ? appState.scrollX : 0;
        const sY = typeof appState.scrollY === "number" ? appState.scrollY : 0;
        const zObj = appState.zoom as { value?: number } | undefined;
        const zVal = zObj && typeof zObj.value === "number" && zObj.value > 0 ? zObj.value : 1;

        const pendingItems: ErasableItem[] = [];
        for (const id of st.pendingIds) {
          const item = st.indexById.get(id);
          if (item) pendingItems.push(item);
        }

        renderEraserOverlay(
          canvas,
          st.trail,
          pendingItems,
          sX,
          sY,
          zVal,
          // Evening mode keeps a warm light-stone paper canvas (#e2e2db) with zero inversion
          false,
          nowPerf,
        );
      }

      if (st.active || st.trail.length > 0) {
        st.rafId = window.requestAnimationFrame(tick);
      }
    };
    st.rafId = window.requestAnimationFrame(tick);
  }, []);

  const cancelActiveEraser = useCallback(() => {
    const st = eraserStateRef.current;
    st.active = false;
    st.pointerId = null;
    st.pendingIds.clear();
    st.trail.length = 0;
    st.cleanupListeners?.();
    st.cleanupListeners = null;
    const canvas = eraserCanvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext("2d");
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    }
  }, []);

  const startFastEraserStroke = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const api = excalidrawApiRef.current;
      const container = e.currentTarget;
      if (!api || !container) {
        return;
      }

      const rect = container.getBoundingClientRect();
      const appState = api.getAppState?.() ?? latestAppStateRef.current;
      const sX = typeof appState.scrollX === "number" ? appState.scrollX : 0;
      const sY = typeof appState.scrollY === "number" ? appState.scrollY : 0;
      const zObj = appState.zoom as { value?: number } | undefined;
      const zoom = zObj && typeof zObj.value === "number" && zObj.value > 0 ? zObj.value : 1;

      const toWorld = (clientX: number, clientY: number) => ({
        wx: (clientX - rect.left) / zoom - sX,
        wy: (clientY - rect.top) / zoom - sY,
        lx: clientX - rect.left,
        ly: clientY - rect.top,
      });

      const currentElements = api.getSceneElementsIncludingDeleted?.() ?? latestElementsRef.current;
      const index = buildErasableIndex(currentElements);
      const indexById = new Map<string, ErasableItem>();
      for (const item of index) {
        indexById.set(item.id, item);
      }

      const st = eraserStateRef.current;
      st.cleanupListeners?.();
      st.active = true;
      st.pointerId = e.pointerId;
      st.index = index;
      st.indexById = indexById;
      st.pendingIds.clear();

      const startPt = toWorld(e.clientX, e.clientY);
      st.lastWorldX = startPt.wx;
      st.lastWorldY = startPt.wy;
      st.trail.push({ x: startPt.lx, y: startPt.ly, t: performance.now() });

      const radius = Math.max(8, 10 / zoom);
      const markSegment = (ax: number, ay: number, bx: number, by: number, altKey: boolean) => {
        const hits = findHitElementsAlongSegment(
          st.index,
          ax,
          ay,
          bx,
          by,
          radius,
          altKey ? undefined : st.pendingIds,
        );
        if (hits.length === 0) return;
        const expanded = expandRelatedEraseIds(hits, currentElements);
        for (const id of expanded) {
          if (altKey) {
            st.pendingIds.delete(id);
          } else {
            st.pendingIds.add(id);
          }
        }
      };

      // Support single-click/tap erasing immediately on pointerdown
      markSegment(startPt.wx, startPt.wy, startPt.wx, startPt.wy, e.altKey);
      scheduleEraserOverlayRender();

      const pointerId = e.pointerId;

      const onMove = (ev: PointerEvent) => {
        if (!st.active || ev.pointerId !== pointerId) return;
        if (activeTouchPointersRef.current.size >= 2) {
          cancelActiveEraser();
          return;
        }
        const pt = toWorld(ev.clientX, ev.clientY);
        st.trail.push({ x: pt.lx, y: pt.ly, t: performance.now() });
        markSegment(st.lastWorldX, st.lastWorldY, pt.wx, pt.wy, ev.altKey);
        st.lastWorldX = pt.wx;
        st.lastWorldY = pt.wy;

        collabClientRef.current?.queueCursorUpdate(
          pt.wx,
          pt.wy,
          normalizePointerKind(ev.pointerType),
          "pointer",
          "down",
        );
        scheduleEraserOverlayRender();
      };

      const finishStroke = (ev: PointerEvent, commit: boolean) => {
        if (!st.active || ev.pointerId !== pointerId) return;
        st.active = false;
        st.pointerId = null;
        st.cleanupListeners?.();
        st.cleanupListeners = null;

        if (commit && st.pendingIds.size > 0) {
          const liveElements =
            api.getSceneElementsIncludingDeleted?.() ?? latestElementsRef.current;
          const committed = commitErasedElements(liveElements, st.pendingIds);
          if (committed.erasedCount > 0) {
            const seq = ++applyRemoteSeqRef.current;
            isApplyingRemoteRef.current = true;
            try {
              api.updateScene({
                elements: committed.elements,
                ...(CaptureUpdateAction && "IMMEDIATELY" in CaptureUpdateAction
                  ? { captureUpdate: (CaptureUpdateAction as { IMMEDIATELY: unknown }).IMMEDIATELY }
                  : {}),
              });
            } finally {
              queueMicrotask(() => {
                if (applyRemoteSeqRef.current === seq) {
                  isApplyingRemoteRef.current = false;
                }
              });
            }
            const applied = api.getSceneElementsIncludingDeleted?.() ?? committed.elements;
            latestElementsRef.current = applied;
            lastCountedElementsRef.current = applied;
            setSceneElementCount(applied.filter((el) => el.isDeleted !== true).length);
            collabClientRef.current?.queueSceneUpdate(applied);
            collabClientRef.current?.flushSceneOnPointerRelease(applied);
          }
        }

        st.pendingIds.clear();
        scheduleEraserOverlayRender();
      };

      const onUp = (ev: PointerEvent) => finishStroke(ev, true);
      const onCancel = (ev: PointerEvent) => finishStroke(ev, false);
      const onKeyDown = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") {
          cancelActiveEraser();
        }
      };

      window.addEventListener("pointermove", onMove, { passive: true });
      window.addEventListener("pointerup", onUp, true);
      window.addEventListener("pointercancel", onCancel, true);
      window.addEventListener("keydown", onKeyDown, true);

      st.cleanupListeners = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp, true);
        window.removeEventListener("pointercancel", onCancel, true);
        window.removeEventListener("keydown", onKeyDown, true);
      };
    },
    [cancelActiveEraser, scheduleEraserOverlayRender],
  );

  const handleCanvasPointerDownCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    const kind = normalizePointerKind(e.pointerType);
    activePointerKindRef.current = kind;
    const now = Date.now();

    if (kind === "pen") {
      // Track recent stylus contact for smart temporal palm rejection without locking out fingers forever
      lastPenContactAtRef.current = now;
    }

    if (kind === "touch") {
      activeTouchPointersRef.current.set(e.pointerId, now);
    }

    const touchCount = pruneAndCountTouches();
    if (touchCount >= 2 && eraserStateRef.current.active) {
      cancelActiveEraser();
    }

    const recentPenActive = now - lastPenContactAtRef.current < PEN_PALM_GUARD_WINDOW_MS;

    // Auto mode: fingers & stylus work freely according to selected tool; 2 fingers ALWAYS pinch/pan like Miro;
    // wide single-finger palm touches are suppressed only while actively writing with a stylus (fixes Huawei fingers).
    // Manual "Режим пера: вкл" uses Excalidraw's native penMode to keep drawing stylus-only.
    if (
      shouldSuppressTouchOrPalmDrawing(
        {
          pointerType: e.pointerType,
          buttons: e.buttons,
          width: e.width,
          height: e.height,
          isPrimary: e.isPrimary,
          target: e.target,
        },
        !penMode && recentPenActive,
        touchCount,
        recentPenActive,
      )
    ) {
      e.stopPropagation();
      return;
    }

    // Intercept Eraser strokes with our zero-lag spatial-indexed eraser (prevents 300ms Excalidraw hit-test spikes,
    // keeps photos/PDFs 100% immune to dimming/deletion, and preserves single-step Undo + instant sync).
    const activeToolType = (
      (excalidrawApiRef.current?.getAppState?.() ?? latestAppStateRef.current) as {
        activeTool?: { type?: string };
      }
    )?.activeTool?.type;

    if (
      activeToolType === "eraser" &&
      e.button === 0 &&
      !isSpacePressedRef.current &&
      touchCount < 2 &&
      !isExcalidrawUiTarget(e.target) &&
      (!penMode || kind !== "touch")
    ) {
      e.stopPropagation();
      e.preventDefault();
      startFastEraserStroke(e);
    }
  };

  const handleCanvasPointerMoveCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    const kind = normalizePointerKind(e.pointerType);
    activePointerKindRef.current = kind;
    const now = Date.now();
    if (kind === "pen") {
      lastPenContactAtRef.current = now;
    }
    const touchCount = pruneAndCountTouches();
    const recentPenActive = now - lastPenContactAtRef.current < PEN_PALM_GUARD_WINDOW_MS;

    if (
      shouldSuppressTouchOrPalmDrawing(
        {
          pointerType: e.pointerType,
          buttons: e.buttons,
          width: e.width,
          height: e.height,
          isPrimary: e.isPrimary,
          target: e.target,
        },
        !penMode && recentPenActive,
        touchCount,
        recentPenActive,
      )
    ) {
      e.stopPropagation();
    }
  };

  const handleCanvasPointerUpCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch") {
      activeTouchPointersRef.current.delete(e.pointerId);
    }
  };

  const handleCanvasPointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch") {
      activeTouchPointersRef.current.delete(e.pointerId);
    }
    collabClientRef.current?.flushSceneOnPointerRelease(latestElementsRef.current);
  };

  const handleSaveExcalidrawFile = () => {
    const elements =
      excalidrawApiRef.current?.getSceneElementsIncludingDeleted() ?? latestElementsRef.current;
    const appState = excalidrawApiRef.current?.getAppState() ?? latestAppStateRef.current;
    const files = excalidrawApiRef.current?.getFiles?.();
    const bg =
      typeof appState.viewBackgroundColor === "string" ? appState.viewBackgroundColor : "#ffffff";
    const jsonContent = serializeExcalidrawDocument(elements, bg, window.location.origin, files);
    const blob = new Blob([jsonContent], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `board-${boardId ?? "local"}.excalidraw`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleOpenExcalidrawFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) {
      return;
    }
    if (file.size > MAX_EXCALIDRAW_FILE_BYTES) {
      setBannerError(RU_STRINGS.fileImportError);
      return;
    }
    try {
      const rawText = await file.text();
      const imported = parseExcalidrawDocument(rawText);
      setBannerError(null);

      // Add imported image files to Excalidraw and upload valid SHA-1 assets to board storage
      if (imported.files && excalidrawApiRef.current) {
        const filesToAdd: Array<{
          id: string;
          dataURL: string;
          mimeType: string;
          created: number;
        }> = [];
        for (const [fId, fObj] of Object.entries(imported.files)) {
          filesToAdd.push({
            id: fId,
            dataURL: fObj.dataURL,
            mimeType: fObj.mimeType,
            created: fObj.created ?? Date.now(),
          });
          if (/^[0-9a-f]{40}$/.test(fId) && !isFileUploaded(fId, boardId)) {
            try {
              const imgBlob = dataUrlToBlob(fObj.dataURL);
              imgBlob
                .arrayBuffer()
                .then((buf) => uploadBoardFile(boardId, fId, fObj.mimeType, buf))
                .then((uploaded) => {
                  if (uploaded) {
                    collabClientRef.current?.sendFileUploaded(fId);
                  }
                })
                .catch(() => {});
            } catch {
              // ignore malformed dataURL
            }
          }
        }
        if (filesToAdd.length > 0) {
          excalidrawApiRef.current.addFiles?.(filesToAdd);
        }
      }

      // Bump imported element versions so they propagate to connected peers
      const nowMs = Date.now();
      const bumpedElements = imported.elements.map((el) => ({
        ...el,
        version: el.version + 1,
        updated: nowMs,
      }));
      const merged = mergeSceneElements(
        excalidrawApiRef.current?.getSceneElementsIncludingDeleted?.() ?? latestElementsRef.current,
        bumpedElements,
        excalidrawApiRef.current?.getAppState?.() ?? latestAppStateRef.current,
        wrappedReconcile,
      );
      latestElementsRef.current = merged;
      setSceneElementCount(merged.filter((el) => el.isDeleted !== true).length);
      excalidrawApiRef.current?.updateScene({
        elements: merged,
        appState: { viewBackgroundColor: "transparent" },
      });
      collabClientRef.current?.queueSceneUpdate(merged);
      collabClientRef.current?.flushSceneOnPointerRelease(merged);
    } catch {
      setBannerError(RU_STRINGS.fileImportError);
    }
  };

  const handleGenerateIdForFile = useCallback(
    async (file: File): Promise<string> => {
      try {
        const { fileId, mimeType, arrayBuffer, dataUrl } = await compressImageFile(file);

        // Pre-register compressed dataURL in Excalidraw so local preview renders immediately
        excalidrawApiRef.current?.addFiles?.([
          {
            id: fileId,
            dataURL: dataUrl,
            mimeType,
            created: Date.now(),
          },
        ]);

        // Background upload with retry and WebSocket notification on success
        uploadBoardFile(boardId, fileId, mimeType, arrayBuffer, () => {
          setBannerError(RU_STRINGS.imageQuotaExceededError);
        })
          .then((uploaded) => {
            if (uploaded) {
              collabClientRef.current?.sendFileUploaded(fileId);
            }
          })
          .catch(() => {
            setBannerError(RU_STRINGS.imageUploadError);
          });

        return fileId;
      } catch (err: unknown) {
        if (err instanceof Error && err.message === "image_too_large") {
          setBannerError(RU_STRINGS.imageTooLargeError);
        } else {
          setBannerError(RU_STRINGS.imageUploadError);
        }
        throw err;
      }
    },
    [boardId],
  );

  const insertImageFile = useCallback(
    async (file: File | Blob, clientX?: number, clientY?: number) => {
      try {
        const { fileId, mimeType, arrayBuffer, dataUrl, width, height } =
          await compressImageFile(file);
        const api = excalidrawApiRef.current;
        if (!api) {
          return;
        }

        api.addFiles?.([
          {
            id: fileId,
            dataURL: dataUrl,
            mimeType,
            created: Date.now(),
          },
        ]);

        const currentAppState = api.getAppState?.() ?? latestAppStateRef.current ?? {};
        const curScrollX =
          typeof currentAppState.scrollX === "number" ? currentAppState.scrollX : 0;
        const curScrollY =
          typeof currentAppState.scrollY === "number" ? currentAppState.scrollY : 0;
        const zoomObj = currentAppState.zoom as { value?: number } | undefined;
        const curZoom =
          zoomObj && typeof zoomObj.value === "number" && zoomObj.value > 0 ? zoomObj.value : 1;

        const container = document.querySelector(".board-canvas-container");
        const rect = container?.getBoundingClientRect();
        const viewW = rect?.width ?? window.innerWidth;
        const viewH = rect?.height ?? Math.max(200, window.innerHeight - 44);

        let posX = viewW / 2 / curZoom - curScrollX - width / 2;
        let posY = viewH / 2 / curZoom - curScrollY - height / 2;

        if (typeof clientX === "number" && typeof clientY === "number" && rect) {
          posX = (clientX - rect.left) / curZoom - curScrollX - width / 2;
          posY = (clientY - rect.top) / curZoom - curScrollY - height / 2;
        }

        const rawImage = {
          type: "image" as const,
          id: Math.random().toString(36).substring(2, 11),
          fileId,
          status: "saved" as const,
          scale: [1, 1] as [number, number],
          x: posX,
          y: posY,
          width,
          height,
          angle: 0,
          strokeColor: "transparent",
          backgroundColor: BINDABLE_TRANSPARENT_BG,
          fillStyle: "solid",
          strokeWidth: 1,
          strokeStyle: "solid",
          roughness: 1,
          opacity: 100,
          groupIds: [],
          frameId: null,
          roundness: null,
          seed: Math.floor(Math.random() * 100000),
          version: 1,
          versionNonce: Math.floor(Math.random() * 100000),
          isDeleted: false,
          boundElements: null,
          updated: Date.now(),
          link: null,
          locked: false,
        };

        const restoredList = restoreElements(
          [rawImage as unknown as NonNullable<Parameters<typeof restoreElements>[0]>[number]],
          null,
        );
        const imageElement = restoredList[0] as unknown as ExcalidrawElementLike;
        const current = (api.getSceneElementsIncludingDeleted?.() ??
          latestElementsRef.current ??
          []) as ExcalidrawElementLike[];
        const nextElements = [...current, imageElement];

        latestElementsRef.current = nextElements;
        setSceneElementCount(nextElements.filter((el) => !el.isDeleted).length);
        api.updateScene({ elements: nextElements });
        collabClientRef.current?.queueSceneUpdate(nextElements);
        collabClientRef.current?.flushSceneOnPointerRelease(nextElements);

        uploadBoardFile(boardId, fileId, mimeType, arrayBuffer, () => {
          setBannerError(RU_STRINGS.imageQuotaExceededError);
        })
          .then((uploaded) => {
            if (uploaded) {
              collabClientRef.current?.sendFileUploaded(fileId);
            }
          })
          .catch(() => {
            setBannerError(RU_STRINGS.imageUploadError);
          });
      } catch (err: unknown) {
        if (err instanceof Error && err.message === "image_too_large") {
          setBannerError(RU_STRINGS.imageTooLargeError);
        } else {
          setBannerError(RU_STRINGS.imageUploadError);
        }
      }
    },
    [boardId],
  );

  const handleInsertPdfPages = useCallback(
    async (pages: RenderedPdfPage[], layout: PdfLayoutMode) => {
      const api = excalidrawApiRef.current;
      if (!api || pages.length === 0) {
        return;
      }

      const nowMs = Date.now();
      api.addFiles?.(
        pages.map((p) => ({
          id: p.fileId,
          dataURL: p.dataUrl,
          mimeType: p.mimeType,
          created: nowMs,
        })),
      );

      const currentAppState = api.getAppState?.() ?? latestAppStateRef.current ?? {};
      const curScrollX = typeof currentAppState.scrollX === "number" ? currentAppState.scrollX : 0;
      const curScrollY = typeof currentAppState.scrollY === "number" ? currentAppState.scrollY : 0;
      const zoomObj = currentAppState.zoom as { value?: number } | undefined;
      const curZoom =
        zoomObj && typeof zoomObj.value === "number" && zoomObj.value > 0 ? zoomObj.value : 1;

      const container = document.querySelector(".board-canvas-container");
      const rect = container?.getBoundingClientRect();
      const viewW = rect?.width ?? window.innerWidth;
      const viewH = rect?.height ?? Math.max(200, window.innerHeight - 44);

      const totalBlockWidth =
        layout === "grid2" && pages.length > 1
          ? PDF_PAGE_WORLD_WIDTH * 2 + PDF_PAGE_GAP_PX
          : PDF_PAGE_WORLD_WIDTH;
      const anchorX = viewW / 2 / curZoom - curScrollX - totalBlockWidth / 2;
      const anchorY = Math.max(40, viewH * 0.12) / curZoom - curScrollY;

      const placements = computePdfPagePlacements(pages, layout, anchorX, anchorY);
      const rawImages = pages.map((page, idx) => {
        const box = placements[idx] ?? { x: anchorX, y: anchorY, width: 720, height: 1018 };
        return {
          type: "image" as const,
          id: `pdf-${Math.random().toString(36).substring(2, 10)}-${page.pageNumber}`,
          fileId: page.fileId,
          status: "saved" as const,
          scale: [1, 1] as [number, number],
          x: box.x,
          y: box.y,
          width: box.width,
          height: box.height,
          angle: 0,
          strokeColor: "transparent",
          backgroundColor: BINDABLE_TRANSPARENT_BG,
          fillStyle: "solid",
          strokeWidth: 1,
          strokeStyle: "solid",
          roughness: 0,
          opacity: 100,
          groupIds: [],
          frameId: null,
          roundness: null,
          seed: Math.floor(Math.random() * 100000),
          version: 1,
          versionNonce: Math.floor(Math.random() * 100000),
          isDeleted: false,
          boundElements: null,
          updated: nowMs,
          link: null,
          locked: false,
        };
      });

      const restoredList = restoreElements(
        rawImages as unknown as Parameters<typeof restoreElements>[0],
        null,
      ) as unknown as ExcalidrawElementLike[];

      const current = (api.getSceneElementsIncludingDeleted?.() ??
        latestElementsRef.current ??
        []) as ExcalidrawElementLike[];
      const nextElements = [...current, ...restoredList];

      // Upload rendered PDF page images FIRST (in concurrent batches of 3) so peers receive
      // instant 200 OK downloads with zero transient 404s when the scene elements arrive.
      const activeBoardId = boardIdRef.current;
      const concurrency = 3;
      let cursor = 0;
      const uploadedIds: string[] = [];
      const uploadWorker = async () => {
        while (cursor < pages.length) {
          const page = pages[cursor++];
          if (!page) continue;
          try {
            const uploaded = await uploadBoardFile(
              activeBoardId,
              page.fileId,
              page.mimeType,
              page.arrayBuffer,
              () => setBannerError(RU_STRINGS.imageQuotaExceededError),
            );
            if (uploaded) {
              uploadedIds.push(page.fileId);
            }
          } catch {
            setBannerError(RU_STRINGS.imageUploadError);
          }
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(concurrency, pages.length) }, () => uploadWorker()),
      );

      latestElementsRef.current = nextElements;
      lastCountedElementsRef.current = nextElements;
      setSceneElementCount(nextElements.filter((el) => !el.isDeleted).length);

      api.updateScene({
        elements: nextElements,
        ...(CaptureUpdateAction && "IMMEDIATELY" in CaptureUpdateAction
          ? { captureUpdate: (CaptureUpdateAction as { IMMEDIATELY: unknown }).IMMEDIATELY }
          : {}),
      });
      collabClientRef.current?.queueSceneUpdate(nextElements);
      collabClientRef.current?.flushSceneOnPointerRelease(nextElements);
      for (const fileId of uploadedIds) {
        collabClientRef.current?.sendFileUploaded(fileId);
      }
    },
    [],
  );

  const handlePdfFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) {
      return;
    }
    setPendingPdfFile(file);
  };

  useEffect(() => {
    const handleWindowPaste = (e: ClipboardEvent) => {
      const active = document.activeElement;
      if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA")) {
        return;
      }
      const items = e.clipboardData?.items;
      if (items) {
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          if (item && item.type.startsWith("image/")) {
            const file = item.getAsFile();
            if (file) {
              e.preventDefault();
              e.stopPropagation();
              insertImageFile(file);
              return;
            }
          }
        }
      }
      const files = e.clipboardData?.files;
      if (files && files.length > 0) {
        const file = files[0];
        if (file && file.type.startsWith("image/")) {
          e.preventDefault();
          e.stopPropagation();
          insertImageFile(file);
        }
      }
    };

    window.addEventListener("paste", handleWindowPaste, { capture: true });
    return () => {
      window.removeEventListener("paste", handleWindowPaste, { capture: true });
    };
  }, [insertImageFile]);

  const statusText =
    connectionStatus === "connecting"
      ? RU_STRINGS.statusConnecting
      : connectionStatus === "offline"
        ? RU_STRINGS.statusOffline
        : connectionStatus === "full"
          ? RU_STRINGS.statusBoardFull
          : connectionStatus === "connected"
            ? RU_STRINGS.statusConnected
            : null;

  const activeErrorText = persistentBoardError ?? bannerError;

  const handleGetLibraryInsertCenter = useCallback(() => {
    const api = excalidrawApiRef.current;
    const liveState = api?.getAppState?.() ?? latestAppStateRef.current;
    const sX = typeof liveState.scrollX === "number" ? liveState.scrollX : viewport.scrollX;
    const sY = typeof liveState.scrollY === "number" ? liveState.scrollY : viewport.scrollY;
    const zObj = liveState.zoom as { value?: number } | undefined;
    const zVal =
      zObj && typeof zObj.value === "number" && zObj.value > 0 ? zObj.value : viewport.zoom;
    const rect = document.querySelector(".board-canvas-container")?.getBoundingClientRect();
    const w = rect?.width ?? containerSize.width;
    const h = rect?.height ?? containerSize.height;
    // Shift slightly left when the right-side drawer is open so templates land visibly centered
    const drawerOffset = isLibraryOpen && w > 760 ? 180 : 0;
    const baseX = (w - drawerOffset) / 2 / zVal - sX;
    const baseY = h / 2 / zVal - sY;

    const prev = libraryInsertCascadeRef.current;
    const moved =
      Math.abs(prev.scrollX - sX) > 2 ||
      Math.abs(prev.scrollY - sY) > 2 ||
      Math.abs(prev.zoom - zVal) > 0.01;
    const step = moved ? 0 : prev.count % 8;
    libraryInsertCascadeRef.current = {
      count: moved ? 1 : prev.count + 1,
      scrollX: sX,
      scrollY: sY,
      zoom: zVal,
    };
    return { x: baseX + step * (28 / zVal), y: baseY + step * (28 / zVal) };
  }, [
    containerSize.height,
    containerSize.width,
    isLibraryOpen,
    viewport.scrollX,
    viewport.scrollY,
    viewport.zoom,
  ]);

  const handleInsertLibraryElements = useCallback((newElements: ExcalidrawElementLike[]) => {
    const api = excalidrawApiRef.current;
    if (!api || newElements.length === 0) return;

    const current = api.getSceneElementsIncludingDeleted?.() ?? latestElementsRef.current;
    const merged = ensureBindableElements([...current, ...newElements]).elements;
    const selectedIds: Record<string, boolean> = {};
    for (const el of newElements) {
      selectedIds[el.id] = true;
    }

    latestElementsRef.current = merged;
    setSceneElementCount(merged.filter((el) => !el.isDeleted).length);
    api.updateScene({
      elements: merged,
      appState: {
        selectedElementIds: selectedIds,
        activeTool: { type: "selection", customType: null, locked: false },
      },
      ...(CaptureUpdateAction && "IMMEDIATELY" in CaptureUpdateAction
        ? { captureUpdate: (CaptureUpdateAction as { IMMEDIATELY: unknown }).IMMEDIATELY }
        : {}),
    });
    collabClientRef.current?.queueSceneUpdate(merged);
    collabClientRef.current?.flushSceneOnPointerRelease(merged);
  }, []);

  const handleGetSelectedForPreset = useCallback(() => {
    const api = excalidrawApiRef.current;
    const current = api?.getSceneElementsIncludingDeleted?.() ?? latestElementsRef.current;
    const appState = api?.getAppState?.() ?? latestAppStateRef.current;
    return extractSelectedElementsForPreset(
      current,
      appState.selectedElementIds as Record<string, boolean> | undefined,
    );
  }, []);

  const handleNormalizeLibraryElements = useCallback((elements: unknown) => {
    return restoreElements(
      elements as Parameters<typeof restoreElements>[0],
      null,
    ) as unknown as readonly ExcalidrawElementLike[];
  }, []);

  const toggleCollabDropdown = useCallback(() => {
    if (isCollabDropdownOpen) {
      setIsCollabDropdownOpen(false);
      return;
    }
    const btn = collabButtonRef.current;
    if (btn) {
      const rect = btn.getBoundingClientRect();
      const headerBottom = btn.closest("header")?.getBoundingClientRect().bottom ?? rect.bottom;
      const estimatedWidth = Math.min(260, Math.max(0, window.innerWidth - 16));
      const maxLeft = Math.max(8, window.innerWidth - estimatedWidth - 8);
      setCollabMenuPos({
        top: Math.round(Math.max(rect.bottom, headerBottom) + 6),
        left: Math.min(Math.max(8, Math.round(rect.left)), maxLeft),
      });
    }
    setIsCollabDropdownOpen(true);
  }, [isCollabDropdownOpen]);

  // Close stale dropdown if all collaborators leave
  useEffect(() => {
    if (collaborators.length === 0 && isCollabDropdownOpen) {
      setIsCollabDropdownOpen(false);
    }
  }, [collaborators.length, isCollabDropdownOpen]);

  // Ensure dropdown closes whenever any modal or drawer opens (including drag-and-drop PDF)
  useEffect(() => {
    if (isHelpOpen || isLibraryOpen || pendingPdfFile || isNickDialogOpen) {
      setIsCollabDropdownOpen(false);
    }
  }, [isHelpOpen, isLibraryOpen, pendingPdfFile, isNickDialogOpen]);

  useEffect(() => {
    if (!isCollabDropdownOpen) {
      return;
    }
    const headerEl = collabButtonRef.current?.closest("header");
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        (collabButtonRef.current?.contains(target) || collabMenuRef.current?.contains(target))
      ) {
        return;
      }
      setIsCollabDropdownOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsCollabDropdownOpen(false);
      }
    };
    const handleDismiss = () => {
      setIsCollabDropdownOpen(false);
    };
    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleDismiss);
    headerEl?.addEventListener("scroll", handleDismiss, { capture: true, passive: true });
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleDismiss);
      headerEl?.removeEventListener("scroll", handleDismiss, { capture: true });
    };
  }, [isCollabDropdownOpen]);

  // Intercept "?" shortcut to open Pole's Help modal instead of Excalidraw's stock dialog,
  // and isolate keyboard shortcuts while Pole's Help modal is open.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isHelpOpen) {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setIsHelpOpen(false);
          return;
        }
        if (e.key !== "Tab" && !e.metaKey && !e.altKey) {
          e.stopPropagation();
        }
        return;
      }
      if (isNickDialogOpen && savedNick && e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setIsNickDialogOpen(false);
        return;
      }
      if (isNickDialogOpen || pendingPdfFile) {
        return;
      }
      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (!isEditable && e.shiftKey && e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyD") {
        e.preventDefault();
        e.stopPropagation();
        handleToggleTheme();
        return;
      }
      if (!isEditable && e.key === "?" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        setIsCollabDropdownOpen(false);
        setIsHelpOpen(true);
      }
    };
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [isHelpOpen, isNickDialogOpen, pendingPdfFile, savedNick, handleToggleTheme]);

  const { scrollX, scrollY, zoom: zoomValue } = viewport;

  const excalidrawInitialData = useMemo(
    () => ({
      appState: {
        exportEmbedScene: true,
        penMode: false,
        penDetected: false,
        viewBackgroundColor: "transparent",
        currentItemStrokeColor: BOARD_STROKE_COLORS[0].hex,
        currentItemStrokeWidth: 1,
        gridModeEnabled: false,
        objectsSnapModeEnabled: true,
      },
    }),
    [],
  );

  const excalidrawUIOptions = useMemo(
    () => ({
      canvasActions: {
        loadScene: false,
        saveToActiveFile: false,
        export: { saveFileToDisk: true },
        changeViewBackgroundColor: true,
        clearCanvas: true,
        toggleTheme: false,
      },
    }),
    [],
  );

  const handleExcalidrawApi = useCallback((api: unknown) => {
    const typedApi = api as ExcalidrawImperativeAPILike;
    excalidrawApiRef.current = typedApi;

    // Defer action registration and initial updateScene until after Excalidraw's _App finishes mounting
    // (avoids calling setState inside _App constructor and guarantees unified actions override registerAll).
    window.setTimeout(() => {
      if (excalidrawApiRef.current !== typedApi) {
        return;
      }

      registerUnifiedBoardActions(typedApi);

      const seq = ++applyRemoteSeqRef.current;
      isApplyingRemoteRef.current = true;
      try {
        const hasPendingElements = Boolean(
          latestElementsRef.current && latestElementsRef.current.length > 0,
        );
        const safeElements = hasPendingElements
          ? ensureBindableElements(
              restoreElements(
                latestElementsRef.current as unknown as Parameters<typeof restoreElements>[0],
                null,
              ),
            ).elements
          : undefined;

        typedApi.updateScene({
          ...(safeElements ? { elements: safeElements } : {}),
          appState: {
            gridModeEnabled: false,
            objectsSnapModeEnabled: true,
            viewBackgroundColor: "transparent",
            currentItemStrokeColor: BOARD_STROKE_COLORS[0].hex,
            currentItemStrokeWidth: 1,
          },
          ...(CaptureUpdateAction && "NEVER" in CaptureUpdateAction
            ? { captureUpdate: (CaptureUpdateAction as { NEVER: unknown }).NEVER }
            : {}),
        });

        if (safeElements) {
          const applied = typedApi.getSceneElementsIncludingDeleted?.() ?? safeElements;
          latestElementsRef.current = applied;
          collabClientRef.current?.versionTracker.markSynced(applied);

          const existingFiles = typedApi.getFiles?.() || {};
          const needed: string[] = [];
          for (const el of safeElements) {
            if (
              !el.isDeleted &&
              el.type === "image" &&
              typeof el.fileId === "string" &&
              el.fileId &&
              !existingFiles[el.fileId]
            ) {
              needed.push(el.fileId);
            }
          }
          if (needed.length > 0) {
            downloadManagerRef.current?.requestFiles(needed);
          }
        }
      } finally {
        queueMicrotask(() => {
          if (applyRemoteSeqRef.current === seq) {
            isApplyingRemoteRef.current = false;
          }
        });
      }
    }, 0);
  }, []);

  const handleExcalidrawChange = useCallback(
    (
      elements: readonly unknown[],
      currentAppState: unknown,
      files: Record<string, { dataURL?: string; mimeType?: string }> | null | undefined,
    ) => {
      // Preserve whether THIS callback was triggered by remote sync vs a genuine local user edit
      // so internal local fixups (eraser image protection / bindable normalization) never suppress sync.
      const isRemoteOrigin = isApplyingRemoteRef.current;
      let typedElements = elements as readonly ExcalidrawElementLike[];

      // Defense-in-depth: protect live images if Excalidraw's built-in eraser ever runs
      const activeToolType = (currentAppState as { activeTool?: { type?: string } } | undefined)
        ?.activeTool?.type;
      const eraserResult = protectImagesFromEraser(
        latestElementsRef.current,
        typedElements,
        activeToolType,
      );
      if (eraserResult.restoredAny) {
        typedElements = eraserResult.elements;
        const seq = ++applyRemoteSeqRef.current;
        isApplyingRemoteRef.current = true;
        try {
          excalidrawApiRef.current?.updateScene({
            elements: eraserResult.elements,
            ...(CaptureUpdateAction && "NEVER" in CaptureUpdateAction
              ? { captureUpdate: (CaptureUpdateAction as { NEVER: unknown }).NEVER }
              : {}),
          });
        } finally {
          queueMicrotask(() => {
            if (applyRemoteSeqRef.current === seq) {
              isApplyingRemoteRef.current = false;
            }
          });
        }
      }

      const elementsChanged = typedElements !== lastCountedElementsRef.current;

      // Detect when user finishes editing text (blur/commit) and flush immediately
      const curEditing = (currentAppState as { editingTextElement?: { id?: string } } | undefined)
        ?.editingTextElement;
      const currentEditingTextId = curEditing?.id ?? null;
      const wasEditingTextId = previousEditingTextIdRef.current;
      previousEditingTextIdRef.current = currentEditingTextId;

      if (wasEditingTextId && !currentEditingTextId && !isRemoteOrigin) {
        collabClientRef.current?.queueSceneUpdate(typedElements);
        collabClientRef.current?.flushSceneOnPointerRelease(typedElements);
      }

      const curAppState = currentAppState as Record<string, unknown>;

      // Eraser fast-path: skip bindable normalization, counting, and scene updates when elements are unchanged
      if (activeToolType !== "eraser" && !isRemoteOrigin && elementsChanged) {
        const bindResult = ensureBindableElements(typedElements, currentEditingTextId, false);
        if (bindResult.changed) {
          typedElements = bindResult.elements;
          const seq = ++applyRemoteSeqRef.current;
          isApplyingRemoteRef.current = true;
          try {
            excalidrawApiRef.current?.updateScene({
              elements: bindResult.elements,
              ...(CaptureUpdateAction && "NEVER" in CaptureUpdateAction
                ? { captureUpdate: (CaptureUpdateAction as { NEVER: unknown }).NEVER }
                : {}),
            });
          } finally {
            queueMicrotask(() => {
              if (applyRemoteSeqRef.current === seq) {
                isApplyingRemoteRef.current = false;
              }
            });
          }
        }
      }

      const nextScrollX = typeof curAppState.scrollX === "number" ? curAppState.scrollX : 0;
      const nextScrollY = typeof curAppState.scrollY === "number" ? curAppState.scrollY : 0;
      const zObj = curAppState.zoom as { value?: number } | undefined;
      const nextZoom = zObj && typeof zObj.value === "number" && zObj.value > 0 ? zObj.value : 1;

      syncViewportState(nextScrollX, nextScrollY, nextZoom);

      // If follower manually moves or zooms the viewport beyond sub-pixel/rounding jitter, detach from the leader
      if (
        followingLeaderRef.current &&
        !isDetachedRef.current &&
        !isApplyingFollowerSyncRef.current
      ) {
        const target = lastFollowerTargetRef.current;
        const matchesLeaderTarget =
          target !== null &&
          Math.abs(nextScrollX - target.scrollX) <= 2 &&
          Math.abs(nextScrollY - target.scrollY) <= 2 &&
          Math.abs(nextZoom - target.zoom) <= 0.02;

        if (!matchesLeaderTarget) {
          const prevAppState = latestAppStateRef.current;
          const prevScrollX = typeof prevAppState.scrollX === "number" ? prevAppState.scrollX : 0;
          const prevScrollY = typeof prevAppState.scrollY === "number" ? prevAppState.scrollY : 0;
          const prevZObj = prevAppState.zoom as { value?: number } | undefined;
          const prevZoom =
            prevZObj && typeof prevZObj.value === "number" && prevZObj.value > 0
              ? prevZObj.value
              : 1;
          if (
            Math.abs(nextScrollX - prevScrollX) > 2 ||
            Math.abs(nextScrollY - prevScrollY) > 2 ||
            Math.abs(nextZoom - prevZoom) > 0.02
          ) {
            setIsDetached(true);
          }
        }
      }

      // If current user is leading, broadcast visible world box so tablets/monitors fit cleanly (<= 10 Hz)
      if (isLeadingRef.current) {
        const prevSent = lastBroadcastViewportRef.current;
        const cameraChanged =
          !prevSent ||
          Math.abs(nextScrollX - prevSent.scrollX) > 0.5 ||
          Math.abs(nextScrollY - prevSent.scrollY) > 0.5 ||
          Math.abs(nextZoom - prevSent.zoom) > 0.005;
        const nowMs = Date.now();
        if (cameraChanged && nowMs - lastViewportBroadcastRef.current >= 100) {
          lastViewportBroadcastRef.current = nowMs;
          lastBroadcastViewportRef.current = {
            scrollX: nextScrollX,
            scrollY: nextScrollY,
            zoom: nextZoom,
          };
          const rect = document.querySelector(".board-canvas-container")?.getBoundingClientRect();
          const w = rect?.width ?? window.innerWidth;
          const h = rect?.height ?? Math.max(200, window.innerHeight - 44);
          const visibleWidth = w / nextZoom;
          const visibleHeight = h / nextZoom;
          const centerX = visibleWidth / 2 - nextScrollX;
          const centerY = visibleHeight / 2 - nextScrollY;
          collabClientRef.current?.sendViewportSync(
            true,
            nextScrollX,
            nextScrollY,
            nextZoom,
            centerX,
            centerY,
            visibleWidth,
            visibleHeight,
          );
        }
      }

      latestElementsRef.current = typedElements;
      latestAppStateRef.current = curAppState;
      if (elementsChanged) {
        lastCountedElementsRef.current = typedElements;
        setSceneElementCount(typedElements.filter((el) => el.isDeleted !== true).length);
        if (!isRemoteOrigin) {
          collabClientRef.current?.queueSceneUpdate(typedElements);
        }
      }

      // T4: Upload any newly added local files (only when the files map reference changed)
      const activeBoardId = boardIdRef.current;
      if (files && files !== lastProcessedFilesRef.current) {
        lastProcessedFilesRef.current = files;
        for (const [fId, fileObj] of Object.entries(files)) {
          if (
            /^[0-9a-f]{40}$/.test(fId) &&
            !isFileUploaded(fId, activeBoardId) &&
            fileObj &&
            typeof fileObj.dataURL === "string"
          ) {
            try {
              const blob = dataUrlToBlob(fileObj.dataURL);
              blob
                .arrayBuffer()
                .then((buf) => {
                  uploadBoardFile(activeBoardId, fId, fileObj.mimeType || "image/webp", buf, () => {
                    setBannerError(RU_STRINGS.imageQuotaExceededError);
                  })
                    .then((uploaded) => {
                      if (uploaded) {
                        collabClientRef.current?.sendFileUploaded(fId);
                      }
                    })
                    .catch(() => {
                      setBannerError(RU_STRINGS.imageUploadError);
                    });
                })
                .catch(() => {});
            } catch {
              // ignore malformed data url
            }
          }
        }
      }
    },
    [syncViewportState],
  );

  const handlePointerUpdate = useCallback(
    (payload: {
      pointer: { x: number; y: number; tool?: CursorToolKind };
      button: "down" | "up";
    }) => {
      const tool: CursorToolKind = payload.pointer.tool === "laser" ? "laser" : "pointer";
      collabClientRef.current?.queueCursorUpdate(
        payload.pointer.x,
        payload.pointer.y,
        activePointerKindRef.current,
        tool,
        payload.button,
      );
      if (payload.button === "up") {
        collabClientRef.current?.flushSceneOnPointerRelease(latestElementsRef.current);
      }
    },
    [],
  );

  return (
    <main
      className={`board-viewport ${isTeacher ? "board-role-teacher" : "board-role-student"}`}
      data-theme={boardTheme}
      aria-label={RU_STRINGS.canvasAriaLabel}
      data-testid="board-viewport"
      data-scene-elements-count={sceneElementCount}
    >
      {/* Top status bar with Undo/Redo, colors, connection status, and teacher-only controls */}
      <header className="board-top-bar" data-testid="board-top-bar">
        <div className="board-top-bar-left">
          <div className="board-brand" title={RU_STRINGS.appTitle}>
            <PoleLogo size={20} />
            <span className="board-brand-name">{RU_STRINGS.brandName}</span>
          </div>

          {statusText && (
            <div
              className={`board-status-pill board-status-${connectionStatus}`}
              data-testid="connection-status-banner"
              role="status"
              aria-live="polite"
            >
              <span className="board-status-dot" />
              <span>{statusText}</span>
            </div>
          )}

          <div
            className="board-history-group"
            role="group"
            aria-label={RU_STRINGS.historyActionsAriaLabel}
          >
            <button
              type="button"
              className="board-icon-btn"
              onClick={() => triggerExcalidrawHistory("undo")}
              title={RU_STRINGS.undoButtonTitle}
              aria-label={RU_STRINGS.undoButtonLabel}
              data-testid="board-undo-button"
            >
              ↶
            </button>
            <button
              type="button"
              className="board-icon-btn"
              onClick={() => triggerExcalidrawHistory("redo")}
              title={RU_STRINGS.redoButtonTitle}
              aria-label={RU_STRINGS.redoButtonLabel}
              data-testid="board-redo-button"
            >
              ↷
            </button>
          </div>

          {collaborators.length > 0 && (
            <div className="board-collab-dropdown-wrapper">
              <button
                ref={collabButtonRef}
                type="button"
                className="board-top-chip"
                onClick={toggleCollabDropdown}
                data-testid="collaborators-counter"
                aria-haspopup="true"
                aria-expanded={isCollabDropdownOpen}
              >
                {RU_STRINGS.collaboratorsCountPrefix} {collaborators.length}
              </button>
            </div>
          )}
        </div>

        <div className="board-top-bar-right">
          {isTeacher && (
            <button
              type="button"
              className={`board-top-chip ${isLeading ? "board-top-chip-active" : ""}`}
              onClick={() => {
                const nextLeading = !isLeading;
                setIsLeading(nextLeading);
                const liveState =
                  excalidrawApiRef.current?.getAppState?.() ?? latestAppStateRef.current;
                const sX = typeof liveState.scrollX === "number" ? liveState.scrollX : scrollX;
                const sY = typeof liveState.scrollY === "number" ? liveState.scrollY : scrollY;
                const zObj = liveState.zoom as { value?: number } | undefined;
                const zVal =
                  zObj && typeof zObj.value === "number" && zObj.value > 0 ? zObj.value : zoomValue;
                const rect = document
                  .querySelector(".board-canvas-container")
                  ?.getBoundingClientRect();
                const w = rect?.width ?? containerSize.width;
                const h = rect?.height ?? containerSize.height;
                const visibleWidth = w / zVal;
                const visibleHeight = h / zVal;
                const centerX = visibleWidth / 2 - sX;
                const centerY = visibleHeight / 2 - sY;
                lastBroadcastViewportRef.current = nextLeading
                  ? { scrollX: sX, scrollY: sY, zoom: zVal }
                  : null;
                lastViewportBroadcastRef.current = Date.now();
                collabClientRef.current?.sendViewportSync(
                  nextLeading,
                  sX,
                  sY,
                  zVal,
                  centerX,
                  centerY,
                  visibleWidth,
                  visibleHeight,
                );
              }}
              data-testid="follow-mode-toggle"
              title={isLeading ? RU_STRINGS.followModeToggleOff : RU_STRINGS.followModeToggleOn}
            >
              {isLeading ? RU_STRINGS.followModeToggleOff : RU_STRINGS.followModeToggleOn}
            </button>
          )}
          {savedNick && (
            <button
              type="button"
              className="board-top-chip"
              onClick={handleOpenNickDialog}
              aria-label={RU_STRINGS.changeNickButtonAriaLabel}
              data-testid="change-nick-button"
            >
              {RU_STRINGS.changeNickButtonPrefix} <strong>{savedNick}</strong>
            </button>
          )}

          <button
            type="button"
            className={`board-top-chip ${isLibraryOpen ? "board-top-chip-active" : ""}`}
            aria-pressed={isLibraryOpen}
            onClick={() => setIsLibraryOpen((open) => !open)}
            title={RU_STRINGS.libraryButtonTitle}
            data-testid="pole-library-button"
          >
            {RU_STRINGS.libraryButtonLabel}
          </button>

          <button
            type="button"
            className={`board-top-chip ${penMode ? "board-top-chip-active" : ""}`}
            onClick={handleTogglePenMode}
            title={RU_STRINGS.penModeToggleTitle}
            data-testid="pen-mode-toggle"
          >
            {penMode ? RU_STRINGS.penModeActiveLabel : RU_STRINGS.penModeAutoLabel}
          </button>

          {isTeacher && (
            <>
              <button
                type="button"
                className="board-top-chip"
                onClick={() => pdfInputRef.current?.click()}
                title={RU_STRINGS.importPdfTitle}
                data-testid="import-pdf-button"
              >
                {RU_STRINGS.importPdfButton}
              </button>

              <button
                type="button"
                className="board-top-chip"
                onClick={handleSaveExcalidrawFile}
                title={RU_STRINGS.saveExcalidrawFileTitle}
                data-testid="save-excalidraw-button"
              >
                {RU_STRINGS.saveExcalidrawFileButton}
              </button>

              <button
                type="button"
                className="board-top-chip"
                onClick={() => fileInputRef.current?.click()}
                title={RU_STRINGS.openExcalidrawFileTitle}
                data-testid="open-excalidraw-button"
              >
                {RU_STRINGS.openExcalidrawFileButton}
              </button>

              <a
                href="/teacher"
                className="board-top-chip"
                title={RU_STRINGS.goToTeacherCabinet}
                data-testid="teacher-cabinet-link"
              >
                {RU_STRINGS.teacherCabinetShortLabel}
              </a>
            </>
          )}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".excalidraw,application/json"
          className="board-hidden-file-input"
          onChange={handleOpenExcalidrawFileChange}
          data-testid="excalidraw-file-input"
        />
        <input
          ref={pdfInputRef}
          type="file"
          accept=".pdf,application/pdf"
          className="board-hidden-file-input"
          onChange={handlePdfFileInputChange}
          data-testid="pdf-file-input"
        />
      </header>

      {activeErrorText && (
        <div className="board-toast-error" role="alert" data-testid="board-error-banner">
          {activeErrorText}
        </div>
      )}

      {/* Canvas wrapper: pointer capture is scoped strictly to the canvas container so UI header and modal buttons are never blocked */}
      <div
        className={`board-canvas-container${isLibraryOpen ? " board-library-open" : ""}`}
        onPointerDownCapture={handleCanvasPointerDownCapture}
        onPointerMoveCapture={handleCanvasPointerMoveCapture}
        onPointerUpCapture={handleCanvasPointerUpCapture}
        onPointerCancelCapture={handleCanvasPointerCancel}
        onPasteCapture={(e) => {
          const items = e.clipboardData?.items;
          if (items) {
            for (let i = 0; i < items.length; i++) {
              const item = items[i];
              if (item && item.type.startsWith("image/")) {
                const file = item.getAsFile();
                if (file) {
                  e.preventDefault();
                  e.stopPropagation();
                  insertImageFile(file);
                  return;
                }
              }
            }
          }
          const files = e.clipboardData?.files;
          if (files && files.length > 0) {
            const file = files[0];
            if (file && file.type.startsWith("image/")) {
              e.preventDefault();
              e.stopPropagation();
              insertImageFile(file);
            }
          }
        }}
        onDragOverCapture={(e) => {
          if (e.dataTransfer?.types?.includes("Files")) {
            e.preventDefault();
          }
        }}
        onDropCapture={(e) => {
          const files = e.dataTransfer?.files;
          if (files && files.length > 0) {
            const file = files[0];
            if (
              file &&
              (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf"))
            ) {
              e.preventDefault();
              e.stopPropagation();
              setPendingPdfFile(file);
              return;
            }
            if (file && file.type.startsWith("image/")) {
              e.preventDefault();
              e.stopPropagation();
              insertImageFile(file, e.clientX, e.clientY);
            }
          }
        }}
      >
        {/* T5.1: Visual grid/dots/clean background updated directly via DOM ref (zero React re-renders during solo pan/zoom) */}
        <div
          ref={visualGridRef}
          className="board-visual-grid"
          data-pattern={canvasPattern}
          aria-hidden="true"
          data-testid="board-visual-grid"
        />

        {/* T5.1: Follow Mode active / re-attach banner scoped inside canvas so it never overlaps the top bar */}
        {followingLeader && !isDetached && (
          <div className="board-follow-banner" data-testid="follow-mode-banner">
            <span>
              {RU_STRINGS.followModeBanner} <strong>{followingLeader.nick}</strong>
            </span>
            <button
              type="button"
              className="board-follow-detach-btn"
              onClick={() => setIsDetached(true)}
              data-testid="follow-mode-detach-btn"
            >
              {RU_STRINGS.followModeDetach}
            </button>
          </div>
        )}
        {followingLeader && isDetached && (
          <div
            className="board-follow-banner board-follow-banner-detached"
            data-testid="follow-mode-reattach-banner"
          >
            <button
              type="button"
              className="board-follow-detach-btn"
              onClick={() => {
                setIsDetached(false);
                const target = lastFollowerTargetRef.current;
                if (target) {
                  isApplyingFollowerSyncRef.current = true;
                  excalidrawApiRef.current?.updateScene({
                    appState: {
                      scrollX: target.scrollX,
                      scrollY: target.scrollY,
                      zoom: { value: target.zoom },
                    },
                  });
                  syncViewportState(target.scrollX, target.scrollY, target.zoom);
                  if (followerSyncTimeoutRef.current !== null) {
                    clearTimeout(followerSyncTimeoutRef.current);
                  }
                  followerSyncTimeoutRef.current = setTimeout(() => {
                    followerSyncTimeoutRef.current = null;
                    isApplyingFollowerSyncRef.current = false;
                  }, 300);
                }
              }}
              data-testid="follow-mode-reattach-btn"
            >
              {RU_STRINGS.followModeReattach} {followingLeader.nick}
            </button>
          </div>
        )}

        {/* Lightweight spatial-eraser trail & pending-deletion highlight overlay (zero Excalidraw static redraws) */}
        <canvas
          ref={eraserCanvasRef}
          className="board-eraser-overlay"
          aria-hidden="true"
          data-testid="board-eraser-overlay"
        />

        <RemoteOverlays
          remoteCursors={remoteCursors}
          scrollX={scrollX}
          scrollY={scrollY}
          zoomValue={zoomValue}
          containerWidth={containerSize.width}
          containerHeight={containerSize.height}
          onJumpToUser={handleJumpToUser}
        />

        <Excalidraw
          langCode={RU_LOCALE_CODE}
          theme="light"
          isCollaborating={true}
          generateIdForFile={handleGenerateIdForFile}
          excalidrawAPI={handleExcalidrawApi}
          initialData={excalidrawInitialData}
          UIOptions={excalidrawUIOptions}
          onChange={handleExcalidrawChange as never}
          onPointerUpdate={handlePointerUpdate}
        >
          <MainMenu>
            <MainMenu.DefaultItems.SaveAsImage />
            <MainMenu.DefaultItems.ClearCanvas />
            <MainMenu.Item
              onSelect={handleToggleTheme}
              shortcut="Shift+Alt+D"
              data-testid="toggle-theme"
            >
              {boardTheme === "dark"
                ? RU_STRINGS.themeSwitchToLight
                : RU_STRINGS.themeSwitchToEvening}
            </MainMenu.Item>
            <MainMenu.DefaultItems.ChangeCanvasBackground />
            <MainMenu.Separator />
            <MainMenu.Item
              onSelect={() => handleSelectCanvasPattern("grid")}
              data-testid="pattern-grid"
            >
              {canvasPattern === "grid" ? "✓ " : ""}
              {RU_STRINGS.canvasPatternGrid}
            </MainMenu.Item>
            <MainMenu.Item
              onSelect={() => handleSelectCanvasPattern("dots")}
              data-testid="pattern-dots"
            >
              {canvasPattern === "dots" ? "✓ " : ""}
              {RU_STRINGS.canvasPatternDots}
            </MainMenu.Item>
            <MainMenu.Item
              onSelect={() => handleSelectCanvasPattern("clean")}
              data-testid="pattern-clean"
            >
              {canvasPattern === "clean" ? "✓ " : ""}
              {RU_STRINGS.canvasPatternClean}
            </MainMenu.Item>
          </MainMenu>
          <WelcomeScreen>
            <WelcomeScreen.Center>
              <WelcomeScreen.Center.Heading>{RU_STRINGS.appTitle}</WelcomeScreen.Center.Heading>
            </WelcomeScreen.Center>
          </WelcomeScreen>
        </Excalidraw>

        <Suspense fallback={null}>
          <StemLibraryDrawer
            isOpen={isLibraryOpen}
            onClose={() => setIsLibraryOpen(false)}
            getInsertCenter={handleGetLibraryInsertCenter}
            onInsertElements={handleInsertLibraryElements}
            getSelectedElements={handleGetSelectedForPreset}
            normalizeElements={handleNormalizeLibraryElements}
          />
        </Suspense>

        <button
          type="button"
          className="pole-help-button"
          onClick={() => setIsHelpOpen(true)}
          title={RU_STRINGS.helpButtonTitle}
          aria-label={RU_STRINGS.helpButtonAriaLabel}
          data-testid="pole-help-button"
        >
          ?
        </button>
      </div>

      {isCollabDropdownOpen && collabMenuPos && collaborators.length > 0 && (
        <div
          ref={collabMenuRef}
          className="board-collab-dropdown-menu"
          role="menu"
          aria-label={RU_STRINGS.collaboratorsCountPrefix}
          style={{ top: collabMenuPos.top, left: collabMenuPos.left }}
          data-testid="collaborators-dropdown"
        >
          {collaborators.map((c) => {
            const cursor = remoteCursors.find((rc) => rc.clientId === c.client_id);
            const userColor = cursor?.color ?? pickCollaboratorColor(c.client_id);
            return (
              <button
                key={c.client_id}
                type="button"
                role="menuitem"
                className="board-collab-item"
                disabled={!cursor}
                onClick={() => {
                  if (cursor) {
                    handleJumpToUser(cursor.x, cursor.y);
                    setIsCollabDropdownOpen(false);
                  }
                }}
              >
                <span className="board-collab-user">
                  <span
                    className="board-collab-dot"
                    style={{ backgroundColor: userColor }}
                    aria-hidden="true"
                  />
                  <span className="board-collab-nick">{c.nick}</span>
                </span>
                {cursor && (
                  <span style={{ fontSize: 11, color: "var(--pole-text-muted)", flexShrink: 0 }}>
                    {RU_STRINGS.jumpToUserAction}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {isHelpOpen && (
        <div
          className="board-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pole-help-title"
          data-testid="pole-help-modal"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setIsHelpOpen(false);
            }
          }}
        >
          <div className="board-dialog-card pole-help-modal">
            <div className="pole-help-header">
              <div className="board-dialog-brand">
                <PoleLogo size={24} />
                <h2 id="pole-help-title" className="board-dialog-title">
                  {RU_STRINGS.helpModalTitle}
                </h2>
              </div>
              <button
                type="button"
                className="board-pdf-close-btn"
                autoFocus
                onClick={() => setIsHelpOpen(false)}
                aria-label={RU_STRINGS.helpModalClose}
                data-testid="pole-help-close"
              >
                ×
              </button>
            </div>
            <div className="pole-help-sections">
              <section className="pole-help-section">
                <h3 className="pole-help-section-title">{RU_STRINGS.helpNavTitle}</h3>
                <ul className="pole-help-list">
                  <li>
                    <span>{RU_STRINGS.helpNavWheel}</span>
                  </li>
                  <li>
                    <span>{RU_STRINGS.helpNavPan}</span>
                    <kbd className="pole-help-kbd">H</kbd>
                  </li>
                  <li>
                    <span>{RU_STRINGS.helpNavTablet}</span>
                  </li>
                </ul>
              </section>
              <section className="pole-help-section">
                <h3 className="pole-help-section-title">{RU_STRINGS.helpToolsTitle}</h3>
                <ul className="pole-help-list">
                  <li>
                    <span>{RU_STRINGS.helpToolSelect}</span>
                    <kbd className="pole-help-kbd">V / 1</kbd>
                  </li>
                  <li>
                    <span>{RU_STRINGS.helpToolPen}</span>
                    <kbd className="pole-help-kbd">P / 7</kbd>
                  </li>
                  <li>
                    <span>{RU_STRINGS.helpToolText}</span>
                    <kbd className="pole-help-kbd">T / 8</kbd>
                  </li>
                  <li>
                    <span>{RU_STRINGS.helpToolEraser}</span>
                    <kbd className="pole-help-kbd">E / 0</kbd>
                  </li>
                  <li>
                    <span>{RU_STRINGS.helpToolLaser}</span>
                    <kbd className="pole-help-kbd">K</kbd>
                  </li>
                  <li>
                    <span>{RU_STRINGS.helpToolHistory}</span>
                    <kbd className="pole-help-kbd">Ctrl+Z / Ctrl+Shift+Z</kbd>
                  </li>
                </ul>
              </section>
              <section className="pole-help-section">
                <h3 className="pole-help-section-title">{RU_STRINGS.helpFilesTitle}</h3>
                <ul className="pole-help-list">
                  <li>
                    <span>{RU_STRINGS.helpFilesPaste}</span>
                  </li>
                  <li>
                    <span>{RU_STRINGS.helpFilesPdf}</span>
                  </li>
                  <li>
                    <span>{RU_STRINGS.helpFilesDelete}</span>
                  </li>
                </ul>
              </section>
            </div>
            <div className="board-dialog-actions">
              <button
                type="button"
                className="board-btn board-btn-primary"
                onClick={() => setIsHelpOpen(false)}
              >
                {RU_STRINGS.helpModalClose}
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingPdfFile && (
        <PdfImportModal
          file={pendingPdfFile}
          onClose={() => setPendingPdfFile(null)}
          onInsertPages={handleInsertPdfPages}
        />
      )}

      {/* Modal dialog for entering or changing the user's board nickname */}
      {isNickDialogOpen && (
        <div
          className="board-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="nick-dialog-title"
          data-testid="nick-dialog"
        >
          <form className="board-dialog-card" onSubmit={handleNickSubmit}>
            <div className="board-dialog-brand">
              <PoleLogo size={28} />
              <span className="board-dialog-brand-name">{RU_STRINGS.brandName}</span>
            </div>
            <h2 id="nick-dialog-title" className="board-dialog-title">
              {RU_STRINGS.nickDialogTitle}
            </h2>
            <p className="board-dialog-subtitle">{RU_STRINGS.nickDialogSubtitle}</p>
            <label htmlFor="board-nick-input" className="board-input-label">
              {RU_STRINGS.nickInputLabel}
            </label>
            <input
              id="board-nick-input"
              type="text"
              className="board-text-input"
              value={nickDraft}
              onChange={(e) => setNickDraft(e.target.value)}
              placeholder={RU_STRINGS.nickInputPlaceholder}
              maxLength={32}
              autoFocus
              data-testid="nick-input"
            />
            {nickError && (
              <p className="board-input-error" role="alert" data-testid="nick-error">
                {nickError}
              </p>
            )}
            <div className="board-dialog-actions">
              {savedNick && (
                <button
                  type="button"
                  className="board-btn board-btn-secondary"
                  onClick={() => setIsNickDialogOpen(false)}
                >
                  {RU_STRINGS.nickCancelButton}
                </button>
              )}
              <button
                type="submit"
                className="board-btn board-btn-primary"
                data-testid="nick-submit-button"
              >
                {RU_STRINGS.nickSubmitButton}
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}
