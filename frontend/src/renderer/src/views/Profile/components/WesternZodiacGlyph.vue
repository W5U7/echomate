<template>
  <svg
    class="zodiac-glyph"
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true"
    :data-sign="sign"
    :data-variant="variant"
  >
    <template v-if="variant === 'constellation'">
      <line
        v-for="(line, index) in constellationLines"
        :key="`line-${index}`"
        class="star-line"
        :x1="line.x1"
        :y1="line.y1"
        :x2="line.x2"
        :y2="line.y2"
      />
      <circle
        v-for="(star, index) in constellation.stars"
        :key="`star-${index}`"
        class="star"
        :cx="star.x"
        :cy="star.y"
        :r="star.r ?? 0.85"
      />
    </template>
    <template v-else>
      <template v-for="(node, index) in glyphNodes" :key="index">
        <circle v-if="node.type === 'circle'" :cx="node.cx" :cy="node.cy" :r="node.r" />
        <path v-else :d="node.d" />
      </template>
    </template>
  </svg>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import type { WesternSunSign } from '@renderer/types/authServiceType'

import { WESTERN_ZODIAC_CONSTELLATIONS, WESTERN_ZODIAC_GLYPHS } from '../westernZodiacGlyph'

interface Props {
  sign: WesternSunSign
  variant?: 'glyph' | 'constellation'
}

const props = withDefaults(defineProps<Props>(), {
  variant: 'glyph'
})

const glyphNodes = computed(() => WESTERN_ZODIAC_GLYPHS[props.sign])
const constellation = computed(() => WESTERN_ZODIAC_CONSTELLATIONS[props.sign])
const constellationLines = computed(() => {
  const { stars, lines } = constellation.value
  return lines.flatMap(([from, to]) => {
    const start = stars[from]
    const end = stars[to]
    if (!start || !end) return []
    return [{ x1: start.x, y1: start.y, x2: end.x, y2: end.y }]
  })
})
</script>

<style scoped>
.zodiac-glyph {
  display: block;
  overflow: visible;
}

.zodiac-glyph :is(path, circle:not(.star)) {
  fill: none;
  stroke: currentColor;
  stroke-width: var(--zodiac-stroke, 1.15);
  stroke-linecap: round;
  stroke-linejoin: round;
}

.star-line {
  fill: none;
  stroke: currentColor;
  stroke-width: 0.55;
  stroke-linecap: round;
}

.star {
  fill: currentColor;
  stroke: none;
}
</style>
