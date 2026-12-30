import type { ExcalidrawElementLike } from "../collab/index.js";
import type {
  ArrowPrimitive,
  DiamondPrimitive,
  EllipsePrimitive,
  LibraryBounds,
  LibraryPrimitive,
  LibraryTemplate,
  LinePrimitive,
  RectPrimitive,
  TemplateArrowhead,
  TemplateLineStyle,
  TemplateStrokeStyle,
  TextPrimitive,
  UserLibraryPreset,
} from "./types.js";

export const DEFAULT_INK = "#1e293b";
export const MUTED_INK = "#64748b";
export const ACCENT_SAGE = "#2b6e5c";
export const ACCENT_BLUE = "#2563eb";
export const ACCENT_RED = "#dc2626";
export const ACCENT_AMBER = "#d97706";
export const ACCENT_GREEN = "#059669";
export const SOFT_FILL_SLATE = "#f1f5f9";
export const SOFT_FILL_SAGE = "#e9f3f0";
export const SOFT_FILL_BLUE = "#dbeafe";
export const SOFT_FILL_AMBER = "#fef3c7";
export const SOFT_FILL_RED = "#fee2e2";

const FONT_SANS = 2; // Local LiberationSans / Helvetica
const FONT_MONO = 3; // Local Cascadia Code
const LINE_HEIGHT = 1.25;

interface ShapeOpts {
  stroke?: string;
  bg?: string;
  strokeWidth?: number;
  strokeStyle?: TemplateStrokeStyle;
  round?: boolean;
  opacity?: number;
}

interface LineOpts {
  stroke?: string;
  bg?: string;
  strokeWidth?: number;
  strokeStyle?: TemplateStrokeStyle;
  closed?: boolean;
  round?: boolean;
}

interface ArrowOpts {
  stroke?: string;
  strokeWidth?: number;
  strokeStyle?: TemplateStrokeStyle;
  startArrowhead?: TemplateArrowhead;
  endArrowhead?: TemplateArrowhead;
  round?: boolean;
}

interface LabelOpts {
  fontSize?: number;
  color?: string;
  align?: "left" | "center" | "right";
  mono?: boolean;
}

export function rect(
  x: number,
  y: number,
  w: number,
  h: number,
  opts: ShapeOpts = {},
): RectPrimitive {
  return { kind: "rect", x, y, w, h, ...opts };
}

export function ellipse(
  x: number,
  y: number,
  w: number,
  h: number,
  opts: ShapeOpts = {},
): EllipsePrimitive {
  return { kind: "ellipse", x, y, w, h, ...opts };
}

export function circle(cx: number, cy: number, r: number, opts: ShapeOpts = {}): EllipsePrimitive {
  return { kind: "ellipse", x: cx - r, y: cy - r, w: r * 2, h: r * 2, ...opts };
}

export function diamond(
  x: number,
  y: number,
  w: number,
  h: number,
  opts: ShapeOpts = {},
): DiamondPrimitive {
  return { kind: "diamond", x, y, w, h, ...opts };
}

export function line(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  opts: LineOpts = {},
): LinePrimitive {
  return {
    kind: "line",
    points: [
      [x1, y1],
      [x2, y2],
    ],
    ...opts,
  };
}

export function dashed(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  opts: LineOpts = {},
): LinePrimitive {
  return {
    kind: "line",
    points: [
      [x1, y1],
      [x2, y2],
    ],
    strokeStyle: "dashed",
    ...opts,
  };
}

export function polyline(points: readonly [number, number][], opts: LineOpts = {}): LinePrimitive {
  return { kind: "line", points, ...opts };
}

export function polygon(points: readonly [number, number][], opts: LineOpts = {}): LinePrimitive {
  const first = points[0];
  const closedPts = first ? [...points, first] : [];
  return { kind: "line", points: closedPts, closed: true, ...opts };
}

export function arrow(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  opts: ArrowOpts = {},
): ArrowPrimitive {
  return {
    kind: "arrow",
    points: [
      [x1, y1],
      [x2, y2],
    ],
    endArrowhead: opts.endArrowhead !== undefined ? opts.endArrowhead : "arrow",
    ...opts,
  };
}

export function doubleArrow(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  opts: ArrowOpts = {},
): ArrowPrimitive {
  return {
    kind: "arrow",
    points: [
      [x1, y1],
      [x2, y2],
    ],
    startArrowhead: "arrow",
    endArrowhead: "arrow",
    ...opts,
  };
}

