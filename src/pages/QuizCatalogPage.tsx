import { useState, type ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import {
  clearAdminConfig,
  DEFAULT_CATALOG_SOURCE,
  loadAdminConfig,
  saveAdminConfig,
} from '../utils/githubPublish'

interface QuizCatalogPageProps {
  onBackToHome: () => void
  onQuizInstalled?: () => Promise<void> | void
  themeControl?: ReactNode
}

export function QuizCatalogPage({
  onBackToHome,
  themeControl,
}: QuizCatalogPageProps) {
  const initialAdmin = loadAdminConfig()
  const [adminToken, setAdminToken] = useState(initialAdmin?.token ?? '')
  const [hasAdmin, setHasAdmin] = useState(Boolean(initialAdmin))
  const [notice, setNotice] = useState<string | null>(null)

  function handleSaveAdmin(): void {
    const trimmedToken = adminToken.trim()
    if (!trimmedToken) return
    saveAdminConfig({
      owner: DEFAULT_CATALOG_SOURCE.owner,
      repo: DEFAULT_CATALOG_SOURCE.repo,
      branch: DEFAULT_CATALOG_SOURCE.branch,
      token: trimmedToken,
    })
    setHasAdmin(true)
    setNotice('Đã bật Chế độ Admin!')
  }

  function handleClearAdmin(): void {
    clearAdminConfig()
    setAdminToken('')
    setHasAdmin(false)
    setNotice('Đã tắt Chế độ Admin.')
  }

  return (
    <main className="min-h-screen bg-app-bg px-4 py-6 text-ink sm:px-6 lg:px-8">
      <div className="mx-auto max-w-2xl">
        <header className="mb-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBackToHome}
              aria-label="Quay lại trang chủ"
              className="rounded-xl border border-line bg-surface p-2.5 text-ink transition hover:border-accent hover:text-accent"
            >
              <ArrowLeft size={18} aria-hidden="true" />
            </button>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-accent">
                KumoQuiz
              </p>
              <h1 className="text-xl font-bold sm:text-2xl">Cài đặt</h1>
            </div>
          </div>
          <div className="flex items-center gap-2">{themeControl}</div>
        </header>

        <section className="rounded-2xl border border-line bg-surface p-6 shadow-xs">
          <h2 className="text-base font-bold">Chế độ Admin</h2>
          <p className="mt-1 text-xs text-muted">
            Nhập mã Admin để bật quyền xuất bản và tạo mã chia sẻ đề.
          </p>
          <div className="mt-4 flex flex-col gap-3 sm:flex-row">
            <input
              type="password"
              value={adminToken}
              onChange={(event) => setAdminToken(event.target.value)}
              placeholder="Nhập mã Admin..."
              className="flex-1 rounded-xl border border-line bg-app-bg px-3.5 py-2.5 text-sm outline-none focus:border-accent"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleSaveAdmin}
                className="rounded-xl bg-accent px-4 py-2.5 text-xs font-semibold text-white transition hover:opacity-90"
              >
                Lưu
              </button>
              {hasAdmin && (
                <button
                  type="button"
                  onClick={handleClearAdmin}
                  className="rounded-xl border border-red-300 px-4 py-2.5 text-xs font-medium text-red-700 transition hover:bg-red-50 dark:border-red-900 dark:text-red-300 dark:hover:bg-red-950/30"
                >
                  Tắt Admin
                </button>
              )}
            </div>
          </div>
          {notice && (
            <p className="mt-3 text-xs font-medium text-emerald-700 dark:text-emerald-300">
              {notice}
            </p>
          )}
        </section>
      </div>
    </main>
  )
}

export default QuizCatalogPage
