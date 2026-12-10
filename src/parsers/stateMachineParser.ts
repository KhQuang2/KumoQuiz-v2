import type { Option, Question } from '../types/quiz'
import { sliceHtmlByVisibleRange } from '../utils/htmlSlice'
import { parseBulkAnswerKey, recalculateQuestionMeta } from '../utils/quizEditorHelpers'
import {
  classifyLine,
  detectExplicitQuestionMarkers,
  type LineClassification,
  type ParsedLine,
} from './lineClassifier'

type ParserState = 'IDLE' | 'IN_QUESTION' | 'IN_OPTION' | 'IN_ANSWER_SECTION'

export interface AnswerSectionBlock {
  section?: string
  targetSectionHint?: string
  lines: string[]
}

interface QuestionBuilder {
  id: string
  originalNumber?: string
  section?: string
  rawText: string
  displayHtml: string
  imageIds: string[]
  options: Option[]
  answerLabel?: string
}

function parseRomanNumeral(roman: string): number | null {
  const normalized = roman.trim().toUpperCase()
  if (!/^[IVXLCDM]+$/.test(normalized)) return null

  const values: Record<string, number> = {
    I: 1,
    V: 5,
    X: 10,
    L: 50,
    C: 100,
    D: 500,
    M: 1000,
  }
  let total = 0
  let previous = 0

  for (let index = normalized.length - 1; index >= 0; index -= 1) {
    const current = values[normalized[index]] ?? 0
    if (current < previous) {
      total -= current
    } else {
      total += current
      previous = current
    }
  }

  return total > 0 ? total : null
}

function normalizeSectionKey(text?: string): string | null {
  if (!text) return null
  const trimmed = text.trim()
  if (trimmed.length === 0) return null

  const scopedMatch =
    /(?:^|\b)(CHƯƠNG|PHẦN|BÀI|MÃ[ \t]+ĐỀ)[ \t]+(\d+|[IVXLCDM]+)\b/iu.exec(
      trimmed,
    )
  if (scopedMatch) {
    const rawType = scopedMatch[1]
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/gi, 'd')
      .replace(/\s+/g, '')
      .toUpperCase()
    const rawNumber = scopedMatch[2]
    const parsedNumber = /^\d+$/.test(rawNumber)
      ? Number(rawNumber)
      : parseRomanNumeral(rawNumber)
    if (parsedNumber !== null) {
      return `${rawType}_${parsedNumber}`
    }
  }

  const romanPrefixMatch = /^([IVXLCDM]{1,8})\.[ \t]+/i.exec(trimmed)
  if (romanPrefixMatch) {
    const parsedNumber = parseRomanNumeral(romanPrefixMatch[1])
    if (parsedNumber !== null) {
      return `ROMAN_${parsedNumber}`
    }
  }

  return trimmed.replace(/\s+/g, ' ').toUpperCase()
}

function extractQuestionNumber(originalNumber?: string): number | null {
  if (!originalNumber) return null
  const match = /\d+/.exec(originalNumber)
  return match ? Number(match[0]) : null
}

function extractAnswerMapFromLines(lines: string[]): Map<number, string> {
  const answerMap = new Map<number, string>()
  const indexedPattern =
    /(?:^|[\s,;|])(?:câu\s*)?(\d+)\s*[:.)-]?\s*([A-F])(?=$|[\s,;|])/giu

  for (const line of lines) {
    indexedPattern.lastIndex = 0
    for (const match of line.matchAll(indexedPattern)) {
      const questionNumber = Number(match[1])
      const answerLabel = match[2].toUpperCase()
      if (!Number.isFinite(questionNumber) || questionNumber < 1) continue
      if (!answerMap.has(questionNumber)) {
        answerMap.set(questionNumber, answerLabel)
      }
    }
  }

  return answerMap
}

