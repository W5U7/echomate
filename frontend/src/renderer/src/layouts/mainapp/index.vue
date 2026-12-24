<template>
  <main class="main-wrapper" :class="{ 'full-bleed-workspace': isFullBleedWorkspace }">
    <router-view v-slot="{ Component, route: matchedRoute }">
      <KeepAlive include="DashboardView">
        <component :is="Component" :key="resolveRouteViewKey(matchedRoute)" />
      </KeepAlive>
    </router-view>
  </main>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, type RouteLocationNormalizedLoadedGeneric } from 'vue-router'

const route = useRoute()
const isFullBleedWorkspace = computed(
  () => route.name === 'dashboard' || route.name === 'live2d-preview'
)

function resolveRouteViewKey(matchedRoute: RouteLocationNormalizedLoadedGeneric): string {
  if (matchedRoute.name === 'dashboard') {
    return 'dashboard'
  }
  if (matchedRoute.name === 'character-profile-create') {
    return `character-profile:${String(matchedRoute.params.characterId ?? '')}`
  }
  return String(matchedRoute.name ?? matchedRoute.path)
}
</script>

<style scoped>
.main-wrapper {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: calc(100% - var(--app-titlebar-height));
  margin-top: var(--app-titlebar-height);
  overflow-y: auto;
  scrollbar-gutter: stable;
  padding: 16px 24px 24px;
  box-sizing: border-box;
  position: relative;
  background: transparent;
}

.main-wrapper.full-bleed-workspace {
  height: 100%;
  margin-top: 0;
  padding: 0;
  overflow: hidden;
  scrollbar-gutter: auto;
}

@media (max-width: 620px) {
  .main-wrapper:not(.full-bleed-workspace) {
    padding: 12px 16px 18px;
  }
}

@media (max-width: 560px) {
  .main-wrapper:not(.full-bleed-workspace) {
    padding: 10px 12px 14px;
  }
}
</style>
