<script setup>
import { computed, ref, watch } from 'vue'

import AppIcon from '@/components/AppIcon.vue'
import { userIdentityView } from '@/lib/user-identity.js'

const props = defineProps({
  user: { type: Object, default: null },
  fallback: { type: String, default: '未命名用户' },
  showId: { type: Boolean, default: false },
  small: { type: Boolean, default: false },
})

const imageFailed = ref(false)
watch(() => props.user?.avatarUrl, () => { imageFailed.value = false })

const identity = computed(() => userIdentityView(props.user, props.fallback))
</script>

<template>
  <span class="user-identity" :class="{ small, stacked: showId }">
    <img
      v-if="identity.avatarUrl && !imageFailed"
      class="avatar"
      :src="identity.avatarUrl"
      alt=""
      loading="lazy"
      referrerpolicy="no-referrer"
      @error="imageFailed = true"
    />
    <span v-else class="avatar fallback" aria-hidden="true">
      <span v-if="identity.initial && identity.displayName !== fallback">{{ identity.initial }}</span>
      <AppIcon v-else name="user" :size="12" />
    </span>
    <span class="copy">
      <span class="name">{{ identity.displayName }}</span>
      <span v-if="showId && identity.id" class="id">@{{ identity.id }}</span>
    </span>
  </span>
</template>

<style scoped>
.user-identity {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  max-width: 100%;
  vertical-align: middle;
}
.avatar {
  flex: 0 0 auto;
  width: 24px;
  height: 24px;
  border-radius: var(--avatar-radius);
  object-fit: cover;
  background: var(--secondary);
}
.avatar.fallback {
  display: grid;
  place-items: center;
  color: color-mix(in srgb, var(--brand-accent) 74%, var(--foreground));
  background: color-mix(in srgb, var(--brand-accent) 12%, var(--secondary));
  font-size: 11px;
  font-weight: 650;
}
.small .avatar {
  width: 18px;
  height: 18px;
  border-radius: calc(var(--avatar-radius) * .72);
  font-size: 10px;
}
.copy {
  display: inline-flex;
  align-items: baseline;
  gap: 5px;
  min-width: 0;
}
.name {
  min-width: 0;
  overflow: hidden;
  color: inherit;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.id {
  flex: 0 0 auto;
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  color: var(--muted-foreground);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  font-weight: 400;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.stacked .copy {
  flex-direction: column;
  align-items: flex-start;
  gap: 1px;
}
</style>
