// 管理台智能体编辑界面的「可用工具」勾选项：GenUI 表单（render_ui）必须在里面。
//
// 为什么单独钉一条：勾选项来自前端静态表 TOOL_LABELS，漏了它就没有任何界面入口
// 给智能体开表单 —— 运行时 selectAgentTools 是纯过滤，白名单里没有 render_ui
// 工具在装配阶段就被剔掉，模型压根不知道有表单这回事（见 src/agents/prompt.js）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { TOOL_ICONS, TOOL_LABELS } from '../web/src/modules/chat/tools.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const panelPath = path.join(here, '../web/src/modules/panels/components/AgentPanel.vue')

test('工具元数据里能勾到 render_ui', () => {
  assert.equal(TOOL_LABELS.render_ui, 'GenUI 表单')
  assert.ok(TOOL_ICONS.render_ui, 'render_ui 必须有图标，否则卡片上留空位')
})

test('每个工具都有中文名和图标', () => {
  for (const [name, label] of Object.entries(TOOL_LABELS)) {
    assert.ok(label, `${name} 缺中文名`)
    assert.ok(TOOL_ICONS[name], `${name} 缺图标`)
  }
})

test('勾选项由工具元数据表驱动，勾选结果随保存回传', async () => {
  const source = await readFile(panelPath, 'utf8')
  // 勾选项必须来自同一张 TOOL_LABELS 表（否则表里加了也渲染不出来）
  assert.match(source, /Object\.entries\(TOOL_LABELS\)/)
  // 勾选状态读写的是 form.tools，保存时原样提交给后端
  assert.match(source, /form\.tools\.includes\(tool\.name\)/)
  assert.match(source, /toggle\(form\.tools, tool\.name\)/)
  assert.match(source, /tools: form\.value\.tools/)
})

test('工具区文案说清白名单语义与 GenUI 生效前提', async () => {
  const source = await readFile(panelPath, 'utf8')
  // 「一个都不勾 = 不给任何插件工具」与「勾选＝可用」缺一不可：
  // 空数组在运行时是过滤掉全部插件工具，不是「默认全给」
  assert.match(source, /一个都不勾/)
  assert.match(source, /勾选＝该智能体可用/)
  // 还需在系统设置里开 GenUI，否则勾了也不生效
  assert.match(source, /Agent 结构化交互（表单 \/ 提问）/)
})
