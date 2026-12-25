import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { collapseCodemodeTraces, layoutBlocks, TOOL_LABELS } from '../web/src/modules/chat/tools.js'

const thinking = (text) => ({ type: 'thinking', text })
const codemode = (id, status = 'done') => ({
  type: 'tool',
  toolCallId: id,
  toolName: 'codemode',
  args: { code: `await api(${id})` },
  status,
  preview: '',
})

describe('代码执行轨迹', () => {
  test('聚合多次 codemode 及穿插的思考，并统计失败与运行状态', () => {
    const items = layoutBlocks([
      thinking('先查服务'),
      codemode('a', 'error'),
      thinking('稍等再试'),
      codemode('b', 'running'),
    ])

    assert.equal(items.length, 1)
    assert.equal(items[0].kind, 'trace')
    assert.equal(items[0].toolCount, 2)
    assert.equal(items[0].failedCount, 1)
    assert.equal(items[0].runningCount, 1)
    assert.deepEqual(items[0].items.map((item) => item.kind), ['thinking', 'tool', 'thinking', 'tool'])
    assert.equal(TOOL_LABELS.codemode, '代码执行')
  })

  test('正文、其他工具和作品会截断轨迹并保持原有顺序', () => {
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

  test('单次 codemode 保持原有思考和工具卡片', () => {
    const items = layoutBlocks([thinking('查一次'), codemode('only')])

    assert.deepEqual(items.map((item) => item.kind), ['thinking', 'tool'])
  })

  test('没有 codemode 时思考和工具不会进入轨迹', () => {
    const items = collapseCodemodeTraces([
      { kind: 'thinking', key: 'thinking-0', block: thinking('只思考') },
      { kind: 'tool', key: 'tool-1', block: { ...codemode('pwd'), toolName: 'bash' } },
    ])

    assert.deepEqual(items.map((item) => item.kind), ['thinking', 'tool'])
  })
})
