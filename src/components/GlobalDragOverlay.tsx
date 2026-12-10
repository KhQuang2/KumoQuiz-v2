import { useEffect, useState } from 'react'
import { UploadCloud } from 'lucide-react'

interface GlobalDragOverlayProps {
  enabled: boolean
  onFileDrop: (file: File) => void
}

export function GlobalDragOverlay({
  enabled,
  onFileDrop,
}: GlobalDragOverlayProps) {
  const [isDragging, setIsDragging] = useState(false)

  useEffect(() => {
    if (!enabled) return

    let dragDepth = 0

    function hasFiles(event: DragEvent): boolean {
      return Array.from(event.dataTransfer?.types ?? []).includes('Files')
    }

    function handleDragEnter(event: DragEvent): void {
      if (!hasFiles(event)) return
      event.preventDefault()
      dragDepth += 1
      setIsDragging(true)
    }

    function handleDragOver(event: DragEvent): void {
      if (!hasFiles(event)) return
      event.preventDefault()
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = 'copy'
      }
    }

    function handleDragLeave(event: DragEvent): void {
      if (!hasFiles(event)) return
      event.preventDefault()
      dragDepth = Math.max(0, dragDepth - 1)
      if (dragDepth === 0) {
        setIsDragging(false)
      }
    }

    function handleDrop(event: DragEvent): void {
      if (!hasFiles(event)) return
      event.preventDefault()
      dragDepth = 0
      setIsDragging(false)
      const file = event.dataTransfer?.files?.[0]
      if (file) {
        onFileDrop(file)
      }
    }

    function handleDragEnd(): void {
      dragDepth = 0
      setIsDragging(false)
    }

    window.addEventListener('dragenter', handleDragEnter)
    window.addEventListener('dragover', handleDragOver)
    window.addEventListener('dragleave', handleDragLeave)
    window.addEventListener('drop', handleDrop)
    window.addEventListener('dragend', handleDragEnd)

    return () => {
      window.removeEventListener('dragenter', handleDragEnter)
      window.removeEventListener('dragover', handleDragOver)
      window.removeEventListener('dragleave', handleDragLeave)
      window.removeEventListener('drop', handleDrop)
      window.removeEventListener('dragend', handleDragEnd)
      setIsDragging(false)
    }
  }, [enabled, onFileDrop])

  if (!enabled || !isDragging) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-accent/15 p-6 backdrop-blur-xs">
      <div className="flex w-full max-w-xl flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-accent bg-surface px-8 py-14 text-center shadow-2xl">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-accent-soft text-accent">
          <UploadCloud className="h-7 w-7" />
        </div>
        <p className="font-display text-lg font-bold text-ink">
          Thả file vào bất kỳ đâu để tạo bộ đề mới
        </p>
        <p className="text-sm text-muted">
          Hỗ trợ .DOCX, .PDF (1–2 cột) và gói sao lưu .ZIP
        </p>
      </div>
    </div>
  )
}
