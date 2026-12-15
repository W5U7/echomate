<template>
  <main class="auth-page">
    <section class="auth-shell" :aria-labelledby="labelledBy">
      <aside class="brand-panel">
        <div class="brand-lockup">
          <span class="brand-icon-wrap">
            <img class="brand-icon" :src="appIconUrl" alt="" />
          </span>
          <div>
            <p class="brand-kicker">EchoMate</p>
            <h1 :id="labelledBy">{{ title }}</h1>
          </div>
        </div>

        <div class="auth-preview" aria-hidden="true">
          <div class="preview-header">
            <span class="preview-status"></span>
            <span>{{ previewTitle }}</span>
            <span class="preview-time">{{ previewTime }}</span>
          </div>
          <div class="preview-body">
            <span class="preview-avatar">
              <img :src="appIconUrl" alt="" />
            </span>
            <div class="preview-messages">
              <span class="preview-bubble">{{ previewPrimary }}</span>
              <span class="preview-bubble">{{ previewSecondary }}</span>
            </div>
          </div>
          <div class="preview-meter">
            <span></span>
            <span></span>
            <span></span>
          </div>
        </div>
      </aside>

      <section class="auth-card" :aria-label="cardLabel">
        <header class="card-header">
          <div>
            <p class="eyebrow">{{ eyebrow }}</p>
            <h2>{{ heading }}</h2>
          </div>
          <span class="mode-pill">{{ mode }}</span>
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
  cardLabel: string
  eyebrow: string
  heading: string
  mode: string
}

defineProps<AuthLayoutProps>()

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
  padding: 48px;
  overflow: auto;
  background:
    linear-gradient(120deg, rgba(82, 119, 255, 0.1), transparent 38%),
    linear-gradient(300deg, rgba(255, 111, 174, 0.12), transparent 46%), var(--em-bg);
}

.auth-shell {
  width: min(1080px, 100%);
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(380px, 440px);
  gap: 64px;
  align-items: center;
}

.brand-panel {
  min-width: 0;
  padding: 22px 0;
  animation: auth-panel-enter 0.5s ease both;
}

.brand-lockup {
  display: flex;
  align-items: center;
  gap: 18px;
}

.brand-icon-wrap {
  width: 88px;
  height: 88px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--em-panel);
  border: 1px solid rgba(18, 24, 38, 0.08);
  box-shadow: var(--em-shadow);
  overflow: hidden;
  animation: auth-icon-enter 0.58s cubic-bezier(0.2, 0.9, 0.22, 1.15) both;
}

.brand-icon {
  width: 84px;
  height: 84px;
  display: block;
  object-fit: cover;
}

.brand-kicker {
  margin: 0 0 8px;
  color: var(--em-accent);
  font-size: 14px;
  font-weight: 800;
  letter-spacing: 0;
}

.brand-lockup h1 {
  margin: 0;
  color: var(--em-text);
  font-size: 42px;
  line-height: 1.12;
  letter-spacing: 0;
}

.auth-preview {
  width: min(430px, 100%);
  margin-top: 34px;
  border: 1px solid var(--em-border-strong);
  border-radius: 8px;
  background:
    linear-gradient(135deg, rgba(255, 255, 255, 0.94), rgba(234, 240, 255, 0.86)), var(--em-panel);
  box-shadow: var(--em-shadow);
  overflow: hidden;
  animation: auth-copy-enter 0.44s ease 0.18s both;
}

.preview-header {
  height: 42px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 16px;
  border-bottom: 1px solid var(--em-border);
  color: var(--em-muted);
  font-size: 13px;
  font-weight: 700;
}

.preview-status {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--em-pink);
  box-shadow: 0 0 0 4px rgba(255, 111, 174, 0.14);
}

.preview-time {
  margin-left: auto;
  color: var(--em-muted-2);
  font-size: 12px;
  font-weight: 600;
}

.preview-body {
  display: flex;
  align-items: flex-start;
  gap: 14px;
  padding: 18px;
}

.preview-avatar {
  width: 56px;
  height: 56px;
  border-radius: 8px;
  background: var(--em-panel);
  border: 1px solid rgba(82, 119, 255, 0.16);
  box-shadow: 0 12px 24px rgba(82, 119, 255, 0.14);
  overflow: hidden;
  flex: 0 0 auto;
}

