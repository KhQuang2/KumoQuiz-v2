import { sliceHtmlByVisibleRange } from '../utils/htmlSlice'

export interface TextRange {
  start: number
  end: number
}

export interface ParsedLine {
  /** Văn bản nguồn chưa chuẩn hóa, dùng để nhận diện cấu trúc. */
  text: string
  /** HTML hoặc MathML tương ứng với dòng nguồn. */
  html: string
  imageIds: string[]
  isHighlighted?: boolean
  highlightedRanges?: TextRange[]
  pageNumber?: number
}

export type LineClassification =
  | { type: 'SECTION'; title: string }
  | {
      type: 'QUESTION_START'
      originalNumber?: string
      contentText: string
      contentHtml: string
    }
  | {
      type: 'OPTION_START'
      label: string
      contentText: string
      contentHtml: string
      /** Vị trí để parser tách các phương án còn lại trên cùng dòng. */
      inlineOptionMarkers?: Array<{
        label: string
        markerIndex: number
        contentStartIndex: number
      }>
    }
  | { type: 'INLINE_ANSWER'; answerLabel: string }
  | { type: 'ANSWER_TABLE_HEADER'; targetSection?: string }
  | { type: 'CONTINUATION'; text: string; html: string }

interface OptionPrefix {
  label: string
  endIndex: number
}

const KNOWN_PROPER_ABBREVIATION_PREFIX =
  /^[ \t]*[A-F]\.[ \t]*(?:Mác|Ăngghen|Lênin|Xmít|Xmit|Phuriê|Ôoen|Ricácđô|Hêghen|Phoiơbắc|Bônapactơ|Causky|Đuyrinh|Stalin)\b/u

function getOptionPrefix(text: string): OptionPrefix | undefined {
  const match = /^[ \t]*([A-Fa-f])[.)](?![A-Za-z]\.)/.exec(text)
  if (!match) return undefined

  return {
    label: match[1].toUpperCase(),
    endIndex: match[0].length,
  }
}

function getSectionTitle(text: string): string | undefined {
  if (
    /^[ \t]*(?:PHẦN|CHƯƠNG)[ \t]+(?:\d+|[IVXLCDM]+)\b(?:[ \t]*[:.]|[ \t]+|$)/i.test(
      text,
    )
  ) {
    return text
  }

  if (
    /^[ \t]*[IVXLCDM]{1,8}\.[ \t]+\S/i.test(text) &&
    !/^[ \t]*[CD]\.[ \t]+/i.test(text)
  ) {
    return text
  }

  return undefined
}

function getAnswerTableHeader(
  text: string,
): { targetSection?: string } | undefined {
  const trimmed = text.trim()
  if (trimmed.length === 0) return undefined

  const scopedMatch =
    /^(?:BẢNG[ \t]+)?ĐÁP[ \t]+ÁN(?:[ \t]+THAM[ \t]+KHẢO)?[ \t]+((?:CHƯƠNG|PHẦN|BÀI|MÃ[ \t]+ĐỀ)[ \t]+(?:\d+|[IVXLCDM]+))\b(?:[ \t]*[:.-][ \t]*.*)?$/i.exec(
      trimmed,
    )
  if (scopedMatch) {
    return { targetSection: scopedMatch[1].trim() }
  }

  if (
    /^(?:BẢNG[ \t]+ĐÁP[ \t]+ÁN|ĐÁP[ \t]+ÁN[ \t]+THAM[ \t]+KHẢO)(?:[ \t]*[:.-][ \t]*.*)?$/i.test(
      trimmed,
    )
  ) {
    return {}
  }

  if (/^ĐÁP[ \t]+ÁN[ \t]*[:.-]?[ \t]*$/i.test(trimmed)) {
    return {}
  }

  return undefined
}

function getExplicitQuestion(
  line: ParsedLine,
): LineClassification | undefined {
  const match = /^[ \t]*(Câu[ \t]+\d+|Bài[ \t]+\d+)[ \t]*[.:)]/i.exec(
    line.text,
  )
  if (!match) return undefined

  return {
    type: 'QUESTION_START',
    originalNumber: match[1],
    contentText: line.text.slice(match[0].length),
    contentHtml: sliceHtmlByVisibleRange(
      line.html,
      match[0].length,
      Number.POSITIVE_INFINITY,
    ),
  }
}

