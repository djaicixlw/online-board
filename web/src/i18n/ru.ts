/**
 * Russian UI strings and locale configuration (`ru-RU`).
 * Per AGENTS.md, all user-facing Russian strings live in `web/src/i18n/ru.ts`,
 * while identifiers and code comments are written in English.
 */
export const RU_LOCALE_CODE = "ru-RU" as const;

export const RU_STRINGS = {
  langCode: RU_LOCALE_CODE,
  brandName: "Поле",
  appTitle: "Поле — онлайн-доска",
  cabinetBrandSuffix: "Кабинет",
  boardPageTitle: "Поле — урок",
  cabinetPageTitle: "Поле — Кабинет",
  canvasAriaLabel: "Холст онлайн-доски «Поле»",
  rootElementMissingError: "Корневой элемент #root не найден в DOM",
  loadingCanvas: "Загрузка холста…",
  loadingCabinet: "Загрузка кабинета…",

  // Chunk load ErrorBoundary (post-deploy skew recovery)
  chunkErrorTitle: "Появилось обновление «Поля»",
  chunkErrorDescription: "Перезагрузите страницу, чтобы открыть актуальную версию.",
  reloadPageButton: "Обновить страницу",

  // Production root (/) and invalid board route (/b/:id) screens
  openTeacherBoardLinkTitle: "Вход на доску по ссылке",
  openTeacherBoardLinkDescription: "Откройте ссылку на доску, которую вам прислал преподаватель",
  invalidBoardUrlTitle: "Некорректный адрес доски",
  invalidBoardUrlDescription:
    "Ссылка на доску должна иметь формат /b/<22 символа латиницы и цифр (base62)>.",
  createNewLocalBoardButton: "Открыть новую доску",

  // Nickname onboarding and editing dialog (localStorage key: board.nick)
  nickDialogTitle: "Как вас зовут на доске?",
  nickDialogSubtitle: "Введите ник (от 1 до 32 символов). Он запомнится в этом браузере.",
  nickInputLabel: "Ваш ник на доске",
  nickInputPlaceholder: "Например, Алексей",
  nickSubmitButton: "Продолжить",
  nickCancelButton: "Отмена",
  nickValidationError: "Введите ник длиной от 1 до 32 символов (без управляющих спецсимволов).",
  changeNickButtonPrefix: "Ник:",
  changeNickButtonAriaLabel: "Сменить ник на доске",

  // Connection status banner
  statusConnecting: "Подключение…",
  statusConnected: "На связи",
  statusOffline: "Нет связи, рисуем локально",
  statusBoardFull: "Доска заполнена",

  // Stylus pen mode and palm rejection controls
  penModeActiveLabel: "Режим пера: вкл",
  penModeAutoLabel: "Режим пера: авто",
  penModeToggleTitle:
    "Авто: пальцы и стилус работают свободно, ладонь блокируется во время письма стилусом. Вкл: рисование только стилусом.",

  // Scene file export, import, and server error banners
  saveExcalidrawFileButton: "Сохранить",
  saveExcalidrawFileTitle: "Сохранить доску в файл",
  openExcalidrawFileButton: "Открыть",
  openExcalidrawFileTitle: "Открыть сохранённый файл доски",
  fileImportError: "Не удалось прочитать файл доски: проверьте формат.",
  boardTooLargeError:
    "Превышен максимальный размер доски (не более 20 000 элементов или 20 МБ). Удалите лишние элементы или создайте новую доску.",
  boardNotSavedError: "Доска повреждена, изменения не сохраняются. Сообщите преподавателю",
  collaboratorsCountPrefix: "Участников:",

  // Image attachments (T4)
  imageTooLargeError: "Картинка слишком большая, максимум 4 МБ",
  imageUploadError: "Не удалось загрузить картинку на сервер. Проверьте подключение к сети.",
  imageQuotaExceededError:
    "Превышена квота хранения картинок на доске (максимум 100 МБ). Удалите старые картинки.",
  imageUnsupportedFormatError:
    "Неподдерживаемый формат изображения. Разрешены только WebP, PNG и JPEG.",

  // Teacher Cabinet (T3)
  teacherCabinetTitle: "Кабинет преподавателя",
  teacherCabinetShortLabel: "Кабинет",
  teacherLoginTitle: "Вход в кабинет",
  teacherLoginSubtitle: "Введите секретный токен доступа к кабинету.",
  teacherTokenLabel: "Токен преподавателя",
  teacherTokenPlaceholder: "Вставьте секретный токен…",
  teacherLoginButton: "Войти",
  teacherLogoutButton: "Выйти",
  teacherLoginError: "Неверный токен доступа",
  networkErrorRetry: "Нет связи с сервером. Проверьте подключение и попробуйте снова.",
  boardActionErrorToast: "Не удалось выполнить действие. Попробуйте ещё раз.",
  addButton: "Добавить",
  confirmButton: "Сохранить",
  closeButtonAriaLabel: "Закрыть",
  studentsTitle: "Ученики",
  addStudentButton: "+ Ученик",
  studentNickPlaceholder: "Имя или ник ученика",
  studentNotesHeading: "Заметка об ученике",
  studentNotesPlaceholder: "Заметки к ученику (класс, расписание, цели)…",
  showArchivedStudents: "Показать архив",
  hideArchivedStudents: "Скрыть архив",
  archiveStudentButton: "В архив",
  unarchiveStudentButton: "Восстановить",
  noStudentsMessage: "Список учеников пуст. Добавьте первого ученика.",
  boardsTitle: "Доски",
  allStudentsFilter: "Все доски",
  boardsSearchPlaceholder: "Поиск досок…",
  createBoardOneClick: "Новая доска",
  boardCreatedToast: "Доска создана, ссылка скопирована!",
  openBoardButton: "Открыть",
  copyBoardLinkButton: "Ссылка",
  renameBoardButton: "Переименовать",
  boardMoreActionsLabel: "Ещё действия",
  boardRenamedToast: "Название обновлено",
  boardRenameErrorToast: "Не удалось переименовать доску.",
  linkCopiedToast: "Ссылка скопирована!",
  duplicateBoardButton: "Дублировать",
  boardDuplicatedToast: "Доска скопирована",
  deleteBoardButton: "Удалить",
  deleteBoardConfirm:
    "Вы уверены, что хотите удалить эту доску? Все активные подключения будут закрыты.",
  boardNotesPlaceholder: "Заметки к уроку и домашнее задание…",
  noBoardsMessage: "Досок пока нет. Нажмите «+ Новая доска».",
  noBoardsSearchMessage: "По запросу ничего не найдено.",
  savingStatus: "Сохранение…",
  savedStatus: "Сохранено",
  loadingText: "Загрузка…",
  elementsCountPrefix: "Элементов:",
  goToTeacherCabinet: "Перейти в кабинет преподавателя",

  // Backups and Restore (T5)
  backupStatusPrefix: "Бэкап:",
  noBackupText: "Бэкап: нет",
  restoreBoardButton: "Откатить",
  importBoardButton: "Импорт файла",
  restoreModalTitle: "Откат и резервные копии",
  restoreModalSubtitle: "Выберите точку восстановления для этой доски.",
  localBackupTitle: "Локальный снимок (быстрый откат)",
  noLocalBackupText: "Локальный снимок ещё не создан.",
  restoreFromLocalButton: "Восстановить локальный снимок",
  gitBackupsTitle: "Резервные копии в Git",
  noGitBackupsText: "Резервных копий в Git пока нет.",
  restoreFromGitButton: "Восстановить",
  restoreConfirmMessage: "Текущее состояние доски будет сохранено перед откатом. Продолжить?",
  restoreSuccessToast: "Доска успешно восстановлена!",
  restoreFailedToast: "Ошибка при восстановлении доски.",
  importSuccessToast: "Файл успешно импортирован на доску!",

  // Follow Mode & Canvas UX (T5.1)
  followModeToggleOn: "Вести за собой",
  followModeToggleOff: "Остановить показ",
  followModeBanner: "Вы следуете за",
  followModeDetach: "Открепиться",
  followModeReattach: "Вернуться к",
  canvasHint: "Зум: колёсико мыши. Перемещение: колёсико-клик, Пробел или инструмент «Рука»",
  jumpToUserPrefix: "Перейти к",
  jumpToUserAction: "Перейти",

  // History, Colors & Tablet UX
  historyActionsAriaLabel: "История действий",
  undoButtonLabel: "Назад",
  undoButtonTitle: "Отменить (Ctrl+Z)",
  redoButtonLabel: "Вперёд",
  redoButtonTitle: "Повторить (Ctrl+Shift+Z)",
  customColorLabel: "Выбрать любой цвет",
  strokeColorsAriaLabel: "Цвета линии",

  // Canvas background patterns & UI theme
  canvasPatternGrid: "Фон: Клетка",
  canvasPatternDots: "Фон: Точки",
  canvasPatternClean: "Фон: Чистый",
  themeSwitchToEvening: "Вечерняя тема",
  themeSwitchToLight: "Светлая тема",

  // PDF Import & Annotation
  importPdfButton: "PDF",
  importPdfTitle: "Загрузить PDF на доску (страницы для решения поверх)",
  pdfModalTitle: "Вставить PDF на доску",
  pdfLoadingText: "Открываем PDF и считаем страницы…",
  pdfOpenError: "Не удалось открыть PDF-файл. Проверьте, что файл не повреждён и без пароля.",
  pdfTooLargeError: "PDF слишком большой (максимум 50 МБ).",
  pdfRenderError: "Не удалось преобразовать страницы PDF. Попробуйте выбрать меньше страниц.",
  pdfPagesLabel: "Какие страницы вставить (например, 1-5 или 1, 3, 6)",
  pdfLayoutLabel: "Расположение на доске",
  pdfLayoutVertical: "Столбцом вниз",
  pdfLayoutGrid2: "Сеткой (по 2)",
  pdfQualityLabel: "Качество страниц",
  pdfQualitySharp: "Чёткий текст",
  pdfQualityCompact: "Экономный",
  pdfProgressPrefix: "Подготовка страницы",
  pdfInsertButton: "Вставить на доску",
  pdfImportingButton: "Вставляем…",

  // Help modal (Pole)
  helpButtonTitle: "Справка",
  helpButtonAriaLabel: "Открыть справку по доске «Поле»",
  helpModalTitle: "Справка — Поле",
  helpModalClose: "Закрыть",
  helpNavTitle: "Навигация",
  helpNavWheel: "Зум: колёсико мыши (без Ctrl)",
  helpNavPan: "Перемещение: средняя кнопка, Пробел + мышь или «Рука»",
  helpNavTablet: "Планшет: два пальца — масштаб и сдвиг",
  helpToolsTitle: "Инструменты",
  helpToolSelect: "Выделение",
  helpToolPen: "Карандаш",
  helpToolText: "Текст",
  helpToolEraser: "Ластик (не стирает фото и PDF)",
  helpToolLaser: "Лазерная указка",
  helpToolHistory: "Отмена / Повтор",
  helpFilesTitle: "Картинки и PDF",
  helpFilesPaste: "Вставить картинку: Ctrl+V или перетащить на холст",
  helpFilesPdf: "Загрузить PDF: кнопка «PDF» в верхней панели (у преподавателя)",
  helpFilesDelete: "Удалить фото или страницу PDF: выделите и нажмите Delete",

  // STEM Library (Physics, Math, Informatics + local presets)
  libraryButtonLabel: "Библиотека",
  libraryButtonTitle: "Открыть библиотеку схем и шаблонов ОГЭ/ЕГЭ",
  libraryTitle: "Библиотека",
  librarySubjectsAria: "Предметы библиотеки",
  libraryTabPhysics: "Физика",
  libraryTabMath: "Математика",
  libraryTabInformatics: "Информатика",
  libraryTabCustom: "Мои",
  libraryAllCategories: "Все",
  librarySearchPlaceholder: "Поиск схемы или шаблона…",
  libraryStyleLabel: "Стиль линий шаблона",
  libraryStyleClean: "Чёткий",
  libraryStyleHand: "От руки",
  libraryInsertHint: "Вставить на доску",
  libraryNothingFound: "По запросу ничего не найдено.",
  libraryEmptyCustom:
    "Здесь пока пусто. Выделите объекты на доске и нажмите «Сохранить выделенное».",
  librarySaveSelection: "Сохранить выделенное",
  libraryPresetNamePlaceholder: "Название заготовки…",
  librarySelectSomethingFirst: "Сначала выделите на холсте фигуры, линии или текст.",
  libraryImagesSkippedOnly:
    "Картинки нельзя сохранить в локальную библиотеку — выделите фигуры или текст.",
  libraryImagesSkippedNote: "Картинки пропущены — сохранятся только фигуры, линии и текст.",
  librarySavedToast: "Заготовка сохранена в раздел «Мои».",
  libraryStorageFullError: "Не удалось сохранить: локальная память браузера заполнена.",
  libraryExportJson: "Экспорт JSON",
  libraryImportJson: "Импорт JSON",
  libraryImportError: "Не удалось прочитать файл библиотеки.",
  libraryImportedToast: "Импортировано заготовок:",
} as const;

export const RU = RU_STRINGS;
