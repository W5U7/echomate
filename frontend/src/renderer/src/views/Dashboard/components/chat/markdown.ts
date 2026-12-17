const SAFE_HTTP_URL_PATTERN = /^https?:\/\/[^\s<>"'`]+$/i

export type MarkdownInlineToken =
  | { type: 'text'; text: string }
  | { type: 'code'; text: string }
  | { type: 'strong'; text: string }
  | { type: 'em'; text: string }
  | { type: 'link'; label: string; href: string }

export type MarkdownBlock =
  | { type: 'code'; lang: string; code: string }
  | { type: 'quote'; lines: MarkdownInlineToken[][] }
  | { type: 'ul'; items: MarkdownInlineToken[][] }
  | { type: 'ol'; items: MarkdownInlineToken[][] }
  | { type: 'paragraph'; lines: MarkdownInlineToken[][] }

export function isSafeHttpUrl(url: string): boolean {
  return SAFE_HTTP_URL_PATTERN.test(url.trim())
}

const INLINE_TOKEN_PATTERN =
  /`([^`\n]+)`|\[([^\]\n]+)\]\(((?:[^()\s]+|\([^()\s]*\))+)\)|\*\*([^\n*](?:[^\n]*?[^\n*])?)\*\*|(?<!\*)\*([^\n*](?:[^\n]*?[^\n*])?)\*(?!\*)|(https?:\/\/[^\s<>"'`]+)/g

export function parseInlineMarkdown(raw: string): MarkdownInlineToken[] {
  if (!raw) return []
  const tokens: MarkdownInlineToken[] = []
  let cursor = 0

  for (const match of raw.matchAll(INLINE_TOKEN_PATTERN)) {
    const start = match.index ?? 0
    if (start > cursor) {
      tokens.push({ type: 'text', text: raw.slice(cursor, start) })
    }

    const [full, inlineCode, linkLabel, linkUrl, boldText, italicText, bareUrl] = match

    if (inlineCode !== undefined) {
      tokens.push({ type: 'code', text: inlineCode })
    } else if (linkLabel !== undefined && linkUrl !== undefined) {
      if (isSafeHttpUrl(linkUrl)) {
        tokens.push({ type: 'link', label: linkLabel, href: linkUrl.trim() })
      } else {
        tokens.push({ type: 'text', text: full })
      }
    } else if (boldText !== undefined) {
      tokens.push({ type: 'strong', text: boldText })
    } else if (italicText !== undefined) {
      tokens.push({ type: 'em', text: italicText })
    } else if (bareUrl !== undefined) {
      const trailingMatch = bareUrl.match(/[.,!?;:)\]}]+$/)
      const trailing = trailingMatch ? trailingMatch[0] : ''
      const coreUrl = trailing ? bareUrl.slice(0, -trailing.length) : bareUrl
      if (isSafeHttpUrl(coreUrl)) {
        tokens.push({ type: 'link', label: coreUrl, href: coreUrl })
        if (trailing) tokens.push({ type: 'text', text: trailing })
      } else {
        tokens.push({ type: 'text', text: bareUrl })
      }
    } else {
      tokens.push({ type: 'text', text: full })
    }

    cursor = start + full.length
  }

  if (cursor < raw.length) {
    tokens.push({ type: 'text', text: raw.slice(cursor) })
  }

  return tokens
}

function parseTextSegment(segment: string): MarkdownBlock[] {
  const lines = segment.split('\n')
  const blocks: MarkdownBlock[] = []
  let index = 0

  while (index < lines.length) {
    const line = lines[index]
    if (!line.trim()) {
      index += 1
      continue
    }

    if (/^>\s?/.test(line)) {
      const quoteLines: MarkdownInlineToken[][] = []
      while (index < lines.length && /^>\s?/.test(lines[index])) {
        quoteLines.push(parseInlineMarkdown(lines[index].replace(/^>\s?/, '')))
        index += 1
      }
      blocks.push({ type: 'quote', lines: quoteLines })
      continue
    }

    if (/^[-*]\s+/.test(line)) {
      const items: MarkdownInlineToken[][] = []
      while (index < lines.length && /^[-*]\s+/.test(lines[index])) {
        items.push(parseInlineMarkdown(lines[index].replace(/^[-*]\s+/, '')))
        index += 1
      }
      blocks.push({ type: 'ul', items })
      continue
    }

    if (/^\d+\.\s+/.test(line)) {
      const items: MarkdownInlineToken[][] = []
      while (index < lines.length && /^\d+\.\s+/.test(lines[index])) {
        items.push(parseInlineMarkdown(lines[index].replace(/^\d+\.\s+/, '')))
        index += 1
      }
      blocks.push({ type: 'ol', items })
      continue
    }

    const paragraphLines: MarkdownInlineToken[][] = []
    while (
      index < lines.length &&
      lines[index].trim() !== '' &&
      !/^>\s?/.test(lines[index]) &&
      !/^[-*]\s+/.test(lines[index]) &&
      !/^\d+\.\s+/.test(lines[index])
    ) {
      paragraphLines.push(parseInlineMarkdown(lines[index]))
      index += 1
    }
    blocks.push({ type: 'paragraph', lines: paragraphLines })
  }

  return blocks
}

const FENCED_CODE_BLOCK_PATTERN = /```([a-zA-Z0-9_-]{0,24})[ \t]*\n([\s\S]*?)```/g

export function parseSafeChatMarkdown(raw: string): MarkdownBlock[] {
  if (!raw) return []
  const normalized = raw.replace(/\r\n?/g, '\n')
  const blocks: MarkdownBlock[] = []
  let cursor = 0

  for (const match of normalized.matchAll(FENCED_CODE_BLOCK_PATTERN)) {
    const start = match.index ?? 0
    if (start > cursor) {
      blocks.push(...parseTextSegment(normalized.slice(cursor, start)))
    }
    const lang = (match[1] ?? '').trim()
    const code = (match[2] ?? '').replace(/\n$/, '')
    blocks.push({ type: 'code', lang, code })
    cursor = start + match[0].length
  }

  if (cursor < normalized.length) {
    blocks.push(...parseTextSegment(normalized.slice(cursor)))
  }

  return blocks
}
