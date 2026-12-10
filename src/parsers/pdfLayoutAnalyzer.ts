export interface PdfTextItem {
  str: string
  x: number
  y: number
  width: number
  height: number
  fontName?: string
}

export interface PdfPageInput {
  pageNumber: number
  items: PdfTextItem[]
  pageWidth: number
  pageHeight: number
}

interface TextLine {
  anchorY: number
  items: PdfTextItem[]
}

const LINE_Y_TOLERANCE = 4
const ITEM_GAP_THRESHOLD = 2
const MIN_COLUMN_GAP_PX = 12
const COLUMN_GAP_FONT_MULTIPLIER = 1.6
const DEFAULT_FONT_HEIGHT = 10
const TOP_EDGE_RATIO = 0.88
const BOTTOM_EDGE_RATIO = 0.12
const REPEATED_BOILERPLATE_MIN_PAGES = 5
const REPEATED_BOILERPLATE_PAGE_RATIO = 0.3
const CENTER_BAND_START = 0.42
const CENTER_BAND_END = 0.58
const MAX_CENTER_ITEM_RATIO = 0.08

const KNOWN_BOILERPLATE_PATTERNS = [
  /scan\s+to\s+open\s+on\s+(?:studeersnel|studocu)/i,
  /^\s*downloaded\s+by\b/i,
  /\bdownloaded\s+by\b.*(?:@|\S+\.\S+)/i,
  /^\s*lOMoARcPSD\|\d+/i,
  /studocu\s+is\s+not\s+sponsored\s+or\s+endorsed/i,
]

function isPageNumber(text: string): boolean {
  return /^[ \t]*(?:\d{1,4}|Trang[ \t]+\d{1,4}|-[ \t]*\d{1,4}[ \t]*-|\d{1,4}[ \t]*\/[ \t]*\d{1,4})[ \t]*$/i.test(
    text,
  )
}

function isHeaderOrFooterPageNumberLine(
  anchorY: number,
  pageHeight: number,
  segmentText: string,
): boolean {
  const nearTop = anchorY > pageHeight * 0.94
  const nearBottom = anchorY < pageHeight * 0.085
  return (nearTop || nearBottom) && isPageNumber(segmentText)
}

function isKnownBoilerplateText(text: string): boolean {
  const trimmed = text.trim()
  if (trimmed.length === 0) return false
  return KNOWN_BOILERPLATE_PATTERNS.some((pattern) => pattern.test(trimmed))
}

function normalizeEdgeText(text: string): string {
  return text
    .trim()
    .replace(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, '<email>')
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .toLowerCase()
}

function getRightEdge(item: PdfTextItem): number {
  return item.x + Math.max(0, item.width)
}

function getReferenceFontHeight(items: PdfTextItem[]): number {
  const heights = items
    .map((item) => item.height)
    .filter((height) => Number.isFinite(height) && height > 0)
    .sort((left, right) => left - right)

  if (heights.length === 0) return DEFAULT_FONT_HEIGHT
  return heights[Math.floor(heights.length / 2)]
}

function getColumnGapThreshold(items: PdfTextItem[]): number {
  const lineFontHeight = getReferenceFontHeight(items)
  return Math.max(
    MIN_COLUMN_GAP_PX,
    lineFontHeight * COLUMN_GAP_FONT_MULTIPLIER,
  )
}

function splitLineIntoSegments(items: PdfTextItem[]): PdfTextItem[][] {
  const sortedItems = [...items]
    .filter((item) => item.str.trim().length > 0)
    .sort((left, right) => left.x - right.x || right.y - left.y)
  const columnGapThreshold = getColumnGapThreshold(sortedItems)
  const segments: PdfTextItem[][] = []
  let currentSegment: PdfTextItem[] = []
  let previousNonEmptyItem: PdfTextItem | undefined

  for (const item of sortedItems) {
    if (
      previousNonEmptyItem &&
      item.x - getRightEdge(previousNonEmptyItem) > columnGapThreshold &&
      currentSegment.length > 0
    ) {
      segments.push(currentSegment)
      currentSegment = [item]
    } else {
      currentSegment.push(item)
    }

    previousNonEmptyItem = item
  }

  if (currentSegment.length > 0) {
    segments.push(currentSegment)
  }

  return segments
}

