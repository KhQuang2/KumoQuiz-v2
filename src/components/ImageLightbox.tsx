import { useEffect } from 'react'
import { X } from 'lucide-react'

interface ImageLightboxProps {
  src: string | null
  alt?: string
  onClose: () => void
}

export function ImageLightbox({
  src,
  alt = 'Hình minh họa phóng to',
  onClose,
}: ImageLightboxProps) {
  useEffect(() => {
    if (!src) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose, src])

  if (!src) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={alt}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Đóng ảnh phóng to"
        className="fixed right-4 top-4 rounded-full bg-black/60 p-2.5 text-white transition hover:bg-black/90"
      >
        <X size={20} aria-hidden="true" />
      </button>
      <img
        src={src}
        alt={alt}
        className="max-h-[90vh] max-w-[92vw] rounded-2xl bg-white object-contain shadow-2xl"
      />
    </div>
  )
}
