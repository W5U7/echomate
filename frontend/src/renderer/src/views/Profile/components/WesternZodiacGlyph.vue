<template>
  <svg class="zodiac-glyph" viewBox="0 0 24 24" fill="none" aria-hidden="true" :data-sign="sign">
    <template v-for="(node, index) in glyphNodes" :key="index">
      <circle v-if="node.type === 'circle'" :cx="node.cx" :cy="node.cy" :r="node.r" />
      <path v-else :d="node.d" />
    </template>
  </svg>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import type { WesternSunSign } from '@renderer/types/authServiceType'

import { WESTERN_ZODIAC_GLYPHS } from '../westernZodiacGlyph'

interface Props {
  sign: WesternSunSign
}

const props = defineProps<Props>()

const glyphNodes = computed(() => WESTERN_ZODIAC_GLYPHS[props.sign])
</script>

<style scoped>
.zodiac-glyph {
  display: block;
  overflow: visible;
}

.zodiac-glyph :is(path, circle) {
  fill: none;
  stroke: currentColor;
  stroke-width: var(--zodiac-stroke, 1.35);
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>
