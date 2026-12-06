import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import {
  BookOpen,
  Check,
  ClipboardPaste,
  Clock3,
  Database,
  Download,
  Eye,
  FileUp,
  History,
  LayoutGrid,
  LoaderCircle,
  MoreVertical,
  Pencil,
  Play,
  Plus,
  Share2,
  Shuffle,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react'
import JSZip from 'jszip'
import { FloatingToast } from './components/FloatingToast'
import { GlobalDragOverlay } from './components/GlobalDragOverlay'
import { ImageLightbox } from './components/ImageLightbox'
import { ThemeToggleButton, type Theme } from './components/ThemeToggleButton'
import { formatDisplayTitle } from './utils/formatTitle'
import { MOCK_QUIZ } from './data/mockQuiz'
import { QuizPlayerPage } from './pages/QuizPlayerPage'
import { QuizResultPage } from './pages/QuizResultPage'
import {
  deleteQuizCascade,
  getAllQuizzes,
  getQuizById,
  saveQuizWithMedia,
} from './db/quizRepo'
import { db, requestPersistentStorage } from './db/kumoDb'
import type { MediaAsset, Question, Quiz, QuizAttempt } from './types/quiz'
import { useMediaUrls } from './hooks/useMediaUrls'
import { exportQuizToZip, importQuizFromZip } from './utils/backup'
import { downloadQuizByShareCode } from './utils/githubPublish'
import {
  clearDraftSession,
  loadDraftSession,
  type DraftSession,
} from './utils/draftSession'
import { parseLinesToQuestions } from './parsers/stateMachineParser'
import {
  prepareSessionQuestions,
  type QuizSessionConfig,
} from './utils/quizSession'

const PUBLIC_QUIZ_FILES = ['phap-luat.zip']
const PUBLIC_QUIZ_STORAGE_KEY = 'kumo_imported_public_files'

const FileDropzone = lazy(async () => {
  const module = await import('./components/FileDropzone')
  return { default: module.FileDropzone }
})
const QuizReviewPage = lazy(() => import('./pages/QuizReviewPage'))
const QuizHistoryPage = lazy(() => import('./pages/QuizHistoryPage'))
const QuizCatalogPage = lazy(() => import('./pages/QuizCatalogPage'))

type PersistStatus = 'checking' | 'granted' | 'not-granted' | 'error'
type QuizDetails = Awaited<ReturnType<typeof getQuizById>>
type Screen = 'home' | 'review' | 'playing' | 'result' | 'history' | 'catalog'

interface RunningSession {
  sourceQuiz: Quiz
  playerQuiz: Quiz
  mediaAssets: MediaAsset[]
  playerConfig: QuizSessionConfig
  sourceConfig: QuizSessionConfig
  initialDraft?: {
    answers: Record<string, string>
    flaggedQuestionIds: string[]
    elapsedSeconds: number
    startedAt: number
  }
}

interface CompletedSession {
  quiz: Quiz
  mediaAssets: MediaAsset[]
  attempt: QuizAttempt
  sessionQuestions: Question[]
  sourceConfig: QuizSessionConfig
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
}

interface StartupImportResult {
  quizzes: Quiz[]
  importedCount: number
  failures: string[]
  importedQuizId: string | null
  sharedImportNotice: string | null
}

function getInitialTheme(): Theme {
  const savedTheme = window.localStorage.getItem('kumoquiz-theme')
  if (savedTheme === 'light' || savedTheme === 'dark') return savedTheme
  return window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light'
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Đã xảy ra lỗi không xác định.'
}

async function fetchSharedZip(importUrl: string): Promise<Blob> {
  const sources = [
    { label: 'liên kết gốc', url: importUrl },
    {
      label: 'CORS proxy corsproxy.io',
      url: `https://corsproxy.io/?${encodeURIComponent(importUrl)}`,
    },
    {
      label: 'CORS proxy AllOrigins',
      url: `https://api.allorigins.win/raw?url=${encodeURIComponent(importUrl)}`,
    },
  ]
  const failures: string[] = []

  for (const source of sources) {
    try {
      const response = await fetch(source.url)
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText}`.trim())
      }
      return await response.blob()
    } catch (cause) {
      failures.push(`${source.label}: ${getErrorMessage(cause)}`)
    }
  }

  throw new Error(`Không thể tải file ZIP. ${failures.join(' · ')}`)
}

async function fetchPublicQuiz(fileName: string): Promise<Blob> {
  const response = await fetch(
    `${import.meta.env.BASE_URL}quizzes/${fileName}`,
  )
  if (!response.ok) {
    throw new Error('Không tìm thấy bộ đề này trên hệ thống.')
  }
  return response.blob()
}

function normalizeSharedFileName(importParam: string): string {
  const fileName = importParam.split(/[\\/]/).pop()?.trim() ?? ''
  if (!fileName || fileName === '.' || fileName === '..') {
    throw new Error('Tên file bộ đề được chia sẻ không hợp lệ.')
  }
  const normalizedFileName = /\.zip$/i.test(fileName)
    ? fileName
    : `${fileName}.zip`
  if (!/^[\p{L}\p{N}_.-]+$/u.test(normalizedFileName)) {
    throw new Error('Tên file bộ đề được chia sẻ không hợp lệ.')
  }
  return normalizedFileName
}

async function getQuizIdentityFromZip(
  file: File,
): Promise<{ id: string; title: string } | undefined> {
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(file, { checkCRC32: true })
  } catch {
    return undefined
  }

  const quizFile = zip.file('quiz.json')
  if (!quizFile || quizFile.dir) return undefined

  let parsedQuiz: unknown
  try {
    parsedQuiz = JSON.parse(await quizFile.async('string'))
  } catch {
    return undefined
  }
  if (
    typeof parsedQuiz !== 'object' ||
    parsedQuiz === null ||
    !('id' in parsedQuiz) ||
    typeof parsedQuiz.id !== 'string' ||
    !('title' in parsedQuiz) ||
    typeof parsedQuiz.title !== 'string'
  ) {
    return undefined
  }
  return { id: parsedQuiz.id, title: parsedQuiz.title }
}

function getImportedPublicFiles(): string[] {
  const storedFiles = window.localStorage.getItem(PUBLIC_QUIZ_STORAGE_KEY)
  if (!storedFiles) return []

  let parsedFiles: unknown
  try {
    parsedFiles = JSON.parse(storedFiles)
  } catch (cause) {
    throw new Error(
      `Không thể đọc danh sách bộ đề công khai đã nhập: ${getErrorMessage(cause)}`,
      { cause },
    )
  }
  if (
    !Array.isArray(parsedFiles) ||
    !parsedFiles.every((fileName) => typeof fileName === 'string')
  ) {
    throw new Error('Danh sách bộ đề công khai đã nhập không hợp lệ.')
  }
  return parsedFiles
}

function hasPendingStartupImport(): boolean {
  if (new URLSearchParams(window.location.search).has('import')) return true
  try {
    const importedFiles = getImportedPublicFiles()
    return PUBLIC_QUIZ_FILES.some((fileName) => !importedFiles.includes(fileName))
  } catch {
    return true
  }
}

async function loadStartupQuizzes(
  hasSharedImport: boolean,
  importParam: string,
): Promise<StartupImportResult> {
  const failures: string[] = []
  const importedThisRun = new Set<string>()
  let importedPublicFiles = new Set<string>()
  let canTrackPublicImports = true
  let importedCount = 0
  let importedQuizId: string | null = null
  let sharedImportNotice: string | null = null

  try {
    importedPublicFiles = new Set(getImportedPublicFiles())
  } catch (cause) {
    canTrackPublicImports = false
    failures.push(getErrorMessage(cause))
  }

  function markPublicFileImported(fileName: string): void {
    if (!PUBLIC_QUIZ_FILES.includes(fileName)) return
    importedThisRun.add(fileName)
    if (!canTrackPublicImports) return

    importedPublicFiles.add(fileName)
    try {
      window.localStorage.setItem(
        PUBLIC_QUIZ_STORAGE_KEY,
        JSON.stringify(Array.from(importedPublicFiles)),
      )
    } catch (cause) {
      canTrackPublicImports = false
      failures.push(
        `Không thể lưu trạng thái bộ đề công khai "${fileName}": ${getErrorMessage(cause)}`,
      )
    }
  }

  if (hasSharedImport) {
    try {
      if (!importParam) {
        throw new Error('Liên kết chia sẻ không có tên file để tải.')
      }
      const isHttpUrl = importParam.toLowerCase().startsWith('http')
      const fileName = isHttpUrl
        ? 'shared-quiz.zip'
        : normalizeSharedFileName(importParam)
      const blob = isHttpUrl
        ? await fetchSharedZip(importParam)
        : await fetchPublicQuiz(fileName)
      const file = new File([blob], fileName, { type: 'application/zip' })
      const identity = await getQuizIdentityFromZip(file)
      const existingQuizzes = identity ? await getAllQuizzes() : []
      const existingById = existingQuizzes.find(
        (quiz) => quiz.id === identity?.id,
      )
      const normalizedTitle = identity?.title.trim().replace(/\s+/g, ' ').toLowerCase()
      const existingByTitle =
        existingById ||
        existingQuizzes.find(
          (quiz) =>
            quiz.title.trim().replace(/\s+/g, ' ').toLowerCase() ===
            normalizedTitle,
        )

      if (existingByTitle && !existingById) {
        importedQuizId = existingByTitle.id
        sharedImportNotice =
          'Bộ đề cùng tên đã có sẵn; đang mở bộ đề đó.'
      } else {
        const importedQuiz = await importQuizFromZip(file, Boolean(existingById))
        importedQuizId = importedQuiz.id
        importedCount += 1
        sharedImportNotice = 'Đã nhận bộ đề thành công!'
      }

      const importedName = isHttpUrl
        ? new URL(importParam).pathname.split('/').pop() ?? ''
        : fileName
      markPublicFileImported(importedName)
    } catch (cause) {
      failures.push(
        `Không thể nhập bộ đề từ liên kết chia sẻ: ${getErrorMessage(cause)}`,
      )
    }
  }

  if (canTrackPublicImports) {
    for (const fileName of PUBLIC_QUIZ_FILES) {
      if (
        importedPublicFiles.has(fileName) ||
        importedThisRun.has(fileName)
      ) {
        continue
      }

      try {
        const blob = await fetchPublicQuiz(fileName)
        await importQuizFromZip(
          new File([blob], fileName, { type: 'application/zip' }),
        )
        importedCount += 1
        markPublicFileImported(fileName)
        if (!canTrackPublicImports) break
      } catch (cause) {
        failures.push(
          `Không thể tự động tải bộ đề "${fileName}": ${getErrorMessage(cause)}`,
        )
      }
    }
  }

  let quizzes: Quiz[] = []
  try {
    quizzes = await getAllQuizzes()
  } catch (cause) {
    failures.push(`Không thể tải danh sách bộ đề: ${getErrorMessage(cause)}`)
  }

  return {
    quizzes,
    importedCount,
    failures,
    importedQuizId,
    sharedImportNotice,
  }
}

function formatUpdatedAt(timestamp: number): string {
  return new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(timestamp))
}

function createBlankQuiz(): Quiz {
  const now = Date.now()
  const labels = ['A', 'B', 'C', 'D']

  return {
    id: crypto.randomUUID(),
    title: 'Đề trống mới',
    sourceFileName: 'de-trong',
    sourceFileType: 'manual',
    createdAt: now,
    updatedAt: now,
    unparsedBlocks: [],
    questions: [
      {
        id: crypto.randomUUID(),
        orderIndex: 0,
        rawText: '',
        displayHtml: '',
        imageIds: [],
        options: labels.map((label) => ({
          id: crypto.randomUUID(),
          label,
          rawText: '',
          displayHtml: '',
          imageIds: [],
        })),
        correctOptionId: null,
        lockShuffleOptions: false,
        confidenceScore: 0,
        parseWarnings: ['Chưa có đáp án'],
      },
    ],
  }
}

function QuizDetailPanel({
  details,
  onClose,
}: {
  details: NonNullable<QuizDetails>
  onClose: () => void
}) {
  const imageUrls = useMediaUrls(details.media)
  const [zoomedSrc, setZoomedSrc] = useState<string | null>(null)
  const mediaById = useMemo(
    () => new Map(details.media.map((asset) => [asset.id, asset])),
    [details.media],
  )

  return (
    <div
      className="fixed inset-0 z-20 flex items-center justify-center bg-black/40 p-4"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        aria-labelledby="detail-title"
        aria-modal="true"
        className="max-h-[85vh] w-full max-w-3xl overflow-y-auto rounded-3xl border border-line bg-surface p-6 text-ink shadow-2xl sm:p-8"
        role="dialog"
      >
        <div className="mb-6 flex items-start justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-muted">Xem trước bộ đề</p>
            <h2 id="detail-title" className="mt-1 text-2xl font-semibold">
              {details.quiz.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng chi tiết"
            className="rounded-xl p-2 text-muted transition hover:bg-app-bg hover:text-ink"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-4">
          {details.quiz.questions.map((question, index) => {
            const imageIds = Array.from(
              new Set([
                ...question.imageIds,
                ...question.options.flatMap((option) => option.imageIds),
              ]),
            ).filter((id) =>
              mediaById.get(id)?.mimeType.startsWith('image/'),
            )

            return (
              <article
                key={question.id}
                className="rounded-2xl border border-line p-4 sm:p-5"
              >
                <p className="text-xs font-semibold tracking-wide text-accent uppercase">
                  {question.originalNumber || `Câu ${index + 1}`}
                  {question.section ? ` · ${question.section}` : ''}
                </p>
                <p className="mt-2 whitespace-pre-wrap text-sm leading-6">
                  {question.rawText}
                </p>

                {imageIds.length > 0 && (
                  <div className="mt-4 flex flex-wrap gap-3">
                    {imageIds.map((id) => {
                      const asset = mediaById.get(id)
                      const src = imageUrls[id]
                      if (
                        !asset ||
                        !asset.mimeType.startsWith('image/') ||
                        !src
                      ) {
                        return null
                      }

                      return (
                        <figure
                          key={id}
                          className="rounded-xl border border-line bg-app-bg p-2"
                        >
                          <button
                            type="button"
                            onClick={() => setZoomedSrc(src)}
                            title="Bấm để phóng to ảnh"
                            className="block"
                          >
                            <img
                              src={src}
                              alt="Hình minh họa"
                              className="max-h-48 max-w-full rounded-lg object-contain"
                            />
                          </button>
                        </figure>
                      )
                    })}
                  </div>
                )}

                {question.options.length > 0 && (
                  <ul className="mt-4 grid gap-2 sm:grid-cols-2">
                    {question.options.map((option) => (
                      <li
                        key={option.id}
                        className="rounded-xl bg-app-bg px-3 py-2 text-sm leading-5"
                      >
                        <span className="mr-2 font-semibold text-accent">
                          {option.label}.
                        </span>
                        {option.rawText}
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            )
          })}
        </div>
      </section>
      <ImageLightbox src={zoomedSrc} onClose={() => setZoomedSrc(null)} />
    </div>
  )
}

function App() {
  const [theme, setTheme] = useState<Theme>(getInitialTheme)
  const [followsSystem, setFollowsSystem] = useState(
    () =>
      window.localStorage.getItem('kumoquiz-theme') !== 'light' &&
      window.localStorage.getItem('kumoquiz-theme') !== 'dark',
  )
  const [quizzes, setQuizzes] = useState<Quiz[]>([])
  const [attemptStats, setAttemptStats] = useState<{
    count: number
    averageScore: number | null
  }>({ count: 0, averageScore: null })
  const [details, setDetails] = useState<QuizDetails>()
  const [loading, setLoading] = useState(true)
  const [busyAction, setBusyAction] = useState<string | null>(() =>
    hasPendingStartupImport() ? 'import' : null,
  )
  const [persistStatus, setPersistStatus] = useState<PersistStatus>('checking')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [openMenuQuizId, setOpenMenuQuizId] = useState<string | null>(null)
  const [editingTitleQuizId, setEditingTitleQuizId] = useState<string | null>(
    null,
  )
  const [editingTitleValue, setEditingTitleValue] = useState('')
  const [filterNeedsReviewOnly, setFilterNeedsReviewOnly] = useState(false)
  const [shareCodeInput, setShareCodeInput] = useState('')

  async function handleImportByCode(codeToLoad?: string): Promise<void> {
    const targetCode = (codeToLoad ?? shareCodeInput).trim()
    if (!targetCode || isBusy) return
    setBusyAction('code')
    setError(null)
    try {
      const imported = await downloadQuizByShareCode(targetCode)
      setShareCodeInput('')
      await handleQuizImported(imported.id)
      setNotice(`Đã tải bộ đề “${imported.title}” bằng mã ${targetCode.toUpperCase()}.`)
    } catch (cause) {
      setError(getErrorMessage(cause))
    } finally {
      setBusyAction(null)
    }
  }

  useEffect(() => {
    const codeParam = new URLSearchParams(window.location.search).get('code')
    if (!codeParam) return
    const cleanUrl = new URL(window.location.href)
    cleanUrl.searchParams.delete('code')
    window.history.replaceState({}, '', cleanUrl.toString())
    void handleImportByCode(codeParam)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!openMenuQuizId) return
    function handleWindowClick(): void {
      setOpenMenuQuizId(null)
    }
    window.addEventListener('click', handleWindowClick)
    return () => window.removeEventListener('click', handleWindowClick)
  }, [openMenuQuizId])

  async function handleRenameQuiz(quizId: string): Promise<void> {
    const trimmed = editingTitleValue.trim()
    setEditingTitleQuizId(null)
    if (!trimmed) return

    const target = quizzes.find((q) => q.id === quizId)
    if (!target || target.title === trimmed) return

    const updatedAt = Date.now()
    await db.quizzes.update(quizId, { title: trimmed, updatedAt })
    setQuizzes((prev) =>
      prev.map((q) =>
        q.id === quizId ? { ...q, title: trimmed, updatedAt } : q,
      ),
    )
    setNotice(`Đã đổi tên bộ đề thành “${trimmed}”.`)
  }
  const [startupNotice, setStartupNotice] = useState<string | null>(null)
  const [isSharedImport] = useState(() =>
    new URLSearchParams(window.location.search).has('import'),
  )
  const [startupImportLoading, setStartupImportLoading] =
    useState(hasPendingStartupImport)
  const [screen, setScreen] = useState<Screen>('home')
  const [reviewQuizId, setReviewQuizId] = useState<string | null>(null)
  const [configQuiz, setConfigQuiz] = useState<Quiz | null>(null)
  const [sessionMode, setSessionMode] =
    useState<QuizSessionConfig['mode']>('practice')
  const [selectedSections, setSelectedSections] = useState<string[]>([])
  const [sessionTimeLimit, setSessionTimeLimit] = useState('45')
  const [sessionQuestionLimit, setSessionQuestionLimit] = useState('')
  const [shuffleQuestions, setShuffleQuestions] = useState(false)
  const [shuffleOptions, setShuffleOptions] = useState(false)
  const [draftSession, setDraftSession] = useState<DraftSession | null>(() =>
    loadDraftSession(),
  )
  const [showPasteModal, setShowPasteModal] = useState(false)
  const [pasteTitle, setPasteTitle] = useState('')
  const [pasteContent, setPasteContent] = useState('')
  const [runningSession, setRunningSession] = useState<RunningSession | null>(
    null,
  )
  const [completedSession, setCompletedSession] =
    useState<CompletedSession | null>(null)
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null)
  const startupImportTask = useRef<Promise<StartupImportResult> | null>(null)

  useEffect(() => {
    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault()
      setDeferredPrompt(event as BeforeInstallPromptEvent)
    }
    const handleAppInstalled = () => setDeferredPrompt(null)

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt)
    window.addEventListener('appinstalled', handleAppInstalled)
    return () => {
      window.removeEventListener(
        'beforeinstallprompt',
        handleBeforeInstallPrompt,
      )
      window.removeEventListener('appinstalled', handleAppInstalled)
    }
  }, [])

  useEffect(() => {
    const root = document.documentElement
    root.classList.toggle('dark', theme === 'dark')
    root.classList.toggle('light', theme === 'light')
    if (followsSystem) {
      window.localStorage.removeItem('kumoquiz-theme')
    } else {
      window.localStorage.setItem('kumoquiz-theme', theme)
    }

    const systemPreference = window.matchMedia('(prefers-color-scheme: dark)')
    const updateSystemTheme = (event: MediaQueryListEvent) => {
      if (followsSystem) setTheme(event.matches ? 'dark' : 'light')
    }
    systemPreference.addEventListener('change', updateSystemTheme)
    return () => systemPreference.removeEventListener('change', updateSystemTheme)
  }, [followsSystem, theme])

  useEffect(() => {
    if (!startupNotice) return
    const timeoutId = window.setTimeout(() => setStartupNotice(null), 3000)
    return () => window.clearTimeout(timeoutId)
  }, [startupNotice])

  useEffect(() => {
    let active = true

    void requestPersistentStorage()
      .then((granted) => {
        if (active) setPersistStatus(granted ? 'granted' : 'not-granted')
      })
      .catch((cause: unknown) => {
        if (!active) return
        setPersistStatus('error')
        setError(`Không thể yêu cầu lưu trữ lâu dài: ${getErrorMessage(cause)}`)
      })

    const importParam = new URLSearchParams(window.location.search).get('import')
    const hasSharedImport = importParam !== null
    if (hasSharedImport) {
      window.history.replaceState({}, '', window.location.pathname)
    }

    if (!startupImportTask.current) {
      startupImportTask.current = loadStartupQuizzes(
        hasSharedImport,
        importParam ?? '',
      )
    }
    void startupImportTask.current
      .then(async (result) => {
        if (!active) return
        setQuizzes(result.quizzes)
        void db.attempts.toArray().then((allAttempts) => {
          if (!active) return
          const scoredAttempts = allAttempts.filter(
            (attempt): attempt is QuizAttempt & { score: number } =>
              typeof attempt.score === 'number' && Number.isFinite(attempt.score),
          )
          setAttemptStats({
            count: allAttempts.length,
            averageScore:
              scoredAttempts.length > 0
                ? Number(
                    (
                      scoredAttempts.reduce((sum, item) => sum + item.score, 0) /
                      scoredAttempts.length
                    ).toFixed(2),
                  )
                : null,
          })
        })
        if (result.importedQuizId) {
          setDetails(undefined)
          setReviewQuizId(null)
          const activeQuiz = await getQuizById(result.importedQuizId)
          if (!activeQuiz) {
            throw new Error('Bộ đề vừa nhập không còn tồn tại trong IndexedDB.')
          }
          if (!active) return
          beginPreparedSession(activeQuiz.quiz, activeQuiz.media, {
            mode: 'exam',
            shuffleQuestions: false,
            shuffleOptions: false,
            timeLimitMinutes: 45,
          })
          setStartupNotice(result.sharedImportNotice)
        }
        if (result.importedCount > 0) {
          setNotice('Đã nhập thành công bộ đề!')
        }
        if (result.failures.length > 0) setError(result.failures.join(' '))
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(`Không thể khởi chạy nhập bộ đề: ${getErrorMessage(cause)}`)
        }
      })
      .finally(() => {
        if (active) {
          setStartupImportLoading(false)
          setBusyAction(null)
          setLoading(false)
        }
      })

    return () => {
      active = false
    }
  }, [])

  const isBusy = busyAction !== null
  const sections = useMemo(
    () =>
      configQuiz
        ? Array.from(
            new Set(
              configQuiz.questions
                .map((question) => question.section?.trim())
                .filter((section): section is string => Boolean(section)),
            ),
          )
        : [],
    [configQuiz],
  )

  async function refreshQuizzes(): Promise<void> {
    const [allQuizzes, allAttempts] = await Promise.all([
      getAllQuizzes(),
      db.attempts.toArray(),
    ])
    setQuizzes(allQuizzes)
    const scoredAttempts = allAttempts.filter(
      (attempt): attempt is QuizAttempt & { score: number } =>
        typeof attempt.score === 'number' && Number.isFinite(attempt.score),
    )
    setAttemptStats({
      count: allAttempts.length,
      averageScore:
        scoredAttempts.length > 0
          ? Number(
              (
                scoredAttempts.reduce((sum, item) => sum + item.score, 0) /
                scoredAttempts.length
              ).toFixed(2),
            )
          : null,
    })
  }

  async function handleQuizImported(quizId: string): Promise<void> {
    setError(null)
    setNotice(null)
    try {
      await refreshQuizzes()
      setDetails(undefined)
      setReviewQuizId(quizId)
      setScreen('review')
    } catch (cause) {
      setError(
        `Đề đã được lưu nhưng không thể tải lại thư viện: ${getErrorMessage(cause)}`,
      )
    }
  }

  async function runAction(
    actionId: string,
    action: () => Promise<void>,
  ): Promise<void> {
    if (isBusy) return
    setBusyAction(actionId)
    setError(null)
    setNotice(null)
    try {
      await action()
    } catch (cause) {
      setError(getErrorMessage(cause))
    } finally {
      setBusyAction(null)
    }
  }

  function beginPreparedSession(
    sourceQuiz: Quiz,
    mediaAssets: MediaAsset[],
    config: QuizSessionConfig,
    questionsToPrepare: Question[] = sourceQuiz.questions,
  ): void {
    const sessionQuestions = prepareSessionQuestions(questionsToPrepare, config)
    if (sessionQuestions.length === 0) {
      throw new Error('Không có câu hỏi nào phù hợp với cấu hình phiên làm bài.')
    }

    setRunningSession({
      sourceQuiz,
      playerQuiz: { ...sourceQuiz, questions: sessionQuestions },
      mediaAssets,
      playerConfig: {
        ...config,
        shuffleQuestions: false,
        shuffleOptions: false,
        filterSection: undefined,
        onlyQuestionIds: undefined,
      },
      sourceConfig: config,
    })
    setCompletedSession(null)
    setConfigQuiz(null)
    setScreen('playing')
  }

  function openSessionConfig(quiz: Quiz): void {
    setDetails(undefined)
    setError(null)
    setNotice(null)
    setSessionMode('practice')
    setSelectedSections([])
    setSessionTimeLimit('45')
    setSessionQuestionLimit('')
    setShuffleQuestions(false)
    setShuffleOptions(false)
    setConfigQuiz(quiz)
  }

  async function handleResumeDraft(): Promise<void> {
    if (!draftSession) return
    const draft = draftSession
    await runAction('resume-draft', async () => {
      const result = await getQuizById(draft.quizId)
      if (!result) {
        clearDraftSession()
        setDraftSession(null)
        throw new Error('Bộ đề của bài làm đang dở không còn tồn tại.')
      }
      const questionMap = new Map(
        result.quiz.questions.map((question) => [question.id, question]),
      )
      const orderedQuestions = draft.sessionQuestionIds
        .map((id) => questionMap.get(id))
        .filter((question): question is Question => question !== undefined)
      if (orderedQuestions.length === 0) {
        clearDraftSession()
        setDraftSession(null)
        throw new Error('Không thể khôi phục danh sách câu hỏi của bài làm trước.')
      }

      setRunningSession({
        sourceQuiz: result.quiz,
        playerQuiz: { ...result.quiz, questions: orderedQuestions },
        mediaAssets: result.media,
        playerConfig: {
          ...draft.config,
          shuffleQuestions: false,
          shuffleOptions: false,
          filterSection: undefined,
          onlyQuestionIds: undefined,
          questionLimit: undefined,
        },
        sourceConfig: draft.config,
        initialDraft: {
          answers: draft.answers,
          flaggedQuestionIds: draft.flaggedQuestionIds,
          elapsedSeconds: draft.elapsedSeconds,
          startedAt: draft.startedAt,
        },
      })
      setCompletedSession(null)
      setScreen('playing')
    })
  }

  async function handleCreateFromPaste(): Promise<void> {
    const raw = pasteContent.trim()
    if (!raw) {
      setError('Vui lòng dán nội dung văn bản câu hỏi.')
      return
    }
    await runAction('create-paste', async () => {
      const lines = raw.split(/\r?\n/).map((text) => ({
        text,
        html: text
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;'),
        imageIds: [],
      }))
      const { questions, unparsedBlocks } = parseLinesToQuestions(lines)
      const now = Date.now()
      const quiz: Quiz = {
        id: crypto.randomUUID(),
        title: pasteTitle.trim() || 'Đề dán từ văn bản',
        sourceFileName: 'paste-text',
        sourceFileType: 'manual',
        createdAt: now,
        updatedAt: now,
        questions,
        unparsedBlocks,
      }
      await saveQuizWithMedia(quiz, [])
      await refreshQuizzes()
      setShowPasteModal(false)
      setPasteTitle('')
      setPasteContent('')
      setReviewQuizId(quiz.id)
      setScreen('review')
    })
  }

  async function handleViewHistoryAttempt(attempt: QuizAttempt): Promise<void> {
    await runAction(`history-${attempt.id}`, async () => {
      const result = await getQuizById(attempt.quizId)
      if (!result) {
        throw new Error('Bộ đề của lượt làm bài này không còn tồn tại.')
      }
      setCompletedSession({
        quiz: result.quiz,
        mediaAssets: result.media,
        attempt,
        sessionQuestions: result.quiz.questions,
        sourceConfig: {
          mode: attempt.mode,
          shuffleQuestions: false,
          shuffleOptions: false,
        },
      })
      setScreen('result')
    })
  }

  function openQuizReview(quizId: string): void {
    setDetails(undefined)
    setError(null)
    setNotice(null)
    setReviewQuizId(quizId)
    setScreen('review')
  }

  async function handleCreateBlankQuiz(): Promise<void> {
    await runAction('create-blank', async () => {
      const quiz = createBlankQuiz()
      await saveQuizWithMedia(quiz, [])
      await refreshQuizzes()
      setDetails(undefined)
      setReviewQuizId(quiz.id)
      setScreen('review')
    })
  }

  async function handleReviewBack(): Promise<void> {
    await runAction('refresh-quizzes', async () => {
      await refreshQuizzes()
      setReviewQuizId(null)
      setScreen('home')
    })
  }

  async function handleReviewStart(quizId: string): Promise<void> {
    await runAction(`review-start-${quizId}`, async () => {
      const result = await getQuizById(quizId)
      if (!result) throw new Error('Bộ đề không còn tồn tại trong IndexedDB.')
      setReviewQuizId(null)
      setScreen('home')
      openSessionConfig(result.quiz)
    })
  }

  async function handleStartSession(): Promise<void> {
    if (!configQuiz) return

    const requestedQuiz = configQuiz
    await runAction(`start-${requestedQuiz.id}`, async () => {
      let timeLimitMinutes: number | undefined
      if (sessionMode === 'exam' && sessionTimeLimit.trim() !== '') {
        timeLimitMinutes = Number(sessionTimeLimit)
        if (!Number.isFinite(timeLimitMinutes) || timeLimitMinutes <= 0) {
          throw new Error('Thời gian làm bài phải lớn hơn 0 phút.')
        }
      }

      let questionLimit: number | undefined
      if (sessionQuestionLimit.trim() !== '') {
        questionLimit = Number(sessionQuestionLimit)
        if (!Number.isFinite(questionLimit) || questionLimit <= 0) {
          throw new Error('Số lượng câu hỏi phải lớn hơn 0.')
        }
      }

      const result = await getQuizById(requestedQuiz.id)
      if (!result) throw new Error('Bộ đề không còn tồn tại trong IndexedDB.')

      const config: QuizSessionConfig = {
        mode: sessionMode,
        shuffleQuestions,
        shuffleOptions,
        ...(selectedSections.length > 0
          ? { filterSections: selectedSections }
          : {}),
        ...(timeLimitMinutes === undefined ? {} : { timeLimitMinutes }),
        ...(questionLimit === undefined ? {} : { questionLimit }),
      }
      beginPreparedSession(result.quiz, result.media, config)
    })
  }

  function handlePlayerFinish(
    attempt: QuizAttempt,
    sessionQuestions: Question[],
  ): void {
    if (!runningSession) return
    setCompletedSession({
      quiz: runningSession.sourceQuiz,
      mediaAssets: runningSession.mediaAssets,
      attempt,
      sessionQuestions,
      sourceConfig: runningSession.sourceConfig,
    })
    setDraftSession(null)
    setRunningSession(null)
    setScreen('result')
  }

  async function handleRetryWrong(questionIds: string[]): Promise<void> {
    if (!completedSession) return
    const completed = completedSession
    await runAction('retry-wrong', async () => {
      const requestedIds = new Set(questionIds)
      const questionsToRetry = completed.sessionQuestions.filter((question) =>
        requestedIds.has(question.id),
      )
      beginPreparedSession(
        completed.quiz,
        completed.mediaAssets,
        {
          mode: 'practice',
          shuffleQuestions: false,
          shuffleOptions: false,
          onlyQuestionIds: questionIds,
        },
        questionsToRetry,
      )
    })
  }

  async function handleRetryAll(): Promise<void> {
    if (!completedSession) return
    const completed = completedSession
    await runAction('retry-all', async () => {
      beginPreparedSession(completed.quiz, completed.mediaAssets, {
        ...completed.sourceConfig,
        mode: 'practice',
        filterSection: undefined,
        onlyQuestionIds: undefined,
        timeLimitMinutes: undefined,
      })
    })
  }

  async function handleSeedQuiz(): Promise<void> {
    const sampleImage: MediaAsset = {
      id: 'mock-geometry-triangle',
      quizId: MOCK_QUIZ.id,
      blob: new Blob(
        [
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><rect width="320" height="180" rx="16" fill="#f7f6f2"/><path d="M75 145 160 30l85 115Z" fill="none" stroke="#0f766e" stroke-width="5"/><text x="146" y="165" fill="#27272a" font-size="16">Tam giác</text></svg>',
        ],
        { type: 'image/svg+xml' },
      ),
      mimeType: 'image/svg+xml',
      width: 320,
      height: 180,
    }

    await runAction('seed', async () => {
      await saveQuizWithMedia(MOCK_QUIZ, [sampleImage])
      await refreshQuizzes()
      setNotice('Đã lưu bộ đề mẫu và ảnh minh họa vào IndexedDB.')
    })
  }

  async function handleImport(file: File): Promise<void> {
    await runAction('import', async () => {
      const importedQuiz = await importQuizFromZip(file)
      await refreshQuizzes()
      setNotice(`Đã nhập bộ đề “${importedQuiz.title}”.`)
    })
  }

  async function handleFileChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ): Promise<void> {
    const input = event.currentTarget
    const file = input.files?.[0]
    if (!file) return

    await handleImport(file)
    input.value = ''
  }

  async function handleExport(quiz: Quiz): Promise<void> {
    await runAction(`export-${quiz.id}`, async () => {
      await exportQuizToZip(quiz.id)
      setNotice(`Đã xuất “${quiz.title}” thành file ZIP.`)
    })
  }

  async function handleDelete(quiz: Quiz): Promise<void> {
    await runAction(`delete-${quiz.id}`, async () => {
      await deleteQuizCascade(quiz.id)
      if (details?.quiz.id === quiz.id) setDetails(undefined)
      await refreshQuizzes()
      setNotice(`Đã xóa “${quiz.title}” cùng ảnh và lịch sử làm bài.`)
    })
  }

  async function handleShowDetails(quiz: Quiz): Promise<void> {
    if (details?.quiz.id === quiz.id) {
      setDetails(undefined)
      return
    }

    await runAction(`details-${quiz.id}`, async () => {
      const result = await getQuizById(quiz.id)
      if (!result) throw new Error('Bộ đề không còn tồn tại trong IndexedDB.')
      setDetails(result)
    })
  }

  const persistLabel = {
    checking: 'Đang kiểm tra lưu trữ',
    granted: 'Lưu trữ được bảo vệ',
    'not-granted': 'Lưu trữ theo mặc định trình duyệt',
    error: 'Không thể xác nhận lưu trữ',
  }[persistStatus]

  function toggleTheme(): void {
    setFollowsSystem(false)
    setTheme((currentTheme) => (currentTheme === 'light' ? 'dark' : 'light'))
  }

  async function installApp(): Promise<void> {
    if (!deferredPrompt) return

    try {
      await deferredPrompt.prompt()
      await deferredPrompt.userChoice
    } catch (cause) {
      setError(`Không thể mở hộp thoại cài đặt: ${getErrorMessage(cause)}`)
    } finally {
      setDeferredPrompt(null)
    }
  }

  const needsReviewCount = useMemo(
    () =>
      quizzes.reduce(
        (total, quiz) =>
          total +
          quiz.questions.filter(
            (question) =>
              question.correctOptionId === null ||
              question.parseWarnings.length > 0,
          ).length,
        0,
      ),
    [quizzes],
  )

  const themeControl = (
    <ThemeToggleButton theme={theme} onToggle={toggleTheme} />
  )

  if (screen === 'review' && reviewQuizId) {
    return (
      <div className="min-h-screen bg-app-bg">
        <Suspense
          fallback={
            <p className="mx-auto mt-8 max-w-5xl px-4 text-sm text-muted">
              Đang mở màn hình kiểm duyệt...
            </p>
          }
        >
          {startupNotice && (
            <p
              className="mx-auto mt-4 max-w-5xl rounded-2xl border border-accent/30 bg-accent/10 px-4 py-3 text-sm text-ink"
              role="status"
            >
              {startupNotice}
            </p>
          )}
          <QuizReviewPage
            key={reviewQuizId}
            quizId={reviewQuizId}
            themeControl={themeControl}
            onBackToHome={() => void handleReviewBack()}
            onStartQuiz={(quizId) => void handleReviewStart(quizId)}
          />
        </Suspense>
      </div>
    )
  }

  if (screen === 'playing' && runningSession) {
    return (
      <div className="min-h-screen bg-app-bg">
        {error && (
          <p
            className="mx-auto mt-3 max-w-3xl rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
            role="alert"
          >
            {error}
          </p>
        )}
        {startupNotice && (
          <p
            className="mx-auto mt-3 max-w-3xl rounded-2xl border border-accent/30 bg-accent/10 px-4 py-3 text-sm text-ink"
            role="status"
          >
            {startupNotice}
          </p>
        )}
        <QuizPlayerPage
          quiz={runningSession.playerQuiz}
          mediaAssets={runningSession.mediaAssets}
          config={runningSession.playerConfig}
          initialDraft={runningSession.initialDraft}
          themeControl={themeControl}
          onFinish={handlePlayerFinish}
          onExit={() => {
            setDraftSession(loadDraftSession())
            setRunningSession(null)
            setCompletedSession(null)
            setReviewQuizId(null)
            setScreen('home')
          }}
        />
      </div>
    )
  }

  if (screen === 'result' && completedSession) {
    return (
      <div className="min-h-screen bg-app-bg">
        {error && (
          <p
            className="mx-auto mt-3 max-w-5xl rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
            role="alert"
          >
            {error}
          </p>
        )}
        <QuizResultPage
          quiz={completedSession.quiz}
          mediaAssets={completedSession.mediaAssets}
          attempt={completedSession.attempt}
          sessionQuestions={completedSession.sessionQuestions}
          themeControl={themeControl}
          onRetryWrong={(questionIds) => void handleRetryWrong(questionIds)}
          onRetryAll={() => void handleRetryAll()}
          onBackToHome={() => {
            setCompletedSession(null)
            setReviewQuizId(null)
            setScreen('home')
          }}
        />
      </div>
    )
  }

  if (screen === 'history') {
    return (
      <div className="min-h-screen bg-app-bg">
        <Suspense
          fallback={
            <p className="mx-auto mt-8 max-w-5xl px-4 text-sm text-muted">
              Đang tải lịch sử làm bài...
            </p>
          }
        >
          <QuizHistoryPage
            themeControl={themeControl}
            onViewAttempt={(attempt) => void handleViewHistoryAttempt(attempt)}
            onBackToHome={() => {
              void refreshQuizzes()
              setScreen('home')
            }}
          />
        </Suspense>
      </div>
    )
  }

  if (screen === 'catalog') {
    return (
      <div className="min-h-screen bg-app-bg">
        <Suspense
          fallback={
            <p className="mx-auto mt-8 max-w-5xl px-4 text-sm text-muted">
              Đang tải kho đề...
            </p>
          }
        >
          <QuizCatalogPage
            themeControl={themeControl}
            onQuizInstalled={refreshQuizzes}
            onBackToHome={() => {
              void refreshQuizzes()
              setScreen('home')
            }}
          />
        </Suspense>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-app-bg text-ink transition-colors duration-300">
      <div className="mx-auto flex max-w-7xl flex-col lg:flex-row">
        <aside className="w-full shrink-0 border-b border-line bg-surface p-5 lg:sticky lg:top-0 lg:h-screen lg:w-64 lg:border-b-0 lg:border-r">
          <div className="flex items-center justify-between lg:justify-start lg:gap-3">
            <div className="flex items-center gap-3">
              <img
                src={`${import.meta.env.BASE_URL}app-icon.jpg`}
                alt="KumoQuiz"
                className="size-12 rounded-xl object-cover shadow-xs"
              />
              <div>
                <p className="text-sm font-bold tracking-tight">KumoQuiz</p>
                <p className="text-[11px] text-muted">Learning Dashboard</p>
              </div>
            </div>
            <div className="lg:hidden">{themeControl}</div>
          </div>

          <nav className="mt-5 flex gap-2 overflow-x-auto pb-1 lg:mt-6 lg:flex-col lg:gap-1 lg:overflow-visible lg:pb-0">
            <a
              href="#library-section"
              className="flex shrink-0 items-center gap-2.5 rounded-xl bg-[#E0F2FE] px-3 py-2.5 text-xs font-semibold text-[#0369A1] dark:bg-sky-950/60 dark:text-sky-300"
            >
              <LayoutGrid size={16} aria-hidden="true" />
              Tổng quan & Thư viện
            </a>
            <button
              type="button"
              onClick={() => setScreen('history')}
              className="flex shrink-0 items-center justify-between gap-2.5 rounded-xl bg-[#F5F8FA] px-3 py-2.5 text-left text-xs font-medium text-muted transition hover:text-ink dark:bg-app-bg"
            >
              <span className="inline-flex items-center gap-2.5">
                <History size={16} aria-hidden="true" />
                Lịch sử làm bài
              </span>
              <span className="rounded-full bg-app-bg px-2 py-0.5 text-[11px]">
                {attemptStats.count}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setScreen('catalog')}
              className="flex shrink-0 items-center gap-2.5 rounded-xl bg-[#F5F8FA] px-3 py-2.5 text-left text-xs font-medium text-muted transition hover:text-ink dark:bg-app-bg"
            >
              <Share2 size={16} aria-hidden="true" />
              Kho đề cộng đồng
            </button>
          </nav>

          <div className="mt-6 hidden rounded-2xl border border-line bg-app-bg p-4 lg:block">
            <p className="text-xs font-semibold text-ink">Tạo / Tải đề mới</p>
            <p className="mt-1 text-[11px] leading-5 text-muted">
              Hỗ trợ .DOCX, .PDF 1–2 cột, .ZIP hoặc tạo đề trống.
            </p>
            <button
              type="button"
              onClick={() => {
                setPasteTitle('')
                setPasteContent('')
                setShowPasteModal(true)
              }}
              className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl bg-accent py-2 text-xs font-semibold text-white transition hover:opacity-90 dark:text-[#111827]"
            >
              <Plus size={14} aria-hidden="true" />
              Tạo / Tải đề mới
            </button>
          </div>
        </aside>

        <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {startupImportLoading && (
            <div
              className="mb-6 flex items-center gap-3 rounded-2xl border border-accent/40 bg-accent/10 px-4 py-4 font-semibold text-ink shadow-sm"
              role="status"
            >
              <LoaderCircle className="shrink-0 animate-spin text-accent" size={20} />
              {isSharedImport
                ? 'Đang tải bộ đề được chia sẻ...'
                : 'Đang tải bộ đề công khai...'}
            </div>
          )}

          {draftSession && (
            <div
              className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-accent/40 bg-accent/10 px-4 py-3.5 text-sm shadow-xs"
              role="status"
            >
              <div>
                <p className="font-semibold text-ink">
                  Bạn có bài làm đang dở: {draftSession.quizTitle}
                </p>
                <p className="text-xs text-muted">
                  Đã trả lời {Object.keys(draftSession.answers).length}/
                  {draftSession.sessionQuestionIds.length} câu
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void handleResumeDraft()}
                  className="rounded-xl bg-accent px-3.5 py-2 text-xs font-semibold text-white transition hover:opacity-90"
                >
                  Làm tiếp
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearDraftSession()
                    setDraftSession(null)
                  }}
                  className="rounded-xl border border-line bg-surface px-3 py-2 text-xs font-medium text-muted transition hover:text-ink"
                >
                  Bỏ qua
                </button>
              </div>
            </div>
          )}

          <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="font-display text-2xl font-bold tracking-tight text-ink">
                Xin chào, sẵn sàng ôn tập chưa?
              </h1>
              <p className="mt-1 text-sm text-muted">
                Dữ liệu được lưu cục bộ an toàn trong IndexedDB của trình duyệt.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleSeedQuiz()}
                disabled={isBusy}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-line bg-surface px-3 py-2 text-xs font-medium text-muted transition hover:border-accent/50 hover:text-accent disabled:cursor-not-allowed disabled:opacity-60"
              >
                {busyAction === 'seed' ? (
                  <LoaderCircle className="animate-spin" size={14} />
                ) : (
                  <BookOpen size={14} aria-hidden="true" />
                )}
                Dùng thử bộ đề mẫu
              </button>
              {deferredPrompt && (
                <button
                  type="button"
                  onClick={() => void installApp()}
                  className="inline-flex items-center gap-2 whitespace-nowrap rounded-xl border border-accent/30 bg-accent/10 px-3 py-2 text-sm font-medium text-accent transition hover:border-accent/50 hover:bg-accent/15"
                >
                  <Download size={15} aria-hidden="true" />
                  Cài đặt ra Desktop
                </button>
              )}
              <span className="hidden items-center gap-2 rounded-full border border-line bg-surface px-3 py-2 text-xs text-muted sm:inline-flex">
                <Database size={14} aria-hidden="true" />
                {persistLabel}
              </span>
              <div className="hidden lg:block">{themeControl}</div>
            </div>
          </header>

          <section
            aria-label="Thống kê học tập"
            className="mb-5 grid gap-4 sm:grid-cols-3"
          >
            <div className="rounded-2xl border border-line bg-surface p-5 shadow-xs">
              <p className="text-xs font-medium text-muted">Bộ đề đã lưu</p>
              <p className="font-display mt-2 text-3xl font-bold text-ink">
                {quizzes.length}
              </p>
              <p className="mt-1 text-xs text-muted">Lưu trữ offline</p>
            </div>
            <div className="rounded-2xl border border-line bg-surface p-5 shadow-xs">
              <p className="text-xs font-medium text-muted">Điểm trung bình</p>
              <p className="font-display mt-2 text-3xl font-bold text-accent">
                {attemptStats.averageScore !== null
                  ? attemptStats.averageScore.toFixed(2)
                  : '—'}
                {attemptStats.averageScore !== null && (
                  <span className="text-sm font-normal text-muted"> / 10</span>
                )}
              </p>
              <p className="mt-1 text-xs text-muted">
                Qua {attemptStats.count} lượt làm bài
              </p>
            </div>
            <div
              className={`flex items-center justify-between gap-3 rounded-2xl border p-5 shadow-xs ${
                needsReviewCount > 0
                  ? 'border-[#FDE68A] bg-[#FFFBEB]/60 dark:border-amber-700/60 dark:bg-amber-950/20'
                  : 'border-line bg-surface'
              }`}
            >
              <div>
                <p className="text-xs font-medium text-muted">Cần kiểm duyệt</p>
                <p className="font-display mt-2 text-3xl font-bold text-ink">
                  {needsReviewCount}{' '}
                  <span className="text-sm font-normal text-muted">câu</span>
                </p>
                <p className="mt-1 text-xs text-muted">
                  Thiếu đáp án hoặc có cảnh báo
                </p>
              </div>
              {needsReviewCount > 0 && (
                <button
                  type="button"
                  onClick={() => setFilterNeedsReviewOnly((prev) => !prev)}
                  className={`shrink-0 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                    filterNeedsReviewOnly
                      ? 'border-[#B45309] bg-[#B45309] text-white'
                      : 'border-[#FDE68A] bg-surface text-[#B45309] hover:bg-[#FFFBEB] dark:border-amber-700 dark:text-amber-300'
                  }`}
                >
                  {filterNeedsReviewOnly ? 'Hiện tất cả' : 'Rà soát ngay'}
                </button>
              )}
            </div>
          </section>

          <div
            id="dropzone-section"
            className="mb-6 flex min-h-[76px] flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-dashed border-[#BAE6FD] bg-surface px-4 py-3 shadow-xs dark:border-sky-500/40"
          >
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#E0F2FE] text-[#0284C7] dark:bg-sky-950 dark:text-sky-300">
                <UploadCloud size={20} aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-ink">
                  Kéo thả file .DOCX, .PDF (1–2 cột) vào đây để tách câu hỏi tự động
                </p>
                <p className="text-xs text-muted">
                  Hoặc thả file vào bất kỳ đâu trên cửa sổ
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Suspense fallback={null}>
                <div className="hidden">
                  <FileDropzone
                    onQuizImported={(quizId) => void handleQuizImported(quizId)}
                  />
                </div>
              </Suspense>
              <label className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl bg-accent px-3 py-2 text-xs font-semibold text-white transition hover:opacity-90 dark:text-[#111827]">
                <FileUp size={14} aria-hidden="true" />
                Chọn từ máy
                <input
                  type="file"
                  accept=".docx,.pdf,.zip"
                  disabled={isBusy}
                  onChange={(event) => {
                    const file = event.target.files?.[0]
                    if (file && file.name.toLowerCase().endsWith('.zip')) {
                      void handleFileChange(event)
                    } else if (file) {
                      const input = document.querySelector<HTMLInputElement>(
                        '#dropzone-section input[type="file"][accept*="docx"]',
                      )
                      if (input) {
                        const dt = new DataTransfer()
                        dt.items.add(file)
                        input.files = dt.files
                        input.dispatchEvent(new Event('change', { bubbles: true }))
                      }
                    }
                    event.target.value = ''
                  }}
                  className="sr-only"
                />
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl border border-line px-3 py-2 text-xs font-medium text-ink transition hover:border-accent hover:text-accent has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60">
                {busyAction === 'import' ? (
                  <LoaderCircle className="animate-spin" size={14} />
                ) : (
                  <FileUp size={14} aria-hidden="true" />
                )}
                Nhập .ZIP
                <input
                  type="file"
                  accept=".zip"
                  disabled={isBusy}
                  onChange={(event) => void handleFileChange(event)}
                  className="sr-only"
                />
              </label>
              <button
                type="button"
                onClick={() => {
                  setPasteTitle('')
                  setPasteContent('')
                  setShowPasteModal(true)
                }}
                disabled={isBusy}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-line px-3 py-2 text-xs font-medium text-ink transition hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-60"
              >
                <ClipboardPaste size={14} aria-hidden="true" />
                Dán văn bản
              </button>
              <button
                type="button"
                onClick={() => void handleCreateBlankQuiz()}
                disabled={isBusy}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-line px-3 py-2 text-xs font-medium text-ink transition hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-60"
              >
                {busyAction === 'create-blank' ? (
                  <LoaderCircle className="animate-spin" size={14} />
                ) : (
                  <Plus size={14} aria-hidden="true" />
                )}
                Tạo đề trống
              </button>
            </div>
          </div>

          {error && (
            <div
              className="mb-4 rounded-2xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C] dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
              role="alert"
            >
              {error}
            </div>
          )}

          <GlobalDragOverlay
            enabled={screen === 'home' && !isBusy}
            onFileDrop={(file) => {
              if (file.name.toLowerCase().endsWith('.zip')) {
                void importQuizFromZip(file).then(async (imported) => {
                  await handleQuizImported(imported.id)
                  setNotice(`Đã nhập bộ đề “${imported.title}”.`)
                })
              } else {
                const input = document.querySelector<HTMLInputElement>(
                  '#dropzone-section input[type="file"][accept*="docx"]',
                )
                if (input) {
                  const dt = new DataTransfer()
                  dt.items.add(file)
                  input.files = dt.files
                  input.dispatchEvent(new Event('change', { bubbles: true }))
                }
              }
            }}
          />

          <FloatingToast message={notice} onClose={() => setNotice(null)} />

          <section id="library-section" aria-label="Danh sách bộ đề">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-bold">
                Thư viện đề của bạn ({quizzes.length})
              </h2>
              <form
                onSubmit={(event) => {
                  event.preventDefault()
                  void handleImportByCode()
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  value={shareCodeInput}
                  onChange={(event) => setShareCodeInput(event.target.value)}
                  placeholder="Nhập mã đề (vd: LUAT01)"
                  disabled={isBusy}
                  className="w-44 rounded-xl border border-line bg-surface px-3 py-1.5 text-xs font-medium uppercase placeholder:normal-case outline-none transition focus:border-accent"
                />
                <button
                  type="submit"
                  disabled={isBusy || !shareCodeInput.trim()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-3 py-1.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
                >
                  {busyAction === 'code' ? (
                    <LoaderCircle className="animate-spin" size={13} />
                  ) : (
                    <Download size={13} aria-hidden="true" />
                  )}
                  Tải đề
                </button>
              </form>
            </div>
            {loading ? (
              <div className="flex items-center justify-center gap-2 rounded-3xl border border-line bg-surface p-10 text-sm text-muted">
                <LoaderCircle className="animate-spin" size={18} />
                Đang tải dữ liệu...
              </div>
            ) : quizzes.length === 0 ? (
              <div className="rounded-3xl border border-dashed border-line bg-surface/70 px-5 py-12 text-center">
                <BookOpen className="mx-auto text-muted" size={28} aria-hidden="true" />
                <h3 className="mt-3 font-semibold">Chưa có bộ đề nào</h3>
                <p className="mt-1 text-sm text-muted">
                  Nạp bộ đề mẫu hoặc nhập một bản sao lưu ZIP để bắt đầu.
                </p>
              </div>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {quizzes
                  .filter((quiz) =>
                    filterNeedsReviewOnly
                      ? quiz.questions.some((q) => q.correctOptionId === null)
                      : true,
                  )
                  .map((quiz) => {
                    const unansweredCount = quiz.questions.filter(
                      (question) => question.correctOptionId === null,
                    ).length
                    const hasDraft = draftSession?.quizId === quiz.id
                    const answeredInDraft = hasDraft
                      ? Object.keys(draftSession.answers).length
                      : 0
                    const totalQuestions = quiz.questions.length
                    const progressPercent =
                      totalQuestions > 0
                        ? Math.min(
                            100,
                            Math.round((answeredInDraft / totalQuestions) * 100),
                          )
                        : 0
                    const displayTitle = formatDisplayTitle(quiz.title)
                    const isEditingTitle = editingTitleQuizId === quiz.id
                    const isMenuOpen = openMenuQuizId === quiz.id

                    return (
                      <article
                        key={quiz.id}
                        className="relative flex flex-col justify-between gap-4 rounded-2xl border border-line bg-surface p-5 shadow-xs transition hover:border-accent/40"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded-md bg-[#E0F2FE] px-2 py-0.5 text-[11px] font-semibold uppercase text-[#0369A1] dark:bg-sky-950 dark:text-sky-300">
                                {quiz.sourceFileType}
                              </span>
                              {unansweredCount > 0 ? (
                                <span className="whitespace-nowrap rounded-full border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-0.5 text-xs font-medium text-[#B45309] dark:border-amber-800/60 dark:bg-amber-950/60 dark:text-amber-200">
                                  Thiếu {unansweredCount} đáp án
                                </span>
                              ) : (
                                <span className="whitespace-nowrap rounded-full border border-[#BBF7D0] bg-[#F0FDF4] px-2.5 py-0.5 text-xs font-medium text-[#15803D] dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-200">
                                  Đủ đáp án
                                </span>
                              )}
                            </div>

                            <div
                              className="relative"
                              onClick={(event) => event.stopPropagation()}
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  setOpenMenuQuizId(isMenuOpen ? null : quiz.id)
                                }
                                aria-label={`Thao tác khác cho ${displayTitle}`}
                                aria-expanded={isMenuOpen}
                                className="rounded-lg p-1.5 text-muted transition hover:bg-app-bg hover:text-ink"
                              >
                                <MoreVertical size={16} aria-hidden="true" />
                              </button>
                              {isMenuOpen && (
                                <div className="absolute right-0 top-full z-20 mt-1 w-48 rounded-xl border border-line bg-surface p-1.5 shadow-lg">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenMenuQuizId(null)
                                      void handleExport(quiz)
                                    }}
                                    disabled={isBusy}
                                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-ink transition hover:bg-app-bg disabled:opacity-50"
                                  >
                                    <Download size={14} aria-hidden="true" />
                                    Tải xuống (.ZIP)
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenMenuQuizId(null)
                                      void handleShowDetails(quiz)
                                    }}
                                    disabled={isBusy}
                                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-ink transition hover:bg-app-bg disabled:opacity-50"
                                  >
                                    <Eye size={14} aria-hidden="true" />
                                    Xem tài liệu gốc
                                  </button>
                                  <div className="my-1 border-t border-line" />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenMenuQuizId(null)
                                      void handleDelete(quiz)
                                    }}
                                    disabled={isBusy}
                                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-[#B91C1C] transition hover:bg-[#FEF2F2] disabled:opacity-50 dark:text-red-300 dark:hover:bg-red-950/30"
                                  >
                                    <Trash2 size={14} aria-hidden="true" />
                                    Xóa bộ đề
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>

                          {isEditingTitle ? (
                            <input
                              type="text"
                              value={editingTitleValue}
                              autoFocus
                              onChange={(event) =>
                                setEditingTitleValue(event.target.value)
                              }
                              onBlur={() => void handleRenameQuiz(quiz.id)}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                  void handleRenameQuiz(quiz.id)
                                } else if (event.key === 'Escape') {
                                  setEditingTitleQuizId(null)
                                }
                              }}
                              className="mt-2.5 w-full rounded-lg border border-accent bg-app-bg px-2.5 py-1 text-base font-bold text-ink outline-none"
                            />
                          ) : (
                            <div className="group mt-2.5 flex items-start gap-1.5">
                              <h3
                                onDoubleClick={() => {
                                  setEditingTitleQuizId(quiz.id)
                                  setEditingTitleValue(quiz.title)
                                }}
                                title="Nhấp đúp hoặc bấm biểu tượng bút để đổi tên"
                                className="line-clamp-2 flex-1 text-base font-bold leading-[1.45] text-ink"
                              >
                                {displayTitle}
                              </h3>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingTitleQuizId(quiz.id)
                                  setEditingTitleValue(quiz.title)
                                }}
                                aria-label={`Đổi tên ${displayTitle}`}
                                className="mt-0.5 shrink-0 rounded-md p-1 text-muted opacity-0 transition hover:bg-app-bg hover:text-accent group-hover:opacity-100 focus:opacity-100"
                              >
                                <Pencil size={13} aria-hidden="true" />
                              </button>
                            </div>
                          )}

                          <p className="mt-1 text-xs text-muted">
                            {totalQuestions} câu hỏi · Cập nhật{' '}
                            {formatUpdatedAt(quiz.updatedAt)}
                          </p>
                        </div>

                        <div className="space-y-3">
                          <div>
                            <div className="mb-1 flex items-center justify-between text-[11px] text-muted">
                              <span>
                                Tiến độ ôn tập: {answeredInDraft} /{' '}
                                {totalQuestions} câu
                              </span>
                              {hasDraft && (
                                <span className="font-semibold text-[#D97706] dark:text-amber-400">
                                  {progressPercent}%
                                </span>
                              )}
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-app-bg">
                              <div
                                className="h-full rounded-full bg-[#0284C7] transition-all dark:bg-sky-400"
                                style={{ width: `${progressPercent}%` }}
                              />
                            </div>
                          </div>

                          <div className="flex items-center gap-2 border-t border-line pt-3.5">
                            <button
                              type="button"
                              onClick={() => openSessionConfig(quiz)}
                              disabled={isBusy}
                              className="inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#0284C7] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#0369A1] disabled:opacity-50 dark:bg-sky-500 dark:text-[#0F172A] dark:hover:bg-sky-400"
                            >
                              <Play size={14} aria-hidden="true" />
                              {hasDraft
                                ? 'Tiếp tục ôn tập'
                                : 'Bắt đầu làm bài'}
                            </button>
                            <button
                              type="button"
                              onClick={() => openQuizReview(quiz.id)}
                              disabled={isBusy}
                              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border px-3.5 py-2 text-xs font-medium transition disabled:opacity-50 ${
                                unansweredCount > 0
                                  ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#B45309] hover:bg-amber-100/70 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200'
                                  : 'border-[#E6E4DD] bg-[#F7F6F2] text-ink hover:border-accent hover:text-accent dark:border-line dark:bg-app-bg'
                              }`}
                            >
                              <Check size={14} aria-hidden="true" />
                              Kiểm duyệt
                            </button>
                          </div>
                        </div>
                      </article>
                    )
                  })}
              </div>
            )}
          </section>
        </main>
      </div>

      {details && (
        <QuizDetailPanel details={details} onClose={() => setDetails(undefined)} />
      )}

      {configQuiz && (
        <div
          className="fixed inset-0 z-30 flex items-center justify-center bg-black/40 p-4"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !isBusy) {
              setConfigQuiz(null)
            }
          }}
        >
          <section
            aria-labelledby="session-config-title"
            aria-modal="true"
            className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-3xl border border-line bg-surface p-6 text-ink shadow-2xl sm:p-8"
            role="dialog"
          >
            <div className="mb-6 flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-muted">Chuẩn bị phiên</p>
                <h2
                  id="session-config-title"
                  className="mt-1 text-xl font-semibold"
                >
                  {configQuiz.title}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setConfigQuiz(null)}
                disabled={isBusy}
                aria-label="Đóng cấu hình phiên"
                className="rounded-xl p-2 text-muted transition hover:bg-app-bg hover:text-ink disabled:opacity-50"
              >
                <X size={20} aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-5">
              <fieldset>
                <legend className="mb-2 text-sm font-semibold">Chế độ làm bài</legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  <label
                    className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-4 transition ${
                      sessionMode === 'practice'
                        ? 'border-accent bg-accent/5'
                        : 'border-line hover:border-accent/50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="quiz-mode"
                      value="practice"
                      checked={sessionMode === 'practice'}
                      onChange={() => setSessionMode('practice')}
                      className="mt-1 accent-[var(--accent)]"
                    />
                    <span>
                      <span className="block text-sm font-medium">
                        Luyện tập (Xem đáp án ngay)
                      </span>
                      <span className="mt-1 block text-xs text-muted">
                        Nhận phản hồi ngay sau mỗi lựa chọn.
                      </span>
                    </span>
                  </label>
                  <label
                    className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-4 transition ${
                      sessionMode === 'exam'
                        ? 'border-accent bg-accent/5'
                        : 'border-line hover:border-accent/50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="quiz-mode"
                      value="exam"
                      checked={sessionMode === 'exam'}
                      onChange={() => setSessionMode('exam')}
                      className="mt-1 accent-[var(--accent)]"
                    />
                    <span>
                      <span className="block text-sm font-medium">
                        Thi thử (Tính giờ, nộp mới chấm)
                      </span>
                      <span className="mt-1 block text-xs text-muted">
                        Có thể đổi lựa chọn trước khi nộp bài.
                      </span>
                    </span>
                  </label>
                </div>
              </fieldset>

              {sessionMode === 'exam' && (
                <label className="block">
                  <span className="mb-2 flex items-center gap-2 text-sm font-semibold">
                    <Clock3 size={16} aria-hidden="true" />
                    Thời gian làm bài (phút)
                  </span>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={sessionTimeLimit}
                    onChange={(event) => setSessionTimeLimit(event.target.value)}
                    placeholder="Để trống nếu không giới hạn"
                    className="w-full rounded-xl border border-line bg-app-bg px-3 py-2.5 text-sm outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/20"
                  />
                  <span className="mt-1 block text-xs text-muted">
                    Để trống nếu không giới hạn thời gian.
                  </span>
                </label>
              )}

              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold">
                    Phạm vi câu hỏi
                  </span>
                  {sections.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedSections((prev) =>
                          prev.length === sections.length ? [] : [...sections],
                        )
                      }
                      className="text-xs font-medium text-accent hover:underline"
                    >
                      {selectedSections.length === sections.length
                        ? 'Bỏ chọn tất cả'
                        : 'Chọn tất cả'}
                    </button>
                  )}
                </div>
                {sections.length === 0 ? (
                  <p className="rounded-xl border border-line bg-app-bg px-3 py-2.5 text-sm text-muted">
                    Toàn bộ đề (không phân phần)
                  </p>
                ) : (
                  <div className="max-h-40 space-y-1.5 overflow-y-auto rounded-xl border border-line bg-app-bg p-3">
                    {sections.map((section) => {
                      const checked = selectedSections.includes(section)
                      return (
                        <label
                          key={section}
                          className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1 text-sm transition hover:bg-surface"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedSections((prev) =>
                                checked
                                  ? prev.filter((item) => item !== section)
                                  : [...prev, section],
                              )
                            }
                            className="size-4 accent-[var(--accent)]"
                          />
                          <span className="truncate">{section}</span>
                        </label>
                      )
                    })}
                    {selectedSections.length === 0 && (
                      <p className="px-2 pt-1 text-xs text-muted">
                        Không đánh dấu mục nào = làm toàn bộ đề
                      </p>
                    )}
                  </div>
                )}
              </div>

              <label className="block">
                <span className="mb-2 block text-sm font-semibold">
                  Số lượng câu muốn làm
                </span>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={sessionQuestionLimit}
                  onChange={(event) => setSessionQuestionLimit(event.target.value)}
                  placeholder={`Để trống nếu làm toàn bộ (${configQuiz.questions.length} câu)`}
                  className="w-full rounded-xl border border-line bg-app-bg px-3 py-2.5 text-sm outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/20"
                />
              </label>

              <fieldset className="space-y-3">
                <legend className="mb-2 text-sm font-semibold">
                  Tùy chọn xáo trộn
                </legend>
                <label className="flex cursor-pointer items-center gap-3 text-sm">
                  <input
                    type="checkbox"
                    checked={shuffleQuestions}
                    onChange={(event) =>
                      setShuffleQuestions(event.target.checked)
                    }
                    className="size-4 accent-[var(--accent)]"
                  />
                  <Shuffle size={16} className="text-muted" aria-hidden="true" />
                  Đảo thứ tự câu hỏi
                </label>
                <label className="flex cursor-pointer items-center gap-3 text-sm">
                  <input
                    type="checkbox"
                    checked={shuffleOptions}
                    onChange={(event) => setShuffleOptions(event.target.checked)}
                    className="size-4 accent-[var(--accent)]"
                  />
                  <Shuffle size={16} className="text-muted" aria-hidden="true" />
                  Đảo thứ tự đáp án
                </label>
              </fieldset>
            </div>

            {error && (
              <p
                className="mt-5 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
                role="alert"
              >
                {error}
              </p>
            )}

            <div className="mt-7 flex justify-end gap-2 border-t border-line pt-5">
              <button
                type="button"
                onClick={() => setConfigQuiz(null)}
                disabled={isBusy}
                className="rounded-xl border border-line px-4 py-2.5 text-sm font-medium transition hover:border-accent disabled:opacity-50"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => void handleStartSession()}
                disabled={isBusy}
                className="inline-flex items-center gap-2 rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {busyAction?.startsWith('start-') ? (
                  <LoaderCircle className="animate-spin" size={16} />
                ) : (
                  <Play size={16} aria-hidden="true" />
                )}
                Bắt đầu làm bài
              </button>
            </div>
          </section>
        </div>
      )}
      {showPasteModal && (
        <div
          className="fixed inset-0 z-30 flex items-center justify-center bg-black/40 p-4"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !isBusy) {
              setShowPasteModal(false)
            }
          }}
        >
          <section
            aria-labelledby="paste-quiz-title"
            aria-modal="true"
            className="w-full max-w-2xl rounded-3xl border border-line bg-surface p-6 text-ink shadow-2xl"
            role="dialog"
          >
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2 id="paste-quiz-title" className="text-lg font-semibold">
                  Tạo đề từ văn bản thô
                </h2>
                <p className="mt-1 text-xs text-muted">
                  Dán danh sách câu hỏi (Câu 1..., A..., B..., C..., D...) để tách tự động.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPasteModal(false)}
                aria-label="Đóng hộp thoại"
                className="rounded-lg p-2 text-muted hover:bg-app-bg hover:text-ink"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <input
              type="text"
              value={pasteTitle}
              onChange={(event) => setPasteTitle(event.target.value)}
              placeholder="Tên bộ đề (tùy chọn)"
              className="mb-3 w-full rounded-xl border border-line bg-app-bg px-3 py-2.5 text-sm outline-none focus:border-accent"
            />
            <textarea
              value={pasteContent}
              onChange={(event) => setPasteContent(event.target.value)}
              rows={8}
              placeholder="Câu 1: ...&#10;A. ...&#10;B. ..."
              className="w-full resize-y rounded-xl border border-line bg-app-bg px-3 py-2.5 text-sm outline-none focus:border-accent"
            />
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowPasteModal(false)}
                className="rounded-xl border border-line px-4 py-2 text-sm font-medium hover:border-accent"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => void handleCreateFromPaste()}
                disabled={isBusy}
                className="inline-flex items-center gap-2 rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
              >
                <ClipboardPaste size={15} aria-hidden="true" />
                Tạo bộ đề
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  )
}

export default App
