// CHROME_BIN=/path/to/chrome node --test test/agent-starter-ui.test.js
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer as createTcpServer } from 'node:net'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const freePort = () => new Promise((resolve, reject) => {
  const socket = createTcpServer()
  socket.once('error', reject)
  socket.listen(0, '127.0.0.1', () => {
    const { port } = socket.address()
    socket.close(error => error ? reject(error) : resolve(port))
  })
})

const fixture = `
import {createApp,h,nextTick} from 'vue'
import Panel from '/src/modules/panels/components/AgentPanel.vue'
import Agents from '/src/pages/AgentsPage.vue'
import {dialog, confirmDialog, cancelDialog} from '/src/lib/dialog.js'
import Chat from '/src/pages/ChatPage.vue'
import {state,refreshAgents,currentAgent} from '/src/stores/app.js'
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
  const ownerIdentity={id:'owner',displayName:'作者小艾',avatarUrl:''}
  const list=()=>[{...head,author:'owner',authorIdentity:ownerIdentity,usageCount:2,resources:{connectors:['工单系统'],skills:['内容整理'],knowledgeBaseIds:['kb1','kb2','kb3','kb4']}},a,...(created ? [created] : [])]
  state.features.agents=true; state.agents=list(); state.agentId='a'; state.view='agents'
  api.sessionObservability=async()=>({items:[]})
  api.getAgent = async (id,v) => id==='a' ? new Promise(r=>late.push(()=>r({agent:{id,name:'Wrong',welcomeWords:'Wrong'}}))) : {agent:id==='new' ? created : v===1 ? {id,name:'Legacy',domain:'Archive',tags:['Original'],currentVersion:head.currentVersion,version:1} : head}
  api.updateAgent = async (id,patch) => {
    check(id==='b','save target'); writes.push(patch)
    if (conflict) { head={...head,welcomeWords:'Remote',domain:'Remote domain',tags:['Remote tag'],version:4,currentVersion:4}; throw Object.assign(Error('conflict'),{status:409,details:{currentVersion:4}}) }
    head={...head,...patch,currentVersion:patch.version+1,version:patch.version+1}
  }
  let published, marketDown=false; const releases=[], privateReads=[]
  const preset={id:'',name:'通用智能体',author:'平台',authorIdentity:{id:'',displayName:'平台',avatarUrl:''}}
  api.agentMarket=async()=>{if(marketDown) throw Error('offline');return {agents:[preset,...(published?[published]:[])],usageHistoryPartial:true}}
  api.publishAgent=async(id,version)=>{releases.push([id,version]);published={id:'market_'+id,sourceAgentId:id,name:'Public B',currentVersion:version,author:'owner',authorIdentity:ownerIdentity,taskExample:'Market prompt',welcomeDesign:head.welcomeDesign,featured:true,hot:true,isNew:true,isMine:true,usageCount:3}}
  api.unpublishAgent=async id=>{check(id==='b','unpublish target');published=null}
  api.listAgents = async () => ({agents:list()})
  const privateRead=api.getAgent;api.getAgent=async(id,v)=>{privateReads.push(id);return privateRead(id,v)}
  state.booted=true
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
  check(['作者小艾','你已使用 2 次','工单系统','内容整理','ID: kb1'].every(text=>card.innerText.includes(text)),'owner, usage and visible resource names');
  check(card.lastElementChild.tagName==='FOOTER' && q('.overview p').textContent.includes('用户发布'),'footer follows publication controls; overview describes market')
  await click('发布到市场',card);check(dialog.open && dialog.message.includes('v2') && !dialog.message.includes('kb1'),'confirm public snapshot');cancelDialog();await tick();check(!releases.length,'cancel publish')
  await click('发布到市场',card);confirmDialog();await tick();check(releases[0].join()==='b,2','publish exact version')
  await click('智能体市场');const pub=cardFor('Public B');const badgeRow=pub.firstElementChild;const badges=[...badgeRow.children];
  check(badgeRow.getAttribute('aria-label')==='市场标记' && Math.abs(badges.at(-1).getBoundingClientRect().right-badgeRow.getBoundingClientRect().right)<1 && badges.map(b=>b.textContent).join()==='Hot,精选,新上,我的','exact top-right badges');
  check(new Set(badges.map(b=>getComputedStyle(b).getPropertyValue('--tint'))).size===4,'four distinct badge tints');
  check(pub.innerText.includes('你已使用 3 次') && pub.lastElementChild.tagName==='FOOTER' && !pub.innerText.includes('kb1') && !button('编辑',pub),'public footer and no private controls')
  await click('开始对话',pub);check(state.agentId==='market_b' && q('.hero h2').textContent==='Public B' && q('.hero-card').textContent==='Market prompt' && !privateReads.includes('market_b'),'market start from public data')
  await click('我的智能体');await click('开始对话',card)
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
  await click('更新发布版本',cardFor('B')); confirmDialog();await tick();check(releases.at(-1).join()==='b,4','release newer head');await click('下架',cardFor('B'));confirmDialog();await tick();check(!published && button('发布到市场',cardFor('B')),'unpublish')
  marketDown=true;await click('发布到市场',cardFor('B'));confirmDialog();await tick();check(!button('发布到市场',cardFor('B')) && button('重试'),'failed market hides mutation controls');await click('智能体市场');check(!cardFor('通用智能体') && !cardFor('Public B') && !q('[aria-label="市场标记"]'),'no placeholder cards or ranks')
  let resolveOld; api.agentMarket=()=>new Promise(resolve=>resolveOld=resolve);const oldRefresh=refreshAgents();api.agentMarket=async()=>({agents:[preset]});await refreshAgents();resolveOld({agents:[published]});await oldRefresh;await tick();check(cardFor('通用智能体') && !cardFor('Public B'),'late market list ignored')
  state.agentId='market_b'; await tick();check(currentAgent()===null && !privateReads.includes('market_b') && !q('.hero h2').textContent.includes('Public B'),'missing publication never resolves private binding')
  // The designer edits a copy. No prompt is copied from a private legacy field.
  conflict=false; state.agentId='b'
  api.agentMarket=async()=>({agents:[preset,...(published?[published]:[])]})
  await refreshAgents();await click('我的智能体');await click('编辑',cardFor('B'))
  const designer=()=>q('dialog[open][aria-label="欢迎页设计"]')
  const designClick=text=>click(text,designer())
  await click('欢迎页设计',editor())
  check(!designer().querySelector('.item') && !designer().innerText.includes('Remote'),'no implicit publication')
  input(designer().querySelector('input'),'Discarded');await designClick('取消')
  await click('欢迎页设计',editor()); check(designer().querySelector('input').value==='B','discarded edits')
  input(designer().querySelector('input'),'Welcome B')
  // Reproduce a deferred close event from the previous edit after reopening.
  designer().dispatchEvent(new Event('close'));await nextTick()
  check(designer()?.querySelector('input').value==='Welcome B','late close preserves the reopened draft')
  input(designer().querySelector('textarea'),'Select a task')
  const avatar=()=>q('.sheet .welcome-avatar')
  const imageInput=()=>designer().querySelector('input[type=file]')
  await designClick('首字')
  check(avatar().textContent==='W','title initial')
  input(designer().querySelector('input'),'👩‍💻 Help');await nextTick()
  check(avatar().textContent==='👩‍💻','complete grapheme')
  input(designer().querySelector('input'),'Welcome B')
  const upload=async file=>{
    const files=new DataTransfer()
    files.items.add(file)
    imageInput().files=files.files
    imageInput().dispatchEvent(new Event('change'))
    await nextTick()
    check(button('应用设计',designer()).disabled,'wait for thumbnail')
    for(let i=0;i<250 && q('.avatar-mode [aria-busy=true]');i++) await tick()
    check(!q('.avatar-mode [aria-busy=true]'),'thumbnail finished')
  }
  const canvas=document.createElement('canvas')
  canvas.width=240;canvas.height=120
  const ctx=canvas.getContext('2d')
  ctx.fillStyle='white';ctx.fillRect(60,0,120,120)
  const png=new File([await new Promise(r=>canvas.toBlob(r))],'test.png',{type:'image/png'})
  await upload(png)
  const photo=avatar().querySelector('img')
  await photo.decode()
  check(photo.naturalWidth===96 && photo.naturalHeight===96,'square thumbnail')
  ctx.drawImage(photo,0,0)
  check(ctx.getImageData(2,2,1,1).data[3]===255,'centered crop')
  await upload(new File(['<svg/>'],'test.png',{type:'image/png'}))
  check(q('.editor [role=alert]') && avatar().querySelector('img').src===photo.src,'retain avatar on invalid replacement')
  await designClick('首字');await designClick('图片')
  check(avatar().querySelector('img').src===photo.src,'switch back without re-upload')
  await designClick('移除')
  check(avatar().querySelector('svg') && document.activeElement===button('图标',designer()),'remove restores icon and focus')
  await upload(png)
  for(const title of ['我的待办','待办汇总','待办明细']) {
    await designClick('添加卡片')
    check(button('应用设计',designer()).disabled,'cannot apply empty card')
    input(q('.card-fields input'),title); input(q('.card-fields textarea'),'Query '+title)
    await nextTick()
  }
  q('[aria-label="上移第 3 张卡片"]').click();await nextTick()
  await designClick('窄屏')
  const sheet=q('.sheet.narrow')
  check(sheet.querySelectorAll('strong')[1].innerText==='待办明细' && sheet.scrollWidth<=sheet.clientWidth,'narrow preview and order')
  const before=state.draft
  sheet.querySelector('.hero-card').click();await nextTick()
  check(designer().innerText.includes('Query 我的待办') && state.draft===before,'preview only')
  await designClick('应用设计')
  check(!designer() && !head.welcomeDesign && writes.length===2,'apply only changes form')
  await click('保存为新版本')
  check(head.version===5 && head.welcomeDesign.cards.length===3 && q('.hero h2').textContent==='Welcome B','single versioned save')
  check(head.welcomeDesign.avatar.data===photo.src,'save the previewed thumbnail')
  await click('更新发布版本',cardFor('B'))
  check(dialog.message.includes('Query 待办明细') && dialog.message.includes('Select a task'),'review public text')
  confirmDialog();await tick();await click('智能体市场');await click('开始对话',cardFor('Public B'))
  check(q('.hero h2').textContent==='Welcome B' && q('.hero p').textContent==='Select a task','market design')
  check(q('.hero .welcome-avatar img').src===photo.src,'market thumbnail')
  q('.hero-card').click(); await tick()
  check(state.draft==='Query 我的待办' && !state.live && !state.turns.length,'fill actual prompt only')
  await click('我的智能体');await click('编辑',cardFor('B'));await click('欢迎页设计')
  await designClick('恢复默认');await click('保存为新版本')
  check(!head.welcomeDesign && q('.hero h2').textContent==='Welcome B','saved draft cannot alter published design')
  await click('开始对话',cardFor('B')); check(q('.hero h2').textContent==='Remote','private legacy restored')
  document.body.dataset.result='passed'
} catch(error) { document.body.dataset.error=error.stack }
finally { await fetch('/starter-finished', {method:'POST'}) }
`

