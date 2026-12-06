import type { QuizSessionConfig } from './quizSession'

const DRAFT_STORAGE_KEY = 'kumoquiz-active-session'

export interface DraftSession {
  quizId: string
  quizTitle: string
  config: QuizSessionConfig
  sessionQuestionIds: string[]
  answers: Record<string, string>
  flaggedQuestionIds: string[]
  elapsedSeconds: number
  startedAt: number
  updatedAt: number
}

export function saveDraftSession(draft: DraftSession): void {
  try {
    window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft))
  } catch {
    // Bỏ qua nếu localStorage đầy hoặc bị chặn
  }
}

export function loadDraftSession(): DraftSession | null {
  try {
    const raw = window.localStorage.getItem(DRAFT_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<DraftSession>
    if (
      typeof parsed.quizId !== 'string' ||
      !Array.isArray(parsed.sessionQuestionIds) ||
      typeof parsed.answers !== 'object' ||
      parsed.answers === null
    ) {
      return null
    }
    return parsed as DraftSession
  } catch {
    return null
  }
}

export function clearDraftSession(): void {
  try {
    window.localStorage.removeItem(DRAFT_STORAGE_KEY)
  } catch {
    // Bỏ qua
  }
}
