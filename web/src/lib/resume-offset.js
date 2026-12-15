/** 只信同一轮、且确实存在于事件流中的历史断点；旧历史或新一轮从头接。 */
export function resumeOffset(run, checkpoint) {
  const seq = checkpoint?.seq
  return checkpoint?.runId === run.runId && Number.isSafeInteger(seq) && seq > 0 && seq <= run.lastSeq ? seq : 0
}
