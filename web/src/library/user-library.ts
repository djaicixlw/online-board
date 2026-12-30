import type { ExcalidrawElementLike } from "../collab/index.js";
import type { UserLibraryPreset } from "./types.js";

export const USER_LIBRARY_STORAGE_KEY = "pole.userLibrary.v1";
export const MAX_USER_PRESETS = 100;
export const MAX_USER_LIBRARY_BYTES = 1_800_000;

interface UserLibraryFile {
  type: "pole-library";
  version: 1;
  presets: UserLibraryPreset[];
}

function sanitizePreset(raw: unknown): UserLibraryPreset | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : null;
  const title = typeof obj.title === "string" ? obj.title.trim().slice(0, 80) : "";
  const createdAt =
    typeof obj.createdAt === "number" && Number.isFinite(obj.createdAt)
      ? obj.createdAt
      : Date.now();
  if (!id || !title || !Array.isArray(obj.elements)) return null;

  const elements = obj.elements.filter((el): el is ExcalidrawElementLike => {
    if (!el || typeof el !== "object") return false;
    const rec = el as Record<string, unknown>;
    return typeof rec.id === "string" && rec.type !== "image" && rec.isDeleted !== true;
  });
  if (elements.length === 0) return null;

  return { id, title, createdAt, elements };
}

export function loadUserPresets(): UserLibraryPreset[] {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return [];
    }
    const raw = window.localStorage.getItem(USER_LIBRARY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(sanitizePreset)
      .filter((p): p is UserLibraryPreset => p !== null)
      .slice(0, MAX_USER_PRESETS);
  } catch {
    return [];
  }
}

export function saveUserPresets(presets: readonly UserLibraryPreset[]): boolean {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return false;
    }
    const serialized = JSON.stringify(presets.slice(0, MAX_USER_PRESETS));
    if (serialized.length > MAX_USER_LIBRARY_BYTES) {
      return false;
    }
    window.localStorage.setItem(USER_LIBRARY_STORAGE_KEY, serialized);
    return true;
  } catch {
    return false;
  }
}

export function exportUserPresetsJson(presets: readonly UserLibraryPreset[]): string {
  const doc: UserLibraryFile = {
    type: "pole-library",
    version: 1,
    presets: presets.slice(0, MAX_USER_PRESETS),
  };
  return JSON.stringify(doc, null, 2);
}

export function parseImportedUserPresetsJson(rawText: string): {
  presets: UserLibraryPreset[];
  error?: string;
} {
  if (rawText.length > MAX_USER_LIBRARY_BYTES) {
    return { presets: [], error: "too_large" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { presets: [], error: "invalid_json" };
  }

  let candidateList: unknown[] | null = null;
  if (Array.isArray(parsed)) {
    candidateList = parsed;
  } else if (parsed && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.presets)) {
      candidateList = obj.presets;
    }
  }
  if (!candidateList) {
    return { presets: [], error: "invalid_format" };
  }

  const valid = candidateList
    .map(sanitizePreset)
    .filter((p): p is UserLibraryPreset => p !== null)
    .slice(0, MAX_USER_PRESETS);
  if (valid.length === 0) {
    return { presets: [], error: "empty" };
  }
  return { presets: valid };
}
