import { createRouter, createWebHashHistory } from 'vue-router'
import Layout from '@renderer/layouts/index.vue'
import { resolveSessionState } from '@renderer/services/authSessionState'
import { clearAppBootError, setAppBootError } from '@renderer/services/bootErrorState'
import { setSessionExpiredNavigator } from '@renderer/services/sessionCoordinator'
import { ensureBackendReady } from '@renderer/services/startupService'
import { getErrorMessage } from '@renderer/utils'
import { loginRouteForRedirect } from '@renderer/utils/authRedirect'
import { notifySessionExpired } from '@renderer/utils/companionFeedback'

const appWindowMode = new URLSearchParams(window.location.search).get('window')
const isStartupWindow = appWindowMode === 'startup'
const isLive2DPetWindow = appWindowMode === 'live2d-pet'

const router = createRouter({
  history: createWebHashHistory(),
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

setSessionExpiredNavigator(async (reason) => {
  if (isStartupWindow || isLive2DPetWindow) return
  const currentRoute = router.currentRoute.value
  if (currentRoute.name !== 'login') {
    if (reason === 'logout') {
      await router.push({ name: 'login' })
      return
    }
    const wasGuestRoute = currentRoute.matched.some((record) => record.meta.guestOnly)
    await router.push(loginRouteForRedirect(currentRoute.fullPath))
    if (!wasGuestRoute) {
      notifySessionExpired()
    }
  }
})

router.beforeEach(async (to) => {
  if (isStartupWindow || isLive2DPetWindow) return true

  try {
    await ensureBackendReady()
    const isGuestOnly = to.matched.some((record) => record.meta.guestOnly)
    const sessionState = await resolveSessionState()
    clearAppBootError()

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
  } catch (error) {
    setAppBootError(getErrorMessage(error, '无法连接到后端服务，请检查服务是否已启动'))
    return false
  }
})

router.onError((error) => {
  setAppBootError(getErrorMessage(error, '页面加载失败，请重试'))
})

export default router
