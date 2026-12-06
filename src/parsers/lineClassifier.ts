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
  | { type: 'ANSWER_TABLE_HEADER' }
  | { type: 'CONTINUATION'; text: string; html: string }

interface OptionPrefix {
  label: string
  endIndex: number
}

function getOptionPrefix(text: string): OptionPrefix | undefined {
  const match = /^[ \t]*([A-Fa-f])[.)]/.exec(text)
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

function isAnswerTableHeader(text: string): boolean {
  return /^[ \t]*(?:BẢNG[ \t]+ĐÁP[ \t]+ÁN|ĐÁP[ \t]+ÁN[ \t]+THAM[ \t]+KHẢO)[ \t]*(?:[:.-][ \t]*.*)?$/i.test(
    text,
  )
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

function getInlineOptionMarkers(
  text: string,
  startIndex: number,
): Array<{
  label: string
  markerIndex: number
  contentStartIndex: number
}> {
  const markers: Array<{
    label: string
    markerIndex: number
    contentStartIndex: number
  }> = []
  const markerPattern = /[ \t]+([A-Fa-f])[.)](?=[ \t]+\S)/g
  markerPattern.lastIndex = startIndex

  let match: RegExpExecArray | null
  while ((match = markerPattern.exec(text)) !== null) {
    const markerIndex = match.index + match[0].indexOf(match[1])
    markers.push({
      label: match[1].toUpperCase(),
      markerIndex,
      contentStartIndex: markerIndex + match[1].length + 1,
    })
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
  const sectionTitle = getSectionTitle(line.text)
  if (sectionTitle !== undefined) {
    return { type: 'SECTION', title: sectionTitle }
  }

  const question = getExplicitQuestion(line)
  if (question) return question

  if (isAnswerTableHeader(line.text)) {
    return { type: 'ANSWER_TABLE_HEADER' }
  }

  const answerLabel = getInlineAnswer(line.text)
  if (answerLabel) {
    return { type: 'INLINE_ANSWER', answerLabel }
  }

  const option = getOptionPrefix(line.text)
  if (option) {
    const markers = getInlineOptionMarkers(line.text, option.endIndex)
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
