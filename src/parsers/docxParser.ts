import JSZip from 'jszip'
import type { MediaAsset, Quiz } from '../types/quiz'
import {
  convertOmmlNodeToMathml,
  extractPlainTextFromOmml,
} from './ommlToMathml'
import { parseLinesToQuestions } from './stateMachineParser'
import type { ParsedLine } from './lineClassifier'

const WORD_NAMESPACE =
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const MATH_NAMESPACE =
  'http://schemas.openxmlformats.org/officeDocument/2006/math'
const DRAWING_NAMESPACE =
  'http://schemas.openxmlformats.org/drawingml/2006/main'
const VML_NAMESPACE = 'urn:schemas-microsoft-com:vml'
const RELATIONSHIP_NAMESPACE =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PACKAGE_RELATIONSHIP_NAMESPACE =
  'http://schemas.openxmlformats.org/package/2006/relationships'

const IMAGE_MIME_TYPES: Record<string, string> = {
  bmp: 'image/bmp',
  emf: 'image/emf',
  gif: 'image/gif',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  png: 'image/png',
  svg: 'image/svg+xml',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  webp: 'image/webp',
  wmf: 'image/wmf',
}

interface TextSegment {
  text: string
  isHighlighted: boolean
}

function localName(element: Element): string {
  return element.localName || element.tagName.split(':').pop() || element.tagName
}

function isElement(node: Node): node is Element {
  return node.nodeType === Node.ELEMENT_NODE
}

function hasName(
  element: Element,
  namespace: string,
  name: string,
): boolean {
  return element.namespaceURI === namespace && localName(element) === name
}

function getAttribute(
  element: Element,
  namespace: string,
  name: string,
  qualifiedName: string,
): string {
  return (
    element.getAttributeNS(namespace, name) ??
    element.getAttribute(qualifiedName) ??
    ''
  )
}

function parseXml(xml: string, filePath: string): Document {
  if (typeof DOMParser === 'undefined') {
    throw new Error('Không thể đọc XML vì trình duyệt không hỗ trợ DOMParser.')
  }

  const document = new DOMParser().parseFromString(xml, 'application/xml')
  if (
    document.documentElement.localName === 'parsererror' ||
    document.getElementsByTagName('parsererror').length > 0
  ) {
    throw new Error(`File .docx không hợp lệ: ${filePath} không phải XML hợp lệ.`)
  }
  return document
}

function normalizePackagePath(
  path: string,
  relativeDirectory = '',
): string | undefined {
  let decodedPath: string
  try {
    decodedPath = decodeURIComponent(path)
  } catch {
    decodedPath = path
  }

  const normalizedPath = decodedPath.replace(/\\/g, '/')
  const parts =
    normalizedPath.startsWith('/') || !relativeDirectory
      ? []
      : relativeDirectory.split('/').filter(Boolean)

  for (const part of normalizedPath.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (parts.length === 0) return undefined
      parts.pop()
      continue
    }
    parts.push(part)
  }

  return parts.join('/')
}

function resolveImageTarget(target: string): string | undefined {
  const path = normalizePackagePath(target, 'word')
  return path?.startsWith('word/media/') ? path : undefined
}

function getImageMimeType(path: string): string {
  const extension = path.split('.').pop()?.toLowerCase() ?? ''
  return IMAGE_MIME_TYPES[extension] ?? 'application/octet-stream'
}

function getRelationshipMap(
  relationshipsDocument: Document | undefined,
): Map<string, string> {
  const imagePaths = new Map<string, string>()
  if (!relationshipsDocument) return imagePaths

  const relationships = relationshipsDocument.getElementsByTagNameNS(
    PACKAGE_RELATIONSHIP_NAMESPACE,
    'Relationship',
  )

  for (const relationship of Array.from(relationships)) {
    const id = relationship.getAttribute('Id')
    const target = relationship.getAttribute('Target')
    const targetMode = relationship.getAttribute('TargetMode')
    if (!id || !target || (targetMode ?? '').toLowerCase() === 'external') {
      continue
    }

    const imagePath = resolveImageTarget(target)
    if (imagePath) imagePaths.set(id, imagePath)
  }

  return imagePaths
}

