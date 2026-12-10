import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  AlertTriangle,
  ArrowUp,
  Check,
  Eye,
  EyeOff,
  ImagePlus,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react'
import type { ClipboardEvent } from 'react'
import type { MediaAsset, Option, Question } from '../types/quiz'
import { useMediaUrls } from '../hooks/useMediaUrls'
import { createNewOption } from '../utils/quizEditorHelpers'
import { sanitizeQuizHtml } from '../utils/sanitizeHtml'

interface QuestionEditorCardProps {
  question: Question
  index: number
  isFocused: boolean
  mediaMap: Record<string, MediaAsset>
  onFocus: () => void
  onChange: (updatedQuestion: Question) => void
  onAddMedia: (file: File) => Promise<string>
  onRemoveMedia: (imageId: string) => Promise<void>
  onDeleteQuestion: () => void
  canMergeUp?: boolean
  onMergeUp?: () => void
}

interface QuestionDraft {
  section: string
  displayHtml: string
  optionDisplayHtml: Record<string, string>
}

interface QuestionDraftState {
  question: Question
  value: QuestionDraft
}

const EMPTY_MEDIA_ASSETS: MediaAsset[] = []

const SUPPORTS_FIELD_SIZING =
  typeof CSS !== 'undefined' &&
  typeof CSS.supports === 'function' &&
  CSS.supports('field-sizing', 'content')

function resizeTextareaIfNeeded(textarea: HTMLTextAreaElement | null): void {
  if (!textarea || SUPPORTS_FIELD_SIZING) return
  textarea.style.height = 'auto'
  textarea.style.height = `${textarea.scrollHeight}px`
}

function createQuestionDraft(question: Question): QuestionDraft {
  return {
    section: question.section ?? '',
    displayHtml: question.displayHtml,
    optionDisplayHtml: Object.fromEntries(
      question.options.map((option) => [option.id, option.displayHtml]),
    ),
  }
}

function equalStringArrays(left: string[], right: string[]): boolean {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  )
}

function equalOptions(left: Option[], right: Option[]): boolean {
  return (
    left.length === right.length &&
    left.every((option, index) => {
      const other = right[index]
      return (
        other !== undefined &&
        option.id === other.id &&
        option.label === other.label &&
        option.rawText === other.rawText &&
        option.displayHtml === other.displayHtml &&
        option.isAutoDetectedCorrect === other.isAutoDetectedCorrect &&
        equalStringArrays(option.imageIds, other.imageIds)
      )
    })
  )
}

function equalQuestions(left: Question, right: Question): boolean {
  return (
    left === right ||
    (left.id === right.id &&
      left.orderIndex === right.orderIndex &&
      left.originalNumber === right.originalNumber &&
      left.section === right.section &&
      left.rawText === right.rawText &&
      left.displayHtml === right.displayHtml &&
      left.correctOptionId === right.correctOptionId &&
      left.lockShuffleOptions === right.lockShuffleOptions &&
      left.confidenceScore === right.confidenceScore &&
      equalStringArrays(left.imageIds, right.imageIds) &&
      equalStringArrays(left.parseWarnings, right.parseWarnings) &&
      equalOptions(left.options, right.options))
  )
}

function getQuestionImageIds(question: Question): string[] {
  return Array.from(
    new Set([
      ...question.imageIds,
      ...question.options.flatMap((option) => option.imageIds),
    ]),
  )
}

function equalRelatedMedia(
  leftQuestion: Question,
  leftMedia: Record<string, MediaAsset>,
  rightMedia: Record<string, MediaAsset>,
): boolean {
  return getQuestionImageIds(leftQuestion).every((imageId) => {
    const leftAsset = leftMedia[imageId]
    const rightAsset = rightMedia[imageId]
    return (
      leftAsset === rightAsset ||
      (leftAsset !== undefined &&
        rightAsset !== undefined &&
        leftAsset.id === rightAsset.id &&
        leftAsset.blob === rightAsset.blob &&
        leftAsset.mimeType === rightAsset.mimeType &&
        leftAsset.width === rightAsset.width &&
        leftAsset.height === rightAsset.height)
    )
  })
}

