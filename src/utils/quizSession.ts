import type { Option, Question, QuizAttempt } from '../types/quiz'

export interface QuizSessionConfig {
  mode: QuizAttempt['mode']
  shuffleQuestions: boolean
  shuffleOptions: boolean
  autoAdvance?: boolean
  autoAdvanceSeconds?: number
  filterSection?: string
  filterSections?: string[]
  onlyQuestionIds?: string[]
  timeLimitMinutes?: number
  questionLimit?: number
}

export interface QuizScore {
  totalQuestions: number
  correctCount: number
  wrongCount: number
  unansweredCount: number
  scoreOn10: number
  wrongQuestionIds: string[]
}

function fisherYatesShuffle<T>(items: readonly T[]): T[] {
  const shuffledItems = [...items]

  for (let index = shuffledItems.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1))
    const currentItem = shuffledItems[index]
    shuffledItems[index] = shuffledItems[swapIndex]
    shuffledItems[swapIndex] = currentItem
  }

  return shuffledItems
}

function optionLabel(index: number): string {
  let value = index + 1
  let label = ''

  while (value > 0) {
    value -= 1
    label = String.fromCharCode(65 + (value % 26)) + label
    value = Math.floor(value / 26)
  }

  return label
}

function shuffleOptions(options: Option[]): Option[] {
  return fisherYatesShuffle(options).map((option, index) => ({
    ...option,
    label: optionLabel(index),
  }))
}

export function prepareSessionQuestions(
  questions: Question[],
  config: QuizSessionConfig,
): Question[] {
  const allowedIds =
    config.onlyQuestionIds === undefined
      ? undefined
      : new Set(config.onlyQuestionIds)

  const allowedSections =
    config.filterSections && config.filterSections.length > 0
      ? new Set(config.filterSections)
      : undefined

  const filteredQuestions = questions.filter(
    (question) =>
      (config.filterSection === undefined ||
        question.section === config.filterSection) &&
      (allowedSections === undefined ||
        (question.section !== undefined &&
          allowedSections.has(question.section))) &&
      (allowedIds === undefined || allowedIds.has(question.id)),
  )

  const shuffledOrOrdered = config.shuffleQuestions
    ? fisherYatesShuffle(filteredQuestions)
    : filteredQuestions

  const limitedQuestions =
    config.questionLimit !== undefined &&
    Number.isFinite(config.questionLimit) &&
    config.questionLimit > 0
      ? shuffledOrOrdered.slice(0, Math.floor(config.questionLimit))
      : shuffledOrOrdered

  if (!config.shuffleOptions) return limitedQuestions

  return limitedQuestions.map((question) =>
    question.lockShuffleOptions
      ? question
      : { ...question, options: shuffleOptions(question.options) },
  )
}

export function calculateScore(
  questions: Question[],
  answers: Record<string, string>,
): QuizScore {
  let correctCount = 0
  let wrongCount = 0
  let unansweredCount = 0
  const wrongQuestionIds: string[] = []

  for (const question of questions) {
    const selectedOptionId = answers[question.id]
    if (selectedOptionId === undefined || selectedOptionId === '') {
      unansweredCount += 1
    } else if (selectedOptionId === question.correctOptionId) {
      correctCount += 1
    } else {
      wrongCount += 1
      wrongQuestionIds.push(question.id)
    }
  }

  const totalQuestions = questions.length
  const scoreOn10 =
    totalQuestions === 0
      ? 0
      : Number(((correctCount / totalQuestions) * 10).toFixed(2))

  return {
    totalQuestions,
    correctCount,
    wrongCount,
    unansweredCount,
    scoreOn10,
    wrongQuestionIds,
  }
}
