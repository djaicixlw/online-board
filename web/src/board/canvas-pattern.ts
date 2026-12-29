export type CanvasPattern = "grid" | "dots" | "clean";

export const CANVAS_PATTERN_STORAGE_KEY = "board.canvasPattern";

const VALID_PATTERNS: ReadonlySet<CanvasPattern> = new Set(["grid", "dots", "clean"]);

export function isCanvasPattern(value: unknown): value is CanvasPattern {
  return typeof value === "string" && VALID_PATTERNS.has(value as CanvasPattern);
}

/**
 * Reads the user's preferred local canvas background pattern from localStorage.
 * Defaults to `"grid"` when missing, invalid, or unavailable (e.g., SSR/tests).
 */
export function loadCanvasPattern(): CanvasPattern {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return "grid";
    }
    const raw = window.localStorage.getItem(CANVAS_PATTERN_STORAGE_KEY);
    return isCanvasPattern(raw) ? raw : "grid";
  } catch {
    return "grid";
  }
}

/**
 * Persists the user's preferred canvas background pattern locally in this browser.
 */
export function saveCanvasPattern(pattern: CanvasPattern): void {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(CANVAS_PATTERN_STORAGE_KEY, pattern);
    }
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

export type BoardUiTheme = "light" | "dark";

export const UI_THEME_STORAGE_KEY = "pole.uiTheme";

export function isBoardUiTheme(value: unknown): value is BoardUiTheme {
  return value === "light" || value === "dark";
}

/**
 * Reads the user's preferred local UI chrome theme ("light" or evening "dark") from localStorage.
 * Defaults to `"light"` when missing, invalid, or unavailable (e.g., SSR/tests).
 */
export function loadUiTheme(): BoardUiTheme {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return "light";
    }
    const raw = window.localStorage.getItem(UI_THEME_STORAGE_KEY);
    return isBoardUiTheme(raw) ? raw : "light";
  } catch {
    return "light";
  }
}

/**
 * Persists the user's preferred UI chrome theme locally in this browser.
 */
export function saveUiTheme(theme: BoardUiTheme): void {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(UI_THEME_STORAGE_KEY, theme);
    }
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}
