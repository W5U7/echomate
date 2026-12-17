import { readonly, ref } from 'vue'

const bootErrorMessage = ref('')

export const appBootError = readonly(bootErrorMessage)

export function setAppBootError(message: string): void {
  bootErrorMessage.value = message
}

export function clearAppBootError(): void {
  bootErrorMessage.value = ''
}
