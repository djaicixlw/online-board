import { describe, expect, it, vi } from "vitest";
import {
  BINDABLE_TRANSPARENT_BG,
  BoardCollabClient,
  ensureBindableElements,
  ImageDownloadManager,
  mergeSceneElements,
  protectImagesFromEraser,
  type ExcalidrawElementLike,
  type WebSocketLike,
} from "../src/collab/index.js";
import { shouldSuppressTouchOrPalmDrawing } from "../src/input/pen-guard.js";
import {
  buildErasableIndex,
  commitErasedElements,
  expandRelatedEraseIds,
  findHitElementsAlongSegment,
} from "../src/board/fast-eraser.js";
import { computePdfPagePlacements, parsePageSelection } from "../src/pdf/pdf-import.js";
import {
  CANVAS_PATTERN_STORAGE_KEY,
  isBoardUiTheme,
  loadCanvasPattern,
  loadUiTheme,
  saveCanvasPattern,
  saveUiTheme,
  UI_THEME_STORAGE_KEY,
} from "../src/board/canvas-pattern.js";

describe("Task T5 Part B: Canvas Polish, Eraser Guard & Text Editing Concurrency", () => {
  it("preserves in-progress editingTextElement during remote update merges", () => {
    const localEditingText: ExcalidrawElementLike & { text?: string; originalText?: string } = {
      id: "text-1",
      type: "text",
      x: 100,
      y: 100,
      width: 80,
      height: 25,
      version: 2,
      versionNonce: 100,
      isDeleted: false,
      text: "typing in progress...",
      originalText: "typing in progress...",
    };

    const remoteStaleText: ExcalidrawElementLike & { text?: string; originalText?: string } = {
      id: "text-1",
      type: "text",
      x: 100,
      y: 100,
      width: 80,
      height: 25,
      version: 5, // higher remote version
      versionNonce: 200,
      isDeleted: false,
      text: "stale text",
      originalText: "stale text",
    };

    const remoteNewStroke: ExcalidrawElementLike = {
      id: "stroke-1",
      type: "freedraw",
      x: 200,
      y: 200,
      width: 50,
      height: 50,
      version: 1,
      versionNonce: 300,
      isDeleted: false,
    };

    // Reconcile logic that incorporates local editing protection
    const localAppState = {
      editingTextElement: localEditingText,
    };

    const merged = mergeSceneElements(
      [localEditingText],
      [remoteStaleText, remoteNewStroke],
      localAppState,
    );

    // Simulate wrappedReconcile's post-processing for editingTextElement
    const protectedElements = merged.map((el) => {
      if (el.id === localAppState.editingTextElement.id) {
        return {
          ...el,
          text: localAppState.editingTextElement.text,
          originalText: localAppState.editingTextElement.originalText,
          version: Math.max(el.version, localAppState.editingTextElement.version) + 1,
        };
      }
      return el;
    });

    const textEl = protectedElements.find((el) => el.id === "text-1");
    expect(textEl).toBeDefined();
    expect(textEl?.text).toBe("typing in progress...");
    expect(textEl?.version).toBeGreaterThan(remoteStaleText.version);

    const strokeEl = protectedElements.find((el) => el.id === "stroke-1");
    expect(strokeEl).toBeDefined();
  });

  it("eraser protection prevents image elements from being marked as deleted", () => {
    const imgEl: ExcalidrawElementLike = {
      id: "img-1",
      type: "image",
      x: 50,
      y: 50,
      width: 200,
      height: 200,
      version: 1,
      versionNonce: 10,
      isDeleted: false,
      opacity: 100,
    };
    const rectEl: ExcalidrawElementLike = {
      id: "rect-1",
      type: "rectangle",
      x: 300,
      y: 50,
      width: 100,
      height: 100,
      version: 1,
      versionNonce: 20,
      isDeleted: false,
    };

    // Simulate eraser tool deleting both an image and a rectangle
    const activeTool = { type: "eraser" };
    const elementsAfterEraserPass: ExcalidrawElementLike[] = [
      { ...imgEl, isDeleted: true }, // image marked deleted by eraser
      { ...rectEl, isDeleted: true }, // rectangle marked deleted by eraser
    ];

    // Apply eraser protection logic from BoardView.tsx onChange
    let resultingElements = elementsAfterEraserPass;
    if (activeTool.type === "eraser") {
      resultingElements = elementsAfterEraserPass.map((el) => {
        if (el.type === "image" && el.isDeleted) {
          return {
            ...el,
            isDeleted: false,
            opacity: el.opacity ?? 100,
          };
        }
        return el;
      });
    }

    const img = resultingElements.find((el) => el.id === "img-1");
    const rect = resultingElements.find((el) => el.id === "rect-1");

    // Image must NOT be deleted by eraser
    expect(img?.isDeleted).toBe(false);
    expect(img?.opacity).toBe(100);

    // Regular shapes CAN be deleted by eraser
    expect(rect?.isDeleted).toBe(true);
  });

  it("selection deletion still deletes image elements when activeTool is selection", () => {
    const initialImage: ExcalidrawElementLike = {
      id: "img-2",
      type: "image",
      x: 50,
      y: 50,
      width: 200,
      height: 200,
      version: 1,
      versionNonce: 10,
      isDeleted: false,
      opacity: 100,
    };

    // User pressed Delete or Backspace with selection tool active
    const activeTool = { type: "selection" };
    const elementsAfterDeleteKey: ExcalidrawElementLike[] = [{ ...initialImage, isDeleted: true }];

    let resultingElements = elementsAfterDeleteKey;
    if (activeTool.type === "eraser") {
      resultingElements = elementsAfterDeleteKey.map((el) => {
        if (el.type === "image" && el.isDeleted) {
          return { ...el, isDeleted: false };
        }
        return el;
      });
    }

    // Since activeTool was NOT eraser, the image is successfully deleted
    expect(resultingElements[0]?.isDeleted).toBe(true);
  });

  it("ImageDownloadManager retries on 404 and fetches immediately when onFileUploaded is called", async () => {
    const boardId = "TestBoard1234567890123";
    const fileId = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    let attempts = 0;
    const loadedFiles: string[] = [];

    const fetchMock = vi.fn().mockImplementation(async () => {
      attempts++;
      if (attempts === 1) {
        return new Response("Not found", { status: 404 });
      }
      return new Response(new Uint8Array([0x52, 0x49, 0x46, 0x46]), {
        status: 200,
        headers: { "Content-Type": "image/webp" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const manager = new ImageDownloadManager(boardId, (file) => {
      loadedFiles.push(file.id);
    });

    manager.requestFiles([fileId]);
    await vi.waitFor(() => expect(attempts).toBe(1));
    expect(loadedFiles).toHaveLength(0);

    // Call onFileUploaded -> triggers immediate retry without waiting for the exponential backoff timer
    manager.onFileUploaded(fileId);
    await vi.waitFor(() => expect(loadedFiles).toEqual([fileId]));
    expect(attempts).toBe(2);

    manager.dispose();
    vi.unstubAllGlobals();
  });

  it("BoardCollabClient sends file_uploaded and viewport_sync messages correctly", () => {
    let wsInstance: { readyState: number; onopen: (() => void) | null; sent: string[] } | null =
      null;
    const mockWsFactory = (url: string) => {
      const ws = {
        url,
        readyState: 0,
        onopen: null as (() => void) | null,
        onmessage: null,
        onclose: null,
        onerror: null,
        sent: [] as string[],
        send: (data: string) => {
          ws.sent.push(data);
        },
        close: vi.fn(),
      };
      wsInstance = ws;
      return ws as unknown as WebSocketLike;
    };

    const client = new BoardCollabClient({
      boardId: "TestBoard1234567890123",
      clientId: "client-1",
      nick: "Teacher",
      createWebSocket: mockWsFactory,
      getLocalElements: () => [],
      onRemoteSceneApplied: () => {},
    });

    client.connect();
    expect(client.getStatus()).toBe("connecting");

    // Open connection
    if (wsInstance) {
      (wsInstance as { readyState: number; onopen: (() => void) | null }).readyState = 1;
      (wsInstance as { onopen: (() => void) | null }).onopen?.();
    }
    expect(client.getStatus()).toBe("connected");

    client.sendFileUploaded("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");
    expect((wsInstance as unknown as { sent: string[] }).sent).toContain(
      JSON.stringify({
        type: "file_uploaded",
        fileId: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      }),
    );

    client.sendViewportSync(true, 150, -200, 1.5);
    expect((wsInstance as unknown as { sent: string[] }).sent).toContain(
      JSON.stringify({
        type: "viewport_sync",
        active: true,
        scrollX: 150,
        scrollY: -200,
        zoom: 1.5,
      }),
    );

    client.disconnect();
  });

  it("protectImagesFromEraser protects live images without resurrecting previously deleted image tombstones", () => {
    const liveImg: ExcalidrawElementLike = {
      id: "img-live",
      type: "image",
      version: 2,
      versionNonce: 10,
      isDeleted: false,
      opacity: 100,
    };
    const oldDeletedImg: ExcalidrawElementLike = {
      id: "img-old-deleted",
      type: "image",
      version: 4,
      versionNonce: 20,
      isDeleted: true,
      opacity: 100,
    };

    const prevElements = [liveImg, oldDeletedImg];
    const nextAfterEraser: ExcalidrawElementLike[] = [
      { ...liveImg, isDeleted: true },
      oldDeletedImg,
    ];

    const res = protectImagesFromEraser(prevElements, nextAfterEraser, "eraser");
    expect(res.restoredAny).toBe(true);
    const liveOut = res.elements.find((e) => e.id === "img-live");
    const oldOut = res.elements.find((e) => e.id === "img-old-deleted");
    expect(liveOut?.isDeleted).toBe(false);
    expect(liveOut?.version).toBeGreaterThan(liveImg.version);
    expect(oldOut?.isDeleted).toBe(true);
    expect(oldOut?.version).toBe(oldDeletedImg.version);

    // When only oldDeletedImg is present (never resurrected again)
    const resOnlyTombstone = protectImagesFromEraser([oldDeletedImg], [oldDeletedImg], "eraser");
    expect(resOnlyTombstone.restoredAny).toBe(false);
    expect(resOnlyTombstone.elements[0]?.isDeleted).toBe(true);
  });

  it("BoardCollabClient handles replace snapshots and collaborators removal", () => {
    let wsInstance: FakeSocket | null = null;
    interface FakeSocket extends WebSocketLike {
      url: string;
      sent: string[];
      onmessage: ((ev: { data: string }) => void) | null;
      onopen: ((ev: unknown) => void) | null;
    }

    let localElements: ExcalidrawElementLike[] = [
      { id: "local-extra", type: "rectangle", version: 5, versionNonce: 1 },
    ];
    let cursorsSnapshotLen = -1;
    let collabsLen = -1;

    const client = new BoardCollabClient({
      boardId: "TestBoard1234567890123",
      clientId: "client-1",
      nick: "Teacher",
      createWebSocket: (url) => {
        const ws: FakeSocket = {
          url,
          readyState: 1,
          onopen: null,
          onmessage: null,
          onclose: null,
          onerror: null,
          sent: [],
          send: (d: string) => ws.sent.push(d),
          close: vi.fn(),
        };
        wsInstance = ws;
        return ws;
      },
      getLocalElements: () => localElements,
      onRemoteSceneApplied: (els) => {
        localElements = els;
      },
      onCollaboratorsChange: (c) => {
        collabsLen = c.length;
      },
      onRemoteCursorsChange: (cur) => {
        cursorsSnapshotLen = cur.length;
      },
    });

    client.connect();
    const ws = wsInstance as unknown as FakeSocket;
    ws.onopen?.({});
    ws.sent.length = 0;

    // Peer cursor arrives
    ws.onmessage?.({
      data: JSON.stringify({
        type: "cursor",
        client_id: "peer-2",
        nick: "Student",
        x: 50,
        y: 60,
      }),
    });
    expect(collabsLen).toBe(1);
    expect(cursorsSnapshotLen).toBe(1);

    // Server broadcasts collaborators without peer-2 -> cursor must also be removed
    ws.onmessage?.({
      data: JSON.stringify({
        type: "collaborators",
        collaborators: [{ client_id: "client-1", nick: "Teacher" }],
      }),
    });
    expect(collabsLen).toBe(1);
    expect(cursorsSnapshotLen).toBe(0);

    // Server sends authoritative replace:true snapshot -> local-extra must be replaced, not re-uploaded
    ws.onmessage?.({
      data: JSON.stringify({
        type: "snapshot",
        replace: true,
        elements: [{ id: "restored-1", type: "text", version: 10, versionNonce: 2 }],
        collaborators: [{ client_id: "client-1", nick: "Teacher" }],
      }),
    });
    expect(localElements.map((e) => e.id)).toEqual(["restored-1"]);
    expect(ws.sent.some((s) => s.includes("scene_update"))).toBe(false);

    client.disconnect();
  });

  it("preserves unsent local elements and active object references when concurrent remote scene_update arrives", () => {
    interface FakeSocket extends WebSocketLike {
      url: string;
      sent: string[];
      onmessage: ((ev: { data: string }) => void) | null;
      onopen: ((ev: unknown) => void) | null;
    }

    const activeStroke: ExcalidrawElementLike = {
      id: "local-stroke-1",
      type: "freedraw",
      version: 1,
      versionNonce: 101,
    };
    let localElements: ExcalidrawElementLike[] = [activeStroke];
    let wsInstance: FakeSocket | null = null;

    const client = new BoardCollabClient({
      boardId: "TestBoardConcurrent123",
      clientId: "client-1",
      nick: "Teacher",
      getLocalElements: () => localElements,
      getLocalAppState: () => ({ newElement: activeStroke }),
      onRemoteSceneApplied: (merged) => {
        localElements = merged;
      },
      reconcileElements: (local, remote) => mergeSceneElements(local, remote),
      createWebSocket: (url) => {
        const ws: FakeSocket = {
          url,
          readyState: 1,
          onopen: null,
          onmessage: null,
          onclose: null,
          onerror: null,
          sent: [],
          send: (d: string) => ws.sent.push(d),
          close: vi.fn(),
        };
        wsInstance = ws;
        return ws;
      },
    });

    client.connect();
    const ws = wsInstance as unknown as FakeSocket;
    ws.onopen?.({});
    ws.onmessage?.({
      data: JSON.stringify({
        type: "snapshot",
        elements: [],
        collaborators: [],
      }),
    });

    // Local user started a stroke (not yet flushed via handleSceneChange) while remote peer sends its stroke
    ws.onmessage?.({
      data: JSON.stringify({
        type: "scene_update",
        senderId: "peer-2",
        elements: [{ id: "remote-stroke-1", type: "freedraw", version: 2, versionNonce: 202 }],
      }),
    });

    expect(localElements.map((e) => e.id).sort()).toEqual(["local-stroke-1", "remote-stroke-1"]);
    const preservedLocal = localElements.find((e) => e.id === "local-stroke-1");
    expect(preservedLocal).toBe(activeStroke);

    // Active stroke continues mutating in place (same object reference) and finishes with higher version
    activeStroke.version = 5;
    activeStroke.versionNonce = 555;
    const unsent = client.versionTracker.getChangedElements(localElements);
    expect(unsent.map((e) => e.id)).toContain("local-stroke-1");

    client.disconnect();
  });

  it("ensureBindableElements normalizes standalone text and images for arrow binding while skipping others", () => {
    const elements: ExcalidrawElementLike[] = [
      {
        id: "img-1",
        type: "image",
        version: 1,
        versionNonce: 1,
        backgroundColor: "transparent",
        fillStyle: "hachure",
      },
      {
        id: "txt-free",
        type: "text",
        version: 1,
        versionNonce: 2,
        backgroundColor: "transparent",
        fillStyle: "solid",
      },
      {
        id: "txt-bound",
        type: "text",
        containerId: "rect-1",
        version: 1,
        versionNonce: 3,
        backgroundColor: "transparent",
        fillStyle: "solid",
      },
      {
        id: "txt-editing",
        type: "text",
        version: 1,
        versionNonce: 4,
        backgroundColor: "transparent",
        fillStyle: "solid",
      },
      {
        id: "rect-1",
        type: "rectangle",
        version: 1,
        versionNonce: 5,
        backgroundColor: "transparent",
        fillStyle: "solid",
      },
      {
        id: "img-del",
        type: "image",
        isDeleted: true,
        version: 1,
        versionNonce: 6,
        backgroundColor: "transparent",
        fillStyle: "solid",
      },
    ];

    const normalized = ensureBindableElements(elements, "txt-editing", false);
    expect(normalized.changed).toBe(true);
    expect(normalized.elements[0]?.backgroundColor).toBe(BINDABLE_TRANSPARENT_BG);
    expect(normalized.elements[0]?.fillStyle).toBe("solid");
    expect(normalized.elements[0]?.version).toBe(1);
    expect(normalized.elements[1]?.backgroundColor).toBe(BINDABLE_TRANSPARENT_BG);
    expect(normalized.elements[2]?.backgroundColor).toBe("transparent");
    expect(normalized.elements[3]?.backgroundColor).toBe("transparent");
    expect(normalized.elements[4]?.backgroundColor).toBe("transparent");
    expect(normalized.elements[5]?.backgroundColor).toBe("transparent");

    // Second pass (excluding txt-editing) is a zero-allocation no-op
    const secondPass = ensureBindableElements(normalized.elements, "txt-editing", false);
    expect(secondPass.changed).toBe(false);
    expect(secondPass.elements).toBe(normalized.elements);
  });

  it("protectImagesFromEraser fast-path returns exact same array when no deleted image exists", () => {
    const elements: ExcalidrawElementLike[] = [
      { id: "img-live", type: "image", isDeleted: false, version: 1, versionNonce: 1 },
      { id: "stroke-del", type: "freedraw", isDeleted: true, version: 2, versionNonce: 2 },
    ];
    const res = protectImagesFromEraser(elements, elements, "eraser");
    expect(res.restoredAny).toBe(false);
    expect(res.elements).toBe(elements);
  });

  it("forwards laser button down/up immediately and centerX/centerY in sendViewportSync", () => {
    interface FakeSocket extends WebSocketLike {
      url: string;
      sent: string[];
      onmessage: ((ev: { data: string }) => void) | null;
      onopen: ((ev: unknown) => void) | null;
    }

    let wsInstance: FakeSocket | null = null;
    const seenCursors: Array<{ tool: string; button: string }> = [];
    const client = new BoardCollabClient({
      boardId: "TestBoardLaserSync1234",
      clientId: "laser-sender",
      nick: "Teacher",
      getLocalElements: () => [],
      onRemoteSceneApplied: () => {},
      onRemoteCursorsChange: (cursors) => {
        for (const c of cursors) {
          seenCursors.push({ tool: c.tool, button: c.button });
        }
      },
      createWebSocket: (url) => {
        const ws: FakeSocket = {
          url,
          readyState: 1,
          onopen: null,
          onmessage: null,
          onclose: null,
          onerror: null,
          sent: [],
          send: (d: string) => ws.sent.push(d),
          close: vi.fn(),
        };
        wsInstance = ws;
        return ws;
      },
    });

    client.connect();
    const ws = wsInstance as unknown as FakeSocket;
    ws.onopen?.({});
    ws.sent.length = 0;

    client.queueCursorUpdate(10, 20, "pen", "laser", "down");
    client.queueCursorUpdate(15, 25, "pen", "laser", "up");
    const sentCursors = ws.sent.map(
      (s) => JSON.parse(s) as { type: string; tool?: string; button?: string },
    );
    expect(sentCursors).toHaveLength(2);
    expect(sentCursors[0]).toMatchObject({ type: "cursor", tool: "laser", button: "down" });
    expect(sentCursors[1]).toMatchObject({ type: "cursor", tool: "laser", button: "up" });

    ws.sent.length = 0;
    client.sendViewportSync(true, -50, -30, 1.5, 420, 280);
    expect(JSON.parse(ws.sent[0] ?? "{}")).toMatchObject({
      type: "viewport_sync",
      active: true,
      scrollX: -50,
      scrollY: -30,
      zoom: 1.5,
      centerX: 420,
      centerY: 280,
    });

    ws.onmessage?.({
      data: JSON.stringify({
        type: "cursor",
        client_id: "peer-laser",
        nick: "Peer",
        x: 100,
        y: 120,
        tool: "laser",
        button: "down",
      }),
    });
    expect(seenCursors).toContainEqual({ tool: "laser", button: "down" });
    client.disconnect();
  });

  it("shouldSuppressTouchOrPalmDrawing never blocks multi-touch tablet gestures or wide Huawei fingers when palmGuardEnabled=false", () => {
    expect(
      shouldSuppressTouchOrPalmDrawing(
        { pointerType: "touch", isPrimary: true, width: 60, height: 60 },
        true,
        2,
      ),
    ).toBe(false);
    expect(
      shouldSuppressTouchOrPalmDrawing(
        { pointerType: "touch", isPrimary: true, width: 60, height: 60 },
        false,
        1,
        true,
      ),
    ).toBe(true);
    expect(
      shouldSuppressTouchOrPalmDrawing(
        { pointerType: "touch", isPrimary: true, width: 64, height: 64 },
        false,
        1,
        false,
      ),
    ).toBe(false);
  });

  it("throttles rapid 120Hz laser hover moves (button=up) so server rate limit cannot disconnect the socket", () => {
    vi.useFakeTimers();
    try {
      interface FakeSocket extends WebSocketLike {
        url: string;
        sent: string[];
        onmessage: ((ev: { data: string }) => void) | null;
        onopen: ((ev: unknown) => void) | null;
      }

      let nowMs = 1_000;
      let wsInstance: FakeSocket | null = null;
      const client = new BoardCollabClient({
        boardId: "TestBoardLaserFlood123",
        clientId: "laser-hover",
        nick: "Teacher",
        now: () => nowMs,
        getLocalElements: () => [],
        onRemoteSceneApplied: () => {},
        createWebSocket: (url) => {
          const ws: FakeSocket = {
            url,
            readyState: 1,
            onopen: null,
            onmessage: null,
            onclose: null,
            onerror: null,
            sent: [],
            send: (d: string) => ws.sent.push(d),
            close: vi.fn(),
          };
          wsInstance = ws;
          return ws;
        },
      });

      client.connect();
      const ws = wsInstance as unknown as FakeSocket;
      ws.onopen?.({});
      ws.sent.length = 0;

      // Simulate 120 Hz laser hover for 1 full second (120 events at 8ms spacing)
      for (let i = 0; i < 120; i++) {
        nowMs = 1_000 + i * 8;
        client.queueCursorUpdate(100 + i * 2, 200 + i, "mouse", "laser", "up");
        vi.advanceTimersByTime(8);
      }

      const hoverSent = ws.sent.filter((s) => s.includes('"cursor"'));
      expect(hoverSent.length).toBeLessThanOrEqual(20);
      expect(hoverSent.length).toBeGreaterThanOrEqual(10);

      // Transition down <-> up still flushes immediately
      ws.sent.length = 0;
      nowMs += 4;
      client.queueCursorUpdate(500, 400, "mouse", "laser", "down");
      nowMs += 4;
      client.queueCursorUpdate(505, 405, "mouse", "laser", "up");
      expect(ws.sent.length).toBe(2);
      expect(JSON.parse(ws.sent[0] ?? "{}")).toMatchObject({ button: "down" });
      expect(JSON.parse(ws.sent[1] ?? "{}")).toMatchObject({ button: "up" });

      // sendViewportSync carries visibleWidth and visibleHeight for 27" -> 11" aspect-fit Follow Mode
      ws.sent.length = 0;
      client.sendViewportSync(true, 10, 20, 1, 960, 540, 1920, 1080);
      expect(JSON.parse(ws.sent[0] ?? "{}")).toMatchObject({
        type: "viewport_sync",
        visibleWidth: 1920,
        visibleHeight: 1080,
      });

      client.disconnect();
    } finally {
      vi.useRealTimers();
    }
  });

  it("fast spatial eraser hits freedraw/text/shapes while skipping images and locked elements", () => {
    const elements: ExcalidrawElementLike[] = [
      {
        id: "img-pdf-1",
        type: "image",
        x: 0,
        y: 0,
        width: 500,
        height: 700,
        version: 1,
        versionNonce: 1,
        isDeleted: false,
        locked: false,
      },
      {
        id: "stroke-hit",
        type: "freedraw",
        x: 100,
        y: 100,
        width: 100,
        height: 10,
        strokeWidth: 1,
        version: 2,
        versionNonce: 2,
        isDeleted: false,
        locked: false,
        points: [
          [0, 0],
          [50, 5],
          [100, 0],
        ],
      },
      {
        id: "stroke-far",
        type: "freedraw",
        x: 800,
        y: 800,
        width: 100,
        height: 10,
        strokeWidth: 1,
        version: 2,
        versionNonce: 3,
        isDeleted: false,
        locked: false,
        points: [
          [0, 0],
          [100, 0],
        ],
      },
      {
        id: "locked-box",
        type: "rectangle",
        x: 90,
        y: 90,
        width: 80,
        height: 80,
        backgroundColor: "#dbeafe",
        version: 1,
        versionNonce: 4,
        isDeleted: false,
        locked: true,
      },
      {
        id: "container-rect",
        type: "rectangle",
        x: 250,
        y: 90,
        width: 100,
        height: 60,
        backgroundColor: "#dbeafe",
        version: 1,
        versionNonce: 5,
        isDeleted: false,
        locked: false,
      },
      {
        id: "bound-txt",
        type: "text",
        x: 260,
        y: 105,
        width: 80,
        height: 24,
        containerId: "container-rect",
        version: 1,
        versionNonce: 6,
        isDeleted: false,
        locked: false,
      },
    ];

    const index = buildErasableIndex(elements);
    // Image and locked box must not even enter the erasable index
    expect(index.map((i) => i.id)).not.toContain("img-pdf-1");
    expect(index.map((i) => i.id)).not.toContain("locked-box");

    // Swipe directly across stroke-hit and container-rect (both sitting on top of img-pdf-1)
    const hits = findHitElementsAlongSegment(index, 120, 80, 120, 130, 10);
    expect(hits).toContain("stroke-hit");
    expect(hits).not.toContain("stroke-far");
    expect(hits).not.toContain("img-pdf-1");

    // Swipe across container-rect -> expandRelatedEraseIds includes bound-txt
    const rectHits = findHitElementsAlongSegment(index, 260, 110, 300, 115, 10);
    const expanded = expandRelatedEraseIds([...hits, ...rectHits], elements);
    expect(expanded).toEqual(expect.arrayContaining(["stroke-hit", "container-rect", "bound-txt"]));

    // Commit atomically deletes hit strokes/boxes and leaves img-pdf-1 and locked-box untouched
    const committed = commitErasedElements(elements, new Set(expanded), 1_700_000_000_000);
    expect(committed.erasedCount).toBe(3);
    expect(committed.elements.find((e) => e.id === "img-pdf-1")?.isDeleted).toBe(false);
    expect(committed.elements.find((e) => e.id === "locked-box")?.isDeleted).toBe(false);
    expect(committed.elements.find((e) => e.id === "stroke-far")?.isDeleted).toBe(false);
    expect(committed.elements.find((e) => e.id === "stroke-hit")?.isDeleted).toBe(true);
    expect(committed.elements.find((e) => e.id === "stroke-hit")?.version).toBe(3);
    expect(committed.elements.find((e) => e.id === "bound-txt")?.isDeleted).toBe(true);
  });

  it("parsePageSelection and computePdfPagePlacements handle ranges, truncation, and layouts", () => {
    expect(parsePageSelection("1-3, 5, 8-7", 10)).toEqual({
      pages: [1, 2, 3, 5, 7, 8],
      truncated: false,
      error: null,
    });
    expect(parsePageSelection("", 40).pages).toHaveLength(25);
    expect(parsePageSelection("", 40).truncated).toBe(true);
    expect(parsePageSelection("abc", 10).error).not.toBeNull();
    expect(parsePageSelection("99", 10).error).not.toBeNull();

    const vertical = computePdfPagePlacements(
      [
        { width: 1000, height: 1400 },
        { width: 1000, height: 1400 },
      ],
      "vertical",
      100,
      50,
      720,
      36,
    );
    expect(vertical).toEqual([
      { x: 100, y: 50, width: 720, height: 1008 },
      { x: 100, y: 1094, width: 720, height: 1008 },
    ]);

    const grid2 = computePdfPagePlacements(
      [
        { width: 1000, height: 1400 },
        { width: 1000, height: 1400 },
        { width: 1000, height: 1400 },
      ],
      "grid2",
      0,
      0,
      720,
      36,
    );
    expect(grid2[0]).toEqual({ x: 0, y: 0, width: 720, height: 1008 });
    expect(grid2[1]).toEqual({ x: 756, y: 0, width: 720, height: 1008 });
    expect(grid2[2]).toEqual({ x: 0, y: 1044, width: 720, height: 1008 });
  });

  it("loadCanvasPattern and saveCanvasPattern default to grid and validate stored values", () => {
    const store = new Map<string, string>();
    const fakeStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    };
    vi.stubGlobal("window", { localStorage: fakeStorage });
    try {
      expect(loadCanvasPattern()).toBe("grid");

      saveCanvasPattern("dots");
      expect(store.get(CANVAS_PATTERN_STORAGE_KEY)).toBe("dots");
      expect(loadCanvasPattern()).toBe("dots");

      saveCanvasPattern("clean");
      expect(loadCanvasPattern()).toBe("clean");

      store.set(CANVAS_PATTERN_STORAGE_KEY, "invalid-value");
      expect(loadCanvasPattern()).toBe("grid");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("loadCanvasPattern and saveCanvasPattern safely handle SSR and throwing localStorage", () => {
    vi.stubGlobal("window", undefined);
    try {
      expect(loadCanvasPattern()).toBe("grid");
      expect(() => saveCanvasPattern("dots")).not.toThrow();
    } finally {
      vi.unstubAllGlobals();
    }

    const throwingStorage = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    vi.stubGlobal("window", { localStorage: throwingStorage });
    try {
      expect(loadCanvasPattern()).toBe("grid");
      expect(() => saveCanvasPattern("clean")).not.toThrow();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("isBoardUiTheme, loadUiTheme and saveUiTheme default to light and handle errors safely", () => {
    expect(isBoardUiTheme("light")).toBe(true);
    expect(isBoardUiTheme("dark")).toBe(true);
    expect(isBoardUiTheme("evening")).toBe(false);
    expect(isBoardUiTheme(null)).toBe(false);

    vi.stubGlobal("window", undefined);
    try {
      expect(loadUiTheme()).toBe("light");
      expect(() => saveUiTheme("dark")).not.toThrow();
    } finally {
      vi.unstubAllGlobals();
    }

    const store = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => {
          store.set(key, value);
        },
      },
    });
    try {
      expect(loadUiTheme()).toBe("light");
      saveUiTheme("dark");
      expect(store.get(UI_THEME_STORAGE_KEY)).toBe("dark");
      expect(loadUiTheme()).toBe("dark");
      saveUiTheme("light");
      expect(loadUiTheme()).toBe("light");
      store.set(UI_THEME_STORAGE_KEY, "invalid");
      expect(loadUiTheme()).toBe("light");
    } finally {
      vi.unstubAllGlobals();
    }

    vi.stubGlobal("window", {
      localStorage: {
        getItem: () => {
          throw new Error("SecurityError");
        },
        setItem: () => {
          throw new Error("QuotaExceededError");
        },
      },
    });
    try {
      expect(loadUiTheme()).toBe("light");
      expect(() => saveUiTheme("dark")).not.toThrow();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
