import {
  blobToDataUrl,
  computeSha1Hex,
  MAX_FILE_BYTES,
  type CompressedImageResult,
} from "../collab/files.js";

export const MAX_PDF_FILE_BYTES = 50 * 1024 * 1024; // 50 MiB client-side input guard
export const MAX_PDF_PAGES_PER_IMPORT = 25;
export const PDF_SHARP_MAX_DIMENSION = 2200; // Print-sharp math formulas & dense 2-column ЕГЭ sheets
export const PDF_COMPACT_MAX_DIMENSION = 1400;
export const PDF_PAGE_WORLD_WIDTH = 760;
export const PDF_PAGE_GAP_PX = 36;

export type PdfLayoutMode = "vertical" | "grid2";
export type PdfQualityMode = "sharp" | "compact";

export interface ParsedPageSelection {
  pages: number[];
  truncated: boolean;
  error: string | null;
}

/**
 * Parses a human-friendly page range expression such as `"1-5"`, `"1, 3, 5-8"`, or empty (= all pages).
 * Deduplicates, sorts ascending, clamps to `[1..totalPages]`, and caps at `maxPages`.
 */
export function parsePageSelection(
  rawInput: string,
  totalPages: number,
  maxPages = MAX_PDF_PAGES_PER_IMPORT,
): ParsedPageSelection {
  if (!Number.isInteger(totalPages) || totalPages < 1) {
    return { pages: [], truncated: false, error: "В файле нет страниц" };
  }

  const trimmed = rawInput.trim();
  if (!trimmed) {
    const limit = Math.min(totalPages, maxPages);
    const pages: number[] = [];
    for (let i = 1; i <= limit; i++) {
      pages.push(i);
    }
    return { pages, truncated: totalPages > maxPages, error: null };
  }

  const selected = new Set<number>();
  const tokens = trimmed.split(/[,;\s]+/).filter(Boolean);

  for (const token of tokens) {
    const rangeMatch = /^(\d+)\s*[-–—]\s*(\d+)$/.exec(token);
    if (rangeMatch) {
      const a = Number.parseInt(rangeMatch[1] ?? "", 10);
      const b = Number.parseInt(rangeMatch[2] ?? "", 10);
      if (!Number.isFinite(a) || !Number.isFinite(b) || a < 1 || b < 1) {
        return {
          pages: [],
          truncated: false,
          error: `Некорректный диапазон «${token}». Пример: 1-4, 7`,
        };
      }
      const start = Math.max(1, Math.min(a, b));
      const end = Math.min(totalPages, Math.max(a, b));
      for (let p = start; p <= end; p++) {
        selected.add(p);
      }
      continue;
    }

    if (/^\d+$/.test(token)) {
      const p = Number.parseInt(token, 10);
      if (p >= 1 && p <= totalPages) {
        selected.add(p);
      }
      continue;
    }

    return {
      pages: [],
      truncated: false,
      error: `Некорректный формат «${token}». Укажите номера вроде 1-5 или 1, 3, 6`,
    };
  }

  const sorted = Array.from(selected).sort((a, b) => a - b);
  if (sorted.length === 0) {
    return {
      pages: [],
      truncated: false,
      error: `Выберите страницы от 1 до ${totalPages}`,
    };
  }

  const truncated = sorted.length > maxPages;
  return {
    pages: truncated ? sorted.slice(0, maxPages) : sorted,
    truncated,
    error: null,
  };
}

export interface PdfPagePlacement {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Computes clean non-overlapping world coordinates for rendered PDF pages on the Excalidraw canvas.
 */
export function computePdfPagePlacements(
  pages: ReadonlyArray<{ width: number; height: number }>,
  layout: PdfLayoutMode,
  anchorX: number,
  anchorY: number,
  targetWidth = PDF_PAGE_WORLD_WIDTH,
  gap = PDF_PAGE_GAP_PX,
): PdfPagePlacement[] {
  const placements: PdfPagePlacement[] = [];
  if (pages.length === 0) return placements;

  if (layout === "vertical") {
    let cursorY = anchorY;
    for (const page of pages) {
      const aspect = page.width > 0 && page.height > 0 ? page.height / page.width : 1.414;
      const w = targetWidth;
      const h = Math.round(targetWidth * aspect);
      placements.push({ x: anchorX, y: cursorY, width: w, height: h });
      cursorY += h + gap;
    }
    return placements;
  }

  // 2-column grid layout
  const cols = 2;
  let rowY = anchorY;
  let rowMaxH = 0;

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    if (!page) continue;
    const col = i % cols;
    if (col === 0 && i > 0) {
      rowY += rowMaxH + gap;
      rowMaxH = 0;
    }
    const aspect = page.width > 0 && page.height > 0 ? page.height / page.width : 1.414;
    const w = targetWidth;
    const h = Math.round(targetWidth * aspect);
    const x = anchorX + col * (targetWidth + gap);
    placements.push({ x, y: rowY, width: w, height: h });
    if (h > rowMaxH) {
      rowMaxH = h;
    }
  }

