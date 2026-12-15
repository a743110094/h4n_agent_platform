// Optional real-browser smoke test (set CHROME_BIN to a Chromium executable).
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
const requireWeb = createRequire(new URL('../web/package.json', import.meta.url))
test('chat observation refreshes, expands runs independently and resets on session switch', { skip: !process.env.CHROME_BIN }, async () => {
  const { createServer } = await import(pathToFileURL(requireWeb.resolve('vite')).href)
  const profile = await mkdtemp(path.join(os.tmpdir(), 'session-ui-'))
  const fixture = `
    import {createApp,h,ref,nextTick} from 'vue';
    import '/src/assets/tokens.css'; import View from '/src/components/SessionObservability.vue'; import {api} from '/src/lib/api.js';
    const key=ref('first'), calls=[]; api.sessionObservability=async k=>({summary:{covered:2,runs:3},runs:(k==='first'?['one','two','three']:['other']).map(runId=>({runId,startedAt:new Date()}))});
    api.runDiagnostics=async id=>(calls.push(id),{events:[],run:{runId:id},usage:null});
    createApp({render:()=>h('header',{style:'position:relative;width:300px;height:40px'},[h(View,{key:key.value,sessionKey:key.value})])}).mount('#app');
    const button=text=>[...document.querySelectorAll('button')].find(b=>b.textContent.includes(text)); const click=async text=>{button(text).click();await nextTick();await nextTick()};
    await click('会话观测'); document.querySelector('[title="刷新"]').click(); await nextTick(); await nextTick(); if(!button('第 3 轮')||!document.body.innerText.includes('2 / 3')) throw Error(); await click('第 1 轮'); await click('第 2 轮'); if(calls.join()!=='one,two'||document.querySelectorAll('.diagnostics').length!==2) throw Error(); const dialog=document.querySelector('#session-observe'); if(Math.abs(dialog.getBoundingClientRect().top-document.querySelector('header').getBoundingClientRect().bottom)>1) throw Error('panel not flush with chat header'); const colors=[]; for(const theme of ['light','dark']) { document.documentElement.dataset.theme=theme; colors.push(getComputedStyle(dialog).backgroundColor); if(dialog.scrollWidth>dialog.clientWidth || getComputedStyle(document.querySelector('.metrics')).gridTemplateColumns.split(' ').length!==2) throw Error(); const header=document.querySelector('.round-toggle'); if(Math.abs(header.getBoundingClientRect().bottom-header.nextElementSibling.getBoundingClientRect().top)>1) throw Error(); } if(colors[0]===colors[1]) throw Error(); key.value='second'; await nextTick(); await click('会话观测'); if(!button('第 1 轮')||button('第 2 轮')||document.querySelector('.diagnostics')) throw Error(); document.body.dataset.result='passed';
  `
  const server = await createServer({ root: 'web', server: { host: '127.0.0.1', port: 0 }, plugins: [{ name: 'fixture', resolveId(id) { if(id==='/observation-test.js') return '\0observation-test.js' }, load(id) { if(id==='\0observation-test.js') return fixture }, configureServer(s) { s.middlewares.use('/observation-fixture', (_req,res)=>{ res.setHeader('Content-Type','text/html'); res.end('<meta charset="utf-8"><div id="app"></div><script type="module" src="/observation-test.js"></script>') }) } }] })
  try {
    await server.listen(); const url = `http://127.0.0.1:${server.httpServer.address().port}/observation-fixture`
    const { stdout } = await promisify(execFile)(process.env.CHROME_BIN,['--headless','--disable-gpu',`--user-data-dir=${profile}`,'--virtual-time-budget=10000','--dump-dom',url],{timeout:30000}); assert.match(stdout, /<body data-result="passed">/)
  } finally { await server.close(); await rm(profile,{recursive:true,force:true}) }
})
