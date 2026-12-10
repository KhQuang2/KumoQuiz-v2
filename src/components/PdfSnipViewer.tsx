import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react'
import {
  ChevronLeft,
  ChevronRight,
  LoaderCircle,
  Minus,
  Plus,
  Scissors,
  X,
} from 'lucide-react'
import * as pdfjsLib from 'pdfjs-dist'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  PDFPageProxy,
  RenderTask,
} from 'pdfjs-dist'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl

type SnipTargetMode = 'attach_focused' | 'new_question'

interface PdfSnipViewerProps {
  pdfBlob: Blob
  initialPage?: number
  onSnipComplete: (imageFile: File, targetMode: SnipTargetMode) => void
  hasFocusedQuestion: boolean
  onClose: () => void
}

interface SelectionRect {
  left: number
  top: number
  width: number
  height: number
}

interface Point {
  x: number
  y: number
}

type PdfLoadState =
  | { blob: Blob; status: 'ready'; document: PDFDocumentProxy }
  | { blob: Blob; status: 'error'; message: string }

interface PageRenderState {
  document: PDFDocumentProxy
  page: number
  zoom: number
  status: 'ready' | 'error'
}

interface PageSizeState {
  document: PDFDocumentProxy
  page: number
  zoom: number
  width: number
  height: number
}

interface ViewerErrorState {
  document: PDFDocumentProxy
  page: number
  zoom: number
  message: string
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return 'Đã xảy ra lỗi không xác định.'
}

function isRenderCancelled(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    error.name === 'RenderingCancelledException'
  )
}

function createSelectionRect(start: Point, end: Point): SelectionRect {
  return {
    left: Math.min(start.x, end.x),
    top: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  }
}

