import { BINDABLE_TRANSPARENT_BG, type ExcalidrawElementLike } from "../collab/index.js";

export interface ErasableItem {
  id: string;
  el: ExcalidrawElementLike;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  cx: number;
  cy: number;
  angle: number;
  cosNeg: number;
  sinNeg: number;
  localMinX: number;
  localMinY: number;
  localMaxX: number;
  localMaxY: number;
}

export interface EraserTrailPoint {
  x: number;
  y: number;
  t: number;
}

function getPointsArray(
  el: ExcalidrawElementLike,
): ReadonlyArray<readonly [number, number]> | null {
  const raw = (el as { points?: unknown }).points;
  if (!Array.isArray(raw) || raw.length === 0) {
    return null;
  }
  return raw as ReadonlyArray<readonly [number, number]>;
}

/**
 * Builds a flat world-space AABB index of all erasable elements once at eraser pointerdown.
 * Skips deleted, locked, and image elements in O(1) so photos/PDFs are never dimmed or erased.
 */
export function buildErasableIndex(elements: readonly ExcalidrawElementLike[]): ErasableItem[] {
  const index: ErasableItem[] = [];

  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    if (!el || el.isDeleted === true || el.locked === true || el.type === "image") {
      continue;
    }
    const x = typeof el.x === "number" && Number.isFinite(el.x) ? el.x : 0;
    const y = typeof el.y === "number" && Number.isFinite(el.y) ? el.y : 0;
    const w = typeof el.width === "number" && Number.isFinite(el.width) ? el.width : 0;
    const h = typeof el.height === "number" && Number.isFinite(el.height) ? el.height : 0;
    const angle = typeof el.angle === "number" && Number.isFinite(el.angle) ? el.angle : 0;
    const strokePad =
      typeof el.strokeWidth === "number" && Number.isFinite(el.strokeWidth)
        ? Math.max(2, el.strokeWidth * 2.5)
        : 2.5;

    let localMinX: number;
    let localMinY: number;
    let localMaxX: number;
    let localMaxY: number;

    const pts = getPointsArray(el);
    if (pts && (el.type === "freedraw" || el.type === "line" || el.type === "arrow")) {
      localMinX = Infinity;
      localMinY = Infinity;
      localMaxX = -Infinity;
      localMaxY = -Infinity;
      for (let j = 0; j < pts.length; j++) {
        const pt = pts[j];
        if (!pt) continue;
        const px = x + pt[0];
        const py = y + pt[1];
        if (px < localMinX) localMinX = px;
        if (py < localMinY) localMinY = py;
        if (px > localMaxX) localMaxX = px;
        if (py > localMaxY) localMaxY = py;
      }
      if (!Number.isFinite(localMinX)) {
        localMinX = x;
        localMinY = y;
        localMaxX = x + Math.abs(w);
        localMaxY = y + Math.abs(h);
      }
    } else {
      localMinX = Math.min(x, x + w);
      localMaxX = Math.max(x, x + w);
      localMinY = Math.min(y, y + h);
      localMaxY = Math.max(y, y + h);
    }

    const cx = (localMinX + localMaxX) / 2;
    const cy = (localMinY + localMaxY) / 2;

    let minX = localMinX - strokePad;
    let minY = localMinY - strokePad;
    let maxX = localMaxX + strokePad;
    let maxY = localMaxY + strokePad;

    let cosNeg = 1;
    let sinNeg = 0;
    if (angle !== 0) {
      cosNeg = Math.cos(-angle);
      sinNeg = Math.sin(-angle);
      const halfW = (localMaxX - localMinX) / 2 + strokePad;
      const halfH = (localMaxY - localMinY) / 2 + strokePad;
      const absCos = Math.abs(cosNeg);
      const absSin = Math.abs(sinNeg);
      const rotHalfW = halfW * absCos + halfH * absSin;
      const rotHalfH = halfW * absSin + halfH * absCos;
      minX = cx - rotHalfW;
      maxX = cx + rotHalfW;
      minY = cy - rotHalfH;
      maxY = cy + rotHalfH;
    }

    index.push({
      id: el.id,
      el,
      minX,
      minY,
      maxX,
      maxY,
      cx,
      cy,
      angle,
      cosNeg,
      sinNeg,
      localMinX,
      localMinY,
      localMaxX,
      localMaxY,
    });
  }

  return index;
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) {
    const ex = px - ax;
    const ey = py - ay;
    return ex * ex + ey * ey;
  }
  let t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const projX = ax + t * dx;
  const projY = ay + t * dy;
  const ex = px - projX;
  const ey = py - projY;
  return ex * ex + ey * ey;
}

