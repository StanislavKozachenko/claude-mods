import { describe, expect, test } from 'claude-code/testing'

import { cronDaysPerMonth, cronRunsPerDay, isWorkflowPath, lintWorkflow, matrixSize } from '../hooks/lint'

const CAREFUL = `name: CI
on:
  push:
    branches: [main]
  pull_request:
concurrency:
  group: \${{ github.workflow }}-\${{ github.ref }}
  cancel-in-progress: true
jobs:
  test:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v4
`

const CARELESS = `name: Build
on: [push, pull_request]
jobs:
  build:
    runs-on: \${{ matrix.os }}
    strategy:
      matrix:
        os: [ubuntu-latest, macos-latest, windows-latest]
        node:
          - 18
          - 20
          - 22
    steps:
      - run: npm test
  lint:
    runs-on: ubuntu-latest
    steps:
      - run: npm run lint
`

describe('lintWorkflow', () => {
  test('a careful workflow has nothing to say', async () => {
    expect(lintWorkflow(CAREFUL)).toEqual([])
  })

  test('a careless one: timeouts, matrix, runners, cancellation, duplicate runs', async () => {
    const warnings = lintWorkflow(CARELESS, { isPrivate: true })
    expect(warnings.some(w => w.startsWith('2 of 2 jobs have no timeout-minutes'))).toBe(true)
    expect(warnings.some(w => w.includes('expands to 9 jobs'))).toBe(true)
    expect(warnings.some(w => w.startsWith('macOS runners cost 10'))).toBe(true)
    expect(warnings.some(w => w.startsWith('Windows runners cost 2'))).toBe(true)
    expect(warnings.some(w => w.startsWith('Pull request runs are not cancelled'))).toBe(true)
    expect(warnings.some(w => w.includes('runs it twice'))).toBe(true)
  })

  test('a timeout on a step does not stand in for the job that has none', async () => {
    const stepOnly = `name: CI
on:
  push:
    branches: [main]
jobs:
  test:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - run: npm test
  e2e:
    runs-on: ubuntu-latest
    steps:
      - run: npm run e2e
        timeout-minutes: 20
      - name: Upload
        timeout-minutes: 5
        run: npm run upload
`
    expect(lintWorkflow(stepOnly).map(w => w.split(':')[0])).toEqual(['1 of 2 jobs have no timeout-minutes'])
    expect(lintWorkflow(stepOnly.replace('    steps:\n      - run: npm run e2e', '    timeout-minutes: 30\n    steps:\n      - run: npm run e2e'))).toEqual([])
  })

  test('a job that calls a reusable workflow is not asked for a timeout', async () => {
    const calling = `name: CI
on:
  push:
    branches: [main]
jobs:
  shared:
    uses: acme/workflows/.github/workflows/test.yml@v1
    with:
      timeout-minutes: 5
  # the only job on a runner
  build:
    runs-on: ubuntu-latest

    timeout-minutes: 10
    steps:
      - run: make
`
    expect(lintWorkflow(calling)).toEqual([])
    expect(lintWorkflow(calling.replace('    timeout-minutes: 10\n', '')).map(w => w.split(':')[0])).toEqual(['1 of 1 jobs have no timeout-minutes'])
  })

  test('runner costs are not raised for a public repo', async () => {
    expect(lintWorkflow(CARELESS, { isPrivate: false }).some(w => w.includes('runners cost'))).toBe(false)
  })

  test('frequent schedules and self-triggering workflow_run', async () => {
    const scheduled = `name: Poll\non:\n  schedule:\n    - cron: '*/5 * * * *'\njobs:\n  poll:\n    runs-on: ubuntu-latest\n    timeout-minutes: 2\n`
    expect(lintWorkflow(scheduled)).toEqual(['The schedule "*/5 * * * *" runs 288 times a day, about 8640 runs a month.'])

    // Every 5 minutes on weekdays only: 288 a day on 5 days of 7
    expect(lintWorkflow(scheduled.replace('*/5 * * * *', '*/5 * * * 1-5'))).toEqual([
      'The schedule "*/5 * * * 1-5" runs 288 times on each day it fires, about 6171 runs a month.',
    ])
    // Hourly, but on Sundays or on the 1st alone: no more runs than a few a day
    for (const rare of ['0 * * * 0', '0 * * * SUN', '0 * 1 * *', '*/30 * * 1,7 *']) {
      expect([rare, lintWorkflow(scheduled.replace('*/5 * * * *', rare))]).toEqual([rare, []])
    }

    // YAML reads a schedule that starts with a digit without quotes, and one in double quotes
    for (const spelled of ['0 * * * *', '"0 * * * *"', "'0 * * * *'  # hourly", '0 * * * *   # hourly', "'0 * * * *'   "]) {
      expect([spelled, lintWorkflow(scheduled.replace("'*/5 * * * *'", spelled))]).toEqual([
        spelled,
        ['The schedule "0 * * * *" runs 24 times a day, about 720 runs a month.'],
      ])
    }
    expect(lintWorkflow(scheduled.replace("'*/5 * * * *'", '0 3 * * *'))).toEqual([])
    expect(lintWorkflow(scheduled.replace("    - cron: '*/5 * * * *'", "    [{ cron: '*/5 * * * *' }]"))).toHaveLength(1)

    const looping = `name: Deploy\non:\n  workflow_run:\n    workflows: [Deploy]\n    types: [completed]\njobs:\n  go:\n    runs-on: ubuntu-latest\n    timeout-minutes: 5\n`
    expect(lintWorkflow(looping)).toEqual(['It triggers on workflow_run of "Deploy", its own name: every run starts another one.'])
  })
})

