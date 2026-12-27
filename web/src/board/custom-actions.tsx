import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import { BINDABLE_TRANSPARENT_BG, type ExcalidrawElementLike } from "../collab/index.js";

export const BOARD_STROKE_COLORS = [
  { hex: "#1e293b", label: "Графитовый" },
  { hex: "#2563eb", label: "Синий" },
  { hex: "#059669", label: "Зелёный" },
  { hex: "#e11d48", label: "Коралловый" },
  { hex: "#d97706", label: "Янтарный" },
  { hex: "#7c3aed", label: "Фиолетовый" },
] as const;

export const BOARD_BG_COLORS = [
  { hex: "transparent", label: "Без заливки" },
  { hex: "#dbeafe", label: "Голубой" },
  { hex: "#d1fae5", label: "Мятный" },
  { hex: "#ffe4e6", label: "Розовый" },
  { hex: "#fef3c7", label: "Кремовый" },
  { hex: "#ede9fe", label: "Лавандовый" },
] as const;

export const BOARD_STROKE_WIDTHS = [
  { value: 0.5, label: "Очень тонкая", testId: "strokeWidth-xfine", lineHeight: 1 },
  { value: 1, label: "Тонкая", testId: "strokeWidth-thin", lineHeight: 2 },
  { value: 2, label: "Средняя", testId: "strokeWidth-bold", lineHeight: 3.5 },
  { value: 4, label: "Толстая", testId: "strokeWidth-extraBold", lineHeight: 5.5 },
] as const;

interface ActionPanelProps {
  elements: readonly ExcalidrawElementLike[];
  appState: Record<string, unknown>;
  updateData: (value: unknown) => void;
}

interface RegisterableApi {
  registerAction?: (action: Record<string, unknown>) => void;
}

function getSelectedActiveValue<T>(
  elements: readonly ExcalidrawElementLike[],
  appState: Record<string, unknown>,
  getter: (el: ExcalidrawElementLike) => T | undefined,
  fallback: T,
): T {
  const selectedIds = appState.selectedElementIds as Record<string, boolean> | undefined;
  if (selectedIds) {
    const selected = elements.filter((el) => !el.isDeleted && selectedIds[el.id]);
    const first = selected[0];
    if (first) {
      const firstVal = getter(first);
      if (firstVal !== undefined) {
        return firstVal;
      }
    }
  }
  return fallback;
}

function updateSelectedElements(
  elements: readonly ExcalidrawElementLike[],
  appState: Record<string, unknown>,
  updater: (el: ExcalidrawElementLike) => ExcalidrawElementLike | null,
): readonly ExcalidrawElementLike[] {
  const selectedIds = appState.selectedElementIds as Record<string, boolean> | undefined;
  if (!selectedIds || !Object.values(selectedIds).some(Boolean)) {
    return elements;
  }
  const nowMs = Date.now();
  let changed = false;
  const next = elements.map((el) => {
    if (!selectedIds[el.id] || el.isDeleted) {
      return el;
    }
    const updated = updater(el);
    if (!updated) {
      return el;
    }
    changed = true;
    return {
      ...updated,
      version: el.version + 1,
      versionNonce: Math.floor(Math.random() * 2147483647),
      updated: nowMs,
    };
  });
  return changed ? next : elements;
}

function captureImmediately(): unknown {
  if (
    CaptureUpdateAction &&
    typeof CaptureUpdateAction === "object" &&
    "IMMEDIATELY" in CaptureUpdateAction
  ) {
    return (CaptureUpdateAction as { IMMEDIATELY: unknown }).IMMEDIATELY;
  }
  return undefined;
}

function captureEventually(): unknown {
  if (
    CaptureUpdateAction &&
    typeof CaptureUpdateAction === "object" &&
    "EVENTUALLY" in CaptureUpdateAction
  ) {
    return (CaptureUpdateAction as { EVENTUALLY: unknown }).EVENTUALLY;
  }
  return undefined;
}

/**
 * Registers unified light/fresh color palettes and an extra-thin (0.5) stroke width option
 * directly inside Excalidraw's own left/mobile properties panel (eliminating duplicate top-bar pickers).
 */
