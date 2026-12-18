<template>
  <div class="bubble-markdown">
    <template v-for="(block, blockIdx) in blocks" :key="blockIdx">
      <pre v-if="block.type === 'code'" class="md-code-block"><span
        v-if="block.lang"
        class="md-code-lang"
      >{{ block.lang }}</span><code>{{ block.code }}</code></pre>

      <blockquote v-else-if="block.type === 'quote'" class="md-quote">
        <template v-for="(line, lineIdx) in block.lines" :key="lineIdx">
          <br v-if="lineIdx > 0" />
          <InlineTokens :tokens="line" />
        </template>
      </blockquote>

      <ul v-else-if="block.type === 'ul'" class="md-list">
        <li v-for="(item, itemIdx) in block.items" :key="itemIdx">
          <InlineTokens :tokens="item" />
        </li>
      </ul>

      <ol v-else-if="block.type === 'ol'" class="md-list">
        <li v-for="(item, itemIdx) in block.items" :key="itemIdx">
          <InlineTokens :tokens="item" />
        </li>
      </ol>

      <p v-else class="md-paragraph">
        <template v-for="(line, lineIdx) in block.lines" :key="lineIdx">
          <br v-if="lineIdx > 0" />
          <InlineTokens :tokens="line" />
        </template>
      </p>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, h, type VNodeChild } from 'vue'

import { parseSafeChatMarkdown, type MarkdownInlineToken } from '../markdown'

const props = defineProps<{
  content: string
}>()

const blocks = computed(() => parseSafeChatMarkdown(props.content))

function InlineTokens(tokenProps: { tokens: readonly MarkdownInlineToken[] }): VNodeChild {
  return tokenProps.tokens.map((token, idx) => {
    if (token.type === 'code') return h('code', { key: idx, class: 'md-inline-code' }, token.text)
    if (token.type === 'strong') return h('strong', { key: idx }, token.text)
    if (token.type === 'em') return h('em', { key: idx }, token.text)
    if (token.type === 'link') {
      return h(
        'a',
        {
          key: idx,
          class: 'md-link',
          href: token.href,
          target: '_blank',
          rel: 'noopener noreferrer'
        },
        token.label
      )
    }
    return token.text
  })
}
</script>

<style scoped>
.bubble-markdown {
  word-break: break-word;
  line-height: 1.58;
  font-size: 14px;
}

.md-paragraph {
  margin: 0;
}

.md-paragraph + .md-paragraph,
.md-paragraph + .md-list,
.md-paragraph + .md-quote,
.md-paragraph + .md-code-block,
.md-list + .md-paragraph,
.md-quote + .md-paragraph,
.md-code-block + .md-paragraph {
  margin-top: 8px;
}

.md-inline-code {
  padding: 1px 5px;
  border-radius: 5px;
  background: var(--em-panel-soft);
  border: 1px solid var(--em-border);
  font-family: 'Cascadia Mono', 'JetBrains Mono', Consolas, monospace;
  font-size: 12.5px;
}

.md-code-block {
  position: relative;
  margin: 8px 0;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--em-panel-soft);
  border: 1px solid var(--em-border);
  overflow-x: auto;
  font-family: 'Cascadia Mono', 'JetBrains Mono', Consolas, monospace;
  font-size: 12.5px;
  line-height: 1.5;
  white-space: pre;
}

.md-code-lang {
  display: block;
  margin-bottom: 4px;
  color: var(--em-muted);
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
}

.md-quote {
  margin: 6px 0;
  padding: 4px 10px;
  border-left: 3px solid var(--em-accent);
  background: var(--em-accent-soft);
  border-radius: 0 6px 6px 0;
  color: var(--em-text-soft);
}

.md-list {
  margin: 4px 0;
  padding-left: 18px;
}

.md-link {
  color: var(--em-accent-strong);
  text-decoration: underline;
  text-underline-offset: 2px;
}
</style>
