import { describe, expect, test } from 'claude-code/testing'

import { triggersOf } from '../hooks/shell'

const NONE = { isDispatch: false, isPush: false }
const PUSH = { isDispatch: false, isPush: true }
const DISPATCH = { isDispatch: true, isPush: false }

describe('triggersOf', () => {
  test('a dispatch through the API is one like gh workflow run', async () => {
    const path = 'repos/acme/site/actions/workflows/ci.yml/dispatches'
    for (const command of [
      `gh api -X POST ${path} -f ref=main`,
      `gh api --method=post /${path} --input body.json`,
      `gh api ${path} -f ref=main -f 'inputs[env]=prod'`,
      `gh api -H 'Accept: application/vnd.github+json' -XPOST https://api.github.com/${path}`,
      `bash -c "gh api ${path} -F ref=main"`,
    ]) {
      expect([command, triggersOf(command)]).toEqual([command, { ...DISPATCH, dispatchRepo: 'acme/site' }])
    }
    // gh or the shell fills the repo in
    expect(triggersOf("gh api -X POST 'repos/{owner}/{repo}/actions/workflows/7/dispatches' -f ref=main")).toEqual(DISPATCH)
    expect(triggersOf('cd ../other && gh api -X POST "repos/$REPO/actions/workflows/7/dispatches" -f ref=main')).toEqual({ ...DISPATCH, dispatchDir: '../other' })

    for (const command of [
      'gh api repos/acme/site/actions/runs',
      'gh api repos/acme/site/actions/workflows/ci.yml',
      'gh api -X GET repos/acme/site/actions/workflows/ci.yml/runs -f status=failure',
      `gh api ${path}`,
      'gh api -X POST repos/acme/site/issues -f title=dispatches',
      `gh api -X POST repos/acme/site/issues -f ${path}`,
      'gh api -X POST repos/acme/site/dispatches -f event_type=build',
      'gh api -X POST repos/acme/site/actions/runs/7/cancel',
    ]) {
      expect([command, triggersOf(command)]).toEqual([command, NONE])
    }
  })

  test('gh run rerun, with the run or the job it names', async () => {
    for (const [command, reruns] of [
      ['gh run rerun 7', [{ run: '7' }]],
      ['gh run rerun 7 --failed', [{ run: '7' }]],
      ['gh run rerun --failed 7 -d', [{ run: '7' }]],
      ['gh run rerun --job 12', [{ job: '12' }]],
      ['gh run rerun -j=12', [{ job: '12' }]],
      ['gh run rerun -R acme/site 7', [{ repo: 'acme/site', run: '7' }]],
      ['cd ../other && gh run rerun 7', [{ dir: '../other', run: '7' }]],
      ['gh run rerun 7 --failed; bash -c "gh run rerun 8"', [{ run: '7' }, { run: '8' }]],
    ] as const) {
      expect([command, triggersOf(command)]).toEqual([command, { ...NONE, reruns }])
    }
    for (const command of ['gh run rerun "$ID"', 'gh run rerun', 'gh run rerun --help', 'gh run view 7', 'gh run watch 7', 'echo gh run rerun 7']) {
      expect([command, triggersOf(command)]).toEqual([command, NONE])
    }
  })

  test('a push, however it is spelled', async () => {
    for (const command of [
      'git push',
      'git push -u origin feat/x',
      'git -c push.default=current push',
      'npm test && git push',
      'git add -A; git commit -m wip; git push --force-with-lease',
      'sudo -u deploy git push',
      'GIT_SSH_COMMAND="ssh -i key" git push',
      'timeout 60 /usr/bin/git push origin HEAD',
      'if npm test; then git push; fi',
      'bash -c "git push origin main"',
      'echo "pushed $(git push 2>&1 | tail -1)"',
      "bash <<'EOF'\ngit push\nEOF",
      '2>/dev/null git push',
      'bash <<< "git push"',
      'env -u DEBUG git push',
      "git commit -m $'fix: don\\'t retry' && git push",
      '>push.log 2>&1 git push origin main',
    ]) {
      expect([command, triggersOf(command)]).toEqual([command, PUSH])
    }
  })

  test('a workflow dispatch', async () => {
    for (const command of [
      'gh workflow run deploy.yml',
      'gh workflow run Release -f mod=guard -f bump=auto',
      'git pull && gh workflow run ci.yml --ref main',
      'GH_TOKEN=x gh workflow run ci.yml',
      'eval "gh workflow run ci.yml"',
      '< inputs.json gh workflow run ci.yml --json',
      'bash <<< "gh workflow run ci.yml"',
      'env -u GH_TOKEN gh workflow run ci.yml',
    ]) {
      expect([command, triggersOf(command)]).toEqual([command, DISPATCH])
    }
    expect(triggersOf('git push && gh workflow run deploy.yml')).toEqual({ isDispatch: true, isPush: true })
  })

  test('a push from another folder names it', async () => {
    expect(triggersOf('git -C ../other push origin main')).toEqual({ ...PUSH, pushDir: '../other' })
    expect(triggersOf('git -c push.default=current -C /srv/app push')).toEqual({ ...PUSH, pushDir: '/srv/app' })
    expect(triggersOf('git -C libs -C ui push')).toEqual({ ...PUSH, pushDir: 'libs/ui' })
    expect(triggersOf('git -C libs -C /srv/app push')).toEqual({ ...PUSH, pushDir: '/srv/app' })
    expect(triggersOf('npm test && bash -c "git -C ../other push"')).toEqual({ ...PUSH, pushDir: '../other' })
    expect(triggersOf('git --git-dir ../other/.git --work-tree ../other push')).toEqual({ ...PUSH, pushDir: '../other/.git' })
    expect(triggersOf('git --git-dir=/srv/app/.git push')).toEqual({ ...PUSH, pushDir: '/srv/app/.git' })
    // The folder of a command that is not a push is not one
    expect(triggersOf('git -C ../other status && git push')).toEqual(PUSH)
    expect(triggersOf('git -C ../other push --dry-run')).toEqual(NONE)
  })

  test('a cd before it names the folder, to the end of its subshell', async () => {
    const cases: [string, string | undefined][] = [
      ['cd ../other && git push', '../other'],
      ['cd app\ngit push', 'app'],
      ['cd libs && cd ui && git push', 'libs/ui'],
      ['cd app && git -C ../site push', 'app/../site'],
      ['cd app && git -C /srv/site push', '/srv/site'],
      ['cd ~/work/app && git push', '~/work/app'],
      ['pushd ../other && git push && popd', '../other'],
      ['(cd ../other && git push)', '../other'],
      ['(cd docs && make) && git push', undefined],
      ['cd app && (cd docs && make); git push', 'app'],
      ['cd app && echo "$(cd docs && ls)" && git push', 'app'],
      ['cd app && bash -c "git push"', 'app'],
      ['bash -c "cd app"; git push', undefined],
      ['git push && cd ../other', undefined],
      // Only the shell knows where these go
      ['cd "$(git rev-parse --show-toplevel)" && git push', undefined],
      ['cd "$APP" && git push', undefined],
      ['cd - && git push', undefined],
    ]
    for (const [command, pushDir] of cases) expect([command, triggersOf(command)]).toEqual([command, pushDir === undefined ? PUSH : { ...PUSH, pushDir }])
    expect(triggersOf('cd ../other && gh workflow run ci.yml')).toEqual({ ...DISPATCH, dispatchDir: '../other' })
  })

  test('a dispatch in another repo names it', async () => {
    for (const command of [
      'gh -R acme/site workflow run ci.yml',
      'gh workflow run ci.yml -R acme/site --ref main',
      'gh workflow run ci.yml --repo acme/site',
      'gh workflow run ci.yml --repo=acme/site',
      'gh workflow run ci.yml -Racme/site',
      'gh workflow run ci.yml -R github.com/acme/site',
      'gh workflow run ci.yml -R https://github.com/acme/site.git',
      'bash -c "gh workflow run ci.yml -R acme/site"',
    ]) {
      expect([command, triggersOf(command)]).toEqual([command, { ...DISPATCH, dispatchRepo: 'acme/site' }])
    }
    expect(triggersOf('gh workflow run ci.yml -R "$REPO"')).toEqual(DISPATCH)
    expect(triggersOf('gh run list -R acme/site && gh workflow run ci.yml')).toEqual(DISPATCH)
  })

  test('every dispatch of a line is listed, each with its own target', async () => {
    expect(triggersOf('gh workflow run a.yml -R acme/site && gh workflow run b.yml')).toEqual({ ...DISPATCH, dispatchRepo: 'acme/site', moreDispatches: [{}] })
    expect(triggersOf('gh workflow run a.yml; bash -c "cd ../x && gh workflow run b.yml; gh workflow run c.yml -R me/y"')).toEqual({
      ...DISPATCH,
      moreDispatches: [{ dir: '../x' }, { dir: '../x', repo: 'me/y' }],
    })
  })

  test('a process substitution is part of its command, and a command line of its own', async () => {
    // Cut at the parentheses, `push` was a command by itself and the push was missed
    expect(triggersOf('git -C <(echo ../other) push')).toEqual({ ...PUSH, pushDir: '<(…)' })
    expect(triggersOf('gh workflow run deploy.yml --json < <(jq -n "{}")')).toEqual(DISPATCH)
    expect(triggersOf('diff <(git push 2>&1) expected.txt')).toEqual(PUSH)
    expect(triggersOf('diff <(git log -1) <(echo "git push")')).toEqual(NONE)
  })

  test('setsid, flock and coproc run the command after them', async () => {
    for (const command of ['setsid -f git push', 'flock -w 5 app.lock git push', "flock app.lock -c 'npm test && git push'", 'coproc git push', 'coproc JOB { git push; }']) {
      expect([command, triggersOf(command)]).toEqual([command, PUSH])
    }
    expect(triggersOf('flock app.lock gh workflow run ci.yml')).toEqual(DISPATCH)
    expect(triggersOf('flock app.lock echo git push')).toEqual(NONE)
  })

  test('a shift in arithmetic starts no heredoc', async () => {
    for (const arithmetic of ['((x = 1 << 2))', 'for ((i = 0; i < 1<<3; i++)); do ls; done', 'x=$((\n  1 << 2\n))']) {
      expect([arithmetic, triggersOf(`${arithmetic}\ngit push`)]).toEqual([arithmetic, PUSH])
    }
    expect(triggersOf('((cat <<A) | wc -l)\ngit push\nA')).toEqual(NONE)
  })

  test('text that only mentions them is not a command', async () => {
    for (const command of [
      'git commit -m "docs: when to use gh workflow run"',
      'git commit -m "ci: run after git push"',
      "echo 'then git push and gh workflow run deploy.yml'",
      'grep -rn "git push" docs',
      'gh pr create --title "ci: watch runs after git push" --body "gh workflow run starts one"',
      "gh issue create --body \"$(cat <<'EOF'\nRun git push, then gh workflow run deploy.yml\nEOF\n)\"",
      "cat > notes.md <<EOF\ngit push\ngh workflow run ci.yml\nEOF",
      'npm test # then git push',
      'git log --grep "git push"',
      'cat <<< "git push"',
      "git commit -m $'docs: don\\'t forget\\n\\ngit push; gh workflow run ci.yml'",
      'git stash push -m wip',
      'git config alias.p push',
      'gh workflow list',
      'gh workflow view deploy.yml',
      'gh run list --workflow run.yml',
    ]) {
      expect([command, triggersOf(command)]).toEqual([command, NONE])
    }
  })

  test('a dry run and a help page start nothing', async () => {
    for (const command of [
      'git push --dry-run',
      'git push -n origin main',
      'git push origin main --dry-run',
      'git push --help',
      'git push -h',
      'gh workflow run --help',
    ]) {
      expect([command, triggersOf(command)]).toEqual([command, NONE])
    }
  })
})
