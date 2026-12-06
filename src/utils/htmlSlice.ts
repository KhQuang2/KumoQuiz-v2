interface HtmlTag {
  name: string
  openingTag: string
}

const VOID_HTML_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
])

function updateOpenTags(stack: HtmlTag[], tag: string): void {
  const match = /^<\s*(\/?)\s*([a-z][\w:-]*)/i.exec(tag)
  if (!match) return

  const closing = match[1] === '/'
  const name = match[2].toLowerCase()

  if (closing) {
    for (let index = stack.length - 1; index >= 0; index -= 1) {
      if (stack[index].name === name) {
        stack.length = index
        return
      }
    }
    return
  }

  if (VOID_HTML_TAGS.has(name) || /\/\s*>$/.test(tag)) return
  stack.push({ name, openingTag: tag })
}

/** Cắt chuỗi HTML theo chỉ số ký tự hiển thị, giữ nguyên cấu trúc thẻ đóng/mở. */
export function sliceHtmlByVisibleRange(
  html: string,
  startIndex: number,
  endIndex: number,
): string {
  if (endIndex <= startIndex) return ''

  const tokens =
    html.match(
      /<!--[\s\S]*?-->|<\/?[^>]+>|&(?:#\d+|#x[\da-f]+|[a-z][\da-z]+);|[\s\S]/gi,
    ) ?? []
  const openTags: HtmlTag[] = []
  let visibleIndex = 0
  let started = false
  let result = ''

  for (const token of tokens) {
    if (token.startsWith('<')) {
      if (visibleIndex < startIndex) {
        updateOpenTags(openTags, token)
        continue
      }
      if (visibleIndex >= endIndex) break

      if (!started) {
        result += openTags.map((tag) => tag.openingTag).join('')
        started = true
      }
      result += token
      updateOpenTags(openTags, token)
      continue
    }

    if (visibleIndex >= startIndex && !started) {
      result += openTags.map((tag) => tag.openingTag).join('')
      started = true
    }
    if (visibleIndex >= startIndex && visibleIndex < endIndex) {
      result += token
    }

    visibleIndex += 1
    if (visibleIndex >= endIndex) break
  }

  if (started) {
    result += openTags
      .slice()
      .reverse()
      .map((tag) => `</${tag.name}>`)
      .join('')
  }
  return result
}
