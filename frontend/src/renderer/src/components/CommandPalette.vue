<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="palette-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="全局命令面板"
      @mousedown.self="emit('close')"
    >
      <div class="palette-card">
        <div class="palette-search">
          <Search class="palette-search-icon" aria-hidden="true" />
          <input
            ref="inputRef"
            v-model="query"
            type="text"
            class="palette-input"
            placeholder="搜索伙伴、跳转页面或执行快捷操作..."
          />
          <kbd class="palette-kbd">Esc</kbd>
        </div>

        <div class="palette-list" role="listbox">
          <template v-if="filteredItems.length">
            <button
              v-for="(item, index) in filteredItems"
              :key="item.id"
              :ref="(el) => setItemRef(index, el)"
              type="button"
              role="option"
              class="palette-item"
              :class="{ active: index === selectedIndex }"
              :aria-selected="index === selectedIndex"
              @mouseenter="selectedIndex = index"
              @focus="selectedIndex = index"
              @click="executeItem(item)"
            >
              <div class="palette-item-main">
                <strong>{{ item.label }}</strong>
                <span v-if="item.description">{{ item.description }}</span>
              </div>
              <span class="palette-group-tag">{{ item.group }}</span>
            </button>
          </template>
          <p v-else class="palette-empty">未找到匹配的命令或伙伴</p>
        </div>

        <footer class="palette-footer">
          <span>↑↓ 选择</span>
          <span>Enter 执行</span>
          <span>Ctrl+K 打开/关闭</span>
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch, type ComponentPublicInstance } from 'vue'
import { useRouter } from 'vue-router'
import { Search } from '@element-plus/icons-vue'
import { notify } from '@renderer/utils/uiFeedback'

import { getCharacterList } from '@renderer/services/characterService'
import { chatWorkspaceStore, resolveEffectiveTheme } from '@renderer/stores/chatWorkspaceStore'
import type { CharacterItem } from '@renderer/types/characterServiceType'

interface PaletteItem {
  id: string
  group: string
  label: string
  description?: string
  keywords: string
  run: () => void | Promise<void>
}

const props = defineProps<{
  open: boolean
}>()

const emit = defineEmits<{
  close: []
}>()

const router = useRouter()
const inputRef = ref<HTMLInputElement | null>(null)
const itemRefs = ref<Array<HTMLButtonElement | null>>([])
const query = ref('')
const selectedIndex = ref(0)
const characters = ref<CharacterItem[]>([])

function setItemRef(index: number, el: Element | ComponentPublicInstance | null): void {
  itemRefs.value[index] = el instanceof HTMLButtonElement ? el : null
}

function scrollActiveItemIntoView(): void {
  void nextTick(() => {
    const activeEl = itemRefs.value[selectedIndex.value]
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ block: 'nearest' })
    }
  })
}

async function refreshCharacters(): Promise<void> {
  try {
    characters.value = await getCharacterList()
  } catch {
    // Keep existing cached list if request fails
  }
}

