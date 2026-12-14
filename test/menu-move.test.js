/**
 * 管理台「菜单」页的上下移：**落在哪一行上**。
 *
 * 钉的是一条只有真点过才会发现的规则：那一列里有几项**不在侧栏里** ——
 * 本部署没有的功能（没开长期记忆…），以及被管理员关掉的项。跟它们换位置，
 * 侧栏上什么都没动 —— 管理员会以为按钮坏了，再点一下。
 * 所以落点必须是侧栏上真看得见的那一项（`available && enabled`）。
 *
 * 这一条错了不会报错，只会让人反复点；所以它值得一条用例。
 *
 * menu.js 是前端的 store（模块加载时就 import vue、读 document），所以这里摆几个
 * 最小替身，而不是为五行逻辑引一整套 jsdom。没装 web/node_modules 就跳过 ——
 * 根目录 `npm test` 不该因为没跑过 `npm run web:install` 就红（同 web-url-sync）。
 */
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web')
const require = createRequire(path.join(webDir, 'noop.js'))

let moveTargetIndex = null
try {
  require.resolve('vue')
  globalThis.document = {
    documentElement: { dataset: {} },
    createElement: () => ({ content: {}, setAttribute() {}, innerHTML: '' }),
  }
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} }
  globalThis.window = { addEventListener() {}, removeEventListener() {} }
  globalThis.location = { pathname: '/', origin: 'http://127.0.0.1:8787' }
  ;({ moveTargetIndex } = await import('../web/src/stores/menu.js'))
} catch {
  moveTargetIndex = null
}

/**
 * 与 adminList 同形状的最小一份。两种"不在侧栏里"的情形都在里面：
 *   memory / cron   `available: false` —— 本部署没有这个功能
 *   market          `enabled: false`   —— 管理员把它关掉了（这一项最容易漏）
 */
const list = [
  { id: 'skills', available: true, enabled: true },
  { id: 'memory', available: false, enabled: true },
  { id: 'cron', available: false, enabled: true },
  { id: 'artifacts', available: true, enabled: true },
  { id: 'market', available: true, enabled: false },
  { id: 'admin', available: true, enabled: true },
]

describe('菜单上下移的落点', { skip: moveTargetIndex ? false : '没装 web/node_modules（先跑 npm run web:install）' }, () => {
  test('相邻两项都看得见：就是换那一格', () => {
    const all = [
      { id: 'a', available: true, enabled: true },
      { id: 'b', available: true, enabled: true },
      { id: 'c', available: true, enabled: true },
    ]
    assert.equal(moveTargetIndex(all, 'c', -1), 1)
    assert.equal(moveTargetIndex(all, 'a', 1), 1)
  })

  test('跨过本部署没有的项，而不是跟它们换位', () => {
    assert.equal(moveTargetIndex(list, 'skills', 1), 3, 'skills 下面第一个看得见的是 artifacts')
    assert.equal(moveTargetIndex(list, 'cron', 1), 3)
    assert.equal(moveTargetIndex(list, 'artifacts', -1), 0, '往上落到 skills，跳过两个看不见的')
  })

  /**
   * 被管理员关掉的项 `available` 仍然是 true（这一项本身这个部署是有的），
   * 但它已经不在侧栏里了 —— 漏掉这一条，跨过它就还是"点了没反应"。
   */
  test('被关掉的项也要跨过去 —— 它 available 是 true，但侧栏上没有它', () => {
    assert.equal(moveTargetIndex(list, 'admin', -1), 3, 'admin 上面是 artifacts，不是被关掉的 market')
    assert.equal(moveTargetIndex(list, 'artifacts', 1), 5)
  })

  test('那一侧已经没有看得见的项了：回 -1（界面据此把按钮变灰）', () => {
    assert.equal(moveTargetIndex(list, 'skills', -1), -1, '顶上的上移')
    assert.equal(moveTargetIndex(list, 'admin', 1), -1, '底下的下移')
  })

  /**
   * 例外：要挪的那一项自己就不在侧栏里。这时候界面上本来就不会有任何反馈，
   * 所以跟相邻那一格换就行（等它重新显示出来，位置才是要的那个）。
   */
  test('自己看不见时跟相邻那格换：本部署没有的功能项', () => {
    assert.equal(moveTargetIndex(list, 'memory', -1), 0)
    assert.equal(moveTargetIndex(list, 'cron', 1), 3)
  })

  test('自己看不见时跟相邻那格换：被关掉的项', () => {
    assert.equal(moveTargetIndex(list, 'market', -1), 3)
    assert.equal(moveTargetIndex(list, 'market', 1), 5)
  })

  test('查无此项 / 空清单：不抛，回 -1', () => {
    assert.equal(moveTargetIndex(list, 'nope', 1), -1)
    assert.equal(moveTargetIndex([], 'skills', 1), -1)
    assert.equal(moveTargetIndex(null, 'skills', 1), -1)
  })
})
