import * as pdfjsLib from 'pdfjs-dist'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { PDFPageProxy } from 'pdfjs-dist'
import type { MediaAsset, Quiz } from '../types/quiz'
import type { ParsedLine } from './lineClassifier'
import { parseLinesToQuestions } from './stateMachineParser'
import {
  reconstructDocumentPages,
  type PdfPageInput,
  type PdfTextItem,
} from './pdfLayoutAnalyzer'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

type PdfJsTextItem = Awaited<
  ReturnType<PDFPageProxy['getTextContent']>
>['items'][number]

function getPdfTextItems(items: PdfJsTextItem[]): PdfTextItem[] {
  const textItems: PdfTextItem[] = []

  for (const item of items) {
    if (!('str' in item) || typeof item.str !== 'string') continue

    const x = item.transform[4]
    const y = item.transform[5]
    if (
      typeof x !== 'number' ||
      typeof y !== 'number' ||
      !Number.isFinite(x) ||
      !Number.isFinite(y)
    ) {
      continue
    }

    textItems.push({
      str: item.str,
      x,
      y,
      width: item.width,
      height: item.height,
      fontName: item.fontName,
    })
  }

  return textItems
}

export async function parsePdfFile(
  file: File,
  onProgress?: (currentPage: number, totalPages: number) => void,
): Promise<{
  quiz: Quiz
  mediaAssets: MediaAsset[]
  isLikelyScanned: boolean
}> {
  const arrayBuffer = await file.arrayBuffer()
  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer })
  const allLines: ParsedLine[] = []
  const pages: PdfPageInput[] = []
  let totalPages = 0

  try {
    const pdf = await loadingTask.promise
    totalPages = pdf.numPages
    for (let pageNum = 1; pageNum <= totalPages; pageNum += 1) {
      onProgress?.(pageNum, totalPages)

      const page = await pdf.getPage(pageNum)
      try {
        const viewport = page.getViewport({ scale: 1 })
        const textContent = await page.getTextContent()
        const pageTextItems = getPdfTextItems(textContent.items)
        pages.push({
          pageNumber: pageNum,
          items: pageTextItems,
          pageWidth: viewport.width,
          pageHeight: viewport.height,
        })
      } finally {
        page.cleanup()
      }
    }
  } finally {
    await loadingTask.destroy()
  }

  for (const reconstructedPage of reconstructDocumentPages(pages)) {
    for (const text of reconstructedPage.lines) {
      allLines.push({
        text,
        html: escapeHtml(text),
        imageIds: [],
        pageNumber: reconstructedPage.pageNumber,
      })
    }
  }

  const { questions, unparsedBlocks } = parseLinesToQuestions(allLines)
  const quizId = crypto.randomUUID()
  const now = Date.now()
  const title = file.name.replace(/\.pdf$/i, '')
  const quiz: Quiz = {
    id: quizId,
    title: title || file.name,
    sourceFileName: file.name,
    sourceFileType: 'pdf',
    createdAt: now,
    updatedAt: now,
    questions,
    unparsedBlocks,
  }
  const mediaAssets: MediaAsset[] = [
    {
      id: `source-pdf-${quizId}`,
      quizId,
      blob: file,
      mimeType: 'application/pdf',
    },
  ]

  return {
    quiz,
    mediaAssets,
    isLikelyScanned: allLines.length / Math.max(1, totalPages) < 2,
  }
}