function isTwoColumnLayout(
  items: PdfTextItem[],
  pageWidth: number,
): boolean {
  if (items.length < 4) return false

  const middleStart = pageWidth * CENTER_BAND_START
  const middleEnd = pageWidth * CENTER_BAND_END
  const middle = pageWidth * 0.5
  const leftItems = items.filter((item) => item.x < middle).length
  const rightItems = items.length - leftItems
  const itemsInCenterBand = items.filter((item) => {
    const itemWidth = Math.max(0, item.width)
    if (itemWidth === 0) {
      return item.x >= middleStart && item.x <= middleEnd
    }
    return item.x < middleEnd && getRightEdge(item) > middleStart
  }).length
  const allowedCenterItems = Math.max(
    1,
    Math.ceil(items.length * MAX_CENTER_ITEM_RATIO),
  )

  return (
    leftItems >= 2 &&
    rightItems >= 2 &&
    itemsInCenterBand <= allowedCenterItems
  )
}

function hasCompatibleLineFontHeight(
  lineItems: PdfTextItem[],
  candidate: PdfTextItem,
  pageHeight?: number,
): boolean {
  if (pageHeight === undefined || candidate.y >= pageHeight * BOTTOM_EDGE_RATIO) {
    return true
  }
  const lineHeight = getReferenceFontHeight(lineItems)
  if (candidate.height <= 0 || lineHeight <= 0) return true
  // Không gộp chú thích/footer cỡ nhỏ ở đáy trang (<= 8.5pt) vào dòng nội dung chính (>= 11.5pt)
  if (candidate.height <= 8.5 && lineHeight >= 11.5) return false
  if (lineHeight <= 8.5 && candidate.height >= 11.5) return false
  return true
}

function groupItemsIntoLines(
  items: PdfTextItem[],
  pageHeight?: number,
): TextLine[] {
  const sortedItems = [...items].sort(
    (left, right) => right.y - left.y || left.x - right.x,
  )
  const lines: TextLine[] = []

  for (const item of sortedItems) {
    const currentLine = lines[lines.length - 1]
    if (
      currentLine &&
      Math.abs(currentLine.anchorY - item.y) <= LINE_Y_TOLERANCE &&
      hasCompatibleLineFontHeight(currentLine.items, item, pageHeight)
    ) {
      currentLine.items.push(item)
    } else {
      lines.push({ anchorY: item.y, items: [item] })
    }
  }

  return lines
}

function joinLineItems(items: PdfTextItem[]): string {
  const sortedItems = [...items].sort(
    (left, right) => left.x - right.x || right.y - left.y,
  )
  const nonEmptyItems = sortedItems.filter((item) => item.str.trim().length > 0)
  const columnGapThreshold = getColumnGapThreshold(
    nonEmptyItems.length > 0 ? nonEmptyItems : sortedItems,
  )
  let text = ''
  let previousItem: PdfTextItem | undefined
  let sawWhitespaceSincePrevious = false

  for (const item of sortedItems) {
    if (item.str.trim().length === 0) {
      if (previousItem) {
        sawWhitespaceSincePrevious = true
      }
      continue
    }

    if (previousItem) {
      const gap = item.x - getRightEdge(previousItem)
      if (gap > columnGapThreshold) {
        if (!/\t$/.test(text)) {
          text = `${text.replace(/ +$/, '')}\t`
        }
      } else if (
        (gap > ITEM_GAP_THRESHOLD || sawWhitespaceSincePrevious) &&
        !/\s$/.test(text) &&
        !/^\s/.test(item.str)
      ) {
        text += ' '
      }
    }

    text += item.str
    previousItem = item
    sawWhitespaceSincePrevious = false
  }

  return text
}

function reconstructColumnLines(items: PdfTextItem[]): string[] {
  return groupItemsIntoLines(items).map((line) => joinLineItems(line.items))
}

function isEdgeLine(anchorY: number, pageHeight: number): boolean {
  return (
    anchorY > pageHeight * TOP_EDGE_RATIO ||
    anchorY < pageHeight * BOTTOM_EDGE_RATIO
  )
}