export function label(x: number, y: number, text: string, opts: LabelOpts = {}): TextPrimitive {
  return { kind: "text", x, y, text, ...opts };
}

/** Right-angle marker at corner (x, y) pointing along unit directions (dx1, dy1) and (dx2, dy2). */
export function rightAngle(
  x: number,
  y: number,
  dx1: number,
  dy1: number,
  dx2: number,
  dy2: number,
  size = 12,
  stroke = DEFAULT_INK,
): LinePrimitive {
  return polyline(
    [
      [x + dx1 * size, y + dy1 * size],
      [x + (dx1 + dx2) * size, y + (dy1 + dy2) * size],
      [x + dx2 * size, y + dy2 * size],
    ],
    { stroke, strokeWidth: 1.5 },
  );
}

/** Generates smooth sampled points for a math curve polyline. */
export function sampleCurve(
  fn: (t: number) => [number, number],
  tMin: number,
  tMax: number,
  steps = 28,
): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = tMin + ((tMax - tMin) * i) / steps;
    const [px, py] = fn(t);
    pts.push([Math.round(px * 10) / 10, Math.round(py * 10) / 10]);
  }
  return pts;
}

/** Smooth circular arc in screen degrees (0° = +x right, 90° = +y down, -90° = -y up). */
export function arcSegment(
  cx: number,
  cy: number,
  r: number,
  startDeg: number,
  endDeg: number,
  opts: LineOpts = {},
  steps = 16,
): LinePrimitive {
  return polyline(
    sampleCurve(
      (deg) => {
        const rad = (deg * Math.PI) / 180;
        return [cx + Math.cos(rad) * r, cy + Math.sin(rad) * r];
      },
      startDeg,
      endDeg,
      steps,
    ),
    opts,
  );
}

/** Smooth elliptical arc in screen degrees (0..180 = front/bottom, 180..360 = back/top). */
export function ellipseArc(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  startDeg: number,
  endDeg: number,
  opts: LineOpts = {},
  steps = 20,
): LinePrimitive {
  return polyline(
    sampleCurve(
      (deg) => {
        const rad = (deg * Math.PI) / 180;
        return [cx + Math.cos(rad) * rx, cy + Math.sin(rad) * ry];
      },
      startDeg,
      endDeg,
      steps,
    ),
    opts,
  );
}

/** Generates vertical or horizontal spring coils between two points. */
export function springSegment(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  coils = 6,
  amplitude = 10,
  stroke = DEFAULT_INK,
): LinePrimitive {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const lead = len * 0.14;
  const body = len - lead * 2;
  const pts: [number, number][] = [
    [x1, y1],
    [x1 + ux * lead, y1 + uy * lead],
  ];
  const segs = coils * 2;
  for (let i = 1; i < segs; i++) {
    const t = lead + (body * i) / segs;
    const side = i % 2 === 1 ? amplitude : -amplitude;
    pts.push([
      Math.round((x1 + ux * t + nx * side) * 10) / 10,
      Math.round((y1 + uy * t + ny * side) * 10) / 10,
    ]);
  }
  pts.push([x1 + ux * (len - lead), y1 + uy * (len - lead)]);
  pts.push([x2, y2]);
  return polyline(pts, { stroke, strokeWidth: 2 });
}

/** Cross-hatched ground/wall line for mechanics diagrams. */
export function hatchLine(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  step = 14,
  hatchLen = 8,
  dir: 1 | -1 = 1,
  stroke = MUTED_INK,
): LibraryPrimitive[] {
  const out: LibraryPrimitive[] = [line(x1, y1, x2, y2, { stroke: DEFAULT_INK, strokeWidth: 2 })];
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy * dir;
  const ny = ux * dir;
  const count = Math.floor(len / step);
  for (let i = 0; i <= count; i++) {
    const sx = x1 + ux * (i * step);
    const sy = y1 + uy * (i * step);
    out.push(
      line(sx, sy, sx + (nx - ux * 0.6) * hatchLen, sy + (ny - uy * 0.6) * hatchLen, {
        stroke,
        strokeWidth: 1,
      }),
    );
  }
  return out;
}

