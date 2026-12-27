import { useEffect, useMemo, useRef, useState } from "react";
import { RU_STRINGS } from "../i18n/ru.js";
import {
  MAX_PDF_PAGES_PER_IMPORT,
  openPdfSession,
  parsePageSelection,
  type OpenedPdfSession,
  type PdfLayoutMode,
  type PdfQualityMode,
  type RenderedPdfPage,
} from "../pdf/pdf-import.js";

export interface PdfImportModalProps {
  file: File;
  onClose: () => void;
  onInsertPages: (pages: RenderedPdfPage[], layout: PdfLayoutMode) => Promise<void>;
}

export function PdfImportModal({ file, onClose, onInsertPages }: PdfImportModalProps) {
  const [session, setSession] = useState<OpenedPdfSession | null>(null);
  const [numPages, setNumPages] = useState<number>(0);
  const [thumbnailUrl, setThumbnailUrl] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isLoadingDoc, setIsLoadingDoc] = useState<boolean>(true);

  const [rangeInput, setRangeInput] = useState<string>("");
  const [layout, setLayout] = useState<PdfLayoutMode>("vertical");
  const [quality, setQuality] = useState<PdfQualityMode>("sharp");

  const [isImporting, setIsImporting] = useState<boolean>(false);
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const cancelledRef = useRef<boolean>(false);

  useEffect(() => {
    let active = true;
    let opened: OpenedPdfSession | null = null;
    setIsLoadingDoc(true);
    setLoadError(null);
    setThumbnailUrl(null);

    openPdfSession(file)
      .then(async (pdfSession) => {
        if (!active) {
          await pdfSession.destroy();
          return;
        }
        opened = pdfSession;
        setSession(pdfSession);
        setNumPages(pdfSession.numPages);
        setRangeInput(
          pdfSession.numPages <= MAX_PDF_PAGES_PER_IMPORT
            ? `1-${pdfSession.numPages}`
            : `1-${Math.min(5, pdfSession.numPages)}`,
        );
        setIsLoadingDoc(false);
        try {
          const thumb = await pdfSession.renderThumbnail(1, 240);
          if (active) {
            setThumbnailUrl(thumb);
          }
        } catch {
          // Thumbnail is optional
        }
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof Error && err.message === "pdf_too_large") {
          setLoadError(RU_STRINGS.pdfTooLargeError);
        } else {
          setLoadError(RU_STRINGS.pdfOpenError);
        }
        setIsLoadingDoc(false);
      });

    return () => {
      active = false;
      cancelledRef.current = true;
      if (opened) {
        void opened.destroy();
      }
    };
  }, [file]);

  const parsedSelection = useMemo(
    () => (numPages > 0 ? parsePageSelection(rangeInput, numPages) : null),
    [rangeInput, numPages],
  );

  const handleStartImport = async () => {
    if (
      !session ||
      !parsedSelection ||
      parsedSelection.error ||
      parsedSelection.pages.length === 0
    ) {
      return;
    }
    cancelledRef.current = false;
    setIsImporting(true);
    setImportError(null);
    const total = parsedSelection.pages.length;
    setProgress({ current: 0, total });

    try {
      const renderedPages: RenderedPdfPage[] = [];
      for (let i = 0; i < parsedSelection.pages.length; i++) {
        if (cancelledRef.current) {
          return;
        }
        const pageNum = parsedSelection.pages[i];
        if (pageNum === undefined) continue;
        setProgress({ current: i + 1, total });
        const rendered = await session.renderPageAsImage(pageNum, quality);
        renderedPages.push(rendered);
      }
      if (cancelledRef.current) {
        return;
      }
      await onInsertPages(renderedPages, layout);
      onClose();
    } catch {
      if (!cancelledRef.current) {
        setImportError(RU_STRINGS.pdfRenderError);
        setIsImporting(false);
      }
    }
  };

  const handleCancel = () => {
    cancelledRef.current = true;
    onClose();
  };

  return (
    <div
      className="board-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pdf-import-title"
      data-testid="pdf-import-modal"
    >
      <div className="board-dialog-card board-pdf-dialog">
        <div className="board-pdf-header">
          <div>
            <h2 id="pdf-import-title" className="board-dialog-title">
              {RU_STRINGS.pdfModalTitle}
            </h2>
            <p className="board-dialog-subtitle board-pdf-filename" title={file.name}>
              {file.name}
              {numPages > 0 ? ` — ${numPages} стр.` : ""}
            </p>
          </div>
          <button
            type="button"
            className="board-pdf-close-btn"
            onClick={handleCancel}
            aria-label={RU_STRINGS.nickCancelButton}
          >
            ×
          </button>
        </div>

        {isLoadingDoc && (
          <div className="board-pdf-loading" data-testid="pdf-loading-state">
            {RU_STRINGS.pdfLoadingText}
          </div>
        )}

        {loadError && (
          <p className="board-input-error" role="alert" data-testid="pdf-error-text">
            {loadError}
          </p>
        )}

        {!isLoadingDoc && !loadError && numPages > 0 && (
          <div className="board-pdf-body">
            {thumbnailUrl && (
              <div className="board-pdf-preview-col">
                <img
                  src={thumbnailUrl}
                  alt="Превью 1-й страницы PDF"
                  className="board-pdf-thumb"
                  data-testid="pdf-preview-thumb"
                />
                <span className="board-pdf-thumb-caption">Стр. 1 из {numPages}</span>
              </div>
            )}

            <div className="board-pdf-controls-col">
              <div className="board-pdf-field">
                <label htmlFor="pdf-pages-input" className="board-input-label">
                  {RU_STRINGS.pdfPagesLabel}
                </label>
                <input
                  id="pdf-pages-input"
                  type="text"
                  className="board-text-input"
                  value={rangeInput}
                  disabled={isImporting}
                  onChange={(e) => setRangeInput(e.target.value)}
                  placeholder={`1-${Math.min(numPages, MAX_PDF_PAGES_PER_IMPORT)}`}
                  data-testid="pdf-pages-input"
                />
                <div className="board-pdf-quick-picks">
                  <button
                    type="button"
                    className="board-pdf-chip"
                    disabled={isImporting}
                    onClick={() => setRangeInput("1")}
                  >
                    Только 1-я
                  </button>
                  {numPages >= 3 && (
                    <button
                      type="button"
                      className="board-pdf-chip"
                      disabled={isImporting}
                      onClick={() => setRangeInput(`1-${Math.min(5, numPages)}`)}
                    >
                      1–{Math.min(5, numPages)}
                    </button>
                  )}
                  <button
                    type="button"
                    className="board-pdf-chip"
                    disabled={isImporting}
                    onClick={() =>
                      setRangeInput(`1-${Math.min(numPages, MAX_PDF_PAGES_PER_IMPORT)}`)
                    }
                  >
                    {numPages <= MAX_PDF_PAGES_PER_IMPORT
                      ? `Все (${numPages})`
                      : `Первые ${MAX_PDF_PAGES_PER_IMPORT}`}
                  </button>
                </div>
                {parsedSelection?.error && (
                  <p className="board-input-error" role="alert">
                    {parsedSelection.error}
                  </p>
                )}
                {parsedSelection?.truncated && !parsedSelection.error && (
                  <p className="board-pdf-hint">
                    За один раз можно вставить до {MAX_PDF_PAGES_PER_IMPORT} страниц.
                  </p>
                )}
              </div>

              <div className="board-pdf-field">
                <span className="board-input-label">{RU_STRINGS.pdfLayoutLabel}</span>
                <div
                  className="board-pdf-toggle-row"
                  role="group"
                  aria-label={RU_STRINGS.pdfLayoutLabel}
                >
                  <button
                    type="button"
                    disabled={isImporting}
                    className={`board-pdf-option ${layout === "vertical" ? "board-pdf-option-active" : ""}`}
                    onClick={() => setLayout("vertical")}
                    data-testid="pdf-layout-vertical"
                  >
                    {RU_STRINGS.pdfLayoutVertical}
                  </button>
                  <button
                    type="button"
                    disabled={isImporting}
                    className={`board-pdf-option ${layout === "grid2" ? "board-pdf-option-active" : ""}`}
                    onClick={() => setLayout("grid2")}
                    data-testid="pdf-layout-grid2"
                  >
                    {RU_STRINGS.pdfLayoutGrid2}
                  </button>
                </div>
              </div>

              <div className="board-pdf-field">
                <span className="board-input-label">{RU_STRINGS.pdfQualityLabel}</span>
                <div
                  className="board-pdf-toggle-row"
                  role="group"
                  aria-label={RU_STRINGS.pdfQualityLabel}
                >
                  <button
                    type="button"
                    disabled={isImporting}
                    className={`board-pdf-option ${quality === "sharp" ? "board-pdf-option-active" : ""}`}
                    onClick={() => setQuality("sharp")}
                    data-testid="pdf-quality-sharp"
                  >
                    {RU_STRINGS.pdfQualitySharp}
                  </button>
                  <button
                    type="button"
                    disabled={isImporting}
                    className={`board-pdf-option ${quality === "compact" ? "board-pdf-option-active" : ""}`}
                    onClick={() => setQuality("compact")}
                    data-testid="pdf-quality-compact"
                  >
                    {RU_STRINGS.pdfQualityCompact}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {isImporting && progress && (
          <div className="board-pdf-progress" data-testid="pdf-progress">
            <div className="board-pdf-progress-text">
              {RU_STRINGS.pdfProgressPrefix} {progress.current} из {progress.total}…
            </div>
            <div className="board-pdf-progress-track">
              <div
                className="board-pdf-progress-bar"
                style={{ width: `${Math.round((progress.current / progress.total) * 100)}%` }}
              />
            </div>
          </div>
        )}

        {importError && (
          <p className="board-input-error" role="alert">
            {importError}
          </p>
        )}

        <div className="board-dialog-actions">
          <button
            type="button"
            className="board-btn board-btn-secondary"
            onClick={handleCancel}
            data-testid="pdf-cancel-button"
          >
            {RU_STRINGS.nickCancelButton}
          </button>
          {!loadError && numPages > 0 && (
            <button
              type="button"
              className="board-btn board-btn-primary"
              disabled={
                isImporting ||
                isLoadingDoc ||
                !parsedSelection ||
                Boolean(parsedSelection.error) ||
                parsedSelection.pages.length === 0
              }
              onClick={handleStartImport}
              data-testid="pdf-confirm-insert-button"
            >
              {isImporting
                ? RU_STRINGS.pdfImportingButton
                : `${RU_STRINGS.pdfInsertButton} (${parsedSelection?.pages.length ?? 0} стр.)`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
