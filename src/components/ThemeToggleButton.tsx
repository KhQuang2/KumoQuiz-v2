import { Moon, Sun } from 'lucide-react'

export type Theme = 'light' | 'dark'

export function ThemeToggleButton({
  theme,
  onToggle,
}: {
  theme: Theme
  onToggle: () => void
}) {
  const nextTheme = theme === 'light' ? 'dark' : 'light'
  const Icon = theme === 'light' ? Moon : Sun

  return (
    <button
      type="button"
      onClick={onToggle}
      className="inline-flex items-center gap-2 whitespace-nowrap rounded-xl border border-line bg-surface px-3 py-2 text-sm font-medium text-ink transition hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      aria-label={`Chuyển sang chế độ ${nextTheme === 'dark' ? 'tối' : 'sáng'}`}
    >
      <Icon size={16} aria-hidden="true" />
      <span className="hidden sm:inline">
        {nextTheme === 'dark' ? 'Tối' : 'Sáng'}
      </span>
    </button>
  )
}
