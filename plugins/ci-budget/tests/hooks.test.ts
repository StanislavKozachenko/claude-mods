import type { CommandRunInput, On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

type Answer = { stdout?: unknown; stderr?: string; exitCode?: number }

// The engine beneath the mod: `git` and `gh api` answered from a table by the
// path asked, a store and a clock; everything recorded.
const engine = (on: On, routes: Record<string, Answer>) => {
  const asked: string[] = []
  /** The folder each `git -C` was run from. */
  const from: (string | undefined)[] = []
  on('session.cwd', () => ({ value: '/work/app' }) as never)
  const store = new Map<string, unknown>()
  const clock = mock.clock(on, { now: Date.parse('2026-10-05T12:00:00Z') })
  on('store.get', (_$, e) => ({ value: store.get(e.key) }))
  on('store.set', (_$, e) => {
    store.set(e.key, e.value)
    return { value: undefined }
  })
  on('process.run', (_$, e) => {
    const key = e.argv[0] === 'gh' ? String(e.argv[2]) : e.argv.join(' ')
    asked.push(key)
    if (key.startsWith('git -C')) from.push(e.init?.cwd)
    // The longest route the path starts with: `users/acme` is not `user`
    const route = Object.entries(routes)
      .filter(([prefix]) => key === prefix || key.startsWith(prefix.endsWith('?') ? prefix : `${prefix}?`) || key.startsWith(`${prefix}/`))
      .sort(([a], [b]) => b.length - a.length)[0]?.[1] ?? { exitCode: 1, stderr: 'gh: Not Found (HTTP 404)' }
    const stdout = typeof route.stdout === 'string' ? route.stdout : JSON.stringify(route.stdout ?? {})
    return { value: { exitCode: route.exitCode ?? 0, stdout, stderr: route.stderr ?? '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('tool.call', () => ({ result: { stdout: '', stderr: '', interrupted: false } }) as never)
  const statuses: (string | undefined)[] = []
  on('ui.status', (_$, e) => {
    statuses.push(e.text)
    return { value: undefined } as never
  })

  return { asked, from, statuses, clock }
}

const ORG_REPO = {
  'git remote get-url origin': { stdout: 'git@github.com:acme/backend.git\n' },
  'git rev-parse HEAD': { stdout: 'abc123\n' },
  user: { stdout: { login: 'dev', plan: { name: 'free' } } },
  'users/acme': { stdout: { type: 'Organization' } },
  'repos/acme/backend/actions/cache': { stdout: { active_caches_size_in_bytes: 2_000_000_000 } },
  'repos/acme/backend/actions/artifacts': { stdout: { artifacts: [{ size_in_bytes: 5_000_000 }, { size_in_bytes: 1, expired: true }] } },
  'repos/acme/backend': { stdout: { private: true } },
  'orgs/acme': { stdout: { plan: { name: 'free' } } },
}

const usage = (linuxMinutes: number) => ({
  usageItems: [
    { date: '2026-10-02T00:00:00Z', product: 'actions', sku: 'Actions Linux', quantity: linuxMinutes, unitType: 'Minutes', grossAmount: linuxMinutes * 0.006, netAmount: 0, repositoryName: 'backend' },
  ],
})

const command = (args: string, kind = 'composer'): CommandRunInput => ({
  command: 'ci-budget',
  args,
  origin: { kind } as CommandRunInput['origin'],
  presentation: { isFullscreen: false, columns: 120 },
})

test('an organisation the person bills for: exact minutes, quota share, no-budget warning', async ($, on) => {
  engine(on, {
    ...ORG_REPO,
    'organizations/acme/settings/billing/usage': { stdout: usage(1_700) },
    'organizations/acme/settings/billing/budgets': { stdout: { budgets: [] } },
  })
  const { text = '' } = await $.command.run(command('refresh'))

  expect(text).toContain('acme (organisation) · 2026-10 · from GitHub billing')
  expect(text).toContain('Actions: 1700 minutes of 2000 included (85%)')
  expect(text).toContain('No GitHub budget for Actions')
  expect(text).toContain('acme/backend (private): 1700 of those minutes')
  expect(text).toContain('cache 2.0 GB of 10 GB, artifacts 5 MB')
})

test('an organisation the person cannot bill for: an estimate from the repo jobs, and how to get billing', async ($, on) => {
  const { asked } = engine(on, {
    ...ORG_REPO,
    'organizations/acme/settings/billing/usage': { exitCode: 1, stderr: 'gh: Not Found (HTTP 404)\ngh: This API operation needs the "admin:org" scope.' },
    'repos/acme/backend/actions/runs?': { stdout: { workflow_runs: [{ id: 7 }, { id: 8 }] } },
    'repos/acme/backend/actions/runs/7/jobs': {
      stdout: { jobs: [{ id: 1, name: 'test', labels: ['ubuntu-latest'], status: 'completed', started_at: '2026-10-03T10:00:00Z', completed_at: '2026-10-03T10:04:30Z' }] },
    },
    'repos/acme/backend/actions/runs/8/jobs': {
      stdout: { jobs: [{ id: 2, name: 'ios', labels: ['macos-14'], status: 'completed', started_at: '2026-10-03T11:00:00Z', completed_at: '2026-10-03T11:02:00Z' }] },
    },
  })
  const { text = '' } = await $.command.run(command('refresh'))

  expect(text).toContain("acme (organisation) · 2026-10 · estimated from this repo's jobs")
  // 5 Linux minutes + 2 macOS minutes × 10
  expect(text).toContain('~25 quota minutes in acme/backend this month')
  expect(text).toContain('owners and billing managers')
  expect(asked.filter(path => path.endsWith('/jobs?filter=all&per_page=100'))).toHaveLength(2)

  // Finished runs are read once: a refresh asks only for the run list again
  await $.command.run(command('refresh'))
  expect(asked.filter(path => path.endsWith('/jobs?filter=all&per_page=100'))).toHaveLength(2)
})

test('gh workflow run is denied at blockAt, and /ci-budget off from the person lets it through', async ($, on) => {
  engine(on, {
    ...ORG_REPO,
    'organizations/acme/settings/billing/usage': { stdout: usage(2_100) },
    'organizations/acme/settings/billing/budgets': { stdout: { budgets: [{ budget_product_sku: 'actions', budget_amount: 0, prevent_further_usage: true }] } },
  })
  await $.command.run(command('refresh'))

  const denied = await $.tool.call({ tool: 'Bash', command: 'gh workflow run deploy.yml' })
  expect(denied.deny).toContain('used 105% of its included Actions minutes')

  expect((await $.command.run(command('off', 'peer'))).text).toContain('only accepted from the person')
  await $.command.run(command('off'))
  expect((await $.tool.call({ tool: 'Bash', command: 'gh workflow run deploy.yml' })).deny).toBeUndefined()
})

test('a /clear, which drops the state of the session, keeps the block and ends its pause', async ($, on) => {
  const { statuses, clock } = engine(on, {
    ...ORG_REPO,
    'organizations/acme/settings/billing/usage': { stdout: usage(2_100) },
    'organizations/acme/settings/billing/budgets': { stdout: { budgets: [] } },
  })
  // The kit gives no new conversation, so the test holds the state and drops it itself
  const held = new Map<string, { value: unknown; version: number }>()
  on('state.get', (_$, e) => ({ value: held.get(e.key) ?? { value: undefined, version: 0 } }) as never)
  on('state.set', (_$, e) => {
    const version = (held.get(e.key)?.version ?? 0) + 1
    held.set(e.key, { value: e.value, version })
    return { value: { isSet: true, version } } as never
  })
  on('session.load', () => {
    held.clear()
    return { skip: 'no engine' } as never
  })
  await $.command.run(command('refresh'))
  await $.command.run(command('off'))
  expect(statuses.at(-1)).toBe('Actions 105% · acme · block paused')

  await $.session.load({ messages: [] })
  await clock.advance(1)
  expect(statuses.at(-1)).toBe('Actions 105% · acme')
  expect((await $.tool.call({ tool: 'Bash', command: 'gh workflow run deploy.yml' })).deny).toContain('ci-budget blocked this')
})

test('a command that only mentions gh workflow run is not denied', async ($, on) => {
  engine(on, {
    ...ORG_REPO,
    'organizations/acme/settings/billing/usage': { stdout: usage(2_100) },
    'organizations/acme/settings/billing/budgets': { stdout: { budgets: [] } },
  })
  await $.command.run(command('refresh'))

  for (const mention of ['git commit -m "docs: when to use gh workflow run"', "echo 'gh workflow run deploy.yml'"]) {
    expect((await $.tool.call({ tool: 'Bash', command: mention })).deny).toBeUndefined()
  }
  expect((await $.tool.call({ tool: 'Bash', command: 'git pull && gh workflow run deploy.yml' })).deny).toContain('ci-budget blocked this')
  const api = 'gh api -X POST repos/acme/backend/actions/workflows/deploy.yml/dispatches -f ref=main'
  expect((await $.tool.call({ tool: 'Bash', command: api })).deny).toContain('ci-budget blocked this')
  expect((await $.tool.call({ tool: 'Bash', command: 'gh api repos/acme/backend/actions/workflows/deploy.yml/runs' })).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'Bash', command: 'gh run rerun 7 --failed' })).deny).toBeUndefined()
  // The Monitor tool runs a shell command too
  const watch = (command: string) => $.tool.call({ tool: 'Monitor', description: 'CI', timeout_ms: 5_000, command })
  expect((await watch('gh workflow run deploy.yml && gh run watch')).deny).toContain('ci-budget blocked this')
  expect((await watch(`${api} && gh run watch`)).deny).toContain('ci-budget blocked this')
  expect((await watch('gh run watch 7')).deny).toBeUndefined()
})

test('a workflow written with spend risks comes back with them for the model', async ($, on) => {
  engine(on, { ...ORG_REPO, 'organizations/acme/settings/billing/usage': { stdout: usage(10) } })
  await $.command.run(command('refresh'))

  const ran = await $.tool.call({
    tool: 'Write',
    file_path: '/repo/.github/workflows/ci.yml',
    content: 'name: CI\non: [push, pull_request]\njobs:\n  test:\n    runs-on: macos-latest\n    steps:\n      - run: make\n',
  })
  const note = (ran.context ?? []).join('\n')
  expect(note).toContain('ci-budget found spend risks in ci.yml')
  expect(note).toContain('no timeout-minutes')
  expect(note).toContain('macOS runners cost 10')

  const other = await $.tool.call({ tool: 'Write', file_path: '/repo/src/index.ts', content: 'runs-on: macos-latest' })
  expect(other.context).toBeUndefined()
})

test('without a gh login everything says how to log in', async ($, on) => {
  engine(on, { user: { exitCode: 1, stderr: 'To get started with GitHub CLI, please run:  gh auth login' } })
  const { text = '' } = await $.command.run(command('refresh'))
  expect(text).toContain('no usage data')
  expect(text).toContain('gh auth login')
})

const BILLED = {
  ...ORG_REPO,
  'organizations/acme/settings/billing/usage': { stdout: usage(500) },
  'organizations/acme/settings/billing/budgets': { stdout: { budgets: [] } },
}

test('the report points to notify when it is not installed', async ($, on) => {
  engine(on, BILLED)
  on('command.list', () => ({ value: [{ name: 'ci-budget', description: '', source: 'plugin' }] }) as never)
  const { text = '' } = await $.command.run(command('refresh'))
  expect(text).toContain('install the notify mod: /plugin install notify@claude-mods')
})

test('and says nothing about it when notify is installed', async ($, on) => {
  engine(on, BILLED)
  on('command.list', () => ({ value: [{ name: 'notify', description: '', source: 'plugin' }] }) as never)
  const { text = '' } = await $.command.run(command('refresh'))
  expect(text).not.toContain('notify mod')
})

test('the status line stays quiet below statusFrom', async ($, on) => {
  const { statuses } = engine(on, { ...BILLED, 'organizations/acme/settings/billing/usage': { stdout: usage(400) } })
  await $.command.run(command('refresh'))
  expect(statuses.at(-1)).toBeUndefined()
})

test('and shows the share from it', async ($, on) => {
  const { statuses } = engine(on, { ...BILLED, 'organizations/acme/settings/billing/usage': { stdout: usage(1_200) } })
  await $.command.run(command('refresh'))
  expect(statuses.at(-1)).toBe('Actions 60% · acme')
})

test('statusFrom: 0 always shows it', { options: { statusFrom: 0 } }, async ($, on) => {
  const { statuses } = engine(on, { ...BILLED, 'organizations/acme/settings/billing/usage': { stdout: usage(40) } })
  await $.command.run(command('refresh'))
  expect(statuses.at(-1)).toBe('Actions 2% · acme')
})

test('an estimate stays out of the status line', async ($, on) => {
  const { statuses } = engine(on, {
    ...ORG_REPO,
    'organizations/acme/settings/billing/usage': { exitCode: 1, stderr: 'gh: Not Found (HTTP 404)' },
    'repos/acme/backend/actions/runs?': { stdout: { workflow_runs: [] } },
  })
  await $.command.run(command('refresh'))
  expect(statuses.at(-1)).toBeUndefined()
})

test('watched runs show below statusFrom', async ($, on) => {
  const { statuses, clock } = engine(on, {
    ...BILLED,
    'organizations/acme/settings/billing/usage': { stdout: usage(100) },
    'repos/acme/backend/actions/runs?': {
      stdout: { workflow_runs: [{ id: 9, name: 'CI', status: 'in_progress', conclusion: null, html_url: '' }] },
    },
    'repos/acme/backend/actions/runs/9/jobs': { stdout: { jobs: [] } },
  })
  await $.command.run(command('refresh'))
  await $.tool.call({ tool: 'Bash', command: 'git push' })
  await clock.advance(15_000)
  expect(statuses.at(-1)).toBe('CI 1 running')
})

test('gh run rerun is followed by the id of its run, or of the run of its job', async ($, on) => {
  const run = (id: number, startedAt: string) => ({
    stdout: { id, name: 'CI', status: 'in_progress', conclusion: null, html_url: '', run_started_at: startedAt },
  })
  const { asked, statuses, clock } = engine(on, {
    ...BILLED,
    'organizations/acme/settings/billing/usage': { stdout: usage(100) },
    'repos/acme/backend/actions/runs/7': run(7, '2100-01-01T00:00:00Z'),
    // Still the attempt before
    'repos/acme/backend/actions/runs/8': run(8, '2020-01-01T00:00:00Z'),
    'repos/acme/backend/actions/runs/7/jobs': { stdout: { jobs: [] } },
    'repos/acme/backend/actions/jobs/12': { stdout: { run_id: 7 } },
  })
  await $.command.run(command('refresh'))
  const polled = async (line: string, tool: 'Bash' | 'Monitor' = 'Bash') => {
    asked.length = 0
    statuses.length = 0
    await $.tool.call((tool === 'Bash' ? { tool, command: line } : { tool, command: line, description: 'CI', timeout_ms: 5_000 }) as never)
    await clock.advance(15_000)
    return [asked.filter(path => /\/actions\/runs\/\d+$/.test(path)), statuses.at(-1)]
  }

  expect(await polled('gh run rerun 7 --failed')).toEqual([['repos/acme/backend/actions/runs/7'], 'CI 1 running'])
  expect(await polled('gh run rerun --job 12')).toEqual([['repos/acme/backend/actions/runs/7'], 'CI 1 running'])
  expect(await polled('gh run rerun 7 && gh run watch 7', 'Monitor')).toEqual([['repos/acme/backend/actions/runs/7'], 'CI 1 running'])
  expect(await polled('gh run rerun 7; gh run rerun 8')).toEqual([
    ['repos/acme/backend/actions/runs/7', 'repos/acme/backend/actions/runs/8'],
    'CI 1 running',
  ])
})

test('a watch that a newer one replaced neither polls again nor stops the newer one', async ($, on) => {
  const run = (id: number, status: string, conclusion: string | null) => ({ id, name: 'CI', status, conclusion, html_url: '' })
  const dispatched = { stdout: { workflow_runs: [run(9, 'in_progress', null)] } }
  const { asked, statuses, clock } = engine(on, {
    ...BILLED,
    'organizations/acme/settings/billing/usage': { stdout: usage(100) },
    // `git push --tags`: the commit's runs were over before
    'repos/acme/backend/actions/runs?head_sha=abc123&per_page=30': { stdout: { workflow_runs: [run(8, 'completed', 'success')] } },
    'repos/acme/backend/actions/runs?': dispatched,
    'repos/acme/backend/actions/runs/9/jobs': { stdout: { jobs: [] } },
  })
  await $.command.run(command('refresh'))
  await $.tool.call({ tool: 'Bash', command: 'git push --tags' })
  await clock.advance(10_000)
  await $.tool.call({ tool: 'Bash', command: 'gh workflow run release.yml' })
  await clock.advance(20_000)
  expect(statuses.at(-1)).toBe('CI 1 running')

  dispatched.stdout.workflow_runs = [run(9, 'completed', 'failure')]
  await clock.advance(60_000)
  expect(statuses.at(-1)).toBe('CI ✗ 1 failed')
  expect(asked.filter(path => path.includes('head_sha='))).toEqual([])
})

test('a watch gives up when GitHub keeps refusing to list the runs', async ($, on) => {
  const { asked, clock } = engine(on, {
    ...BILLED,
    'organizations/acme/settings/billing/usage': { stdout: usage(100) },
    'repos/acme/backend/actions/runs?': { exitCode: 1, stderr: 'gh: Not Found (HTTP 404)' },
  })
  await $.command.run(command('refresh'))
  await $.tool.call({ tool: 'Bash', command: 'git push' })
  const polls = async (minutes: number) => {
    asked.length = 0
    for (let i = 0; i < minutes; i++) await clock.advance(60_000)
    return asked.filter(path => path.includes('/actions/runs?')).length
  }

  expect(await polls(4)).toBeGreaterThan(2)
  await polls(4)
  expect(await polls(5)).toBe(0)
})

test('a dry-run push and a commit message that mentions a push start no watch', async ($, on) => {
  const { asked, statuses, clock } = engine(on, {
    ...BILLED,
    'organizations/acme/settings/billing/usage': { stdout: usage(100) },
    'repos/acme/backend/actions/runs?': {
      stdout: { workflow_runs: [{ id: 9, name: 'CI', status: 'in_progress', conclusion: null, html_url: '' }] },
    },
    'repos/acme/backend/actions/runs/9/jobs': { stdout: { jobs: [] } },
  })
  await $.command.run(command('refresh'))
  await $.tool.call({ tool: 'Bash', command: 'git push --dry-run' })
  await $.tool.call({ tool: 'Bash', command: 'git commit -m "ci: watch runs after git push"' })
  await clock.advance(15_000)
  expect(asked.filter(path => path.includes('/actions/runs?'))).toEqual([])
  expect(statuses.at(-1)).toBeUndefined()
})

test('a session that runs into the next month warns again there', async ($, on) => {
  const billing = { stdout: usage(1_700) }
  const { clock } = engine(on, { ...BILLED, 'organizations/acme/settings/billing/usage': billing })
  const toasts: string[] = []
  on('ui.toast', (_$, e) => {
    toasts.push(e.text)
    return { value: undefined } as never
  })

  await $.command.run(command('refresh'))
  expect(toasts).toEqual(['ci-budget: acme has used 85% of its included Actions minutes this month'])
  await $.command.run(command('refresh'))
  expect(toasts).toHaveLength(1)

  // November: the count starts over, and reaches the level again
  await clock.advance(31 * 24 * 60 * 60_000)
  const november = (minutes: number) => ({ usageItems: usage(minutes).usageItems.map(item => ({ ...item, date: '2026-11-03T00:00:00Z' })) })
  billing.stdout = november(200)
  expect((await $.command.run(command('refresh'))).text).toContain('2026-11')
  expect(toasts).toHaveLength(1)
  billing.stdout = november(1_800)
  await $.command.run(command('refresh'))
  expect(toasts.at(-1)).toBe('ci-budget: acme has used 90% of its included Actions minutes this month')
  expect(toasts).toHaveLength(2)
})

test('a push from another folder watches that folder\'s repo and commit', async ($, on) => {
  const { asked, clock } = engine(on, {
    ...BILLED,
    'git -C ../site rev-parse HEAD': { stdout: 'def456\n' },
    'git -C ../site remote get-url origin': { stdout: 'https://github.com/acme/site.git\n' },
    'repos/acme/site/actions/runs?': { stdout: { workflow_runs: [] } },
  })
  await $.command.run(command('refresh'))
  await $.tool.call({ tool: 'Bash', command: 'git -C ../site push origin main' })
  await clock.advance(15_000)

  expect(asked.filter(path => path.includes('/actions/runs?'))).toEqual(['repos/acme/site/actions/runs?head_sha=def456&per_page=30'])
})

test('and starts no watch when that folder has no GitHub remote', async ($, on) => {
  const { asked, clock } = engine(on, {
    ...BILLED,
    'git -C ../notes rev-parse HEAD': { stdout: 'fff000\n' },
    'git -C ../notes remote get-url origin': { stdout: 'git@gitlab.com:me/notes.git\n' },
  })
  await $.command.run(command('refresh'))
  await $.tool.call({ tool: 'Bash', command: 'git -C ../notes push' })
  await clock.advance(15_000)

  expect(asked.filter(path => path.includes('/actions/runs?'))).toEqual([])
})

test('a push or a dispatch after a cd watches the repo it went to', async ($, on) => {
  const { asked, from, clock } = engine(on, {
    ...BILLED,
    'git -C ../site rev-parse HEAD': { stdout: 'def456\n' },
    'git -C ../site remote get-url origin': { stdout: 'https://github.com/acme/site.git\n' },
    'git -C /home/me/site rev-parse HEAD': { stdout: 'aaa111\n' },
    'git -C /home/me/site remote get-url origin': { stdout: 'https://github.com/me/site.git\n' },
    'repos/acme/site/actions/runs?': { stdout: { workflow_runs: [] } },
    'repos/me/site/actions/runs?': { stdout: { workflow_runs: [] } },
  })
  mock.env(on, { HOME: '/home/me' })
  await $.command.run(command('refresh'))
  const watched = () => asked.filter(path => path.includes('/actions/runs?'))

  await $.tool.call({ tool: 'Bash', command: 'cd ../site && git push' })
  await clock.advance(15_000)
  expect(watched()).toEqual(['repos/acme/site/actions/runs?head_sha=def456&per_page=30'])
  // Not from where the cd left the session
  expect(from).toEqual(['/work/app', '/work/app'])

  await $.tool.call({ tool: 'Bash', command: 'cd ~/site && git push' })
  await clock.advance(15_000)
  expect(watched().at(-1)).toBe('repos/me/site/actions/runs?head_sha=aaa111&per_page=30')

  await $.tool.call({ tool: 'Bash', command: 'cd ../site && gh workflow run ci.yml' })
  await clock.advance(15_000)
  expect(watched().at(-1)).toContain('repos/acme/site/actions/runs?event=workflow_dispatch')
})

test('a dispatch with -R watches the repo it names', async ($, on) => {
  const { asked, clock } = engine(on, { ...BILLED, 'repos/me/site/actions/runs?': { stdout: { workflow_runs: [] } } })
  await $.command.run(command('refresh'))
  await $.tool.call({ tool: 'Bash', command: 'gh workflow run ci.yml -R me/site' })
  await clock.advance(15_000)

  const watched = asked.filter(path => path.includes('/actions/runs?'))
  expect(watched).toHaveLength(1)
  expect(watched[0]).toContain('repos/me/site/actions/runs?event=workflow_dispatch')
})

test("a dispatch another owner pays for is not blocked by this repo's owner", async ($, on) => {
  engine(on, {
    ...BILLED,
    'organizations/acme/settings/billing/usage': { stdout: usage(2_100) },
    'git -C ../mine remote get-url origin': { stdout: 'https://github.com/me/mine.git\n' },
    'git -C ../api remote get-url origin': { stdout: 'https://github.com/Acme/api.git\n' },
  })
  await $.command.run(command('refresh'))
  const run = async (line: string) => (await $.tool.call({ tool: 'Bash', command: line })).deny

  expect(await run('gh workflow run ci.yml -R me/site')).toBeUndefined()
  expect(await run('cd ../mine && gh workflow run ci.yml')).toBeUndefined()
  for (const line of [
    'gh workflow run ci.yml',
    'gh workflow run ci.yml -R acme/site',
    'cd ../api && gh workflow run ci.yml',
    // Not known: taken for the session's
    'cd ../gone && gh workflow run ci.yml',
    'gh workflow run ci.yml -R "$REPO"',
    'gh workflow run ci.yml -R me/site && gh workflow run ci.yml',
  ]) {
    expect([line, await run(line)]).toEqual([line, expect.stringContaining('acme has used 105%')])
  }
})

test("a push to another owner's repo says nothing of this owner's minutes", { options: { watch: false } }, async ($, on) => {
  engine(on, {
    ...BILLED,
    'organizations/acme/settings/billing/usage': { stdout: usage(1_800) },
    'git -C ../mine remote get-url origin': { stdout: 'https://github.com/me/mine.git\n' },
  })
  await $.command.run(command('refresh'))

  expect((await $.tool.call({ tool: 'Bash', command: 'git -C ../mine push' })).context ?? []).toEqual([])
  expect((await $.tool.call({ tool: 'Bash', command: 'git push' })).context?.join()).toContain('acme has used 90%')
})
