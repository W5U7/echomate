import { describe, expect, it } from 'vitest'

import { isSafeHttpUrl, parseSafeChatMarkdown } from './markdown'

describe('parseSafeChatMarkdown', () => {
  it('keeps raw HTML as inert plain text and blocks unsafe link protocols', () => {
    const blocks = parseSafeChatMarkdown(
      '<script>alert(1)</script> [click](javascript:alert(3)) [ok](https://example.com)'
    )

    expect(blocks).toHaveLength(1)
    expect(blocks[0].type).toBe('paragraph')
    if (blocks[0].type === 'paragraph') {
      const tokens = blocks[0].lines[0]
      expect(
        tokens.some((token) => token.type === 'link' && token.href.startsWith('javascript:'))
      ).toBe(false)
      expect(tokens).toContainEqual({
        type: 'text',
        text: '[click](javascript:alert(3))'
      })
      expect(tokens).toContainEqual({
        type: 'link',
        label: 'ok',
        href: 'https://example.com'
      })
    }
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false)
    expect(isSafeHttpUrl('data:text/html,<h1>x</h1>')).toBe(false)
    expect(isSafeHttpUrl('https://example.com/docs')).toBe(true)
  })

  it('parses bold, italic, inline code, fenced code blocks, quotes, lists, and safe links', () => {
    const source = [
      'Hello **EchoMate** and *world* with `const x = 1`.',
      '',
      '> Quoted insight',
      '',
      '- First item',
      '- Second item',
      '',
      '```ts',
      'const safe = "<div>";',
      '```',
      '',
      'Visit https://example.org/home.'
    ].join('\n')

    const blocks = parseSafeChatMarkdown(source)

    expect(blocks.map((block) => block.type)).toEqual([
      'paragraph',
      'quote',
      'ul',
      'code',
      'paragraph'
    ])

    if (blocks[0].type === 'paragraph') {
      expect(blocks[0].lines[0]).toContainEqual({ type: 'strong', text: 'EchoMate' })
      expect(blocks[0].lines[0]).toContainEqual({ type: 'em', text: 'world' })
      expect(blocks[0].lines[0]).toContainEqual({ type: 'code', text: 'const x = 1' })
    }

    if (blocks[3].type === 'code') {
      expect(blocks[3].lang).toBe('ts')
      expect(blocks[3].code).toBe('const safe = "<div>";')
    }

    if (blocks[4].type === 'paragraph') {
      expect(blocks[4].lines[0]).toContainEqual({
        type: 'link',
        label: 'https://example.org/home',
        href: 'https://example.org/home'
      })
      expect(blocks[4].lines[0]).toContainEqual({ type: 'text', text: '.' })
    }
  })
})