export function detectExplicitQuestionMarkers(lines: ParsedLine[]): boolean {
  let markerCount = 0
  const markerPattern =
    /^[ \t]*(?:Câu|Bài)[ \t]+\d+(?=[ \t.:)]|$)/gim

  for (const line of lines) {
    markerPattern.lastIndex = 0
    while (markerPattern.exec(line.text) !== null) {
      markerCount += 1
      if (markerCount >= 2) return true
    }
  }

  return false
}

function getInlineAnswer(text: string): string | undefined {
  const match =
    /^[ \t]*(?:ĐÁP[ \t]*ÁN|CHỌN|KEY)[ \t]*[:.-]?[ \t]*([A-F])(?:\b|$)/i.exec(
      text,
    )
  return match?.[1].toUpperCase()
}

function isNextSequentialLabel(previousLabel: string, nextLabel: string): boolean {
  return nextLabel.charCodeAt(0) === previousLabel.charCodeAt(0) + 1
}

interface CandidateInlineMarker {
  label: string
  markerIndex: number
  contentStartIndex: number
  hasColumnTab: boolean
  hasWideSpacing: boolean
  hasSentenceBoundary: boolean
  hasSpaceAfterDelimiter: boolean
}

function hasSequentialSuccessor(
  candidates: CandidateInlineMarker[],
  fromIndex: number,
  currentLabel: string,
): boolean {
  for (let index = fromIndex + 1; index < candidates.length; index += 1) {
    const nextCandidate = candidates[index]
    if (
      nextCandidate.hasSpaceAfterDelimiter &&
      isNextSequentialLabel(currentLabel, nextCandidate.label)
    ) {
      return true
    }
  }
  return false
}

function isTrueFalseInlinePair(
  text: string,
  startIndex: number,
  marker: CandidateInlineMarker,
): boolean {
  if (marker.label !== 'B') return false
  const firstText = text
    .slice(startIndex, marker.markerIndex)
    .trim()
    .replace(/[.!?]+$/, '')
    .toLowerCase()
  const secondText = text
    .slice(marker.contentStartIndex)
    .trim()
    .replace(/[.!?]+$/, '')
    .toLowerCase()

  return (
    (firstText === 'đúng' && secondText === 'sai') ||
    (firstText === 'sai' && secondText === 'đúng') ||
    (firstText === 'true' && secondText === 'false') ||
    (firstText === 'false' && secondText === 'true')
  )
}

