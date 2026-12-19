import { createApp } from 'vue'
import { initRuntimeServerOrigin } from './config/runtime'
import './styles/tokens.css'
import App from './App.vue'

async function bootstrap(): Promise<void> {
  await initRuntimeServerOrigin()

  const app = createApp(App)
  const windowMode = new URLSearchParams(window.location.search).get('window')
  const isAuxiliaryWindow = windowMode === 'startup' || windowMode === 'live2d-pet'

  if (!isAuxiliaryWindow) {
    const [, , { default: router }] = await Promise.all([
      import('./styles/feedback.css'),
      import('./styles/surfaces.css'),
      import('./router')
    ])
    app.use(router)
  }

  app.mount('#app')
}

void bootstrap()
