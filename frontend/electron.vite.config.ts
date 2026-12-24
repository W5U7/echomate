import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import vue from '@vitejs/plugin-vue'
import { loadEnv } from 'vite'

const DEFAULT_API_ORIGIN = 'http://localhost:8000'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const configuredOrigin = process.env.VITE_API_ORIGIN || env.VITE_API_ORIGIN
  const apiOrigin = resolveApiOrigin(configuredOrigin)

  return {
    main: {
      define: {
        'process.env.ECHOMATE_DEFAULT_API_ORIGIN': JSON.stringify(apiOrigin)
      }
    },
    preload: {
      build: {
        externalizeDeps: false
      }
    },
    renderer: {
      define: {
        'import.meta.env.VITE_API_ORIGIN': JSON.stringify(apiOrigin),
        __VUE_OPTIONS_API__: false,
        __VUE_PROD_DEVTOOLS__: false
      },
      resolve: {
        alias: {
          '@renderer': resolve('src/renderer/src'),
          '@shared': resolve('src/shared')
        }
      },
      build: {
        minify: 'esbuild',
        cssMinify: true,
        rollupOptions: {
          output: {
            manualChunks(id: string): string | undefined {
              const normalized = id.replace(/\\/g, '/')
              if (!normalized.includes('/node_modules/')) return undefined
              if (
                normalized.includes('/node_modules/vue/') ||
                normalized.includes('/node_modules/@vue/') ||
                normalized.includes('/node_modules/vue-router/')
              ) {
                return 'vue-vendor'
              }
              return undefined
            }
          }
        }
      },
      plugins: [vue()]
    }
  }
})

function resolveApiOrigin(value?: string): string {
  const rawOrigin = value?.trim() || DEFAULT_API_ORIGIN
  const url = new URL(rawOrigin)

  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    throw new Error('VITE_API_ORIGIN must be an HTTP(S) origin without path, query, or hash')
  }

  return url.origin
}
