import DOMPurify from 'dompurify'

/** Làm sạch HTML/MathML trước khi render nhằm ngăn chặn XSS. */
export function sanitizeQuizHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true, mathMl: true },
  })
}
