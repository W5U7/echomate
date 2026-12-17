import { ref } from 'vue'

import type { ProactiveContextAnchor } from '@shared/electronIpcContract'

export const pendingProactiveAnchor = ref<ProactiveContextAnchor | null>(null)

export function setPendingProactiveAnchor(anchor: ProactiveContextAnchor | null): void {
  pendingProactiveAnchor.value = anchor
}

export function clearPendingProactiveAnchor(): void {
  pendingProactiveAnchor.value = null
}
