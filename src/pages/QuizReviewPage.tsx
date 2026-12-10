import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from 'react'
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  FileText,
  HelpCircle,
  LoaderCircle,
  Play,
  Plus,
  Save,
  Search,
  Trash2,
  Undo2,
  UploadCloud,
  X,
} from 'lucide-react'
import { QuestionEditorCard } from '../components/QuestionEditorCard'
import { PdfSnipViewer } from '../components/PdfSnipViewer'
import {
  deleteMediaAsset,
  getQuizById,
  saveMediaAsset,
  saveQuizWithMedia,
} from '../db/quizRepo'
import type { MediaAsset, Question, Quiz } from '../types/quiz'
import {
  createNewOption,
  parseBulkAnswerKey,
  recalculateQuestionMeta,
} from '../utils/quizEditorHelpers'
import {
  loadAdminConfig,
  publishQuizToGithub,
} from '../utils/githubPublish'
import { matchesQuestionSearch } from '../utils/questionSearch'

interface QuizReviewPageProps {
  quizId: string
  themeControl?: ReactNode
  onBackToHome: () => void
  onStartQuiz: (quizId: string) => void
}

type ReviewFilter = 'all' | 'unanswered' | 'needs-review'
type SaveStatus = 'saved' | 'pending' | 'saving' | 'error'

interface QuestionCardActions {
  onFocus: () => void
  onDeleteQuestion: () => void
  onMergeUp: () => void
}

const QUESTION_BATCH_SIZE = 25

function isQuestionNeedsReview(question: Question): boolean {
  const hasAnswer =
    question.correctOptionId !== null &&
    question.options.some((option) => option.id === question.correctOptionId)
  return (
    !hasAnswer ||
    question.confidenceScore < 100 ||
    question.parseWarnings.length > 0
  )
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Đã xảy ra lỗi không xác định.'
}

function createQuestion(orderIndex: number, rawText = ''): Question {
  return recalculateQuestionMeta({
    id: crypto.randomUUID(),
    orderIndex,
    rawText,
    displayHtml: rawText,
    imageIds: [],
    options: [
      createNewOption(0),
      createNewOption(1),
      createNewOption(2),
      createNewOption(3),
    ],
    correctOptionId: null,
    lockShuffleOptions: false,
    confidenceScore: 0,
    parseWarnings: [],
  })
}

function isTextEntryTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.matches('input, textarea, select') || target.isContentEditable)
  )
}