function applyScopedAnswerSections(
  questions: Question[],
  answerSections: AnswerSectionBlock[],
): Question[] {
  if (answerSections.length === 0 || questions.length === 0) {
    return questions
  }

  const parsedBlocks = answerSections
    .map((block) => ({
      block,
      answerMap: extractAnswerMapFromLines(block.lines),
      scopeKey:
        normalizeSectionKey(block.targetSectionHint) ??
        normalizeSectionKey(block.section),
    }))
    .filter((item) => item.answerMap.size > 0)

  if (parsedBlocks.length === 0) {
    return questions
  }

  const hasExplicitScopedHeader = parsedBlocks.some(
    (item) => item.block.targetSectionHint !== undefined,
  )
  const shouldApplyBySection =
    parsedBlocks.length > 1 || hasExplicitScopedHeader

  if (!shouldApplyBySection) {
    const { updatedQuestions } = parseBulkAnswerKey(
      answerSections.flatMap((block) => block.lines).join('\n'),
      questions,
    )
    return updatedQuestions
  }

  const answersByScope = new Map<string, Map<number, string>>()
  const unscopedAnswers = new Map<number, string>()

  for (const item of parsedBlocks) {
    if (item.scopeKey) {
      let targetMap = answersByScope.get(item.scopeKey)
      if (!targetMap) {
        targetMap = new Map<number, string>()
        answersByScope.set(item.scopeKey, targetMap)
      }
      for (const [qNum, label] of item.answerMap) {
        if (!targetMap.has(qNum)) {
          targetMap.set(qNum, label)
        }
      }
    } else {
      for (const [qNum, label] of item.answerMap) {
        if (!unscopedAnswers.has(qNum)) {
          unscopedAnswers.set(qNum, label)
        }
      }
    }
  }

  const relativeIndexByScope = new Map<string, number>()

  return questions.map((question, globalIndex) => {
    const qScopeKey = normalizeSectionKey(question.section)
    let answerLabel: string | undefined

    if (qScopeKey && answersByScope.has(qScopeKey)) {
      const nextRelativeIndex = (relativeIndexByScope.get(qScopeKey) ?? 0) + 1
      relativeIndexByScope.set(qScopeKey, nextRelativeIndex)
      const qNum =
        extractQuestionNumber(question.originalNumber) ?? nextRelativeIndex
      answerLabel = answersByScope.get(qScopeKey)?.get(qNum)
    } else if (unscopedAnswers.size > 0) {
      const qNum =
        extractQuestionNumber(question.originalNumber) ?? globalIndex + 1
      answerLabel = unscopedAnswers.get(qNum)
    }

    if (!answerLabel) return question

    const optionId = getOptionIdByLabel(question.options, answerLabel)
    return recalculateQuestionMeta({
      ...question,
      correctOptionId: optionId,
    })
  })
}

function appendText(current: string, value: string): string {
  return current.length === 0 ? value : `${current}\n${value}`
}

function isAnswerKeyOnlyLine(text: string): boolean {
  const trimmed = text.trim()
  if (trimmed.length === 0) return false
  return /^(?:(?:câu[ \t]*)?\d+[ \t]*[:.)-]?[ \t]*[A-F](?:[ \t,;|]+|$))+$/iu.test(
    trimmed,
  )
}

function isUppercaseSectionSubtitle(text: string): boolean {
  const trimmed = text.trim()
  if (trimmed.length === 0 || trimmed.length > 160) return false
  if (trimmed.endsWith('?')) return false
  const hasLetter = /\p{L}/u.test(trimmed)
  return hasLetter && trimmed === trimmed.toUpperCase()
}

function appendSectionSubtitle(currentSection: string, subtitle: string): string {
  const cleanSection = currentSection.trim()
  const cleanSubtitle = subtitle.trim()
  if (/:\s*\S/.test(cleanSection)) {
    return `${cleanSection} ${cleanSubtitle}`
  }
  return `${cleanSection.replace(/[:.\s]+$/, '')}: ${cleanSubtitle}`
}

function isRangeHighlighted(
  line: ParsedLine,
  startIndex: number,
  endIndex: number,
): boolean {
  if (!line.highlightedRanges) return line.isHighlighted === true
  return line.highlightedRanges.some(
    (range) => range.start < endIndex && range.end > startIndex,
  )
}

function appendUniqueImages(target: string[], imageIds: string[]): void {
  for (const imageId of imageIds) {
    if (!target.includes(imageId)) target.push(imageId)
  }
}

function mergeFragmentedQuestions(questions: Question[]): Question[] {
  const mergedQuestions: Question[] = []

  for (let index = 0; index < questions.length; index += 1) {
    const question = questions[index]
    if (!question) continue

    const nextQuestion = questions[index + 1]
    if (
      question.options.length === 0 &&
      nextQuestion &&
      !nextQuestion.originalNumber?.trim() &&
      nextQuestion.options.length > 0
    ) {
      const mergedQuestion = recalculateQuestionMeta({
        ...question,
        rawText: [question.rawText, nextQuestion.rawText]
          .filter((text) => text.length > 0)
          .join('\n'),
        displayHtml: [question.displayHtml, nextQuestion.displayHtml]
          .filter((html) => html.length > 0)
          .join('\n'),
        imageIds: [
          ...new Set([...question.imageIds, ...nextQuestion.imageIds]),
        ],
        options: nextQuestion.options,
        correctOptionId: nextQuestion.correctOptionId,
        parseWarnings: [
          ...new Set([...question.parseWarnings, ...nextQuestion.parseWarnings]),
        ],
      })

      mergedQuestions.push(mergedQuestion)
      index += 1
      continue
    }

    mergedQuestions.push(question)
  }

  return mergedQuestions.map((question, orderIndex) => ({
    ...question,
    orderIndex,
  }))
}

