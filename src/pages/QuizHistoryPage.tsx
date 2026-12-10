import { useEffect, useState, type ReactNode } from 'react'
import { ArrowLeft, Clock, Eye, History, LoaderCircle, Trash2 } from 'lucide-react'
import { db } from '../db/kumoDb'
import { getAllQuizzes } from '../db/quizRepo'
import type { Quiz, QuizAttempt } from '../types/quiz'

interface QuizHistoryPageProps {
  themeControl?: ReactNode
  onViewAttempt: (attempt: QuizAttempt) => void
  onBackToHome: () => void
}

function formatDateTime(timestamp: number): string {
  return new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(timestamp))
}

function formatDuration(start: number, end?: number): string {
  if (!end) return '—'
  const totalSeconds = Math.floor(Math.max(0, end - start) / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}p ${String(seconds).padStart(2, '0')}s`
}

export function QuizHistoryPage({
  themeControl,
  onViewAttempt,
  onBackToHome,
}: QuizHistoryPageProps) {
  const [attempts, setAttempts] = useState<QuizAttempt[]>([])
  const [quizTitles, setQuizTitles] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    void Promise.all([db.attempts.orderBy('startedAt').reverse().toArray(), getAllQuizzes()])
      .then(([allAttempts, allQuizzes]) => {
        if (!active) return
        setAttempts(allAttempts)
        setQuizTitles(
          Object.fromEntries(allQuizzes.map((quiz: Quiz) => [quiz.id, quiz.title])),
        )
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [])

  async function handleDeleteAttempt(id: string): Promise<void> {
    await db.attempts.delete(id)
    setAttempts((current) => current.filter((item) => item.id !== id))
  }

  async function handleClearAllAttempts(): Promise<void> {
    if (
      !window.confirm(
        'Bạn có chắc muốn xóa toàn bộ lịch sử làm bài? Hành động này không thể hoàn tác.',
      )
    ) {
      return
    }
    await db.attempts.clear()
    setAttempts([])
  }

  return (
    <main className="min-h-screen bg-app-bg px-4 py-8 text-ink sm:px-6 sm:py-10">
      <div className="mx-auto max-w-5xl">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBackToHome}
              aria-label="Về thư viện đề"
              className="rounded-xl border border-line bg-surface p-2 text-muted transition hover:border-accent hover:text-accent"
            >
              <ArrowLeft size={18} aria-hidden="true" />
            </button>
            <div className="min-w-0">
              <h1 className="font-display truncate text-xl font-bold sm:text-2xl">
                Lịch sử làm bài
              </h1>
              <p className="mt-0.5 text-xs text-muted">
                Theo dõi điểm số và xem lại đáp án các lượt đã hoàn thành.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {attempts.length > 0 && (
              <button
                type="button"
                onClick={() => void handleClearAllAttempts()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-red-300 bg-surface px-3 py-2 text-xs font-semibold text-red-700 transition hover:bg-red-50 dark:border-red-900 dark:text-red-300 dark:hover:bg-red-950/30"
              >
                <Trash2 size={14} aria-hidden="true" />
                Xóa tất cả
              </button>
            )}
            {themeControl}
          </div>
        </header>

        {loading ? (
          <div className="flex items-center justify-center gap-2 rounded-3xl border border-line bg-surface p-12 text-sm text-muted">
            <LoaderCircle className="animate-spin" size={18} />
            Đang tải lịch sử...
          </div>
        ) : attempts.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-line bg-surface/70 px-6 py-14 text-center">
            <History className="mx-auto text-muted" size={30} aria-hidden="true" />
            <h2 className="mt-3 font-semibold">Chưa có lịch sử làm bài</h2>
            <p className="mt-1 text-sm text-muted">
              Hoàn thành một bài luyện tập hoặc thi thử để xem lại kết quả tại đây.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {attempts.map((attempt) => {
              const title = quizTitles[attempt.quizId] ?? 'Bộ đề đã bị xóa'
              const quizExists = attempt.quizId in quizTitles

              return (
                <article
                  key={attempt.id}
                  className="flex flex-col justify-between gap-4 rounded-2xl border border-line bg-surface p-5 shadow-xs sm:flex-row sm:items-center"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-md bg-accent-soft px-2 py-0.5 text-xs font-semibold text-accent">
                        {attempt.mode === 'practice' ? 'Luyện tập' : 'Thi thử'}
                      </span>
                      <h2 className="min-w-0 break-words text-base font-bold sm:truncate">
                        {title}
                      </h2>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums text-muted">
                      <span>{formatDateTime(attempt.startedAt)}</span>
                      <span className="inline-flex items-center gap-1">
                        <Clock size={12} aria-hidden="true" />
                        {formatDuration(attempt.startedAt, attempt.finishedAt)}
                      </span>
                      <span>
                        Đã trả lời: {Object.keys(attempt.answers).length} câu
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-3 border-t border-line pt-3 sm:justify-end sm:border-t-0 sm:pt-0">
                    <div className="rounded-xl bg-app-bg px-3.5 py-2 text-center">
                      <span className="block text-xs font-medium text-muted">
                        Điểm
                      </span>
                      <span className="font-display text-lg font-bold tabular-nums text-accent">
                        {typeof attempt.score === 'number'
                          ? attempt.score.toFixed(2)
                          : '—'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      {quizExists && (
                        <button
                          type="button"
                          onClick={() => onViewAttempt(attempt)}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-line bg-surface-subtle px-3 py-2 text-xs font-medium text-ink transition hover:border-accent hover:text-accent"
                        >
                          <Eye size={14} aria-hidden="true" />
                          Xem lại
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleDeleteAttempt(attempt.id)}
                        aria-label="Xóa lịch sử này"
                        title="Xóa"
                        className="min-h-[40px] min-w-[40px] rounded-xl border border-line p-2.5 text-red-700 transition hover:border-red-300 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950/30"
                      >
                        <Trash2 size={15} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </div>
    </main>
  )
}

export default QuizHistoryPage
