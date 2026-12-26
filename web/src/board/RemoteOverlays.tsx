import React from "react";
import type { InterpolatedCursor } from "../collab/index.js";
import { RU_STRINGS } from "../i18n/ru.js";

interface RemoteOverlaysProps {
  remoteCursors: readonly InterpolatedCursor[];
  scrollX: number;
  scrollY: number;
  zoomValue: number;
  containerWidth: number;
  containerHeight: number;
  onJumpToUser: (x: number, y: number) => void;
}

/**
 * Isolated memoized overlay layer for remote collaborator cursors and off-screen indicators.
 * Laser pointer peers are skipped here because Excalidraw's built-in LaserTrails renders their
 * pointer dot, name badge, and fading trail — preventing double laser badges.
 */
export const RemoteOverlays = React.memo(function RemoteOverlays({
  remoteCursors,
  scrollX,
  scrollY,
  zoomValue,
  containerWidth,
  containerHeight,
  onJumpToUser,
}: RemoteOverlaysProps) {
  if (remoteCursors.length === 0) {
    return null;
  }

  const padding = 40;

  return (
    <>
      <div
        className="board-offscreen-indicators-layer"
        aria-hidden="true"
        data-testid="offscreen-indicators-layer"
      >
        {remoteCursors.map((cursor) => {
          const sX = (cursor.x + scrollX) * zoomValue;
          const sY = (cursor.y + scrollY) * zoomValue;
          const isOffscreen = sX < 0 || sX > containerWidth || sY < 0 || sY > containerHeight;
          if (!isOffscreen) {
            return null;
          }

          const clampedX = Math.max(padding, Math.min(containerWidth - padding, sX));
          const clampedY = Math.max(padding, Math.min(containerHeight - padding, sY));

          let arrow = "→";
          if (sX < 0 && sY < 0) arrow = "↖";
          else if (sX > containerWidth && sY < 0) arrow = "↗";
          else if (sX < 0 && sY > containerHeight) arrow = "↙";
          else if (sX > containerWidth && sY > containerHeight) arrow = "↘";
          else if (sX < 0) arrow = "←";
          else if (sX > containerWidth) arrow = "→";
          else if (sY < 0) arrow = "↑";
          else if (sY > containerHeight) arrow = "↓";

          return (
            <button
              key={`offscreen-${cursor.clientId}`}
              type="button"
              className="board-offscreen-indicator"
              style={{
                left: `${clampedX}px`,
                top: `${clampedY}px`,
                backgroundColor: cursor.color,
              }}
              onClick={() => onJumpToUser(cursor.x, cursor.y)}
              data-testid={`offscreen-indicator-${cursor.clientId}`}
              title={`${RU_STRINGS.jumpToUserPrefix} ${cursor.nick}`}
            >
              <span>{arrow}</span>
              <span>{cursor.nick}</span>
            </button>
          );
        })}
      </div>

      <div className="board-cursors-layer" aria-hidden="true" data-testid="remote-cursors-layer">
        {remoteCursors.map((cursor) => {
          // Excalidraw's built-in LaserTrails renders laser pointers & badges directly; skip here to avoid doubling
          if (cursor.tool === "laser") {
            return null;
          }
          const screenX = (cursor.x + scrollX) * zoomValue;
          const screenY = (cursor.y + scrollY) * zoomValue;
          return (
            <div
              key={cursor.clientId}
              className="board-remote-cursor"
              data-testid={`remote-cursor-${cursor.clientId}`}
              style={{
                transform: `translate3d(${screenX.toFixed(1)}px, ${screenY.toFixed(1)}px, 0)`,
              }}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill={cursor.color}
                stroke="#ffffff"
                strokeWidth="2"
              >
                <path d="M4 3l16 7-7 2-2 7-7-16z" />
              </svg>
              <span className="board-remote-cursor-nick" style={{ backgroundColor: cursor.color }}>
                {cursor.nick}
              </span>
            </div>
          );
        })}
      </div>
    </>
  );
});