test('agent editor and new-chat starters respect snapshot, boundaries and stale reads', { skip: !process.env.CHROME_BIN }, async () => {
  const requireWeb = createRequire(new URL('../web/package.json', import.meta.url))
  const { createServer } = await import(pathToFileURL(requireWeb.resolve('vite')).href)
  const profile = await mkdtemp(join(tmpdir(), 'starter-ui-'))
  // --dump-dom waits for page load. Hold it until the real image decoder and
  // all assertions finish instead of racing a virtual clock against browser IO.
  const finished = Promise.withResolvers()
  const port = await freePort()
  const server = await createServer({root:'web',cacheDir:join(profile,'vite-cache'),optimizeDeps:{noDiscovery:true},server:{host:'127.0.0.1',port,strictPort:true,hmr:false},plugins:[{
    name:'starter-fixture',
    resolveId(id) { if (id === '/starter-test.js') return '\0starter-test.js' },
    load(id) { if (id === '\0starter-test.js') return fixture },
    configureServer(s) {
      s.middlewares.use('/starter-pending', async (_req,res) => {
        await finished.promise
        res.writeHead(204).end()
      })
      s.middlewares.use('/starter-finished', (_req,res) => {
        finished.resolve()
        res.writeHead(204).end()
      })
      s.middlewares.use('/starter-fixture', (_req,res) => {
        res.setHeader('Content-Type','text/html')
        res.end('<meta charset="utf-8"><div id="app"></div><img hidden src="/starter-pending"><script type="module" src="/starter-test.js"></script>')
      })
    },
  }]})
  try {
    await server.listen()
    const url = `http://127.0.0.1:${server.httpServer.address().port}/starter-fixture`
    const {stdout} = await promisify(execFile)(process.env.CHROME_BIN,['--headless','--disable-gpu',`--user-data-dir=${profile}`,'--dump-dom',url],{timeout:45000})
    assert.ok(stdout.includes('data-result="passed"'), stdout.match(/data-error="[^"]*/)?.[0] || stdout.slice(0,1000))
  } finally { finished.resolve(); await server.close(); await rm(profile,{recursive:true,force:true}) }
})