function detectRepeatedEdgeBoilerplates(pages: PdfPageInput[]): Set<string> {
  if (pages.length < REPEATED_BOILERPLATE_MIN_PAGES) {
    return new Set()
  }

  const pageHitsByText = new Map<string, Set<number>>()

  for (const page of pages) {
    if (
      !Number.isFinite(page.pageWidth) ||
      !Number.isFinite(page.pageHeight) ||
      page.pageWidth <= 0 ||
      page.pageHeight <= 0
    ) {
      continue
    }

    const bodyItems = page.items.filter(
      (item) => item.str.length > 0 && !isKnownBoilerplateText(item.str),
    )

    for (const line of groupItemsIntoLines(bodyItems, page.pageHeight)) {
      if (!isEdgeLine(line.anchorY, page.pageHeight)) continue

      for (const segment of splitLineIntoSegments(line.items)) {
        const segmentText = joinLineItems(segment)
        if (
          isHeaderOrFooterPageNumberLine(
            line.anchorY,
            page.pageHeight,
            segmentText,
          )
        ) {
          continue
        }
        const normalized = normalizeEdgeText(segmentText)
        if (normalized.length < 4) continue

        let hitPages = pageHitsByText.get(normalized)
        if (!hitPages) {
          hitPages = new Set()
          pageHitsByText.set(normalized, hitPages)
        }
        hitPages.add(page.pageNumber)
      }
    }
  }

  const minPageCount = Math.ceil(
    pages.length * REPEATED_BOILERPLATE_PAGE_RATIO,
  )
  const repeated = new Set<string>()
  for (const [normalizedText, hitPages] of pageHitsByText) {
    if (hitPages.size >= minPageCount) {
      repeated.add(normalizedText)
    }
  }

  return repeated
}

function reconstructFilteredPageLines(
  items: PdfTextItem[],
  pageWidth: number,
  pageHeight: number,
  repeatedEdgeBoilerplates: Set<string>,
): string[] {
  if (
    !Number.isFinite(pageWidth) ||
    !Number.isFinite(pageHeight) ||
    pageWidth <= 0 ||
    pageHeight <= 0
  ) {
    throw new RangeError('Kích thước trang PDF phải là số dương hợp lệ.')
  }

  const nonBoilerplateItems = items.filter(
    (item) => item.str.length > 0 && !isKnownBoilerplateText(item.str),
  )

  const bodyItems: PdfTextItem[] = []
  for (const line of groupItemsIntoLines(nonBoilerplateItems, pageHeight)) {
    const onEdge = isEdgeLine(line.anchorY, pageHeight)
    for (const segment of splitLineIntoSegments(line.items)) {
      const segmentText = joinLineItems(segment)
      if (isKnownBoilerplateText(segmentText)) continue
      if (
        isHeaderOrFooterPageNumberLine(line.anchorY, pageHeight, segmentText)
      ) {
        continue
      }
      if (
        onEdge &&
        repeatedEdgeBoilerplates.has(normalizeEdgeText(segmentText))
      ) {
        continue
      }
      bodyItems.push(...segment)
    }
  }

  if (!isTwoColumnLayout(bodyItems, pageWidth)) {
    return reconstructColumnLines(bodyItems)
  }

  const middle = pageWidth * 0.5
  const leftColumn = bodyItems.filter((item) => item.x < middle)
  const rightColumn = bodyItems.filter((item) => item.x >= middle)

  return [
    ...reconstructColumnLines(leftColumn),
    ...reconstructColumnLines(rightColumn),
  ]
}

export function reconstructPageLines(
  items: PdfTextItem[],
  pageWidth: number,
  pageHeight: number,
): string[] {
  return reconstructFilteredPageLines(items, pageWidth, pageHeight, new Set())
}

export function reconstructDocumentPages(
  pages: PdfPageInput[],
): Array<{ pageNumber: number; lines: string[] }> {
  const repeatedEdgeBoilerplates = detectRepeatedEdgeBoilerplates(pages)

  return pages.map((page) => ({
    pageNumber: page.pageNumber,
    lines: reconstructFilteredPageLines(
      page.items,
      page.pageWidth,
      page.pageHeight,
      repeatedEdgeBoilerplates,
    ),
  }))
}
