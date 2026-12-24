import { defineConfig } from 'eslint/config'
import tseslint from '@electron-toolkit/eslint-config-ts'
import eslintConfigPrettier from '@electron-toolkit/eslint-config-prettier'
import eslintPluginVue from 'eslint-plugin-vue'
import vueParser from 'vue-eslint-parser'

export default defineConfig(
  { ignores: ['**/node_modules', '**/dist', '**/out'] },
  tseslint.configs.recommended,
  eslintPluginVue.configs['flat/recommended'],
  {
    files: ['**/*.vue'],
    languageOptions: {
      parser: vueParser,
      parserOptions: {
        ecmaFeatures: {
          jsx: true
        },
        extraFileExtensions: ['.vue'],
        parser: tseslint.parser
      }
    }
  },
  {
    files: ['src/renderer/src/**/*.{ts,tsx,vue}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            'ImportExpression[source.value=/^(electron|@electron-toolkit\\/(preload|utils))$/]',
          message: 'Renderer 不得动态导入 Electron 或 Preload 实现。'
        },
        {
          selector: 'ImportExpression[source.value=/(^|\\/)(main|preload)(\\/|$)/]',
          message: 'Renderer 不得动态导入 Main 或 Preload 源码。'
        }
      ],
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'electron',
              message: 'Renderer 只能通过 preload 暴露的窄接口访问 Electron。'
            },
            {
              name: '@electron-toolkit/preload',
              message: 'Renderer 不得直接依赖 preload 实现。'
            },
            {
              name: '@electron-toolkit/utils',
              message: 'Renderer 不得直接依赖 Electron 主进程工具。'
            }
          ],
          patterns: [
            {
              group: ['**/main', '**/main/**', '**/preload', '**/preload/**'],
              message: 'Renderer 不得深层导入 Main 或 Preload 源码。'
            }
          ]
        }
      ]
    }
  },
  {
    files: ['src/shared/**/*.{ts,mts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            'ImportExpression[source.value=/^(electron|vue|@electron-toolkit\\/(preload|utils))$/]',
          message: 'Shared 不得动态导入 Electron、Vue 或 Preload 实现。'
        },
        {
          selector: 'ImportExpression[source.value=/(^|\\/)(main|preload|renderer)(\\/|$)/]',
          message: 'Shared 不得动态导入 Main、Preload 或 Renderer 源码。'
        },
        {
          selector: 'ImportExpression[source.value=/^@renderer(\\/|$)/]',
          message: 'Shared 不得通过 alias 动态导入 Renderer。'
        }
      ],
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'electron', message: 'Shared contract 必须与 Electron 运行时解耦。' },
            { name: 'vue', message: 'Shared contract 必须与 Vue 运行时解耦。' },
            { name: '@electron-toolkit/preload', message: 'Shared 不得依赖 Preload。' },
            { name: '@electron-toolkit/utils', message: 'Shared 不得依赖 Electron 工具。' }
          ],
          patterns: [
            {
              group: [
                '@renderer',
                '@renderer/**',
                '**/main',
                '**/main/**',
                '**/preload',
                '**/preload/**',
                '**/renderer',
                '**/renderer/**'
              ],
              message: 'Shared 不得反向依赖 Main、Preload 或 Renderer。'
            }
          ]
        }
      ]
    }
  },
  {
    files: ['src/renderer/src/types/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            'ImportExpression[source.value=/^(electron|@electron-toolkit\\/(preload|utils))$/]',
          message: 'Renderer types 不得动态导入 Electron 或 Preload 实现。'
        },
        {
          selector: 'ImportExpression[source.value=/(^|\\/)(main|preload)(\\/|$)/]',
          message: 'Renderer types 不得动态导入 Main 或 Preload 源码。'
        },
        {
          selector: 'ImportDeclaration[source.value=/(^|\\/)services(\\/|$)/]',
          message: 'Renderer types 不得反向依赖 services；纯类型应定义在 types 或 shared。'
        },
        {
          selector: 'ImportExpression[source.value=/(^|\\/)services(\\/|$)/]',
          message: 'Renderer types 不得动态反向依赖 services。'
        }
      ]
    }
  },
  {
    files: ['src/main/**/*.{ts,mts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'ImportExpression[source.value=/(^|\\/)renderer(\\/|$)/]',
          message: 'Main 不得动态导入 Renderer 实现。'
        },
        {
          selector: 'ImportExpression[source.value=/^@renderer(\\/|$)/]',
          message: 'Main 不得通过 alias 动态导入 Renderer。'
        }
      ],
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@renderer', '@renderer/**', '**/renderer', '**/renderer/**'],
              message: 'Main 不得依赖 Renderer 实现。'
            }
          ]
        }
      ]
    }
  },
  {
    files: ['src/preload/**/*.{ts,mts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'ImportExpression[source.value=/(^|\\/)(main|renderer)(\\/|$)/]',
          message: 'Preload 不得动态导入 Main 或 Renderer 实现。'
        },
        {
          selector: 'ImportExpression[source.value=/^@renderer(\\/|$)/]',
          message: 'Preload 不得通过 alias 动态导入 Renderer。'
        }
      ],
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '@renderer',
                '@renderer/**',
                '**/main',
                '**/main/**',
                '**/renderer',
                '**/renderer/**'
              ],
              message: 'Preload 不得依赖 Main 或 Renderer 实现。'
            }
          ]
        }
      ]
    }
  },
  {
    files: ['**/*.{ts,mts,cts,tsx,vue}'],
    rules: {
      '@typescript-eslint/no-require-imports': 'error',
      'vue/require-default-prop': 'off',
      'vue/multi-word-component-names': 'off',
      'vue/block-lang': [
        'error',
        {
          script: {
            lang: 'ts'
          }
        }
      ]
    }
  },
  {
    files: ['tools/*.cjs'],
    rules: {
      '@typescript-eslint/explicit-function-return-type': 'off',
      '@typescript-eslint/no-require-imports': 'off'
    }
  },
  eslintConfigPrettier
)
