import { createApp, defineComponent, nextTick, ref, type App } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import type { LLMRawOutputDebug, PromptDebugReport } from '@renderer/types/debugServiceType'
import { usePromptDebugExplorer, type PromptDebugGateway } from './usePromptDebugExplorer'

function createDeferred<T>(): {
  promise: Promise<T>
  resolve: (value: T) => void
} {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

function createReport(id: number, traceId: string): PromptDebugReport {
  return {
    id,
    trace_id: traceId,
    user_id: 1,
    character_id: 5,
    conversation_id: 2,
    model_name: 'gpt-test',
    total_input_tokens: 120,
    prompt_messages: [],
    included_blocks: [],
    included_memory_refs: [],
    included_lorebook_refs: [],
    recent_history_count: 2
  }
}

function createOutput(id: number, traceId: string, visibleText: string): LLMRawOutputDebug {
  return {
    id,
    trace_id: traceId,
    user_id: 1,
    character_id: 5,
    conversation_id: 2,
    raw_text: visibleText,
    visible_text: visibleText,
    response_metadata: {}
  }
}

interface MountedExplorer {
  explorer: ReturnType<typeof usePromptDebugExplorer>
  unmount: () => void
}

function mountExplorer(gateway: PromptDebugGateway): MountedExplorer {
  const characterId = ref(5)
  let explorer!: ReturnType<typeof usePromptDebugExplorer>
  const container = document.createElement('div')
  const app: App = createApp(
    defineComponent({
      setup() {
        explorer = usePromptDebugExplorer(characterId, {
          gateway,
          notifyError: vi.fn()
        })
        return () => null
      }
    })
  )
  app.mount(container)
  return {
    explorer,
    unmount: (): void => app.unmount()
  }
}

describe('usePromptDebugExplorer concurrency guard', () => {
  it('loads the latest selected report output and discards stale responses during rapid switching', async () => {
    const reportA = createReport(1, 'trace-a')
    const reportB = createReport(2, 'trace-b')
    const deferredA = createDeferred<LLMRawOutputDebug>()
    const deferredB = createDeferred<LLMRawOutputDebug>()

    const getLLMRawOutput = vi.fn((traceId: string) => {
      if (traceId === 'trace-a') return deferredA.promise
      return deferredB.promise
    })

    const { explorer, unmount } = mountExplorer({
      getCharacterPromptReports: vi.fn(async () => [reportA, reportB]),
      getPromptReport: vi.fn(async () => reportA),
      getLLMRawOutput
    })

    await nextTick()
    await Promise.resolve()

    // Initial mount started loading trace-a; immediately switch to trace-b while trace-a is in-flight.
    const selectBPromise = explorer.selectReport(reportB)
    expect(getLLMRawOutput).toHaveBeenCalledWith('trace-a')
    expect(getLLMRawOutput).toHaveBeenCalledWith('trace-b')

    // Resolve B first, then stale A afterwards.
    deferredB.resolve(createOutput(2, 'trace-b', 'Latest reply B'))
    await selectBPromise
    expect(explorer.llmOutput.value?.visible_text).toBe('Latest reply B')

    deferredA.resolve(createOutput(1, 'trace-a', 'Stale reply A'))
    await Promise.resolve()
    await nextTick()

    expect(explorer.llmOutput.value?.trace_id).toBe('trace-b')
    expect(explorer.llmOutput.value?.visible_text).toBe('Latest reply B')
    expect(explorer.loadingOutput.value).toBe(false)

    unmount()
  })
})