function isEnabledProperty(property: Element | undefined): boolean {
  if (!property) return false
  const value = getAttribute(property, WORD_NAMESPACE, 'val', 'w:val')
    .trim()
    .toLowerCase()
  return !['0', 'false', 'off', 'no', 'none'].includes(value)
}

function getRunProperties(run: Element): Element | undefined {
  return Array.from(run.children).find((child) =>
    hasName(child, WORD_NAMESPACE, 'rPr'),
  )
}

function runIsHighlighted(run: Element): boolean {
  const properties = getRunProperties(run)
  if (!properties) return false

  for (const child of Array.from(properties.children)) {
    if (
      hasName(child, WORD_NAMESPACE, 'b') ||
      hasName(child, WORD_NAMESPACE, 'u') ||
      hasName(child, WORD_NAMESPACE, 'highlight')
    ) {
      if (isEnabledProperty(child)) return true
    }

    if (hasName(child, WORD_NAMESPACE, 'color')) {
      const color = getAttribute(child, WORD_NAMESPACE, 'val', 'w:val')
        .trim()
        .toLowerCase()
      if (color && color !== '000000' && color !== 'auto') return true
    }
  }

  return false
}

function getAncestorRun(node: Node, paragraph: Element): Element | undefined {
  let parent = node.parentElement
  while (parent && parent !== paragraph) {
    if (hasName(parent, WORD_NAMESPACE, 'r')) return parent
    parent = parent.parentElement
  }
  return undefined
}

function getVisibleImageId(
  relationshipId: string,
  relationshipPaths: Map<string, string>,
  mediaIdsByPath: Map<string, string>,
): string | undefined {
  const path = relationshipPaths.get(relationshipId)
  return path ? mediaIdsByPath.get(path) : undefined
}

function paragraphToParsedLine(
  paragraph: Element,
  relationshipPaths: Map<string, string>,
  mediaIdsByPath: Map<string, string>,
): ParsedLine {
  const textParts: string[] = []
  const htmlParts: string[] = []
  const textSegments: TextSegment[] = []
  const imageIds = new Set<string>()

  function appendText(text: string, html: string, isHighlighted: boolean): void {
    textParts.push(text)
    htmlParts.push(html)
    textSegments.push({ text, isHighlighted })
  }

  function visit(node: Node): void {
    if (!isElement(node)) return

    if (hasName(node, WORD_NAMESPACE, 't')) {
      const text = node.textContent ?? ''
      const run = getAncestorRun(node, paragraph)
      appendText(
        text,
        text
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;'),
        run ? runIsHighlighted(run) : false,
      )
      return
    }

    if (
      hasName(node, MATH_NAMESPACE, 'oMath') ||
      hasName(node, MATH_NAMESPACE, 'oMathPara')
    ) {
      const text = extractPlainTextFromOmml(node)
      appendText(text, convertOmmlNodeToMathml(node), false)
      return
    }

    if (
      hasName(node, DRAWING_NAMESPACE, 'blip') ||
      hasName(node, VML_NAMESPACE, 'imagedata')
    ) {
      const attributeName = hasName(node, DRAWING_NAMESPACE, 'blip')
        ? 'embed'
        : 'id'
      const relationshipId = getAttribute(
        node,
        RELATIONSHIP_NAMESPACE,
        attributeName,
        `r:${attributeName}`,
      )
      const imageId = getVisibleImageId(
        relationshipId,
        relationshipPaths,
        mediaIdsByPath,
      )
      if (imageId) imageIds.add(imageId)
      return
    }

    if (hasName(node, WORD_NAMESPACE, 'tab')) {
      appendText('\t', '&#9;', false)
      return
    }

    if (
      hasName(node, WORD_NAMESPACE, 'br') ||
      hasName(node, WORD_NAMESPACE, 'cr')
    ) {
      appendText('\n', '<br>', false)
      return
    }

    for (const child of Array.from(node.childNodes)) {
      visit(child)
    }
  }

  for (const child of Array.from(paragraph.childNodes)) {
    visit(child)
  }

  const text = textParts.join('')
  const optionLabelLength =
    /^[ \t]*[A-Fa-f][.)][ \t]*/.exec(text)?.[0].length ?? 0
  let textOffset = 0
  const highlightedRanges: Array<{ start: number; end: number }> = []

  for (const segment of textSegments) {
    const segmentEnd = textOffset + segment.text.length
    const visibleStart = Math.max(textOffset, optionLabelLength)
    if (
      segment.isHighlighted &&
      visibleStart < segmentEnd &&
      text.slice(visibleStart, segmentEnd).trim().length > 0
    ) {
      highlightedRanges.push({ start: visibleStart, end: segmentEnd })
    }
    textOffset = segmentEnd
  }

  const isHighlighted = highlightedRanges.length > 0

  return {
    text,
    html: htmlParts.join(''),
    imageIds: Array.from(imageIds),
    ...(isHighlighted ? { isHighlighted: true, highlightedRanges } : {}),
  }
}

