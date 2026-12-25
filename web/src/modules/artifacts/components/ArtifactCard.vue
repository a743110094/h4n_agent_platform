<script setup>
import { computed } from 'vue'

import AppIcon from '@/components/AppIcon.vue'
import { kindIcon, kindLabel } from '../artifact-view.js'
import { openArtifact, state } from '@/stores/app.js'

/**
 * 对话里的作品卡片。
 *
 * 它替代的是那堵贴在气泡里的代码墙：这里只留标题、类型和版本，正文在右边的面板里。
 * 点一下就是"打开"——这也是唯一的入口，所以整张卡都是按钮，而不是角落里一个小链接。
 */
const props = defineProps({
  card: { type: Object, required: true },
})

const icon = computed(() => kindIcon(props.card.kind))
const kind = computed(() => kindLabel(props.card))
/** 多文件时把文件数写出来：那是「它拆了模块」这件事在对话里唯一的痕迹 */
const fileNote = computed(() => {
  const count = props.card.files?.length || 0
  return count > 1 ? `${count} 个文件` : ''
})
const isUpdate = computed(() => props.card.action === 'update' || props.card.action === 'write')
const opened = computed(() => state.artifactDetail?.meta?.id === props.card.id && state.panel === 'artifact')
</script>

<template>
  <button
    type="button"
    class="artifact-card"
    :class="{ pending: props.card.pending, opened }"
    :disabled="props.card.pending"
    @click="openArtifact(props.card.id, props.card.version)"
  >
    <span class="art-icon">
      <span v-if="props.card.pending" class="spinner" />
      <AppIcon v-else :name="icon" :size="17" />
    </span>

    <span class="art-main">
      <span class="art-title">{{ props.card.title }}</span>
      <span class="art-meta">
        {{ kind }}
        <template v-if="props.card.version">· 第 {{ props.card.version }} 版</template>
        <template v-if="fileNote">· {{ fileNote }}</template>
        <template v-if="isUpdate">· 已更新</template>
      </span>
    </span>

    <span class="art-open">
      {{ props.card.pending ? '生成中' : opened ? '查看中' : '打开' }}
      <AppIcon v-if="!props.card.pending" name="chevron-right" :size="14" class="art-arrow" />
    </span>
  </button>
</template>

<style scoped>
.artifact-card {
  display: flex;
  align-items: center;
  gap: 11px;
  width: 100%;
  margin: 10px 0;
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--surface-card);
  box-shadow: var(--shadow-card);
  text-align: left;
  cursor: pointer;
  transition:
    border-color 150ms var(--ease-out),
    box-shadow 180ms var(--ease-out),
    transform 150ms var(--ease-out);
}
@media (hover: hover) and (pointer: fine) {
  .artifact-card:hover:not(:disabled) {
    border-color: color-mix(in srgb, var(--brand-accent) 44%, var(--border));
    box-shadow: var(--shadow-card-hover);
    transform: translateY(-1px);
  }
  .artifact-card:hover:not(:disabled) .art-arrow {
    transform: translateX(2px);
    color: var(--brand-accent);
  }
}
.artifact-card:active:not(:disabled) {
  transform: scale(0.985);
}
.artifact-card.opened {
  border-color: color-mix(in srgb, var(--brand-accent) 55%, var(--border));
  background: color-mix(in srgb, var(--brand-accent) 5%, var(--surface-card));
}
.artifact-card.pending {
  cursor: default;
}

.art-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  flex: 0 0 34px;
  border-radius: 10px;
  background: var(--brand-soft);
  color: var(--brand-accent);
}

.art-main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  flex: 1;
  min-width: 0;
}
.art-title {
  overflow: hidden;
  color: var(--foreground);
  font-size: 13.5px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.art-meta {
  color: var(--muted-foreground);
  font-size: 11.5px;
}

.art-open {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex: 0 0 auto;
  color: var(--muted-foreground);
  font-size: 12px;
  font-weight: 500;
}
.art-arrow {
  transition: transform 160ms var(--ease-out), color 140ms var(--ease-out);
}

@media (prefers-reduced-motion: reduce) {
  .artifact-card,
  .art-arrow {
    transition: none;
  }
  .artifact-card:hover,
  .artifact-card:active {
    transform: none;
  }
}
</style>
