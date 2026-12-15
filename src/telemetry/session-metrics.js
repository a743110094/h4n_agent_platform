// Aggregate persisted message entries, not SSE deltas, tool results or run ledger defaults.
export function sessionMetrics(entries, models = new Map(), currency = null) {
  const seen = new Set(), calls = new Set(), counts = { total: 0, user: 0, assistant: 0, toolResult: 0, toolCalls: 0 }
  const sums = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  let cost = 0, current = null, requests = 0
  const token = n => Number.isSafeInteger(n) && n >= 0
  for (const { payload } of entries) {
    let e
    try { e = JSON.parse(payload) } catch { return null }
    if (e.type === 'compaction') current = null
    if (e.type !== 'message' || (e.id && seen.has(e.id))) continue
    seen.add(e.id)
    const m = e.message
    if (!m?.role) return null
    counts.total++
    if (['user','assistant','toolResult'].includes(m.role)) counts[m.role]++
    if (m.role !== 'assistant') continue
    for (const part of Array.isArray(m.content) ? m.content : []) if (part.type === 'toolCall' && (!part.id || !calls.has(part.id))) { counts.toolCalls++; calls.add(part.id) }
    requests++
    const u = m.usage || {}, model = models.get(m.model)
    for (const k of Object.keys(sums)) sums[k] = sums[k] !== null && token(u[k]) ? sums[k] + u[k] : null
    const prompt = [u.input,u.cacheRead,u.cacheWrite]
    if (prompt.every(token) && prompt.some(Boolean)) current = { used: prompt.reduce((a,b)=>a+b), window: model?.contextWindow ?? null }
    if (!model || ![model.priceInput, model.priceOutput, model.priceCacheRead].some(Number.isFinite) || !currency || u.cacheWrite !== 0) cost = null
    for (const [k,p] of [['input','priceInput'],['output','priceOutput'],['cacheRead','priceCacheRead']]) {
      if (!token(u[k]) || (u[k] && !Number.isFinite(model?.[p]))) cost = null
      else if (cost !== null && u[k]) cost += u[k] * model[p] / 1e6
    }
  }
  if (!requests) for (const k of Object.keys(sums)) sums[k] = null
  const prompt = [sums.input,sums.cacheRead,sums.cacheWrite], denominator = prompt.every(token) && prompt.reduce((a,b)=>a+b)
  return { counts: entries.length ? counts : null, ...sums, total: Object.values(sums).every(token) ? Object.values(sums).reduce((a,b)=>a+b) : null, cacheHit: denominator ? 100*sums.cacheRead/denominator : null, current, cost: requests ? cost : null, currency }
}