export function PdfSnipViewer({
  pdfBlob,
  initialPage = 1,
  onSnipComplete,
  hasFocusedQuestion,
  onClose,
}: PdfSnipViewerProps) {
  const [pdfLoadState, setPdfLoadState] = useState<PdfLoadState | null>(null)
  const [currentPage, setCurrentPage] = useState(Math.max(1, initialPage))
  const [pageInput, setPageInput] = useState(String(Math.max(1, initialPage)))
  const [zoom, setZoom] = useState(1)
  const [pageSizeState, setPageSizeState] = useState<PageSizeState | null>(null)
  const [renderState, setRenderState] = useState<PageRenderState | null>(null)
  const [viewerErrorState, setViewerErrorState] =
    useState<ViewerErrorState | null>(null)
  const [isSelecting, setIsSelecting] = useState(false)
  const [selection, setSelection] = useState<SelectionRect | null>(null)

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const selectionLayerRef = useRef<HTMLDivElement>(null)
  const renderTaskRef = useRef<RenderTask | null>(null)
  const dragStartRef = useRef<Point | null>(null)
  const isSelectingRef = useRef(false)
  const selectionRef = useRef<SelectionRect | null>(null)
  const currentPageRef = useRef(currentPage)
  const zoomRef = useRef(zoom)
  const pdfDocumentRef = useRef<PDFDocumentProxy | null>(null)
  const focusedQuestionRef = useRef(hasFocusedQuestion)
  const onSnipCompleteRef = useRef(onSnipComplete)

  const activeLoadState =
    pdfLoadState?.blob === pdfBlob ? pdfLoadState : null
  const pdfDocument =
    activeLoadState?.status === 'ready' ? activeLoadState.document : null
  const pageCount = pdfDocument?.numPages ?? 0
  const isLoading = activeLoadState === null
  const loadError =
    activeLoadState?.status === 'error' ? activeLoadState.message : null
  const isRendering = Boolean(
    pdfDocument &&
      !(
        renderState?.document === pdfDocument &&
        renderState.page === currentPage &&
        renderState.zoom === zoom
      ),
  )
  const pageSize =
    pageSizeState?.document === pdfDocument &&
    pageSizeState.page === currentPage &&
    pageSizeState.zoom === zoom
      ? pageSizeState
      : null
  const viewerError =
    viewerErrorState?.document === pdfDocument &&
    viewerErrorState.page === currentPage &&
    viewerErrorState.zoom === zoom
      ? viewerErrorState.message
      : null
  const error = loadError ?? viewerError

  useEffect(() => {
    currentPageRef.current = currentPage
    zoomRef.current = zoom
    pdfDocumentRef.current = pdfDocument
    focusedQuestionRef.current = hasFocusedQuestion
    onSnipCompleteRef.current = onSnipComplete
  }, [currentPage, zoom, pdfDocument, hasFocusedQuestion, onSnipComplete])

  function updateSelection(next: SelectionRect | null): void {
    selectionRef.current = next
    setSelection(next)
  }

  function setCurrentViewerError(message: string | null): void {
    const document = pdfDocumentRef.current
    if (!message || !document) {
      setViewerErrorState(null)
      return
    }

    setViewerErrorState({
      document,
      page: currentPageRef.current,
      zoom: zoomRef.current,
      message,
    })
  }

  function changePage(page: number): void {
    const nextPage = Math.min(Math.max(1, page), pageCount)
    setCurrentPage(nextPage)
    setPageInput(String(nextPage))
    updateSelection(null)
  }

  function commitPageInput(): void {
    const page = Number(pageInput)
    if (Number.isInteger(page) && page >= 1 && page <= pageCount) {
      changePage(page)
    } else {
      setPageInput(String(currentPage))
    }
  }

  useEffect(() => {
    let cancelled = false
    let loadingTask: PDFDocumentLoadingTask | null = null

    async function loadPdf(): Promise<void> {
      try {
        const data = await pdfBlob.arrayBuffer()
        if (cancelled) return

        loadingTask = pdfjsLib.getDocument({ data })
        const document = await loadingTask.promise
        if (cancelled) return

        const page = Math.min(Math.max(1, initialPage), document.numPages)
        setPdfLoadState({ blob: pdfBlob, status: 'ready', document })
        setPageSizeState(null)
        setRenderState(null)
        setViewerErrorState(null)
        updateSelection(null)
        setCurrentPage(page)
        setPageInput(String(page))
      } catch (cause) {
        if (loadingTask) {
          const failedTask = loadingTask
          loadingTask = null
          void failedTask.destroy().catch((destroyCause: unknown) => {
            console.error('Không thể giải phóng tác vụ tải PDF.', destroyCause)
          })
        }
        if (!cancelled) {
          setPdfLoadState({
            blob: pdfBlob,
            status: 'error',
            message: `Không thể mở file PDF: ${getErrorMessage(cause)}`,
          })
        }
      }
    }

    void loadPdf()

    return () => {
      cancelled = true
      renderTaskRef.current?.cancel()
      renderTaskRef.current = null
      if (loadingTask) {
        void loadingTask.destroy().catch((cause: unknown) => {
          console.error('Không thể giải phóng tác vụ tải PDF.', cause)
        })
      }
    }
  }, [pdfBlob, initialPage])

  useEffect(() => {
    if (!pdfDocument) return

    const document = pdfDocument
    let cancelled = false
    let renderTask: RenderTask | null = null
    let page: PDFPageProxy | null = null

    async function renderPage(): Promise<void> {
      try {
        page = await document.getPage(currentPage)
        if (cancelled) return

        const canvas = canvasRef.current
        if (!canvas) throw new Error('Không tìm thấy canvas trang PDF.')
        const context = canvas.getContext('2d')
        if (!context) throw new Error('Không thể khởi tạo canvas 2D.')
        if (!page) throw new Error('Không thể tải trang PDF đã chọn.')

        const viewport = page.getViewport({ scale: zoom })
        const outputScale = Math.min(
          Math.max(window.devicePixelRatio || 1, 1.5),
          2,
        )
        canvas.width = Math.ceil(viewport.width * outputScale)
        canvas.height = Math.ceil(viewport.height * outputScale)
        setPageSizeState({
          document,
          page: currentPage,
          zoom,
          width: viewport.width,
          height: viewport.height,
        })

        renderTask = page.render({
          canvas,
          canvasContext: context,
          viewport,
          transform: [outputScale, 0, 0, outputScale, 0, 0],
        })
        renderTaskRef.current = renderTask
        await renderTask.promise
        if (!cancelled) {
          setRenderState({
            document,
            page: currentPage,
            zoom,
            status: 'ready',
          })
        }
      } catch (cause) {
        if (!cancelled && !isRenderCancelled(cause)) {
          setRenderState({
            document,
            page: currentPage,
            zoom,
            status: 'error',
          })
          setViewerErrorState({
            document,
            page: currentPage,
            zoom,
            message: `Không thể hiển thị trang PDF: ${getErrorMessage(cause)}`,
          })
        }
      } finally {
        page?.cleanup()
        if (renderTaskRef.current === renderTask) renderTaskRef.current = null
      }
    }

    void renderPage()

    return () => {
      cancelled = true
      renderTask?.cancel()
      if (renderTaskRef.current === renderTask) renderTaskRef.current = null
    }
  }, [pdfDocument, currentPage, zoom])

  async function createSnipFile(
    region: SelectionRect,
    targetMode: SnipTargetMode,
  ): Promise<void> {
    const sourceCanvas = canvasRef.current
    if (
      !sourceCanvas ||
      sourceCanvas.clientWidth === 0 ||
      sourceCanvas.clientHeight === 0
    ) {
      setCurrentViewerError('Canvas PDF chưa sẵn sàng để cắt ảnh.')
      return
    }

    try {
      const scaleX = sourceCanvas.width / sourceCanvas.clientWidth
      const scaleY = sourceCanvas.height / sourceCanvas.clientHeight
      const sourceX = Math.max(0, Math.floor(region.left * scaleX))
      const sourceY = Math.max(0, Math.floor(region.top * scaleY))
      const sourceRight = Math.min(
        sourceCanvas.width,
        Math.ceil((region.left + region.width) * scaleX),
      )
      const sourceBottom = Math.min(
        sourceCanvas.height,
        Math.ceil((region.top + region.height) * scaleY),
      )
      const width = sourceRight - sourceX
      const height = sourceBottom - sourceY
      if (width <= 0 || height <= 0) {
        throw new Error('Vùng chọn không hợp lệ.')
      }

      const outputCanvas = document.createElement('canvas')
      outputCanvas.width = width
      outputCanvas.height = height
      const outputContext = outputCanvas.getContext('2d')
      if (!outputContext) {
        throw new Error('Không thể khởi tạo canvas ảnh cắt.')
      }

      outputContext.drawImage(
        sourceCanvas,
        sourceX,
        sourceY,
        width,
        height,
        0,
        0,
        width,
        height,
      )

      const blob = await new Promise<Blob>((resolve, reject) => {
        outputCanvas.toBlob((result) => {
          if (result) resolve(result)
          else reject(new Error('Trình duyệt không thể xuất ảnh PNG.'))
        }, 'image/png')
      })
      const imageFile = new File(
        [blob],
        `snip-p${currentPageRef.current}.png`,
        { type: 'image/png' },
      )

      onSnipCompleteRef.current(imageFile, targetMode)
      updateSelection(null)
      setViewerErrorState(null)
    } catch (cause) {
      setCurrentViewerError(`Không thể cắt ảnh PDF: ${getErrorMessage(cause)}`)
    }
  }

  function getPoint(clientX: number, clientY: number): Point | null {
    const layer = selectionLayerRef.current
    if (!layer) return null

    const bounds = layer.getBoundingClientRect()
    return {
      x: Math.min(Math.max(clientX - bounds.left, 0), bounds.width),
      y: Math.min(Math.max(clientY - bounds.top, 0), bounds.height),
    }
  }

  function updateSelectionFromPoint(clientX: number, clientY: number): void {
    const start = dragStartRef.current
    const end = getPoint(clientX, clientY)
    if (start && end) updateSelection(createSelectionRect(start, end))
  }

  function finishSelection(event: {
    clientX: number
    clientY: number
    shiftKey: boolean
  }): void {
    if (!isSelectingRef.current) return

    updateSelectionFromPoint(event.clientX, event.clientY)
    const start = dragStartRef.current
    const end = getPoint(event.clientX, event.clientY)
    isSelectingRef.current = false
    dragStartRef.current = null
    setIsSelecting(false)

    if (!start || !end) {
      updateSelection(null)
      return
    }

    const nextSelection = createSelectionRect(start, end)
    if (nextSelection.width <= 15 || nextSelection.height <= 15) {
      updateSelection(null)
      return
    }

    updateSelection(nextSelection)
    if (event.shiftKey) {
      const targetMode = focusedQuestionRef.current
        ? 'attach_focused'
        : 'new_question'
      void createSnipFile(nextSelection, targetMode)
    }
  }

  function handleMouseDown(event: ReactMouseEvent<HTMLDivElement>): void {
    if (event.button !== 0 || event.target instanceof Element && event.target.closest('[data-snip-toolbar]')) {
      return
    }

    const point = getPoint(event.clientX, event.clientY)
    if (!point) return

    event.preventDefault()
    dragStartRef.current = point
    isSelectingRef.current = true
    setIsSelecting(true)
    updateSelection({ left: point.x, top: point.y, width: 0, height: 0 })
    setViewerErrorState(null)
  }

  useEffect(() => {
    function handleWindowMouseMove(event: MouseEvent): void {
      if (!isSelectingRef.current) return
      if (
        selectionLayerRef.current?.contains(event.target as Node)
      ) {
        return
      }
      updateSelectionFromPoint(event.clientX, event.clientY)
    }

    function handleWindowMouseUp(event: MouseEvent): void {
      finishSelection(event)
    }

    window.addEventListener('mousemove', handleWindowMouseMove)
    window.addEventListener('mouseup', handleWindowMouseUp)
    return () => {
      window.removeEventListener('mousemove', handleWindowMouseMove)
      window.removeEventListener('mouseup', handleWindowMouseUp)
    }
  }, [])

  const toolbarLeft =
    selection && pageSize
      ? `max(0px, min(${selection.left}px, calc(100% - 20rem)))`
      : 0
  const toolbarTop =
    selection && pageSize
      ? selection.top + selection.height + 8
      : 0

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-2 text-ink sm:p-5">
      <section
        aria-label="Cắt ảnh từ PDF"
        aria-modal="true"
        className="flex h-[96vh] min-h-0 w-full max-w-7xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl"
        role="dialog"
        style={{ height: '96vh', maxHeight: '96vh' }}
      >
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-3 py-3 sm:px-5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => changePage(currentPage - 1)}
              disabled={isLoading || currentPage <= 1}
              aria-label="Trang trước"
              className="inline-flex size-9 items-center justify-center rounded-lg border border-line transition hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronLeft size={18} aria-hidden="true" />
            </button>
            <label className="flex items-center gap-2 text-sm text-muted">
              <span>Trang</span>
              <input
                type="number"
                min={1}
                max={pageCount || 1}
                value={pageInput}
                disabled={isLoading || pageCount === 0}
                onChange={(event) => setPageInput(event.target.value)}
                onBlur={commitPageInput}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') commitPageInput()
                }}
                aria-label="Số trang"
                className="w-16 rounded-lg border border-line bg-app-bg px-2 py-1.5 text-center text-ink outline-none focus:border-accent"
              />
              <span>/ {pageCount || '—'}</span>
            </label>
            <button
              type="button"
              onClick={() => changePage(currentPage + 1)}
              disabled={isLoading || currentPage >= pageCount}
              aria-label="Trang sau"
              className="inline-flex size-9 items-center justify-center rounded-lg border border-line transition hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setZoom((value) => Math.max(0.5, value - 0.25))}
              disabled={zoom <= 0.5}
              aria-label="Thu nhỏ"
              className="inline-flex size-9 items-center justify-center rounded-lg border border-line transition hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Minus size={17} aria-hidden="true" />
            </button>
            <span className="min-w-12 text-center text-xs tabular-nums text-muted">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((value) => Math.min(2.5, value + 0.25))}
              disabled={zoom >= 2.5}
              aria-label="Phóng to"
              className="inline-flex size-9 items-center justify-center rounded-lg border border-line transition hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Plus size={17} aria-hidden="true" />
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng trình xem PDF"
            className="inline-flex size-9 items-center justify-center rounded-lg border border-line transition hover:border-red-400 hover:text-red-600"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-auto bg-app-bg p-3 sm:p-6">
          {error && (
            <p
              role="alert"
              className="mx-auto mb-4 max-w-3xl rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
            >
              {error}
            </p>
          )}

          {isLoading ? (
            <div className="flex h-full min-h-48 items-center justify-center gap-3 text-muted">
              <LoaderCircle className="animate-spin" size={22} aria-hidden="true" />
              <span>Đang tải tài liệu PDF...</span>
            </div>
          ) : pdfDocument ? (
            <div className="mx-auto flex min-h-full w-full justify-center">
              <div
                className="relative mx-auto inline-block max-w-full align-top"
                ref={selectionLayerRef}
                style={
                  pageSize
                    ? { width: pageSize.width, maxWidth: '100%' }
                    : { width: '100%', maxWidth: '100%' }
                }
                onMouseDown={handleMouseDown}
                onMouseMove={(event) => {
                  if (isSelectingRef.current) {
                    updateSelectionFromPoint(event.clientX, event.clientY)
                  }
                }}
                onMouseUp={(event) => finishSelection(event.nativeEvent)}
              >
                <canvas
                  ref={canvasRef}
                  aria-label={`Trang ${currentPage} trong tài liệu PDF`}
                  className="block h-auto w-full max-w-full bg-white shadow-lg"
                />

                {isRendering && (
                  <div className="absolute inset-0 flex items-center justify-center gap-3 bg-white/75 text-muted">
                    <LoaderCircle
                      className="animate-spin"
                      size={22}
                      aria-hidden="true"
                    />
                    <span>Đang dựng trang PDF...</span>
                  </div>
                )}

                {!isRendering && pageSize && (
                  <div className="absolute inset-0 cursor-crosshair select-none">
                    {selection && (
                      <>
                        <div
                          className="pointer-events-none absolute inset-x-0 top-0 bg-black/30"
                          style={{ height: selection.top }}
                        />
                        <div
                          className="pointer-events-none absolute bg-black/30"
                          style={{
                            left: 0,
                            top: selection.top,
                            width: selection.left,
                            height: selection.height,
                          }}
                        />
                        <div
                          className="pointer-events-none absolute bg-black/30"
                          style={{
                            left: selection.left + selection.width,
                            top: selection.top,
                            right: 0,
                            height: selection.height,
                          }}
                        />
                        <div
                          className="pointer-events-none absolute inset-x-0 bottom-0 bg-black/30"
                          style={{
                            top: selection.top + selection.height,
                          }}
                        />
                        <div
                          className="pointer-events-none absolute border-2 border-dashed border-accent bg-transparent"
                          style={{
                            left: selection.left,
                            top: selection.top,
                            width: selection.width,
                            height: selection.height,
                          }}
                        />
                        {!isSelecting &&
                          selection.width > 15 &&
                          selection.height > 15 && (
                            <div
                              data-snip-toolbar
                              className="absolute z-10 flex max-w-full flex-wrap items-center gap-2 rounded-xl border border-line bg-surface p-2 shadow-xl"
                              style={{
                                left: toolbarLeft,
                                top: toolbarTop,
                              }}
                              onMouseDown={(event) => event.stopPropagation()}
                            >
                              <button
                                type="button"
                                disabled={!hasFocusedQuestion}
                                onClick={() =>
                                  void createSnipFile(
                                    selection,
                                    'attach_focused',
                                  )
                                }
                                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-accent px-3 py-2 text-xs font-semibold text-accent-ink transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                <Scissors size={14} aria-hidden="true" />
                                Gắn vào câu đang chọn
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void createSnipFile(
                                    selection,
                                    'new_question',
                                  )
                                }
                                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-line px-3 py-2 text-xs font-semibold transition hover:border-accent hover:text-accent"
                              >
                                <Plus size={14} aria-hidden="true" />
                                Tạo câu mới từ ảnh
                              </button>
                              <button
                                type="button"
                                onClick={() => updateSelection(null)}
                                aria-label="Hủy vùng chọn"
                                title="Hủy vùng chọn"
                                className="inline-flex size-9 items-center justify-center rounded-lg text-muted transition hover:bg-app-bg hover:text-ink"
                              >
                                <X size={16} aria-hidden="true" />
                              </button>
                            </div>
                          )}
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : (
            !error && (
              <p className="py-12 text-center text-sm text-muted">
                Không có trang PDF để hiển thị.
              </p>
            )
          )}
        </div>
      </section>
    </div>
  )
}

export default PdfSnipViewer