/** Cartesian axes with optional ticks and labels. */
export function coordAxes(
  ox: number,
  oy: number,
  left: number,
  right: number,
  up: number,
  down: number,
  opts: {
    xLabel?: string;
    yLabel?: string;
    step?: number;
    grid?: boolean;
    zeroLabel?: boolean;
  } = {},
): LibraryPrimitive[] {
  const out: LibraryPrimitive[] = [];
  const step = opts.step ?? 30;

  if (opts.grid) {
    for (let x = ox - Math.floor(left / step) * step; x <= ox + right; x += step) {
      if (Math.abs(x - ox) < 1) continue;
      out.push(line(x, oy - up, x, oy + down, { stroke: "#cbd5e1", strokeWidth: 1 }));
    }
    for (let y = oy - Math.floor(up / step) * step; y <= oy + down; y += step) {
      if (Math.abs(y - oy) < 1) continue;
      out.push(line(ox - left, y, ox + right, y, { stroke: "#cbd5e1", strokeWidth: 1 }));
    }
  }

  out.push(arrow(ox - left, oy, ox + right + 12, oy, { stroke: DEFAULT_INK, strokeWidth: 2 }));
  out.push(arrow(ox, oy + down, ox, oy - up - 12, { stroke: DEFAULT_INK, strokeWidth: 2 }));

  for (let x = ox - Math.floor(left / step) * step; x <= ox + right; x += step) {
    if (Math.abs(x - ox) < 1) continue;
    out.push(line(x, oy - 4, x, oy + 4, { stroke: DEFAULT_INK, strokeWidth: 1.5 }));
  }
  for (let y = oy - Math.floor(up / step) * step; y <= oy + down; y += step) {
    if (Math.abs(y - oy) < 1) continue;
    out.push(line(ox - 4, y, ox + 4, y, { stroke: DEFAULT_INK, strokeWidth: 1.5 }));
  }

  if (opts.zeroLabel !== false) {
    out.push(label(ox - 16, oy + 6, "0", { fontSize: 13, color: MUTED_INK }));
  }
  if (opts.xLabel) {
    out.push(label(ox + right + 14, oy - 8, opts.xLabel, { fontSize: 16 }));
  }
  if (opts.yLabel) {
    out.push(label(ox + 10, oy - up - 22, opts.yLabel, { fontSize: 16 }));
  }
  return out;
}

/** Crisp aligned table grid with optional headers and body cell strings. */
export function tableGrid(
  x: number,
  y: number,
  colWidths: readonly number[],
  rowHeights: readonly number[],
  headers?: readonly string[],
  rows?: readonly (readonly string[])[],
  opts: { mono?: boolean; headerBg?: string; fontSize?: number } = {},
): LibraryPrimitive[] {
  const out: LibraryPrimitive[] = [];
  const totalW = colWidths.reduce((a, b) => a + b, 0);
  const totalH = rowHeights.reduce((a, b) => a + b, 0);
  const fontSize = opts.fontSize ?? 14;

  if (headers && rowHeights[0]) {
    out.push(
      rect(x, y, totalW, rowHeights[0], {
        stroke: DEFAULT_INK,
        bg: opts.headerBg ?? SOFT_FILL_SAGE,
        strokeWidth: 1.5,
      }),
    );
  }
  out.push(rect(x, y, totalW, totalH, { stroke: DEFAULT_INK, strokeWidth: 2 }));

  let cx = x;
  for (let c = 0; c < colWidths.length - 1; c++) {
    cx += colWidths[c] ?? 0;
    out.push(line(cx, y, cx, y + totalH, { stroke: DEFAULT_INK, strokeWidth: 1.2 }));
  }
  let cy = y;
  for (let r = 0; r < rowHeights.length - 1; r++) {
    cy += rowHeights[r] ?? 0;
    out.push(line(x, cy, x + totalW, cy, { stroke: DEFAULT_INK, strokeWidth: 1.2 }));
  }

  if (headers) {
    let hx = x;
    const rh = rowHeights[0] ?? 32;
    for (let c = 0; c < headers.length && c < colWidths.length; c++) {
      const cw = colWidths[c] ?? 0;
      const txt = headers[c] ?? "";
      if (txt) {
        out.push(
          label(hx + cw / 2, y + (rh - fontSize * LINE_HEIGHT) / 2, txt, {
            fontSize,
            align: "center",
            ...(opts.mono !== undefined ? { mono: opts.mono } : {}),
          }),
        );
      }
      hx += cw;
    }
  }

  if (rows) {
    let ry = y + (headers ? (rowHeights[0] ?? 32) : 0);
    for (let r = 0; r < rows.length; r++) {
      const rIdx = headers ? r + 1 : r;
      const rh = rowHeights[rIdx] ?? 30;
      const row = rows[r] ?? [];
      let rx = x;
      for (let c = 0; c < row.length && c < colWidths.length; c++) {
        const cw = colWidths[c] ?? 0;
        const txt = row[c] ?? "";
        if (txt) {
          out.push(
            label(rx + cw / 2, ry + (rh - fontSize * LINE_HEIGHT) / 2, txt, {
              fontSize,
              align: "center",
              ...(opts.mono !== undefined ? { mono: opts.mono } : {}),
            }),
          );
        }
        rx += cw;
      }
      ry += rh;
    }
  }
  return out;
}

