import { createRouter, createWebHistory } from 'vue-router'
import Layout from '@renderer/layouts/index.vue'
import { resolveSessionState } from '@renderer/services/authSessionState'
import { setSessionExpiredNavigator } from '@renderer/services/sessionCoordinator'
import { ensureBackendReady } from '@renderer/services/startupService'
import { loginRouteForRedirect } from '@renderer/utils/authRedirect'

const appWindowMode = new URLSearchParams(window.location.search).get('window')
const isStartupWindow = appWindowMode === 'startup'
const isLive2DPetWindow = appWindowMode === 'live2d-pet'

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/',
      component: Layout,
      redirect: '/login',
      children: [
        {
          path: 'dashboard',
          name: 'dashboard',
          component: () => import('@renderer/views/Dashboard/index.vue')
        },
        {
          path: 'contacts',
          name: 'contacts',
          component: () => import('@renderer/views/Contacts/index.vue')
        },
        {
          path: 'contacts/create',
          name: 'character-create',
          component: () => import('@renderer/views/Contacts/CreateCharacter.vue')
        },
        {
          path: 'contacts/:characterId/profile/create',
          name: 'character-profile-create',
          component: () => import('@renderer/views/Contacts/ProfileCreate.vue')
        },
        {
          path: 'live2d',
          name: 'live2d-preview',
          component: () => import('@renderer/views/Live2DPreview/index.vue')
        },
        {
          path: 'profile',
          name: 'profile-home',
          component: () => import('@renderer/views/Profile/index.vue')
        },
        {
          path: 'profile/settings',
          name: 'profile-settings',
          component: () => import('@renderer/views/Profile/Settings.vue')
        }
      ]
    },
    {
      path: '/login',
      name: 'login',
      component: () => import('@renderer/views/Auth/Login.vue'),
      meta: { guestOnly: true }
    },
    {
      path: '/register',
      name: 'register',
      component: () => import('@renderer/views/Auth/Register.vue'),
      meta: { guestOnly: true }
    },
    {
      path: '/forgot-password',
      name: 'forgot-password',
      component: () => import('@renderer/views/Auth/ForgotPassword.vue'),
      meta: { guestOnly: true }
    },
    {
      path: '/:pathMatch(.*)*',
      redirect: '/'
    }
  ]
})

setSessionExpiredNavigator(async () => {
  if (router.currentRoute.value.name !== 'login') {
    await router.push(loginRouteForRedirect(router.currentRoute.value.fullPath))
  }
})

router.beforeEach(async (to) => {
  if (isStartupWindow || isLive2DPetWindow) return true

  await ensureBackendReady()

  const isGuestOnly = to.matched.some((record) => record.meta.guestOnly)
  const sessionState = await resolveSessionState()

  if (isGuestOnly) {
    if (sessionState === 'active') {
      return { name: 'dashboard' }
    }
    return true
  }

  if (sessionState === 'active') {
    return true
  }

  return loginRouteForRedirect(to.fullPath)
})

export default router
