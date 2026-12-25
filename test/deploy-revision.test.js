import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../scripts/deploy.sh', import.meta.url), 'utf8').replaceAll('\r\n', '\n')
const bash = args => spawnSync('bash', ['--noprofile', '--norc', ...args], { encoding: 'utf8' })
const skip = process.platform === 'win32' && bash(['--version']).status !== 0

test('deployment checks the actual agent revision and propagates every failure', { skip }, () => {
  const fn = source.match(/^build_and_up\(\) \{[\s\S]*?^\}/m)[0]
  assert.ok(source.includes('if build_and_up "$TARGET"; then'))
  assert.ok(source.includes('if build_and_up "$PREVIOUS"; then'))
  assert.ok(source.includes('[ "$(running_revision)" = "$TARGET" ]'))
  const script = `set -Eeuo pipefail
dc() {
  echo "$1"
  if [ "$1" = build ]; then [ "$3" = "AGENTPOD_REVISION=current" ] || return 2; fi
  [ "$1" != "$failure" ]
}
health_ok() { echo health; [ "$failure" != health ]; }
running_revision() { if [ "$failure" = stale ]; then echo old; else echo current; fi; }
log() { :; }
${fn}
if build_and_up current; then echo success; else echo failed; fi`
  for (const [failure, expected] of [
    ['build', 'build failed'], ['up', 'build up failed'], ['health', 'build up health failed'],
    ['stale', 'build up health failed'], ['none', 'build up health success'],
  ]) {
    const result = bash(['-c', 'failure=' + failure + '\n' + script])
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout.trim().split(/\s+/).join(' '), expected)
  }
})
