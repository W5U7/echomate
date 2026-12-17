<template>
  <main class="contacts-page">
    <header class="page-header">
      <div>
        <span class="eyebrow">伙伴</span>
        <h1>伙伴管理</h1>
      </div>
      <div class="header-tools">
        <div v-if="characters.length > 2" class="search-box">
          <Search class="search-icon" />
          <input
            v-model="searchQuery"
            type="search"
            placeholder="搜索伙伴名称或简介..."
            aria-label="搜索伙伴"
          />
        </div>
        <button class="new-btn" type="button" @click="goToCreateCharacter">新建伙伴</button>
      </div>
    </header>

    <section class="cards-panel">
      <div v-if="errorMessage" class="state-card error error-row">
        <span>{{ errorMessage }}</span>
        <button class="retry-btn" type="button" @click="loadCharacters">重试</button>
      </div>
      <div v-else-if="loading" class="state-card">伙伴加载中...</div>

      <div v-else class="cards-grid">
        <button class="create-card" type="button" @click="goToCreateCharacter">
          <span class="plus">+</span>
          <span class="label">创建伙伴</span>
        </button>

        <article v-if="!characters.length" class="empty-card">
          <strong>还没有伙伴</strong>
          <p>先创建一个桌面伙伴，再配置设定、记忆和桌宠外观。</p>
        </article>

        <article v-else-if="!filteredCharacters.length" class="empty-card">
          <strong>未找到匹配伙伴</strong>
          <p>没有匹配「{{ searchQuery.trim() }}」的伙伴。</p>
        </article>

        <article
          v-for="item in filteredCharacters"
          :key="item.id"
          class="character-card"
          tabindex="0"
          @click="goToProfilePage(item.id)"
          @keydown.enter.self="goToProfilePage(item.id)"
        >
          <div class="character-main">
            <AvatarImage class="avatar" :src="item.avatar_url" :name="item.name" fallback="AI" />
            <div class="identity">
              <div class="row top">
                <p class="name">{{ item.name }}</p>
                <span v-if="isPetBoundTo(item.id)" class="pet-badge">桌宠陪伴中</span>
              </div>
              <p class="desc">{{ item.short_description || '暂无描述' }}</p>
            </div>
          </div>
          <div class="card-footer">
            <div class="meta-row">
              <span>创建于 {{ formatDate(item.created_at) }}</span>
            </div>
            <div class="quick-actions" @click.stop>
              <button
                type="button"
                class="quick-btn primary"
                title="进入对话"
                @click="openChatWithCharacter(item)"
              >
                <ChatDotRound class="btn-icon" />
                <span>对话</span>
              </button>
              <button
                type="button"
                class="quick-btn"
                title="在桌面唤起该伙伴桌宠"
                @click="openPetForCharacter(item)"
              >
                <Monitor class="btn-icon" />
                <span>桌宠</span>
              </button>
              <button
                type="button"
                class="quick-btn"
                title="配置设定、记忆与世界观"
                @click="goToProfilePage(item.id)"
              >
                <Setting class="btn-icon" />
                <span>配置</span>
              </button>
            </div>
          </div>
        </article>
      </div>
    </section>
  </main>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ChatDotRound, Monitor, Search, Setting } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import 'element-plus/es/components/message/style/css'

import { getCharacterList } from '@renderer/services/characterService'
import { chatStreamManager } from '@renderer/services/chatStreamManager'
import { resolveCharacterLive2DModelId } from '@renderer/services/live2dModelRegistry'
import { chatWorkspaceStore } from '@renderer/stores/chatWorkspaceStore'
import AvatarImage from '@renderer/components/AvatarImage.vue'
import type { CharacterItem } from '@renderer/types/characterServiceType'
import { getErrorMessage } from '@renderer/utils'

const router = useRouter()
const loading = ref(false)
const errorMessage = ref('')
const searchQuery = ref('')
const characters = ref<CharacterItem[]>([])

const filteredCharacters = computed(() => {
  const keyword = searchQuery.value.trim().toLowerCase()
  if (!keyword) return characters.value
  return characters.value.filter(
    (item) =>
      item.name.toLowerCase().includes(keyword) ||
      (item.short_description || '').toLowerCase().includes(keyword)
  )
})

function isPetBoundTo(characterId: number): boolean {
  const petState = chatWorkspaceStore.state.petState
  return petState.visible && petState.context.characterId === characterId
}

async function loadCharacters(): Promise<void> {
  loading.value = true
  errorMessage.value = ''
  try {
    characters.value = await getCharacterList()
  } catch (error) {
    errorMessage.value = getErrorMessage(error, '加载伙伴失败')
  } finally {
    loading.value = false
  }
}

function goToCreateCharacter(): void {
  void router.push({ name: 'character-create' })
}

function goToProfilePage(characterId: number): void {
  void router.push({ name: 'character-profile-create', params: { characterId } })
}

function openChatWithCharacter(character: CharacterItem): void {
  chatWorkspaceStore.setActiveHistoryChannel('chat')
  chatWorkspaceStore.setActiveCharacterId(character.id)
  void router.push({ name: 'dashboard' })
}

async function openPetForCharacter(character: CharacterItem): Promise<void> {
  chatStreamManager.connect()
  try {
    await window.api.live2dPet.open({
      characterId: character.id,
      modelId: resolveCharacterLive2DModelId(character),
      emotion: 'calm'
    })
    ElMessage.success(`已在桌面唤起「${character.name}」`)
  } catch (error) {
    ElMessage.error(getErrorMessage(error, '唤起桌面伙伴失败'))
  }
}

function formatDate(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('zh-CN', {
    month: '2-digit',
    day: '2-digit'
  })
}

onMounted(() => {
  void loadCharacters()
})
</script>