function orient2d(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): boolean {
  const o1 = orient2d(ax, ay, bx, by, cx, cy);
  const o2 = orient2d(ax, ay, bx, by, dx, dy);
  const o3 = orient2d(cx, cy, dx, dy, ax, ay);
  const o4 = orient2d(cx, cy, dx, dy, bx, by);
  return ((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0));
}

function segmentToSegmentDistSq(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): number {
  if (segmentsIntersect(ax, ay, bx, by, cx, cy, dx, dy)) {
    return 0;
  }
  const d1 = pointToSegmentDistSq(ax, ay, cx, cy, dx, dy);
  const d2 = pointToSegmentDistSq(bx, by, cx, cy, dx, dy);
  const d3 = pointToSegmentDistSq(cx, cy, ax, ay, bx, by);
  const d4 = pointToSegmentDistSq(dx, dy, ax, ay, bx, by);
  return Math.min(d1, d2, d3, d4);
}

function segmentIntersectsRect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): boolean {
  if (Math.max(ax, bx) < minX || Math.min(ax, bx) > maxX) return false;
  if (Math.max(ay, by) < minY || Math.min(ay, by) > maxY) return false;
  if (ax >= minX && ax <= maxX && ay >= minY && ay <= maxY) return true;
  if (bx >= minX && bx <= maxX && by >= minY && by <= maxY) return true;
  return (
    segmentsIntersect(ax, ay, bx, by, minX, minY, maxX, minY) ||
    segmentsIntersect(ax, ay, bx, by, maxX, minY, maxX, maxY) ||
    segmentsIntersect(ax, ay, bx, by, maxX, maxY, minX, maxY) ||
    segmentsIntersect(ax, ay, bx, by, minX, maxY, minX, minY)
  );
}

function hitTestPolyline(
  item: ErasableItem,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  hitDist: number,
): boolean {
  const pts = getPointsArray(item.el);
  if (!pts || pts.length === 0) return false;
  const ox = typeof item.el.x === "number" ? item.el.x : 0;
  const oy = typeof item.el.y === "number" ? item.el.y : 0;
  const hitDistSq = hitDist * hitDist;

  if (pts.length === 1) {
    const p0 = pts[0];
    if (!p0) return false;
    return pointToSegmentDistSq(ox + p0[0], oy + p0[1], ax, ay, bx, by) <= hitDistSq;
  }

  const segMinX = Math.min(ax, bx) - hitDist;
  const segMaxX = Math.max(ax, bx) + hitDist;
  const segMinY = Math.min(ay, by) - hitDist;
  const segMaxY = Math.max(ay, by) + hitDist;

  for (let i = 0; i < pts.length - 1; i++) {
    const p1 = pts[i];
    const p2 = pts[i + 1];
    if (!p1 || !p2) continue;
    const x1 = ox + p1[0];
    const y1 = oy + p1[1];
    const x2 = ox + p2[0];
    const y2 = oy + p2[1];

    if (
      Math.max(x1, x2) < segMinX ||
      Math.min(x1, x2) > segMaxX ||
      Math.max(y1, y2) < segMinY ||
      Math.min(y1, y2) > segMaxY
    ) {
      continue;
    }

    if (segmentToSegmentDistSq(ax, ay, bx, by, x1, y1, x2, y2) <= hitDistSq) {
      return true;
    }
  }
  return false;
}

