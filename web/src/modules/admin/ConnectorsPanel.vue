<script setup>
import ServerManager from '@/modules/connectors/ServerManager.vue'
import ConnectorGrants from '@/modules/connectors/ConnectorGrants.vue'
import { state } from '@/stores/app.js'
</script>

<template>
  <section class="connectors-panel" aria-labelledby="connectors-panel-title">
    <header class="panel-head">
      <h2 id="connectors-panel-title">连接器</h2>
      <p>维护接进来的 MCP 服务器目录与端点授权。前台「生态连接器」页只展示这里配置出来的说明。</p>
    </header>
    <p v-if="!state.features.mcp" class="note" role="status">MCP 运行时已关闭。仍可管理已保存的服务器和端点授权，但智能体应用不会连接或调用这些端点。</p>
    <ServerManager />
    <ConnectorGrants />
  </section>
</template>

<style scoped>
.connectors-panel { width: 100%; max-width: 1320px; margin: 0 auto; }
.panel-head { margin-bottom: 16px; }
.panel-head h2 { margin: 0; font-size: 22px; letter-spacing: -.02em; }
.panel-head p { margin: 5px 0 0; color: var(--muted-foreground); line-height: 1.6; }
.note { margin: 0 0 16px; }
</style>
