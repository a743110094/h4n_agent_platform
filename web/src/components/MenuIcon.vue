<script setup>
import AgentAvatar from './AgentAvatar.vue'
import AppIcon from './AppIcon.vue'

defineProps({
  itemId: { type: String, required: true },
  icon: { type: String, required: true },
  size: { type: [Number, String], default: 16 },
  solid: { type: Boolean, default: false },
})
</script>

<template>
  <AgentAvatar v-if="itemId === 'agents'" :size="size" />
  <AppIcon v-else :name="icon" :size="size" :solid="solid" />
</template>
