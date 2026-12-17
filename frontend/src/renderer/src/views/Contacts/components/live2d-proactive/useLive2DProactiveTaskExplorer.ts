import { onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'

import {
  getCharacterLive2DProactiveTask,
  getCharacterLive2DProactiveTasks
} from '@renderer/services/debugService'
import type {
  Live2DProactiveTaskDebug,
  Live2DProactiveTaskSummaryDebug
} from '@renderer/types/debugServiceType'
import { getErrorMessage } from '@renderer/utils'

export interface Live2DProactiveTaskGateway {
  listTasks(characterId: number, limit: number): Promise<Live2DProactiveTaskSummaryDebug[]>
  getTask(characterId: number, taskId: string): Promise<Live2DProactiveTaskDebug>
}

export interface Live2DProactiveTaskExplorer {
  tasks: Ref<Live2DProactiveTaskSummaryDebug[]>
  selectedTaskSummary: Ref<Live2DProactiveTaskSummaryDebug | null>
  selectedTask: Ref<Live2DProactiveTaskDebug | null>
  loadingList: Ref<boolean>
  loadingTask: Ref<boolean>
  errorMessage: Ref<string>
  taskErrorMessage: Ref<string>
  loadTasks: () => Promise<void>
  selectTask: (task: Live2DProactiveTaskSummaryDebug) => void
}

interface ExplorerOptions {
  gateway?: Live2DProactiveTaskGateway
  onListError?: (message: string) => void
}

const defaultGateway: Live2DProactiveTaskGateway = {
  listTasks: getCharacterLive2DProactiveTasks,
  getTask: getCharacterLive2DProactiveTask
}

export function useLive2DProactiveTaskExplorer(
  characterId: Readonly<Ref<number>>,
  options: ExplorerOptions = {}
): Live2DProactiveTaskExplorer {
  const gateway = options.gateway ?? defaultGateway
  const tasks = ref<Live2DProactiveTaskSummaryDebug[]>([])
  const selectedTaskSummary = ref<Live2DProactiveTaskSummaryDebug | null>(null)
  const selectedTask = ref<Live2DProactiveTaskDebug | null>(null)
  const loadingList = ref(false)
  const loadingTask = ref(false)
  const errorMessage = ref('')
  const taskErrorMessage = ref('')

  let listRequestEpoch = 0
  let detailRequestEpoch = 0
  let disposed = false

  function isCurrentListRequest(requestEpoch: number, requestedCharacterId: number): boolean {
    return (
      !disposed && requestEpoch === listRequestEpoch && requestedCharacterId === characterId.value
    )
  }

  function isCurrentDetailRequest(
    requestEpoch: number,
    requestedCharacterId: number,
    taskId: string
  ): boolean {
    return (
      !disposed &&
      requestEpoch === detailRequestEpoch &&
      requestedCharacterId === characterId.value &&
      selectedTaskSummary.value?.task_id === taskId
    )
  }

  function resetState(): void {
    listRequestEpoch += 1
    detailRequestEpoch += 1
    tasks.value = []
    selectedTaskSummary.value = null
    selectedTask.value = null
    loadingList.value = false
    loadingTask.value = false
    errorMessage.value = ''
    taskErrorMessage.value = ''
  }

  async function loadTasks(): Promise<void> {
    const requestedCharacterId = characterId.value
    if (!requestedCharacterId || Number.isNaN(requestedCharacterId)) {
      errorMessage.value = '无效的伙伴 ID'
      return
    }

    const requestEpoch = ++listRequestEpoch
    loadingList.value = true
    errorMessage.value = ''
    try {
      const nextTasks = await gateway.listTasks(requestedCharacterId, 20)
      if (!isCurrentListRequest(requestEpoch, requestedCharacterId)) return

      tasks.value = nextTasks
      const currentTaskId = selectedTask.value?.task_id || selectedTaskSummary.value?.task_id
      const nextSelectedTask =
        nextTasks.find((task) => task.task_id === currentTaskId) || nextTasks[0] || null
      selectedTaskSummary.value = nextSelectedTask
      void loadTaskDetail(nextSelectedTask?.task_id || null, { force: true })
    } catch (error) {
      if (!isCurrentListRequest(requestEpoch, requestedCharacterId)) return
      errorMessage.value = getErrorMessage(error, '加载桌宠主动任务失败')
      options.onListError?.(errorMessage.value)
    } finally {
      if (isCurrentListRequest(requestEpoch, requestedCharacterId)) {
        loadingList.value = false
      }
    }
  }

  function selectTask(task: Live2DProactiveTaskSummaryDebug): void {
    selectedTaskSummary.value = task
    void loadTaskDetail(task.task_id)
  }

  async function loadTaskDetail(
    taskId: string | null,
    detailOptions?: { force?: boolean }
  ): Promise<void> {
    const requestEpoch = ++detailRequestEpoch
    const requestedCharacterId = characterId.value
    taskErrorMessage.value = ''
    if (!taskId) {
      selectedTask.value = null
      loadingTask.value = false
      return
    }

    if (!detailOptions?.force && selectedTask.value?.task_id === taskId) {
      loadingTask.value = false
      return
    }

    if (!detailOptions?.force) {
      selectedTask.value = null
    }
    loadingTask.value = true
    try {
      const task = await gateway.getTask(requestedCharacterId, taskId)
      if (!isCurrentDetailRequest(requestEpoch, requestedCharacterId, taskId)) return
      selectedTask.value = task
    } catch (error) {
      if (!isCurrentDetailRequest(requestEpoch, requestedCharacterId, taskId)) return
      taskErrorMessage.value = getErrorMessage(error, '加载桌宠主动任务失败')
    } finally {
      if (isCurrentDetailRequest(requestEpoch, requestedCharacterId, taskId)) {
        loadingTask.value = false
      }
    }
  }

  watch(characterId, () => {
    resetState()
    void loadTasks()
  })

  onMounted(() => {
    void loadTasks()
  })

  onBeforeUnmount(() => {
    disposed = true
    listRequestEpoch += 1
    detailRequestEpoch += 1
  })

  return {
    tasks,
    selectedTaskSummary,
    selectedTask,
    loadingList,
    loadingTask,
    errorMessage,
    taskErrorMessage,
    loadTasks,
    selectTask
  }
}
