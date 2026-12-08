import { isValidFiniteElement } from "./reconcile.js";
import type { ExcalidrawElementLike } from "./types.js";

/**
 * Maximum allowed `.excalidraw` file size on import (1.8 MiB) so scene updates fit within
 * the 2 MiB WebSocket message limit (SPEC.md sections 3 and 10).
 */
export const MAX_EXCALIDRAW_FILE_BYTES = 1_800_000;

const textEncoder = new TextEncoder();

export interface ExcalidrawFileDocument {
  type: "excalidraw";
  version: 2;
  source: string;
  elements: ExcalidrawElementLike[];
  appState: {
    gridSize: number | null;
    viewBackgroundColor: string;
    exportEmbedScene: boolean;
  };
  files: Record<string, unknown>;
}

export interface ExcalidrawSerializedFile {
  id: string;
  dataURL: string;
  mimeType: string;
  created?: number | undefined;
}

/**
 * Serializes elements (and referenced image files) into the open `.excalidraw` JSON format (SPEC.md section 9).
 */
export function serializeExcalidrawDocument(
  elements: readonly ExcalidrawElementLike[],
  viewBackgroundColor = "#ffffff",
  sourceOrigin = "https://online-board.local",
  files?: Record<string, unknown>,
): string {
  const activeElements = elements.filter((el) => isValidFiniteElement(el) && el.isDeleted !== true);
  const includedFiles: Record<string, unknown> = {};
  if (files && typeof files === "object") {
    for (const el of activeElements) {
      if (el.type === "image" && typeof el.fileId === "string" && files[el.fileId]) {
        includedFiles[el.fileId] = files[el.fileId];
      }
    }
  }
  const doc: ExcalidrawFileDocument = {
    type: "excalidraw",
    version: 2,
    source: sourceOrigin,
    elements: activeElements,
    appState: {
      gridSize: null,
      viewBackgroundColor,
      exportEmbedScene: true,
    },
    files: includedFiles,
  };
  return JSON.stringify(doc, null, 2);
}

/**
 * Parses and validates an imported `.excalidraw` JSON file string.
 * Enforces `MAX_EXCALIDRAW_FILE_BYTES` and `Number.isFinite` on element versions.
 */
export function parseExcalidrawDocument(rawJson: string): {
  elements: ExcalidrawElementLike[];
  viewBackgroundColor?: string;
  files?: Record<string, ExcalidrawSerializedFile>;
} {
  const byteLength = textEncoder.encode(rawJson).byteLength;
  if (byteLength > MAX_EXCALIDRAW_FILE_BYTES) {
    throw new Error(`File exceeds maximum allowed size (${MAX_EXCALIDRAW_FILE_BYTES} bytes)`);
  }

  const parsed = JSON.parse(rawJson) as Record<string, unknown>;
  if (!parsed || typeof parsed !== "object" || parsed.type !== "excalidraw") {
    throw new Error("Invalid .excalidraw file header");
  }
  if (!Array.isArray(parsed.elements)) {
    throw new Error("Invalid .excalidraw elements array");
  }
  const validElements: ExcalidrawElementLike[] = [];
  for (const item of parsed.elements) {
    if (isValidFiniteElement(item)) {
      validElements.push(item);
    }
  }

  let parsedFiles: Record<string, ExcalidrawSerializedFile> | undefined;
  if (parsed.files && typeof parsed.files === "object" && !Array.isArray(parsed.files)) {
    const entries: Record<string, ExcalidrawSerializedFile> = {};
    for (const [fId, fVal] of Object.entries(parsed.files as Record<string, unknown>)) {
      if (fVal && typeof fVal === "object" && !Array.isArray(fVal)) {
        const rec = fVal as Record<string, unknown>;
        if (typeof rec.dataURL === "string" && typeof rec.mimeType === "string") {
          entries[fId] = {
            id: typeof rec.id === "string" ? rec.id : fId,
            dataURL: rec.dataURL,
            mimeType: rec.mimeType,
            ...(typeof rec.created === "number" ? { created: rec.created } : {}),
          };
        }
      }
    }
    if (Object.keys(entries).length > 0) {
      parsedFiles = entries;
    }
  }

  const appState = parsed.appState as Record<string, unknown> | undefined;
  const bg =
    appState && typeof appState.viewBackgroundColor === "string"
      ? appState.viewBackgroundColor
      : undefined;
  return {
    elements: validElements,
    ...(bg !== undefined ? { viewBackgroundColor: bg } : {}),
    ...(parsedFiles !== undefined ? { files: parsedFiles } : {}),
  };
}