function arePropsEqual(
  previous: QuestionEditorCardProps,
  next: QuestionEditorCardProps,
): boolean {
  return (
    previous.index === next.index &&
    previous.isFocused === next.isFocused &&
    previous.canMergeUp === next.canMergeUp &&
    equalQuestions(previous.question, next.question) &&
    equalRelatedMedia(previous.question, previous.mediaMap, next.mediaMap) &&
    previous.onFocus === next.onFocus &&
    previous.onChange === next.onChange &&
    previous.onAddMedia === next.onAddMedia &&
    previous.onRemoveMedia === next.onRemoveMedia &&
    previous.onDeleteQuestion === next.onDeleteQuestion &&
    previous.onMergeUp === next.onMergeUp
  )
}

function MediaThumbnail({
  asset,
  objectUrl,
  onRemove,
}: {
  asset: MediaAsset
  objectUrl: string | undefined
  onRemove: () => void
}) {
  return (
    <figure className="relative size-28 overflow-hidden rounded-xl border border-line bg-app-bg sm:size-32">
      {objectUrl && (
        <img
          src={objectUrl}
          alt={`Ảnh đính kèm ${asset.id}`}
          className="size-full object-contain p-1"
        />
      )}
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Gỡ ảnh ${asset.id}`}
        title="Gỡ ảnh"
        className="absolute right-1 top-1 flex size-7 items-center justify-center rounded-full bg-black/70 text-white transition hover:bg-red-600"
      >
        <X size={15} aria-hidden="true" />
      </button>
    </figure>
  )
}

function QuestionEditorCardComponent({
  question,
  index,
  isFocused,
  mediaMap,
  onFocus,
  onChange,
  onAddMedia,
  onRemoveMedia,
  onDeleteQuestion,
  canMergeUp,
  onMergeUp,
}: QuestionEditorCardProps) {
  const [showOriginal, setShowOriginal] = useState(false)
  const [showPreview, setShowPreview] = useState(false)
  const [mediaBusy, setMediaBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [inputKey, setInputKey] = useState(0)
  const imageInput = useRef<HTMLInputElement>(null)
  const mediaOperation = useRef(false)
  const questionContent = useRef<HTMLTextAreaElement>(null)
  const [draftState, setDraftState] = useState<QuestionDraftState>(() => ({
    question,
    value: createQuestionDraft(question),
  }))
  const draft = useMemo(
    () =>
      draftState.question === question
        ? draftState.value
        : createQuestionDraft(question),
    [draftState, question],
  )
  const draftRef = useRef(draft)
  const questionRef = useRef(question)
  const onChangeRef = useRef(onChange)
  const draftDirty = useRef(false)
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const relatedMediaAssets = useMemo(() => {
    const ids = getQuestionImageIds(question)
    if (ids.length === 0) return EMPTY_MEDIA_ASSETS
    const filtered = ids
      .map((imageId) => mediaMap[imageId])
      .filter(
        (asset): asset is MediaAsset =>
          asset !== undefined && asset.mimeType.startsWith('image/'),
      )
    return filtered.length > 0 ? filtered : EMPTY_MEDIA_ASSETS
  }, [mediaMap, question])
  const mediaUrls = useMediaUrls(relatedMediaAssets)
  const hasCorrectAnswer =
    question.correctOptionId !== null &&
    question.options.some((option) => option.id === question.correctOptionId)

  const attachedImageIds = useMemo(() => {
    const ids = getQuestionImageIds(question)
    if (ids.length === 0) return []
    return ids.filter((imageId) => {
      const asset = mediaMap[imageId]
      return !asset || asset.mimeType.startsWith('image/')
    })
  }, [mediaMap, question])

  useLayoutEffect(() => {
    onChangeRef.current = onChange
    questionRef.current = question
    if (draftState.question !== question) {
      if (debounceTimer.current !== null) {
        clearTimeout(debounceTimer.current)
        debounceTimer.current = null
      }
      draftRef.current = draft
      draftDirty.current = false
    }
  }, [draft, draftState.question, onChange, question])

  useEffect(
    () => () => {
      if (debounceTimer.current !== null) {
        clearTimeout(debounceTimer.current)
        debounceTimer.current = null
      }
      if (draftDirty.current) {
        draftDirty.current = false
        const currentQuestion = questionRef.current
        const updatedQuestion = applyDraft(currentQuestion, draftRef.current)
        if (!equalQuestions(currentQuestion, updatedQuestion)) {
          onChangeRef.current(updatedQuestion)
        }
      }
    },
    [],
  )

  function applyDraft(
    currentQuestion: Question,
    currentDraft: QuestionDraft,
  ): Question {
    return {
      ...currentQuestion,
      section: currentDraft.section || undefined,
      displayHtml: currentDraft.displayHtml,
      options: currentQuestion.options.map((option) => ({
        ...option,
        displayHtml:
          currentDraft.optionDisplayHtml[option.id] ?? option.displayHtml,
      })),
    }
  }

  function commitDraft(): void {
    if (!draftDirty.current) return
    draftDirty.current = false
    if (debounceTimer.current !== null) {
      clearTimeout(debounceTimer.current)
      debounceTimer.current = null
    }
    const currentQuestion = questionRef.current
    const updatedQuestion = applyDraft(currentQuestion, draftRef.current)
    if (equalQuestions(currentQuestion, updatedQuestion)) return
    questionRef.current = updatedQuestion
    setDraftState({ question: updatedQuestion, value: draftRef.current })
    onChange(updatedQuestion)
  }

  function updateDraft(
    update: (currentDraft: QuestionDraft) => QuestionDraft,
  ): void {
    const nextDraft = update(draftRef.current)
    draftRef.current = nextDraft
    draftDirty.current = true
    setDraftState({ question: questionRef.current, value: nextDraft })
    if (debounceTimer.current !== null) {
      clearTimeout(debounceTimer.current)
    }
    debounceTimer.current = setTimeout(commitDraft, 300)
  }

  function updateQuestion(patch: Partial<Question>): void {
    draftDirty.current = false
    if (debounceTimer.current !== null) {
      clearTimeout(debounceTimer.current)
      debounceTimer.current = null
    }
    const updatedQuestion = {
      ...applyDraft(questionRef.current, draftRef.current),
      ...patch,
    }
    questionRef.current = updatedQuestion
    draftRef.current = createQuestionDraft(updatedQuestion)
    setDraftState({
      question: updatedQuestion,
      value: draftRef.current,
    })
    onChange(updatedQuestion)
  }

  async function addMediaFiles(files: File[]): Promise<void> {
    const imageFiles = files.filter((file) => file.type.startsWith('image/'))
    if (imageFiles.length === 0 || mediaOperation.current) return

    mediaOperation.current = true
    setMediaBusy(true)
    setError(null)
    const addedIds: string[] = []

    try {
      for (const file of imageFiles) {
        addedIds.push(await onAddMedia(file))
      }
      updateQuestion({
        imageIds: Array.from(
          new Set([...questionRef.current.imageIds, ...addedIds]),
        ),
      })
    } catch (cause) {
      const cleanupErrors: string[] = []
      for (const imageId of addedIds) {
        try {
          await onRemoveMedia(imageId)
        } catch (cleanupCause) {
          cleanupErrors.push(
            cleanupCause instanceof Error
              ? cleanupCause.message
              : String(cleanupCause),
          )
        }
      }
      const message =
        cause instanceof Error ? cause.message : 'Không thể thêm ảnh.'
      setError(
        cleanupErrors.length > 0
          ? `${message} Dọn ảnh tạm cũng thất bại: ${cleanupErrors.join('; ')}`
          : message,
      )
    } finally {
      mediaOperation.current = false
      setMediaBusy(false)
    }
  }

  async function removeMedia(imageId: string): Promise<void> {
    if (mediaOperation.current) return
    mediaOperation.current = true
    setMediaBusy(true)
    setError(null)

    try {
      await onRemoveMedia(imageId)
      const currentQuestion = questionRef.current
      updateQuestion({
        imageIds: currentQuestion.imageIds.filter((id) => id !== imageId),
        options: currentQuestion.options.map((option) => ({
          ...option,
          imageIds: option.imageIds.filter((id) => id !== imageId),
        })),
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Không thể gỡ ảnh.')
    } finally {
      mediaOperation.current = false
      setMediaBusy(false)
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLElement>): void {
    const files = Array.from(event.clipboardData.items)
      .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter((file): file is File => file !== null)

    if (files.length === 0) return
    event.preventDefault()
    void addMediaFiles(files)
  }

  function handleUploadChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ): void {
    const input = event.currentTarget
    const files = input.files ? Array.from(input.files) : []
    void addMediaFiles(files).finally(() => {
      setInputKey((key) => key + 1)
    })
  }

  function addOption(): void {
    try {
      const currentQuestion = applyDraft(questionRef.current, draftRef.current)
      updateQuestion({
        options: [
          ...currentQuestion.options,
          createNewOption(currentQuestion.options.length),
        ],
      })
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Không thể tạo phương án.')
    }
  }

  function removeOption(optionId: string): void {
    const currentQuestion = applyDraft(questionRef.current, draftRef.current)
    updateQuestion({
      options: currentQuestion.options.filter(
        (option) => option.id !== optionId,
      ),
      correctOptionId:
        currentQuestion.correctOptionId === optionId
          ? null
          : currentQuestion.correctOptionId,
    })
  }

  function restoreOriginal(): void {
    updateQuestion({ displayHtml: question.rawText })
    setShowOriginal(false)
  }

  return (
    <article
      className={`rounded-3xl border bg-surface p-4 text-ink shadow-sm transition sm:p-6 ${
        isFocused
          ? 'border-accent ring-2 ring-accent/20'
          : 'border-line hover:border-accent/40'
      }`}
      onClick={onFocus}
      onPaste={handlePaste}
    >
      <header className="flex flex-col gap-4 border-b border-line pb-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="rounded-lg bg-accent/10 px-2.5 py-1 text-sm font-semibold text-accent">
            Câu {index}
          </span>
          {question.originalNumber &&
            question.originalNumber !== `Câu ${index}` && (
              <span className="rounded-lg bg-app-bg px-2.5 py-1 text-xs text-muted">
                Gốc: {question.originalNumber}
              </span>
            )}
          <label className="sr-only" htmlFor={`question-section-${question.id}`}>
            Phần hoặc chương
          </label>
          <input
            id={`question-section-${question.id}`}
            type="text"
            value={draft.section}
            onChange={(event) =>
              updateDraft((currentDraft) => ({
                ...currentDraft,
                section: event.target.value,
              }))
            }
            onBlur={commitDraft}
            placeholder="Tên phần / chương"
            className="min-w-36 flex-1 rounded-lg border border-line bg-app-bg px-2.5 py-1.5 text-xs outline-none transition focus:border-accent"
          />
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {hasCorrectAnswer ? (
            <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-medium text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
              Đã có đáp án
            </span>
          ) : (
            <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              Chưa có đáp án
            </span>
          )}
          {canMergeUp === true && (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation()
                onMergeUp?.()
              }}
              title="Nối nội dung câu này vào cuối câu phía trên"
              className="inline-flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-xs font-medium text-muted transition hover:border-accent hover:text-accent"
            >
              <ArrowUp size={14} aria-hidden="true" />
              Gộp lên câu trên
            </button>
          )}
          <button
            type="button"
            onClick={onDeleteQuestion}
            aria-label={`Xóa câu ${index}`}
            title="Xóa câu hỏi"
            className="rounded-lg p-2 text-muted transition hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/30 dark:hover:text-red-300"
          >
            <Trash2 size={17} aria-hidden="true" />
          </button>
        </div>
      </header>

      {question.parseWarnings.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-2" aria-label="Cảnh báo phân tích">
          {question.parseWarnings.map((warning, warningIndex) => (
            <li
              key={`${warning}-${warningIndex}`}
              className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
            >
              <AlertTriangle size={12} aria-hidden="true" />
              {warning}
            </li>
          ))}
        </ul>
      )}

      <section className="mt-5">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor={`question-content-${question.id}`}
            className="text-sm font-semibold"
          >
            Nội dung câu hỏi
          </label>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowPreview((visible) => !visible)}
              aria-pressed={showPreview}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium transition ${
                showPreview
                  ? 'bg-accent/15 text-accent'
                  : 'text-muted hover:bg-app-bg hover:text-ink'
              }`}
            >
              {showPreview ? (
                <EyeOff size={14} aria-hidden="true" />
              ) : (
                <Eye size={14} aria-hidden="true" />
              )}
              {showPreview ? 'Ẩn xem trước' : 'Xem trước công thức'}
            </button>
            {question.displayHtml !== question.rawText && (
              <button
                type="button"
                onClick={() => setShowOriginal((visible) => !visible)}
                className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-accent transition hover:bg-accent/10"
              >
                {showOriginal ? (
                  <EyeOff size={14} aria-hidden="true" />
                ) : (
                  <Eye size={14} aria-hidden="true" />
                )}
                Xem / Khôi phục bản gốc
              </button>
            )}
          </div>
        </div>
        <textarea
          ref={questionContent}
          id={`question-content-${question.id}`}
          value={draft.displayHtml}
          onFocus={(event) => resizeTextareaIfNeeded(event.currentTarget)}
          onChange={(event) => {
            resizeTextareaIfNeeded(event.currentTarget)
            updateDraft((currentDraft) => ({
              ...currentDraft,
              displayHtml: event.target.value,
            }))
          }}
          onBlur={commitDraft}
          rows={3}
          spellCheck={false}
          className="min-h-24 w-full resize-y [field-sizing:content] rounded-2xl border border-line bg-app-bg px-4 py-3 text-sm leading-6 outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
        />
        {showPreview && (
          <div className="mt-3 rounded-2xl border border-line bg-app-bg/70 p-4">
            <p className="mb-2 text-xs font-semibold text-muted">
              Xem trước hiển thị (HTML / MathML)
            </p>
            <div
              className="quiz-content text-sm leading-7 text-ink"
              dangerouslySetInnerHTML={{
                __html: sanitizeQuizHtml(draft.displayHtml),
              }}
            />
          </div>
        )}
        {showOriginal && (
          <div className="mt-3 rounded-2xl border border-accent/30 bg-accent/5 p-4">
            <div className="mb-2 flex items-center justify-between gap-3">
              <p className="text-xs font-semibold text-accent">
                Văn bản nguyên gốc
              </p>
              <button
                type="button"
                onClick={restoreOriginal}
                className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-accent transition hover:bg-accent/10"
              >
                <RotateCcw size={13} aria-hidden="true" />
                Khôi phục bản gốc
              </button>
            </div>
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words font-sans text-sm leading-6 text-ink">
              {question.rawText}
            </pre>
          </div>
        )}
      </section>

      <section className="mt-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Phương án trả lời</h3>
          <button
            type="button"
            onClick={() => imageInput.current?.click()}
            disabled={mediaBusy}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-xs font-medium text-muted transition hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-50"
          >
            <ImagePlus size={14} aria-hidden="true" />
            {mediaBusy ? 'Đang xử lý ảnh…' : 'Thêm ảnh'}
          </button>
          <input
            key={inputKey}
            ref={imageInput}
            type="file"
            accept="image/*"
            multiple
            className="sr-only"
            onChange={handleUploadChange}
          />
        </div>

        <div className="space-y-3">
          {question.options.map((option) => {
            const isCorrect = question.correctOptionId === option.id

            return (
              <div
                key={option.id}
                className={`flex items-start gap-3 rounded-2xl border p-3 transition sm:p-4 ${
                  isCorrect
                    ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/20'
                    : 'border-line bg-surface'
                }`}
              >
                <button
                  type="button"
                  onClick={() =>
                    updateQuestion({ correctOptionId: option.id })
                  }
                  aria-label={`Đặt phương án ${option.label} làm đáp án đúng`}
                  aria-pressed={isCorrect}
                  title={
                    isCorrect
                      ? 'Đáp án đúng'
                      : 'Chọn làm đáp án đúng'
                  }
                  className={`mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full border text-sm font-semibold transition ${
                    isCorrect
                      ? 'border-emerald-600 bg-emerald-600 text-white'
                      : 'border-line bg-app-bg text-muted hover:border-accent hover:text-accent'
                  }`}
                >
                  {isCorrect ? (
                    <Check size={16} aria-hidden="true" />
                  ) : (
                    option.label
                  )}
                </button>

                <textarea
                  value={
                    draft.optionDisplayHtml[option.id] ?? option.displayHtml
                  }
                  onFocus={(event) => resizeTextareaIfNeeded(event.currentTarget)}
                  onChange={(event) => {
                    resizeTextareaIfNeeded(event.currentTarget)
                    updateDraft((currentDraft) => ({
                      ...currentDraft,
                      optionDisplayHtml: {
                        ...currentDraft.optionDisplayHtml,
                        [option.id]: event.target.value,
                      },
                    }))
                  }}
                  onBlur={commitDraft}
                  rows={2}
                  spellCheck={false}
                  aria-label={`Nội dung phương án ${option.label}`}
                  placeholder={`Nội dung phương án ${option.label}`}
                  className="min-h-12 min-w-0 flex-1 resize-y [field-sizing:content] rounded-xl border border-line bg-app-bg px-3 py-2 text-sm leading-6 outline-none transition focus:border-accent"
                />
                <button
                  type="button"
                  onClick={() => removeOption(option.id)}
                  aria-label={`Xóa phương án ${option.label}`}
                  title="Xóa phương án"
                  className="rounded-lg p-2 text-muted transition hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/30 dark:hover:text-red-300"
                >
                  <Trash2 size={16} aria-hidden="true" />
                </button>
              </div>
            )
          })}
        </div>

        <button
          type="button"
          onClick={addOption}
          className="mt-3 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-sm font-medium text-accent transition hover:bg-accent/10"
        >
          <Plus size={16} aria-hidden="true" />
          Thêm phương án
        </button>
      </section>

      {attachedImageIds.length > 0 && (
        <section className="mt-5 border-t border-line pt-4">
          <h3 className="text-sm font-semibold">Ảnh đính kèm</h3>
          <div className="mt-3 flex flex-wrap gap-3">
            {attachedImageIds.map((imageId) => {
              const asset = mediaMap[imageId]
              if (!asset) {
                return (
                  <p key={imageId} className="text-sm text-muted">
                    Không tìm thấy ảnh: {imageId}
                  </p>
                )
              }

              return (
                <MediaThumbnail
                  key={imageId}
                  asset={asset}
                  objectUrl={mediaUrls[imageId]}
                  onRemove={() => void removeMedia(imageId)}
                />
              )
            })}
          </div>
          <p className="mt-2 text-xs text-muted">
            Có thể dán ảnh trực tiếp vào thẻ câu hỏi bằng Ctrl+V.
          </p>
        </section>
      )}

      <footer className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-muted">
          <input
            type="checkbox"
            checked={question.lockShuffleOptions}
            onChange={(event) =>
              updateQuestion({ lockShuffleOptions: event.target.checked })
            }
            className="size-4 accent-[var(--accent)]"
          />
          Khóa đảo thứ tự đáp án
        </label>
        {error && (
          <p className="w-full text-sm text-red-700 dark:text-red-300" role="alert">
            {error}
          </p>
        )}
      </footer>
    </article>
  )
}

export const QuestionEditorCard = memo(
  QuestionEditorCardComponent,
  arePropsEqual,
)

export default QuestionEditorCard
