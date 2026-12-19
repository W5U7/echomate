<template>
  <main class="auth-page">
    <div class="ambient-orbs" aria-hidden="true">
      <span class="orb orb-blue"></span>
      <span class="orb orb-pink"></span>
      <span class="orb orb-violet"></span>
    </div>

    <section class="auth-shell" :aria-labelledby="labelledBy">
      <aside class="brand-panel">
        <div class="brand-lockup">
          <span class="brand-icon-wrap">
            <img class="brand-icon" :src="appIconUrl" alt="" />
          </span>
          <div class="brand-titles">
            <p class="brand-kicker">EchoMate</p>
            <h1 :id="labelledBy">{{ title }}</h1>
          </div>
        </div>

        <div class="auth-preview" aria-hidden="true">
          <div class="preview-header">
            <span class="preview-status"></span>
            <span class="preview-title">{{ previewTitle }}</span>
            <span class="preview-time">{{ previewTime }}</span>
          </div>
          <div class="preview-body">
            <span class="preview-avatar">
              <img :src="appIconUrl" alt="" />
            </span>
            <div class="preview-messages">
              <span class="preview-bubble bubble-primary">{{ previewPrimary }}</span>
              <span class="preview-bubble bubble-secondary">{{ previewSecondary }}</span>
            </div>
          </div>
          <div class="preview-footer">
            <span class="preview-presence">
              <span class="presence-dot"></span>
              <span>{{ previewFoot }}</span>
            </span>
          </div>
        </div>
      </aside>

      <section class="auth-card" :aria-label="cardLabel">
        <header class="card-header">
          <div class="card-header-copy">
            <p v-if="eyebrow" class="eyebrow">{{ eyebrow }}</p>
            <h2>{{ heading }}</h2>
            <p v-if="subtitle" class="card-subtitle">{{ subtitle }}</p>
          </div>

          <div v-if="stepTotal && stepCurrent" class="step-pill" aria-label="当前步骤">
            <div class="step-dots" aria-hidden="true">
              <button
                v-for="idx in stepTotal"
                :key="idx"
                type="button"
                class="step-dot"
                :class="{
                  active: idx === stepCurrent,
                  done: idx < stepCurrent,
                  clickable: idx < stepCurrent
                }"
                :disabled="idx >= stepCurrent"
                :tabindex="idx < stepCurrent ? 0 : -1"
                @click="emit('stepClick', idx)"
              ></button>
            </div>
            <span class="step-counter">{{ stepCurrent }} / {{ stepTotal }}</span>
          </div>
          <span v-else-if="mode" class="mode-pill">{{ mode }}</span>
        </header>

        <slot />
      </section>
    </section>
  </main>
</template>

<script setup lang="ts">
import { resolveRendererPublicAssetUrl } from '@renderer/services/rendererPublicAssetUrl'

interface AuthLayoutProps {
  labelledBy: string
  title: string
  previewTitle: string
  previewTime: string
  previewPrimary: string
  previewSecondary: string
  previewFoot?: string
  cardLabel: string
  eyebrow?: string
  heading: string
  subtitle?: string
  mode?: string
  stepCurrent?: number
  stepTotal?: number
}

withDefaults(defineProps<AuthLayoutProps>(), {
  previewFoot: '桌面陪伴 · 随时在线',
  eyebrow: '',
  subtitle: '',
  mode: '',
  stepCurrent: undefined,
  stepTotal: undefined
})

const emit = defineEmits<{
  stepClick: [stepIndex: number]
}>()

const appIconUrl = resolveRendererPublicAssetUrl('echomate-auth-icon.png')
</script>

<style scoped>
.auth-page {
  position: relative;
  width: 100%;
  min-height: 100%;
  display: grid;
  place-items: center;
  box-sizing: border-box;
  padding: calc(var(--app-titlebar-height) + 28px) 48px 48px;
  overflow: auto;
  isolation: isolate;
  background: var(--em-bg);
}

