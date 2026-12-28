import type { CommandRunInput, On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { UNCHECKED } from '../hooks/rules'

const SECRET = 'ghp_FAKEfake0123456789abcdefghijABCDEFGHIJ'

// The kit has no store beneath session.append, so the test's own hook stands
// for it and records the row as it reached the bottom: what would be stored
// and sent. It relays the row on, as a hook must, and the bottom hook beneath
// it throws, which rejects the call after the row was seen.
const engine = (on: On) => {
  const stored: { door: string; content: unknown }[] = []
  on('session.append', (_$, e, next) => {
    stored.push({ door: e.door, content: e.message.content })
    return next(e)
  })

  return stored
}

const append = ($: Engine, door: string, content: unknown[]) =>
  $.session
    .append({ message: { type: 'user', role: 'user', content }, door, uuid: crypto.randomUUID(), origin: { kind: 'engine' } } as never)
    .catch(() => undefined)

const command = (args: string, kind = 'composer'): CommandRunInput => ({
  command: 'redact',
  args,
  origin: { kind } as CommandRunInput['origin'],
  presentation: { isFullscreen: false, columns: 100 },
})

test('a tool result reaches the bottom with its secret replaced', async ($, on) => {
  const stored = engine(on)
  await append($, 'tool-result', [{ type: 'tool_result', tool_use_id: 't1', content: `GITHUB_TOKEN=${SECRET}` }])
  expect(stored).toEqual([
    { door: 'tool-result', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'GITHUB_TOKEN=[redacted:github-token]' }] },
  ])
})

test('prompts pass untouched unless prompts is on', async ($, on) => {
  const stored = engine(on)
  await append($, 'prompt', [{ type: 'text', text: `use ${SECRET}` }])
  expect(stored.at(-1)?.content).toEqual([{ type: 'text', text: `use ${SECRET}` }])
})

test('prompts: true redacts prompts too', { options: { prompts: true } }, async ($, on) => {
  const stored = engine(on)
  await append($, 'prompt', [{ type: 'text', text: `use ${SECRET}` }])
  expect(stored.at(-1)?.content).toEqual([{ type: 'text', text: 'use [redacted:github-token]' }])
})

test('what a ! command printed is redacted, the command as typed is not', async ($, on) => {
  const stored = engine(on)
  const seen = async (text: string) => {
    await append($, 'command', [{ type: 'text', text }])
    return (stored.at(-1)?.content as { text: string }[])[0]!.text
  }

  expect(await seen('<bash-stdout>DB_PASSWORD=hunter2-is-not-real\nPORT=80</bash-stdout><bash-stderr></bash-stderr>')).toBe(
    '<bash-stdout>DB_PASSWORD=[redacted:secret-value]\nPORT=80</bash-stdout><bash-stderr></bash-stderr>',
  )
  expect(await seen('<bash-stdout></bash-stdout><bash-stderr>DB_PASSWORD=hunter2-is-not-real\n</bash-stderr>')).toBe(
    '<bash-stdout></bash-stdout><bash-stderr>DB_PASSWORD=[redacted:secret-value]\n</bash-stderr>',
  )
  for (const typed of [`<bash-input>export TOKEN=${SECRET}</bash-input>`, `<command-name>/deploy</command-name><command-args>${SECRET}</command-args>`]) {
    expect(await seen(typed)).toBe(typed)
  }

  await $.command.run(command('off'))
  expect(await seen(`<bash-stdout>${SECRET}</bash-stdout><bash-stderr></bash-stderr>`)).toContain(SECRET)
})

test('/redact counts what was hidden; /redact off pauses it for the person only', async ($, on) => {
  const stored = engine(on)
  await append($, 'tool-result', [{ type: 'text', text: `${SECRET} AKIAFAKEFAKE12345678 ${SECRET}` }])
  expect((await $.command.run(command(''))).text).toContain('github-token 2, aws-access-key 1')

  expect((await $.command.run(command('off', 'peer'))).text).toContain('only accepted from the person')
  expect((await $.command.run(command('off'))).text).toContain('Paused')
  await append($, 'tool-result', [{ type: 'text', text: SECRET }])
  expect(stored.at(-1)?.content).toEqual([{ type: 'text', text: SECRET }])

  await $.command.run(command('on'))
  await append($, 'tool-result', [{ type: 'text', text: SECRET }])
  expect(stored.at(-1)?.content).toEqual([{ type: 'text', text: '[redacted:github-token]' }])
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
  await $.command.run(command('off'))
  expect(statuses).toEqual(['redact: paused'])

  await $.session.load({ messages: [] })
  await clock.advance(1)
  expect(statuses).toEqual(['redact: paused', undefined])
})

// The state read beneath the mod is refused, so its hook fails before it has
// read the row: the text must not reach the bottom as it came.
test('a row redact could not check goes on with its text withheld', async ($, on) => {
  const stored = engine(on)
  on('state.get', () => ({ deny: 'state is gone' }) as never)

  await append($, 'tool-result', [
    { type: 'tool_result', tool_use_id: 't1', content: `GITHUB_TOKEN=${SECRET}` },
    { type: 'text', text: SECRET },
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: '' } },
  ])
  const content = stored.at(-1)?.content as { type: string; content?: string; text?: string; tool_use_id?: string }[]
  expect(JSON.stringify(content)).not.toContain(SECRET)
  expect(content[0]).toEqual({ type: 'tool_result', tool_use_id: 't1', content: UNCHECKED })
  expect(content[1]).toEqual({ type: 'text', text: UNCHECKED })
  expect(content[2]?.type).toBe('image')

  await append($, 'command', [{ type: 'text', text: `<bash-stdout>${SECRET}</bash-stdout><bash-stderr></bash-stderr>` }])
  expect(stored.at(-1)?.content).toEqual([{ type: 'text', text: UNCHECKED }])

  // A door redact does not read never waits on what failed
  await append($, 'prompt', [{ type: 'text', text: 'hello' }])
  expect(stored.at(-1)?.content).toEqual([{ type: 'text', text: 'hello' }])
})