.preview-avatar img {
  width: 100%;
  height: 100%;
  display: block;
  object-fit: cover;
}

.preview-messages {
  display: grid;
  gap: 8px;
  min-width: 0;
}

.preview-bubble {
  width: fit-content;
  max-width: 260px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: linear-gradient(135deg, var(--em-accent-soft), var(--em-pink-soft));
  padding: 9px 12px;
  color: var(--em-text-soft);
  font-size: 14px;
  line-height: 1.45;
  box-shadow: 0 10px 22px rgba(31, 44, 70, 0.08);
}

.preview-meter {
  display: grid;
  grid-template-columns: 1.5fr 1fr 0.7fr;
  gap: 8px;
  padding: 0 18px 18px 88px;
}

.preview-meter span {
  height: 6px;
  border-radius: 999px;
  background: linear-gradient(90deg, var(--em-cyan), var(--em-pink));
  opacity: 0.76;
  transform-origin: left center;
  animation: meter-breathe 2.1s ease-in-out infinite;
}

.preview-meter span:nth-child(2) {
  animation-delay: 0.18s;
}

.preview-meter span:nth-child(3) {
  animation-delay: 0.34s;
}

.auth-card {
  position: relative;
  width: 100%;
  box-sizing: border-box;
  background:
    linear-gradient(180deg, rgba(255, 255, 255, 0.98), rgba(250, 252, 255, 0.96)), var(--em-panel);
  border: 1px solid var(--em-border);
  border-radius: 8px;
  box-shadow: var(--em-shadow);
  padding: 34px;
  overflow: hidden;
  animation: auth-card-enter 0.5s ease 0.08s both;
}

.auth-card::before {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 4px;
  background: linear-gradient(90deg, var(--em-accent), var(--em-pink));
  content: '';
}

.card-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 18px;
}

.eyebrow {
  margin: 0;
  color: var(--em-pink);
  font-size: 13px;
  font-weight: 800;
  letter-spacing: 0;
}

.card-header h2 {
  margin: 8px 0 0;
  color: var(--em-text);
  font-size: 30px;
  line-height: 1.2;
  letter-spacing: 0;
}

.mode-pill {
  flex: 0 0 auto;
  border: 1px solid rgba(82, 119, 255, 0.18);
  border-radius: 999px;
  background: var(--em-accent-soft);
  padding: 5px 10px;
  color: var(--em-accent-strong);
  font-size: 12px;
  font-weight: 800;
}

:deep(.auth-form) {
  --field-control-height: 46px;
  margin-top: 28px;
  display: grid;
  gap: 14px;
}

:deep(.field-row) {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
}

:deep(.field) {
  display: grid;
  gap: 8px;
  animation: auth-field-enter 0.42s ease both;
}

:deep(.field > span),
:deep(.question-box > span) {
  color: var(--em-text);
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
  width: 18px;
  height: 18px;
  color: var(--em-muted);
  transform: translateY(-50%);
  pointer-events: none;
}

:deep(.input-shell input) {
  width: 100%;
  height: 46px;
  border-radius: 8px;
  border: 1px solid var(--em-border);
  background: var(--em-panel);
  padding: 0 42px;
  color: var(--em-text);
  font-size: 14px;
  box-sizing: border-box;
  transition:
    border-color 0.16s ease,
    background-color 0.16s ease,
    box-shadow 0.16s ease;
}

:deep(.input-shell input:focus) {
  outline: none;
  border-color: var(--em-accent);
  background: var(--em-panel);
  box-shadow: 0 0 0 3px rgba(82, 119, 255, 0.14);
}

:deep(.input-shell input:disabled) {
  opacity: 0.7;
  cursor: not-allowed;
}

:deep(.toggle-btn) {
  position: absolute;
  top: 50%;
  right: 7px;
  width: 32px;
  height: 32px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--em-muted);
  cursor: pointer;
  transform: translateY(-50%);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

:deep(.toggle-btn:hover:not(:disabled)) {
  background: var(--em-accent-soft);
  color: var(--em-text);
}

:deep(.toggle-btn:disabled),
:deep(.link-btn:disabled) {
  opacity: 0.55;
  cursor: not-allowed;
}

