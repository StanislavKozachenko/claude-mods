import type { CommandRunInput, On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

// The test's own tool.call hook stands for the engine beneath the mod: a call
// that reaches it was let through.
const RAN = { result: { stdout: 'ran', stderr: '', interrupted: false } } as never

const engine = (on: On) => {
  mock.clock(on, { now: 1_700_000_000_000 })
  on('tool.call', () => RAN)
}

const guard = (args: string, kind: 'composer' | 'peer' = 'composer'): CommandRunInput => ({
  command: 'guard',
  args,
  origin: { kind } as CommandRunInput['origin'],
  presentation: { isFullscreen: false, columns: 120 },
})

test('denies a destructive command with a reason the model can act on', async ($, on) => {
  engine(on)

  const denied = await $.tool.call({ tool: 'Bash', command: 'cd /tmp && rm -rf /' })
  expect(denied.deny).toContain('guard blocked this (rm-rf)')
  expect(denied.deny).toContain('force-deletes / recursively')

  const passed = await $.tool.call({ tool: 'Bash', command: 'rm -rf node_modules' })
  expect(passed.deny).toBeUndefined()
})

test('denies reading and writing secret files', async ($, on) => {
  engine(on)

  expect((await $.tool.call({ tool: 'Read', file_path: '/repo/.env' })).deny).toContain('secret-file')
  expect((await $.tool.call({ tool: 'Write', file_path: '/repo/.env.local', content: 'A=1' })).deny).toContain('secret-file')
  expect(
    (await $.tool.call({ tool: 'Edit', file_path: '/repo/id_rsa', old_string: 'a', new_string: 'b' })).deny,
  ).toContain('secret-file')
  expect((await $.tool.call({ tool: 'Grep', pattern: 'KEY', path: '/repo/.env' } as never)).deny).toContain('secret-file')
  expect((await $.tool.call({ tool: 'Read', file_path: '/repo/.env.example' })).deny).toBeUndefined()
})

test('a command the Monitor tool runs is checked as one of Bash', async ($, on) => {
  engine(on)

  const watch = (command: string) => $.tool.call({ tool: 'Monitor', description: 'log', timeout_ms: 5_000, command })
  expect((await watch('cat .env')).deny).toContain('secret-file')
  expect((await watch('git push --force && gh run watch')).deny).toContain('git-force-push')
  expect((await watch('tail -f app.log')).deny).toBeUndefined()
  // A Monitor on a WebSocket has no command
  expect((await $.tool.call({ tool: 'Monitor', description: 'feed', timeout_ms: 5_000, ws: { url: 'wss://example.com' } })).deny).toBeUndefined()

  expect((await $.command.run(guard(''))).text).toContain('Monitor · secret-file · cat .env')
})

test('honours userConfig', { options: { destructive: false, protectPaths: ['migrations/**'] } }, async ($, on) => {
  engine(on)

  expect((await $.tool.call({ tool: 'Bash', command: 'git reset --hard' })).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'Write', file_path: '/repo/migrations/1.sql', content: '' })).deny).toContain(
    'protected-path',
  )
})

test('/guard lists the rules and the blocks of the session', async ($, on) => {
  engine(on)
  await $.tool.call({ tool: 'Bash', command: 'git push --force' })

  const { text } = await $.command.run(guard(''))
  expect(text).toContain('Active.')
  expect(text).toContain('Blocked this session (1):')
  expect(text).toContain('Bash · git-force-push · git push --force')
})

test('/guard off pauses it for the person, /guard on resumes it', async ($, on) => {
  engine(on)

  expect((await $.command.run(guard('off'))).text).toContain('Paused')
  expect((await $.tool.call({ tool: 'Bash', command: 'git reset --hard' })).deny).toBeUndefined()

  await $.command.run(guard('on'))
  expect((await $.tool.call({ tool: 'Bash', command: 'git reset --hard' })).deny).toContain('git-reset-hard')
})

test('/guard off is refused when it does not come from the person', async ($, on) => {
  engine(on)

  expect((await $.command.run(guard('off', 'peer'))).text).toContain('only accepted from the person')
  expect((await $.tool.call({ tool: 'Bash', command: 'git reset --hard' })).deny).toContain('git-reset-hard')
})

// The kit gives no new conversation, so the test drops the state itself, as Claude Code does on a /clear
test('the status line is drawn again after a /clear', async ($, on) => {
  const clock = mock.clock(on, { now: 1_700_000_000_000 })
  let isCleared = false
  const statuses: (string | undefined)[] = []
  on('ui.status', (_$, e) => {
    statuses.push(e.text)
    return { value: undefined } as never
  })
  on('state.get', (_$, e, next) => (isCleared ? ({ value: { value: undefined, version: 0 } } as never) : next(e)))
  on('session.load', () => {
    isCleared = true
    return { skip: 'no engine' } as never
  })
  await $.command.run(guard('off'))
  expect(statuses).toEqual(['guard: paused'])

  await $.session.load({ messages: [] })
  await clock.advance(1)
  expect(statuses).toEqual(['guard: paused', undefined])
})

test('PowerShell calls get the same rules, in PowerShell syntax', async ($, on) => {
  engine(on)

  const call = (command: string) => $.tool.call({ tool: 'PowerShell', command } as never)
  expect((await call('Remove-Item -Recurse -Force $env:USERPROFILE')).deny).toContain('guard blocked this (rm-rf)')
  expect((await call('Get-Content .env')).deny).toContain('secret-file')
  expect((await call('Remove-Item -Recurse -Force .\dist')).deny).toBeUndefined()

  const { text } = await $.command.run(guard(''))
  expect(text).toContain('PowerShell · rm-rf · Remove-Item -Recurse -Force $env:USERPROFILE')
})

// The state read beneath the mod rejects, so every guard hook fails before it
// judged the call: the call must not reach the engine.
test('a call guard could not check is refused, not run', async ($, on) => {
  let ran = 0
  on('tool.call', () => {
    ran++
    return RAN
  })
  on('state.get', () => ({ deny: 'state is gone' }) as never)

  const call = (args: object) => $.tool.call(args as never)
  for (const args of [
    { tool: 'Bash', command: 'ls' },
    { tool: 'Monitor', description: 'log', timeout_ms: 5_000, command: 'ls' },
    { tool: 'Read', file_path: '/repo/README.md' },
    { tool: 'Edit', file_path: '/repo/README.md', old_string: 'a', new_string: 'b' },
    { tool: 'Write', file_path: '/repo/README.md', content: '' },
    { tool: 'NotebookEdit', notebook_path: '/repo/a.ipynb', new_source: '' },
    { tool: 'Grep', pattern: 'KEY', path: '/repo/src' },
    { tool: 'PowerShell', command: 'Get-ChildItem' },
  ]) {
    expect((await call(args)).deny).toContain('guard could not check this call')
  }
  expect(ran).toBe(0)

  // A tool guard has no rule for never waits on what failed
  expect((await call({ tool: 'Glob', pattern: '*.ts' })).deny).toBeUndefined()
  expect(ran).toBe(1)
})