export function QuizReviewPage({
  quizId,
  themeControl,
  onBackToHome,
  onStartQuiz,
}: QuizReviewPageProps) {
  const [quiz, setQuiz] = useState<Quiz | null>(null)
  const quizRef = useRef(quiz)
  const [mediaMap, setMediaMap] = useState<Record<string, MediaAsset>>({})
  const [sourcePdfBlob, setSourcePdfBlob] = useState<Blob | null>(null)
  const [isPdfSplitOpen, setIsPdfSplitOpen] = useState(false)
  const [loadedQuizId, setLoadedQuizId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved')
  const [autoSaveEnabled, setAutoSaveEnabled] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('kumoquiz-auto-save') !== 'false'
    } catch {
      return true
    }
  })
  const [revision, setRevision] = useState(0)
  const revisionRef = useRef(0)
  const savedRevisionRef = useRef(0)
  const [history, setHistory] = useState<Question[][]>([])
  const [focusedQuestionId, setFocusedQuestionId] = useState<string | null>(
    null,
  )
  const focusedQuestionIdRef = useRef(focusedQuestionId)
  const [filter, setFilter] = useState<ReviewFilter>('all')
  const [isFilterPending, startFilterTransition] = useTransition()
  const [searchText, setSearchText] = useState('')
  const deferredSearchText = useDeferredValue(searchText)
  const [renderLimit, setRenderLimit] = useState(QUESTION_BATCH_SIZE)
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null)
  const pendingScrollQuestionIdRef = useRef<string | null>(null)
  const [showUnparsed, setShowUnparsed] = useState(false)
  const [showAnswerDialog, setShowAnswerDialog] = useState(false)
  const [answerInput, setAnswerInput] = useState('')
  const [answerErrors, setAnswerErrors] = useState<string[]>([])
  const [answerAppliedCount, setAnswerAppliedCount] = useState<number | null>(
    null,
  )
  const [startingQuiz, setStartingQuiz] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [publishNotice, setPublishNotice] = useState<string | null>(null)
  const [showShortcuts, setShowShortcuts] = useState(false)
  const [showAnswerGrid, setShowAnswerGrid] = useState(true)
  const adminConfig = useMemo(() => loadAdminConfig(), [])
  const cardElements = useRef<Record<string, HTMLDivElement | null>>({})

  useLayoutEffect(() => {
    quizRef.current = quiz
  }, [quiz])

  useLayoutEffect(() => {
    focusedQuestionIdRef.current = focusedQuestionId
  }, [focusedQuestionId])

  useEffect(() => {
    let active = true

    void getQuizById(quizId)
      .then((result) => {
        if (!active) return
        revisionRef.current = 0
        savedRevisionRef.current = 0
        setRevision(0)
        setHistory([])
        setSaveStatus('saved')
        setError(null)
        if (!result) {
          setQuiz(null)
          setMediaMap({})
          setSourcePdfBlob(null)
          setIsPdfSplitOpen(false)
          setError('Không tìm thấy bộ đề trong bộ nhớ trình duyệt.')
          return
        }

        const assets = Object.fromEntries(
          result.media.map((asset) => [asset.id, asset]),
        )
        setQuiz(result.quiz)
        setMediaMap(assets)
        setSourcePdfBlob(
          result.media.find((asset) => asset.mimeType === 'application/pdf')
            ?.blob ?? null,
        )
        setIsPdfSplitOpen(false)
        setFocusedQuestionId(result.quiz.questions[0]?.id ?? null)
      })
      .catch((cause: unknown) => {
        if (active) {
          setQuiz(null)
          setMediaMap({})
          setSourcePdfBlob(null)
          setIsPdfSplitOpen(false)
          setError(`Không thể tải bộ đề: ${getErrorMessage(cause)}`)
        }
      })
      .finally(() => {
        if (active) setLoadedQuizId(quizId)
      })

    return () => {
      active = false
    }
  }, [quizId])

  useEffect(() => {
    if (
      !autoSaveEnabled ||
      !quiz ||
      quiz.id !== quizId ||
      revision === 0 ||
      revision === savedRevisionRef.current
    ) {
      return
    }

    let active = true
    const revisionToSave = revision
    const timeout = window.setTimeout(() => {
      setSaveStatus('saving')
      void saveQuizWithMedia(quiz)
        .then(() => {
          if (!active || revisionRef.current !== revisionToSave) return
          savedRevisionRef.current = revisionToSave
          setSaveStatus('saved')
          setError(null)
        })
        .catch((cause: unknown) => {
          if (!active || revisionRef.current !== revisionToSave) return
          setSaveStatus('error')
          setError(`Không thể tự động lưu bộ đề: ${getErrorMessage(cause)}`)
        })
    }, 500)

    return () => {
      active = false
      window.clearTimeout(timeout)
    }
  }, [autoSaveEnabled, quiz, quizId, revision])

  const markChanged = useCallback(() => {
    revisionRef.current += 1
    setRevision(revisionRef.current)
    setSaveStatus('pending')
    setError(null)
  }, [])

  const recordQuestionHistory = useCallback((questions: Question[]) => {
    setHistory((previous) => [...previous, questions].slice(-30))
  }, [])

  const originalIndexById = useMemo(() => {
    if (!quiz) return new Map<string, number>()
    return new Map(quiz.questions.map((question, index) => [question.id, index]))
  }, [quiz])

  const visibleQuestions = useMemo(() => {
    if (!quiz) return []
    const trimmedSearch = deferredSearchText.trim()

    return quiz.questions.filter((question, index) => {
      const hasAnswer =
        question.correctOptionId !== null &&
        question.options.some(
          (option) => option.id === question.correctOptionId,
        )
      if (filter === 'unanswered' && hasAnswer) return false
      if (filter === 'needs-review' && !isQuestionNeedsReview(question)) {
        return false
      }
      if (!trimmedSearch) return true

      return matchesQuestionSearch(question, trimmedSearch, index + 1)
    })
  }, [deferredSearchText, filter, quiz])
  const visibleQuestionsRef = useRef(visibleQuestions)
  useLayoutEffect(() => {
    visibleQuestionsRef.current = visibleQuestions
  }, [visibleQuestions])

  const renderedQuestions = useMemo(
    () => visibleQuestions.slice(0, renderLimit),
    [renderLimit, visibleQuestions],
  )
  const hasMoreQuestions = visibleQuestions.length > renderLimit

  useEffect(() => {
    if (!hasMoreQuestions) return
    const sentinel = loadMoreSentinelRef.current
    if (!sentinel || typeof IntersectionObserver === 'undefined') return

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setRenderLimit((prev) =>
            Math.min(visibleQuestionsRef.current.length, prev + QUESTION_BATCH_SIZE),
          )
        }
      },
      { rootMargin: '600px 0px' },
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [hasMoreQuestions, renderLimit, visibleQuestions.length])

  const mediaAssets = useMemo(() => Object.values(mediaMap), [mediaMap])
  const activeFocusedQuestionId = useMemo(
    () =>
      visibleQuestions.some((question) => question.id === focusedQuestionId)
        ? focusedQuestionId
        : (visibleQuestions[0]?.id ?? null),
    [focusedQuestionId, visibleQuestions],
  )
  const { answeredCount, needsReviewCount } = useMemo(() => {
    if (!quiz) return { answeredCount: 0, needsReviewCount: 0 }
    let answered = 0
    let needsReview = 0
    for (const question of quiz.questions) {
      if (
        question.correctOptionId !== null &&
        question.options.some(
          (option) => option.id === question.correctOptionId,
        )
      ) {
        answered += 1
      }
      if (isQuestionNeedsReview(question)) {
        needsReview += 1
      }
    }
    return { answeredCount: answered, needsReviewCount: needsReview }
  }, [quiz])

  useEffect(() => {
    const targetId = pendingScrollQuestionIdRef.current
    if (!targetId) return

    const element = cardElements.current[targetId]
    if (!element) {
      const targetIndex = visibleQuestions.findIndex((q) => q.id === targetId)
      if (targetIndex >= 0 && targetIndex >= renderLimit) {
        setRenderLimit(targetIndex + QUESTION_BATCH_SIZE)
      }
      return
    }

    pendingScrollQuestionIdRef.current = null
    const frame = window.requestAnimationFrame(() => {
      element.scrollIntoView({
        behavior: 'auto',
        block: 'start',
      })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [renderLimit, visibleQuestions])

  function updateQuizTitle(title: string): void {
    if (!quiz) return
    setQuiz({ ...quiz, title })
    markChanged()
  }

  const updateQuestion = useCallback(
    (updatedQuestion: Question) => {
      const currentQuiz = quizRef.current
      if (!currentQuiz) return
      recordQuestionHistory(currentQuiz.questions)
      setQuiz({
        ...currentQuiz,
        questions: currentQuiz.questions.map((question) =>
          question.id === updatedQuestion.id ? updatedQuestion : question,
        ),
      })
      markChanged()
    },
    [markChanged, recordQuestionHistory],
  )

  const focusQuestion = useCallback((questionId: string) => {
    setFocusedQuestionId(questionId)
  }, [])

  const deleteQuestion = useCallback(
    (questionId: string) => {
      const currentQuiz = quizRef.current
      if (!currentQuiz) return
      recordQuestionHistory(currentQuiz.questions)
      const remaining = currentQuiz.questions
        .filter((question) => question.id !== questionId)
        .map((question, index) => ({ ...question, orderIndex: index }))
      setQuiz({ ...currentQuiz, questions: remaining })

      if (focusedQuestionIdRef.current === questionId) {
        const nextQuestion =
          visibleQuestionsRef.current.find(
            (question) => question.id !== questionId,
          ) ?? remaining[0]
        setFocusedQuestionId(nextQuestion?.id ?? null)
      }
      markChanged()
    },
    [markChanged, recordQuestionHistory],
  )

  const addMedia = useCallback(
    async (file: File): Promise<string> => {
      const currentQuiz = quizRef.current
      if (!currentQuiz) throw new Error('Bộ đề chưa được tải.')
      if (!file.type.startsWith('image/')) {
        throw new Error('Chỉ có thể thêm file hình ảnh.')
      }

      const asset: MediaAsset = {
        id: crypto.randomUUID(),
        quizId: currentQuiz.id,
        blob: file,
        mimeType: file.type,
      }
      await saveMediaAsset(asset)
      setMediaMap((current) => ({ ...current, [asset.id]: asset }))
      markChanged()
      return asset.id
    },
    [markChanged],
  )

  const removeMedia = useCallback(
    async (imageId: string): Promise<void> => {
      await deleteMediaAsset(imageId)
      setMediaMap((current) => {
        const updated = { ...current }
        delete updated[imageId]
        return updated
      })
      markChanged()
    },
    [markChanged],
  )

  async function deleteSourcePdf(): Promise<void> {
    const confirmed = window.confirm(
      'Xóa file PDF gốc để giải phóng dung lượng? Toàn bộ câu hỏi và hình ảnh bạn đã cắt sẽ vẫn được giữ nguyên.',
    )
    if (!confirmed) return

    const sourcePdfAsset = mediaAssets.find(
      (asset) => asset.mimeType === 'application/pdf',
    )
    if (!sourcePdfAsset) {
      setError('Không tìm thấy file PDF gốc trong bộ nhớ.')
      return
    }

    try {
      await deleteMediaAsset(sourcePdfAsset.id)
      setMediaMap((current) => {
        const updated = { ...current }
        delete updated[sourcePdfAsset.id]
        return updated
      })
      setSourcePdfBlob(null)
      setIsPdfSplitOpen(false)
      markChanged()
    } catch (cause) {
      setError(`Không thể xóa file PDF gốc: ${getErrorMessage(cause)}`)
      setSaveStatus('error')
    }
  }

  const undoLastQuestionChange = useCallback(() => {
    if (!quiz || history.length === 0) return
    const previousQuestions = history[history.length - 1]
    if (!previousQuestions) return

    setQuiz({ ...quiz, questions: previousQuestions })
    setHistory((previous) => previous.slice(0, -1))
    markChanged()
  }, [history, markChanged, quiz])

  const navigateToQuestion = useCallback(
    (questionId: string) => {
      setFocusedQuestionId(questionId)
      const element = cardElements.current[questionId]
      if (element) {
        pendingScrollQuestionIdRef.current = null
        window.requestAnimationFrame(() => {
          element.scrollIntoView({
            behavior: 'auto',
            block: 'start',
          })
        })
        return
      }

      pendingScrollQuestionIdRef.current = questionId
      const visibleIndex = visibleQuestionsRef.current.findIndex(
        (question) => question.id === questionId,
      )
      if (visibleIndex >= 0) {
        setRenderLimit((prev) =>
          Math.max(prev, visibleIndex + QUESTION_BATCH_SIZE),
        )
        return
      }

      const fullIndex =
        quizRef.current?.questions.findIndex(
          (question) => question.id === questionId,
        ) ?? -1
      startFilterTransition(() => {
        setFilter('all')
        setSearchText('')
        setRenderLimit(
          fullIndex >= 0
            ? Math.max(QUESTION_BATCH_SIZE, fullIndex + QUESTION_BATCH_SIZE)
            : QUESTION_BATCH_SIZE,
        )
      })
    },
    [startFilterTransition],
  )

  function addQuestion(rawText = ''): void {
    if (!quiz) return
    const question = createQuestion(quiz.questions.length, rawText)
    recordQuestionHistory(quiz.questions)
    setQuiz({ ...quiz, questions: [...quiz.questions, question] })
    setFilter('all')
    setSearchText('')
    setFocusedQuestionId(question.id)
    pendingScrollQuestionIdRef.current = question.id
    markChanged()
  }

  async function handlePdfSnip(
    imageFile: File,
    targetMode: 'attach_focused' | 'new_question',
  ): Promise<void> {
    if (!quiz) return

    try {
      const imageId = await addMedia(imageFile)
      recordQuestionHistory(quiz.questions)

      if (targetMode === 'attach_focused' && focusedQuestionId) {
        setQuiz({
          ...quiz,
          questions: quiz.questions.map((question) =>
            question.id === focusedQuestionId
              ? {
                  ...question,
                  imageIds: Array.from(
                    new Set([...question.imageIds, imageId]),
                  ),
                }
              : question,
          ),
        })
        markChanged()
        setError(null)
        return
      }

      if (targetMode === 'new_question') {
        const focusedIndex = quiz.questions.findIndex(
          (question) => question.id === focusedQuestionId,
        )
        const insertIndex =
          focusedIndex < 0 ? quiz.questions.length : focusedIndex + 1
        const question = {
          ...createQuestion(insertIndex),
          imageIds: [imageId],
        }
        const questions = [...quiz.questions]
        questions.splice(insertIndex, 0, question)
        setQuiz({
          ...quiz,
          questions: questions.map((item, index) => ({
            ...item,
            orderIndex: index,
          })),
        })
        setFilter('all')
        setSearchText('')
        setFocusedQuestionId(question.id)
        pendingScrollQuestionIdRef.current = question.id
        markChanged()
        setError(null)
      }
    } catch (cause) {
      setError(`Không thể lưu ảnh cắt: ${getErrorMessage(cause)}`)
    }
  }

  const handleMergeUp = useCallback(
    (questionId: string) => {
      const currentQuiz = quizRef.current
      if (!currentQuiz) return
      const currentIndex = currentQuiz.questions.findIndex(
        (question) => question.id === questionId,
      )
      if (currentIndex <= 0) return

      const upperQuestion = currentQuiz.questions[currentIndex - 1]
      const currentQuestion = currentQuiz.questions[currentIndex]
      if (!upperQuestion || !currentQuestion) return

      recordQuestionHistory(currentQuiz.questions)
      const mergedQuestion = recalculateQuestionMeta({
        ...upperQuestion,
        rawText: [upperQuestion.rawText, currentQuestion.rawText]
          .filter((text) => text.length > 0)
          .join('\n'),
        displayHtml: [upperQuestion.displayHtml, currentQuestion.displayHtml]
          .filter((text) => text.length > 0)
          .join('\n'),
        imageIds: Array.from(
          new Set([...upperQuestion.imageIds, ...currentQuestion.imageIds]),
        ),
        options:
          upperQuestion.options.length === 0
            ? currentQuestion.options
            : upperQuestion.options,
        correctOptionId:
          upperQuestion.options.length === 0
            ? currentQuestion.correctOptionId
            : upperQuestion.correctOptionId,
        parseWarnings: Array.from(
          new Set([
            ...upperQuestion.parseWarnings,
            ...currentQuestion.parseWarnings,
          ]),
        ),
      })
      const questions = currentQuiz.questions
        .filter((question) => question.id !== questionId)
        .map((question, index) => ({
          ...(question.id === upperQuestion.id ? mergedQuestion : question),
          orderIndex: index,
        }))
      setQuiz({ ...currentQuiz, questions })
      if (focusedQuestionIdRef.current === questionId) {
        setFocusedQuestionId(upperQuestion.id)
      }
      markChanged()
    },
    [markChanged, recordQuestionHistory],
  )

  const questionIdsKey =
    quiz?.questions.map((question) => question.id).join('\u0000') ?? ''
  const questionCardActions = useMemo(() => {
    const actions: Record<string, QuestionCardActions> = {}
    for (const questionId of questionIdsKey.split('\u0000')) {
      if (!questionId) continue
      actions[questionId] = {
        onFocus: () => focusQuestion(questionId),
        onDeleteQuestion: () => deleteQuestion(questionId),
        onMergeUp: () => handleMergeUp(questionId),
      }
    }
    return actions
  }, [deleteQuestion, focusQuestion, handleMergeUp, questionIdsKey])

  function applyAnswerKey(): void {
    if (!quiz) return
    const result = parseBulkAnswerKey(answerInput, quiz.questions)
    setAnswerErrors(result.errors)
    setAnswerAppliedCount(result.appliedCount)

    if (result.appliedCount > 0) {
      recordQuestionHistory(quiz.questions)
      setQuiz({ ...quiz, questions: result.updatedQuestions })
      markChanged()
    }
  }

  function addQuestionFromUnparsed(index: number): void {
    if (!quiz) return
    const rawText = quiz.unparsedBlocks[index]
    if (rawText === undefined) return

    const question = createQuestion(quiz.questions.length, rawText)
    recordQuestionHistory(quiz.questions)
    setQuiz({
      ...quiz,
      questions: [...quiz.questions, question],
      unparsedBlocks: quiz.unparsedBlocks.filter(
        (_, blockIndex) => blockIndex !== index,
      ),
    })
    setFilter('all')
    setSearchText('')
    setFocusedQuestionId(question.id)
    pendingScrollQuestionIdRef.current = question.id
    markChanged()
  }

  function discardUnparsedBlock(index: number): void {
    if (!quiz) return
    setQuiz({
      ...quiz,
      unparsedBlocks: quiz.unparsedBlocks.filter(
        (_, blockIndex) => blockIndex !== index,
      ),
    })
    markChanged()
  }

  async function handlePublish(): Promise<void> {
    if (!quiz || !adminConfig || publishing) return
    const customCode = window.prompt(
      'Nhập mã chia sẻ cho bộ đề này (để trống để tự tạo mã ngắn):',
      '',
    )
    if (customCode === null) return

    setPublishing(true)
    setError(null)
    setPublishNotice(null)
    try {
      await saveQuizWithMedia(quiz)
      savedRevisionRef.current = revisionRef.current
      setSaveStatus('saved')
      const result = await publishQuizToGithub(
        quiz.id,
        adminConfig,
        customCode,
      )
      setPublishNotice(
        `Đã xuất bản "${quiz.title}" (v${result.version})! Mã chia sẻ: ${result.shareCode}`,
      )
    } catch (cause) {
      setError(`Không thể xuất bản lên GitHub: ${getErrorMessage(cause)}`)
    } finally {
      setPublishing(false)
    }
  }

  async function startQuiz(): Promise<void> {
    if (!quiz || startingQuiz) return
    setStartingQuiz(true)
    setError(null)
    try {
      await saveQuizWithMedia(quiz)
      savedRevisionRef.current = revisionRef.current
      setSaveStatus('saved')
      onStartQuiz(quiz.id)
    } catch (cause) {
      setError(`Không thể lưu trước khi bắt đầu: ${getErrorMessage(cause)}`)
      setSaveStatus('error')
    } finally {
      setStartingQuiz(false)
    }
  }

  async function backToHome(): Promise<void> {
    if (quiz && revisionRef.current !== savedRevisionRef.current) {
      try {
        await saveQuizWithMedia(quiz)
        savedRevisionRef.current = revisionRef.current
        setSaveStatus('saved')
        setError(null)
      } catch (cause) {
        setError(`Không thể lưu trước khi rời trang: ${getErrorMessage(cause)}`)
        setSaveStatus('error')
        return
      }
    }
    onBackToHome()
  }

  useEffect(() => {
    if (!quiz || visibleQuestions.length === 0) return

    const handleKeyDown = (event: KeyboardEvent) => {
      if (isTextEntryTarget(event.target)) return

      const key = event.key.toLowerCase()
      if ((event.ctrlKey || event.metaKey) && key === 'z') {
        if (history.length > 0) {
          event.preventDefault()
          undoLastQuestionChange()
        }
        return
      }

      if (!activeFocusedQuestionId) return
      const focusedIndex = visibleQuestions.findIndex(
        (question) => question.id === activeFocusedQuestionId,
      )
      if (focusedIndex < 0) return

      if (key === 'arrowup' || key === 'arrowdown') {
        event.preventDefault()
        const nextIndex = focusedIndex + (key === 'arrowdown' ? 1 : -1)
        const nextQuestion = visibleQuestions[nextIndex]
        if (nextQuestion) navigateToQuestion(nextQuestion.id)
        return
      }

      const optionIndex = /^[1-6]$/.test(key)
        ? Number(key) - 1
        : /^[a-f]$/.test(key)
          ? key.charCodeAt(0) - 97
          : -1
      if (optionIndex < 0) return

      const question = visibleQuestions[focusedIndex]
      const option = question?.options[optionIndex]
      if (!question || !option) return

      event.preventDefault()
      recordQuestionHistory(quiz.questions)
      setQuiz({
        ...quiz,
        questions: quiz.questions.map((currentQuestion) =>
          currentQuestion.id === question.id
            ? { ...currentQuestion, correctOptionId: option.id }
            : currentQuestion,
        ),
      })
      markChanged()

      const nextIndex = focusedIndex + 1
      const nextQuestion = visibleQuestions[nextIndex]
      if (nextQuestion) navigateToQuestion(nextQuestion.id)
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [
    activeFocusedQuestionId,
    focusedQuestionId,
    history,
    markChanged,
    navigateToQuestion,
    quiz,
    recordQuestionHistory,
    undoLastQuestionChange,
    visibleQuestions,
  ])

  const saveStatusLabel =
    !autoSaveEnabled && saveStatus === 'pending'
      ? 'Chưa lưu'
      : {
          saved: 'Đã lưu',
          pending: 'Đang lưu...',
          saving: 'Đang lưu...',
          error: 'Lỗi lưu',
        }[saveStatus]

  function toggleAutoSave(): void {
    setAutoSaveEnabled((prev) => {
      const next = !prev
      try {
        window.localStorage.setItem('kumoquiz-auto-save', String(next))
      } catch {
        // Bỏ qua nếu localStorage bị chặn
      }
      return next
    })
  }

  async function saveAndExit(): Promise<void> {
    if (!quiz) return
    setSaveStatus('saving')
    setError(null)
    try {
      await saveQuizWithMedia(quiz)
      savedRevisionRef.current = revisionRef.current
      setSaveStatus('saved')
      onBackToHome()
    } catch (cause) {
      setSaveStatus('error')
      setError(`Không thể lưu bộ đề: ${getErrorMessage(cause)}`)
    }
  }

  if (loadedQuizId !== quizId) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-app-bg text-ink">
        <p className="inline-flex items-center gap-2 text-sm text-muted">
          <LoaderCircle className="animate-spin" size={18} />
          Đang tải đề...
        </p>
      </main>
    )
  }

  if (!quiz) {
    return (
      <main className="min-h-screen bg-app-bg px-4 py-10 text-ink">
        <div className="mx-auto max-w-2xl rounded-3xl border border-line bg-surface p-6">
          <p className="text-sm text-red-700 dark:text-red-300" role="alert">
            {error ?? 'Không tìm thấy bộ đề.'}
          </p>
          <button
            type="button"
            onClick={() => void backToHome()}
            className="mt-4 inline-flex items-center gap-2 rounded-xl border border-line px-4 py-2 text-sm font-medium hover:border-accent"
          >
            <ArrowLeft size={16} aria-hidden="true" />
            Về thư viện đề
          </button>
        </div>
      </main>
    )
  }

  return (
    <main className="min-h-screen bg-app-bg text-ink">
      <header className="z-10 border-b border-line bg-app-bg/95 px-4 py-3 shadow-sm backdrop-blur lg:sticky lg:top-0 sm:px-6">
        <div className="mx-auto max-w-7xl">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void backToHome()}
              aria-label="Về thư viện đề"
              className="rounded-xl p-2 text-muted transition hover:bg-surface hover:text-ink"
            >
              <ArrowLeft size={18} aria-hidden="true" />
            </button>
            <input
              type="text"
              aria-label="Tên bộ đề"
              value={quiz.title}
              onChange={(event) => updateQuizTitle(event.target.value)}
              className="min-w-40 flex-1 rounded-xl border border-transparent bg-transparent px-2 py-2 text-lg font-semibold outline-none transition focus:border-line focus:bg-surface sm:text-xl"
            />
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs ${
                saveStatus === 'error'
                  ? 'bg-red-100 text-red-800 dark:bg-red-950/40 dark:text-red-200'
                  : 'bg-app-bg text-muted'
              }`}
              role="status"
              aria-live="polite"
            >
              {saveStatus === 'pending' || saveStatus === 'saving' ? (
                <LoaderCircle className="animate-spin" size={13} />
              ) : (
                <Check size={13} aria-hidden="true" />
              )}
              {saveStatusLabel}
            </span>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-muted">
              <span>Tự động lưu</span>
              <button
                type="button"
                role="switch"
                aria-checked={autoSaveEnabled}
                onClick={toggleAutoSave}
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                  autoSaveEnabled ? 'bg-accent' : 'bg-line'
                }`}
              >
                <span
                  className={`inline-block size-3.5 rounded-full bg-white shadow-xs transition-transform ${
                    autoSaveEnabled ? 'translate-x-4.5' : 'translate-x-1'
                  }`}
                />
              </button>
            </label>
            <button
              type="button"
              onClick={() => void saveAndExit()}
              disabled={saveStatus === 'saving'}
              className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink transition hover:bg-accent-hover disabled:opacity-50"
            >
              <Save size={14} aria-hidden="true" />
              Lưu & Thoát
            </button>
            {adminConfig && (
              <button
                type="button"
                onClick={() => void handlePublish()}
                disabled={publishing}
                className="inline-flex items-center gap-1.5 rounded-xl border border-accent bg-accent/10 px-3 py-1.5 text-xs font-semibold text-accent transition hover:bg-accent/20 disabled:opacity-50"
              >
                {publishing ? (
                  <LoaderCircle className="animate-spin" size={14} />
                ) : (
                  <UploadCloud size={14} aria-hidden="true" />
                )}
                Xuất bản
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowShortcuts((shown) => !shown)}
              aria-expanded={showShortcuts}
              className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-muted transition hover:border-accent hover:text-accent"
            >
              <HelpCircle size={14} aria-hidden="true" />
              <span className="hidden sm:inline">Phím tắt</span>
            </button>
            {themeControl}
          </div>

          {showShortcuts && (
            <div className="mt-3 rounded-2xl border border-line bg-surface p-3 text-xs text-muted shadow-xs">
              <div className="flex flex-wrap gap-x-5 gap-y-1">
                <span><strong className="text-ink">A–F</strong> / <strong className="text-ink">1–6</strong>: Gán nhanh đáp án & chuyển câu</span>
                <span><strong className="text-ink">↑ / ↓</strong>: Di chuyển giữa các câu</span>
                <span><strong className="text-ink">Ctrl + Z</strong>: Hoàn tác</span>
                <span><strong className="text-ink">Ctrl + V</strong>: Dán ảnh vào câu</span>
                <span><strong className="text-ink">Shift + Kéo</strong> (trên PDF): Cắt nhanh ảnh</span>
              </div>
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs font-medium text-muted">
              Đã có đáp án: {answeredCount} / {quiz.questions.length}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={undoLastQuestionChange}
                disabled={history.length === 0}
                title="Hoàn tác (Ctrl+Z)"
                className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-2 text-xs font-medium transition hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Undo2 size={14} aria-hidden="true" />
                Hoàn tác
              </button>
              {sourcePdfBlob && (
                <>
                  <button
                    type="button"
                    aria-pressed={isPdfSplitOpen}
                    onClick={() => setIsPdfSplitOpen((open) => !open)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition ${
                      isPdfSplitOpen
                        ? 'border-accent bg-accent/10 text-accent'
                        : 'border-line bg-surface hover:border-accent hover:text-accent'
                    }`}
                  >
                    <FileText size={14} aria-hidden="true" />
                    {isPdfSplitOpen ? 'Đóng PDF gốc' : 'Mở PDF gốc để cắt ảnh'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void deleteSourcePdf()}
                    title="Xóa PDF gốc để giải phóng dung lượng"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-surface px-2.5 py-2 text-xs font-medium text-red-700 transition hover:border-red-400 hover:bg-red-50 dark:border-red-900 dark:text-red-300 dark:hover:bg-red-950/30"
                  >
                    <Trash2 size={14} aria-hidden="true" />
                    Xóa PDF gốc ({(sourcePdfBlob.size / (1024 * 1024)).toFixed(1)}{' '}
                    MB)
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  setAnswerInput('')
                  setAnswerErrors([])
                  setAnswerAppliedCount(null)
                  setShowAnswerDialog(true)
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-2 text-xs font-medium transition hover:border-accent hover:text-accent"
              >
                <ClipboardPaste size={14} aria-hidden="true" />
                Nhập chuỗi đáp án
              </button>
              <button
                type="button"
                onClick={() => addQuestion()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-2.5 py-2 text-xs font-semibold text-accent-ink transition hover:bg-accent-hover"
              >
                <Plus size={14} aria-hidden="true" />
                Thêm câu hỏi mới
              </button>
              <button
                type="button"
                onClick={() => void startQuiz()}
                disabled={startingQuiz}
                className="inline-flex items-center gap-1.5 rounded-lg border border-accent px-2.5 py-2 text-xs font-semibold text-accent transition hover:bg-accent/10 disabled:opacity-50"
              >
                {startingQuiz ? (
                  <LoaderCircle className="animate-spin" size={14} />
                ) : (
                  <Play size={14} aria-hidden="true" />
                )}
                Vào làm bài
              </button>
            </div>
          </div>

          <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="inline-flex w-fit rounded-xl border border-line bg-surface p-1">
              {(
                [
                  ['all', 'Tất cả'],
                  ['unanswered', 'Chưa có đáp án'],
                  ['needs-review', 'Cần rà soát'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={filter === value}
                  onClick={() => {
                    if (filter === value) return
                    startFilterTransition(() => {
                      setFilter(value)
                      setRenderLimit(QUESTION_BATCH_SIZE)
                    })
                  }}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    filter === value
                      ? 'bg-accent text-accent-ink'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  {label}
                  {value === 'needs-review' && (
                    <span className="ml-1 opacity-80">
                      ({needsReviewCount})
                    </span>
                  )}
                </button>
              ))}
            </div>
            <div className="flex w-full items-center gap-2 sm:max-w-sm">
              <label className="relative block flex-1">
                <Search
                  size={15}
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
                />
                <input
                  type="text"
                  value={searchText}
                  onChange={(event) => {
                    setSearchText(event.target.value)
                    setRenderLimit(QUESTION_BATCH_SIZE)
                  }}
                  placeholder="Tìm câu hỏi, đáp án, chương..."
                  aria-label="Tìm kiếm câu hỏi"
                  className="w-full rounded-xl border border-line bg-surface py-2 pl-9 pr-8 text-xs outline-none transition focus:border-accent"
                />
                {searchText.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchText('')
                      setRenderLimit(QUESTION_BATCH_SIZE)
                    }}
                    aria-label="Xóa từ khóa tìm kiếm"
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-0.5 text-muted hover:bg-app-bg hover:text-ink"
                  >
                    <X size={13} aria-hidden="true" />
                  </button>
                )}
              </label>
              {(searchText.trim().length > 0 || filter !== 'all') && (
                <span className="shrink-0 text-xs font-medium tabular-nums text-muted">
                  {visibleQuestions.length} câu
                </span>
              )}
              {hasMoreQuestions && (
                <button
                  type="button"
                  onClick={() => setRenderLimit(visibleQuestions.length)}
                  className="shrink-0 whitespace-nowrap rounded-lg bg-accent-soft px-2.5 py-1.5 text-xs font-semibold text-accent transition hover:bg-accent-soft/80"
                >
                  Hiện tất cả ({visibleQuestions.length})
                </button>
              )}
            </div>
          </div>

          {error && (
            <p
              className="mt-3 rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
              role="alert"
            >
              {error}
            </p>
          )}
          {publishNotice && (
            <p
              className="mt-3 rounded-xl border border-accent/30 bg-accent/10 px-3 py-2 text-sm text-ink"
              role="status"
            >
              {publishNotice}
            </p>
          )}
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {quiz.unparsedBlocks.length > 0 && (
          <section className="mb-5 overflow-hidden rounded-2xl border border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
            <button
              type="button"
              onClick={() => setShowUnparsed((shown) => !shown)}
              aria-expanded={showUnparsed}
              className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
            >
              <span className="text-sm font-semibold">
                Có {quiz.unparsedBlocks.length} đoạn văn bản chưa tách được tự
                động
              </span>
              {showUnparsed ? (
                <ChevronUp size={18} aria-hidden="true" />
              ) : (
                <ChevronDown size={18} aria-hidden="true" />
              )}
            </button>
            {showUnparsed && (
              <div className="space-y-3 border-t border-amber-300/70 p-4 dark:border-amber-900">
                {quiz.unparsedBlocks.map((block, index) => (
                  <article
                    key={`${index}-${block.slice(0, 24)}`}
                    className="rounded-xl border border-amber-300/70 bg-surface/70 p-3 dark:border-amber-900 dark:bg-black/10"
                  >
                    <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words font-sans text-sm leading-6">
                      {block}
                    </pre>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => addQuestionFromUnparsed(index)}
                        className="rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink transition hover:bg-accent-hover"
                      >
                        Tạo thành câu hỏi mới
                      </button>
                      <button
                        type="button"
                        onClick={() => discardUnparsedBlock(index)}
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-400 px-3 py-1.5 text-xs font-medium transition hover:bg-amber-100 dark:hover:bg-amber-900/30"
                      >
                        <X size={13} aria-hidden="true" />
                        Bỏ qua / Xóa
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

        <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
          <div className="min-w-0 flex-1">
            <div
              className={
                isPdfSplitOpen && sourcePdfBlob
                  ? 'grid h-[calc(100vh-18rem)] min-h-[24rem] grid-cols-1 grid-rows-2 gap-4 lg:grid-cols-2 lg:grid-rows-1'
                  : ''
              }
            >
              {isPdfSplitOpen && sourcePdfBlob && (
                <div className="relative min-h-0 overflow-hidden rounded-2xl [&>div]:!absolute [&>div]:!inset-0 [&>div]:!z-0 [&>div]:!bg-transparent [&>div]:!p-0 [&>div>section]:!h-full [&>div>section]:!max-w-none [&>div>section]:!rounded-none">
                  <PdfSnipViewer
                    pdfBlob={sourcePdfBlob}
                    hasFocusedQuestion={focusedQuestionId !== null}
                    onSnipComplete={handlePdfSnip}
                    onClose={() => setIsPdfSplitOpen(false)}
                  />
                </div>
              )}
              <div
                className={
                  isPdfSplitOpen && sourcePdfBlob
                    ? 'min-h-0 overflow-y-auto pr-1'
                    : ''
                }
              >
                {visibleQuestions.length === 0 ? (
                  <div className="rounded-3xl border border-dashed border-line bg-surface p-10 text-center">
                    <p className="text-sm text-muted">
                      {quiz.questions.length === 0
                        ? 'Chưa có câu hỏi. Hãy thêm câu hỏi mới hoặc chuyển một đoạn văn bản chưa tách được.'
                        : 'Không có câu hỏi phù hợp với bộ lọc hiện tại.'}
                    </p>
                  </div>
                ) : (
                  <div
                    className={`space-y-4 transition-opacity duration-150 ${
                      isFilterPending ? 'opacity-70' : 'opacity-100'
                    }`}
                  >
                    {renderedQuestions.map((question) => {
                      const originalIndex =
                        originalIndexById.get(question.id) ?? 0
                      const actions = questionCardActions[question.id]
                      return (
                        <div
                          key={question.id}
                          id={`question-card-${question.id}`}
                          className="scroll-mt-4 lg:scroll-mt-44"
                          ref={(element) => {
                            if (element) {
                              cardElements.current[question.id] = element
                            } else {
                              delete cardElements.current[question.id]
                            }
                          }}
                        >
                          <QuestionEditorCard
                            question={question}
                            index={originalIndex + 1}
                            isFocused={focusedQuestionId === question.id}
                            mediaMap={mediaMap}
                            onFocus={actions.onFocus}
                            onChange={updateQuestion}
                            onAddMedia={addMedia}
                            onRemoveMedia={removeMedia}
                            onDeleteQuestion={actions.onDeleteQuestion}
                            canMergeUp={originalIndex > 0}
                            onMergeUp={actions.onMergeUp}
                          />
                        </div>
                      )
                    })}
                    {hasMoreQuestions && (
                      <div
                        ref={loadMoreSentinelRef}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-3 text-xs text-muted"
                      >
                        <span className="tabular-nums">
                          Đang hiển thị {renderedQuestions.length} /{' '}
                          {visibleQuestions.length} câu hỏi
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setRenderLimit((prev) =>
                                Math.min(
                                  visibleQuestions.length,
                                  prev + QUESTION_BATCH_SIZE,
                                ),
                              )
                            }
                            className="rounded-lg border border-line bg-surface-subtle px-3 py-1.5 font-medium text-ink transition hover:border-accent hover:text-accent"
                          >
                            Tải thêm{' '}
                            {Math.min(
                              QUESTION_BATCH_SIZE,
                              visibleQuestions.length - renderedQuestions.length,
                            )}{' '}
                            câu
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenderLimit(visibleQuestions.length)}
                            className="rounded-lg bg-accent-soft px-3 py-1.5 font-semibold text-accent transition hover:bg-accent-soft/80"
                          >
                            Hiển thị tất cả
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {quiz.questions.length > 0 && (
            <AnswerGridSidebar
              questions={quiz.questions}
              answeredCount={answeredCount}
              activeFocusedQuestionId={activeFocusedQuestionId}
              showAnswerGrid={showAnswerGrid}
              onToggleGrid={() => setShowAnswerGrid((shown) => !shown)}
              onSelectQuestion={navigateToQuestion}
            />
          )}
        </div>
      </div>

      {showAnswerDialog && (
        <div
          className="fixed inset-0 z-30 flex items-center justify-center bg-black/40 p-4"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setShowAnswerDialog(false)
            }
          }}
        >
          <section
            aria-labelledby="bulk-answer-title"
            aria-modal="true"
            className="w-full max-w-lg rounded-3xl border border-line bg-surface p-6 text-ink shadow-2xl"
            role="dialog"
          >
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2 id="bulk-answer-title" className="text-lg font-semibold">
                  Nhập chuỗi đáp án
                </h2>
                <p className="mt-1 text-xs text-muted">
                  Ví dụ: 1A 2B 3C hoặc ABCD...
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAnswerDialog(false)}
                aria-label="Đóng hộp thoại"
                className="rounded-lg p-2 text-muted hover:bg-app-bg hover:text-ink"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <textarea
              value={answerInput}
              onChange={(event) => setAnswerInput(event.target.value)}
              rows={4}
              autoFocus
              placeholder="1.A 2-B 3:C 4D"
              className="w-full resize-y rounded-xl border border-line bg-app-bg px-3 py-2.5 text-sm outline-none focus:border-accent"
            />
            {answerAppliedCount !== null && (
              <p className="mt-3 text-sm text-accent" role="status">
                Đã áp dụng {answerAppliedCount} đáp án.
              </p>
            )}
            {answerErrors.length > 0 && (
              <ul className="mt-3 space-y-1 text-sm text-amber-800 dark:text-amber-200">
                {answerErrors.map((answerError, index) => (
                  <li key={`${index}-${answerError}`}>{answerError}</li>
                ))}
              </ul>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAnswerDialog(false)}
                className="rounded-xl border border-line px-4 py-2 text-sm font-medium hover:border-accent"
              >
                Đóng
              </button>
              <button
                type="button"
                onClick={applyAnswerKey}
                className="inline-flex items-center gap-2 rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-accent-ink transition hover:bg-accent-hover"
              >
                <ClipboardPaste size={15} aria-hidden="true" />
                Áp dụng đáp án
              </button>
            </div>
          </section>
        </div>
      )}
    </main>
  )
}

export default QuizReviewPage

const AnswerGridSidebar = memo(function AnswerGridSidebar({
  questions,
  answeredCount,
  activeFocusedQuestionId,
  showAnswerGrid,
  onToggleGrid,
  onSelectQuestion,
}: {
  questions: Question[]
  answeredCount: number
  activeFocusedQuestionId: string | null
  showAnswerGrid: boolean
  onToggleGrid: () => void
  onSelectQuestion: (questionId: string) => void
}) {
  return (
    <aside
      aria-label="Bảng đáp án"
      className="order-first w-full shrink-0 rounded-2xl border border-line bg-surface p-3 lg:sticky lg:top-44 lg:order-last lg:w-64 lg:max-h-[calc(100vh-12rem)] lg:overflow-y-auto"
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onToggleGrid}
          aria-expanded={showAnswerGrid}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink transition hover:text-accent"
        >
          <span>
            Khung đáp án ({answeredCount}/{questions.length})
          </span>
          {showAnswerGrid ? (
            <ChevronUp size={15} aria-hidden="true" />
          ) : (
            <ChevronDown size={15} aria-hidden="true" />
          )}
        </button>
      </div>
      {showAnswerGrid && (
        <div className="mt-2.5 grid grid-cols-5 gap-1.5 sm:grid-cols-8 lg:grid-cols-4">
          {questions.map((question, index) => {
            const optionIndex = question.correctOptionId
              ? question.options.findIndex(
                  (option) => option.id === question.correctOptionId,
                )
              : -1
            const answerLetter =
              optionIndex >= 0 ? String.fromCharCode(65 + optionIndex) : ''
            const label = `${index + 1}.${answerLetter}`
            const isAnswered = optionIndex >= 0
            const isFocused = activeFocusedQuestionId === question.id

            return (
              <button
                key={question.id}
                type="button"
                onClick={() => onSelectQuestion(question.id)}
                title={
                  isAnswered
                    ? `Câu ${index + 1}: Đáp án ${answerLetter}`
                    : `Câu ${index + 1}: Chưa có đáp án`
                }
                className={`rounded-lg border px-1.5 py-1 text-center text-xs tabular-nums transition ${
                  isAnswered
                    ? 'border-accent/40 bg-accent-soft font-semibold text-accent hover:bg-accent-soft/80'
                    : 'border-line bg-app-bg font-medium text-muted hover:border-accent/50 hover:text-ink'
                } ${isFocused ? 'ring-2 ring-accent ring-offset-1 ring-offset-surface' : ''}`}
              >
                {label}
              </button>
            )
          })}
        </div>
      )}
    </aside>
  )
})
