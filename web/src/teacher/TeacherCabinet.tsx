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

function readStoredToken(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY_TOKEN);
  } catch {
    return null;
  }
}

function writeStoredToken(value: string): void {
  try {
    window.localStorage.setItem(STORAGE_KEY_TOKEN, value);
  } catch {
    // Ignore storage quota/privacy errors
  }
}

function clearStoredToken(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY_TOKEN);
  } catch {
    // Ignore storage quota/privacy errors
  }
}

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
  const first = Array.from(trimmed)[0];
  return (first ?? "?").toUpperCase();
}

export default function TeacherCabinet() {
  const [token, setToken] = useState<string | null>(() => readStoredToken());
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
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Card action menu & inline rename states
  const [openMenuBoardId, setOpenMenuBoardId] = useState<string | null>(null);
  const [menuFlipUp, setMenuFlipUp] = useState<boolean>(false);
  const [renamingBoardId, setRenamingBoardId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState<string>("");
  const [isSavingRename, setIsSavingRename] = useState<boolean>(false);
  const [isMutatingBoard, setIsMutatingBoard] = useState<boolean>(false);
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
  const restoreFetchSeqRef = useRef<number>(0);

  // Student notes debounced autosave state (per-student timers & statuses to prevent cross-student clobbering)
  const [studentNotesDraft, setStudentNotesDraft] = useState<string>("");
  const [studentNotesStatusById, setStudentNotesStatusById] = useState<Record<string, string>>({});
  const studentNotesTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  // Board notes drafts
  const [boardNotesDrafts, setBoardNotesDrafts] = useState<Record<string, string>>({});
  const boardNotesTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const clearAllTimers = useCallback(() => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    for (const timer of studentNotesTimersRef.current.values()) {
      clearTimeout(timer);
    }
    studentNotesTimersRef.current.clear();
    for (const timer of boardNotesTimersRef.current.values()) {
      clearTimeout(timer);
    }
    boardNotesTimersRef.current.clear();
  }, []);

  useEffect(() => {
    return () => {
      clearAllTimers();
    };
  }, [clearAllTimers]);

  useEffect(() => {
    const prevTitle = document.title;
    document.title = RU_STRINGS.cabinetPageTitle;
    return () => {
      document.title = prevTitle;
    };
  }, []);

  // Close board action menu on outside pointerdown or Escape
  useEffect(() => {
    if (!openMenuBoardId) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (target?.closest(".board-more-wrapper")) {
        return;
      }
      setOpenMenuBoardId(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenMenuBoardId(null);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [openMenuBoardId]);

  // Close restore modal on Escape when not actively restoring
  useEffect(() => {
    if (!restoreModalBoard) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isRestoring) {
        e.preventDefault();
        setRestoreModalBoard(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [restoreModalBoard, isRestoring]);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = setTimeout(() => {
      toastTimerRef.current = null;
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
        if (res.status === 401 || res.status === 403) {
          if (isMounted) {
            clearStoredToken();
            setToken(null);
            setTeacher(null);
            setAuthError(RU_STRINGS.teacherLoginError);
          }
          return;
        }
        if (!res.ok) {
          if (isMounted) {
            setAuthError(RU_STRINGS.networkErrorRetry);
          }
          return;
        }
        const data = (await res.json()) as { ok: boolean; teacher: Teacher };
        if (isMounted && data.ok) {
          setTeacher(data.teacher);
          setAuthError(null);
        }
      })
      .catch(() => {
        if (isMounted) {
          setAuthError(RU_STRINGS.networkErrorRetry);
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
        const loaded = data.students || [];
        setStudents(loaded);
        setSelectedStudentId((cur) => {
          if (!cur) return null;
          return loaded.some((s) => s.id === cur) ? cur : null;
        });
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
        setBoardNotesDrafts((prev) => {
          const drafts: Record<string, string> = {};
          for (const b of items) {
            // Preserve dirty drafts whose debounce timer hasn't fired yet
            drafts[b.id] =
              boardNotesTimersRef.current.has(b.id) && b.id in prev
                ? (prev[b.id] ?? b.notes ?? "")
                : b.notes || "";
          }
          return drafts;
        });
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
    writeStoredToken(cleanToken);
    setAuthError(null);
    setToken(cleanToken);
  };

  const handleLogout = () => {
    clearAllTimers();
    clearStoredToken();
    setToken(null);
    setTeacher(null);
    setTokenInput("");
    setAuthError(null);
    setStudents([]);
    setAllBoards([]);
    setSelectedStudentId(null);
    setSearchQuery("");
    setStudentNotesDraft("");
    setStudentNotesStatusById({});
    setBoardNotesDrafts({});
    setRestoreModalBoard(null);
    setOpenMenuBoardId(null);
    setRenamingBoardId(null);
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
      } else {
        showToast(RU_STRINGS.boardActionErrorToast);
      }
    } catch {
      showToast(RU_STRINGS.boardActionErrorToast);
    }
  };

  const handleStudentNotesChange = (text: string) => {
    setStudentNotesDraft(text);
    if (!selectedStudentId) return;

    const studentId = selectedStudentId;
    setStudentNotesStatusById((prev) => ({ ...prev, [studentId]: RU_STRINGS.savingStatus }));
    const prevTimer = studentNotesTimersRef.current.get(studentId);
    if (prevTimer) {
      clearTimeout(prevTimer);
    }
    const timer = setTimeout(async () => {
      studentNotesTimersRef.current.delete(studentId);
      try {
        const res = await authFetch(`/api/students/${studentId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ notes: text }),
        });
        if (!res.ok) {
          setStudentNotesStatusById((prev) => ({ ...prev, [studentId]: "" }));
          showToast(RU_STRINGS.boardActionErrorToast);
          return;
        }
        setStudentNotesStatusById((prev) => ({ ...prev, [studentId]: RU_STRINGS.savedStatus }));
        setStudents((prev) => prev.map((s) => (s.id === studentId ? { ...s, notes: text } : s)));
      } catch {
        setStudentNotesStatusById((prev) => ({ ...prev, [studentId]: "" }));
        showToast(RU_STRINGS.boardActionErrorToast);
      }
    }, 600);
    studentNotesTimersRef.current.set(studentId, timer);
  };

  const handleToggleArchiveStudent = async (student: Student) => {
    const nextArchived = student.archived ? 0 : 1;
    try {
      const res = await authFetch(`/api/students/${student.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ archived: nextArchived }),
      });
      if (!res.ok) {
        showToast(RU_STRINGS.boardActionErrorToast);
        return;
      }
      if (nextArchived === 1 && !showArchived && selectedStudentId === student.id) {
        setSelectedStudentId(null);
      }
      await loadStudents();
    } catch {
      showToast(RU_STRINGS.boardActionErrorToast);
    }
  };

  const handleCreateBoardOneClick = async () => {
    if (isMutatingBoard) return;
    setIsMutatingBoard(true);
    const nowTs = Date.now();
    const dateStr = formatDate(nowTs);
    const selectedStudent = students.find((s) => s.id === selectedStudentId);
    const title = selectedStudent
      ? `${selectedStudent.nickname} — ${dateStr}`
      : `${RU_STRINGS.createBoardOneClick} — ${dateStr}`;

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
      } else {
        showToast(RU_STRINGS.boardActionErrorToast);
      }
    } catch {
      showToast(RU_STRINGS.boardActionErrorToast);
    } finally {
      setIsMutatingBoard(false);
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
    if (isSavingRename) return;
    const nextTitle = renameDraft.trim().slice(0, 100);
    if (!nextTitle || nextTitle === board.title) {
      handleCancelRenameBoard();
      return;
    }
    setIsSavingRename(true);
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
      setIsSavingRename(false);
      setRenamingBoardId((cur) => {
        if (cur === board.id) {
          setRenameDraft("");
          return null;
        }
        return cur;
      });
    }
  };

  const handleDuplicateBoard = async (board: BoardItem) => {
    if (isMutatingBoard) return;
    setOpenMenuBoardId(null);
    setIsMutatingBoard(true);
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
        showToast(RU_STRINGS.boardDuplicatedToast);
      } else {
        showToast(RU_STRINGS.boardActionErrorToast);
      }
    } catch {
      showToast(RU_STRINGS.boardActionErrorToast);
    } finally {
      setIsMutatingBoard(false);
    }
  };

  const handleDeleteBoard = async (boardId: string) => {
    setOpenMenuBoardId(null);
    if (!window.confirm(RU_STRINGS.deleteBoardConfirm)) return;
    const pendingTimer = boardNotesTimersRef.current.get(boardId);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      boardNotesTimersRef.current.delete(boardId);
    }
    try {
      const res = await authFetch(`/api/boards/${boardId}`, { method: "DELETE" });
      if (res.ok) {
        setAllBoards((prev) => prev.filter((b) => b.id !== boardId));
      } else {
        showToast(RU_STRINGS.boardActionErrorToast);
      }
    } catch {
      showToast(RU_STRINGS.boardActionErrorToast);
    }
  };

  const handleOpenRestoreModal = useCallback(
    async (b: BoardItem) => {
      const seq = ++restoreFetchSeqRef.current;
      setOpenMenuBoardId(null);
      setRestoreModalBoard(b);
      setIsLoadingBackups(true);
      setLocalBackupInfo(null);
      setGitBackupsList([]);
      try {
        const res = await authFetch(`/api/boards/${b.id}/backups`);
        if (seq !== restoreFetchSeqRef.current) return;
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
        if (seq === restoreFetchSeqRef.current) {
          setIsLoadingBackups(false);
        }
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
    const prevTimer = boardNotesTimersRef.current.get(boardId);
    if (prevTimer) {
      clearTimeout(prevTimer);
    }
    const timer = setTimeout(async () => {
      boardNotesTimersRef.current.delete(boardId);
      try {
        const res = await authFetch(`/api/boards/${boardId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ notes: text }),
        });
        if (!res.ok) {
          showToast(RU_STRINGS.boardActionErrorToast);
          return;
        }
        setAllBoards((prev) => prev.map((b) => (b.id === boardId ? { ...b, notes: text } : b)));
      } catch {
        showToast(RU_STRINGS.boardActionErrorToast);
      }
    }, 600);
    boardNotesTimersRef.current.set(boardId, timer);
  };

  // If not authenticated, show login form
  if (!teacher) {
    return (
      <main className="teacher-login-container">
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
            {authError && (
              <div className="teacher-error" role="alert">
                {authError}
              </div>
            )}
            <button type="submit" className="button-primary teacher-login-btn">
              {RU_STRINGS.teacherLoginButton}
            </button>
          </form>
        </div>
      </main>
    );
  }

  const selectedStudent = selectedStudentId ? studentMap.get(selectedStudentId) : undefined;
  const studentNotesStatus = selectedStudentId
    ? (studentNotesStatusById[selectedStudentId] ?? "")
    : "";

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
              aria-expanded={isAddingStudent}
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
                aria-label={RU_STRINGS.studentNickPlaceholder}
                value={newStudentNick}
                onChange={(e) => setNewStudentNick(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setIsAddingStudent(false);
                  }
                }}
                autoFocus
              />
              <div className="add-student-actions">
                <button type="submit" className="button-primary-sm">
                  {RU_STRINGS.addButton}
                </button>
                <button
                  type="button"
                  className="button-secondary-sm"
                  aria-label={RU_STRINGS.closeButtonAriaLabel}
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
            aria-current={selectedStudentId === null ? "true" : undefined}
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
              const isSelected = st.id === selectedStudentId;
              return (
                <li
                  key={st.id}
                  className={`student-item ${isSelected ? "active" : ""} ${
                    st.archived ? "archived" : ""
                  }`}
                >
                  <button
                    type="button"
                    className="student-select-btn"
                    aria-current={isSelected ? "true" : undefined}
                    onClick={() => setSelectedStudentId(st.id)}
                  >
                    <span className="student-main-meta">
                      <span className="student-avatar" aria-hidden="true">
                        {studentInitial(st.nickname)}
                      </span>
                      <span className="student-nick">{st.nickname}</span>
                    </span>
                    <span className="student-count">{count}</span>
                  </button>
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
                    onClick={() => handleToggleArchiveStudent(st)}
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
                <h3>{RU_STRINGS.studentNotesHeading}</h3>
                {studentNotesStatus && <span className="save-status">{studentNotesStatus}</span>}
              </div>
              <textarea
                className="teacher-textarea"
                rows={3}
                aria-label={RU_STRINGS.studentNotesHeading}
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
                            aria-label={RU_STRINGS.renameBoardButton}
                            value={renameDraft}
                            maxLength={100}
                            disabled={isSavingRename}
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
                            disabled={isSavingRename}
                            data-testid={`board-rename-save-${b.id}`}
                          >
                            {RU_STRINGS.confirmButton}
                          </button>
                          <button
                            type="button"
                            className="button-secondary-sm"
                            aria-label={RU_STRINGS.closeButtonAriaLabel}
                            disabled={isSavingRename}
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

                      {!isRenaming && (
                        <span
                          className={`board-backup-status ${b.last_backup_at ? "has-backup" : ""}`}
                          title={
                            b.last_backup_at
                              ? new Date(b.last_backup_at).toLocaleString("ru-RU")
                              : ""
                          }
                        >
                          {b.last_backup_at
                            ? `${RU_STRINGS.backupStatusPrefix} ${formatDateTime(b.last_backup_at)}`
                            : formatDate(b.created_at)}
                        </span>
                      )}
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
                    aria-label={`${RU_STRINGS.boardNotesPlaceholder} (${b.title})`}
                    value={boardNotesDrafts[b.id] ?? b.notes ?? ""}
                    onChange={(e) => handleBoardNotesChange(b.id, e.target.value)}
                    placeholder={RU_STRINGS.boardNotesPlaceholder}
                  />

                  <div className="board-card-actions">
                    <div className="board-card-actions-left">
                      <a
                        href={`/b/${b.id}`}
                        target="_blank"
                        rel="noopener noreferrer"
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
                          if (openMenuBoardId === b.id) {
                            setOpenMenuBoardId(null);
                            return;
                          }
                          const rect = e.currentTarget.getBoundingClientRect();
                          setMenuFlipUp(rect.bottom + 210 > window.innerHeight);
                          setOpenMenuBoardId(b.id);
                        }}
                      >
                        •••
                      </button>

                      {isMenuOpen && (
                        <div
                          className={`board-more-menu ${menuFlipUp ? "board-more-menu-up" : ""}`}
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
                          <div className="board-more-divider" role="separator" />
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
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="restore-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isRestoring) {
              setRestoreModalBoard(null);
            }
          }}
        >
          <div className="modal-card">
            <h2 id="restore-modal-title" className="modal-title">
              {RU_STRINGS.restoreModalTitle}
            </h2>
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
                        {RU_STRINGS.elementsCountPrefix} {localBackupInfo.element_count}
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
                    {isLoadingBackups ? RU_STRINGS.loadingText : RU_STRINGS.noLocalBackupText}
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
                    {isLoadingBackups ? RU_STRINGS.loadingText : RU_STRINGS.noGitBackupsText}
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
                {RU_STRINGS.closeButtonAriaLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
