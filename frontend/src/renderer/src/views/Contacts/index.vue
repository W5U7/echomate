<template>
  <main class="contacts-page">
    <header class="page-header">
      <div>
        <span class="eyebrow">伙伴</span>
        <h1>伙伴管理</h1>
      </div>
      <button class="new-btn" type="button" @click="goToCreateCharacter">新建伙伴</button>
    </header>

    <section class="cards-panel">
      <div v-if="errorMessage" class="state-card error">{{ errorMessage }}</div>
      <div v-else-if="loading" class="state-card">伙伴加载中...</div>

      <div v-else class="cards-grid">
        <button class="create-card" type="button" @click="goToCreateCharacter">
          <span class="plus">+</span>
          <span class="label">创建伙伴</span>
        </button>

        <article v-if="!characters.length" class="empty-card">
          <strong>还没有伙伴</strong>
          <p>先创建一个桌面伙伴，再配置设定、记忆和 Live2D 模型。</p>
        </article>

        <button
          v-for="item in characters"
          :key="item.id"
          class="character-card"
          type="button"
          @click="goToProfilePage(item.id)"
        >
          <div class="character-main">
            <AvatarImage class="avatar" :src="item.avatar_url" :name="item.name" fallback="AI" />
            <div class="identity">
              <div class="row top">
                <p class="name">{{ item.name }}</p>
              </div>
              <p class="desc">{{ item.short_description || '暂无描述' }}</p>
            </div>
          </div>
          <div class="meta-row">
            <span>ID {{ item.id }}</span>
            <span>{{ formatDate(item.created_at) }}</span>
          </div>
        </button>
      </div>
    </section>
  </main>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'

import { getCharacterList } from '@renderer/services/characterService'
import AvatarImage from '@renderer/components/AvatarImage.vue'
import type { CharacterItem } from '@renderer/types/characterServiceType'
import { getErrorMessage } from '@renderer/utils'

const router = useRouter()
const loading = ref(false)
const errorMessage = ref('')
const characters = ref<CharacterItem[]>([])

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
  gap: 16px;
  overflow: hidden;
}

.page-header {
  width: 100%;
  max-width: 1120px;
  margin: 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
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
  font-weight: 700;
  cursor: pointer;
}

.new-btn:hover {
  background: var(--em-accent-strong);
}

.cards-panel {
  width: 100%;
  max-width: 1120px;
  margin: 0 auto;
  height: 100%;
  min-height: 0;
  border-radius: 0;
  border: 0;
  background: transparent;
  box-shadow: none;
  padding: 0;
  box-sizing: border-box;
  overflow: auto;
}

.cards-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(272px, 1fr));
  gap: 14px;
}

.create-card {
  min-height: 138px;
  border-radius: 8px;
  border: 1px dashed var(--em-border-strong);
  background: rgba(255, 255, 255, 0.58);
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
  background: #ffffff;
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
  min-height: 138px;
  border-radius: 8px;
  border: 1px solid var(--em-border);
  background: #ffffff;
  text-align: left;
  padding: 15px;
  cursor: pointer;
  transition: 0.2s ease;
  display: grid;
  align-content: space-between;
  gap: 14px;
}

.character-card:hover {
  border-color: var(--em-border-strong);
  background: #fbfcff;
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

.meta-row {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--em-muted-2);
  font-size: 12px;
}

.state-card,
.empty-card {
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: #ffffff;
  color: var(--em-muted);
  padding: 14px;
}

.state-card {
  margin-bottom: 12px;
}

.state-card.error {
  color: var(--em-danger);
  background: #fff4f2;
  border-color: #f1c9c4;
}

.empty-card {
  min-height: 138px;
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

  .new-btn {
    width: 100%;
  }
}
</style>
