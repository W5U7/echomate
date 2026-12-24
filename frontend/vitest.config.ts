import { resolve } from 'node:path'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vitest/config'

const sharedResolve = {
  alias: {
    '@renderer': resolve('src/renderer/src'),
    '@shared': resolve('src/shared')
  }
}

export default defineConfig({
  test: {
    passWithNoTests: false,
    clearMocks: true,
    restoreMocks: true,
    projects: [
      {
        resolve: sharedResolve,
        test: {
          name: 'node',
          environment: 'node',
          include: ['src/main/**/*.test.ts', 'src/shared/**/*.test.ts'],
          clearMocks: true,
          restoreMocks: true
        }
      },
      {
        plugins: [vue()],
        resolve: sharedResolve,
        test: {
          name: 'renderer',
          environment: 'jsdom',
          include: ['src/renderer/src/**/*.test.ts'],
          clearMocks: true,
          restoreMocks: true
        }
      }
    ]
  }
})