const allItems = computed<PaletteItem[]>(() => {
  const petVisible = chatWorkspaceStore.state.petState.visible
  const obsPaused = chatWorkspaceStore.state.petState.screenObservationPaused
  const isDark = resolveEffectiveTheme(chatWorkspaceStore.state.themeMode) === 'dark'

  const characterItems: PaletteItem[] = characters.value.map((character) => ({
    id: `char:${character.id}`,
    group: '伙伴',
    label: `与 ${character.name} 对话`,
    description: character.short_description || '跳转到该伙伴聊天窗口',
    keywords: `${character.name} ${character.short_description || ''} chat 聊天 伙伴`,
    run: async () => {
      chatWorkspaceStore.setActiveHistoryChannel('chat')
      chatWorkspaceStore.setActiveCharacterId(character.id)
      await router.push({ name: 'dashboard' })
    }
  }))

  const navItems: PaletteItem[] = [
    {
      id: 'nav:dashboard',
      group: '导航',
      label: '前往对话主页',
      description: '查看会话列表与聊天记录',
      keywords: 'dashboard chat 对话 聊天 主页',
      run: async () => {
        await router.push({ name: 'dashboard' })
      }
    },
    {
      id: 'nav:contacts',
      group: '导航',
      label: '前往伙伴管理',
      description: '管理角色档案、长期记忆与世界观',
      keywords: 'contacts 伙伴 角色 记忆 世界观',
      run: async () => {
        await router.push({ name: 'contacts' })
      }
    },
    {
      id: 'nav:create-character',
      group: '导航',
      label: '创建新伙伴',
      description: '从预设模板或空白创建一位伙伴',
      keywords: 'create new character 新建 创建 伙伴',
      run: async () => {
        await router.push({ name: 'character-create' })
      }
    },
    {
      id: 'nav:workbench',
      group: '导航',
      label: '打开桌宠工作台',
      description: '切换像素风格、缩放、重力与屏幕观察',
      keywords: 'pet live2d workbench 桌宠 工作台',
      run: async () => {
        await router.push({ name: 'live2d-preview' })
      }
    },
    {
      id: 'nav:settings',
      group: '导航',
      label: '打开桌面与应用设置',
      description: '配置关闭行为、主题外观与隐私开关',
      keywords: 'settings preferences 设置 主题 托盘 桌面',
      run: async () => {
        await router.push({ name: 'profile-settings', query: { tab: 'desktop' } })
      }
    },
    {
      id: 'nav:ai-config',
      group: '导航',
      label: '配置模型与 API Key',
      description: '设定对话与视觉模型的 API 密钥、接口地址与模型名称',
      keywords: 'api key llm model deepseek openai 模型 密钥 接口',
      run: async () => {
        await router.push({ name: 'profile-settings', query: { tab: 'ai-config' } })
      }
    },
    {
      id: 'nav:usage',
      group: '导航',
      label: '查看模型用量汇总',
      description: '查看今日、本月与累计 Token 及调用次数统计',
      keywords: 'usage token summary 用量 统计 消耗',
      run: async () => {
        await router.push({ name: 'profile-settings', query: { tab: 'usage' } })
      }
    },
    {
      id: 'nav:profile',
      group: '导航',
      label: '编辑个人资料',
      description: '修改昵称、性别、生日与头像',
      keywords: 'profile account 个人中心 个人资料 资料 头像 账号',
      run: async () => {
        await router.push({ name: 'profile-settings', query: { tab: 'profile' } })
      }
    }
  ]

  const actionItems: PaletteItem[] = [
    {
      id: 'action:toggle-pet',
      group: '桌宠',
      label: petVisible ? '隐藏桌面伙伴' : '显示桌面伙伴',
      description: '切换桌面悬浮宠物窗口可见性',
      keywords: 'toggle pet hide show 桌宠 显示 隐藏',
      run: async () => {
        await window.api.live2dPet.toggle()
      }
    },
    {
      id: 'action:reset-pet-position',
      group: '桌宠',
      label: '重置桌宠位置',
      description: '把桌宠恢复到主屏幕默认角落',
      keywords: 'reset position pet 重置 位置 桌宠',
      run: async () => {
        await window.api.live2dPet.resetPosition()
        notify.success('已重置桌宠位置')
      }
    },
    {
      id: 'action:toggle-screen-observation',
      group: '隐私',
      label: obsPaused ? '恢复屏幕观察' : '暂停屏幕观察',
      description: '立即全局暂停或恢复桌面屏幕观察截图',
      keywords: 'screen observation pause resume 隐私 屏幕观察 暂停 恢复',
      run: async () => {
        const nextPaused = await window.api.screenObservation.setPaused(!obsPaused)
        chatWorkspaceStore.setScreenObservationPausedLocal(nextPaused)
        notify.success(nextPaused ? '已暂停屏幕观察' : '已恢复屏幕观察')
      }
    },
    {
      id: 'action:toggle-theme',
      group: '外观',
      label: isDark ? '切换为浅色主题' : '切换为深色主题',
      description: '立即切换 EchoMate 界面明暗主题',
      keywords: 'theme dark light appearance 主题 深色 浅色 外观',
      run: () => {
        const nextTheme = chatWorkspaceStore.toggleLightDarkTheme()
        notify.success(nextTheme === 'dark' ? '已切换为深色主题' : '已切换为浅色主题')
      }
    }
  ]

  return [...characterItems, ...actionItems, ...navItems]
})