function getContentEndBeforeMarker(text: string, markerIndex: number): number {
  let endIndex = markerIndex
  while (endIndex > 0 && /[ \t]/.test(text[endIndex - 1])) {
    endIndex -= 1
  }
  return endIndex
}

function createOption(
  label: string,
  rawText: string,
  displayHtml: string,
  imageIds: string[],
  isHighlighted: boolean,
): Option {
  return {
    id: crypto.randomUUID(),
    label,
    rawText,
    displayHtml,
    imageIds: [...new Set(imageIds)],
    ...(isHighlighted ? { isAutoDetectedCorrect: true } : {}),
  }
}

function appendQuestionContent(
  question: QuestionBuilder,
  text: string,
  html: string,
  imageIds: string[],
): void {
  question.rawText = appendText(question.rawText, text)
  question.displayHtml = appendText(question.displayHtml, html)
  appendUniqueImages(question.imageIds, imageIds)
}

function appendOptionContent(
  option: Option,
  text: string,
  html: string,
  imageIds: string[],
  isHighlighted: boolean,
): Option {
  return {
    ...option,
    rawText: appendText(option.rawText, text),
    displayHtml: appendText(option.displayHtml, html),
    imageIds: [...new Set([...option.imageIds, ...imageIds])],
    ...(isHighlighted ? { isAutoDetectedCorrect: true } : {}),
  }
}

function getOptionIdByLabel(options: Option[], label: string): string | null {
  const normalizedLabel = label.trim().toUpperCase()
  const matches = options.filter(
    (option) => option.label.trim().toUpperCase() === normalizedLabel,
  )
  return matches.length === 1 ? matches[0].id : null
}

