<template>
  <span class="avatar-image" v-bind="$attrs">
    <img v-if="imageUrl && !imageFailed" :src="imageUrl" :alt="alt" @error="imageFailed = true" />
    <span v-else class="avatar-image__fallback">{{ fallbackText }}</span>
  </span>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { resolveMediaUrl } from '@renderer/utils'

defineOptions({
  inheritAttrs: false
})

interface Props {
  src?: string | null
  name?: string | null
  fallback?: string
  alt?: string
}

const props = withDefaults(defineProps<Props>(), {
  src: null,
  name: null,
  fallback: 'AI',
  alt: ''
})

const imageFailed = ref(false)

const imageUrl = computed(() => resolveMediaUrl(props.src))
const fallbackText = computed(() => {
  const value = props.name?.trim()
  if (!value) return props.fallback
  const firstChar = Array.from(value)[0]
  return firstChar ? firstChar.toUpperCase() : props.fallback
})

watch(
  () => props.src,
  () => {
    imageFailed.value = false
  }
)
</script>

<style scoped>
.avatar-image {
  display: inline-grid;
  place-items: center;
  overflow: hidden;
  flex-shrink: 0;
}

.avatar-image img {
  width: 100%;
  height: 100%;
  display: block;
  object-fit: cover;
}

.avatar-image__fallback {
  line-height: 1;
}
</style>