function hitTestShape(
  item: ErasableItem,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  hitDist: number,
): boolean {
  const { el, localMinX, localMinY, localMaxX, localMaxY } = item;
  const bg = el.backgroundColor;
  const hasVisibleFill =
    typeof bg === "string" &&
    bg.length > 0 &&
    bg !== "transparent" &&
    bg !== BINDABLE_TRANSPARENT_BG;

  if (el.type === "text" || hasVisibleFill) {
    return segmentIntersectsRect(
      ax,
      ay,
      bx,
      by,
      localMinX - hitDist,
      localMinY - hitDist,
      localMaxX + hitDist,
      localMaxY + hitDist,
    );
  }

  const hitDistSq = hitDist * hitDist;

  if (el.type === "diamond") {
    const mx = (localMinX + localMaxX) / 2;
    const my = (localMinY + localMaxY) / 2;
    const edges: ReadonlyArray<readonly [number, number, number, number]> = [
      [mx, localMinY, localMaxX, my],
      [localMaxX, my, mx, localMaxY],
      [mx, localMaxY, localMinX, my],
      [localMinX, my, mx, localMinY],
    ];
    for (const [x1, y1, x2, y2] of edges) {
      if (segmentToSegmentDistSq(ax, ay, bx, by, x1, y1, x2, y2) <= hitDistSq) {
        return true;
      }
    }
    return false;
  }

  if (el.type === "ellipse") {
    const rx = Math.max(1, (localMaxX - localMinX) / 2);
    const ry = Math.max(1, (localMaxY - localMinY) / 2);
    const cx = (localMinX + localMaxX) / 2;
    const cy = (localMinY + localMaxY) / 2;
    const steps = 16;
    let prevX = cx + rx;
    let prevY = cy;
    for (let i = 1; i <= steps; i++) {
      const theta = (i / steps) * Math.PI * 2;
      const nx = cx + rx * Math.cos(theta);
      const ny = cy + ry * Math.sin(theta);
      if (segmentToSegmentDistSq(ax, ay, bx, by, prevX, prevY, nx, ny) <= hitDistSq) {
        return true;
      }
      prevX = nx;
      prevY = ny;
    }
    return false;
  }

  // Default hollow rectangle / frame border
  const edges: ReadonlyArray<readonly [number, number, number, number]> = [
    [localMinX, localMinY, localMaxX, localMinY],
    [localMaxX, localMinY, localMaxX, localMaxY],
    [localMaxX, localMaxY, localMinX, localMaxY],
    [localMinX, localMaxY, localMinX, localMinY],
  ];
  for (const [x1, y1, x2, y2] of edges) {
    if (segmentToSegmentDistSq(ax, ay, bx, by, x1, y1, x2, y2) <= hitDistSq) {
      return true;
    }
  }
  return false;
}

/**
 * Finds all erasable element IDs intersected by world-space eraser segment (ax, ay) -> (bx, by).
 * Skips IDs already in `skipIds` (e.g. already marked pending erasure) for near-zero repeated work.
 */
export function findHitElementsAlongSegment(
  index: readonly ErasableItem[],
  ax: number,
  ay: number,
  bx: number,
  by: number,
  radius: number,
  skipIds?: ReadonlySet<string>,
): string[] {
  const segMinX = Math.min(ax, bx) - radius;
  const segMaxX = Math.max(ax, bx) + radius;
  const segMinY = Math.min(ay, by) - radius;
  const segMaxY = Math.max(ay, by) + radius;

  const hits: string[] = [];

  for (let i = 0; i < index.length; i++) {
    const item = index[i];
    if (!item) continue;
    if (skipIds && skipIds.has(item.id)) continue;

    // Fast O(1) AABB rejection
    if (item.maxX < segMinX || item.minX > segMaxX || item.maxY < segMinY || item.minY > segMaxY) {
      continue;
    }

    let lax = ax;
    let lay = ay;
    let lbx = bx;
    let lby = by;

    if (item.angle !== 0) {
      const dax = ax - item.cx;
      const day = ay - item.cy;
      lax = item.cx + dax * item.cosNeg - day * item.sinNeg;
      lay = item.cy + dax * item.sinNeg + day * item.cosNeg;

      const dbx = bx - item.cx;
      const dby = by - item.cy;
      lbx = item.cx + dbx * item.cosNeg - dby * item.sinNeg;
      lby = item.cy + dbx * item.sinNeg + dby * item.cosNeg;
    }

    const strokeW =
      typeof item.el.strokeWidth === "number" && Number.isFinite(item.el.strokeWidth)
        ? item.el.strokeWidth
        : 1;
    const hitDist = radius + Math.max(2, strokeW * 2.5);

    const isHit =
      item.el.type === "freedraw" || item.el.type === "line" || item.el.type === "arrow"
        ? hitTestPolyline(item, lax, lay, lbx, lby, hitDist)
        : hitTestShape(item, lax, lay, lbx, lby, hitDist);

    if (isHit) {
      hits.push(item.id);
    }
  }

  return hits;
}

/**
 * Expands hit IDs with bound text / container / group / frame companions while strictly excluding
 * locked elements and images.
 */