export function parseLinesToQuestions(lines: ParsedLine[]): {
  questions: Question[]
  unparsedBlocks: string[]
} {
  const questions: Question[] = []
  const unparsedBlocks: string[] = []
  const answerSections: AnswerSectionBlock[] = []
  const fileUsesExplicitMarkers = detectExplicitQuestionMarkers(lines)
  let state: ParserState = 'IDLE'
  let currentSection: string | undefined
  let canAppendSectionSubtitle = false
  let currentQuestion: QuestionBuilder | undefined
  let currentOption: Option | undefined
  let currentAnswerSection: AnswerSectionBlock | undefined
  let unparsedBuffer = ''

  function flushAnswerSection(): void {
    if (!currentAnswerSection) return
    if (currentAnswerSection.lines.length > 0) {
      answerSections.push(currentAnswerSection)
    }
    currentAnswerSection = undefined
  }

  function collectUnparsed(text: string): void {
    unparsedBuffer = appendText(unparsedBuffer, text)
  }

  function flushUnparsed(): void {
    if (unparsedBuffer.length > 0) unparsedBlocks.push(unparsedBuffer)
    unparsedBuffer = ''
  }

  function flushOption(): void {
    if (!currentQuestion || !currentOption) return
    currentQuestion.options.push(currentOption)
    currentOption = undefined
  }

  function flushQuestion(): void {
    if (!currentQuestion) return
    flushOption()

    const inlineAnswerOptionId = currentQuestion.answerLabel
      ? getOptionIdByLabel(currentQuestion.options, currentQuestion.answerLabel)
      : null
    const highlightedOptions = currentQuestion.options.filter(
      (option) => option.isAutoDetectedCorrect,
    )
    const correctOptionId =
      inlineAnswerOptionId ??
      (highlightedOptions.length === 1 ? highlightedOptions[0].id : null)

    const question: Question = recalculateQuestionMeta({
      id: currentQuestion.id,
      orderIndex: questions.length,
      ...(currentQuestion.originalNumber
        ? { originalNumber: currentQuestion.originalNumber }
        : {}),
      ...(currentQuestion.section ? { section: currentQuestion.section } : {}),
      rawText: currentQuestion.rawText,
      displayHtml: currentQuestion.displayHtml,
      imageIds: currentQuestion.imageIds,
      options: currentQuestion.options,
      correctOptionId,
      lockShuffleOptions: false,
      confidenceScore: 0,
      parseWarnings: [],
    })

    questions.push(question)
    currentQuestion = undefined
    currentOption = undefined
  }

  function beginQuestion(
    classification: Extract<LineClassification, { type: 'QUESTION_START' }>,
    line: ParsedLine,
  ): void {
    currentQuestion = {
      id: crypto.randomUUID(),
      ...(classification.originalNumber
        ? { originalNumber: classification.originalNumber }
        : {}),
      ...(currentSection ? { section: currentSection } : {}),
      rawText: '',
      displayHtml: '',
      imageIds: [],
      options: [],
    }
    appendQuestionContent(
      currentQuestion,
      classification.contentText,
      classification.contentHtml,
      line.imageIds,
    )
    state = 'IN_QUESTION'
  }

  function beginOption(
    label: string,
    rawText: string,
    html: string,
    imageIds: string[],
    isHighlighted: boolean,
  ): void {
    if (!currentQuestion) return
    flushOption()
    currentOption = createOption(
      label,
      rawText,
      html,
      imageIds,
      isHighlighted,
    )
    state = 'IN_OPTION'
  }

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (!line) continue

    const isInsideQuestionWithoutOptions = Boolean(
      currentQuestion !== undefined && currentQuestion.options.length === 0,
    )
    const classification = classifyLine(line, lines[index + 1], {
      isInsideQuestionWithoutOptions,
      fileUsesExplicitMarkers,
    })

    if (state === 'IN_ANSWER_SECTION') {
      const isPureAnswerLine = isAnswerKeyOnlyLine(line.text)
      const shouldExitAnswerSection =
        !isPureAnswerLine &&
        (classification.type === 'SECTION' ||
          classification.type === 'ANSWER_TABLE_HEADER' ||
          classification.type === 'QUESTION_START')

      if (!shouldExitAnswerSection) {
        currentAnswerSection?.lines.push(line.text)
        continue
      }

      flushAnswerSection()
      state = 'IDLE'
    }

    switch (classification.type) {
      case 'SECTION': {
        flushQuestion()
        flushUnparsed()
        currentSection = classification.title.trim()
        canAppendSectionSubtitle = true
        state = 'IDLE'
        break
      }
      case 'QUESTION_START': {
        flushQuestion()
        flushUnparsed()
        canAppendSectionSubtitle = false
        beginQuestion(classification, line)
        break
      }
      case 'OPTION_START': {
        if (!currentQuestion) {
          canAppendSectionSubtitle = false
          collectUnparsed(line.text)
          break
        }

        const markers = classification.inlineOptionMarkers ?? []
        const firstMarker = markers[0]
        const firstOptionEnd = firstMarker
          ? getContentEndBeforeMarker(line.text, firstMarker.markerIndex)
          : line.text.length

        beginOption(
          classification.label,
          classification.contentText,
          classification.contentHtml,
          line.imageIds,
          isRangeHighlighted(line, 0, firstOptionEnd),
        )

        for (let markerIndex = 0; markerIndex < markers.length; markerIndex += 1) {
          const marker = markers[markerIndex]
          if (!marker) continue
          const nextMarker = markers[markerIndex + 1]
          const contentEnd = nextMarker
            ? getContentEndBeforeMarker(line.text, nextMarker.markerIndex)
            : line.text.length

          beginOption(
            marker.label,
            line.text.slice(marker.contentStartIndex, contentEnd),
            sliceHtmlByVisibleRange(
              line.html,
              marker.contentStartIndex,
              contentEnd,
            ),
            [],
            isRangeHighlighted(line, marker.contentStartIndex, contentEnd),
          )
        }
        break
      }
      case 'INLINE_ANSWER': {
        if (currentQuestion) {
          currentQuestion.answerLabel = classification.answerLabel
        } else {
          canAppendSectionSubtitle = false
          collectUnparsed(line.text)
        }
        break
      }
      case 'ANSWER_TABLE_HEADER': {
        flushQuestion()
        flushUnparsed()
        flushAnswerSection()
        canAppendSectionSubtitle = false
        currentAnswerSection = {
          ...(currentSection ? { section: currentSection } : {}),
          ...(classification.targetSection
            ? { targetSectionHint: classification.targetSection }
            : {}),
          lines: [],
        }
        state = 'IN_ANSWER_SECTION'
        break
      }
      case 'CONTINUATION': {
        if (currentOption) {
          currentOption = appendOptionContent(
            currentOption,
            classification.text,
            classification.html,
            line.imageIds,
            line.isHighlighted === true,
          )
        } else if (currentQuestion) {
          appendQuestionContent(
            currentQuestion,
            classification.text,
            classification.html,
            line.imageIds,
          )
        } else if (
          currentSection &&
          canAppendSectionSubtitle &&
          isUppercaseSectionSubtitle(classification.text)
        ) {
          currentSection = appendSectionSubtitle(
            currentSection,
            classification.text,
          )
        } else {
          canAppendSectionSubtitle = false
          collectUnparsed(classification.text)
        }
        break
      }
    }
  }

  flushQuestion()
  flushUnparsed()
  flushAnswerSection()

  let finalQuestions = mergeFragmentedQuestions(questions)
  finalQuestions = applyScopedAnswerSections(finalQuestions, answerSections)

  return { questions: finalQuestions, unparsedBlocks }
}
