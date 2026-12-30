import { useEffect, useMemo, useRef, useState } from "react";
import type { ExcalidrawElementLike } from "../collab/index.js";
import { RU_STRINGS } from "../i18n/ru.js";
import {
  ALL_LIBRARY_TEMPLATES,
  exportUserPresetsJson,
  filterLibraryTemplates,
  getCategoriesForSubject,
  instantiateTemplateToExcalidraw,
  instantiateUserPresetToExcalidraw,
  loadUserPresets,
  parseImportedUserPresetsJson,
  saveUserPresets,
  type BuiltinLibrarySubject,
  type LibrarySubject,
  type LibraryTemplate,
  type TemplateLineStyle,
  type UserLibraryPreset,
} from "./index.js";
import "./library.css";
import { PresetPreviewSvg, TemplatePreviewSvg } from "./TemplatePreviewSvg.js";

const SUBJECT_LABELS: Record<LibrarySubject, string> = {
  physics: RU_STRINGS.libraryTabPhysics,
  math: RU_STRINGS.libraryTabMath,
  informatics: RU_STRINGS.libraryTabInformatics,
  custom: RU_STRINGS.libraryTabCustom,
};

interface StemLibraryDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  getInsertCenter: () => { x: number; y: number };
  onInsertElements: (elements: ExcalidrawElementLike[]) => void;
  getSelectedElements: () => { elements: ExcalidrawElementLike[]; skippedImagesCount: number };
  normalizeElements: (elements: unknown) => readonly ExcalidrawElementLike[];
}

