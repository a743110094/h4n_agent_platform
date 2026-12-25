<script setup>
import AppIcon from './AppIcon.vue'
import WelcomeAvatar from './WelcomeAvatar.vue'

defineProps({ design: { type: Object, required: true } })
defineEmits(['prompt'])
</script>

<template>
  <div class="welcome-hero">
    <div class="hero-emblem">
      <WelcomeAvatar :design="design" />
    </div>
    <h2>{{ design.title || '欢迎标题' }}</h2>
    <p v-if="design.subtitle">{{ design.subtitle }}</p>
    <div v-if="design.cards.length" class="suggestions">
      <button
        v-for="(card, i) in design.cards" :key="i" type="button" class="hero-card"
        :style="{ '--stagger': `${i * 45}ms` }"
        :title="card.prompt" @click="$emit('prompt', card.prompt)"
      >
        <span class="hero-card-head">
          <span class="hero-card-icon" aria-hidden="true">
            <AppIcon :name="card.icon" :size="15" />
          </span>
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
.hero-emblem {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  animation: heroRise 240ms var(--ease-out) both;
}
h2 {
  margin: 14px 0 0;
  font-size: 22px;
  font-weight: 650;
  letter-spacing: -0.02em;
  line-height: 1.35;
  text-wrap: balance;
  animation: heroRise 260ms var(--ease-out) 30ms both;
}
p {
  max-width: 440px;
  margin: 7px auto 0;
  color: var(--muted-foreground);
  font-size: 13px;
  line-height: 1.62;
  white-space: pre-line;
  text-wrap: pretty;
  animation: heroRise 260ms var(--ease-out) 60ms both;
}
.suggestions {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr));
  gap: 10px;
  max-width: var(--content-w);
  margin: 22px auto 0;
}
.hero-card {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 13px 14px;
  text-align: left;
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--surface-card);
  box-shadow: var(--shadow-card);
  cursor: pointer;
  animation: heroRise 260ms var(--ease-out) calc(90ms + var(--stagger, 0ms)) both;
  transition:
    background-color 150ms var(--ease-out),
    border-color 150ms var(--ease-out),
    box-shadow 180ms var(--ease-out),
    transform 150ms var(--ease-out);
}
@media (hover: hover) and (pointer: fine) {
  .hero-card:hover {
    border-color: color-mix(in srgb, var(--brand-accent) 40%, var(--border));
    box-shadow: var(--shadow-card-hover);
    transform: translateY(-1px);
  }
  .hero-card:hover .arrow {
    color: var(--brand-accent);
    transform: translateX(3px);
  }
  .hero-card:hover .hero-card-icon {
    background: color-mix(in srgb, var(--brand-accent) 16%, transparent);
  }
}
.hero-card:focus-visible {
  border-color: color-mix(in srgb, var(--brand-accent) 45%, var(--border));
  box-shadow: var(--shadow-card-hover);
}
.hero-card:active {
  transform: scale(0.985);
  transition-duration: 90ms;
}
.hero-card-head {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  font-size: 13.5px;
}
.hero-card-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  flex: 0 0 28px;
  border-radius: 9px;
  background: var(--brand-soft);
  color: var(--brand-accent);
  transition: background-color 150ms var(--ease-out);
}
.hero-card-head strong {
  min-width: 0;
  color: var(--foreground);
  font-weight: 600;
  letter-spacing: -0.01em;
}
.arrow {
  margin-left: auto;
  flex: 0 0 auto;
  color: var(--muted-foreground);
  transition: transform 160ms var(--ease-out), color 150ms var(--ease-out);
}
.hero-card-body {
  color: var(--muted-foreground);
  font-size: 12.5px;
  white-space: pre-line;
  line-height: 1.56;
}
@keyframes heroRise {
  from {
    opacity: 0;
    transform: translateY(6px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
@container (max-width: 480px) {
  h2 {
    font-size: 20px;
  }
  .suggestions {
    grid-template-columns: 1fr;
    gap: 8px;
    margin-top: 18px;
  }
  .hero-card {
    gap: 4px;
    padding: 11px 13px;
  }
  .hero-card-body {
    padding-left: 37px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .hero-emblem,
  h2,
  p,
  .hero-card {
    animation: none;
    transition: none;
  }
  .hero-card:hover,
  .hero-card:active {
    transform: none;
  }
  .arrow {
    transition: none;
  }
}
</style>