export function expandRelatedEraseIds(
  seedIds: readonly string[],
  elements: readonly ExcalidrawElementLike[],
): string[] {
  if (seedIds.length === 0) return [];
  const result = new Set<string>(seedIds);
  const groupIds = new Set<string>();
  const containerIds = new Set<string>();

  for (const el of elements) {
    if (!el || el.isDeleted || el.locked || el.type === "image") continue;
    if (result.has(el.id)) {
      if (typeof el.containerId === "string" && el.containerId) {
        containerIds.add(el.containerId);
      }
      const gids = (el as { groupIds?: readonly string[] }).groupIds;
      if (Array.isArray(gids) && gids.length > 0) {
        const outer = gids[gids.length - 1];
        if (outer) groupIds.add(outer);
      }
    }
  }

  for (const el of elements) {
    if (!el || el.isDeleted || el.locked || el.type === "image") continue;
    if (containerIds.has(el.id)) {
      result.add(el.id);
    }
    if (typeof el.containerId === "string" && result.has(el.containerId)) {
      result.add(el.id);
    }
    const frameId = (el as { frameId?: string | null }).frameId;
    if (typeof frameId === "string" && result.has(frameId)) {
      result.add(el.id);
    }
    if (groupIds.size > 0) {
      const gids = (el as { groupIds?: readonly string[] }).groupIds;
      if (Array.isArray(gids) && gids.some((g) => groupIds.has(g))) {
        result.add(el.id);
      }
    }
  }

  return Array.from(result);
}

/**
 * Atomically marks all pending IDs as `isDeleted: true` with bumped versions.
 * Guarantees images and locked elements are never deleted.
 */
export function commitErasedElements(
  elements: readonly ExcalidrawElementLike[],
  pendingIds: ReadonlySet<string>,
  nowMs = Date.now(),
): { elements: ExcalidrawElementLike[]; erasedCount: number } {
  if (pendingIds.size === 0) {
    return { elements: elements as ExcalidrawElementLike[], erasedCount: 0 };
  }

  let erasedCount = 0;
  const next = elements.map((el) => {
    if (!el || el.isDeleted || el.locked || el.type === "image") {
      return el;
    }
    if (pendingIds.has(el.id)) {
      erasedCount += 1;
      return {
        ...el,
        isDeleted: true,
        version: el.version + 1,
        versionNonce: Math.floor(Math.random() * 2147483647),
        updated: nowMs,
      };
    }
    return el;
  });

  return { elements: next, erasedCount };
}

/**
 * Draws the lightweight fading eraser trail and subtle highlight masks for pending-erasure items
 * directly onto a dedicated transparent canvas overlay (zero Excalidraw static canvas redraws).
 */
export function renderEraserOverlay(
  canvas: HTMLCanvasElement,
  trail: readonly EraserTrailPoint[],
  pendingItems: readonly ErasableItem[],
  scrollX: number,
  scrollY: number,
  zoom: number,
  isDark: boolean,
  nowPerf: number,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const dpr = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const targetW = Math.max(1, Math.round(width * dpr));
  const targetH = Math.max(1, Math.round(height * dpr));
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  // 1. Subtle neutral ghost veil over elements marked for erasure (calm, no loud colors)
  if (pendingItems.length > 0) {
    ctx.save();
    ctx.fillStyle = isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.05)";
    ctx.strokeStyle = isDark ? "rgba(255, 255, 255, 0.22)" : "rgba(100, 116, 139, 0.26)";
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);

    for (let i = 0; i < pendingItems.length; i++) {
      const item = pendingItems[i];
      if (!item) continue;
      const sx = (item.minX + scrollX) * zoom;
      const sy = (item.minY + scrollY) * zoom;
      const sw = Math.max(6, (item.maxX - item.minX) * zoom);
      const sh = Math.max(6, (item.maxY - item.minY) * zoom);
      if (sx + sw < -20 || sy + sh < -20 || sx > width + 20 || sy > height + 20) {
        continue;
      }
      ctx.beginPath();
      ctx.roundRect(sx, sy, sw, sh, 4);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  // 2. Smooth fading eraser trail (220ms lifetime)
  if (trail.length >= 2) {
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (let i = 1; i < trail.length; i++) {
      const p0 = trail[i - 1];
      const p1 = trail[i];
      if (!p0 || !p1) continue;
      const age = nowPerf - p1.t;
      if (age > 220) continue;
      const life = Math.max(0, 1 - age / 220);
      ctx.strokeStyle = isDark
        ? `rgba(244, 244, 245, ${(0.35 * life).toFixed(3)})`
        : `rgba(30, 41, 59, ${(0.24 * life).toFixed(3)})`;
      ctx.lineWidth = Math.max(2, 10 * life);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }
    ctx.restore();
  }
}
