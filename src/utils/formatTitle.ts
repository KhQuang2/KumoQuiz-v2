/**
 * Tự động làm đẹp tên file hoặc chuỗi CamelCase / gạch dưới / gạch ngang
 * để hiển thị dễ đọc hơn trên thẻ bộ đề.
 */
export function formatDisplayTitle(rawName: string): string {
  const withoutExt = rawName.replace(/\.(docx|pdf|zip|json)$/i, '').trim()
  if (!withoutExt) return rawName

  // Nếu đã có khoảng trắng tự nhiên, chỉ chuẩn hóa khoảng trắng thừa
  if (/\s/.test(withoutExt)) {
    return withoutExt.replace(/[_]+/g, ' ').replace(/\s{2,}/g, ' ').trim()
  }

  // Tách CamelCase, số và dấu gạch dưới / gạch ngang
  const spaced = withoutExt
    .replace(/[_-]+/g, ' ')
    .replace(/([a-zà-ỹ])([A-ZÀ-Ỹ])/g, '$1 $2')
    .replace(/([A-ZÀ-Ỹ]+)([A-ZÀ-Ỹ][a-zà-ỹ])/g, '$1 $2')
    .replace(/([a-zA-ZÀ-ỹ])(\d)/g, '$1 $2')
    .replace(/(\d)([a-zA-ZÀ-ỹ])/g, '$1 $2')
    .replace(/\s{2,}/g, ' ')
    .trim()

  if (!spaced) return rawName
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}
