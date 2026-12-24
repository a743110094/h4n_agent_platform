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
        <span class="hero-card-head">
          <AppIcon :name="card.icon" :size="16" />
          <strong>{{ card.label || '卡片标题' }}</strong>
          <AppIcon class="arrow" name="chevron-right" :size="14" />
        </span>
        <span v-if="card.description" class="hero-card-body">{{ card.description }}</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.welcome-hero {
  container-type: inline-size;
  width: 100%;
  min-width: 0;
  color: var(--foreground);
  text-align: center;
  overflow-wrap: anywhere;
}
.emblem {
  display: inline-grid;
  place-items: center;
  width: 52px;
  height: 52px;
  border-radius: var(--radius-lg);
  background: var(--brand-accent);
  color: #fff;
}
h2 {
  margin: 16px 0 0;
  font-size: 24px;
  font-weight: 600;
  letter-spacing: -.01em;
  line-height: 1.4;
  text-wrap: balance;
}
p {
  max-width: 460px;
  margin: 8px auto 0;
  color: var(--muted-foreground);
  font-size: 13.5px;
  line-height: 1.65;
  white-space: pre-line;
  text-wrap: pretty;
}
.suggestions {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr));
  gap: 10px;
  max-width: var(--content-w);
  margin: 26px auto 0;
}
.hero-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 14px;
  text-align: left;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: transparent;
  cursor: pointer;
  transition: background .12s ease, border-color .12s ease;
}
.hero-card:is(:hover, :focus-visible) {
  background: var(--secondary);
  border-color: color-mix(in srgb, var(--brand-accent) 32%, var(--border));
}
.hero-card-head {
  display: flex;
  align-items: center;
  gap: 7px;
  width: 100%;
  font-size: 13.5px;
}
.hero-card-head strong { min-width: 0; font-weight: 600; }
.arrow { margin-left: auto; color: var(--muted-foreground); }
.hero-card:is(:hover, :focus-visible) .arrow { color: var(--foreground); }
.hero-card-body {
  color: var(--muted-foreground);
  font-size: 12.5px;
  white-space: pre-line;
  line-height: 1.6;
}
@container (max-width: 480px) {
  h2 { font-size: 21px; }
  .suggestions { grid-template-columns: 1fr; margin-top: 20px; }
  .hero-card { gap: 3px; padding: 12px 14px; }
  .hero-card-body { padding-left: 23px; }
}
@media (prefers-reduced-motion: reduce) {
  .hero-card { transition: none; }
}
</style>
