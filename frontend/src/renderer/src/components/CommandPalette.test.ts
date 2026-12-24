import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('vue-router', () => ({
  useRouter: () => ({
    push: vi.fn().mockResolvedValue(undefined)
  })
}))

vi.mock('@renderer/services/characterService', () => ({
  getCharacterList: vi.fn().mockResolvedValue([])
}))

import CommandPalette from './CommandPalette.vue'

describe('CommandPalette keyboard handling', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('handles ArrowDown and Escape via window listener even when focus is on a result button', async () => {
    const wrapper = mount(CommandPalette, {
      attachTo: document.body,
      props: {
        open: true
      },
      global: {
        stubs: {
          Search: true
        }
      }
    })

    await Promise.resolve()
    await nextTick()

    const items = Array.from(document.body.querySelectorAll<HTMLButtonElement>('.palette-item'))
    expect(items.length).toBeGreaterThan(1)
    items[0].focus()
    expect(document.activeElement).toBe(items[0])
    expect(items[0].classList.contains('active')).toBe(true)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true }))
    await nextTick()
    expect(items[1].classList.contains('active')).toBe(true)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    await nextTick()
    expect(wrapper.emitted('close')).toHaveLength(1)

    wrapper.unmount()
  })
})
