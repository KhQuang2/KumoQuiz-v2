import type { Question } from '../types/quiz'

interface SearchIndexEntry {
  withDiacritics: string
  withoutDiacritics: string
}

const searchIndexCache = new WeakMap<Question, SearchIndexEntry>()

function stripHtmlTags(value: string): string {
  if (!value.includes('<')) return value
  return value.replace(/<[^>]+>/g, ' ')
}

export function normalizeWithDiacritics(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim()
}

export function normalizeWithoutDiacritics(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

function hasVietnameseDiacritics(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) > 127) return true
  }
  return false
}

function getQuestionSearchEntry(question: Question): SearchIndexEntry {
  const cached = searchIndexCache.get(question)
  if (cached) return cached

  const parts: string[] = []
  if (question.originalNumber) parts.push(question.originalNumber)
  if (question.section) parts.push(question.section)
  if (question.rawText) parts.push(question.rawText)
  if (question.displayHtml && question.displayHtml !== question.rawText) {
    parts.push(stripHtmlTags(question.displayHtml))
  }

  for (const option of question.options) {
    parts.push(option.label)
    if (option.rawText) parts.push(option.rawText)
    if (option.displayHtml && option.displayHtml !== option.rawText) {
      parts.push(stripHtmlTags(option.displayHtml))
    }
  }

  const combined = parts.join(' ')
  const entry: SearchIndexEntry = {
    withDiacritics: normalizeWithDiacritics(combined),
    withoutDiacritics: normalizeWithoutDiacritics(combined),
  }
  searchIndexCache.set(question, entry)
  return entry
}

export function matchesQuestionSearch(
  question: Question,
  rawQuery: string,
  displayNumber?: number,
): boolean {
  const trimmed = rawQuery.trim()
  if (trimmed.length === 0) return true

  const entry = getQuestionSearchEntry(question)
  const displayPrefix =
    displayNumber !== undefined ? `câu ${displayNumber} ${displayNumber} ` : ''

  if (hasVietnameseDiacritics(trimmed)) {
    const normalizedQuery = normalizeWithDiacritics(trimmed)
    return `${displayPrefix}${entry.withDiacritics}`.includes(normalizedQuery)
  }

  const normalizedAsciiQuery = normalizeWithoutDiacritics(trimmed)
  if (normalizedAsciiQuery.length === 0) return true
  const asciiPrefix =
    displayNumber !== undefined ? `cau ${displayNumber} ${displayNumber} ` : ''
  return `${asciiPrefix}${entry.withoutDiacritics}`.includes(
    normalizedAsciiQuery,
  )
}