.ambient-orbs {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  z-index: 0;
}

.orb {
  position: absolute;
  border-radius: 50%;
  filter: blur(88px);
  opacity: 0.72;
  will-change: transform;
  animation: orb-drift 16s ease-in-out infinite;
}

.orb-blue {
  width: 540px;
  height: 540px;
  top: -160px;
  left: -120px;
  background: radial-gradient(circle, rgba(84, 119, 255, 0.24) 0%, transparent 72%);
}

.orb-pink {
  width: 520px;
  height: 520px;
  right: -110px;
  bottom: -160px;
  background: radial-gradient(circle, rgba(255, 111, 174, 0.22) 0%, transparent 72%);
  animation-delay: -5.5s;
}

.orb-violet {
  width: 400px;
  height: 400px;
  left: 38%;
  top: 24%;
  background: radial-gradient(circle, rgba(148, 119, 255, 0.14) 0%, transparent 72%);
  animation-delay: -10s;
}

:global(html[data-theme='dark']) .orb-blue {
  background: radial-gradient(circle, rgba(108, 142, 255, 0.22) 0%, transparent 72%);
}

:global(html[data-theme='dark']) .orb-pink {
  background: radial-gradient(circle, rgba(255, 126, 184, 0.16) 0%, transparent 72%);
}

:global(html[data-theme='dark']) .orb-violet {
  background: radial-gradient(circle, rgba(167, 139, 250, 0.14) 0%, transparent 72%);
}

.auth-shell {
  position: relative;
  z-index: 1;
  width: min(1040px, 100%);
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(386px, 434px);
  gap: 56px;
  align-items: center;
}

/* ── Left Brand & Companion Preview ── */

.brand-panel {
  min-width: 0;
  padding: 12px 0;
}

.brand-lockup {
  display: flex;
  align-items: center;
  gap: 16px;
}

.brand-icon-wrap {
  width: 68px;
  height: 68px;
  flex: 0 0 68px;
  border-radius: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: color-mix(in srgb, var(--em-panel) 92%, transparent);
  border: 1px solid color-mix(in srgb, var(--em-panel) 78%, var(--em-border-strong));
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.9),
    0 2px 6px rgba(24, 34, 64, 0.04),
    0 12px 28px rgba(82, 119, 255, 0.12);
  overflow: hidden;
}

:global(html[data-theme='dark']) .brand-icon-wrap {
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.1),
    0 12px 28px rgba(0, 0, 0, 0.36);
}

.brand-icon {
  width: 62px;
  height: 62px;
  display: block;
  object-fit: cover;
}

.brand-titles {
  display: grid;
  gap: 5px;
  min-width: 0;
}

.brand-kicker {
  margin: 0;
  color: var(--em-accent);
  font-size: 13px;
  font-weight: 800;
  letter-spacing: 0.02em;
}

.brand-lockup h1 {
  margin: 0;
  color: var(--em-text);
  font-size: 38px;
  font-weight: 800;
  line-height: 1.12;
  letter-spacing: -0.025em;
}

.auth-preview {
  width: min(440px, 100%);
  margin-top: 28px;
  border-radius: 16px;
  border: 1px solid color-mix(in srgb, var(--em-panel) 72%, var(--em-border-strong));
  background: color-mix(in srgb, var(--em-panel) 76%, transparent);
  backdrop-filter: blur(20px);
  -webkit-backdrop-filter: blur(20px);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.88),
    0 1px 2px rgba(15, 22, 39, 0.02),
    0 8px 20px rgba(31, 44, 78, 0.045),
    0 22px 44px rgba(82, 119, 255, 0.07);
  overflow: hidden;
}

:global(html[data-theme='dark']) .auth-preview {
  border-color: rgba(168, 186, 232, 0.14);
  background: rgba(22, 28, 44, 0.72);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.07),
    0 16px 40px rgba(0, 0, 0, 0.34);
}