// --- Physics electric circuit symbols ---

export function resistorH(
  cx: number,
  cy: number,
  w = 50,
  h = 20,
  tag?: string,
  leadLen = 20,
  tagPos: "top" | "bottom" = "top",
): LibraryPrimitive[] {
  const out: LibraryPrimitive[] = [
    line(cx - w / 2 - leadLen, cy, cx - w / 2, cy, { strokeWidth: 2 }),
    line(cx + w / 2, cy, cx + w / 2 + leadLen, cy, { strokeWidth: 2 }),
    rect(cx - w / 2, cy - h / 2, w, h, { stroke: DEFAULT_INK, bg: "#ffffff", strokeWidth: 2 }),
  ];
  if (tag) {
    const ty = tagPos === "bottom" ? cy + h / 2 + 6 : cy - h / 2 - 22;
    out.push(label(cx, ty, tag, { fontSize: 14, align: "center" }));
  }
  return out;
}

export function resistorV(
  cx: number,
  cy: number,
  w = 20,
  h = 50,
  tag?: string,
  leadLen = 20,
): LibraryPrimitive[] {
  const out: LibraryPrimitive[] = [
    line(cx, cy - h / 2 - leadLen, cx, cy - h / 2, { strokeWidth: 2 }),
    line(cx, cy + h / 2, cx, cy + h / 2 + leadLen, { strokeWidth: 2 }),
    rect(cx - w / 2, cy - h / 2, w, h, { stroke: DEFAULT_INK, bg: "#ffffff", strokeWidth: 2 }),
  ];
  if (tag) out.push(label(cx + w / 2 + 8, cy - 9, tag, { fontSize: 14 }));
  return out;
}

export function batteryH(cx: number, cy: number, tag?: string, leadLen = 24): LibraryPrimitive[] {
  const out: LibraryPrimitive[] = [
    line(cx - 5 - leadLen, cy, cx - 5, cy, { strokeWidth: 2 }),
    line(cx + 5, cy, cx + 5 + leadLen, cy, { strokeWidth: 2 }),
    line(cx - 5, cy - 20, cx - 5, cy + 20, { strokeWidth: 2 }),
    line(cx + 5, cy - 10, cx + 5, cy + 10, { strokeWidth: 4 }),
    label(cx - 18, cy - 28, "+", { fontSize: 13, align: "center" }),
    label(cx + 18, cy - 28, "−", { fontSize: 13, align: "center" }),
  ];
  if (tag) out.push(label(cx, cy + 24, tag, { fontSize: 14, align: "center" }));
  return out;
}

export function capacitorH(
  cx: number,
  cy: number,
  tag?: string,
  leadLen = 24,
  tagPos: "top" | "bottom" = "bottom",
): LibraryPrimitive[] {
  const out: LibraryPrimitive[] = [
    line(cx - 6 - leadLen, cy, cx - 6, cy, { strokeWidth: 2 }),
    line(cx + 6, cy, cx + 6 + leadLen, cy, { strokeWidth: 2 }),
    line(cx - 6, cy - 18, cx - 6, cy + 18, { strokeWidth: 2.5 }),
    line(cx + 6, cy - 18, cx + 6, cy + 18, { strokeWidth: 2.5 }),
  ];
  if (tag) {
    const ty = tagPos === "top" ? cy - 38 : cy + 22;
    out.push(label(cx, ty, tag, { fontSize: 14, align: "center" }));
  }
  return out;
}