<style scoped>
.contacts-page {
  height: 100%;
  min-height: 0;
  padding: 8px 8px 0;
  box-sizing: border-box;
  display: grid;
  grid-template-rows: auto 1fr;
  gap: 10px;
  overflow: hidden;
}

.page-header {
  width: 100%;
  max-width: 1136px;
  margin: 0 auto;
  padding: 0 8px;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.header-tools {
  display: flex;
  align-items: center;
  gap: 10px;
}

.search-box {
  height: 38px;
  padding: 0 11px;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel);
  display: inline-flex;
  align-items: center;
  gap: 7px;
  box-sizing: border-box;
}

.search-box:focus-within {
  border-color: var(--em-accent);
  box-shadow: 0 0 0 3px rgba(82, 119, 255, 0.14);
}

.search-icon {
  width: 15px;
  height: 15px;
  color: var(--em-muted-2);
}

.search-box input {
  width: 188px;
  border: 0;
  background: transparent;
  color: var(--em-text);
  font: inherit;
  font-size: 13px;
  outline: none;
}

.eyebrow {
  display: block;
  margin-bottom: 4px;
  color: var(--em-accent);
  font-size: 12px;
  font-weight: 800;
}

.page-header h1 {
  margin: 0;
  color: var(--em-text);
  font-size: 24px;
  line-height: 1.2;
}

.new-btn {
  height: 38px;
  border: 0;
  border-radius: 8px;
  background: var(--em-accent);
  color: #fff;
  padding: 0 16px;
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}

.new-btn:hover {
  background: var(--em-accent-strong);
}

.cards-panel {
  width: 100%;
  max-width: 1136px;
  margin: 0 auto;
  height: 100%;
  min-height: 0;
  border-radius: 0;
  border: 0;
  background: transparent;
  box-shadow: none;
  padding: 6px 8px 20px;
  box-sizing: border-box;
  overflow: auto;
}

.cards-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(290px, 1fr));
  gap: 14px;
}

.create-card {
  min-height: 154px;
  border-radius: 10px;
  border: 1px dashed var(--em-border-strong);
  background: var(--em-panel-soft);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  cursor: pointer;
  color: var(--em-accent-strong);
  transition: 0.2s ease;
}

.create-card:hover {
  border-color: rgba(82, 119, 255, 0.46);
  background: var(--em-panel);
}

.plus {
  font-size: 28px;
  line-height: 1;
}

.label {
  font-size: 15px;
  font-weight: 700;
}

.character-card {
  min-height: 154px;
  border-radius: 10px;
  border: 1px solid var(--em-border);
  background: var(--em-panel);
  text-align: left;
  padding: 15px;
  cursor: pointer;
  transition:
    border-color 0.16s ease,
    box-shadow 0.16s ease,
    transform 0.16s ease;
  display: grid;
  align-content: space-between;
  gap: 14px;
}

.character-card:hover {
  border-color: rgba(82, 119, 255, 0.36);
  box-shadow: 0 10px 24px rgba(31, 38, 54, 0.08);
  transform: translateY(-2px);
}

.character-main {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 12px;
  min-width: 0;
}

.avatar {
  width: 46px;
  height: 46px;
  border-radius: 10px;
  border: 1px solid var(--em-border);
  display: grid;
  place-items: center;
  overflow: hidden;
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
  font-weight: 800;
}

.identity {
  min-width: 0;
}

.row.top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.name {
  margin: 0;
  color: var(--em-text);
  font-size: 17px;
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pet-badge {
  flex: 0 0 auto;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
  font-size: 11px;
  font-weight: 700;
}

.desc {
  margin: 6px 0 0;
  color: var(--em-muted);
  font-size: 13px;
  line-height: 1.45;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.card-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--em-border);
}

.meta-row {
  color: var(--em-muted-2);
  font-size: 11px;
  white-space: nowrap;
}

.quick-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.quick-btn {
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--em-border);
  border-radius: 7px;
  background: var(--em-panel);
  color: var(--em-text-soft);
  font: inherit;
  font-size: 11px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
  transition:
    background-color 0.14s ease,
    border-color 0.14s ease,
    color 0.14s ease;
}

.quick-btn:hover {
  border-color: rgba(82, 119, 255, 0.36);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.quick-btn.primary {
  border-color: rgba(82, 119, 255, 0.32);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.quick-btn.primary:hover {
  background: var(--em-accent);
  border-color: var(--em-accent);
  color: #ffffff;
}

.btn-icon {
  width: 13px;
  height: 13px;
}

.state-card,
.empty-card {
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel);
  color: var(--em-muted);
  padding: 14px;
}

.state-card {
  margin-bottom: 12px;
}

.state-card.error {
  color: var(--em-danger);
  background: var(--em-danger-soft);
  border-color: var(--em-danger-border);
}

.error-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.retry-btn {
  height: 30px;
  padding: 0 12px;
  border: 1px solid var(--em-danger-border);
  border-radius: 7px;
  background: var(--em-panel);
  color: var(--em-danger);
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}

.empty-card {
  min-height: 154px;
  display: grid;
  align-content: center;
  gap: 6px;
}

.empty-card strong {
  color: var(--em-text);
  font-size: 16px;
}

.empty-card p {
  margin: 0;
  color: var(--em-muted);
  font-size: 13px;
  line-height: 1.5;
}

@media (max-width: 720px) {
  .contacts-page {
    padding: 10px;
  }

  .page-header {
    align-items: flex-start;
    flex-direction: column;
  }

  .header-tools {
    width: 100%;
    flex-direction: column;
    align-items: stretch;
  }

  .search-box input {
    width: 100%;
  }

  .new-btn {
    width: 100%;
  }
}
</style>
