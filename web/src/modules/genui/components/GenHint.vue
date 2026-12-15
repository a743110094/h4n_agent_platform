<script setup>
defineProps({
  text: { type: String, default: '' },
})
</script>

<template>
  <p class="gen-hint">{{ text }}</p>
</template>
