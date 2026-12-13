// CHROME_BIN=/path/to/chrome node --test test/agent-starter-ui.test.js
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const fixture = `
import {createApp,h,nextTick} from 'vue'
import Panel from '/src/modules/panels/components/AgentPanel.vue'
import Chat from '/src/pages/ChatPage.vue'
import {state} from '/src/stores/app.js'
import {api} from '/src/lib/api.js'
const check = (condition, message) => { if (!condition) throw Error(message) }
const tick = () => new Promise(resolve => setTimeout(resolve, 0))
const q = sel => document.querySelector(sel)
const rows = () => [...document.querySelectorAll('.starter-row textarea')]
const save = () => [...document.querySelectorAll('.side-panel button')].find(b => b.textContent.includes('保存为新版本'))
const input = (el, value) => { el.value = value; el.dispatchEvent(new Event('input')) }
try {
  const late = []; let written
  let head = {id:'b', name:'B', currentVersion:2, version:2, welcomeWords:'Hello', starterPrompts:['One','Two'], knowledgeBaseIds:['kb']}
  state.features.agents = true; state.agents = [{id:'a',currentVersion:1}, head]; state.agentId='a'; state.panel='agent'
  api.getAgent = async (id,v) => id==='a' ? new Promise(r=>late.push(()=>r({agent:{id,name:'Wrong',welcomeWords:'Wrong'}}))) : {agent:v===1 ? {id,name:'Legacy',currentVersion:head.currentVersion,version:1} : head}
  api.updateAgent = async (id,patch) => { written=patch; head={...head,...patch,currentVersion:3,version:3} }
  api.listAgents = async () => ({agents:[head]})
  createApp({render:()=>h('div',[h(Chat),state.panel==='agent'?h(Panel):null])}).mount('#app')
  await nextTick(); state.agentId='b'; await tick(); late.forEach(resolve=>resolve()); await tick()
  check(late.length===2 && q('.hero h2').textContent==='Hello' && rows()[0].value==='One','late reads')
  q('.hero-card:nth-child(2)').click(); await tick()
  check(q('.thread textarea').value==='Two' && !state.turns.length && !state.live && state.pendingNew,'draft only')
  const add = [...document.querySelectorAll('.side-panel button')].find(b=>b.textContent==='添加')
  for (let i=0;i<3;i++) { add.click(); await nextTick() }
  check(add.disabled && rows().length===6 && !rows()[4].value,'five prompt limit plus one KB ID')
  for (let i=0;i<3;i++) { rows()[2].parentNode.lastElementChild.click(); await nextTick() }
  rows()[1].parentNode.querySelector('button').click(); await nextTick(); check(rows()[1].value==='One','reorder')
  const welcome = q('.side-panel label.field textarea'); input(welcome,'😀'.repeat(201)); await nextTick(); check(save().disabled,'201 code points')
  input(welcome,'😀'.repeat(200)); input(rows()[0],'First'); input(rows()[2],'kb-2'); await nextTick(); check(!save().disabled,'200 code points')
  save().click(); await tick(); check(written.version===2 && written.starterPrompts.join()==='First,One' && written.knowledgeBaseIds[0]==='kb-2','versioned patch')
  state.panel=''; await nextTick(); state.panel='agent'; await tick()
  check(q('.side-panel label.field textarea').value==='😀'.repeat(200) && rows().map(el=>el.value).join()==='First,One,kb-2' && q('.hero-card').textContent==='First','saved head')
  const select=q('.version select'); select.value='1'; select.dispatchEvent(new Event('change')); await tick()
  check(!rows().length && !save() && q('.side-panel label.field textarea').disabled && q('.hero-card').textContent==='First','legacy preview isolated')
  state.pendingNew=false; await tick(); check(q('.hero h2').textContent!=='Hello' && q('.hero-card').textContent!=='First','existing session')
  document.body.dataset.result='passed'
} catch(error) { document.body.dataset.error=error.stack }
`

test('agent editor and new-chat starters respect snapshot, boundaries and stale reads', { skip: !process.env.CHROME_BIN }, async () => {
  const requireWeb = createRequire(new URL('../web/package.json', import.meta.url))
  const { createServer } = await import(pathToFileURL(requireWeb.resolve('vite')).href)
  const profile = await mkdtemp(join(tmpdir(), 'starter-ui-'))
  const server = await createServer({root:'web', server:{host:'127.0.0.1',port:0}, plugins:[{
    name:'starter-fixture',
    resolveId(id) { if (id === '/starter-test.js') return '\0starter-test.js' },
    load(id) { if (id === '\0starter-test.js') return fixture },
    configureServer(s) { s.middlewares.use('/starter-fixture', (_req,res) => {
      res.setHeader('Content-Type','text/html'); res.end('<meta charset="utf-8"><div id="app"></div><script type="module" src="/starter-test.js"></script>')
    }) },
  }]})
  try {
    await server.listen()
    const url = `http://127.0.0.1:${server.httpServer.address().port}/starter-fixture`
    const {stdout} = await promisify(execFile)(process.env.CHROME_BIN,['--headless','--disable-gpu',`--user-data-dir=${profile}`,'--virtual-time-budget=10000','--dump-dom',url],{timeout:45000})
    assert.ok(stdout.includes('data-result="passed"'), stdout.match(/data-error="[^"]*/)?.[0] || stdout.slice(0,1000))
  } finally { await server.close(); await rm(profile,{recursive:true,force:true}) }
})
