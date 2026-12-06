import { useEffect } from 'react'
import { CheckCircle2, X } from 'lucide-react'

interface FloatingToastProps {
  message: string | null
  onClose: () => void
  durationMs?: number
}

export function FloatingToast({
  message,
  onClose,
  durationMs = 3500,
}: FloatingToastProps) {
  useEffect(() => {
    if (!message) return
    const timer = window.setTimeout(onClose, durationMs)
    return () => window.clearTimeout(timer)
  }, [message, durationMs, onClose])

  if (!message) return null

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-5 right-5 z-50 flex max-w-sm items-center gap-3 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] px-4 py-3 text-sm font-medium text-[#15803D] shadow-lg transition-all dark:border-emerald-800/60 dark:bg-emerald-950/90 dark:text-emerald-200"
    >
      <CheckCircle2 className="h-4 w-4 shrink-0" />
      <span className="flex-1 leading-snug">{message}</span>
      <button
        type="button"
        onClick={onClose}
        aria-label="Đóng thông báo"
        className="rounded-md p-1 text-[#15803D]/70 transition hover:bg-[#BBF7D0]/50 hover:text-[#15803D] dark:text-emerald-300/70 dark:hover:bg-emerald-900/60"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  )
}
