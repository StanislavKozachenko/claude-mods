// Spend risks in a workflow file, read from its text: a mod has no YAML
// parser, so these are heuristics over the lines GitHub's syntax fixes.

export const isWorkflowPath = (path: string) => /(^|[\\/])\.github[\\/]workflows[\\/][^\\/]+\.ya?ml$/i.test(path)

const lines = (text: string) => text.replace(/\r\n/g, '\n').split('\n')
const indentOf = (line: string) => line.length - line.trimStart().length
const stripComment = (line: string) => line.replace(/\s+#.*$/, '')

/** The lines indented under the first line matching `key:`, with that line's indent. */
function blockUnder(all: string[], key: RegExp): { indent: number; body: string[] }[] {
  const blocks: { indent: number; body: string[] }[] = []
  all.forEach((line, i) => {
    if (!key.test(line)) return
    const indent = indentOf(line)
    const body: string[] = []
    for (const next of all.slice(i + 1)) {
      if (next.trim() === '' || next.trim().startsWith('#')) continue
      if (indentOf(next) <= indent) break
      body.push(next)
    }
    blocks.push({ indent, body })
  })
  return blocks
}

/** How many values each matrix key lists, inline (`[a, b]`) or as a block list. */
export function matrixSize(text: string): number {
  let largest = 1
  for (const { body } of blockUnder(lines(text), /^\s*matrix:\s*$/)) {
    let size = 1
    const keyIndent = body.length > 0 ? Math.min(...body.map(indentOf)) : 0
    body.forEach((line, i) => {
      if (indentOf(line) !== keyIndent) return
      const clean = stripComment(line).trim()
      if (/^(include|exclude):/.test(clean)) return
      const inline = clean.match(/^[\w-]+:\s*\[(.*)\]\s*$/)
      if (inline) {
        size *= Math.max(1, inline[1]!.split(',').filter(value => value.trim() !== '').length)
        return
      }
      if (/^[\w-]+:\s*$/.test(clean)) {
        const items = body.slice(i + 1).filter((next, j, rest) => {
          const before = rest.slice(0, j)
          return indentOf(next) > keyIndent && next.trim().startsWith('- ') && before.every(b => indentOf(b) > keyIndent)
        })
        if (items.length > 0) size *= items.length
      }
    })
    largest = Math.max(largest, size)
  }
  return largest
}

const CRON_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

// How many of its `range` values a cron field names: `*`, `5`, `1-5`,
// `MON-FRI`, a step over either (`0-30/10`) and lists of them.
function cronCount(field: string, range: number): number {
  const total = field
    .toLowerCase()
    // A name counts like a number: only how far apart two are matters, and days and months never share a field
    .replace(/[a-z]{3}/g, name => String(Math.max(0, CRON_NAMES.indexOf(name))))
    .split(',')
    .map(part => {
      const step = part.match(/^(\*|\d+-\d+)\/(\d+)$/)
      if (step) {
        const [from, to] = step[1] === '*' ? [0, range - 1] : step[1]!.split('-').map(Number)
        return Math.floor((to! - from!) / Math.max(1, Number(step[2]))) + 1
      }
      if (part === '*') return range
      const span = part.match(/^(\d+)-(\d+)$/)
      return span ? Number(span[2]) - Number(span[1]) + 1 : 1
    })
    .reduce((sum, n) => sum + n, 0)

  return Math.min(range, Math.max(1, total))
}

/** How often a cron expression fires on a day it fires, from its minute and hour fields. */
export function cronRunsPerDay(expression: string): number {
  const [minute = '*', hour = '*'] = expression.trim().split(/\s+/)

  return cronCount(minute, 60) * cronCount(hour, 24)
}

/**
 * The days of a 30-day month a cron expression fires on, from its day of
 * month, month and day of week fields. When both days are given cron fires
 * on either; a month list spreads its months' runs over the year.
 */
export function cronDaysPerMonth(expression: string): number {
  const [, , dayOfMonth = '*', month = '*', dayOfWeek = '*'] = expression.trim().split(/\s+/)
  const byDate = dayOfMonth === '*' ? undefined : Math.min(30, cronCount(dayOfMonth, 31))
  // `0-7` names every day: 7 is Sunday again
  const byWeekday = dayOfWeek === '*' ? undefined : (cronCount(dayOfWeek, 7) * 30) / 7
  const days = byDate === undefined ? (byWeekday ?? 30) : byWeekday === undefined ? byDate : Math.min(30, byDate + byWeekday)

  return (days * cronCount(month, 12)) / 12
}

/**
 * The jobs that run on a runner and how many of them set `timeout-minutes`.
 * Both are read among a job's own keys: a step's `timeout-minutes` limits
 * that step alone, and a job that calls a reusable workflow has neither.
 */
function jobTimeouts(all: string[]): { jobs: number; timeouts: number } {
  let jobs = 0
  let timeouts = 0

  for (const { body } of blockUnder(all, /^jobs:\s*$/)) {
    const jobIndent = body.length > 0 ? Math.min(...body.map(indentOf)) : 0
    const starts = body.flatMap((line, i) => (indentOf(line) === jobIndent ? [i] : []))
    starts.forEach((start, n) => {
      const own = body.slice(start + 1, starts[n + 1])
      const keyIndent = own.length > 0 ? Math.min(...own.map(indentOf)) : 0
      const keys = own.filter(line => indentOf(line) === keyIndent).map(line => line.trim())
      if (!keys.some(key => key.startsWith('runs-on:'))) return
      jobs++
      if (keys.some(key => key.startsWith('timeout-minutes:'))) timeouts++
    })
  }

  return { jobs, timeouts }
}

const unquoted = (value: string) => value.trim().replace(/^(["'])(.*)\1$/, '$2')

/** The workflow names under `workflow_run: workflows:`, inline (`[A, "B"]`) or as a block list. */
function watchedWorkflows(all: string[]): string[] {
  const names: string[] = []

  for (const { body } of blockUnder(all, /^\s*workflow_run:\s*$/)) {
    body.forEach((line, i) => {
      const key = line.match(/^\s*workflows:\s*(.*)$/)
      if (!key) return
      const value = key[1]!.trim()
      if (value.startsWith('[')) {
        names.push(...value.replace(/^\[|\]$/g, '').split(',').map(unquoted))
      } else if (value !== '') {
        names.push(unquoted(value))
      } else {
        for (const next of body.slice(i + 1)) {
          if (indentOf(next) < indentOf(line) || !next.trim().startsWith('- ')) break
          names.push(unquoted(next.trim().slice(2)))
        }
      }
    })
  }

  return names.filter(name => name !== '')
}

/** The spend risks in a workflow, one sentence each, worst first. */
export function lintWorkflow(text: string, options: { isPrivate?: boolean } = {}): string[] {
  const all = lines(text).map(stripComment)
  const warnings: string[] = []
  const has = (pattern: RegExp) => all.some(line => pattern.test(line))

  const { jobs, timeouts } = jobTimeouts(all)
  if (jobs > 0 && timeouts < jobs) {
    warnings.push(
      `${jobs - timeouts} of ${jobs} jobs have no timeout-minutes: a stuck job runs for up to 6 hours (360 minutes) before GitHub stops it. Set timeout-minutes on each job.`,
    )
  }

  const size = matrixSize(text)
  if (size >= 6) warnings.push(`The matrix expands to ${size} jobs per run: each one is billed, rounded up to a whole minute.`)

  const isPrivate = options.isPrivate !== false
  const runners = all.filter(line => /runs-on:|^\s*-?\s*(os|runner|platform):|^\s*-\s+[\w.-]*(macos|windows)/i.test(line)).join(' ').toLowerCase()
  if (isPrivate && runners.includes('macos')) {
    warnings.push('macOS runners cost 10 included minutes per minute in a private repo: keep them to what must run on macOS.')
  }
  if (isPrivate && runners.includes('windows')) {
    warnings.push('Windows runners cost 2 included minutes per minute in a private repo.')
  }

  const onPullRequest = has(/^\s*pull_request(_target)?:/) || has(/^on:.*\bpull_request\b/)
  if (onPullRequest && !has(/^\s*concurrency:/)) {
    warnings.push(
      'Pull request runs are not cancelled by a newer push: add concurrency: { group: ${{ github.workflow }}-${{ github.ref }}, cancel-in-progress: true }.',
    )
  }

  const onPush = has(/^on:\s*\[.*\bpush\b.*\]/) || has(/^on:\s*push\s*$/) || has(/^\s*push:\s*$/)
  const isPushFiltered = blockUnder(all, /^\s*push:\s*$/)[0]?.body.some(line => /branches|tags|paths/.test(line)) ?? false
  if (onPullRequest && onPush && !isPushFiltered) {
    warnings.push('It runs on push to every branch and on pull_request: each push to a PR branch runs it twice. Limit push to the default branch (push: { branches: [main] }).')
  }

  for (const line of all) {
    // YAML takes a schedule without quotes when it starts with a digit: `cron: 0 * * * *`
    const found = line.match(/\bcron:\s*(?:(["'])(.+?)\1|(\d[\w\s*,/-]*))/)
    const expression = (found?.[2] ?? found?.[3])?.trim()
    if (!expression) continue
    const perDay = cronRunsPerDay(expression)
    const days = cronDaysPerMonth(expression)
    const perMonth = Math.round(perDay * days)
    // Hourly every day, or as many runs on fewer days
    if (perMonth < 24 * 30) continue
    const when = days === 30 ? 'a day' : 'on each day it fires'
    warnings.push(`The schedule "${expression}" runs ${perDay} times ${when}, about ${perMonth} runs a month.`)
  }

  const name = all.find(line => /^name:/.test(line))?.replace(/^name:\s*/, '').replace(/^["']|["']$/g, '').trim()
  if (name && watchedWorkflows(all).includes(name)) {
    warnings.push(`It triggers on workflow_run of "${name}", its own name: every run starts another one.`)
  }

  return warnings
}
