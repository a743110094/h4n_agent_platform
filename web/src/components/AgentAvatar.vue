<script setup>
import { computed } from 'vue'

const props = defineProps({
  size: { type: [Number, String], default: 36 },
})
const avatarSize = computed(() => typeof props.size === 'number' ? `${props.size}px` : props.size)
</script>

<template>
  <span class="agent-avatar" :style="{ '--agent-size': avatarSize }" aria-hidden="true">
    <svg viewBox="0 0 64 64">
      <g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
        <rect x="8" y="27" width="7" height="14" rx="2.5" stroke-width="3.5" />
        <rect x="49" y="27" width="7" height="14" rx="2.5" stroke-width="3.5" />
        <rect x="14" y="17" width="36" height="34" rx="8" stroke-width="4.2" />
        <path d="M32 17V9" stroke-width="3.8" />
      </g>
      <circle cx="32" cy="8" r="3.5" fill="var(--brand-node, #f3b96a)" />
      <circle cx="24" cy="33" r="4.1" fill="currentColor" />
      <circle cx="40" cy="33" r="4.1" fill="currentColor" />
      <path d="M26 42c4 4 8 4 12 0" fill="none" stroke="currentColor" stroke-width="3.7" stroke-linecap="round" />
    </svg>
  </span>
</template>

<style scoped>
.agent-avatar {
  display: inline-grid;
  width: var(--agent-size);
  height: var(--agent-size);
  flex: 0 0 auto;
  place-items: center;
  overflow: hidden;
  border-radius: calc(var(--agent-size) * .3);
  color: #fff;
  background: linear-gradient(145deg, var(--brand-accent), var(--brand-accent-2));
  box-shadow: 0 3px 10px color-mix(in srgb, var(--brand-accent) 22%, transparent);
  vertical-align: middle;
}

svg {
  display: block;
  width: 78%;
  height: 78%;
}
</style>
