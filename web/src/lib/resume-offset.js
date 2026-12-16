/** 只信同一轮、且确实存在于事件流中的历史断点；旧历史或新一轮从头接。 */
export function resumeOffset(run, checkpoint) {
  const seq = checkpoint?.seq
  return checkpoint?.runId === run.runId && Number.isSafeInteger(seq) && seq > 0 && seq <= run.lastSeq ? seq : 0
}

/** 先取历史，再查本人名下的精确会话。404 只有活动流或二次读到历史才能恢复。 */
export async function loadSessionRun(api, key, enabled, current, gap = null) {
  let detail, missing
  try {
    detail = await api.getSession(key)
  } catch (error) {
    if (error.status !== 404 || !enabled || !key) throw error
    missing = error
  }
  if (!enabled || !key || !current()) return { detail }

  // 续接服务不可用时仍展示已有历史，不把查询失败当作会话存在。
  const { runs = [] } = await api.runs(key).catch(() => ({}))
  if (!current()) return {}
  const matches = runs.filter((r) => r.sessionKey === key && r.runId)
  const active = matches.filter((r) => r.done === false)
  if (active.length === 1) {
    const run = active[0]
    // 首轮没有历史时，缓冲缺帧也没有可供 resync 的快照，避免循环重载。
    if (missing && run.truncated) throw missing
    const from = resumeOffset(run, detail?.checkpoint)
    if ((run.truncated && !from) || (gap?.runId === run.runId && from <= gap.seq)) return { detail }
    return { detail, run }
  }

  // 历史查询与 runs 之间可能刚好落库并关闭。只重读一次，不重放已结束的流。
  const latest = matches[0]
  if (latest?.done === true && latest.runId !== detail?.checkpoint?.runId) {
    detail = await api.getSession(key)
  }
  if (!detail) throw missing
  return { detail }
}