export function coilH(
  cx: number,
  cy: number,
  tag?: string,
  loops = 4,
  leadLen = 18,
  tagPos: "top" | "bottom" = "bottom",
): LibraryPrimitive[] {
  const loopR = 8;
  const w = loops * loopR * 2;
  const pts: [number, number][] = [
    [cx - w / 2 - leadLen, cy],
    [cx - w / 2, cy],
  ];
  const segsPerLoop = 6;
  for (let i = 0; i < loops; i++) {
    const lcx = cx - w / 2 + i * loopR * 2 + loopR;
    for (let s = 1; s <= segsPerLoop; s++) {
      const deg = 180 + (180 * s) / segsPerLoop;
      const rad = (deg * Math.PI) / 180;
      pts.push([
        Math.round((lcx + Math.cos(rad) * loopR) * 10) / 10,
        Math.round((cy + Math.sin(rad) * loopR * 1.45) * 10) / 10,
      ]);
    }
  }
  pts.push([cx + w / 2 + leadLen, cy]);
  const out: LibraryPrimitive[] = [polyline(pts, { strokeWidth: 2, round: false })];
  if (tag) {
    const ty = tagPos === "top" ? cy - 32 : cy + 8;
    out.push(label(cx, ty, tag, { fontSize: 14, align: "center" }));
  }
  return out;
}

export function lamp(
  cx: number,
  cy: number,
  r = 16,
  tag?: string,
  leadLen = 0,
): LibraryPrimitive[] {
  const d = r * 0.707;
  const out: LibraryPrimitive[] = [];
  if (leadLen > 0) {
    out.push(line(cx - r - leadLen, cy, cx - r, cy, { strokeWidth: 2 }));
    out.push(line(cx + r, cy, cx + r + leadLen, cy, { strokeWidth: 2 }));
  }
  out.push(
    circle(cx, cy, r, { bg: "#ffffff", strokeWidth: 2 }),
    line(cx - d, cy - d, cx + d, cy + d, { strokeWidth: 1.5 }),
    line(cx - d, cy + d, cx + d, cy - d, { strokeWidth: 1.5 }),
  );
  if (tag) out.push(label(cx, cy + r + 5, tag, { fontSize: 13, align: "center" }));
  return out;
}

export function meterCircle(
  cx: number,
  cy: number,
  letter: string,
  r = 16,
  leadLen = 0,
  tag?: string,
): LibraryPrimitive[] {
  const out: LibraryPrimitive[] = [];
  if (leadLen > 0) {
    out.push(line(cx - r - leadLen, cy, cx - r, cy, { strokeWidth: 2 }));
    out.push(line(cx + r, cy, cx + r + leadLen, cy, { strokeWidth: 2 }));
  }
  out.push(
    circle(cx, cy, r, { bg: "#ffffff", strokeWidth: 2 }),
    label(cx, cy - 9, letter, { fontSize: 15, align: "center" }),
  );
  if (tag) out.push(label(cx, cy + r + 5, tag, { fontSize: 13, align: "center" }));
  return out;
}

export function switchH(cx: number, cy: number, open = true, tag?: string): LibraryPrimitive[] {
  const out: LibraryPrimitive[] = [
    line(cx - 32, cy, cx - 14, cy, { strokeWidth: 2 }),
    line(cx + 14, cy, cx + 32, cy, { strokeWidth: 2 }),
    circle(cx - 14, cy, 3.5, { bg: "#ffffff", strokeWidth: 1.5 }),
    circle(cx + 14, cy, 3.5, { bg: "#ffffff", strokeWidth: 1.5 }),
    line(cx - 12, cy - 2, open ? cx + 12 : cx + 14, open ? cy - 16 : cy, { strokeWidth: 2 }),
  ];
  if (tag) out.push(label(cx, cy + 8, tag, { fontSize: 14, align: "center" }));
  return out;
}

export function diodeH(cx: number, cy: number, tag?: string): LibraryPrimitive[] {
  const out: LibraryPrimitive[] = [
    line(cx - 30, cy, cx - 12, cy, { strokeWidth: 2 }),
    line(cx + 12, cy, cx + 30, cy, { strokeWidth: 2 }),
    polygon(
      [
        [cx - 12, cy - 12],
        [cx - 12, cy + 12],
        [cx + 12, cy],
      ],
      { bg: "#ffffff", strokeWidth: 2 },
    ),
    line(cx + 12, cy - 12, cx + 12, cy + 12, { strokeWidth: 2.5 }),
  ];
  if (tag) out.push(label(cx, cy + 16, tag, { fontSize: 13, align: "center" }));
  return out;
}