.preview-header {
  height: 44px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 18px;
  border-bottom: 1px solid color-mix(in srgb, var(--em-border) 72%, transparent);
  font-size: 12.5px;
  font-weight: 700;
}

.preview-status {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--em-pink);
  box-shadow: 0 0 0 3.5px rgba(255, 111, 174, 0.16);
}

.preview-title {
  color: var(--em-text-soft);
}

.preview-time {
  margin-left: auto;
  color: var(--em-muted-2);
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.preview-body {
  display: flex;
  align-items: flex-start;
  gap: 14px;
  padding: 20px 18px 16px;
}

.preview-avatar {
  width: 48px;
  height: 48px;
  border-radius: 13px;
  background: var(--em-panel);
  border: 1px solid color-mix(in srgb, var(--em-accent) 16%, var(--em-border));
  box-shadow: 0 6px 16px rgba(82, 119, 255, 0.12);
  overflow: hidden;
  flex: 0 0 48px;
}

.preview-avatar img {
  width: 100%;
  height: 100%;
  display: block;
  object-fit: cover;
}

.preview-messages {
  display: grid;
  gap: 9px;
  min-width: 0;
}

.preview-bubble {
  width: fit-content;
  max-width: 286px;
  border-radius: 14px;
  border-top-left-radius: 5px;
  padding: 9px 13px;
  font-size: 13.5px;
  line-height: 1.48;
}

.bubble-primary {
  background: var(--em-panel);
  border: 1px solid color-mix(in srgb, var(--em-border) 88%, transparent);
  color: var(--em-text);
  font-weight: 500;
  box-shadow: 0 3px 10px rgba(24, 34, 64, 0.04);
}

.bubble-secondary {
  background: linear-gradient(
    135deg,
    color-mix(in srgb, var(--em-accent-soft) 92%, transparent),
    color-mix(in srgb, var(--em-pink-soft) 92%, transparent)
  );
  border: 1px solid color-mix(in srgb, var(--em-accent) 14%, transparent);
  color: var(--em-text-soft);
  box-shadow: 0 4px 12px rgba(82, 119, 255, 0.06);
}

.preview-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 18px 13px;
  border-top: 1px solid color-mix(in srgb, var(--em-border) 55%, transparent);
  background: color-mix(in srgb, var(--em-panel-soft) 45%, transparent);
}

.preview-presence {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  color: var(--em-muted);
  font-size: 11.5px;
  font-weight: 600;
}

.presence-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #2f9e44;
  animation: presence-pulse 2.4s ease-in-out infinite;
}

/* ── Right Floating Glass Auth Card ── */

.auth-card {
  position: relative;
  width: 100%;
  box-sizing: border-box;
  border-radius: 18px;
  border: 1px solid color-mix(in srgb, var(--em-panel) 72%, var(--em-border-strong));
  background: color-mix(in srgb, var(--em-panel) 84%, transparent);
  backdrop-filter: blur(22px);
  -webkit-backdrop-filter: blur(22px);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.92),
    0 1px 2px rgba(15, 22, 39, 0.025),
    0 10px 26px rgba(31, 44, 78, 0.06),
    0 28px 56px rgba(82, 119, 255, 0.08);
  padding: 34px 36px 32px;
  overflow: hidden;
}

:global(html[data-theme='dark']) .auth-card {
  border-color: rgba(168, 186, 232, 0.15);
  background: rgba(22, 28, 44, 0.78);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.08),
    0 18px 46px rgba(0, 0, 0, 0.42);
}

.auth-card::before {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 1.5px;
  background: linear-gradient(
    90deg,
    transparent 6%,
    rgba(84, 119, 255, 0.72) 34%,
    rgba(255, 111, 174, 0.65) 68%,
    transparent 94%
  );
  content: '';
  pointer-events: none;
}

.card-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14px;
}

.card-header-copy {
  display: grid;
  gap: 5px;
  min-width: 0;
}

.eyebrow {
  margin: 0;
  color: var(--em-pink-strong);
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 0.02em;
}

