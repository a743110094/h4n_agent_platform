<script setup>
defineProps({
  label: { type: String, default: '' },
  required: { type: Boolean, default: false },
  description: { type: String, default: null },
  error: { type: String, default: null },
  forId: { type: String, default: undefined },
})
</script>

<template>
  <div class="gen-field">
    <label v-if="label" class="gen-label" :for="forId">
      <span>{{ label }}</span>
      <span v-if="required" class="gen-req" aria-hidden="true">*</span>
    </label>
    <p v-if="description" class="gen-desc">{{ description }}</p>
    <slot />
    <p v-if="error" class="gen-error" role="alert">{{ error }}</p>
  </div>
</template>
