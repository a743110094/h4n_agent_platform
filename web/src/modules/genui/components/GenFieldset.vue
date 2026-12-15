<script setup>
defineProps({
  title: { type: String, default: '' },
  description: { type: String, default: null },
})
</script>

<template>
  <fieldset class="gen-fieldset">
    <legend class="gen-legend">{{ title }}</legend>
    <p v-if="description" class="gen-fieldset-desc">{{ description }}</p>
    <div class="gen-fields"><slot /></div>
  </fieldset>
</template>
