import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Flag,
  HelpCircle,
  LoaderCircle,
  Search,
  Send,
  X,
} from 'lucide-react'
import { ImageLightbox } from '../components/ImageLightbox'
import { saveAttempt } from '../db/quizRepo'
import type {
  MediaAsset,
  Question,
  Quiz,
  QuizAttempt,
} from '../types/quiz'
import { useMediaUrls } from '../hooks/useMediaUrls'
import { clearDraftSession, saveDraftSession } from '../utils/draftSession'
import { matchesQuestionSearch } from '../utils/questionSearch'
import { sanitizeQuizHtml } from '../utils/sanitizeHtml'
import {
  calculateScore,
  prepareSessionQuestions,
  type QuizSessionConfig,
} from '../utils/quizSession'

interface QuizPlayerPageProps {
  quiz: Quiz
  mediaAssets: MediaAsset[]
  config: QuizSessionConfig
  initialDraft?: {
    answers: Record<string, string>
    flaggedQuestionIds: string[]
    elapsedSeconds: number
    startedAt: number
  }
  themeControl?: ReactNode
  onFinish: (attempt: QuizAttempt, sessionQuestions: Question[]) => void
  onExit: () => void
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Đã xảy ra lỗi không xác định.'
}

function formatDuration(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  return [hours, minutes, seconds]
    .map((part) => String(part).padStart(2, '0'))
    .join(':')
}

const MediaImage = memo(function MediaImage({
  src,
  alt,
  onZoom,
}: {
  src: string | undefined
  alt: string
  onZoom: (src: string) => void
}) {
  if (!src) return null

  return (
    <button
      type="button"
      onClick={() => onZoom(src)}
      title="Bấm để phóng to ảnh"
      className="group block overflow-hidden rounded-xl border border-line bg-surface transition hover:border-accent"
    >
      <img
        src={src}
        alt={alt}
        className="max-h-80 max-w-full object-contain transition group-hover:opacity-95"
      />
    </button>
  )
})

const QuestionImages = memo(function QuestionImages({
  imageIds,
  mediaById,
  mediaUrls,
  onZoom,
}: {
  imageIds: string[]
  mediaById: Map<string, MediaAsset>
  mediaUrls: Record<string, string>
  onZoom: (src: string) => void
}) {
  const imageAssetIds = useMemo(
    () =>
      Array.from(new Set(imageIds)).filter((id) => {
        const asset = mediaById.get(id)
        return !asset || asset.mimeType.startsWith('image/')
      }),
    [imageIds, mediaById],
  )
  if (imageAssetIds.length === 0) return null

  return (
    <div className="mt-4 flex flex-wrap gap-3">
      {imageAssetIds.map((id, idx) => {
        const asset = mediaById.get(id)
        if (!asset) {
          return (
            <p key={id} className="text-sm text-muted">
              Không tìm thấy hình minh họa.
            </p>
          )
        }

        return (
          <figure key={id} className="max-w-full">
            <MediaImage
              src={mediaUrls[id]}
              alt={`Hình minh họa ${idx + 1}`}
              onZoom={onZoom}
            />
          </figure>
        )
      })}
    </div>
  )
})

