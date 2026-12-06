import { getQuizById } from '../db/quizRepo'
import { createQuizZipBlob, importQuizFromZip } from './backup'
import type { Quiz } from '../types/quiz'

const ADMIN_CONFIG_KEY = 'kumoquiz-admin-config'
const CATALOG_SOURCE_KEY = 'kumoquiz-catalog-source'
const CATALOG_VERSIONS_KEY = 'kumoquiz-catalog-versions'

export interface AdminGithubConfig {
  owner: string
  repo: string
  branch: string
  token: string
}

export interface CatalogSource {
  owner: string
  repo: string
  branch: string
}

export const DEFAULT_CATALOG_SOURCE: CatalogSource = {
  owner: 'luong',
  repo: 'KumoQuiz',
  branch: 'main',
}

export interface CatalogEntry {
  id: string
  title: string
  fileName: string
  questionCount: number
  updatedAt: number
  version: number
  shareCode?: string
}

export function generateShareCode(title: string): string {
  const normalized = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
  const prefix = normalized.slice(0, 4) || 'KUMO'
  const suffix = Math.random().toString(36).slice(2, 6).toUpperCase()
  return `${prefix}${suffix}`
}

export function loadAdminConfig(): AdminGithubConfig | null {
  try {
    const raw = window.localStorage.getItem(ADMIN_CONFIG_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<AdminGithubConfig>
    if (!parsed.owner || !parsed.repo || !parsed.token) return null
    return {
      owner: parsed.owner.trim(),
      repo: parsed.repo.trim(),
      branch: parsed.branch?.trim() || 'main',
      token: parsed.token.trim(),
    }
  } catch {
    return null
  }
}

export function saveAdminConfig(config: AdminGithubConfig): void {
  window.localStorage.setItem(ADMIN_CONFIG_KEY, JSON.stringify(config))
  saveCatalogSource({
    owner: config.owner,
    repo: config.repo,
    branch: config.branch,
  })
}

export function clearAdminConfig(): void {
  window.localStorage.removeItem(ADMIN_CONFIG_KEY)
}

export function loadCatalogSource(): CatalogSource | null {
  try {
    const raw = window.localStorage.getItem(CATALOG_SOURCE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<CatalogSource>
    if (!parsed.owner || !parsed.repo) return null
    return {
      owner: parsed.owner.trim(),
      repo: parsed.repo.trim(),
      branch: parsed.branch?.trim() || 'main',
    }
  } catch {
    return null
  }
}

export function saveCatalogSource(source: CatalogSource): void {
  window.localStorage.setItem(CATALOG_SOURCE_KEY, JSON.stringify(source))
}

export function getInstalledCatalogVersions(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(CATALOG_VERSIONS_KEY)
    if (!raw) return {}
    return JSON.parse(raw) as Record<string, number>
  } catch {
    return {}
  }
}

function markCatalogVersionInstalled(quizId: string, version: number): void {
  const current = getInstalledCatalogVersions()
  current[quizId] = version
  window.localStorage.setItem(CATALOG_VERSIONS_KEY, JSON.stringify(current))
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer()
  const bytes = new Uint8Array(buffer)
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

function encodeUtf8Base64(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i] ?? 0)
  }
  return btoa(binary)
}

async function getGithubFileSha(
  config: AdminGithubConfig,
  path: string,
): Promise<{ sha: string; content?: string } | null> {
  const url = `https://api.github.com/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/contents/${path}?ref=${encodeURIComponent(config.branch)}`
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${config.token}`,
      Accept: 'application/vnd.github+json',
    },
  })
  if (response.status === 404) return null
  if (!response.ok) {
    throw new Error(`GitHub API lỗi (${response.status}) khi kiểm tra ${path}.`)
  }
  const data = (await response.json()) as { sha?: string; content?: string }
  return data.sha ? { sha: data.sha, content: data.content } : null
}

async function putGithubFile(
  config: AdminGithubConfig,
  path: string,
  base64Content: string,
  message: string,
  sha?: string,
): Promise<void> {
  const url = `https://api.github.com/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/contents/${path}`
  const response = await fetch(url, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${config.token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message,
      content: base64Content,
      branch: config.branch,
      ...(sha ? { sha } : {}),
    }),
  })
  if (!response.ok) {
    const errorText = await response.text().catch(() => '')
    throw new Error(
      `Không thể đẩy ${path} lên GitHub (${response.status}): ${errorText.slice(0, 140)}`,
    )
  }
}