const filteredItems = computed<PaletteItem[]>(() => {
  const needle = query.value.trim().toLowerCase()
  if (!needle) return allItems.value
  return allItems.value.filter(
    (item) =>
      item.label.toLowerCase().includes(needle) ||
      (item.description?.toLowerCase().includes(needle) ?? false) ||
      item.keywords.toLowerCase().includes(needle)
  )
})

watch(filteredItems, (items) => {
  itemRefs.value = itemRefs.value.slice(0, items.length)
  if (selectedIndex.value >= items.length) {
    selectedIndex.value = 0
  }
})

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) {
      window.removeEventListener('keydown', handleWindowKeydown)
      return
    }
    query.value = ''
    selectedIndex.value = 0
    window.removeEventListener('keydown', handleWindowKeydown)
    window.addEventListener('keydown', handleWindowKeydown)
    void refreshCharacters()
    void nextTick(() => {
      inputRef.value?.focus()
    })
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleWindowKeydown)
})

async function executeItem(item: PaletteItem): Promise<void> {
  emit('close')
  try {
    await item.run()
  } catch (error) {
    console.error('command palette action failed', error)
    notify.error('执行快捷操作失败')
  }
}

function handleWindowKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
    return
  }
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    if (!filteredItems.value.length) return
    selectedIndex.value = (selectedIndex.value + 1) % filteredItems.value.length
    scrollActiveItemIntoView()
    return
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    if (!filteredItems.value.length) return
    selectedIndex.value =
      (selectedIndex.value - 1 + filteredItems.value.length) % filteredItems.value.length
    scrollActiveItemIntoView()
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    const target = filteredItems.value[selectedIndex.value]
    if (target) {
      void executeItem(target)
    }
  }
}
</script>

<style scoped>
.palette-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2500;
  background: rgba(15, 22, 39, 0.42);
  backdrop-filter: blur(4px);
  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding-top: min(14vh, 108px);
  box-sizing: border-box;
}

.palette-card {
  width: min(560px, calc(100vw - 32px));
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-md);
  background: var(--em-panel);
  box-shadow: var(--em-shadow-lg);
  overflow: hidden;
  display: flex;
  flex-direction: column;
  animation: palette-card-enter var(--em-duration-micro) var(--em-ease-out);
}

.palette-search {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--em-border);
}

.palette-search-icon {
  width: 16px;
  height: 16px;
  flex: 0 0 16px;
  color: var(--em-muted);
}

.palette-input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--em-text);
  font-size: 14px;
  font-family: inherit;
}

.palette-kbd {
  flex: 0 0 auto;
  padding: 2px 6px;
  border: 1px solid var(--em-border);
  border-radius: 5px;
  background: var(--em-panel-soft);
  color: var(--em-muted);
  font-size: 11px;
  font-family: inherit;
}

.palette-list {
  max-height: min(56vh, 380px);
  overflow-y: auto;
  padding: 6px;
  display: grid;
  gap: 3px;
}

.palette-item {
  width: 100%;
  border: 1px solid transparent;
  border-radius: var(--em-radius-sm);
  background: transparent;
  padding: 9px 11px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  text-align: left;
  cursor: pointer;
  color: var(--em-text);
  transition:
    background-color var(--em-duration-fast) ease,
    border-color var(--em-duration-fast) ease;
}

.palette-item.active {
  background: var(--em-accent-soft);
  border-color: rgba(82, 119, 255, 0.28);
}

.palette-item-main {
  min-width: 0;
  display: grid;
  gap: 2px;
}

.palette-item-main strong {
  font-size: 13px;
  color: var(--em-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.palette-item-main span {
  font-size: 12px;
  color: var(--em-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.palette-group-tag {
  flex: 0 0 auto;
  border-radius: 999px;
  padding: 2px 8px;
  background: var(--em-panel-soft);
  color: var(--em-muted);
  font-size: 11px;
  font-weight: 700;
}

.palette-empty {
  margin: 0;
  padding: 24px 12px;
  text-align: center;
  color: var(--em-muted);
  font-size: 13px;
}

.palette-footer {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 8px 14px;
  border-top: 1px solid var(--em-border);
  background: var(--em-panel-soft);
  color: var(--em-muted);
  font-size: 11px;
}

@keyframes palette-card-enter {
  from {
    opacity: 0.45;
  }

  to {
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .palette-card {
    animation: none;
  }
}
</style>