export default function StemLibraryDrawer({
  isOpen,
  onClose,
  getInsertCenter,
  onInsertElements,
  getSelectedElements,
  normalizeElements,
}: StemLibraryDrawerProps) {
  const [subject, setSubject] = useState<LibrarySubject>("physics");
  const [category, setCategory] = useState<string | null>(null);
  const [query, setQuery] = useState<string>("");
  const [lineStyle, setLineStyle] = useState<TemplateLineStyle>("clean");
  const [userPresets, setUserPresets] = useState<UserLibraryPreset[]>(() => loadUserPresets());

  const [isSavingFormOpen, setIsSavingFormOpen] = useState<boolean>(false);
  const [presetTitleDraft, setPresetTitleDraft] = useState<string>("");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const pendingSelectionRef = useRef<ExcalidrawElementLike[]>([]);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const statusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showStatus = (msg: string) => {
    setStatusMessage(msg);
    if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
    statusTimerRef.current = setTimeout(() => {
      statusTimerRef.current = null;
      setStatusMessage((cur) => (cur === msg ? null : cur));
    }, 3200);
  };

  useEffect(() => {
    return () => {
      if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
    };
  }, []);

  // Close drawer or inline save form on Escape (capture phase so Excalidraw doesn't eat it)
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (isSavingFormOpen) {
          e.preventDefault();
          e.stopPropagation();
          setIsSavingFormOpen(false);
          setPresetTitleDraft("");
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [isOpen, isSavingFormOpen, onClose]);

  const counts = useMemo(() => {
    const physics = ALL_LIBRARY_TEMPLATES.filter((t) => t.subject === "physics").length;
    const math = ALL_LIBRARY_TEMPLATES.filter((t) => t.subject === "math").length;
    const informatics = ALL_LIBRARY_TEMPLATES.filter((t) => t.subject === "informatics").length;
    return { physics, math, informatics, custom: userPresets.length };
  }, [userPresets.length]);

  const categories = useMemo(() => {
    if (subject === "custom") return [];
    return getCategoriesForSubject(ALL_LIBRARY_TEMPLATES, subject);
  }, [subject]);

  const filteredBuiltin = useMemo(() => {
    const builtinSub: BuiltinLibrarySubject = subject === "custom" ? "physics" : subject;
    if (!query.trim() && subject === "custom") return [];
    return filterLibraryTemplates(ALL_LIBRARY_TEMPLATES, builtinSub, category, query);
  }, [subject, category, query]);

  const filteredCustom = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return subject === "custom" ? userPresets : [];
    return userPresets.filter((p) => p.title.toLowerCase().includes(q));
  }, [subject, query, userPresets]);

  if (!isOpen) {
    return null;
  }

  const handleSelectSubject = (next: LibrarySubject) => {
    setSubject(next);
    setCategory(null);
  };

  const handleInsertBuiltin = (tpl: LibraryTemplate) => {
    const center = getInsertCenter();
    const elements = instantiateTemplateToExcalidraw(tpl, {
      centerX: center.x,
      centerY: center.y,
      lineStyle,
      normalize: normalizeElements,
    });
    onInsertElements(elements);
  };

  const handleInsertPreset = (preset: UserLibraryPreset) => {
    const center = getInsertCenter();
    const elements = instantiateUserPresetToExcalidraw(preset, {
      centerX: center.x,
      centerY: center.y,
      normalize: normalizeElements,
    });
    onInsertElements(elements);
  };

  const handleStartSaveSelection = () => {
    const { elements, skippedImagesCount } = getSelectedElements();
    if (elements.length === 0) {
      showStatus(
        skippedImagesCount > 0
          ? RU_STRINGS.libraryImagesSkippedOnly
          : RU_STRINGS.librarySelectSomethingFirst,
      );
      return;
    }
    pendingSelectionRef.current = elements;
    setPresetTitleDraft("");
    setIsSavingFormOpen(true);
    if (skippedImagesCount > 0) {
      showStatus(RU_STRINGS.libraryImagesSkippedNote);
    }
  };

  const handleConfirmSavePreset = (e: React.FormEvent) => {
    e.preventDefault();
    const title = presetTitleDraft.trim().slice(0, 80);
    if (!title || pendingSelectionRef.current.length === 0) return;

    const newPreset: UserLibraryPreset = {
      id: `usr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      title,
      createdAt: Date.now(),
      elements: pendingSelectionRef.current,
    };
    const next = [newPreset, ...userPresets];
    if (!saveUserPresets(next)) {
      showStatus(RU_STRINGS.libraryStorageFullError);
      return;
    }
    setUserPresets(next);
    pendingSelectionRef.current = [];
    setPresetTitleDraft("");
    setIsSavingFormOpen(false);
    setSubject("custom");
    setQuery("");
    showStatus(RU_STRINGS.librarySavedToast);
  };

  const handleDeletePreset = (id: string) => {
    const next = userPresets.filter((p) => p.id !== id);
    saveUserPresets(next);
    setUserPresets(next);
  };

  const handleExportJson = () => {
    if (userPresets.length === 0) {
      showStatus(RU_STRINGS.libraryEmptyCustom);
      return;
    }
    const json = exportUserPresetsJson(userPresets);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "pole-library.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseImportedUserPresetsJson(text);
      if (parsed.error || parsed.presets.length === 0) {
        showStatus(RU_STRINGS.libraryImportError);
        return;
      }
      const existingIds = new Set(userPresets.map((p) => p.id));
      const merged = [
        ...parsed.presets.map((p) =>
          existingIds.has(p.id)
            ? {
                ...p,
                id: `usr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
              }
            : p,
        ),
        ...userPresets,
      ].slice(0, 100);
      if (!saveUserPresets(merged)) {
        showStatus(RU_STRINGS.libraryStorageFullError);
        return;
      }
      setUserPresets(merged);
      setSubject("custom");
      showStatus(`${RU_STRINGS.libraryImportedToast} ${parsed.presets.length}`);
    } catch {
      showStatus(RU_STRINGS.libraryImportError);
    }
  };

  const hasSearch = query.trim().length > 0;
  const totalResults = filteredBuiltin.length + filteredCustom.length;

  return (
    <aside
      className="pole-library-drawer"
      aria-label={RU_STRINGS.libraryTitle}
      data-testid="pole-library-drawer"
    >
      <div className="pole-lib-header">
        <h2 className="pole-lib-title">{RU_STRINGS.libraryTitle}</h2>
        <div
          className="pole-lib-style-toggle"
          role="group"
          aria-label={RU_STRINGS.libraryStyleLabel}
        >
          <button
            type="button"
            className={`pole-lib-style-btn ${lineStyle === "clean" ? "active" : ""}`}
            aria-pressed={lineStyle === "clean"}
            onClick={() => setLineStyle("clean")}
            data-testid="library-style-clean"
          >
            {RU_STRINGS.libraryStyleClean}
          </button>
          <button
            type="button"
            className={`pole-lib-style-btn ${lineStyle === "hand" ? "active" : ""}`}
            aria-pressed={lineStyle === "hand"}
            onClick={() => setLineStyle("hand")}
            data-testid="library-style-hand"
          >
            {RU_STRINGS.libraryStyleHand}
          </button>
        </div>
        <button
          type="button"
          className="pole-lib-close-btn"
          onClick={onClose}
          aria-label={RU_STRINGS.closeButtonAriaLabel}
          data-testid="library-close-button"
        >
          ×
        </button>
      </div>

      <div className="pole-lib-search-row">
        <input
          type="search"
          className="pole-lib-search-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={RU_STRINGS.librarySearchPlaceholder}
          aria-label={RU_STRINGS.librarySearchPlaceholder}
          data-testid="library-search-input"
        />
      </div>

      <div className="pole-lib-tabs" role="tablist" aria-label={RU_STRINGS.librarySubjectsAria}>
        {(["physics", "math", "informatics", "custom"] as LibrarySubject[]).map((sub) => (
          <button
            key={sub}
            type="button"
            role="tab"
            aria-selected={subject === sub && !hasSearch}
            className={`pole-lib-tab ${subject === sub && !hasSearch ? "active" : ""}`}
            onClick={() => handleSelectSubject(sub)}
            data-testid={`library-tab-${sub}`}
          >
            <span>{SUBJECT_LABELS[sub]}</span>
            <span className="pole-lib-tab-count">{counts[sub]}</span>
          </button>
        ))}
      </div>

      {!hasSearch && subject !== "custom" && categories.length > 0 && (
        <div className="pole-lib-categories">
          <button
            type="button"
            className={`pole-lib-cat-chip ${category === null ? "active" : ""}`}
            onClick={() => setCategory(null)}
          >
            {RU_STRINGS.libraryAllCategories}
          </button>
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              className={`pole-lib-cat-chip ${category === cat ? "active" : ""}`}
              onClick={() => setCategory(cat)}
            >
              {cat}
            </button>
          ))}
        </div>
      )}

      {!hasSearch && subject === "custom" && (
        <div className="pole-lib-custom-tools">
          <button type="button" className="pole-lib-tool-btn" onClick={handleExportJson}>
            {RU_STRINGS.libraryExportJson}
          </button>
          <button
            type="button"
            className="pole-lib-tool-btn"
            onClick={() => importInputRef.current?.click()}
          >
            {RU_STRINGS.libraryImportJson}
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept=".json,application/json"
            style={{ display: "none" }}
            onChange={(e) => {
              void handleImportJson(e);
            }}
          />
        </div>
      )}

      <div className="pole-lib-body">
        {totalResults === 0 ? (
          <div className="pole-lib-empty">
            {hasSearch
              ? RU_STRINGS.libraryNothingFound
              : subject === "custom"
                ? RU_STRINGS.libraryEmptyCustom
                : RU_STRINGS.libraryNothingFound}
          </div>
        ) : (
          <div className="pole-lib-grid">
            {filteredCustom.map((preset) => (
              <div
                key={preset.id}
                className="pole-lib-card"
                data-testid={`library-card-${preset.id}`}
              >
                <button
                  type="button"
                  className="pole-lib-card-main"
                  onClick={() => handleInsertPreset(preset)}
                  title={`${RU_STRINGS.libraryInsertHint}: ${preset.title}`}
                >
                  <div className="pole-lib-card-preview">
                    <PresetPreviewSvg elements={preset.elements} />
                  </div>
                  <span className="pole-lib-card-title">{preset.title}</span>
                </button>
                <button
                  type="button"
                  className="pole-lib-card-delete"
                  aria-label={`${RU_STRINGS.deleteBoardButton}: ${preset.title}`}
                  title={RU_STRINGS.deleteBoardButton}
                  data-testid={`library-delete-${preset.id}`}
                  onClick={() => handleDeletePreset(preset.id)}
                >
                  ×
                </button>
              </div>
            ))}

            {filteredBuiltin.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                className="pole-lib-card pole-lib-card-main"
                onClick={() => handleInsertBuiltin(tpl)}
                title={`${RU_STRINGS.libraryInsertHint}: ${tpl.title}`}
                data-testid={`library-card-${tpl.id}`}
              >
                <div className="pole-lib-card-preview">
                  <TemplatePreviewSvg primitives={tpl.primitives} />
                </div>
                <span className="pole-lib-card-title">{tpl.title}</span>
                {hasSearch && (
                  <span className="pole-lib-card-badge">{SUBJECT_LABELS[tpl.subject]}</span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="pole-lib-footer">
        {statusMessage && (
          <div className="pole-lib-status" role="status">
            {statusMessage}
          </div>
        )}

        {isSavingFormOpen ? (
          <form className="pole-lib-save-form" onSubmit={handleConfirmSavePreset}>
            <input
              type="text"
              className="pole-lib-search-input"
              value={presetTitleDraft}
              onChange={(e) => setPresetTitleDraft(e.target.value)}
              placeholder={RU_STRINGS.libraryPresetNamePlaceholder}
              maxLength={80}
              autoFocus
              data-testid="library-preset-name-input"
            />
            <div className="pole-lib-save-actions">
              <button
                type="submit"
                className="pole-lib-save-confirm"
                data-testid="library-preset-save-confirm"
              >
                {RU_STRINGS.confirmButton}
              </button>
              <button
                type="button"
                className="pole-lib-tool-btn"
                onClick={() => {
                  setIsSavingFormOpen(false);
                  setPresetTitleDraft("");
                }}
              >
                {RU_STRINGS.nickCancelButton}
              </button>
            </div>
          </form>
        ) : (
          <button
            type="button"
            className="pole-lib-save-btn"
            onClick={handleStartSaveSelection}
            data-testid="library-save-selection"
          >
            + {RU_STRINGS.librarySaveSelection}
          </button>
        )}
      </div>
    </aside>
  );
}