export function QuizPlayerPage({
  quiz,
  mediaAssets,
  config,
  initialDraft,
  themeControl,
  onFinish,
  onExit,
}: QuizPlayerPageProps) {
  const [sessionQuestions] = useState(() =>
    prepareSessionQuestions(quiz.questions, config),
  )
  const [currentIndex, setCurrentIndex] = useState(0)
  const [searchText, setSearchText] = useState('')
  const [answers, setAnswers] = useState<Record<string, string>>(
    () => initialDraft?.answers ?? {},
  )
  const [flaggedQuestionIds, setFlaggedQuestionIds] = useState<string[]>(
    () => initialDraft?.flaggedQuestionIds ?? [],
  )
  const [elapsedSeconds, setElapsedSeconds] = useState(
    () => initialDraft?.elapsedSeconds ?? 0,
  )
  const [saving, setSaving] = useState(false)
  const [finished, setFinished] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [zoomedImageSrc, setZoomedImageSrc] = useState<string | null>(null)
  const [showShortcuts, setShowShortcuts] = useState(false)
  const startedAt = useRef<number | null>(initialDraft?.startedAt ?? null)
  const finishLock = useRef(false)
  const timeoutSubmitted = useRef(false)
  const searchInput = useRef<HTMLInputElement>(null)

  const currentQuestion = sessionQuestions[currentIndex]
  const mediaById = useMemo(
    () => new Map(mediaAssets.map((asset) => [asset.id, asset])),
    [mediaAssets],
  )
  const mediaUrls = useMediaUrls(mediaAssets)
  const flaggedQuestionSet = useMemo(
    () => new Set(flaggedQuestionIds),
    [flaggedQuestionIds],
  )
  const rawTimeLimit = config.timeLimitMinutes
  const timeLimitSeconds =
    config.mode === 'exam' &&
    rawTimeLimit !== undefined &&
    Number.isFinite(rawTimeLimit) &&
    rawTimeLimit > 0
      ? Math.ceil(rawTimeLimit * 60)
      : undefined
  const timeRemaining =
    timeLimitSeconds === undefined
      ? elapsedSeconds
      : Math.max(0, timeLimitSeconds - elapsedSeconds)
  const selectedOptionId = currentQuestion
    ? answers[currentQuestion.id]
    : undefined
  const currentQuestionIsFlagged = currentQuestion
    ? flaggedQuestionSet.has(currentQuestion.id)
    : false
  const unansweredCount = useMemo(
    () =>
      sessionQuestions.filter(
        (question) =>
          answers[question.id] === undefined || answers[question.id] === '',
      ).length,
    [answers, sessionQuestions],
  )
  const answeredCount = useMemo(
    () =>
      sessionQuestions.filter(
        (question) => answers[question.id] !== undefined,
      ).length,
    [answers, sessionQuestions],
  )
  const deferredSearchText = useDeferredValue(searchText)
  const searchResults = useMemo(() => {
    const query = deferredSearchText.trim()
    if (!query) return []

    return sessionQuestions.flatMap((question, index) => {
      if (!matchesQuestionSearch(question, query, index + 1)) return []

      const snippet =
        question.rawText.trim() ||
        question.displayHtml.replace(/<[^>]*>/g, '').trim()
      return [
        {
          index,
          number: index + 1,
          snippet:
            snippet.length > 120 ? `${snippet.slice(0, 117)}…` : snippet,
        },
      ]
    })
  }, [deferredSearchText, sessionQuestions])

  useEffect(() => {
    if (startedAt.current === null) {
      startedAt.current = Date.now()
    }
    const timer = window.setInterval(() => {
      setElapsedSeconds((seconds) => seconds + 1)
    }, 1000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (finished || sessionQuestions.length === 0) return
    saveDraftSession({
      quizId: quiz.id,
      quizTitle: quiz.title,
      config,
      sessionQuestionIds: sessionQuestions.map((question) => question.id),
      answers,
      flaggedQuestionIds,
      elapsedSeconds,
      startedAt: startedAt.current ?? Date.now(),
      updatedAt: Date.now(),
    })
  }, [
    answers,
    config,
    elapsedSeconds,
    finished,
    flaggedQuestionIds,
    quiz.id,
    quiz.title,
    sessionQuestions,
  ])

  useEffect(() => {
    const handleSearchShortcut = (event: KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === 'k'
      ) {
        event.preventDefault()
        searchInput.current?.focus()
      }
    }

    window.addEventListener('keydown', handleSearchShortcut)
    return () => window.removeEventListener('keydown', handleSearchShortcut)
  }, [])

  const finishSession = useCallback(
    async (confirmUnanswered: boolean) => {
      if (finishLock.current || finished) return

      if (
        confirmUnanswered &&
        config.mode === 'exam' &&
        unansweredCount > 0 &&
        !window.confirm(`Còn ${unansweredCount} câu chưa làm. Bạn vẫn muốn nộp bài?`)
      ) {
        return
      }

      finishLock.current = true
      setSaving(true)
      setError(null)
      const finishedAt = Date.now()
      const attempt: QuizAttempt = {
        id: crypto.randomUUID(),
        quizId: quiz.id,
        mode: config.mode,
        startedAt: startedAt.current ?? finishedAt,
        finishedAt,
        answers: { ...answers },
        flaggedQuestionIds: [...flaggedQuestionIds],
        score: calculateScore(sessionQuestions, answers).scoreOn10,
      }

      try {
        await saveAttempt(attempt)
      } catch (cause) {
        finishLock.current = false
        setError(`Không thể lưu kết quả làm bài: ${getErrorMessage(cause)}`)
        setSaving(false)
        return
      }

      clearDraftSession()
      setFinished(true)
      setSaving(false)
      onFinish(attempt, sessionQuestions)
    },
    [
      answers,
      config.mode,
      finished,
      flaggedQuestionIds,
      onFinish,
      quiz.id,
      sessionQuestions,
      unansweredCount,
    ],
  )

  useEffect(() => {
    if (
      timeLimitSeconds !== undefined &&
      elapsedSeconds >= timeLimitSeconds &&
      !timeoutSubmitted.current &&
      !finished
    ) {
      timeoutSubmitted.current = true
      void finishSession(false)
    }
  }, [elapsedSeconds, finishSession, finished, timeLimitSeconds])

  const [autoAdvance, setAutoAdvance] = useState(false)
  const [autoAdvanceSeconds, setAutoAdvanceSeconds] = useState(1)
  const autoAdvanceRef = useRef<number | null>(null)

  const clearAutoAdvanceTimer = useCallback(() => {
    if (autoAdvanceRef.current !== null) {
      window.clearTimeout(autoAdvanceRef.current)
      autoAdvanceRef.current = null
    }
  }, [])

  useEffect(() => () => clearAutoAdvanceTimer(), [clearAutoAdvanceTimer])

  const chooseOption = useCallback(
    (optionId: string) => {
      if (!currentQuestion || finished || saving) return
      setAnswers((currentAnswers) => {
        if (
          config.mode === 'practice' &&
          currentAnswers[currentQuestion.id] !== undefined
        ) {
          return currentAnswers
        }
        return { ...currentAnswers, [currentQuestion.id]: optionId }
      })

      if (
        autoAdvance &&
        currentIndex < sessionQuestions.length - 1
      ) {
        clearAutoAdvanceTimer()
        const delayMs = Math.max(
          500,
          Math.round((Number(autoAdvanceSeconds) || 1) * 1000),
        )
        autoAdvanceRef.current = window.setTimeout(() => {
          autoAdvanceRef.current = null
          setCurrentIndex((prev) =>
            prev < sessionQuestions.length - 1 ? prev + 1 : prev,
          )
        }, delayMs)
      }
    },
    [
      autoAdvance,
      autoAdvanceSeconds,
      clearAutoAdvanceTimer,
      config.mode,
      currentIndex,
      currentQuestion,
      finished,
      saving,
      sessionQuestions.length,
    ],
  )

  const toggleFlag = useCallback(() => {
    if (!currentQuestion || finished) return
    setFlaggedQuestionIds((currentIds) =>
      currentIds.includes(currentQuestion.id)
        ? currentIds.filter((id) => id !== currentQuestion.id)
        : [...currentIds, currentQuestion.id],
    )
  }, [currentQuestion, finished])

  const moveToQuestion = useCallback(
    (index: number) => {
      clearAutoAdvanceTimer()
      if (index >= 0 && index < sessionQuestions.length) {
        setCurrentIndex(index)
      }
    },
    [clearAutoAdvanceTimer, sessionQuestions.length],
  )

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target
      if (
        (target instanceof HTMLElement &&
          (target.isContentEditable ||
            target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT')) ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      ) {
        return
      }

      const key = event.key.toLowerCase()
      if (key === 'arrowleft') {
        event.preventDefault()
        moveToQuestion(currentIndex - 1)
      } else if (key === 'arrowright') {
        event.preventDefault()
        moveToQuestion(currentIndex + 1)
      } else if (key === 'f') {
        event.preventDefault()
        toggleFlag()
      } else if (currentQuestion) {
        const optionIndex = /^[1-6]$/.test(key)
          ? Number(key) - 1
          : /^[a-f]$/.test(key)
            ? key.charCodeAt(0) - 97
            : -1
        const option = currentQuestion.options[optionIndex]
        if (option) {
          event.preventDefault()
          chooseOption(option.id)
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [
    chooseOption,
    currentIndex,
    currentQuestion,
    moveToQuestion,
    toggleFlag,
  ])

  const timerLabel =
    timeLimitSeconds === undefined ? 'Thời gian làm bài' : 'Thời gian còn lại'
  const timerIsLow =
    timeLimitSeconds !== undefined && timeRemaining <= 60

  function optionClassName(question: Question, optionId: string): string {
    const selected = answers[question.id]
    const hasAnswer = selected !== undefined
    const isSelected = selected === optionId

    if (config.mode === 'practice' && hasAnswer) {
      if (question.correctOptionId === null) {
        return isSelected
          ? 'border-accent bg-accent/10 text-ink'
          : 'border-line bg-surface text-ink'
      }
      if (question.correctOptionId === optionId) {
        return 'border-emerald-500 bg-emerald-50 text-emerald-950 dark:bg-emerald-950/30 dark:text-emerald-100'
      }
      if (isSelected) {
        return 'border-red-400 bg-red-50 text-red-950 dark:bg-red-950/30 dark:text-red-100'
      }
    }

    return isSelected
      ? 'border-accent bg-accent/10 text-ink'
      : 'border-line bg-surface text-ink hover:border-accent/60'
  }

  function questionTileClass(question: Question, index: number): string {
    const answer = answers[question.id]
    let colors = 'border-line bg-surface text-muted hover:border-accent'

    if (answer !== undefined) {
      if (config.mode === 'practice' && question.correctOptionId !== null) {
        colors =
          answer === question.correctOptionId
            ? 'border-emerald-500 bg-emerald-100 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-100'
            : 'border-red-400 bg-red-100 text-red-900 dark:bg-red-950/50 dark:text-red-100'
      } else {
        colors = 'border-accent bg-accent/15 text-accent'
      }
    }

    const flagStyle = flaggedQuestionSet.has(question.id)
      ? ' outline outline-2 outline-amber-500'
      : ''
    const currentStyle =
      index === currentIndex ? ' ring-2 ring-accent ring-offset-2 ring-offset-app-bg' : ''

    return `${colors}${flagStyle}${currentStyle}`
  }

  return (
    <main className="min-h-screen bg-app-bg px-4 py-6 text-ink sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[90rem]">
        <header className="mb-6 flex flex-col gap-3 border-b border-line pb-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center rounded-md bg-accent-soft px-2 py-0.5 text-xs font-semibold text-accent">
                {config.mode === 'practice' ? 'Luyện tập' : 'Thi thử'}
              </span>
            </div>
            <h1 className="font-display mt-1.5 truncate text-xl font-bold tracking-tight text-ink sm:text-2xl">
              {quiz.title}
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div
              title={`Tick vào để tự động qua câu mới sau ${autoAdvanceSeconds} giây`}
              className="flex min-h-[40px] items-center gap-2 rounded-xl border border-line bg-surface px-3 py-1.5 text-xs sm:text-sm"
            >
              <button
                type="button"
                role="switch"
                aria-checked={autoAdvance}
                title={`Tick vào để tự động qua câu mới sau ${autoAdvanceSeconds} giây`}
                onClick={() => {
                  setAutoAdvance((prev) => {
                    if (prev) clearAutoAdvanceTimer()
                    return !prev
                  })
                }}
                className={`relative inline-flex h-5 w-10 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                  autoAdvance ? 'bg-accent' : 'bg-line'
                }`}
              >
                <span
                  className={`inline-block size-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                    autoAdvance ? 'translate-x-5.5' : 'translate-x-1'
                  }`}
                />
              </button>
              <span className="whitespace-nowrap font-medium text-ink">
                Tự chuyển câu
              </span>
              {autoAdvance && (
                <label className="flex items-center gap-1 text-muted">
                  <input
                    type="number"
                    min={0.5}
                    max={30}
                    step={0.5}
                    value={autoAdvanceSeconds}
                    onChange={(event) => {
                      const val = Number(event.target.value)
                      setAutoAdvanceSeconds(Number.isFinite(val) ? val : 1)
                    }}
                    aria-label="Số giây tự động chuyển câu"
                    className="w-12 rounded-md border border-line bg-app-bg px-1.5 py-0.5 text-center text-xs font-semibold tabular-nums text-ink outline-none focus:border-accent sm:w-14 sm:text-sm"
                  />
                  <span>s</span>
                </label>
              )}
            </div>
            <button
              type="button"
              onClick={() => setShowShortcuts((shown) => !shown)}
              aria-expanded={showShortcuts}
              aria-label="Phím tắt làm bài"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-2 text-sm font-medium text-muted transition hover:border-accent hover:text-accent"
            >
              <HelpCircle size={16} aria-hidden="true" />
              <span className="hidden sm:inline">Phím tắt</span>
            </button>
            {themeControl}
            <button
              type="button"
              onClick={onExit}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-2 text-sm font-medium text-ink transition hover:border-accent hover:text-accent"
            >
              <X size={16} aria-hidden="true" />
              Thoát
            </button>
          </div>
        </header>

        {showShortcuts && (
          <div className="mb-5 rounded-2xl border border-line bg-surface p-4 text-xs text-muted shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold text-ink">Phím tắt làm bài nhanh</p>
              <button
                type="button"
                onClick={() => setShowShortcuts(false)}
                className="rounded-lg p-1 hover:bg-app-bg hover:text-ink"
                aria-label="Đóng hướng dẫn phím tắt"
              >
                <X size={14} />
              </button>
            </div>
            <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1.5">
              <span><strong className="text-ink">A–F</strong> hoặc <strong className="text-ink">1–6</strong>: Chọn đáp án</span>
              <span><strong className="text-ink">← / →</strong>: Câu trước / tiếp</span>
              <span><strong className="text-ink">F</strong>: Gắn cờ</span>
              <span><strong className="text-ink">Ctrl + K</strong>: Tìm câu hỏi</span>
            </div>
          </div>
        )}

        {error && (
          <p
            className="mb-5 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
            role="alert"
          >
            {error}
          </p>
        )}

        <div className="grid gap-8 lg:grid-cols-[minmax(0,3fr)_minmax(17rem,1fr)]">
          <section className="min-w-0">
            <div className="mx-auto max-w-3xl">
              {currentQuestion ? (
                <>
                  {currentQuestion.section && (
                    <p className="mb-3 text-sm font-semibold tracking-wide text-accent">
                      {currentQuestion.section}
                    </p>
                  )}
                  <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-lg font-semibold sm:text-xl">
                      Câu {currentIndex + 1}
                      <span className="ml-2 text-sm font-normal text-muted">
                        / {sessionQuestions.length}
                      </span>
                    </h2>
                    <button
                      type="button"
                      onClick={toggleFlag}
                      aria-pressed={currentQuestionIsFlagged}
                      className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium transition ${
                        currentQuestionIsFlagged
                          ? 'border-amber-500 bg-amber-100 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200'
                          : 'border-line bg-surface text-muted hover:border-amber-400 hover:text-amber-700'
                      }`}
                    >
                      <Flag size={16} aria-hidden="true" />
                      {currentQuestionIsFlagged ? 'Đã gắn cờ' : 'Gắn cờ'}
                    </button>
                  </div>

                  <article className="rounded-3xl border border-line bg-surface p-5 shadow-sm sm:p-8">
                    <div
                      className="quiz-content text-base leading-8 sm:text-lg"
                      dangerouslySetInnerHTML={{
                        __html: sanitizeQuizHtml(currentQuestion.displayHtml),
                      }}
                    />
                    <QuestionImages
                      imageIds={currentQuestion.imageIds}
                      mediaById={mediaById}
                      mediaUrls={mediaUrls}
                      onZoom={setZoomedImageSrc}
                    />

                    <div className="mt-7 space-y-3">
                      {currentQuestion.options.map((option, index) => {
                        const locked =
                          config.mode === 'practice' &&
                          selectedOptionId !== undefined
                        const isCorrectOption =
                          currentQuestion.correctOptionId !== null &&
                          currentQuestion.correctOptionId === option.id

                        return (
                          <div key={option.id}>
                            <button
                              type="button"
                              disabled={locked || saving || finished}
                              onClick={() => chooseOption(option.id)}
                              className={`flex w-full items-start gap-3 rounded-2xl border px-4 py-3 text-left transition disabled:cursor-default ${optionClassName(
                                currentQuestion,
                                option.id,
                              )} ${
                                locked && isCorrectOption
                                  ? 'font-medium'
                                  : ''
                              }`}
                            >
                              <span className="flex size-7 shrink-0 items-center justify-center rounded-full border border-current/20 text-sm font-semibold">
                                {option.label || String.fromCharCode(65 + index)}
                              </span>
                              <span
                                className="quiz-content min-w-0 flex-1 leading-7"
                                dangerouslySetInnerHTML={{
                                  __html: sanitizeQuizHtml(option.displayHtml),
                                }}
                              />
                            </button>
                            <QuestionImages
                              imageIds={option.imageIds}
                              mediaById={mediaById}
                              mediaUrls={mediaUrls}
                              onZoom={setZoomedImageSrc}
                            />
                          </div>
                        )
                      })}
                    </div>

                    {config.mode === 'practice' &&
                      selectedOptionId !== undefined &&
                      currentQuestion.correctOptionId === null && (
                        <p
                          className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
                          role="status"
                        >
                          Câu này chưa được gán đáp án.
                        </p>
                      )}
                    {config.mode === 'practice' &&
                      selectedOptionId !== undefined &&
                      currentQuestion.correctOptionId !== null && (
                        <p
                          className={`mt-4 rounded-xl px-4 py-3 text-sm ${
                            selectedOptionId === currentQuestion.correctOptionId
                              ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200'
                              : 'bg-red-50 text-red-900 dark:bg-red-950/30 dark:text-red-200'
                          }`}
                          role="status"
                        >
                          {selectedOptionId === currentQuestion.correctOptionId
                            ? 'Chính xác!'
                            : 'Chưa chính xác. Đáp án đúng được tô xanh.'}
                        </p>
                      )}
                  </article>

                  <nav
                    aria-label="Điều hướng câu hỏi"
                    className="mt-5 flex items-center justify-between"
                  >
                    <button
                      type="button"
                      onClick={() => moveToQuestion(currentIndex - 1)}
                      disabled={currentIndex === 0}
                      className="inline-flex items-center gap-2 rounded-xl border border-line bg-surface px-4 py-2.5 text-sm font-medium transition hover:border-accent disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <ArrowLeft size={16} aria-hidden="true" />
                      Câu trước
                    </button>
                    <button
                      type="button"
                      onClick={() => moveToQuestion(currentIndex + 1)}
                      disabled={currentIndex === sessionQuestions.length - 1}
                      className="inline-flex items-center gap-2 rounded-xl border border-line bg-surface px-4 py-2.5 text-sm font-medium transition hover:border-accent disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Câu tiếp
                      <ArrowRight size={16} aria-hidden="true" />
                    </button>
                  </nav>
                </>
              ) : (
                <div className="rounded-3xl border border-line bg-surface p-8 text-center">
                  <h2 className="text-lg font-semibold">Không có câu hỏi</h2>
                  <p className="mt-2 text-sm text-muted">
                    Không tìm thấy câu hỏi phù hợp với cấu hình phiên làm bài.
                  </p>
                </div>
              )}
            </div>
          </section>

          <aside className="h-fit lg:sticky lg:top-6">
            <div className="rounded-3xl border border-line bg-surface p-5 shadow-sm">
              <p className="text-sm font-medium text-muted">{timerLabel}</p>
              <p
                className={`mt-1 font-mono text-3xl font-semibold tabular-nums ${
                  timerIsLow ? 'text-red-600 dark:text-red-400' : 'text-ink'
                }`}
                aria-live="polite"
              >
                {formatDuration(timeRemaining)}
              </p>
              {timeLimitSeconds !== undefined && (
                <p className="mt-1 text-xs text-muted">
                  Giới hạn {config.timeLimitMinutes} phút
                </p>
              )}

              <div className="my-5 border-t border-line" />

              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold">Danh sách câu hỏi</h2>
                <span className="text-xs text-muted">
                  {answeredCount}/{sessionQuestions.length} đã làm
                </span>
              </div>
              <label className="relative mb-3 block">
                <Search
                  size={15}
                  aria-hidden="true"
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-muted"
                />
                <input
                  ref={searchInput}
                  type="search"
                  value={searchText}
                  onChange={(event) => setSearchText(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      event.preventDefault()
                      setSearchText('')
                      event.currentTarget.blur()
                    } else if (
                      event.key === 'Enter' &&
                      searchResults.length === 1
                    ) {
                      event.preventDefault()
                      const result = searchResults[0]
                      if (result) {
                        moveToQuestion(result.index)
                        setSearchText('')
                      }
                    }
                  }}
                  placeholder="Tìm câu hỏi... (Ctrl+K)"
                  aria-label="Tìm câu hỏi"
                  className="w-full rounded-xl border border-line bg-app-bg py-2 pl-9 pr-3 text-xs outline-none transition focus:border-accent"
                />
              </label>
              {searchText.trim() ? (
                <div
                  className="mb-4 max-h-64 space-y-2 overflow-y-auto"
                  aria-label="Kết quả tìm câu hỏi"
                >
                  {searchResults.length > 0 ? (
                    searchResults.map((result) => (
                      <button
                        key={sessionQuestions[result.index]?.id}
                        type="button"
                        onClick={() => {
                          moveToQuestion(result.index)
                          setSearchText('')
                        }}
                        className="block w-full rounded-xl border border-line bg-app-bg px-3 py-2 text-left transition hover:border-accent hover:bg-accent/5"
                      >
                        <span className="block text-xs font-semibold text-accent">
                          Câu {result.number}
                        </span>
                        <span className="mt-1 block line-clamp-2 text-xs leading-5 text-muted">
                          {result.snippet || 'Không có nội dung câu hỏi.'}
                        </span>
                      </button>
                    ))
                  ) : (
                    <p className="rounded-xl bg-app-bg px-3 py-2 text-xs text-muted">
                      Không tìm thấy câu hỏi phù hợp.
                    </p>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-5 gap-2 sm:grid-cols-6 lg:grid-cols-5">
                  {sessionQuestions.map((question, index) => (
                    <button
                      key={question.id}
                      type="button"
                      onClick={() => moveToQuestion(index)}
                      aria-label={`Đi đến câu ${index + 1}${
                        answers[question.id] !== undefined
                          ? ', đã trả lời'
                          : ', chưa làm'
                      }${
                        flaggedQuestionSet.has(question.id)
                          ? ', đã gắn cờ'
                          : ''
                      }`}
                      aria-current={index === currentIndex ? 'step' : undefined}
                      className={`flex aspect-square items-center justify-center rounded-xl border text-sm font-semibold transition ${questionTileClass(
                        question,
                        index,
                      )}`}
                    >
                      {index + 1}
                    </button>
                  ))}
                </div>
              )}

              <div className="mt-4 space-y-2 text-xs text-muted">
                <div className="flex items-center gap-2">
                  <span className="size-3 rounded border border-line bg-app-bg" />
                  Chưa làm
                </div>
                <div className="flex items-center gap-2">
                  <span className="size-3 rounded border border-accent bg-accent/20" />
                  Đã làm
                </div>
                <div className="flex items-center gap-2">
                  <span className="size-3 rounded border border-amber-500 bg-surface" />
                  Đã gắn cờ
                </div>
                {config.mode === 'practice' && (
                  <div className="flex items-center gap-2">
                    <span className="size-3 rounded border border-emerald-500 bg-emerald-100 dark:bg-emerald-950" />
                    Đúng
                    <span className="ml-2 size-3 rounded border border-red-400 bg-red-100 dark:bg-red-950" />
                    Sai
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => void finishSession(true)}
                disabled={saving || finished}
                className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 py-3 text-sm font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
              >
                {saving ? (
                  <LoaderCircle className="animate-spin" size={17} />
                ) : (
                  <Send size={16} aria-hidden="true" />
                )}
                Nộp bài
              </button>
            </div>
          </aside>
        </div>
      </div>
      <ImageLightbox
        src={zoomedImageSrc}
        onClose={() => setZoomedImageSrc(null)}
      />
    </main>
  )
}

export default QuizPlayerPage
