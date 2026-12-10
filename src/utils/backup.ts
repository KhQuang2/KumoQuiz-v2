import JSZip from 'jszip'
import { db } from '../db/kumoDb'
import { getQuizById, saveQuizWithMedia } from '../db/quizRepo'
import type { MediaAsset, Option, Quiz, Question } from '../types/quiz'
import { stripAnswersFromQuiz } from './quizEditorHelpers'

interface MediaManifestEntry {
  id: string
  mimeType: string
  width?: number
  height?: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isString(value: unknown): value is string {
  return typeof value === 'string'
}

function isNonEmptyString(value: unknown): value is string {
  return isString(value) && value.trim().length > 0
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isString)
}

function isOption(value: unknown): value is Option {
  if (!isRecord(value)) return false
  return (
    isNonEmptyString(value.id) &&
    isString(value.label) &&
    isString(value.rawText) &&
    isString(value.displayHtml) &&
    isStringArray(value.imageIds) &&
    (value.isAutoDetectedCorrect === undefined ||
      typeof value.isAutoDetectedCorrect === 'boolean')
  )
}

function isQuestion(value: unknown): value is Question {
  if (!isRecord(value)) return false
  return (
    isNonEmptyString(value.id) &&
    typeof value.orderIndex === 'number' &&
    Number.isFinite(value.orderIndex) &&
    (value.originalNumber === undefined || isString(value.originalNumber)) &&
    (value.section === undefined || isString(value.section)) &&
    isString(value.rawText) &&
    isString(value.displayHtml) &&
    isStringArray(value.imageIds) &&
    Array.isArray(value.options) &&
    value.options.every(isOption) &&
    (value.correctOptionId === null || isString(value.correctOptionId)) &&
    typeof value.lockShuffleOptions === 'boolean' &&
    typeof value.confidenceScore === 'number' &&
    Number.isFinite(value.confidenceScore) &&
    value.confidenceScore >= 0 &&
    value.confidenceScore <= 100 &&
    isStringArray(value.parseWarnings)
  )
}

function isQuiz(value: unknown): value is Quiz {
  if (!isRecord(value)) return false
  return (
    isNonEmptyString(value.id) &&
    isString(value.title) &&
    isString(value.sourceFileName) &&
    (value.sourceFileType === 'pdf' ||
      value.sourceFileType === 'docx' ||
      value.sourceFileType === 'manual') &&
    typeof value.createdAt === 'number' &&
    Number.isFinite(value.createdAt) &&
    typeof value.updatedAt === 'number' &&
    Number.isFinite(value.updatedAt) &&
    Array.isArray(value.questions) &&
    value.questions.every(isQuestion) &&
    isStringArray(value.unparsedBlocks)
  )
}

function isSafeMediaId(id: string): boolean {
  return (
    id.length > 0 &&
    id !== '.' &&
    id !== '..' &&
    !id.includes('/') &&
    !id.includes('\\') &&
    !id.includes('\0')
  )
}

