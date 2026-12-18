<template>
  <article class="identity-card" :data-element="elementTone">
    <div class="identity-body">
      <AvatarImage
        class="identity-avatar"
        :src="user.avatar_url"
        :name="displayName"
        fallback="U"
      />

      <div class="identity-copy">
        <h1>{{ displayName }}</h1>

        <div v-if="astro || genderBadge" class="badge-row">
          <span v-if="astro" class="badge">
            <WesternZodiacGlyph class="badge-glyph" :sign="astro.sun_sign" />
            {{ astro.sun_sign_label }}
          </span>
          <span v-if="genderBadge" class="badge badge-quiet">{{ genderBadge }}</span>
        </div>
      </div>

      <WesternZodiacGlyph
        v-if="astro"
        class="card-mark"
        variant="constellation"
        :sign="astro.sun_sign"
      />
    </div>
  </article>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import AvatarImage from '@renderer/components/AvatarImage.vue'
import type { UserMeResponse } from '@renderer/types/authServiceType'
import { userGenderLabel } from '@renderer/utils/authPolicy'

import { identityElementTone } from '../westernZodiacGlyph'
import WesternZodiacGlyph from './WesternZodiacGlyph.vue'

interface Props {
  user: UserMeResponse
  displayName: string
}

const props = defineProps<Props>()

const astro = computed(() => props.user.astro)
const elementTone = computed(() => identityElementTone(props.user.astro?.element))
const genderBadge = computed(() => {
  const gender = props.user.gender
  if (gender === 'male' || gender === 'female') return userGenderLabel(gender)
  return null
})
</script>

<style scoped>
.identity-card {
  --identity-from: #dce6ff;
  --identity-to: #f7f9ff;
  --identity-accent: var(--em-accent);
  --identity-ink: var(--em-accent-strong);
  position: relative;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--identity-accent) 18%, var(--em-border));
  border-radius: 12px;
  background:
    radial-gradient(
      160px 120px at calc(100% - 64px) 50%,
      color-mix(in srgb, var(--identity-accent) 16%, transparent),
      transparent 70%
    ),
    linear-gradient(105deg, var(--identity-from) 0%, var(--identity-to) 72%);
  box-shadow: 0 16px 36px rgba(31, 38, 54, 0.08);
}

.identity-card[data-element='fire'] {
  --identity-from: #f3d2ba;
  --identity-to: #fff7f1;
  --identity-accent: #c45c2c;
  --identity-ink: #7a3218;
}

.identity-card[data-element='earth'] {
  --identity-from: #d5e4b4;
  --identity-to: #f8fbf2;
  --identity-accent: #6b8f3a;
  --identity-ink: #3f5424;
}

.identity-card[data-element='air'] {
  --identity-from: #ead79a;
  --identity-to: #fffaf0;
  --identity-accent: #b08a2a;
  --identity-ink: #6a5414;
}

.identity-card[data-element='water'] {
  --identity-from: #b5d6ea;
  --identity-to: #f5fbfe;
  --identity-accent: #3a7ea8;
  --identity-ink: #1f4d6b;
}

:global(html[data-theme='dark']) .identity-card {
  --identity-from: rgba(82, 119, 255, 0.24);
  --identity-to: var(--em-panel);
  --identity-ink: var(--em-accent-strong);
  box-shadow: var(--em-shadow);
}

:global(html[data-theme='dark']) .identity-card[data-element='fire'] {
  --identity-from: rgba(196, 92, 44, 0.26);
  --identity-to: var(--em-panel);
  --identity-accent: #f08a5d;
  --identity-ink: #ffb490;
}

:global(html[data-theme='dark']) .identity-card[data-element='earth'] {
  --identity-from: rgba(107, 143, 58, 0.26);
  --identity-to: var(--em-panel);
  --identity-accent: #95be5e;
  --identity-ink: #c1e390;
}

:global(html[data-theme='dark']) .identity-card[data-element='air'] {
  --identity-from: rgba(176, 138, 42, 0.26);
  --identity-to: var(--em-panel);
  --identity-accent: #dfb755;
  --identity-ink: #f3d482;
}

:global(html[data-theme='dark']) .identity-card[data-element='water'] {
  --identity-from: rgba(58, 126, 168, 0.26);
  --identity-to: var(--em-panel);
  --identity-accent: #67b6e3;
  --identity-ink: #9ad4f5;
}

:global(html[data-theme='dark']) .identity-avatar,
:global(html[data-theme='dark']) .identity-body :deep(.avatar-image) {
  border-color: rgba(255, 255, 255, 0.14);
  background: color-mix(in srgb, var(--em-panel) 64%, var(--identity-from));
}

:global(html[data-theme='dark']) .badge {
  background: color-mix(in srgb, var(--em-panel) 66%, var(--identity-from));
}

.identity-body {
  display: grid;
  grid-template-columns: 88px minmax(0, 1fr) 108px;
  align-items: center;
  gap: 20px;
  padding: 24px 28px;
}

.identity-avatar,
.identity-body :deep(.avatar-image) {
  width: 88px;
  height: 88px;
  border: 3px solid rgba(255, 255, 255, 0.92);
  border-radius: 12px;
  background: color-mix(in srgb, white 72%, var(--identity-from));
  color: var(--identity-ink);
  font-size: 30px;
  font-weight: 800;
  box-sizing: border-box;
  box-shadow: 0 10px 24px color-mix(in srgb, var(--identity-ink) 16%, transparent);
}

.identity-copy {
  min-width: 0;
}

h1 {
  margin: 0;
  color: var(--em-text);
  font-size: 28px;
  line-height: 1.2;
}

.badge-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}

.badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--identity-accent) 18%, transparent);
  background: color-mix(in srgb, white 70%, var(--identity-from));
  color: var(--identity-ink);
  font-size: 13px;
  font-weight: 700;
}

.badge-quiet {
  color: var(--em-text-soft);
}

.badge-glyph {
  width: 14px;
  height: 14px;
}

.card-mark {
  width: 108px;
  height: 108px;
  color: var(--identity-ink);
  opacity: 0.42;
  justify-self: end;
}

@media (max-width: 640px) {
  .identity-body {
    grid-template-columns: 88px minmax(0, 1fr);
    padding: 20px;
  }

  .card-mark {
    display: none;
  }
}
</style>
