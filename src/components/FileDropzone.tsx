import { useRef, useState, type ChangeEvent, type DragEvent } from 'react'
import { AlertTriangle, FileUp, Info, LoaderCircle } from 'lucide-react'
import { saveQuizWithMedia } from '../db/quizRepo'
import { parseDocxFile } from '../parsers/docxParser'
import { stripAnswersFromQuiz } from '../utils/quizEditorHelpers'

interface FileDropzoneProps {
  keepAnswers?: boolean
  onQuizImported: (quizId: string) => void
}

function getErrorMessage(error: unknown): string {
  if (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    error.name === 'PasswordException'
  ) {
    return 'PDF này được bảo vệ bằng mật khẩu. Hãy mở khóa file rồi tải lên lại.'
  }

  if (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    error.name === 'InvalidPDFException'
  ) {
    return 'File PDF không hợp lệ hoặc bị hỏng. Vui lòng kiểm tra lại file.'
  }

  return error instanceof Error
    ? error.message
    : 'Đã xảy ra lỗi không xác định.'
}

export function FileDropzone({
  keepAnswers = true,
  onQuizImported,
}: FileDropzoneProps) {
  const processingFile = useRef(false)
  const [isDragging, setIsDragging] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [pdfProgress, setPdfProgress] = useState<{
    currentPage: number
    totalPages: number
  } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function handleFile(file: File): Promise<void> {
    if (processingFile.current) return

    setNotice(null)
    setError(null)
    const extension = file.name.split('.').pop()?.toLowerCase()

    if (extension === 'doc') {
      setNotice(
        'Định dạng .doc cũ chưa được hỗ trợ trực tiếp. Vui lòng mở file bằng Word, nhấn F12 (Save As) và chọn định dạng Word Document (.docx), sau đó tải lên lại.',
      )
      return
    }

    if (extension !== 'docx' && extension !== 'pdf') {
      setError('Định dạng file chưa được hỗ trợ. Vui lòng chọn file .DOCX hoặc .PDF.')
      return
    }

    processingFile.current = true
    setIsLoading(true)
    setPdfProgress(null)
    try {
      const result =
        extension === 'pdf'
          ? await import('../parsers/pdfParser').then(({ parsePdfFile }) =>
              parsePdfFile(file, (currentPage, totalPages) => {
                setPdfProgress({ currentPage, totalPages })
              }),
            )
          : await parseDocxFile(file)
      const { quiz: parsedQuiz, mediaAssets } = result
      const quiz = keepAnswers ? parsedQuiz : stripAnswersFromQuiz(parsedQuiz)

      await saveQuizWithMedia(quiz, mediaAssets)

      if ('isLikelyScanned' in result && result.isLikelyScanned) {
        window.alert(
          'PDF này có vẻ là bản scan không có lớp văn bản nên không thể tách câu hỏi tự động. Bộ đề và file PDF gốc đã được lưu; có thể cần cắt ảnh câu hỏi và bổ sung nội dung thủ công.',
        )
      }

      onQuizImported(quiz.id)
    } catch (cause) {
      setError(
        `Không thể phân tích hoặc lưu file .${extension.toUpperCase()}: ${getErrorMessage(cause)}`,
      )
    } finally {
      processingFile.current = false
      setIsLoading(false)
      setPdfProgress(null)
    }
  }

  async function handleInputChange(
    event: ChangeEvent<HTMLInputElement>,
  ): Promise<void> {
    const input = event.currentTarget
    const file = input.files?.[0]
    if (!file) return

    await handleFile(file)
    input.value = ''
  }

  function handleDragOver(event: DragEvent<HTMLLabelElement>): void {
    event.preventDefault()
    if (event.dataTransfer.types.includes('Files')) {
      event.dataTransfer.dropEffect = 'copy'
      setIsDragging(true)
    }
  }

  function handleDragLeave(event: DragEvent<HTMLLabelElement>): void {
    const nextTarget = event.relatedTarget
    if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) {
      return
    }
    setIsDragging(false)
  }

  async function handleDrop(event: DragEvent<HTMLLabelElement>): Promise<void> {
    event.preventDefault()
    setIsDragging(false)
    const file = event.dataTransfer.files[0]
    if (file) await handleFile(file)
  }

  return (
    <section className="w-full">
      <label
        onDragEnter={handleDragOver}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={(event) => void handleDrop(event)}
        className={`flex min-h-64 cursor-pointer flex-col items-center justify-center rounded-3xl border-2 border-dashed px-6 py-10 text-center transition-colors sm:px-10 ${
          isDragging
            ? 'border-accent bg-accent/5'
            : 'border-line bg-surface hover:border-accent/60'
        } ${isLoading ? 'cursor-wait opacity-80' : ''}`}
      >
        <input
          type="file"
          accept=".docx,.doc,.pdf"
          disabled={isLoading}
          onChange={(event) => void handleInputChange(event)}
          className="sr-only"
        />
        <span className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-accent/10 text-accent">
          {isLoading ? (
            <LoaderCircle className="animate-spin" size={26} aria-hidden="true" />
          ) : (
            <FileUp size={26} aria-hidden="true" />
          )}
        </span>
        <span className="text-lg font-semibold text-ink">
          {isLoading
            ? pdfProgress
              ? `Đang đọc trang ${pdfProgress.currentPage} / ${pdfProgress.totalPages}...`
              : 'Đang phân tích cấu trúc đề, công thức và hình ảnh...'
            : 'Kéo thả file vào đây'}
        </span>
        {!isLoading && (
          <>
            <span className="mt-2 text-sm text-muted">
              hoặc bấm để chọn file từ thiết bị
            </span>
            <span className="mt-5 max-w-2xl text-sm leading-6 text-muted">
              Hỗ trợ file .DOCX và .PDF (tự động nhận diện bố cục 1–2 cột,
              bảo toàn nguyên văn và lưu kèm bản gốc)
            </span>
            <span className="mt-3 text-xs text-muted">.DOCX · .DOC · .PDF</span>
          </>
        )}
      </label>

      {notice && (
        <p
          role="status"
          className="mt-4 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <Info className="mt-1 shrink-0" size={16} aria-hidden="true" />
          <span>{notice}</span>
        </p>
      )}

      {error && (
        <p
          role="alert"
          className="mt-4 flex items-start gap-2 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm leading-6 text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
        >
          <AlertTriangle className="mt-1 shrink-0" size={16} aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}
    </section>
  )
}