.card-header h2 {
  margin: 0;
  color: var(--em-text);
  font-size: 26px;
  font-weight: 800;
  line-height: 1.22;
  letter-spacing: -0.02em;
}

.card-subtitle {
  margin: 2px 0 0;
  color: var(--em-muted);
  font-size: 13px;
  line-height: 1.45;
}

.step-pill {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 5px 10px;
  border-radius: 999px;
  border: 1px solid var(--em-border);
  background: var(--em-panel-soft);
}

.step-dots {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.step-dot {
  width: 7px;
  height: 7px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: var(--em-border-strong);
  cursor: default;
  transition:
    width 0.18s ease,
    background-color 0.18s ease;
}

.step-dot.active {
  width: 16px;
  background: var(--em-accent);
}

.step-dot.done {
  background: color-mix(in srgb, var(--em-accent) 55%, transparent);
}

.step-dot.clickable {
  cursor: pointer;
}

.step-dot.clickable:hover {
  background: var(--em-accent);
}

.step-dot.clickable:focus-visible {
  outline: 2px solid var(--em-accent);
  outline-offset: 2px;
}

.step-counter {
  color: var(--em-muted);
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.mode-pill {
  flex: 0 0 auto;
  border: 1px solid rgba(82, 119, 255, 0.18);
  border-radius: 999px;
  background: var(--em-accent-soft);
  padding: 4px 10px;
  color: var(--em-accent-strong);
  font-size: 11.5px;
  font-weight: 800;
}

/* ── Shared Precision Form Craft ── */

:deep(.auth-form) {
  --field-control-height: 46px;
  margin-top: 26px;
  display: grid;
  gap: 18px;
  animation: em-panel-enter var(--em-duration-micro, 0.11s)
    var(--em-ease-out, cubic-bezier(0.22, 1, 0.36, 1));
}

:deep(.auth-step-body) {
  display: grid;
  gap: 18px;
  animation: em-panel-enter var(--em-duration-micro, 0.11s)
    var(--em-ease-out, cubic-bezier(0.22, 1, 0.36, 1));
}

:deep(.field) {
  display: grid;
  gap: 7px;
}

:deep(.field-head) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

:deep(.field > span),
:deep(.field-head > label),
:deep(.field-head > span),
:deep(.question-box > span) {
  color: var(--em-text-soft);
  font-size: 13px;
  font-weight: 600;
}

:deep(.input-shell) {
  position: relative;
}

:deep(.input-shell:focus-within .field-icon) {
  color: var(--em-accent);
}

:deep(.field-icon) {
  position: absolute;
  left: 14px;
  top: 50%;
  width: 17px;
  height: 17px;
  color: var(--em-muted-2);
  transform: translateY(-50%);
  pointer-events: none;
  transition: color 0.15s ease;
}

:deep(.input-shell input) {
  width: 100%;
  height: 46px;
  border-radius: 11px;
  border: 1px solid var(--em-border);
  background: color-mix(in srgb, var(--em-panel-soft) 72%, var(--em-panel));
  padding: 0 42px;
  color: var(--em-text);
  font-size: 14px;
  box-sizing: border-box;
  transition:
    border-color 0.16s ease,
    background-color 0.16s ease,
    box-shadow 0.16s ease;
}

:deep(.input-shell.has-caps input) {
  padding-right: 84px;
}

:deep(.input-shell input::placeholder) {
  color: var(--em-muted-2);
}

:deep(.input-shell input:hover:not(:disabled):not(:focus)) {
  border-color: var(--em-border-strong);
}

:deep(.input-shell input:focus) {
  outline: none;
  border-color: var(--em-accent);
  background: var(--em-panel);
  box-shadow:
    0 0 0 3.5px rgba(84, 119, 255, 0.14),
    0 1px 2px rgba(15, 22, 39, 0.04);
}

:global(html[data-theme='dark']) :deep(.input-shell input:focus) {
  box-shadow:
    0 0 0 3.5px rgba(108, 142, 255, 0.22),
    0 1px 2px rgba(0, 0, 0, 0.24);
}

:deep(.input-shell input:disabled) {
  opacity: 0.65;
  cursor: not-allowed;
}

:deep(.caps-pill) {
  position: absolute;
  top: 50%;
  right: 40px;
  transform: translateY(-50%);
  padding: 2px 6px;
  border-radius: 5px;
  background: var(--em-warning-soft);
  color: var(--em-warning);
  font-size: 10px;
  font-weight: 800;
  letter-spacing: 0.02em;
  pointer-events: none;
}

:deep(.toggle-btn) {
  position: absolute;
  top: 50%;
  right: 7px;
  width: 32px;
  height: 32px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--em-muted);
  cursor: pointer;
  transform: translateY(-50%);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition:
    background-color 0.14s ease,
    color 0.14s ease;
}

:deep(.toggle-btn:hover:not(:disabled)) {
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

:deep(.toggle-btn:focus-visible) {
  outline: 2px solid var(--em-accent);
  outline-offset: 1px;
}

:deep(.toggle-btn:disabled),
:deep(.link-btn:disabled) {
  opacity: 0.55;
  cursor: not-allowed;
}

:deep(.toggle-icon) {
  width: 17px;
  height: 17px;
}

:deep(.pw-hints) {
  margin-top: -10px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  padding: 0 2px;
}

:deep(.pw-hint-item) {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--em-muted-2);
  transition: color 0.15s ease;
}

:deep(.pw-hint-item.ok) {
  color: var(--em-success);
}

:deep(.pw-hint-item.warn) {
  color: var(--em-danger);
}

:deep(.question-box) {
  display: grid;
  gap: 6px;
  border: 1px solid color-mix(in srgb, var(--em-accent) 20%, var(--em-border));
  border-radius: 12px;
  background: linear-gradient(
    135deg,
    color-mix(in srgb, var(--em-accent-soft) 82%, transparent),
    color-mix(in srgb, var(--em-pink-soft) 72%, transparent)
  );
  padding: 12px 14px;
}

:deep(.question-box strong) {
  color: var(--em-text);
  font-size: 14.5px;
  line-height: 1.45;
}

:deep(.error) {
  margin: -4px 0 0;
  border: 1px solid var(--em-danger-border);
  border-left: 3px solid var(--em-danger);
  border-radius: 10px;
  background: var(--em-danger-soft);
  color: var(--em-danger);
  font-size: 12.5px;
  line-height: 1.45;
  padding: 9px 12px;
  animation: auth-error-shake 0.26s ease;
}

:deep(.submit-btn) {
  height: 46px;
  margin-top: 2px;
  border: 0;
  border-radius: 11px;
  background: linear-gradient(135deg, #5477ff 0%, #6a68ff 54%, #8568ff 100%);
  background-size: 145% 100%;
  color: #ffffff;
  font-size: 14.5px;
  font-weight: 700;
  letter-spacing: 0.01em;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.26),
    0 2px 6px rgba(84, 119, 255, 0.16),
    0 12px 24px rgba(84, 119, 255, 0.24);
  transition:
    background-position 0.22s ease,
    transform 0.14s ease,
    box-shadow 0.18s ease;
}

:deep(.submit-btn:hover:not(:disabled)) {
  background-position: 100% 0;
  transform: translateY(-1px);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.3),
    0 4px 10px rgba(84, 119, 255, 0.2),
    0 16px 30px rgba(84, 119, 255, 0.28);
}

