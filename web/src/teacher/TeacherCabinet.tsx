import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PoleLogo } from "../components/PoleLogo.js";
import { RU_STRINGS } from "../i18n/ru.js";
import "./teacher.css";

interface Teacher {
  id: string;
  name: string;
}

interface Student {
  id: string;
  teacher_id: string;
  nickname: string;
  notes: string;
  archived: number;
  created_at: number;
}

interface BoardItem {
  id: string;
  teacher_id: string;
  student_id: string | null;
  title: string;
  notes: string;
  created_at: number;
  updated_at: number;
  last_backup_at?: number | null;
}

const STORAGE_KEY_TOKEN = "board.teacherToken";

function formatDate(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
}

function formatDateTime(ts: number | null | undefined): string {
  if (!ts) return "";
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function studentInitial(nick: string): string {
  const trimmed = nick.trim();
  return (trimmed[0] ?? "?").toUpperCase();
}

export default function TeacherCabinet() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(STORAGE_KEY_TOKEN));
  const [tokenInput, setTokenInput] = useState<string>("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [teacher, setTeacher] = useState<Teacher | null>(null);

  const [students, setStudents] = useState<Student[]>([]);
  const [showArchived, setShowArchived] = useState<boolean>(false);
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);
  const [newStudentNick, setNewStudentNick] = useState<string>("");
  const [isAddingStudent, setIsAddingStudent] = useState<boolean>(false);

  const [allBoards, setAllBoards] = useState<BoardItem[]>([]);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Card action menu & inline rename states
  const [openMenuBoardId, setOpenMenuBoardId] = useState<string | null>(null);
  const [renamingBoardId, setRenamingBoardId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState<string>("");
  const importTargetBoardIdRef = useRef<string | null>(null);
  const importFileInputRef = useRef<HTMLInputElement | null>(null);

  // Backup & restore modal states (T5)
  const [restoreModalBoard, setRestoreModalBoard] = useState<BoardItem | null>(null);
  const [localBackupInfo, setLocalBackupInfo] = useState<{
    backed_up_at: number;
    element_count: number;
  } | null>(null);
  const [gitBackupsList, setGitBackupsList] = useState<
    Array<{ sha: string; message: string; date: string; author: string }>
  >([]);
  const [isLoadingBackups, setIsLoadingBackups] = useState<boolean>(false);
  const [isRestoring, setIsRestoring] = useState<boolean>(false);

  // Student notes debounced autosave state
  const [studentNotesDraft, setStudentNotesDraft] = useState<string>("");
  const [studentNotesStatus, setStudentNotesStatus] = useState<string>("");
  const studentNotesTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Board notes drafts
  const [boardNotesDrafts, setBoardNotesDrafts] = useState<Record<string, string>>({});
  const boardNotesTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  useEffect(() => {
    const prevTitle = document.title;
    document.title = RU_STRINGS.cabinetPageTitle;
    return () => {
      document.title = prevTitle;
    };
  }, []);

  // Close board action menu on outside click or Escape
  useEffect(() => {
    if (!openMenuBoardId) return;
    const onDocClick = () => setOpenMenuBoardId(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenMenuBoardId(null);
      }
    };
    window.addEventListener("click", onDocClick);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("click", onDocClick);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [openMenuBoardId]);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((cur) => (cur === msg ? null : cur));
    }, 3000);
  }, []);

  const authFetch = useCallback(
    async (path: string, options: RequestInit = {}): Promise<Response> => {
      const headers = new Headers(options.headers);
      if (token) {
        headers.set("Authorization", `Bearer ${token}`);
      }
      return fetch(path, { ...options, headers });
    },
    [token],
  );

  // Load teacher info
  useEffect(() => {
    if (!token) {
      setTeacher(null);
      return;
    }

    let isMounted = true;
    authFetch("/api/me")
      .then(async (res) => {
        if (!res.ok) {
          throw new Error("Unauthorized");
        }
        return res.json() as Promise<{ ok: boolean; teacher: Teacher }>;
      })
      .then((data) => {
        if (isMounted && data.ok) {
          setTeacher(data.teacher);
          setAuthError(null);
        }
      })
      .catch(() => {
        if (isMounted) {
          localStorage.removeItem(STORAGE_KEY_TOKEN);
          setToken(null);
          setTeacher(null);
          setAuthError(RU_STRINGS.teacherLoginError);
        }
      });

    return () => {
      isMounted = false;
    };
  }, [token, authFetch]);

  // Load students
  const loadStudents = useCallback(async () => {
    if (!token) return;
    try {
      const res = await authFetch(`/api/students?include_archived=${showArchived ? "1" : "0"}`);
      if (res.ok) {
        const data = (await res.json()) as { ok: boolean; students: Student[] };
        setStudents(data.students || []);
      }
    } catch {
      // Ignore network errors
    }
  }, [token, showArchived, authFetch]);

  useEffect(() => {
    if (teacher) {
      loadStudents();
    }
  }, [teacher, loadStudents]);

  // Load ALL teacher boards once so sidebar counters & search stay instant
  const loadBoards = useCallback(async () => {
    if (!token) return;
    try {
      const res = await authFetch("/api/boards");
      if (res.ok) {
        const data = (await res.json()) as { ok: boolean; boards: BoardItem[] };
        const items = data.boards || [];
        setAllBoards(items);
        const drafts: Record<string, string> = {};
        for (const b of items) {
          drafts[b.id] = b.notes || "";
        }
        setBoardNotesDrafts(drafts);
      }
    } catch {
      // Ignore network errors
    }
  }, [token, authFetch]);

  useEffect(() => {
    if (teacher) {
      loadBoards();
    }
  }, [teacher, loadBoards]);

  // Update selected student notes draft
  useEffect(() => {
    if (!selectedStudentId) {
      setStudentNotesDraft("");
      return;
    }
    const student = students.find((s) => s.id === selectedStudentId);
    setStudentNotesDraft(student?.notes || "");
  }, [selectedStudentId, students]);

  const studentMap = useMemo(() => {
    const map = new Map<string, Student>();
    for (const st of students) {
      map.set(st.id, st);
    }
    return map;
  }, [students]);

  const boardCountByStudent = useMemo(() => {
    const counts = new Map<string, number>();
    for (const b of allBoards) {
      if (b.student_id) {
        counts.set(b.student_id, (counts.get(b.student_id) ?? 0) + 1);
      }
    }
    return counts;
  }, [allBoards]);

  const visibleBoards = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return allBoards.filter((b) => {
      if (selectedStudentId && b.student_id !== selectedStudentId) {
        return false;
      }
      if (!query) {
        return true;
      }
      const linked = b.student_id ? studentMap.get(b.student_id)?.nickname : "";
      const notes = boardNotesDrafts[b.id] ?? b.notes ?? "";
      return (
        b.title.toLowerCase().includes(query) ||
        notes.toLowerCase().includes(query) ||
        (linked?.toLowerCase().includes(query) ?? false)
      );
    });
  }, [allBoards, selectedStudentId, searchQuery, studentMap, boardNotesDrafts]);

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanToken = tokenInput.trim();
    if (!cleanToken) return;
    localStorage.setItem(STORAGE_KEY_TOKEN, cleanToken);
    setToken(cleanToken);
  };

  const handleLogout = () => {
    localStorage.removeItem(STORAGE_KEY_TOKEN);
    setToken(null);
    setTeacher(null);
    setTokenInput("");
  };

  const handleAddStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanNick = newStudentNick.trim();
    if (!cleanNick) return;
    try {
      const res = await authFetch("/api/students", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nickname: cleanNick }),
      });
      if (res.ok) {
        const data = (await res.json()) as { ok: boolean; student: Student };
        setStudents((prev) => [data.student, ...prev]);
        setSelectedStudentId(data.student.id);
        setNewStudentNick("");
        setIsAddingStudent(false);
      }
    } catch {
      // Ignore
    }
  };

  const handleStudentNotesChange = (text: string) => {
    setStudentNotesDraft(text);
    setStudentNotesStatus(RU_STRINGS.savingStatus);
    if (studentNotesTimerRef.current) {
      clearTimeout(studentNotesTimerRef.current);
    }
    if (!selectedStudentId) return;

    const studentId = selectedStudentId;
    studentNotesTimerRef.current = setTimeout(async () => {
      try {
        await authFetch(`/api/students/${studentId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ notes: text }),
        });
        setStudentNotesStatus(RU_STRINGS.savedStatus);
        setStudents((prev) => prev.map((s) => (s.id === studentId ? { ...s, notes: text } : s)));
      } catch {
        setStudentNotesStatus("");
      }
    }, 600);
  };

  const handleToggleArchiveStudent = async (student: Student) => {
    const nextArchived = student.archived ? 0 : 1;
    try {
      await authFetch(`/api/students/${student.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ archived: nextArchived }),
      });
      loadStudents();
    } catch {
      // Ignore
    }
  };

  const handleCreateBoardOneClick = async () => {
    const nowTs = Date.now();
    const dateStr = formatDate(nowTs);
    const selectedStudent = students.find((s) => s.id === selectedStudentId);
    const title = selectedStudent
      ? `${selectedStudent.nickname} — ${dateStr}`
      : `Новая доска — ${dateStr}`;

    try {
      const res = await authFetch("/api/boards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          student_id: selectedStudentId || undefined,
        }),
      });

      if (res.ok) {
        const data = (await res.json()) as { ok: boolean; board: BoardItem };
        const boardUrl = `${window.location.origin}/b/${data.board.id}`;
        try {
          await navigator.clipboard.writeText(boardUrl);
        } catch {
          // Fallback if clipboard API restricted
        }
        showToast(RU_STRINGS.boardCreatedToast);
        setAllBoards((prev) => [data.board, ...prev]);
        setBoardNotesDrafts((prev) => ({ ...prev, [data.board.id]: "" }));
      }
    } catch {
      // Ignore
    }
  };

  const handleCopyLink = async (boardId: string) => {
    const url = `${window.location.origin}/b/${boardId}`;
    try {
      await navigator.clipboard.writeText(url);
      showToast(RU_STRINGS.linkCopiedToast);
    } catch {
      showToast(url);
    }
  };

  const handleStartRenameBoard = (board: BoardItem) => {
    setOpenMenuBoardId(null);
    setRenamingBoardId(board.id);
    setRenameDraft(board.title);
  };

  const handleCancelRenameBoard = () => {
    setRenamingBoardId(null);
    setRenameDraft("");
  };

  const handleSubmitRenameBoard = async (board: BoardItem) => {
    const nextTitle = renameDraft.trim().slice(0, 100);
    if (!nextTitle || nextTitle === board.title) {
      handleCancelRenameBoard();
      return;
    }
    try {
      const res = await authFetch(`/api/boards/${board.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: nextTitle }),
      });
      if (res.ok) {
        setAllBoards((prev) =>
          prev.map((b) => (b.id === board.id ? { ...b, title: nextTitle } : b)),
        );
        showToast(RU_STRINGS.boardRenamedToast);
      } else {
        showToast(RU_STRINGS.boardRenameErrorToast);
      }
    } catch {
      showToast(RU_STRINGS.boardRenameErrorToast);
    } finally {
      handleCancelRenameBoard();
    }
  };

  const handleDuplicateBoard = async (board: BoardItem) => {
    setOpenMenuBoardId(null);
    try {
      const res = await authFetch("/api/boards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: `${board.title} (копия)`,
          student_id: board.student_id || undefined,
          from_board_id: board.id,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { ok: boolean; board: BoardItem };
        setAllBoards((prev) => [data.board, ...prev]);
        setBoardNotesDrafts((prev) => ({ ...prev, [data.board.id]: "" }));
        showToast("Доска скопирована");
      }
    } catch {
      // Ignore
    }
  };

  const handleDeleteBoard = async (boardId: string) => {
    setOpenMenuBoardId(null);
    if (!window.confirm(RU_STRINGS.deleteBoardConfirm)) return;
    try {
      const res = await authFetch(`/api/boards/${boardId}`, { method: "DELETE" });
      if (res.ok) {
        setAllBoards((prev) => prev.filter((b) => b.id !== boardId));
      }
    } catch {
      // Ignore
    }
  };

  const handleOpenRestoreModal = useCallback(
    async (b: BoardItem) => {
      setOpenMenuBoardId(null);
      setRestoreModalBoard(b);
      setIsLoadingBackups(true);
      setLocalBackupInfo(null);
      setGitBackupsList([]);
      try {
        const res = await authFetch(`/api/boards/${b.id}/backups`);
        if (res.ok) {
          const data = (await res.json()) as {
            ok: boolean;
            local_backup: { backed_up_at: number; element_count: number } | null;
            git_backups: Array<{ sha: string; message: string; date: string; author: string }>;
          };
          if (data.ok) {
            setLocalBackupInfo(data.local_backup);
            setGitBackupsList(data.git_backups || []);
          }
        }
      } catch (err) {
        console.error("Error fetching backups:", err);
      } finally {
        setIsLoadingBackups(false);
      }
    },
    [authFetch],
  );

  const handleExecuteRestore = useCallback(
    async (source: "local_backup" | "git", ref?: string) => {
      if (!restoreModalBoard) return;
      if (!window.confirm(RU_STRINGS.restoreConfirmMessage)) return;
      setIsRestoring(true);
      try {
        const res = await authFetch(`/api/boards/${restoreModalBoard.id}/restore`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            source === "local_backup" ? { source: "local_backup" } : { source: "git", ref },
          ),
        });
        if (res.ok) {
          showToast(RU_STRINGS.restoreSuccessToast);
          setRestoreModalBoard(null);
          loadBoards();
        } else {
          showToast(RU_STRINGS.restoreFailedToast);
        }
      } catch {
        showToast(RU_STRINGS.restoreFailedToast);
      } finally {
        setIsRestoring(false);
      }
    },
    [restoreModalBoard, authFetch, showToast, loadBoards],
  );

  const handleImportExcalidraw = useCallback(
    async (boardId: string, file: File) => {
      try {
        const text = await file.text();
        const parsed = JSON.parse(text) as { elements?: unknown[] };
        if (!parsed || !Array.isArray(parsed.elements)) {
          showToast(RU_STRINGS.fileImportError);
          return;
        }
        const res = await authFetch(`/api/boards/${boardId}/restore`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            source: "file",
            elements: parsed.elements,
          }),
        });
        if (res.ok) {
          showToast(RU_STRINGS.importSuccessToast);
          loadBoards();
        } else {
          showToast(RU_STRINGS.restoreFailedToast);
        }
      } catch {
        showToast(RU_STRINGS.fileImportError);
      }
    },
    [authFetch, showToast, loadBoards],
  );

  const handleBoardNotesChange = (boardId: string, text: string) => {
    setBoardNotesDrafts((prev) => ({ ...prev, [boardId]: text }));
    if (boardNotesTimersRef.current[boardId]) {
      clearTimeout(boardNotesTimersRef.current[boardId]);
    }
    boardNotesTimersRef.current[boardId] = setTimeout(async () => {
      try {
        await authFetch(`/api/boards/${boardId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ notes: text }),
        });
        setAllBoards((prev) => prev.map((b) => (b.id === boardId ? { ...b, notes: text } : b)));
      } catch {
        // Ignore
      }
    }, 600);
  };

  // If not authenticated, show login form
  if (!teacher) {
    return (
      <div className="teacher-login-container">
        <div className="teacher-login-card">
          <div className="teacher-login-brand">
            <PoleLogo size={32} />
            <div>
              <div className="teacher-login-brand-name">{RU_STRINGS.brandName}</div>
              <div className="teacher-login-brand-sub">{RU_STRINGS.cabinetBrandSuffix}</div>
            </div>
          </div>
          <h1 className="teacher-login-title">{RU_STRINGS.teacherLoginTitle}</h1>
          <p className="teacher-login-subtitle">{RU_STRINGS.teacherLoginSubtitle}</p>
          <form onSubmit={handleLogin}>
            <label htmlFor="teacher-token" className="teacher-label">
              {RU_STRINGS.teacherTokenLabel}
            </label>
            <input
              id="teacher-token"
              type="password"
              className="teacher-input"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder={RU_STRINGS.teacherTokenPlaceholder}
              autoFocus
            />
            {authError && <div className="teacher-error">{authError}</div>}
            <button type="submit" className="button-primary teacher-login-btn">
              {RU_STRINGS.teacherLoginButton}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const selectedStudent = selectedStudentId ? studentMap.get(selectedStudentId) : undefined;

  return (
    <div className="teacher-cabinet">
      {toastMessage && (
        <div className="teacher-toast" role="status">
          {toastMessage}
        </div>
      )}

      <input
        ref={importFileInputRef}
        type="file"
        accept=".excalidraw,application/json"
        className="teacher-hidden-input"
        onChange={(e) => {
          const file = e.target.files?.[0];
          const targetId = importTargetBoardIdRef.current;
          e.target.value = "";
          importTargetBoardIdRef.current = null;
          if (file && targetId) {
            void handleImportExcalidraw(targetId, file);
          }
        }}
      />

      <header className="teacher-header">
        <div className="teacher-header-left">
          <div className="teacher-brand">
            <PoleLogo size={24} />
            <h1 className="teacher-title">{RU_STRINGS.brandName}</h1>
            <span className="teacher-title-sep">·</span>
            <span className="teacher-title-suffix">{RU_STRINGS.cabinetBrandSuffix}</span>
          </div>
        </div>
        <div className="teacher-header-right">
          <span className="teacher-name">{teacher.name}</span>
          <button type="button" className="button-secondary" onClick={handleLogout}>
            {RU_STRINGS.teacherLogoutButton}
          </button>
        </div>
      </header>

      <div className="teacher-layout">
        {/* Sidebar: Students */}
        <aside className="teacher-sidebar">
          <div className="sidebar-header">
            <h2>{RU_STRINGS.studentsTitle}</h2>
            <button
              type="button"
              className="sidebar-add-btn"
              onClick={() => setIsAddingStudent((prev) => !prev)}
              aria-label={RU_STRINGS.addStudentButton}
              title={RU_STRINGS.addStudentButton}
            >
              +
            </button>
          </div>

          {isAddingStudent && (
            <form onSubmit={handleAddStudent} className="add-student-form">
              <input
                type="text"
                className="teacher-input-sm"
                placeholder={RU_STRINGS.studentNickPlaceholder}
                value={newStudentNick}
                onChange={(e) => setNewStudentNick(e.target.value)}
                autoFocus
              />
              <div className="add-student-actions">
                <button type="submit" className="button-primary-sm">
                  OK
                </button>
                <button
                  type="button"
                  className="button-secondary-sm"
                  onClick={() => setIsAddingStudent(false)}
                >
                  ×
                </button>
              </div>
            </form>
          )}

          <button
            type="button"
            className={`student-item student-item-all ${selectedStudentId === null ? "active" : ""}`}
            onClick={() => setSelectedStudentId(null)}
            data-testid="filter-all-boards"
          >
            <span className="student-nick">{RU_STRINGS.allStudentsFilter}</span>
            <span className="student-count" data-testid="all-boards-count">
              {allBoards.length}
            </span>
          </button>

          <ul className="students-list">
            {students.map((st) => {
              const count = boardCountByStudent.get(st.id) ?? 0;
              return (
                <li
                  key={st.id}
                  className={`student-item ${st.id === selectedStudentId ? "active" : ""} ${
                    st.archived ? "archived" : ""
                  }`}
                  onClick={() => setSelectedStudentId(st.id)}
                >
                  <span className="student-main-meta">
                    <span className="student-avatar" aria-hidden="true">
                      {studentInitial(st.nickname)}
                    </span>
                    <span className="student-nick">{st.nickname}</span>
                  </span>
                  <span className="student-right-meta">
                    <span className="student-count">{count}</span>
                    <button
                      type="button"
                      className="archive-btn"
                      title={
                        st.archived
                          ? RU_STRINGS.unarchiveStudentButton
                          : RU_STRINGS.archiveStudentButton
                      }
                      aria-label={
                        st.archived
                          ? RU_STRINGS.unarchiveStudentButton
                          : RU_STRINGS.archiveStudentButton
                      }
                      onClick={(e) => {
                        e.stopPropagation();
                        handleToggleArchiveStudent(st);
                      }}
                    >
                      {st.archived ? (
                        <svg
                          width="14"
                          height="14"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.9"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                          <path d="M3 3v5h5" />
                        </svg>
                      ) : (
                        <svg
                          width="14"
                          height="14"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.9"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <rect x="3" y="4" width="18" height="4" rx="1" />
                          <path d="M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8" />
                          <path d="M10 12h4" />
                        </svg>
                      )}
                    </button>
                  </span>
                </li>
              );
            })}
            {students.length === 0 && (
              <li className="no-items-label">{RU_STRINGS.noStudentsMessage}</li>
            )}
          </ul>

          <button
            type="button"
            className="toggle-archived-btn"
            onClick={() => setShowArchived((prev) => !prev)}
          >
            {showArchived ? RU_STRINGS.hideArchivedStudents : RU_STRINGS.showArchivedStudents}
          </button>

          {selectedStudent && (
            <div className="student-notes-section">
              <div className="student-notes-header">
                <h3>Заметка об ученике</h3>
                {studentNotesStatus && <span className="save-status">{studentNotesStatus}</span>}
              </div>
              <textarea
                className="teacher-textarea"
                rows={3}
                value={studentNotesDraft}
                onChange={(e) => handleStudentNotesChange(e.target.value)}
                placeholder={RU_STRINGS.studentNotesPlaceholder}
              />
            </div>
          )}
        </aside>

        {/* Main Content: Boards */}
        <main className="teacher-main">
          <div className="boards-top-bar">
            <div className="boards-title-wrap">
              <h2>
                {RU_STRINGS.boardsTitle}
                {selectedStudent ? ` — ${selectedStudent.nickname}` : ""}
              </h2>
              <span className="boards-count">{visibleBoards.length}</span>
            </div>

            <div className="boards-controls">
              <div className="boards-search-wrap">
                <svg
                  className="boards-search-icon"
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="11" cy="11" r="8" />
                  <path d="m21 21-4.3-4.3" />
                </svg>
                <input
                  type="search"
                  className="boards-search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={RU_STRINGS.boardsSearchPlaceholder}
                  aria-label={RU_STRINGS.boardsSearchPlaceholder}
                  data-testid="boards-search-input"
                />
              </div>
              <button
                type="button"
                className="button-primary create-board-btn"
                onClick={handleCreateBoardOneClick}
                data-testid="create-board-button"
              >
                + {RU_STRINGS.createBoardOneClick}
              </button>
            </div>
          </div>

          <div className="boards-grid">
            {visibleBoards.map((b) => {
              const linkedStudent = b.student_id ? studentMap.get(b.student_id) : undefined;
              const isMenuOpen = openMenuBoardId === b.id;
              const isRenaming = renamingBoardId === b.id;

              return (
                <article key={b.id} className="board-card" data-testid={`board-card-${b.id}`}>
                  <div className="board-card-header">
                    <div className="board-card-title-row">
                      {isRenaming ? (
                        <form
                          className="board-rename-form"
                          onSubmit={(e) => {
                            e.preventDefault();
                            void handleSubmitRenameBoard(b);
                          }}
                        >
                          <input
                            type="text"
                            className="board-rename-input"
                            value={renameDraft}
                            maxLength={100}
                            autoFocus
                            data-testid={`board-rename-input-${b.id}`}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Escape") {
                                e.preventDefault();
                                handleCancelRenameBoard();
                              }
                            }}
                          />
                          <button
                            type="submit"
                            className="button-primary-sm"
                            data-testid={`board-rename-save-${b.id}`}
                          >
                            OK
                          </button>
                          <button
                            type="button"
                            className="button-secondary-sm"
                            onClick={handleCancelRenameBoard}
                          >
                            ×
                          </button>
                        </form>
                      ) : (
                        <h3 className="board-card-title" title={b.title}>
                          {b.title}
                        </h3>
                      )}

                      <span
                        className={`board-backup-status ${b.last_backup_at ? "has-backup" : ""}`}
                        title={
                          b.last_backup_at ? new Date(b.last_backup_at).toLocaleString("ru-RU") : ""
                        }
                      >
                        {b.last_backup_at
                          ? `${RU_STRINGS.backupStatusPrefix} ${formatDateTime(b.last_backup_at)}`
                          : formatDate(b.created_at)}
                      </span>
                    </div>

                    <div className="board-card-meta">
                      {linkedStudent && (
                        <span className="student-badge">{linkedStudent.nickname}</span>
                      )}
                      {b.last_backup_at ? (
                        <span className="board-date">{formatDate(b.created_at)}</span>
                      ) : (
                        <span className="board-date-muted">{RU_STRINGS.noBackupText}</span>
                      )}
                    </div>
                  </div>

                  <textarea
                    className="board-notes-input"
                    rows={2}
                    value={boardNotesDrafts[b.id] ?? b.notes ?? ""}
                    onChange={(e) => handleBoardNotesChange(b.id, e.target.value)}
                    placeholder={RU_STRINGS.boardNotesPlaceholder}
                  />

                  <div className="board-card-actions">
                    <div className="board-card-actions-left">
                      <a
                        href={`/b/${b.id}`}
                        target="_blank"
                        rel="noreferrer"
                        className="button-primary-sm"
                      >
                        {RU_STRINGS.openBoardButton}
                      </a>
                      <button
                        type="button"
                        className="button-secondary-sm"
                        onClick={() => handleCopyLink(b.id)}
                      >
                        {RU_STRINGS.copyBoardLinkButton}
                      </button>
                    </div>

                    <div className="board-more-wrapper">
                      <button
                        type="button"
                        className="board-more-btn"
                        aria-label={RU_STRINGS.boardMoreActionsLabel}
                        aria-haspopup="menu"
                        aria-expanded={isMenuOpen}
                        data-testid={`board-more-btn-${b.id}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpenMenuBoardId((cur) => (cur === b.id ? null : b.id));
                        }}
                      >
                        •••
                      </button>

                      {isMenuOpen && (
                        <div
                          className="board-more-menu"
                          role="menu"
                          data-testid={`board-more-menu-${b.id}`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            role="menuitem"
                            className="board-more-item"
                            data-testid={`board-rename-action-${b.id}`}
                            onClick={() => handleStartRenameBoard(b)}
                          >
                            {RU_STRINGS.renameBoardButton}
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="board-more-item"
                            onClick={() => handleDuplicateBoard(b)}
                          >
                            {RU_STRINGS.duplicateBoardButton}
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="board-more-item"
                            onClick={() => handleOpenRestoreModal(b)}
                          >
                            {RU_STRINGS.restoreBoardButton}…
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="board-more-item"
                            onClick={() => {
                              setOpenMenuBoardId(null);
                              importTargetBoardIdRef.current = b.id;
                              importFileInputRef.current?.click();
                            }}
                          >
                            {RU_STRINGS.importBoardButton}
                          </button>
                          <div className="board-more-divider" />
                          <button
                            type="button"
                            role="menuitem"
                            className="board-more-item board-more-item-danger"
                            onClick={() => handleDeleteBoard(b.id)}
                          >
                            {RU_STRINGS.deleteBoardButton}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
            {visibleBoards.length === 0 && (
              <div className="no-boards-card">
                <p>
                  {searchQuery.trim()
                    ? RU_STRINGS.noBoardsSearchMessage
                    : RU_STRINGS.noBoardsMessage}
                </p>
              </div>
            )}
          </div>
        </main>
      </div>

      {restoreModalBoard && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <h2 className="modal-title">{RU_STRINGS.restoreModalTitle}</h2>
            <p className="modal-subtitle">
              {RU_STRINGS.restoreModalSubtitle} ({restoreModalBoard.title})
            </p>

            <div className="restore-sections">
              <div className="restore-section">
                <h3>{RU_STRINGS.localBackupTitle}</h3>
                {localBackupInfo ? (
                  <div className="restore-backup-row">
                    <div>
                      <strong>{formatDateTime(localBackupInfo.backed_up_at)}</strong>
                      <span className="restore-element-count">
                        ({localBackupInfo.element_count} элементов)
                      </span>
                    </div>
                    <button
                      type="button"
                      className="button-primary-sm"
                      disabled={isRestoring}
                      onClick={() => handleExecuteRestore("local_backup")}
                    >
                      {RU_STRINGS.restoreFromLocalButton}
                    </button>
                  </div>
                ) : (
                  <p className="restore-empty-text">
                    {isLoadingBackups ? "Загрузка..." : RU_STRINGS.noLocalBackupText}
                  </p>
                )}
              </div>

              <div className="restore-section">
                <h3>{RU_STRINGS.gitBackupsTitle}</h3>
                {gitBackupsList.length > 0 ? (
                  <div className="restore-git-list">
                    {gitBackupsList.map((c) => (
                      <div key={c.sha} className="restore-backup-row">
                        <div className="restore-git-meta">
                          <code className="restore-commit-sha">{c.sha.slice(0, 7)}</code>
                          <span className="restore-commit-msg">{c.message}</span>
                          <span className="restore-commit-date">
                            {new Date(c.date).toLocaleDateString("ru-RU")}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="button-secondary-sm"
                          disabled={isRestoring}
                          onClick={() => handleExecuteRestore("git", c.sha)}
                        >
                          {RU_STRINGS.restoreFromGitButton}
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="restore-empty-text">
                    {isLoadingBackups ? "Загрузка..." : RU_STRINGS.noGitBackupsText}
                  </p>
                )}
              </div>
            </div>

            <div className="modal-actions">
              <button
                type="button"
                className="button-secondary"
                disabled={isRestoring}
                onClick={() => setRestoreModalBoard(null)}
              >
                {RU_STRINGS.nickCancelButton}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
