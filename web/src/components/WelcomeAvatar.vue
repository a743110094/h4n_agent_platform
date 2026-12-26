<script setup>
import { computed, ref, watch } from 'vue'
import { validateWelcomeAvatar } from '../../../shared/welcome-design.js'
import AgentAvatar from './AgentAvatar.vue'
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
  <span class="welcome-avatar" :class="{ small }" aria-hidden="true">
    <img v-if="photo && !failed" :src="photo" alt="" @error="failed = true" />
    <span v-else-if="initial">{{ initial }}</span>
    <AgentAvatar v-else-if="icon === 'sparkle'" :size="small ? 36 : 52" />
    <AppIcon v-else :name="icon" :size="small ? 19 : 27" :filled="icon === 'sparkle'" />
  </span>
</template>

<style scoped>
.welcome-avatar {
  display: inline-grid;
  place-items: center;
  flex: none;
  width: 52px;
  height: 52px;
  overflow: hidden;
  vertical-align: middle;
  border-radius: var(--radius-lg);
  background: var(--brand-accent);
  color: #fff;
  font-weight: 600;
  font-size: 25px;
  line-height: 1;
}
.small { width: 36px; height: 36px; border-radius: var(--radius-md); font-size: 18px; }
img { display: block; width: 100%; height: 100%; object-fit: cover; background: var(--background); }
.welcome-avatar :deep(.agent-avatar) {
  width: 100%;
  height: 100%;
  border-radius: inherit;
  box-shadow: none;
}
</style>