// --- Measurement & Excalidraw instantiation ---

function makeId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID().replace(/-/g, "").slice(0, 20);
  }
  return `pole_${Math.random().toString(36).slice(2, 12)}_${Date.now().toString(36)}`;
}

function makeSeed(): number {
  return Math.floor(Math.random() * 2_000_000_000) + 1;
}

function makeNonce(): number {
  return Math.floor(Math.random() * 2_000_000_000) + 1;
}

export function estimateTextBox(
  text: string,
  fontSize: number,
  mono = false,
): { width: number; height: number } {
  const lines = text.split("\n");
  const longest = Math.max(1, ...lines.map((l) => Array.from(l).length));
  const charFactor = mono ? 0.64 : 0.64;
  return {
    width: Math.max(10, Math.round(longest * fontSize * charFactor)),
    height: Math.max(fontSize * LINE_HEIGHT, Math.round(lines.length * fontSize * LINE_HEIGHT)),
  };
}

export function computePrimitivesBounds(primitives: readonly LibraryPrimitive[]): LibraryBounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const include = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  for (const p of primitives) {
    if (p.kind === "rect" || p.kind === "ellipse" || p.kind === "diamond") {
      include(p.x, p.y);
      include(p.x + p.w, p.y + p.h);
    } else if (p.kind === "line" || p.kind === "arrow") {
      for (const [px, py] of p.points) {
        include(px, py);
      }
    } else if (p.kind === "text") {
      const fontSize = p.fontSize ?? 14;
      const { width, height } = estimateTextBox(p.text, fontSize, p.mono);
      const startX =
        p.align === "center" ? p.x - width / 2 : p.align === "right" ? p.x - width : p.x;
      include(startX, p.y);
      include(startX + width, p.y + height);
    }
  }

  if (!Number.isFinite(minX)) {
    return { minX: 0, minY: 0, maxX: 100, maxY: 100, width: 100, height: 100 };
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

export function instantiateTemplateToExcalidraw(
  template: LibraryTemplate,
  options: {
    centerX: number;
    centerY: number;
    lineStyle: TemplateLineStyle;
    normalize?: (elements: unknown) => readonly ExcalidrawElementLike[];
  },
): ExcalidrawElementLike[] {
  const bounds = computePrimitivesBounds(template.primitives);
  const offsetX = options.centerX - (bounds.minX + bounds.width / 2);
  const offsetY = options.centerY - (bounds.minY + bounds.height / 2);
  const roughness = options.lineStyle === "hand" ? 1 : 0;
  const groupId = `grp_${makeId()}`;
  const now = Date.now();

  const raw: ExcalidrawElementLike[] = [];

  for (const p of template.primitives) {
    const common = {
      id: makeId(),
      angle: 0,
      opacity: p.kind === "rect" || p.kind === "ellipse" ? (p.opacity ?? 100) : 100,
      groupIds: [groupId],
      frameId: null,
      seed: makeSeed(),
      version: 1,
      versionNonce: makeNonce(),
      isDeleted: false,
      boundElements: null,
      updated: now,
      link: null,
      locked: false,
      roughness,
      fillStyle: "solid",
    };

    if (p.kind === "rect" || p.kind === "ellipse" || p.kind === "diamond") {
      raw.push({
        ...common,
        type: p.kind === "rect" ? "rectangle" : p.kind,
        x: Math.round((p.x + offsetX) * 10) / 10,
        y: Math.round((p.y + offsetY) * 10) / 10,
        width: p.w,
        height: p.h,
        strokeColor: p.stroke ?? DEFAULT_INK,
        backgroundColor: p.bg ?? "transparent",
        strokeWidth: p.strokeWidth ?? 2,
        strokeStyle: p.strokeStyle ?? "solid",
        roundness: p.kind === "rect" && p.round ? { type: 3 } : null,
      });
    } else if (p.kind === "line" || p.kind === "arrow") {
      const first = p.points[0];
      if (!first || p.points.length < 2) continue;
      const relPoints: Array<[number, number]> = p.points.map(([px, py]) => [
        Math.round((px - first[0]) * 10) / 10,
        Math.round((py - first[1]) * 10) / 10,
      ]);
      const xs = relPoints.map((pt) => pt[0]);
      const ys = relPoints.map((pt) => pt[1]);
      const w = Math.max(0.5, Math.max(...xs) - Math.min(...xs));
      const h = Math.max(0.5, Math.max(...ys) - Math.min(...ys));

      raw.push({
        ...common,
        type: p.kind,
        x: Math.round((first[0] + offsetX) * 10) / 10,
        y: Math.round((first[1] + offsetY) * 10) / 10,
        width: w,
        height: h,
        strokeColor: p.stroke ?? DEFAULT_INK,
        backgroundColor: p.kind === "line" ? (p.bg ?? "transparent") : "transparent",
        strokeWidth: p.strokeWidth ?? 2,
        strokeStyle: p.strokeStyle ?? "solid",
        roundness: p.round ? { type: 2 } : null,
        points: relPoints,
        lastCommittedPoint: null,
        startBinding: null,
        endBinding: null,
        startArrowhead: p.kind === "arrow" ? (p.startArrowhead ?? null) : null,
        endArrowhead: p.kind === "arrow" ? (p.endArrowhead ?? "arrow") : null,
        ...(p.kind === "line" ? { polygon: Boolean(p.closed) } : {}),
      });
    } else if (p.kind === "text") {
      const fontSize = p.fontSize ?? 14;
      const { width, height } = estimateTextBox(p.text, fontSize, p.mono);
      const startX =
        p.align === "center" ? p.x - width / 2 : p.align === "right" ? p.x - width : p.x;
      raw.push({
        ...common,
        type: "text",
        x: Math.round((startX + offsetX) * 10) / 10,
        y: Math.round((p.y + offsetY) * 10) / 10,
        width,
        height,
        strokeColor: p.color ?? DEFAULT_INK,
        backgroundColor: "transparent",
        strokeWidth: 1,
        strokeStyle: "solid",
        roundness: null,
        text: p.text,
        originalText: p.text,
        fontSize,
        fontFamily: p.mono ? FONT_MONO : FONT_SANS,
        textAlign: p.align ?? "left",
        verticalAlign: "top",
        containerId: null,
        lineHeight: LINE_HEIGHT,
        autoResize: true,
      });
    }
  }

  return options.normalize ? [...options.normalize(raw)] : raw;
}

/**
 * Extracts currently selected non-deleted elements into a reusable origin-normalized preset.
 * Image elements are skipped because image blobs belong to per-board SQLite storage.
 */
export function extractSelectedElementsForPreset(
  elements: readonly ExcalidrawElementLike[],
  selectedElementIds: Record<string, boolean> | undefined,
): { elements: ExcalidrawElementLike[]; skippedImagesCount: number } {
  if (!selectedElementIds) {
    return { elements: [], skippedImagesCount: 0 };
  }
  const selectedRaw = elements.filter((el) => !el.isDeleted && Boolean(selectedElementIds[el.id]));
  const skippedImagesCount = selectedRaw.filter((el) => el.type === "image").length;
  const usable = selectedRaw.filter((el) => el.type !== "image");
  if (usable.length === 0) {
    return { elements: [], skippedImagesCount };
  }

  let minX = Infinity;
  let minY = Infinity;
  for (const el of usable) {
    const x = typeof el.x === "number" ? el.x : 0;
    const y = typeof el.y === "number" ? el.y : 0;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
  }
  if (!Number.isFinite(minX)) minX = 0;
  if (!Number.isFinite(minY)) minY = 0;

  const usableIdSet = new Set(usable.map((el) => el.id));
  const normalized = usable.map((el) => {
    const clone = JSON.parse(JSON.stringify(el)) as ExcalidrawElementLike;
    clone.x = Math.round(((typeof clone.x === "number" ? clone.x : 0) - minX) * 10) / 10;
    clone.y = Math.round(((typeof clone.y === "number" ? clone.y : 0) - minY) * 10) / 10;
    if (Array.isArray(clone.boundElements)) {
      clone.boundElements = (clone.boundElements as Array<{ id: string; type: string }>).filter(
        (b) => b && usableIdSet.has(b.id),
      );
    }
    if (typeof clone.containerId === "string" && !usableIdSet.has(clone.containerId)) {
      clone.containerId = null;
    }
    if (
      clone.startBinding &&
      typeof (clone.startBinding as { elementId?: unknown }).elementId === "string" &&
      !usableIdSet.has((clone.startBinding as { elementId: string }).elementId)
    ) {
      clone.startBinding = null;
    }
    if (
      clone.endBinding &&
      typeof (clone.endBinding as { elementId?: unknown }).elementId === "string" &&
      !usableIdSet.has((clone.endBinding as { elementId: string }).elementId)
    ) {
      clone.endBinding = null;
    }
    return clone;
  });

  return { elements: normalized, skippedImagesCount };
}

/**
 * Instantiates a saved user preset onto the board with fresh IDs, remapped groups/bindings,
 * and centered placement at (centerX, centerY).
 */
export function instantiateUserPresetToExcalidraw(
  preset: UserLibraryPreset,
  options: {
    centerX: number;
    centerY: number;
    normalize?: (elements: unknown) => readonly ExcalidrawElementLike[];
  },
): ExcalidrawElementLike[] {
  const usable = preset.elements.filter((el) => el && el.type !== "image" && !el.isDeleted);
  if (usable.length === 0) return [];

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of usable) {
    const x = typeof el.x === "number" ? el.x : 0;
    const y = typeof el.y === "number" ? el.y : 0;
    const w = typeof el.width === "number" ? el.width : 0;
    const h = typeof el.height === "number" ? el.height : 0;
    minX = Math.min(minX, x, x + w);
    minY = Math.min(minY, y, y + h);
    maxX = Math.max(maxX, x, x + w);
    maxY = Math.max(maxY, y, y + h);
  }
  const offsetX = options.centerX - (minX + maxX) / 2;
  const offsetY = options.centerY - (minY + maxY) / 2;

  const idMap = new Map<string, string>();
  const groupMap = new Map<string, string>();
  for (const el of usable) {
    idMap.set(el.id, makeId());
    if (Array.isArray(el.groupIds)) {
      for (const gid of el.groupIds as string[]) {
        if (!groupMap.has(gid)) {
          groupMap.set(gid, `grp_${makeId()}`);
        }
      }
    }
  }
  const outerGroupId = usable.length > 1 ? `grp_${makeId()}` : null;
  const now = Date.now();

  const cloned = usable.map((el) => {
    const next = JSON.parse(JSON.stringify(el)) as ExcalidrawElementLike;
    next.id = idMap.get(el.id) ?? makeId();
    next.x = Math.round(((typeof next.x === "number" ? next.x : 0) + offsetX) * 10) / 10;
    next.y = Math.round(((typeof next.y === "number" ? next.y : 0) + offsetY) * 10) / 10;
    next.version = 1;
    next.versionNonce = makeNonce();
    next.seed = makeSeed();
    next.updated = now;
    next.isDeleted = false;

    const remappedGroups = Array.isArray(el.groupIds)
      ? (el.groupIds as string[]).map((g) => groupMap.get(g) ?? g)
      : [];
    if (outerGroupId && !remappedGroups.includes(outerGroupId)) {
      remappedGroups.push(outerGroupId);
    }
    next.groupIds = remappedGroups;

    if (typeof next.containerId === "string") {
      next.containerId = idMap.get(next.containerId) ?? null;
    }
    if (Array.isArray(next.boundElements)) {
      next.boundElements = (next.boundElements as Array<{ id: string; type: string }>)
        .filter((b) => b && idMap.has(b.id))
        .map((b) => ({ ...b, id: idMap.get(b.id) ?? b.id }));
    }
    if (next.startBinding && typeof next.startBinding === "object") {
      const sb = next.startBinding as { elementId?: string };
      const mapped = sb.elementId ? idMap.get(sb.elementId) : undefined;
      next.startBinding = mapped ? { ...sb, elementId: mapped } : null;
    }
    if (next.endBinding && typeof next.endBinding === "object") {
      const eb = next.endBinding as { elementId?: string };
      const mapped = eb.elementId ? idMap.get(eb.elementId) : undefined;
      next.endBinding = mapped ? { ...eb, elementId: mapped } : null;
    }
    return next;
  });

  return options.normalize ? [...options.normalize(cloned)] : cloned;
}
