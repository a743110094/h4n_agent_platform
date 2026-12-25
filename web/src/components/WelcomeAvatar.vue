<script setup>
import { computed, ref, watch } from 'vue'
import { validateWelcomeAvatar } from '../../../shared/welcome-design.js'
import AppIcon from './AppIcon.vue'

const props = defineProps({
  design: { type: Object, default: null },
  small: Boolean,
})
const failed = ref(false)
const photo = computed(() => {
  const avatar = props.design?.avatar
  if (avatar?.type !== 'image') return ''
  try { return validateWelcomeAvatar(avatar).data } catch { return '' }
})
watch(photo, () => { failed.value = false })
const initial = computed(() => {
  if (props.design?.avatar?.type !== 'initial') return ''
  const title = props.design.title?.trim()
  if (!title) return ''
  // Keep a combined character (including a multi-codepoint emoji) intact.
  if (typeof Intl.Segmenter === 'function') {
    return new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(title).containing(0).segment
  }
  return Array.from(title)[0]
})
const icon = computed(() => props.design?.icon || 'sparkle')
</script>

<template>
  <span class="welcome-avatar" :class="{ small, 'has-photo': photo && !failed }" aria-hidden="true">
    <img v-if="photo && !failed" :src="photo" alt="" @error="failed = true" />
    <span v-else-if="initial">{{ initial }}</span>
    <AppIcon v-else :name="icon" :size="small ? 19 : 26" :filled="icon === 'sparkle'" />
  </span>
</template>

<style scoped>
.welcome-avatar {
  display: inline-grid;
  place-items: center;
  flex: none;
  width: 54px;
  height: 54px;
  overflow: hidden;
  vertical-align: middle;
  border-radius: 17px;
  background: var(--brand-gradient);
  color: #fff;
  font-weight: 600;
  font-size: 25px;
  line-height: 1;
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.28),
    0 12px 26px -8px color-mix(in srgb, var(--brand-accent) 52%, transparent);
}
.welcome-avatar.has-photo {
  background: transparent;
  box-shadow: var(--shadow-card);
}
.small {
  width: 36px;
  height: 36px;
  border-radius: 11px;
  font-size: 18px;
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.24),
    0 6px 14px -5px color-mix(in srgb, var(--brand-accent) 44%, transparent);
}
img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  background: var(--background);
}
</style>
