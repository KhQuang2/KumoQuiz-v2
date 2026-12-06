import { useEffect, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  Check,
  Download,
  KeyRound,
  LoaderCircle,
  RefreshCw,
  Share2,
  Trash2,
} from 'lucide-react'
import {
  clearAdminConfig,
  DEFAULT_CATALOG_SOURCE,
  downloadCatalogQuiz,
  fetchPublicCatalog,
  getInstalledCatalogVersions,
  loadAdminConfig,
  loadCatalogSource,
  saveAdminConfig,
  saveCatalogSource,
  type CatalogEntry,
  type CatalogSource,
} from '../utils/githubPublish'

interface QuizCatalogPageProps {
  themeControl?: ReactNode
  onQuizInstalled: () => Promise<void>
  onBackToHome: () => void
}

export function QuizCatalogPage({
  themeControl,
  onQuizInstalled,
  onBackToHome,
}: QuizCatalogPageProps) {
  const initialSource = loadCatalogSource() ?? DEFAULT_CATALOG_SOURCE
  const [owner, setOwner] = useState(initialSource.owner)
  const [repo, setRepo] = useState(initialSource.repo)
  const [branch, setBranch] = useState(initialSource.branch)
  const showAdminEntry =
    new URLSearchParams(window.location.search).get('admin') === '1'
  const [catalog, setCatalog] = useState<CatalogEntry[]>([])
  const [installedVersions, setInstalledVersions] = useState<
    Record<string, number>
  >(() => getInstalledCatalogVersions())
  const [loading, setLoading] = useState(false)
  const [downloadingId, setDownloadingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [showAdminModal, setShowAdminModal] = useState(false)
  const initialAdmin = loadAdminConfig()
  const [adminToken, setAdminToken] = useState(initialAdmin?.token ?? '')
  const [hasAdmin, setHasAdmin] = useState(Boolean(initialAdmin))

  async function loadCatalog(source: CatalogSource): Promise<void> {
    if (!source.owner || !source.repo) return
    setLoading(true)
    setError(null)
    try {
      const items = await fetchPublicCatalog(source)
      setCatalog(items)
      setInstalledVersions(getInstalledCatalogVersions())
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Không thể tải danh sách kho đề.',
      )
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (initialSource?.owner && initialSource?.repo) {
      void loadCatalog(initialSource)
    }
  }, [])

  async function handleConnectSource(): Promise<void> {
    const trimmedOwner = owner.trim()
    const trimmedRepo = repo.trim()
    const trimmedBranch = branch.trim() || 'main'
    if (!trimmedOwner || !trimmedRepo) {
      setError('Vui lòng nhập đầy đủ GitHub Owner và Tên Repo dữ liệu.')
      return
    }
    const source: CatalogSource = {
      owner: trimmedOwner,
      repo: trimmedRepo,
      branch: trimmedBranch,
    }
    saveCatalogSource(source)
    await loadCatalog(source)
  }

  async function handleDownload(entry: CatalogEntry): Promise<void> {
    const source: CatalogSource = {
      owner: owner.trim(),
      repo: repo.trim(),
      branch: branch.trim() || 'main',
    }
    setDownloadingId(entry.id)
    setError(null)
    setNotice(null)
    try {
      await downloadCatalogQuiz(entry, source)
      setInstalledVersions(getInstalledCatalogVersions())
      await onQuizInstalled()
      setNotice(`Đã tải "${entry.title}" (v${entry.version}) về máy!`)
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Không thể tải bộ đề.',
      )
    } finally {
      setDownloadingId(null)
    }
  }

  function handleSaveAdmin(): void {
    const trimmedOwner = owner.trim()
    const trimmedRepo = repo.trim()
    const trimmedBranch = branch.trim() || 'main'
    const trimmedToken = adminToken.trim()
    if (!trimmedOwner || !trimmedRepo || !trimmedToken) {
      setError('Cần nhập đủ Owner, Repo dữ liệu và GitHub Token.')
      return
    }
    saveAdminConfig({
      owner: trimmedOwner,
      repo: trimmedRepo,
      branch: trimmedBranch,
      token: trimmedToken,
    })
    setHasAdmin(true)
    setShowAdminModal(false)
    setNotice('Đã bật Chế độ Admin! Nút "Xuất bản" sẽ hiện trong màn hình Kiểm duyệt.')
  }

  function handleClearAdmin(): void {
    clearAdminConfig()
    setAdminToken('')
    setHasAdmin(false)
    setShowAdminModal(false)
    setNotice('Đã tắt Chế độ Admin trên trình duyệt này.')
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
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-accent">
                KumoQuiz
              </p>
              <h1 className="text-xl font-bold sm:text-2xl">
                Kho đề cộng đồng
              </h1>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {(showAdminEntry || hasAdmin) && (
              <button
                type="button"
                onClick={() => setShowAdminModal(true)}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                  hasAdmin
                    ? 'border-accent bg-accent/10 text-accent'
                    : 'border-line bg-surface text-muted hover:border-accent hover:text-accent'
                }`}
              >
                <KeyRound size={14} aria-hidden="true" />
                {hasAdmin ? 'Admin: Đang bật' : 'Cài đặt Admin'}
              </button>
            )}
            {themeControl}
          </div>
        </header>

        <section className="mb-6 rounded-2xl border border-line bg-surface p-5 shadow-xs">
          <h2 className="text-sm font-bold">Kết nối Kho đề (GitHub Repo dữ liệu)</h2>
          <p className="mt-1 text-xs text-muted">
            Nhập tên tài khoản và repository chứa file <code>catalog.json</code> để tải bộ đề công khai.
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-4">
            <input
              type="text"
              value={owner}
              onChange={(event) => setOwner(event.target.value)}
              placeholder="GitHub Owner (vd: luong)"
              className="rounded-xl border border-line bg-app-bg px-3 py-2 text-xs outline-none focus:border-accent"
            />
            <input
              type="text"
              value={repo}
              onChange={(event) => setRepo(event.target.value)}
              placeholder="Tên Repo (vd: kumoquiz-data)"
              className="rounded-xl border border-line bg-app-bg px-3 py-2 text-xs outline-none focus:border-accent"
            />
            <input
              type="text"
              value={branch}
              onChange={(event) => setBranch(event.target.value)}
              placeholder="Nhánh (mặc định: main)"
              className="rounded-xl border border-line bg-app-bg px-3 py-2 text-xs outline-none focus:border-accent"
            />
            <button
              type="button"
              onClick={() => void handleConnectSource()}
              disabled={loading}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
            >
              {loading ? (
                <LoaderCircle className="animate-spin" size={14} />
              ) : (
                <RefreshCw size={14} aria-hidden="true" />
              )}
              Tải danh sách
            </button>
          </div>
        </section>

        {error && (
          <div
            className="mb-4 rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
            role="alert"
          >
            {error}
          </div>
        )}
        {notice && (
          <div
            className="mb-4 rounded-2xl border border-accent/30 bg-accent/10 px-4 py-3 text-sm text-ink"
            role="status"
          >
            {notice}
          </div>
        )}

        {catalog.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-line bg-surface/70 px-6 py-12 text-center">
            <Share2 className="mx-auto text-muted" size={28} aria-hidden="true" />
            <h2 className="mt-3 font-semibold">Chưa có bộ đề nào trong kho</h2>
            <p className="mt-1 text-sm text-muted">
              Kết nối tới repo chứa <code>catalog.json</code> hoặc bật Chế độ Admin để xuất bản đề đầu tiên.
            </p>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {catalog.map((entry) => {
              const localVersion = installedVersions[entry.id]
              const hasUpdate =
                localVersion !== undefined && entry.version > localVersion
              const isInstalled = localVersion !== undefined && !hasUpdate

              return (
                <article
                  key={entry.id}
                  className="flex flex-col justify-between gap-4 rounded-2xl border border-line bg-surface p-5 shadow-xs"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded-md bg-accent/10 px-2 py-0.5 text-[11px] font-semibold text-accent">
                        v{entry.version}
                      </span>
                      {hasUpdate && (
                        <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
                          Có bản mới
                        </span>
                      )}
                      {isInstalled && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200">
                          <Check size={12} />
                          Đã cài
                        </span>
                      )}
                    </div>
                    <h3 className="mt-2.5 text-base font-bold">{entry.title}</h3>
                    <p className="mt-1 text-xs text-muted">
                      {entry.questionCount} câu hỏi · {entry.fileName}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleDownload(entry)}
                    disabled={downloadingId === entry.id}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-accent py-2 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
                  >
                    {downloadingId === entry.id ? (
                      <LoaderCircle className="animate-spin" size={14} />
                    ) : (
                      <Download size={14} aria-hidden="true" />
                    )}
                    {hasUpdate
                      ? 'Cập nhật ngay'
                      : isInstalled
                        ? 'Tải lại bản này'
                        : 'Tải về dùng ngay'}
                  </button>
                </article>
              )
            })}
          </div>
        )}
      </div>

      {showAdminModal && (
        <div
          className="fixed inset-0 z-30 flex items-center justify-center bg-black/40 p-4"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setShowAdminModal(false)
          }}
        >
          <section
            aria-modal="true"
            role="dialog"
            className="w-full max-w-md rounded-3xl border border-line bg-surface p-6 text-ink shadow-2xl"
          >
            <h2 className="text-lg font-semibold">Cài đặt Chế độ Admin</h2>
            <p className="mt-1 text-xs text-muted">
              Nhập GitHub Fine-grained Personal Access Token (chỉ cấp quyền Contents: Read & Write cho repo dữ liệu). Token chỉ lưu cục bộ trên trình duyệt này.
            </p>
            <input
              type="password"
              value={adminToken}
              onChange={(event) => setAdminToken(event.target.value)}
              placeholder="github_pat_..."
              className="mt-4 w-full rounded-xl border border-line bg-app-bg px-3 py-2.5 text-sm outline-none focus:border-accent"
            />
            <div className="mt-5 flex items-center justify-between gap-2">
              {hasAdmin ? (
                <button
                  type="button"
                  onClick={handleClearAdmin}
                  className="inline-flex items-center gap-1 rounded-xl border border-red-200 px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-300"
                >
                  <Trash2 size={14} />
                  Tắt Admin
                </button>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowAdminModal(false)}
                  className="rounded-xl border border-line px-4 py-2 text-xs font-medium hover:border-accent"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  onClick={handleSaveAdmin}
                  className="rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-white hover:opacity-90"
                >
                  Lưu cấu hình
                </button>
              </div>
            </div>
          </section>
        </div>
      )}
    </main>
  )
}

export default QuizCatalogPage