  return placements;
}

export interface RenderedPdfPage extends CompressedImageResult {
  pageNumber: number;
}

export interface OpenedPdfSession {
  numPages: number;
  renderThumbnail: (pageNumber: number, maxWidth?: number) => Promise<string>;
  renderPageAsImage: (pageNumber: number, quality?: PdfQualityMode) => Promise<RenderedPdfPage>;
  destroy: () => Promise<void>;
}

/**
 * Lazily loads `pdfjs-dist` on demand (zero initial bundle impact for students/tablets),
 * configures self-hosted worker/CMaps/standard fonts under strict CSP, and opens a local PDF file.
 */
export async function openPdfSession(file: File): Promise<OpenedPdfSession> {
  if (file.size > MAX_PDF_FILE_BYTES) {
    throw new Error("pdf_too_large");
  }

  const pdfjs = await import("pdfjs-dist");
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
  }

  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    cMapUrl: "/pdfjs/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "/pdfjs/standard_fonts/",
    useSystemFonts: true,
  });

  const pdfDoc = await loadingTask.promise;

  const renderToCanvas = async (
    pageNumber: number,
    targetMaxDim: number,
  ): Promise<{ canvas: HTMLCanvasElement; width: number; height: number }> => {
    const page = await pdfDoc.getPage(pageNumber);
    try {
      const baseViewport = page.getViewport({ scale: 1 });
      const baseMax = Math.max(baseViewport.width, baseViewport.height, 1);
      const scale = Math.min(4.0, Math.max(0.5, targetMaxDim / baseMax));
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement("canvas");
      const width = Math.max(1, Math.round(viewport.width));
      const height = Math.max(1, Math.round(viewport.height));
      canvas.width = width;
      canvas.height = height;

      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx) {
        throw new Error("Canvas 2D context not available");
      }

      // Paint crisp white paper backdrop before rendering PDF vector/text commands
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);

      await page.render({
        canvas,
        canvasContext: ctx,
        viewport,
      }).promise;

      return { canvas, width, height };
    } finally {
      page.cleanup();
    }
  };

  return {
    numPages: pdfDoc.numPages,

    async renderThumbnail(pageNumber: number, maxWidth = 260): Promise<string> {
      const { canvas } = await renderToCanvas(pageNumber, maxWidth * 1.4);
      try {
        return canvas.toDataURL("image/jpeg", 0.78);
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }
    },

    async renderPageAsImage(
      pageNumber: number,
      quality: PdfQualityMode = "sharp",
    ): Promise<RenderedPdfPage> {
      const encodeCanvas = async (
        targetMaxDim: number,
        webpQ: number,
        jpegQ: number,
      ): Promise<RenderedPdfPage> => {
        const { canvas, width, height } = await renderToCanvas(pageNumber, targetMaxDim);
        try {
          let outBlob = await new Promise<Blob | null>((resolve) => {
            canvas.toBlob(resolve, "image/webp", webpQ);
          });
          let mimeType: "image/webp" | "image/jpeg" = "image/webp";

          if (!outBlob || outBlob.type !== "image/webp") {
            outBlob = await new Promise<Blob | null>((resolve) => {
              canvas.toBlob(resolve, "image/jpeg", jpegQ);
            });
            mimeType = "image/jpeg";
          }

          if (!outBlob) {
            throw new Error("pdf_render_failed");
          }

          const arrayBuffer = await outBlob.arrayBuffer();
          if (arrayBuffer.byteLength > MAX_FILE_BYTES) {
            throw new Error("image_too_large");
          }

          const fileId = await computeSha1Hex(arrayBuffer);
          const dataUrl = await blobToDataUrl(outBlob);
          return {
            pageNumber,
            fileId,
            mimeType,
            arrayBuffer,
            dataUrl,
            width,
            height,
          };
        } finally {
          canvas.width = 0;
          canvas.height = 0;
        }
      };

      const maxDim = quality === "compact" ? PDF_COMPACT_MAX_DIMENSION : PDF_SHARP_MAX_DIMENSION;
      const webpQ = quality === "compact" ? 0.8 : 0.9;
      const jpegQ = quality === "compact" ? 0.84 : 0.92;

      try {
        return await encodeCanvas(maxDim, webpQ, jpegQ);
      } catch (err: unknown) {
        // Graceful fallback if an unusually photo-heavy PDF page exceeds the 4 MiB per-file limit
        if (err instanceof Error && err.message === "image_too_large" && quality === "sharp") {
          return encodeCanvas(1600, 0.82, 0.86);
        }
        throw err;
      }
    },

    async destroy(): Promise<void> {
      try {
        await pdfDoc.cleanup();
        await loadingTask.destroy();
      } catch {
        // Ignore cleanup errors
      }
    },
  };
}
