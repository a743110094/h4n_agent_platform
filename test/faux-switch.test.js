import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { loadConfig } from '../src/config.js'
import { createSwitchableBroker, createLazyFauxBroker } from '../src/credentials/broker.js'
import { createRuntimeConfig } from '../src/settings/runtime-config.js'

const devEnv = { AUTH_MODE: 'dev', SANDBOX_MODE: 'none', DATABASE_URL: 'postgresql://u:p@localhost/ap' }
const realBroker = {
  getLlmAccess: async () => ({ models: [{ model: 'real-model' }], apiKey: 'k' }),
  invalidate() {},
}

describe('假模型运行期开关', () => {
  test('打开就切到假模型，关掉下一次就回到真模型', async () => {
    const config = { llm: { mode: 'db', faux: false } }
    const broker = createSwitchableBroker({ config, real: realBroker, faux: createLazyFauxBroker() })

    assert.equal((await broker.getLlmAccess({})).models[0].model, 'real-model')
    config.llm.faux = true
    assert.equal((await broker.getLlmAccess({})).models[0].model, 'ap-dev')
    config.llm.faux = false
    assert.equal((await broker.getLlmAccess({})).models[0].model, 'real-model')
  })

  test('LLM_MODE=faux 已取消，报错指向系统设置里的开关', () => {
    assert.throws(() => loadConfig({ cwd: '/nonexistent', env: { ...devEnv, LLM_MODE: 'faux' } }), /llm\.faux\.enabled/)
  })

  test('生产环境：后台打不开，带着开着的开关也启动不了', async () => {
    const prod = loadConfig({
      cwd: '/nonexistent',
      env: { NODE_ENV: 'production', DATABASE_URL: devEnv.DATABASE_URL, LLM_MODE: 'db', SANDBOX_MODE: 'none', CONSOLE_USERS: 'admin:secret', AUTH_ALLOW_REGISTER: 'false' },
    })
    let version = 0n
    const rows = []
    const client = { systemSettingRevision: { findUniqueOrThrow: async () => ({ version }) },
      $transaction: async (fn) => fn({ $executeRaw: async () => {}, systemSettingRevision: { findUniqueOrThrow: async () => ({ version }) }, systemSetting: { findMany: async () => rows, upsert: async ({ create }) => { rows.push(create); version++ } } }) }
    const settings = createRuntimeConfig({ client, defaults: prod, logger: { warn() {} } })
    await settings.loadInitial()
    await assert.rejects(settings.set('llm.faux.enabled', true), /生产环境禁止开启假模型/)
  })
})
