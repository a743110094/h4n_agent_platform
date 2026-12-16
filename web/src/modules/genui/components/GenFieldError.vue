<script setup>
defineProps({
  message: { type: String, default: '' },
})
</script>

<template>
  <p class="gen-error" role="alert">{{ message }}</p>
</template>
