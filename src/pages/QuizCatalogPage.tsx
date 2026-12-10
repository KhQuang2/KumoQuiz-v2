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
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={onBackToHome}
              aria-label="Về thư viện đề"
              className="min-h-[42px] min-w-[42px] shrink-0 rounded-xl border border-line bg-surface p-2.5 text-ink transition hover:border-accent hover:text-accent"
            >
              <ArrowLeft size={18} aria-hidden="true" />
            </button>
            <div className="min-w-0">
              <h1 className="font-display truncate text-xl font-bold sm:text-2xl">
                Cài đặt & Xuất bản
              </h1>
              <p className="mt-0.5 text-xs text-muted">
                Quản lý quyền xuất bản bộ đề và tạo mã chia sẻ công khai.
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">{themeControl}</div>
        </header>

        <section className="rounded-2xl border border-line bg-surface p-6 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold">Chế độ Admin</h2>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                hasAdmin
                  ? 'border border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-200'
                  : 'border border-line bg-surface-subtle text-muted'
              }`}
            >
              {hasAdmin ? 'Đang kích hoạt' : 'Chưa kích hoạt'}
            </span>
          </div>
          <p className="mt-2 text-xs leading-5 text-muted">
            Khi kích hoạt bằng mã Admin (GitHub token), trang Sửa đề sẽ hiển thị nút{' '}
            <strong className="text-ink">Xuất bản</strong> để bạn đẩy bộ đề lên kho chung và nhận mã chia sẻ (ví dụ: LUAT01) cho người khác nhập tại Thư viện đề.
          </p>
          <div className="mt-4 flex flex-col gap-3 sm:flex-row">
            <input
              type="password"
              value={adminToken}
              onChange={(event) => setAdminToken(event.target.value)}
              placeholder="Nhập mã Admin..."
              aria-label="Mã Admin"
              className="min-h-[42px] flex-1 rounded-xl border border-line bg-app-bg px-3.5 py-2.5 text-sm text-ink outline-none transition focus:border-accent"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleSaveAdmin}
                disabled={!adminToken.trim()}
                className="min-h-[42px] rounded-xl bg-accent px-4 py-2.5 text-xs font-semibold text-accent-ink transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:bg-surface-subtle disabled:text-muted disabled:ring-1 disabled:ring-line"
              >
                Lưu cấu hình
              </button>
              {hasAdmin && (
                <button
                  type="button"
                  onClick={handleClearAdmin}
                  className="min-h-[42px] rounded-xl border border-red-300 px-4 py-2.5 text-xs font-medium text-red-700 transition hover:bg-red-50 dark:border-red-900 dark:text-red-300 dark:hover:bg-red-950/30"
                >
                  Tắt Admin
                </button>
              )}
            </div>
          </div>
          {notice && (
            <p
              role="status"
              className="mt-3 text-xs font-medium text-emerald-700 dark:text-emerald-300"
            >
              {notice}
            </p>
          )}
        </section>
      </div>
    </main>
  )
}

export default QuizCatalogPage