export function registerUnifiedBoardActions(api: RegisterableApi): void {
  if (typeof api.registerAction !== "function") {
    return;
  }

  api.registerAction({
    name: "changeStrokeColor",
    label: "labels.stroke",
    trackEvent: false,
    perform: (
      elements: readonly ExcalidrawElementLike[],
      appState: Record<string, unknown>,
      value: { currentItemStrokeColor?: string } | string,
    ) => {
      const nextColor = typeof value === "string" ? value : value?.currentItemStrokeColor;
      if (typeof nextColor !== "string") {
        return { elements, appState, captureUpdate: captureEventually() };
      }
      const nextElements = updateSelectedElements(elements, appState, (el) => {
        if (el.type === "image") {
          return null;
        }
        return { ...el, strokeColor: nextColor };
      });
      return {
        elements: nextElements,
        appState: {
          ...appState,
          currentItemStrokeColor: nextColor,
        },
        captureUpdate: captureImmediately(),
      };
    },
    PanelComponent: ({ elements, appState, updateData }: ActionPanelProps) => {
      const fallback =
        typeof appState.currentItemStrokeColor === "string"
          ? appState.currentItemStrokeColor
          : BOARD_STROKE_COLORS[0].hex;
      const current = getSelectedActiveValue(
        elements,
        appState,
        (el) => (typeof el.strokeColor === "string" ? el.strokeColor : undefined),
        fallback,
      );
      const customHex = /^#[0-9a-fA-F]{6}$/.test(current) ? current : BOARD_STROKE_COLORS[0].hex;

      return (
        <div className="board-panel-section">
          <h3 aria-hidden="true">Обводка</h3>
          <div className="board-panel-swatches" role="group" aria-label="Цвета линии">
            {BOARD_STROKE_COLORS.map((swatch) => {
              const isActive = current.toLowerCase() === swatch.hex;
              return (
                <button
                  key={swatch.hex}
                  type="button"
                  className={`board-panel-swatch ${isActive ? "board-panel-swatch-active" : ""}`}
                  style={{ backgroundColor: swatch.hex }}
                  title={swatch.label}
                  aria-label={swatch.label}
                  data-testid={`board-stroke-color-${swatch.hex.slice(1)}`}
                  onClick={(e) => {
                    updateData({ currentItemStrokeColor: swatch.hex });
                    e.currentTarget.blur();
                    document.querySelector<HTMLElement>(".excalidraw")?.focus();
                  }}
                />
              );
            })}
            <label
              className="board-panel-custom-color"
              title="Выбрать любой цвет"
              aria-label="Выбрать любой цвет"
            >
              <input
                type="color"
                className="board-panel-custom-color-input"
                value={customHex}
                data-testid="board-custom-stroke-color"
                onChange={(e) => updateData({ currentItemStrokeColor: e.target.value })}
              />
            </label>
          </div>
        </div>
      );
    },
  });

  api.registerAction({
    name: "changeBackgroundColor",
    label: "labels.changeBackground",
    trackEvent: false,
    perform: (
      elements: readonly ExcalidrawElementLike[],
      appState: Record<string, unknown>,
      value: { currentItemBackgroundColor?: string } | string,
    ) => {
      const nextBg = typeof value === "string" ? value : value?.currentItemBackgroundColor;
      if (typeof nextBg !== "string") {
        return { elements, appState, captureUpdate: captureEventually() };
      }
      const nextElements = updateSelectedElements(elements, appState, (el) => {
        // Keep transparent-bindable background on images and standalone text untouched
        if (el.type === "image" || (el.type === "text" && !el.containerId)) {
          return null;
        }
        return { ...el, backgroundColor: nextBg };
      });
      return {
        elements: nextElements,
        appState: {
          ...appState,
          currentItemBackgroundColor: nextBg,
        },
        captureUpdate: captureImmediately(),
      };
    },
    PanelComponent: ({ elements, appState, updateData }: ActionPanelProps) => {
      const fallback =
        typeof appState.currentItemBackgroundColor === "string"
          ? appState.currentItemBackgroundColor
          : "transparent";
      const rawCurrent = getSelectedActiveValue(
        elements,
        appState,
        (el) => (typeof el.backgroundColor === "string" ? el.backgroundColor : undefined),
        fallback,
      );
      const current =
        rawCurrent.toLowerCase() === BINDABLE_TRANSPARENT_BG ? "transparent" : rawCurrent;
      const customHex = /^#[0-9a-fA-F]{6}$/.test(current) ? current : "#dbeafe";

      return (
        <div className="board-panel-section">
          <h3 aria-hidden="true">Фон</h3>
          <div className="board-panel-swatches" role="group" aria-label="Цвет заливки">
            {BOARD_BG_COLORS.map((swatch) => {
              const isActive = current.toLowerCase() === swatch.hex;
              const isTransparent = swatch.hex === "transparent";
              return (
                <button
                  key={swatch.hex}
                  type="button"
                  className={`board-panel-swatch ${
                    isTransparent ? "board-panel-swatch-transparent" : ""
                  } ${isActive ? "board-panel-swatch-active" : ""}`}
                  style={isTransparent ? undefined : { backgroundColor: swatch.hex }}
                  title={swatch.label}
                  aria-label={swatch.label}
                  data-testid={`board-bg-color-${isTransparent ? "transparent" : swatch.hex.slice(1)}`}
                  onClick={(e) => {
                    updateData({ currentItemBackgroundColor: swatch.hex });
                    e.currentTarget.blur();
                    document.querySelector<HTMLElement>(".excalidraw")?.focus();
                  }}
                />
              );
            })}
            <label
              className="board-panel-custom-color"
              title="Выбрать любой цвет фона"
              aria-label="Выбрать любой цвет фона"
            >
              <input
                type="color"
                className="board-panel-custom-color-input"
                value={customHex}
                data-testid="board-custom-bg-color"
                onChange={(e) => updateData({ currentItemBackgroundColor: e.target.value })}
              />
            </label>
          </div>
        </div>
      );
    },
  });

  api.registerAction({
    name: "changeStrokeWidth",
    label: "labels.strokeWidth",
    trackEvent: false,
    perform: (
      elements: readonly ExcalidrawElementLike[],
      appState: Record<string, unknown>,
      width: number,
    ) => {
      if (typeof width !== "number" || !Number.isFinite(width) || width <= 0) {
        return { elements, appState, captureUpdate: captureEventually() };
      }
      const nextElements = updateSelectedElements(elements, appState, (el) => {
        if (el.type === "image" || el.type === "text") {
          return null;
        }
        return { ...el, strokeWidth: width };
      });
      return {
        elements: nextElements,
        appState: {
          ...appState,
          currentItemStrokeWidth: width,
        },
        captureUpdate: captureImmediately(),
      };
    },
    PanelComponent: ({ elements, appState, updateData }: ActionPanelProps) => {
      const fallback =
        typeof appState.currentItemStrokeWidth === "number" ? appState.currentItemStrokeWidth : 1;
      const current = getSelectedActiveValue(
        elements,
        appState,
        (el) => (typeof el.strokeWidth === "number" ? el.strokeWidth : undefined),
        fallback,
      );

      return (
        <fieldset className="board-panel-fieldset">
          <legend>Толщина штриха</legend>
          <div className="board-width-group" role="group" aria-label="Толщина штриха">
            {BOARD_STROKE_WIDTHS.map((opt) => {
              const isActive = Math.abs(current - opt.value) < 0.1;
              return (
                <button
                  key={opt.value}
                  type="button"
                  className={`board-width-btn ${isActive ? "board-width-btn-active" : ""}`}
                  title={opt.label}
                  aria-label={opt.label}
                  aria-pressed={isActive}
                  data-testid={opt.testId}
                  onClick={(e) => {
                    updateData(opt.value);
                    e.currentTarget.blur();
                    document.querySelector<HTMLElement>(".excalidraw")?.focus();
                  }}
                >
                  <span className="board-width-line" style={{ height: `${opt.lineHeight}px` }} />
                </button>
              );
            })}
          </div>
        </fieldset>
      );
    },
  });
}
