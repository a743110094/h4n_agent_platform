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
import Agents from '/src/pages/AgentsPage.vue'
import {dialog, confirmDialog, cancelDialog} from '/src/lib/dialog.js'
import Chat from '/src/pages/ChatPage.vue'
import {state} from '/src/stores/app.js'
import {api} from '/src/lib/api.js'
const check = (condition, message) => { if (!condition) throw Error(message) }
const tick = () => new Promise(resolve => setTimeout(resolve, 0))
const q = sel => document.querySelector(sel)
const rows = () => [...document.querySelectorAll('.starter-row textarea')]
const button = (text, root=document) => [...root.querySelectorAll('button')].find(b => b.textContent.trim()===text)
const click = async (text, root=document) => { const b=button(text,root); check(b && !b.disabled,'missing or disabled: '+text); b.click(); await tick() }
const cardFor = name => [...document.querySelectorAll('.agents-page article')].find(card=>card.querySelector('h2')?.textContent===name)
const editor = () => q('.agent-editor')
const domainField = () => [...editor().querySelectorAll('label')].find(label=>label.textContent.includes('业务领域')).querySelector('input')
const tagFields = () => [...editor().querySelectorAll('input[aria-label^="专长标签"]')]
const save = () => button('保存为新版本', editor())
const input = (el, value) => { el.value = value; el.dispatchEvent(new Event('input')) }
try {
  const late = []; const writes=[]; let conflict=false, created=null, deleted=null
  let head = {id:'b', name:'B', currentVersion:2, version:2, welcomeWords:'Hello', starterPrompts:['One','Two'], knowledgeBaseIds:['kb']}
  const a={id:'a',name:'A',currentVersion:1}
  const list=()=>[{...head,author:'owner',usageCount:2,resources:{connectors:['工单系统'],skills:['内容整理'],knowledgeBaseIds:['kb1','kb2','kb3','kb4']}},a,...(created ? [created] : [])]
  state.features.agents=true; state.agents=list(); state.agentId='a'; state.view='agents'
  api.getAgent = async (id,v) => id==='a' ? new Promise(r=>late.push(()=>r({agent:{id,name:'Wrong',welcomeWords:'Wrong'}}))) : {agent:id==='new' ? created : v===1 ? {id,name:'Legacy',domain:'Archive',tags:['Original'],currentVersion:head.currentVersion,version:1} : head}
  api.updateAgent = async (id,patch) => {
    check(id==='b','save target'); writes.push(patch)
    if (conflict) { head={...head,welcomeWords:'Remote',domain:'Remote domain',tags:['Remote tag'],version:4,currentVersion:4}; throw Object.assign(Error('conflict'),{status:409,details:{currentVersion:4}}) }
    head={...head,...patch,currentVersion:3,version:3}
  }
  api.listAgents = async () => ({agents:list()})
  api.createAgent = async patch => ({agent:created={id:'new',version:1,currentVersion:1,...patch}})
  api.deleteAgent = async id => { deleted=id; if(id==='new') created=null }
  const staleApp=createApp({render:()=>h('div',[h(Chat),h(Panel,{agentId:state.agentId})])}); staleApp.mount('#app')
  await nextTick(); state.agentId='b'; await tick(); late.forEach(resolve=>resolve()); await tick()
  check(late.length===2 && q('.hero h2').textContent==='Hello' && rows()[0].value==='One','late reads')
  q('.hero-card:nth-child(2)').click(); await tick()
  check(q('.thread textarea').value==='Two' && !state.turns.length && !state.live && state.pendingNew,'draft only')
  staleApp.unmount()
  createApp({render:()=>h('div',[h(Chat),h(Agents)])}).mount('#app'); await tick()
  check(cardFor('通用智能体') && button('智能体市场').getAttribute('aria-pressed')==='true' && !button('编辑'),'default market')
  await click('我的智能体'); const card=cardFor('B');
  check(['作者 · owner','你已使用 2 次','工单系统','内容整理','ID: kb1'].every(text=>card.innerText.includes(text)),'owner, usage and visible resource names');
  const more=card.querySelector('summary'); more.click(); check(card.innerText.includes('ID: kb4'),'expanded resource group');
  await click('编辑',card)
  check(domainField().value==='' && tagFields().length===0,'legacy profile defaults')
  const domain='😀'.repeat(24), tag='🧰'.repeat(12)
  input(domainField(),domain+'x'); await nextTick(); check(save().disabled,'25 domain code points')
  input(domainField(),domain); await nextTick(); check(!save().disabled,'24 domain code points')
  await click('添加标签',editor()); input(tagFields()[0],'  '); await nextTick(); check(save().disabled,'blank tag')
  input(tagFields()[0],tag+'x'); await nextTick(); check(save().disabled,'13 tag code points')
  input(tagFields()[0],tag); await nextTick(); check(!save().disabled,'12 tag code points')
  for (let i=1;i<5;i++) { await click('添加标签',editor()); input(tagFields()[i],'Tag '+i); await nextTick() }
  check(button('添加标签',editor()).disabled && !save().disabled,'five tag limit')
  tagFields()[4].parentNode.querySelector('button').click(); await nextTick()
  check(tagFields().length===4 && !button('添加标签',editor()).disabled,'remove tag')
  const add=button('添加',editor())
  for (let i=0;i<3;i++) { add.click(); await nextTick() }
  check(add.disabled && rows().length===6 && !rows()[4].value,'five prompt limit plus one KB ID')
  for (let i=0;i<3;i++) { rows()[2].parentNode.lastElementChild.click(); await nextTick() }
  rows()[1].parentNode.querySelector('button').click(); await nextTick(); check(rows()[1].value==='One','reorder')
  const welcome = q('.agent-editor label.field textarea'); input(welcome,'😀'.repeat(201)); await nextTick(); check(save().disabled,'201 code points')
  input(welcome,'😀'.repeat(200)); input(rows()[0],'First'); input(rows()[2],'kb-2'); await nextTick(); check(!save().disabled,'200 code points')
  save().click(); await tick(); const written=writes[0]; check(written.version===2 && written.starterPrompts.join()==='First,One' && written.knowledgeBaseIds[0]==='kb-2','versioned patch')
  check(written.domain===domain && written.tags.join() === [tag,'Tag 1','Tag 2','Tag 3'].join(),'versioned profile patch')
  check(cardFor('B').textContent.includes(domain) && cardFor('B').textContent.includes(tag),'saved card profile')
  check(!editor(),'save returns to list'); await click('编辑',cardFor('B'))
  check(domainField().value===domain && tagFields()[0].value===tag,'saved editor profile')
  check(q('.agent-editor label.field textarea').value==='😀'.repeat(200) && rows().map(el=>el.value).join()==='First,One,kb-2' && q('.hero-card').textContent==='First','saved head')
  const select=q('.version select'); select.value='1'; select.dispatchEvent(new Event('change')); await tick()
  check(!rows().length && !save() && q('.agent-editor label.field textarea').disabled && q('.hero-card').textContent==='First','legacy preview isolated')
  check(domainField().value==='Archive' && domainField().disabled && tagFields()[0].value==='Original' && tagFields()[0].disabled && !button('添加标签',editor()) && !tagFields()[0].parentNode.querySelector('button'),'historical profile read-only')
  state.pendingNew=false; await tick(); check(q('.hero h2').textContent!=='Hello' && q('.hero-card').textContent!=='First','existing session')
  await click('回到当前版本'); conflict=true
  input(q('.agent-editor label.field textarea'),'Local'); await nextTick(); await click('保存为新版本')
  check(writes.length===2 && writes[1].version===3 && q('.agent-editor label.field textarea').value==='Remote' && editor().textContent.includes('已被别处改'),'conflict reload without retry')
  check(domainField().value==='Remote domain' && tagFields()[0].value==='Remote tag','reload remote profile on conflict')
  input(q('.agent-editor label.field textarea'),'Discard'); await click('取消'); check(!editor() && writes.length===2,'cancel without save')
  await click('新建智能体应用'); const modal=q('dialog[open]'); input(modal.querySelector('input'),'Created'); await nextTick(); await click('创建',modal)
  check(created?.name==='Created' && state.agentId==='b' && !q('dialog[open]'),'create without switching chat')
  await click('编辑',cardFor('Created')); await click('删除'); check(dialog.open && !deleted,'confirm before delete')
  cancelDialog(); await tick(); check(!deleted && editor(),'cancel delete'); await click('删除'); confirmDialog(); await tick()
  check(deleted==='new' && !editor() && !cardFor('Created'),'delete returns to list')
  state.agentId=''; state.pendingNew=false; await tick(); await click('开始对话',cardFor('B'))
  check(state.view==='chat' && state.agentId==='b' && state.pendingNew && q('.hero h2').textContent==='Remote','start new chat with selected agent')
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
