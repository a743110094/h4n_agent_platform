import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { collapseCodemodeTraces, layoutBlocks, TOOL_LABELS } from '../web/src/modules/chat/tools.js'

const thinking = (text) => ({ type: 'thinking', text })
const codemode = (id, status = 'done', preview = '') => ({
  type: 'tool',
  toolCallId: id,
  toolName: 'codemode',
  args: { code: `await api(${id})` },
  status,
  preview,
})

describe('代码执行轨迹', () => {
  test('聚合多次 codemode 及穿插的思考，并统计失败与运行状态', () => {
    const items = layoutBlocks([
      thinking('先查服务'),
      codemode('a', 'error', 'boom'),
      thinking('稍等再试'),
      codemode('b', 'running'),
      codemode('c', 'aborted'),
    ])

    assert.equal(items.length, 1)
    assert.equal(items[0].kind, 'trace')
    assert.equal(items[0].toolCount, 3)
    assert.equal(items[0].failedCount, 1)
    assert.equal(items[0].runningCount, 1)
    assert.equal(items[0].abortedCount, 1)
    assert.deepEqual(items[0].items.map((item) => item.kind), ['thinking', 'tool', 'thinking', 'tool', 'tool'])
    const tools = items[0].items.filter((item) => item.kind === 'tool')
    assert.deepEqual(tools.map((item) => item.block.toolCallId), ['a', 'b', 'c'])
    assert.equal(tools[0].block.preview, 'boom')
    assert.equal(TOOL_LABELS.codemode, '代码执行')
  })

  test('正文和其他工具会截断轨迹并保持原有顺序', () => {
    const items = layoutBlocks([
      codemode('a'),
      codemode('b'),
      { type: 'text', text: '第一次结束' },
      codemode('c'),
      codemode('d'),
      { type: 'tool', toolCallId: 'pwd', toolName: 'bash', args: { command: 'pwd' }, status: 'done' },
      codemode('e'),
      codemode('f'),
    ])

    assert.deepEqual(items.map((item) => item.kind), ['trace', 'text', 'trace', 'tool', 'trace'])
    assert.equal(items[0].toolCount, 2)
    assert.equal(items[2].toolCount, 2)
    assert.equal(items[4].toolCount, 2)
  })

  test('作品卡片会截断前后的轨迹', () => {
    const artifact = {
      type: 'tool',
      toolCallId: 'artifact-1',
      toolName: 'artifact',
      args: { action: 'create' },
      status: 'done',
      preview: JSON.stringify({ ok: true, artifact: { id: 'a_1', title: '看板', kind: 'web', version: 1 } }),
    }
    const items = layoutBlocks([codemode('a'), codemode('b'), artifact, codemode('c'), codemode('d')])

    assert.deepEqual(items.map((item) => item.kind), ['trace', 'artifact', 'trace'])
  })

  test('单次 codemode 保持原有思考和工具卡片', () => {
    const items = layoutBlocks([thinking('查一次'), codemode('only')])

    assert.deepEqual(items.map((item) => item.kind), ['thinking', 'tool'])
  })

  test('被去重的 task_plan 快照仍会截断前后的轨迹', () => {
    const plan = (version) => ({
      type: 'tool',
      toolCallId: `plan-${version}`,
      toolName: 'task_plan',
      args: { id: 'plan-1', title: '执行', tasks: [] },
      status: 'done',
      preview: JSON.stringify({ ok: true, plan: { id: 'plan-1', title: `执行 ${version}`, tasks: [] } }),
    })
    const items = layoutBlocks([
      codemode('a'),
      codemode('b'),
      plan(1),
      codemode('c'),
      codemode('d'),
      plan(2),
    ])

    assert.deepEqual(items.map((item) => item.kind), ['trace', 'trace', 'plan'])
    assert.equal(items[0].toolCount, 2)
    assert.equal(items[1].toolCount, 2)
    assert.equal(items[2].plan.title, '执行 2')
  })

  test('被省略的 render_ui 和提问工具仍会截断轨迹', () => {
    const hiddenTool = (id, toolName) => ({
      type: 'tool',
      toolCallId: id,
      toolName,
      args: {},
      status: 'done',
      preview: '',
    })
    const items = layoutBlocks([
      codemode('a'),
      codemode('b'),
      hiddenTool('ui', 'render_ui'),
      codemode('c'),
      hiddenTool('ask', 'ask_user_question'),
      codemode('d'),
    ])

    assert.deepEqual(items.map((item) => item.kind), ['trace', 'tool', 'tool'])
    assert.deepEqual(items.map((item) => item.toolCount), [2, undefined, undefined])
  })

  test('没有 codemode 时思考和工具不会进入轨迹', () => {
    const items = collapseCodemodeTraces([
      { kind: 'thinking', key: 'thinking-0', block: thinking('只思考') },
      { kind: 'tool', key: 'tool-1', block: { ...codemode('pwd'), toolName: 'bash' } },
    ])

    assert.deepEqual(items.map((item) => item.kind), ['thinking', 'tool'])
  })
})