:deep(.toggle-icon) {
  width: 18px;
  height: 18px;
}

:deep(.form-tools) {
  margin-top: -4px;
  display: flex;
  justify-content: flex-end;
}

:deep(.question-box) {
  display: grid;
  gap: 8px;
  border: 1px solid rgba(82, 119, 255, 0.16);
  border-radius: 8px;
  background: linear-gradient(135deg, var(--em-accent-soft), var(--em-pink-soft));
  padding: 12px 14px;
}

:deep(.question-box strong) {
  color: var(--em-text);
  font-size: 15px;
  line-height: 1.45;
}

:deep(.error) {
  margin: 0;
  border: 1px solid #f3cdcd;
  border-left: 3px solid #e74444;
  border-radius: 8px;
  background: #fff5f5;
  color: var(--em-danger);
  font-size: 13px;
  padding: 10px 12px;
}

:deep(.submit-btn) {
  height: 46px;
  border: 0;
  border-radius: 8px;
  background: linear-gradient(135deg, var(--em-accent), var(--em-violet) 58%, var(--em-pink));
  background-size: 140% 100%;
  color: #fff;
  font-size: 15px;
  font-weight: 700;
  cursor: pointer;
  transition:
    background-position 0.16s ease,
    transform 0.16s ease,
    box-shadow 0.16s ease;
  box-shadow: 0 14px 26px rgba(82, 119, 255, 0.24);
  animation: auth-field-enter 0.42s ease 0.28s both;
}

:deep(.submit-btn:hover:not(:disabled)) {
  background-position: 100% 0;
  transform: translateY(-1px);
}

:deep(.submit-btn:disabled) {
  opacity: 0.65;
  cursor: not-allowed;
}

:deep(.links) {
  margin-top: 2px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  color: var(--em-muted-2);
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
}

:deep(.link-btn:hover:not(:disabled)) {
  color: var(--em-accent-strong);
}

:deep(.done-panel) {
  margin-top: 32px;
  display: grid;
  justify-items: center;
  gap: 12px;
  text-align: center;
}

:deep(.done-mark) {
  width: 54px;
  height: 54px;
  border-radius: 8px;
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
  font-size: 22px;
}

:deep(.done-panel p) {
  margin: 0 0 8px;
  color: var(--em-muted);
  font-size: 14px;
}

:deep(.done-panel .submit-btn) {
  width: 100%;
}

@keyframes auth-panel-enter {
  from {
    opacity: 0;
    transform: translateX(-18px);
  }

  to {
    opacity: 1;
    transform: translateX(0);
  }
}

@keyframes auth-card-enter {
  from {
    opacity: 0;
    transform: translateX(18px) scale(0.985);
  }

  to {
    opacity: 1;
    transform: translateX(0) scale(1);
  }
}

@keyframes auth-icon-enter {
  from {
    opacity: 0;
    transform: translateY(8px) scale(0.92);
  }

  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

@keyframes auth-copy-enter {
  from {
    opacity: 0;
    transform: translateY(10px);
  }

  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@keyframes auth-field-enter {
  from {
    opacity: 0;
    transform: translateY(8px);
  }

  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@keyframes meter-breathe {
  0%,
  100% {
    transform: scaleX(0.78);
  }

  50% {
    transform: scaleX(1);
  }
}

@media (max-width: 900px) {
  .auth-page {
    padding: 28px;
  }

  .auth-shell {
    grid-template-columns: 1fr;
    gap: 28px;
  }

  .brand-panel {
    padding: 0;
  }

  .brand-lockup h1 {
    font-size: 32px;
  }

  .auth-preview {
    display: none;
  }
}

@media (max-width: 480px) {
  .auth-page {
    padding: 18px;
    place-items: stretch;
  }

  .auth-shell {
    align-content: center;
  }

  .brand-icon-wrap {
    width: 64px;
    height: 64px;
  }

  .brand-icon {
    width: 60px;
    height: 60px;
  }

  .brand-lockup {
    gap: 12px;
  }

  .brand-lockup h1 {
    font-size: 24px;
  }

  .auth-card {
    padding: 24px;
  }

  :deep(.field-row) {
    grid-template-columns: 1fr;
  }

  .card-header h2 {
    font-size: 26px;
  }
}
</style>