describe('workflow_run', () => {
  const watching = (name: string, on: string) => `name: ${name}\non:\n  workflow_run:\n${on}\n    types: [completed]\n    branches: [main]\njobs:\n  go:\n    runs-on: ubuntu-latest\n    timeout-minutes: 5\n`
  const LOOP = (name: string) => [`It triggers on workflow_run of "${name}", its own name: every run starts another one.`]

  test('its own name in the list, however the list is written', async () => {
    expect(lintWorkflow(watching('Deploy', '    workflows: [Build, "Deploy"]'))).toEqual(LOOP('Deploy'))
    expect(lintWorkflow(watching('Deploy', "    workflows:\n      - Build\n      - 'Deploy'"))).toEqual(LOOP('Deploy'))
    expect(lintWorkflow(watching('Deploy', '    workflows:\n    - Deploy'))).toEqual(LOOP('Deploy'))
    expect(lintWorkflow(watching('"Deploy site"', '    workflows: ["Deploy site"]'))).toEqual(LOOP('Deploy site'))
  })

  test('another workflow whose name contains its own is not a loop', async () => {
    expect(lintWorkflow(watching('Deploy', '    workflows: [Build and Deploy Preview]'))).toEqual([])
    expect(lintWorkflow(watching('CI', '    workflows: ["CI Build"]'))).toEqual([])
    expect(lintWorkflow(watching('Deploy', '    workflows:\n      - Pre-Deploy\n      - Deploy docs'))).toEqual([])
  })

  test('nor is a workflow named like a branch or an activity type', async () => {
    expect(lintWorkflow(watching('main', '    workflows: [Build]'))).toEqual([])
    expect(lintWorkflow(watching('completed', '    workflows: [Build]'))).toEqual([])
  })
})

describe('helpers', () => {
  test('cronRunsPerDay', async () => {
    expect(cronRunsPerDay('0 3 * * *')).toBe(1)
    expect(cronRunsPerDay('0 * * * *')).toBe(24)
    expect(cronRunsPerDay('*/15 9-17 * * 1-5')).toBe(36)
    expect(cronRunsPerDay('0,30 */2 * * *')).toBe(24)
  })

  test('cronDaysPerMonth', async () => {
    expect(cronDaysPerMonth('0 3 * * *')).toBe(30)
    expect(cronDaysPerMonth('0 3 1 * *')).toBe(1)
    expect(cronDaysPerMonth('0 3 1,15 * *')).toBe(2)
    expect(cronDaysPerMonth('0 3 * * 0-6')).toBe(30)
    expect(cronDaysPerMonth('0 3 * * 0-7')).toBe(30)
    expect(Math.round(cronDaysPerMonth('0 3 * * 1-5') * 10)).toBe(214)
    expect(Math.round(cronDaysPerMonth('0 3 * * MON-FRI') * 10)).toBe(214)
    expect(Math.round(cronDaysPerMonth('0 3 * * 1') * 10)).toBe(43)
    expect(Math.round(cronDaysPerMonth('0 3 * * sat,sun') * 10)).toBe(86)
    // Either day field fires it
    expect(Math.round(cronDaysPerMonth('0 3 1 * 1') * 10)).toBe(53)
    // Two months of twelve
    expect(cronDaysPerMonth('0 3 * 1,7 *')).toBe(5)
    expect(cronDaysPerMonth('0 3 * JAN-JUN *')).toBe(15)
    expect(cronDaysPerMonth('0 3 * jul-dec *')).toBe(15)
  })

  test('matrixSize and isWorkflowPath', async () => {
    expect(matrixSize(CARELESS)).toBe(9)
    expect(matrixSize(CAREFUL)).toBe(1)
    expect(isWorkflowPath('/repo/.github/workflows/ci.yml')).toBe(true)
    expect(isWorkflowPath('C:\\repo\\.github\\workflows\\release.yaml')).toBe(true)
    expect(isWorkflowPath('/repo/.github/dependabot.yml')).toBe(false)
  })
})