function isManifestEntry(value: unknown): value is MediaManifestEntry {
  if (!isRecord(value)) return false
  return (
    isNonEmptyString(value.id) &&
    isSafeMediaId(value.id) &&
    isNonEmptyString(value.mimeType) &&
    (value.width === undefined ||
      (typeof value.width === 'number' &&
        Number.isFinite(value.width) &&
        value.width >= 0)) &&
    (value.height === undefined ||
      (typeof value.height === 'number' &&
        Number.isFinite(value.height) &&
        value.height >= 0))
  )
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function makeUuid(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()

  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0'))
  return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex
    .slice(6, 8)
    .join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10).join('')}`
}

function quizFileName(title: string): string {
  const slug = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, (letter) => (letter === 'Đ' ? 'D' : 'd'))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

  return `${slug || 'bo-de'}.kumo.zip`
}

function validateMediaReferences(quiz: Quiz, mediaIds: Set<string>): void {
  for (const question of quiz.questions) {
    for (const imageId of question.imageIds) {
      if (!mediaIds.has(imageId)) {
        throw new Error(`Không tìm thấy ảnh "${imageId}" được câu hỏi tham chiếu.`)
      }
    }

    for (const option of question.options) {
      for (const imageId of option.imageIds) {
        if (!mediaIds.has(imageId)) {
          throw new Error(`Không tìm thấy ảnh "${imageId}" được phương án tham chiếu.`)
        }
      }
    }
  }
}

export async function createQuizZipBlob(
  quizId: string,
): Promise<{ blob: Blob; fileName: string }> {
  const result = await getQuizById(quizId)
  if (!result) throw new Error(`Không tìm thấy bộ đề có mã "${quizId}".`)

  const { quiz, media } = result
  if (media.some((asset) => !isSafeMediaId(asset.id))) {
    throw new Error('Không thể xuất ZIP: mã ảnh chứa ký tự không hợp lệ.')
  }
  validateMediaReferences(quiz, new Set(media.map((asset) => asset.id)))

  const zip = new JSZip()
  zip.file('quiz.json', JSON.stringify(quiz, null, 2))
  const mediaFolder = zip.folder('media')
  if (!mediaFolder) throw new Error('Không thể tạo thư mục media trong file ZIP.')

  const manifest: MediaManifestEntry[] = media.map((asset) => ({
    id: asset.id,
    mimeType: asset.mimeType,
    ...(asset.width === undefined ? {} : { width: asset.width }),
    ...(asset.height === undefined ? {} : { height: asset.height }),
  }))

  for (const asset of media) {
    mediaFolder.file(asset.id, asset.blob)
  }
  zip.file('media-manifest.json', JSON.stringify(manifest, null, 2))

  const blob = await zip.generateAsync({ type: 'blob' })
  return { blob, fileName: quizFileName(quiz.title) }
}

export async function exportQuizToZip(quizId: string): Promise<void> {
  const { blob, fileName } = await createQuizZipBlob(quizId)
  if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') {
    throw new Error('Trình duyệt hiện tại không hỗ trợ tải file ZIP.')
  }

  const objectUrl = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = objectUrl
  anchor.download = fileName
  anchor.style.display = 'none'

  try {
    document.body.appendChild(anchor)
    anchor.click()
  } catch (error) {
    throw new Error(`Không thể tải file ZIP: ${errorMessage(error)}`, {
      cause: error,
    })
  } finally {
    anchor.remove()
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
  }
}

export async function importQuizFromZip(
  file: File,
  overwrite = false,
  keepAnswers = true,
): Promise<Quiz> {
  if (!file.name.toLowerCase().endsWith('.zip')) {
    throw new Error('Vui lòng chọn file sao lưu có định dạng .zip.')
  }

  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(file, { checkCRC32: true })
  } catch (error) {
    throw new Error(`File ZIP không hợp lệ hoặc bị hỏng: ${errorMessage(error)}`, {
      cause: error,
    })
  }

  const quizFile = zip.file('quiz.json')
  if (!quizFile || quizFile.dir) {
    throw new Error('File ZIP sai cấu trúc: thiếu file quiz.json ở thư mục gốc.')
  }

  let parsedQuiz: unknown
  try {
    parsedQuiz = JSON.parse(await quizFile.async('string'))
  } catch (error) {
    throw new Error(`Không thể đọc quiz.json: ${errorMessage(error)}`, {
      cause: error,
    })
  }
  if (!isQuiz(parsedQuiz)) {
    throw new Error('File quiz.json sai cấu trúc hoặc thiếu trường dữ liệu bắt buộc.')
  }

  const manifestFile = zip.file('media-manifest.json')
  let manifest: MediaManifestEntry[] | undefined
  if (manifestFile) {
    if (manifestFile.dir) {
      throw new Error('File ZIP sai cấu trúc: media-manifest.json không phải là file.')
    }

    let parsedManifest: unknown
    try {
      parsedManifest = JSON.parse(await manifestFile.async('string'))
    } catch (error) {
      throw new Error(`Không thể đọc media-manifest.json: ${errorMessage(error)}`, {
        cause: error,
      })
    }
    if (!Array.isArray(parsedManifest) || !parsedManifest.every(isManifestEntry)) {
      throw new Error('File media-manifest.json sai cấu trúc.')
    }
    const manifestIds = parsedManifest.map((entry) => entry.id)
    if (new Set(manifestIds).size !== manifestIds.length) {
      throw new Error('media-manifest.json chứa mã ảnh bị trùng.')
    }
    manifest = parsedManifest
  }

  const mediaFiles = new Map<string, JSZip.JSZipObject>()
  for (const [path, entry] of Object.entries(zip.files)) {
    if (!entry.dir && path.startsWith('media/')) {
      const id = path.slice('media/'.length)
      if (!id || id.includes('/')) {
        throw new Error(`Đường dẫn media trong file ZIP không hợp lệ: "${path}".`)
      }
      mediaFiles.set(id, entry)
    }
  }

  const media: MediaAsset[] = []
  if (manifest) {
    for (const metadata of manifest) {
      const mediaFile = mediaFiles.get(metadata.id)
      if (!mediaFile) {
        throw new Error(`File ZIP thiếu ảnh media/${metadata.id} được khai báo trong manifest.`)
      }
      try {
        const blob = new Blob([await mediaFile.async('arraybuffer')], {
          type: metadata.mimeType,
        })
        media.push({
          id: metadata.id,
          quizId: parsedQuiz.id,
          blob,
          mimeType: metadata.mimeType,
          ...(metadata.width === undefined ? {} : { width: metadata.width }),
          ...(metadata.height === undefined ? {} : { height: metadata.height }),
        })
      } catch (error) {
        throw new Error(`Không thể khôi phục ảnh "${metadata.id}": ${errorMessage(error)}`, {
          cause: error,
        })
      }
    }
    for (const id of mediaFiles.keys()) {
      if (!manifest.some((metadata) => metadata.id === id)) {
        throw new Error(`Ảnh media/${id} không được khai báo trong manifest.`)
      }
    }
  } else {
    for (const [id, mediaFile] of mediaFiles) {
      if (!isSafeMediaId(id)) {
        throw new Error(`File ZIP chứa mã ảnh không hợp lệ: "${id}".`)
      }
      try {
        const mimeType = 'application/octet-stream'
        const blob = new Blob([await mediaFile.async('arraybuffer')], {
          type: mimeType,
        })
        media.push({ id, quizId: parsedQuiz.id, blob, mimeType })
      } catch (error) {
        throw new Error(`Không thể khôi phục ảnh "${id}": ${errorMessage(error)}`, {
          cause: error,
        })
      }
    }
  }

  const mediaIds = new Set(media.map((asset) => asset.id))
  validateMediaReferences(parsedQuiz, mediaIds)

  let importedQuiz: Quiz = { ...parsedQuiz }
  const existingQuiz = await getQuizById(importedQuiz.id)
  if (existingQuiz && !overwrite) {
    let newId = makeUuid()
    while (await getQuizById(newId)) newId = makeUuid()
    importedQuiz = { ...importedQuiz, id: newId }
  }
  importedQuiz = { ...importedQuiz, updatedAt: Date.now() }

  const mediaIdMap = new Map<string, string>()
  const importedMedia: MediaAsset[] = []
  for (const asset of media) {
    const existingAsset = await db.mediaAssets.get(asset.id)
    let id = asset.id
    if (existingAsset && existingAsset.quizId !== importedQuiz.id) {
      do {
        id = makeUuid()
      } while (await db.mediaAssets.get(id))
    }
    if (id !== asset.id) mediaIdMap.set(asset.id, id)
    importedMedia.push({ ...asset, id, quizId: importedQuiz.id })
  }

  if (mediaIdMap.size > 0) {
    importedQuiz = {
      ...importedQuiz,
      questions: importedQuiz.questions.map((question) => ({
        ...question,
        imageIds: question.imageIds.map((id) => mediaIdMap.get(id) ?? id),
        options: question.options.map((option) => ({
          ...option,
          imageIds: option.imageIds.map((id) => mediaIdMap.get(id) ?? id),
        })),
      })),
    }
  }

  if (!keepAnswers) {
    importedQuiz = stripAnswersFromQuiz(importedQuiz)
  }

  await saveQuizWithMedia(importedQuiz, importedMedia)
  return importedQuiz
}
