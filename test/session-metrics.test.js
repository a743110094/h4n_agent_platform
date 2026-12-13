import test from 'node:test'
import assert from 'node:assert/strict'
import { sessionMetrics } from '../src/telemetry/session-metrics.js'
const entry = (id,message) => ({payload:JSON.stringify({type:'message',id,message})})
const a = entry('a',{role:'assistant', model:'a',content:[{type:'toolCall',id:'x'}],usage:{input:1,cacheRead:9,cacheWrite:0,output:3}})
const b = entry('b',{role:'assistant',model:'b',usage:{input:90,cacheRead:0,cacheWrite:0,output:1}})
const models = new Map([['a',{priceInput:2,priceCacheRead:1,priceOutput:3,contextWindow:50}],['b',{priceInput:4,priceOutput:5,contextWindow:200}]])
test('counts entries once, weights cache by volume and prices each model',()=>{
 const m=sessionMetrics([entry('u',{role:'user'}),a,a,entry('r',{role:'toolResult'}),b],models,'CNY')
 assert.deepEqual(m.counts,{total:4,user:1,assistant:2,toolResult:1,toolCalls:1}); assert.equal(m.total,104); assert.equal(m.cacheHit,9); assert.deepEqual(m.current,{used:90,window:200}); assert.ok(Math.abs(m.cost-385/1e6)<1e-12); assert.equal(m.currency,'CNY')
})
test('unknown transcript, usage and price do not become zero',()=>{
 assert.equal(sessionMetrics([]).counts,null); assert.equal(sessionMetrics([a]).cost,null); const m=sessionMetrics([a,entry('z',{role:'assistant',usage:{input:2}})],models,'USD'); assert.equal(m.total,null); assert.equal(m.cost,null); assert.equal(m.cacheHit,null); assert.equal(m.current.used,10)
})
