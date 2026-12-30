import type { ExcalidrawElementLike } from "../collab/index.js";
import { computePrimitivesBounds, DEFAULT_INK } from "./builders.js";
import type { LibraryPrimitive, TemplateStrokeStyle } from "./types.js";

function dashArrayFor(style: TemplateStrokeStyle | undefined): string | undefined {
  if (style === "dashed") return "6 4";
  if (style === "dotted") return "2 3";
  return undefined;
}

function adaptInkColor(color: string | undefined): string {
  if (!color || color.toLowerCase() === DEFAULT_INK.toLowerCase() || color === "#000000") {
    return "currentColor";
  }
  return color;
}

function arrowHeadPoints(x1: number, y1: number, x2: number, y2: number, size = 7): string {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const bx = x2 - ux * size;
  const by = y2 - uy * size;
  const w = size * 0.48;
  return `${x2},${y2} ${bx + nx * w},${by + ny * w} ${bx - nx * w},${by - ny * w}`;
}

export function TemplatePreviewSvg({ primitives }: { primitives: readonly LibraryPrimitive[] }) {
  const b = computePrimitivesBounds(primitives);
  const pad = 12;
  const vb = `${b.minX - pad} ${b.minY - pad} ${b.width + pad * 2} ${b.height + pad * 2}`;

  return (
    <svg
      className="pole-library-preview-svg"
      viewBox={vb}
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
    >
      {primitives.map((p, idx) => {
        if (p.kind === "rect") {
          return (
            <rect
              key={idx}
              x={p.x}
              y={p.y}
              width={p.w}
              height={p.h}
              rx={p.round ? 6 : 0}
              fill={p.bg ?? "none"}
              fillOpacity={p.opacity !== undefined ? p.opacity / 100 : 1}
              stroke={p.stroke === "transparent" ? "none" : adaptInkColor(p.stroke)}
              strokeWidth={p.strokeWidth ?? 1.8}
              strokeDasharray={dashArrayFor(p.strokeStyle)}
            />
          );
        }
        if (p.kind === "ellipse") {
          return (
            <ellipse
              key={idx}
              cx={p.x + p.w / 2}
              cy={p.y + p.h / 2}
              rx={p.w / 2}
              ry={p.h / 2}
              fill={p.bg ?? "none"}
              fillOpacity={p.opacity !== undefined ? p.opacity / 100 : 1}
              stroke={p.stroke === "transparent" ? "none" : adaptInkColor(p.stroke)}
              strokeWidth={p.strokeWidth ?? 1.8}
              strokeDasharray={dashArrayFor(p.strokeStyle)}
            />
          );
        }
        if (p.kind === "diamond") {
          const cx = p.x + p.w / 2;
          const cy = p.y + p.h / 2;
          const pts = `${cx},${p.y} ${p.x + p.w},${cy} ${cx},${p.y + p.h} ${p.x},${cy}`;
          return (
            <polygon
              key={idx}
              points={pts}
              fill={p.bg ?? "none"}
              stroke={adaptInkColor(p.stroke)}
              strokeWidth={p.strokeWidth ?? 1.8}
              strokeDasharray={dashArrayFor(p.strokeStyle)}
            />
          );
        }
        if (p.kind === "line") {
          const pts = p.points.map(([x, y]) => `${x},${y}`).join(" ");
          if (p.closed) {
            return (
              <polygon
                key={idx}
                points={pts}
                fill={p.bg ?? "none"}
                stroke={adaptInkColor(p.stroke)}
                strokeWidth={p.strokeWidth ?? 1.8}
                strokeDasharray={dashArrayFor(p.strokeStyle)}
                strokeLinejoin="round"
              />
            );
          }
          return (
            <polyline
              key={idx}
              points={pts}
              fill={p.bg ?? "none"}
              stroke={adaptInkColor(p.stroke)}
              strokeWidth={p.strokeWidth ?? 1.8}
              strokeDasharray={dashArrayFor(p.strokeStyle)}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          );
        }
        if (p.kind === "arrow") {
          const first = p.points[0];
          const second = p.points[1];
          const last = p.points[p.points.length - 1];
          const prev = p.points[p.points.length - 2];
          if (!first || !second || !last || !prev) return null;
          const stroke = adaptInkColor(p.stroke);
          const pts = p.points.map(([x, y]) => `${x},${y}`).join(" ");
          return (
            <g key={idx}>
              <polyline
                points={pts}
                fill="none"
                stroke={stroke}
                strokeWidth={p.strokeWidth ?? 1.8}
                strokeDasharray={dashArrayFor(p.strokeStyle)}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {p.endArrowhead !== null && (
                <polygon
                  points={arrowHeadPoints(prev[0], prev[1], last[0], last[1], 7)}
                  fill={stroke}
                />
              )}
              {p.startArrowhead === "arrow" && (
                <polygon
                  points={arrowHeadPoints(second[0], second[1], first[0], first[1], 7)}
                  fill={stroke}
                />
              )}
            </g>
          );
        }
        if (p.kind === "text") {
          const anchor = p.align === "center" ? "middle" : p.align === "right" ? "end" : "start";
          return (
            <text
              key={idx}
              x={p.x}
              y={p.y + (p.fontSize ?? 14) * 0.92}
              fill={adaptInkColor(p.color)}
              fontSize={p.fontSize ?? 14}
              fontFamily={
                p.mono
                  ? "ui-monospace, SFMono-Regular, Menlo, monospace"
                  : "system-ui, -apple-system, sans-serif"
              }
              textAnchor={anchor}
            >
              {p.text}
            </text>
          );
        }
        return null;
      })}
    </svg>
  );
}

