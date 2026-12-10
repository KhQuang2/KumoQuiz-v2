import { memo, useMemo, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  Check,
  CircleHelp,
  RotateCcw,
  TriangleAlert,
  X,
} from 'lucide-react'
import { ImageLightbox } from '../components/ImageLightbox'
import type { MediaAsset, Question, Quiz, QuizAttempt } from '../types/quiz'
import { useMediaUrls } from '../hooks/useMediaUrls'
import { calculateScore } from '../utils/quizSession'
import { sanitizeQuizHtml } from '../utils/sanitizeHtml'

interface QuizResultPageProps {
  quiz: Quiz
  mediaAssets: MediaAsset[]
  attempt: QuizAttempt
  sessionQuestions: Question[]
  themeControl?: ReactNode
  onRetryWrong: (wrongQuestionIds: string[]) => void
  onRetryAll: () => void
  onBackToHome: () => void
}

type ResultFilter = 'all' | 'wrong' | 'flagged'

function formatDuration(milliseconds: number): string {
  const totalSeconds = Math.floor(Math.max(0, milliseconds) / 1000)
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

export function QuizResultPage({
  quiz,
  mediaAssets,
  attempt,
  sessionQuestions,
  themeControl,
  onRetryWrong,
  onRetryAll,
  onBackToHome,
}: QuizResultPageProps) {
  const [filter, setFilter] = useState<ResultFilter>('all')
  const [zoomedImageSrc, setZoomedImageSrc] = useState<string | null>(null)
  const score = useMemo(
    () => calculateScore(sessionQuestions, attempt.answers),
    [attempt.answers, sessionQuestions],
  )
  const mediaById = useMemo(
    () => new Map(mediaAssets.map((asset) => [asset.id, asset])),
    [mediaAssets],
  )
  const mediaUrls = useMediaUrls(mediaAssets)
  const flaggedIds = useMemo(
    () => new Set(attempt.flaggedQuestionIds),
    [attempt.flaggedQuestionIds],
  )
  const wrongIds = useMemo(
    () => new Set(score.wrongQuestionIds),
    [score.wrongQuestionIds],
  )
  const retryQuestionIds = useMemo(
    () =>
      sessionQuestions
        .filter((question) => {
          const answer = attempt.answers[question.id]
          return (
            answer === undefined ||
            answer === '' ||
            answer !== question.correctOptionId
          )
        })
        .map((question) => question.id),
    [attempt.answers, sessionQuestions],
  )

  const filteredQuestions = useMemo(
    () =>
      sessionQuestions.filter((question) => {
        if (filter === 'wrong') return wrongIds.has(question.id)
        if (filter === 'flagged') return flaggedIds.has(question.id)
        return true
      }),
    [filter, flaggedIds, sessionQuestions, wrongIds],
  )

  const duration =
    attempt.finishedAt === undefined
      ? '—'
      : formatDuration(attempt.finishedAt - attempt.startedAt)

  function optionClassName(question: Question, optionId: string): string {
    const selectedOptionId = attempt.answers[question.id]
    const isSelected = selectedOptionId === optionId
    const isCorrect = question.correctOptionId === optionId

    if (isCorrect) {
      return 'border-emerald-500 bg-emerald-50 text-emerald-950 dark:bg-emerald-950/30 dark:text-emerald-100'
    }
    if (isSelected) {
      return question.correctOptionId === null
        ? 'border-amber-400 bg-amber-50 text-amber-950 dark:bg-amber-950/30 dark:text-amber-100'
        : 'border-red-400 bg-red-50 text-red-950 dark:bg-red-950/30 dark:text-red-100'
    }
    return 'border-line bg-surface text-ink'
  }

  return (
    <main className="min-h-screen bg-app-bg px-4 py-8 text-ink sm:px-6 sm:py-12">
      <div className="mx-auto max-w-5xl">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-muted">Kết quả làm bài</p>
            <h1 className="font-display mt-0.5 truncate text-xl font-bold sm:text-2xl">
              {quiz.title}
            </h1>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {themeControl}
            <button
              type="button"
              onClick={onBackToHome}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-sm font-medium transition hover:border-accent hover:text-accent"
            >
              <ArrowLeft size={16} aria-hidden="true" />
              Về thư viện đề
            </button>
          </div>
        </header>

        <section
          aria-labelledby="score-summary-title"
          className="mb-8 rounded-3xl border border-line bg-surface p-6 shadow-sm sm:p-8"
        >
          <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
            <div className="flex items-center gap-5">
              <div className="flex size-28 shrink-0 flex-col items-center justify-center rounded-3xl bg-accent-soft text-accent ring-1 ring-accent-border">
                <span className="text-xs font-semibold tracking-wide uppercase">
                  Điểm
                </span>
                <span className="font-display text-4xl font-bold tabular-nums leading-tight">
                  {score.scoreOn10.toFixed(2)}
                </span>
                <span className="text-xs tabular-nums">/ 10</span>
              </div>
              <div>
                <p className="text-sm font-medium text-muted">
                  {attempt.mode === 'practice' ? 'Luyện tập' : 'Thi thử'}
                </p>
                <h2
                  id="score-summary-title"
                  className="mt-1 text-xl font-semibold"
                >
                  Hoàn thành bài làm
                </h2>
                <p className="mt-1 text-sm text-muted">
                  Thời gian: <span className="font-mono">{duration}</span>
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 md:min-w-[26rem]">
              <div className="rounded-2xl bg-app-bg p-3">
                <p className="text-xs text-muted">Đúng / Tổng</p>
                <p className="mt-1 text-lg font-semibold">
                  {score.correctCount}
                  <span className="text-sm font-normal text-muted">
                    {' '}
                    / {score.totalQuestions}
                  </span>
                </p>
              </div>
              <div className="rounded-2xl bg-red-50 p-3 text-red-900 dark:bg-red-950/30 dark:text-red-200">
                <p className="text-xs opacity-80">Câu sai</p>
                <p className="mt-1 text-lg font-semibold">{score.wrongCount}</p>
              </div>
              <div className="rounded-2xl bg-amber-50 p-3 text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
                <p className="text-xs opacity-80">Chưa làm</p>
                <p className="mt-1 text-lg font-semibold">
                  {score.unansweredCount}
                </p>
              </div>
              <div className="rounded-2xl bg-emerald-50 p-3 text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200">
                <p className="text-xs opacity-80">Tổng câu</p>
                <p className="mt-1 text-lg font-semibold">
                  {score.totalQuestions}
                </p>
              </div>
            </div>
          </div>

          <div className="mt-7 flex flex-wrap gap-2 border-t border-line pt-5">
            {retryQuestionIds.length > 0 && (
              <button
                type="button"
                onClick={() => onRetryWrong(retryQuestionIds)}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-accent-ink transition hover:bg-accent-hover"
              >
                <RotateCcw size={16} aria-hidden="true" />
                Làm lại các câu sai ({retryQuestionIds.length} câu)
              </button>
            )}
            <button
              type="button"
              onClick={onRetryAll}
              className="inline-flex items-center gap-2 rounded-xl border border-line px-4 py-2.5 text-sm font-medium transition hover:border-accent hover:text-accent"
            >
              <RotateCcw size={16} aria-hidden="true" />
              Làm lại toàn bộ đề
            </button>
            <button
              type="button"
              onClick={onBackToHome}
              className="inline-flex items-center gap-2 rounded-xl border border-line px-4 py-2.5 text-sm font-medium transition hover:border-accent hover:text-accent"
            >
              <ArrowLeft size={16} aria-hidden="true" />
              Về thư viện đề
            </button>
          </div>
        </section>

        <section aria-labelledby="answer-review-title">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 id="answer-review-title" className="text-xl font-semibold">
                Chi tiết từng câu
              </h2>
            </div>
            <div
              className="inline-flex flex-wrap rounded-xl border border-line bg-surface p-1"
              role="tablist"
              aria-label="Lọc câu hỏi"
            >
              {(
                [
                  ['all', 'Tất cả'],
                  ['wrong', 'Chỉ câu sai'],
                  ['flagged', 'Đã gắn cờ'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={filter === value}
                  onClick={() => setFilter(value)}
                  className={`rounded-lg px-3 py-2 text-sm font-medium transition ${
                    filter === value
                      ? 'bg-accent text-accent-ink'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {filteredQuestions.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-line bg-surface/70 px-5 py-10 text-center">
              <CircleHelp className="mx-auto text-muted" size={26} aria-hidden="true" />
              <p className="mt-3 text-sm text-muted">
                Không có câu hỏi phù hợp với bộ lọc này.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredQuestions.map((question, index) => {
                const selectedOptionId = attempt.answers[question.id]
                const answered =
                  selectedOptionId !== undefined && selectedOptionId !== ''
                const isWrong = wrongIds.has(question.id)
                const isFlagged = flaggedIds.has(question.id)

                return (
                  <article
                    key={question.id}
                    className="rounded-3xl border border-line bg-surface p-5 shadow-sm sm:p-7"
                  >
                    <div className="mb-4 flex flex-wrap items-center gap-2">
                      <span className="rounded-lg bg-app-bg px-2.5 py-1 text-xs font-semibold text-muted">
                        {question.originalNumber || `Câu ${index + 1}`}
                      </span>
                      {question.section && (
                        <span className="text-xs font-medium text-accent">
                          {question.section}
                        </span>
                      )}
                      {isWrong && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2.5 py-1 text-xs font-medium text-red-800 dark:bg-red-950/30 dark:text-red-200">
                          <X size={12} aria-hidden="true" />
                          Sai
                        </span>
                      )}
                      {!answered && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
                          <TriangleAlert size={12} aria-hidden="true" />
                          Chưa làm
                        </span>
                      )}
                      {isFlagged && (
                        <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                          Đã gắn cờ
                        </span>
                      )}
                    </div>

                    <div
                      className="quiz-content text-base leading-8"
                      dangerouslySetInnerHTML={{
                        __html: sanitizeQuizHtml(question.displayHtml),
                      }}
                    />
                    <QuestionImages
                      imageIds={question.imageIds}
                      mediaById={mediaById}
                      mediaUrls={mediaUrls}
                      onZoom={setZoomedImageSrc}
                    />

                    <div className="mt-5 grid gap-3 sm:grid-cols-2">
                      {question.options.map((option) => {
                        const selected = selectedOptionId === option.id
                        const correct =
                          question.correctOptionId !== null &&
                          question.correctOptionId === option.id

                        return (
                          <div
                            key={option.id}
                            className={`rounded-2xl border p-4 ${optionClassName(
                              question,
                              option.id,
                            )}`}
                          >
                            <div className="flex items-start gap-3">
                              <span className="flex size-7 shrink-0 items-center justify-center rounded-full border border-current/20 text-sm font-semibold">
                                {option.label}
                              </span>
                              <div
                                className="quiz-content min-w-0 flex-1 leading-7"
                                dangerouslySetInnerHTML={{
                                  __html: sanitizeQuizHtml(option.displayHtml),
                                }}
                              />
                              <div className="flex shrink-0 items-center gap-1">
                                {correct && (
                                  <span
                                    className="inline-flex items-center gap-1 text-xs font-semibold"
                                    aria-label="Đáp án đúng"
                                    title="Đáp án đúng"
                                  >
                                    <Check size={16} aria-hidden="true" />
                                    <span className="sr-only">Đáp án đúng</span>
                                  </span>
                                )}
                                {selected && !correct && (
                                  <span
                                    className="text-xs font-semibold"
                                    aria-label="Đáp án đã chọn"
                                    title="Bạn đã chọn"
                                  >
                                    <X size={16} aria-hidden="true" />
                                    <span className="sr-only">Bạn đã chọn</span>
                                  </span>
                                )}
                                {selected && correct && (
                                  <span className="sr-only">Bạn đã chọn</span>
                                )}
                              </div>
                            </div>
                            {selected && (
                              <p className="mt-2 text-xs font-medium">
                                Bạn đã chọn
                              </p>
                            )}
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
                    {question.correctOptionId === null && (
                      <p className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
                        Câu này chưa được gán đáp án đúng.
                      </p>
                    )}
                  </article>
                )
              })}
            </div>
          )}
        </section>
      </div>
      <ImageLightbox
        src={zoomedImageSrc}
        onClose={() => setZoomedImageSrc(null)}
      />
    </main>
  )
}

export default QuizResultPage