:deep(.submit-btn:active:not(:disabled)) {
  transform: scale(0.985);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.18),
    0 3px 10px rgba(84, 119, 255, 0.2);
}

:deep(.submit-btn:focus-visible),
:deep(.link-btn:focus-visible) {
  outline: 2px solid var(--em-accent);
  outline-offset: 2px;
}

:deep(.submit-btn:disabled) {
  opacity: 0.68;
  cursor: not-allowed;
}

:deep(.btn-spinner) {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: 2px solid rgba(255, 255, 255, 0.35);
  border-top-color: #ffffff;
  animation: auth-spin 0.72s linear infinite;
}

:deep(.links) {
  margin-top: -2px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  color: var(--em-muted);
  font-size: 13px;
}

:deep(.link-btn) {
  border: 0;
  background: transparent;
  color: var(--em-accent);
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  padding: 0;
  transition: color 0.14s ease;
}

:deep(.link-btn:hover:not(:disabled)) {
  color: var(--em-accent-strong);
  text-decoration: underline;
  text-underline-offset: 3px;
}

:deep(.done-panel) {
  margin-top: 28px;
  display: grid;
  justify-items: center;
  gap: 12px;
  text-align: center;
  animation: em-panel-enter var(--em-duration-micro, 0.11s)
    var(--em-ease-out, cubic-bezier(0.22, 1, 0.36, 1));
}

