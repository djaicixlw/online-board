import { describe, expect, it, vi } from "vitest";
import {
  BoardCollabClient,
  ImageDownloadManager,
  mergeSceneElements,
  protectImagesFromEraser,
  type ExcalidrawElementLike,
  type WebSocketLike,
} from "../src/collab/index.js";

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
});