export async function publishQuizToGithub(
  quizId: string,
  config: AdminGithubConfig,
  customShareCode?: string,
): Promise<{ version: number; fileName: string; shareCode: string }> {
  const details = await getQuizById(quizId)
  if (!details) throw new Error('Không tìm thấy bộ đề trong IndexedDB.')

  const { blob, fileName } = await createQuizZipBlob(quizId)
  const zipPath = `quizzes/${fileName}`
  const existingZip = await getGithubFileSha(config, zipPath)
  const zipBase64 = await blobToBase64(blob)

  await putGithubFile(
    config,
    zipPath,
    zipBase64,
    `Publish quiz: ${details.quiz.title}`,
    existingZip?.sha,
  )

  const existingCatalog = await getGithubFileSha(config, 'catalog.json')
  let catalog: CatalogEntry[] = []
  if (existingCatalog?.content) {
    try {
      const decoded = new TextDecoder().decode(
        Uint8Array.from(atob(existingCatalog.content.replace(/\n/g, '')), (c) =>
          c.charCodeAt(0),
        ),
      )
      const parsed = JSON.parse(decoded)
      if (Array.isArray(parsed)) catalog = parsed as CatalogEntry[]
    } catch {
      catalog = []
    }
  }

  const prevEntry = catalog.find((entry) => entry.id === details.quiz.id)
  const nextVersion = (prevEntry?.version ?? 0) + 1
  let shareCode =
    customShareCode?.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') ||
    prevEntry?.shareCode ||
    generateShareCode(details.quiz.title)

  const duplicate = catalog.find(
    (entry) =>
      entry.id !== details.quiz.id &&
      entry.shareCode?.toUpperCase() === shareCode,
  )
  if (duplicate) {
    shareCode = `${shareCode}-2`
  }

  const nextEntry: CatalogEntry = {
    id: details.quiz.id,
    title: details.quiz.title,
    fileName,
    questionCount: details.quiz.questions.length,
    updatedAt: Date.now(),
    version: nextVersion,
    shareCode,
  }

  const nextCatalog = [
    nextEntry,
    ...catalog.filter((entry) => entry.id !== details.quiz.id),
  ]

  await putGithubFile(
    config,
    'catalog.json',
    encodeUtf8Base64(JSON.stringify(nextCatalog, null, 2)),
    `Update catalog.json (${details.quiz.title} v${nextVersion})`,
    existingCatalog?.sha,
  )

  markCatalogVersionInstalled(details.quiz.id, nextVersion)
  return { version: nextVersion, fileName, shareCode }
}

export async function fetchPublicCatalog(
  source: CatalogSource,
): Promise<CatalogEntry[]> {
  const url = `https://raw.githubusercontent.com/${encodeURIComponent(source.owner)}/${encodeURIComponent(source.repo)}/${encodeURIComponent(source.branch)}/catalog.json?t=${Date.now()}`
  const response = await fetch(url)
  if (response.status === 404) return []
  if (!response.ok) {
    throw new Error(`Không thể tải catalog.json (${response.status}).`)
  }
  const parsed = (await response.json()) as unknown
  return Array.isArray(parsed) ? (parsed as CatalogEntry[]) : []
}

export async function downloadCatalogQuiz(
  entry: CatalogEntry,
  source: CatalogSource = DEFAULT_CATALOG_SOURCE,
): Promise<Quiz> {
  const url = `https://raw.githubusercontent.com/${encodeURIComponent(source.owner)}/${encodeURIComponent(source.repo)}/${encodeURIComponent(source.branch)}/quizzes/${encodeURIComponent(entry.fileName)}?v=${entry.version}&t=${Date.now()}`
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`Không thể tải bộ đề "${entry.title}" (${response.status}).`)
  }
  const blob = await response.blob()
  const file = new File([blob], entry.fileName, { type: 'application/zip' })
  const imported = await importQuizFromZip(file, true)
  markCatalogVersionInstalled(entry.id, entry.version)
  return imported
}

export async function downloadQuizByShareCode(
  code: string,
  source: CatalogSource = loadCatalogSource() ?? DEFAULT_CATALOG_SOURCE,
): Promise<Quiz> {
  const normalizedCode = code.trim().toUpperCase()
  if (!normalizedCode) {
    throw new Error('Vui lòng nhập mã đề hợp lệ.')
  }
  const catalog = await fetchPublicCatalog(source)
  const match = catalog.find(
    (entry) => entry.shareCode?.toUpperCase() === normalizedCode,
  )
  if (!match) {
    throw new Error(`Không tìm thấy bộ đề nào có mã “${normalizedCode}”.`)
  }
  return downloadCatalogQuiz(match, source)
}