:deep(.done-mark) {
  width: 56px;
  height: 56px;
  border-radius: 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(135deg, var(--em-accent-soft), var(--em-pink-soft));
  color: var(--em-accent);
}

:deep(.done-icon) {
  width: 24px;
  height: 24px;
}

:deep(.done-panel strong) {
  color: var(--em-text);
  font-size: 21px;
}

:deep(.done-panel p) {
  margin: 0 0 8px;
  color: var(--em-muted);
  font-size: 13.5px;
}

:deep(.done-panel .submit-btn) {
  width: 100%;
}

@keyframes orb-drift {
  0%,
  100% {
    transform: translate3d(0, 0, 0) scale(1);
  }

  50% {
    transform: translate3d(18px, -14px, 0) scale(1.05);
  }
}

@keyframes presence-pulse {
  0%,
  100% {
    opacity: 0.7;
    box-shadow: 0 0 0 0 rgba(47, 158, 68, 0.25);
  }

  50% {
    opacity: 1;
    box-shadow: 0 0 0 4px rgba(47, 158, 68, 0);
  }
}

@keyframes em-panel-enter {
  from {
    opacity: 0.4;
  }

  to {
    opacity: 1;
  }
}

@keyframes auth-error-shake {
  0%,
  100% {
    transform: translateX(0);
  }

  25% {
    transform: translateX(-4px);
  }

  75% {
    transform: translateX(4px);
  }
}

@keyframes auth-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 900px) {
  .auth-page {
    padding: calc(var(--app-titlebar-height) + 18px) 24px 28px;
  }

  .auth-shell {
    grid-template-columns: 1fr;
    gap: 24px;
    width: min(440px, 100%);
  }

  .brand-panel {
    padding: 0;
  }

  .brand-lockup h1 {
    font-size: 30px;
  }

  .auth-preview {
    display: none;
  }
}

@media (max-width: 480px) {
  .auth-page {
    padding: calc(var(--app-titlebar-height) + 12px) 16px 20px;
    place-items: stretch;
  }

  .auth-shell {
    align-content: center;
  }

  .brand-icon-wrap {
    width: 54px;
    height: 54px;
    flex-basis: 54px;
    border-radius: 14px;
  }

  .brand-icon {
    width: 48px;
    height: 48px;
  }

  .brand-lockup {
    gap: 12px;
  }

  .brand-lockup h1 {
    font-size: 24px;
  }

  .auth-card {
    padding: 24px;
    border-radius: 16px;
  }

  .card-header h2 {
    font-size: 23px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .orb,
  .presence-dot,
  :deep(.auth-form),
  :deep(.auth-step-body),
  :deep(.done-panel),
  :deep(.error),
  :deep(.btn-spinner) {
    animation: none;
  }

  .step-dot,
  :deep(.field-icon),
  :deep(.input-shell input),
  :deep(.toggle-btn),
  :deep(.pw-hint-item),
  :deep(.submit-btn),
  :deep(.link-btn) {
    transition: none;
  }
}
</style>