export async function parseDocxFile(
  file: File,
): Promise<{ quiz: Quiz; mediaAssets: MediaAsset[] }> {
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(file)
  } catch {
    throw new Error('File .docx không hợp lệ hoặc bị hỏng')
  }

  const documentFile = zip.file('word/document.xml')
  if (!documentFile) {
    throw new Error('File .docx không hợp lệ hoặc bị hỏng')
  }

  let documentXml: string
  try {
    documentXml = await documentFile.async('string')
  } catch {
    throw new Error('File .docx không hợp lệ hoặc bị hỏng')
  }
  const document = parseXml(documentXml, 'word/document.xml')

  const relationshipFile = zip.file('word/_rels/document.xml.rels')
  let relationshipsDocument: Document | undefined
  if (relationshipFile) {
    let relationshipsXml: string
    try {
      relationshipsXml = await relationshipFile.async('string')
    } catch {
      throw new Error('Không thể đọc danh sách quan hệ ảnh trong file .docx.')
    }
    relationshipsDocument = parseXml(
      relationshipsXml,
      'word/_rels/document.xml.rels',
    )
  }
  const relationshipPaths = getRelationshipMap(relationshipsDocument)

  const quizId = crypto.randomUUID()
  const mediaPaths: string[] = []
  zip.forEach((relativePath, entry) => {
    if (!entry.dir && relativePath.startsWith('word/media/')) {
      mediaPaths.push(relativePath)
    }
  })

  const mediaAssets: MediaAsset[] = []
  const mediaIdsByPath = new Map<string, string>()

  for (const relativePath of mediaPaths) {
    const normalizedPath = normalizePackagePath(relativePath)
    const mediaFile = zip.file(relativePath)
    if (!normalizedPath || !mediaFile) continue

    let blob: Blob
    try {
      blob = await mediaFile.async('blob')
    } catch {
      throw new Error(`Không thể trích xuất ảnh ${relativePath} trong file .docx.`)
    }
    const asset: MediaAsset = {
      id: crypto.randomUUID(),
      quizId,
      blob,
      mimeType: getImageMimeType(normalizedPath),
    }
    mediaAssets.push(asset)
    mediaIdsByPath.set(normalizedPath, asset.id)
  }

  const paragraphs = Array.from(
    document.getElementsByTagNameNS(WORD_NAMESPACE, 'p'),
  )
  const lines = paragraphs.map((paragraph) =>
    paragraphToParsedLine(paragraph, relationshipPaths, mediaIdsByPath),
  )
  const { questions, unparsedBlocks } = parseLinesToQuestions(lines)
  const now = Date.now()
  const title = file.name.replace(/\.docx$/i, '')

  const quiz: Quiz = {
    id: quizId,
    title: title || file.name,
    sourceFileName: file.name,
    sourceFileType: 'docx',
    createdAt: now,
    updatedAt: now,
    questions,
    unparsedBlocks,
  }

  return { quiz, mediaAssets }
}
