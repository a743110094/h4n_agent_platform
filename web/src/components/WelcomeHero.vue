<script setup>
import AppIcon from './AppIcon.vue'

defineProps({ design: { type: Object, required: true } })
defineEmits(['prompt'])
</script>

<template>
  <div class="welcome-hero">
    <div class="emblem"><AppIcon :name="design.icon" :size="27" :filled="design.icon === 'sparkle'" /></div>
    <h2>{{ design.title || '欢迎标题' }}</h2>
    <p v-if="design.subtitle">{{ design.subtitle }}</p>
    <div v-if="design.cards.length" class="suggestions">
      <button
        v-for="(card, i) in design.cards" :key="i" type="button" class="hero-card"
        :title="card.prompt" @click="$emit('prompt', card.prompt)"
      >
        <span class="symbol"><AppIcon :name="card.icon" :size="17" /></span>
        <span class="copy">
          <strong>{{ card.label || '卡片标题' }}</strong>
          <span v-if="card.description">{{ card.description }}</span>
        </span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.welcome-hero {
  width: 100%;
  min-width: 0;
  color: var(--foreground);
  text-align: center;
  overflow-wrap: anywhere;
  container-type: inline-size;
  --accent: var(--brand-accent);
  --wash: color-mix(in srgb, var(--accent) 8%, var(--background));
}
.emblem, .symbol { display: inline-grid; place-items: center; flex: none; }
.emblem {
  width: 52px;
  height: 52px;
  border-radius: 16px;
  background: var(--accent);
  color: white;
}
h2 { margin: 16px 0 0; font-size: 23px; font-weight: 650; line-height: 1.35; text-wrap: balance; }
p {
  max-width: 36em;
  margin: 9px auto 0;
  color: var(--muted-foreground);
  line-height: 1.7;
  font-size: 14px;
  white-space: pre-line;
  text-wrap: pretty;
}
.suggestions {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 196px), 1fr));
  gap: 10px;
  margin: 26px auto 0;
  max-width: 820px;
}
.hero-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 12px;
  padding: 16px;
  text-align: left;
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--background);
  color: inherit;
  cursor: pointer;
}
.hero-card:hover, .hero-card:focus-visible {
  border-color: var(--accent);
  background: var(--wash);
}
.hero-card:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.symbol {
  width: 32px;
  height: 32px;
  background: var(--wash);
  color: var(--accent);
  border-radius: 9px;
}
.copy { display: grid; gap: 4px; width: 100%; min-width: 0; line-height: 1.6; white-space: pre-line; }
.copy strong { font-size: 14px; font-weight: 600; }
.copy span { color: var(--muted-foreground); font-size: 13px; }
@container (max-width: 480px) {
  h2 { font-size: 20px; }
  .suggestions { grid-template-columns: 1fr; margin-top: 18px; }
  .hero-card { flex-direction: row; padding: 12px; }
  .copy { gap: 1px; }
}
</style>