function getInlineOptionMarkers(
  text: string,
  startIndex: number,
  firstOptionLabel: string,
): Array<{
  label: string
  markerIndex: number
  contentStartIndex: number
}> {
  const candidates: CandidateInlineMarker[] = []
  const markerPattern = /([ \t]+)([A-Fa-f])[.)](?=[ \t]*\S)/g
  markerPattern.lastIndex = startIndex

  let match: RegExpExecArray | null
  while ((match = markerPattern.exec(text)) !== null) {
    const leadingSpaces = match[1]
    const label = match[2].toUpperCase()
    const markerIndex = match.index + leadingSpaces.length
    const contentStartIndex = markerIndex + match[2].length + 1
    const charBeforeSpaces = match.index > 0 ? text[match.index - 1] : ''

    candidates.push({
      label,
      markerIndex,
      contentStartIndex,
      hasColumnTab: leadingSpaces.includes('\t'),
      hasWideSpacing: leadingSpaces.length >= 2,
      hasSentenceBoundary:
        /[.;?!:)]/.test(charBeforeSpaces) && leadingSpaces.length >= 1,
      hasSpaceAfterDelimiter: /^[ \t]+\S/.test(text.slice(contentStartIndex)),
    })
  }

  const markers: Array<{
    label: string
    markerIndex: number
    contentStartIndex: number
  }> = []
  const normalizedFirstLabel = firstOptionLabel.toUpperCase()
  let lastAcceptedLabel = normalizedFirstLabel
  let lastContentStart = startIndex

  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index]
    const hasContentBefore =
      text.slice(lastContentStart, candidate.markerIndex).trim().length > 0
    if (!hasContentBefore) {
      continue
    }

    const isProperAbbreviation =
      !candidate.hasColumnTab &&
      !candidate.hasWideSpacing &&
      KNOWN_PROPER_ABBREVIATION_PREFIX.test(text.slice(candidate.markerIndex))
    if (isProperAbbreviation) {
      continue
    }

    const isSequential = isNextSequentialLabel(lastAcceptedLabel, candidate.label)
    const isStrongBoundary =
      candidate.hasColumnTab ||
      candidate.hasWideSpacing ||
      (candidate.hasSentenceBoundary && isSequential)
    const isPartOfSequentialChain =
      isSequential &&
      candidate.hasSpaceAfterDelimiter &&
      (lastAcceptedLabel !== normalizedFirstLabel ||
        hasSequentialSuccessor(candidates, index, candidate.label) ||
        isTrueFalseInlinePair(text, startIndex, candidate))

    if (!isStrongBoundary && !isPartOfSequentialChain) {
      continue
    }

    markers.push({
      label: candidate.label,
      markerIndex: candidate.markerIndex,
      contentStartIndex: candidate.contentStartIndex,
    })
    lastAcceptedLabel = candidate.label
    lastContentStart = candidate.contentStartIndex
  }

  return markers
}

export function classifyLine(
  line: ParsedLine,
  nextLine?: ParsedLine,
  context?: {
    isInsideQuestionWithoutOptions: boolean
    fileUsesExplicitMarkers: boolean
  },
): LineClassification {
  const answerTableHeader = getAnswerTableHeader(line.text)
  if (answerTableHeader) {
    return {
      type: 'ANSWER_TABLE_HEADER',
      ...(answerTableHeader.targetSection
        ? { targetSection: answerTableHeader.targetSection }
        : {}),
    }
  }

  const sectionTitle = getSectionTitle(line.text)
  if (sectionTitle !== undefined) {
    return { type: 'SECTION', title: sectionTitle }
  }

  const question = getExplicitQuestion(line)
  if (question) return question

  const answerLabel = getInlineAnswer(line.text)
  if (answerLabel) {
    return { type: 'INLINE_ANSWER', answerLabel }
  }

  const option = getOptionPrefix(line.text)
  if (option) {
    const markers = getInlineOptionMarkers(
      line.text,
      option.endIndex,
      option.label,
    )
    const isSuspiciousFirstOption =
      context?.isInsideQuestionWithoutOptions === true &&
      option.label !== 'A' &&
      markers.length === 0 &&
      KNOWN_PROPER_ABBREVIATION_PREFIX.test(line.text)

    if (!isSuspiciousFirstOption) {
      const firstInlineMarker = markers[0]
      const contentEndIndex = firstInlineMarker
        ? firstInlineMarker.markerIndex -
          (line.text
            .slice(0, firstInlineMarker.markerIndex)
            .match(/[ \t]*$/)?.[0].length ?? 0)
        : line.text.length

      return {
        type: 'OPTION_START',
        label: option.label,
        contentText: line.text.slice(option.endIndex, contentEndIndex),
        contentHtml: sliceHtmlByVisibleRange(
          line.html,
          option.endIndex,
          contentEndIndex,
        ),
        ...(markers.length > 0 ? { inlineOptionMarkers: markers } : {}),
      }
    }
  }

  if (
    context?.isInsideQuestionWithoutOptions === false &&
    !context.fileUsesExplicitMarkers &&
    nextLine &&
    /[:?][ \t]*$/.test(line.text) &&
    getOptionPrefix(nextLine.text)?.label === 'A'
  ) {
    return {
      type: 'QUESTION_START',
      contentText: line.text,
      contentHtml: line.html,
    }
  }

  return {
    type: 'CONTINUATION',
    text: line.text,
    html: line.html,
  }
}