/**
 * Lightweight inline SVG preview for user-saved Excalidraw element presets.
 */
export function PresetPreviewSvg({ elements }: { elements: readonly ExcalidrawElementLike[] }) {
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

  for (const el of elements) {
    if (el.isDeleted) continue;
    const x = typeof el.x === "number" ? el.x : 0;
    const y = typeof el.y === "number" ? el.y : 0;
    const w = typeof el.width === "number" ? el.width : 0;
    const h = typeof el.height === "number" ? el.height : 0;
    include(x, y);
    include(x + w, y + h);
    if (Array.isArray(el.points)) {
      for (const pt of el.points as Array<[number, number]>) {
        if (Array.isArray(pt) && typeof pt[0] === "number" && typeof pt[1] === "number") {
          include(x + pt[0], y + pt[1]);
        }
      }
    }
  }

  if (!Number.isFinite(minX)) {
    return null;
  }
  const pad = 10;
  const vb = `${minX - pad} ${minY - pad} ${Math.max(20, maxX - minX) + pad * 2} ${Math.max(20, maxY - minY) + pad * 2}`;

  return (
    <svg
      className="pole-library-preview-svg"
      viewBox={vb}
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
    >
      {elements.map((el) => {
        if (el.isDeleted) return null;
        const x = typeof el.x === "number" ? el.x : 0;
        const y = typeof el.y === "number" ? el.y : 0;
        const w = typeof el.width === "number" ? el.width : 0;
        const h = typeof el.height === "number" ? el.height : 0;
        const stroke = adaptInkColor(
          typeof el.strokeColor === "string" ? el.strokeColor : undefined,
        );
        const bg =
          typeof el.backgroundColor === "string" && el.backgroundColor !== "transparent"
            ? el.backgroundColor
            : "none";
        const sw = typeof el.strokeWidth === "number" ? el.strokeWidth : 2;
        const dash = dashArrayFor(
          el.strokeStyle === "dashed" || el.strokeStyle === "dotted" ? el.strokeStyle : "solid",
        );

        if (el.type === "rectangle") {
          return (
            <rect
              key={el.id}
              x={x}
              y={y}
              width={Math.abs(w)}
              height={Math.abs(h)}
              fill={bg}
              stroke={stroke}
              strokeWidth={sw}
              strokeDasharray={dash}
            />
          );
        }
        if (el.type === "ellipse") {
          return (
            <ellipse
              key={el.id}
              cx={x + w / 2}
              cy={y + h / 2}
              rx={Math.abs(w / 2)}
              ry={Math.abs(h / 2)}
              fill={bg}
              stroke={stroke}
              strokeWidth={sw}
              strokeDasharray={dash}
            />
          );
        }
        if (el.type === "diamond") {
          const pts = `${x + w / 2},${y} ${x + w},${y + h / 2} ${x + w / 2},${y + h} ${x},${y + h / 2}`;
          return (
            <polygon
              key={el.id}
              points={pts}
              fill={bg}
              stroke={stroke}
              strokeWidth={sw}
              strokeDasharray={dash}
            />
          );
        }
        if (
          (el.type === "line" || el.type === "arrow" || el.type === "freedraw") &&
          Array.isArray(el.points)
        ) {
          const rawPts = el.points as Array<[number, number]>;
          const last = rawPts[rawPts.length - 1];
          const prev = rawPts[rawPts.length - 2];
          if (!last || !prev) return null;
          const pts = rawPts.map(([px, py]) => `${x + px},${y + py}`).join(" ");
          return (
            <g key={el.id}>
              <polyline
                points={pts}
                fill={el.type === "line" && el.polygon ? bg : "none"}
                stroke={stroke}
                strokeWidth={sw}
                strokeDasharray={dash}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {el.type === "arrow" && el.endArrowhead !== null && (
                <polygon
                  points={arrowHeadPoints(x + prev[0], y + prev[1], x + last[0], y + last[1], 7)}
                  fill={stroke}
                />
              )}
            </g>
          );
        }
        if (el.type === "text" && typeof el.text === "string") {
          const fs = typeof el.fontSize === "number" ? el.fontSize : 14;
          return (
            <text
              key={el.id}
              x={x}
              y={y + fs * 0.92}
              fill={stroke}
              fontSize={fs}
              fontFamily="system-ui, -apple-system, sans-serif"
            >
              {el.text.split("\n")[0]}
            </text>
          );
        }
        return null;
      })}
    </svg>
  );
}
