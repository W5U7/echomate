// @vitest-environment jsdom
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

const renderThumbnailSpy = vi.fn()

vi.mock('@renderer/pet/pixel/pixelPetDraw', () => ({
  renderPixelPetThumbnail: (...args: unknown[]) => renderThumbnailSpy(...args)
}))

import PixelPetThumbnail from './PixelPetThumbnail.vue'

describe('PixelPetThumbnail', () => {
  afterEach(() => {
    renderThumbnailSpy.mockReset()
  })

  it('defaults signaturePose to portrait and redraws when props change', async () => {
    const wrapper = mount(PixelPetThumbnail, {
      props: {
        styleId: 'dog',
        size: 48
      }
    })

    expect(renderThumbnailSpy).toHaveBeenCalledTimes(1)
    expect(renderThumbnailSpy.mock.calls[0][1]).toBe('dog')
    expect(renderThumbnailSpy.mock.calls[0][2]).toMatchObject({
      emotion: 'calm',
      activity: 'idle',
      signaturePose: 'portrait'
    })

    await wrapper.setProps({ signaturePose: 'neutral', styleId: 'slime' })
    expect(renderThumbnailSpy).toHaveBeenCalledTimes(2)
    expect(renderThumbnailSpy.mock.calls[1][1]).toBe('slime')
    expect(renderThumbnailSpy.mock.calls[1][2]).toMatchObject({
      emotion: 'calm',
      activity: 'idle',
      signaturePose: 'neutral'
    })

    wrapper.unmount()
  })
})
