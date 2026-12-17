<template>
  <main class="main-wrapper" :class="{ 'full-bleed-workspace': isFullBleedWorkspace }">
    <router-view v-slot="{ Component, route: matchedRoute }">
      <Transition name="content-page" mode="out-in">
        <KeepAlive include="DashboardView">
          <component
            :is="Component"
            :key="matchedRoute.name === 'dashboard' ? 'dashboard' : matchedRoute.fullPath"
          />
        </KeepAlive>
      </Transition>
    </router-view>
  </main>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'

const route = useRoute()
const isFullBleedWorkspace = computed(
  () => route.name === 'dashboard' || route.name === 'live2d-preview'
)
</script>

<style scoped>
.main-wrapper {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;
  overflow-y: auto;
  padding: calc(var(--app-titlebar-height) + 18px) 18px 18px;
  box-sizing: border-box;
  position: relative;
  background: transparent;
}

.main-wrapper.full-bleed-workspace {
  padding: 0;
  overflow: hidden;
}
</style>
