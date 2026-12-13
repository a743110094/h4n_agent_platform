/**
 * 假模型是**运行期开关**，不是启动时的一个模式（从前是 LLM_MODE=faux）。
 *
 * 这里守住四件事：开关一开下一次取凭据就换模型；关回去立刻回到真模型；
 * 生产环境写入被拒；生产环境带着开着的开关启动不起来。
 */
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { loadConfig, validate, assertLlmSettingWritable } from '../src/config.js'
import { createSwitchableBroker, createLazyFauxBroker } from '../src/credentials/broker.js'
import { createSettingsStore, applyLlmSettings } from '../src/settings/store.js'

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

  test('系统配置里的开关覆盖到 config.llm.faux，缺行时是关', async () => {
    const client = value => ({
      systemSetting: { findMany: async () => (value === undefined ? [] : [{ code: 'llm.faux.enabled', value }]) },
    })
    const config = { llm: { mode: 'db', faux: true } }

    const missing = createSettingsStore({ client: client(undefined) })
    await missing.load()
    applyLlmSettings(config, missing)
    assert.equal(config.llm.faux, false)

    const on = createSettingsStore({ client: client('true') })
    await on.load()
    applyLlmSettings(config, on)
    assert.equal(config.llm.faux, true)
  })

  test('LLM_MODE=faux 已取消，报错指向系统设置里的开关', () => {
    assert.throws(() => loadConfig({ cwd: '/nonexistent', env: { ...devEnv, LLM_MODE: 'faux' } }), /llm\.faux\.enabled/)
  })

  test('生产环境：后台打不开，带着开着的开关也启动不了', async () => {
    const prod = loadConfig({
      cwd: '/nonexistent',
      env: {
        NODE_ENV: 'production', DATABASE_URL: devEnv.DATABASE_URL, LLM_MODE: 'db', SANDBOX_MODE: 'none',
        CONSOLE_USERS: 'admin:secret', AUTH_ALLOW_REGISTER: 'false',
      },
    })
    let transactions = 0
    const store = createSettingsStore({
      client: { systemSetting: { findMany: async () => [] }, $transaction: async () => { transactions++ } },
      guard: (code, value) => assertLlmSettingWritable(prod, code, value),
    })
    await assert.rejects(store.set('llm.faux.enabled', true), /生产环境禁止开启假模型/)
    assert.equal(transactions, 0, '被拒之后不落库')

    prod.llm.faux = true
    assert.throws(() => validate(prod), /生产环境禁止开启假模型/)
  })
})
