// Which commands a Bash line really runs, so that `git push` or `gh workflow
// run` inside a commit message, an `echo` or a heredoc is not taken for one.
//
// The parser is guard's (plugins/guard/hooks/rules.ts) without its pipe
// bookkeeping: each mod is installed on its own, from its own folder, so one
// cannot import from another. A fix to the parsing there belongs here too.

/** Wrappers that run the command after them, with their options that take a value. */
const PREFIXES: Record<string, ReadonlySet<string>> = {
  sudo: new Set(['-u', '-g', '-p', '-C', '-h', '-r', '-t', '-U', '-D', '-R', '-T']),
  doas: new Set(['-u', '-C']),
  command: new Set(),
  builtin: new Set(),
  exec: new Set(['-a']),
  nohup: new Set(),
  time: new Set(['-f', '-o']),
  nice: new Set(['-n']),
  ionice: new Set(['-c', '-n', '-p']),
  xargs: new Set(['-I', '-L', '-P', '-n', '-s', '-d', '-E', '-a']),
  // `timeout -s KILL 5 cmd`: the duration comes before the command
  timeout: new Set(['-s', '-k']),
  stdbuf: new Set(['-i', '-o', '-e']),
  setsid: new Set(),
  // `flock -w 5 app.lock cmd`: the lock file comes before the command
  flock: new Set(['-w', '--wait', '--timeout', '-E', '--conflict-exit-code']),
}

/** `env`'s options that take a value in the next word: `env -u DEBUG cmd`. */
const ENV_VALUED = new Set(['-u', '--unset', '-C', '--chdir'])

/** git's own options that take a value in the next word: `git -C app push`, `git --git-dir app/.git push`. */
const GIT_VALUED = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env'])

/** What a backslash and a letter stand for in `$'…'`; the rest (`\\`, `\'`) stand for themselves. */
const ANSI_ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t' }

/** Shells whose `-c` string, or heredoc, is a command line of its own. */
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'ash'])

/** A redirection's operator, a word of its own: `>`, `2>`, `&>>`, `<`, `3<>`, `2>&`. */
const REDIRECT = /^(?:\d*|&)(?:>>?\|?|<>?)&?$/

/** Reserved words a command may follow: `then rm -rf ~`, `do git push -f`, `{ git reset --hard`, `! rm -rf /`. */
const KEYWORDS = new Set(['if', 'then', 'elif', 'else', 'while', 'until', 'do', '!', '{'])

/** One simple command of a Bash line: its words, quotes removed, and the bodies of the heredocs it reads. */
type Segment = {
  words: string[]
  heredocs: string[]
  /** The subshells it runs in, outermost first: a `cd` lasts to the end of its own. */
  scope: readonly number[]
}

/**
 * Splits a Bash command line into simple commands and their words, the way
 * Bash quotes: separators (`;`, `&&`, `||`, `|`, `&`, newlines, parentheses)
 * and comments count outside quotes only; inside single quotes everything is
 * text (in `$'…'` with backslash escapes), inside double quotes only `$(…)`
 * and backticks run. Each `$(…)` and
 * backtick body is a command line of its own, its commands listed with the
 * rest, and stands in its word as `$(…)`; a process substitution does the
 * same as `<(…)` or `>(…)`. A heredoc's body is data, kept on the command
 * that reads it. Still a heuristic: no aliases, functions or expansions.
 */
function parseBash(command: string): Segment[] {
  return parseFrom(command, 0, false, [], { last: 0 }).segments
}

/**
 * Where the arithmetic whose second `(` is at `from` ends: `((x = 1 << 2))`,
 * `$((1 << 2))`, `for ((i = 0; i < 9; i++))`. The index of the first of its
 * closing `))`; -1 when they do not stand together, which makes it a subshell
 * in a subshell: `((a; b) | c)`.
 */
function arithmeticEnd(src: string, from: number): number {
  let depth = 0
  for (let i = from; i < src.length; i++) {
    const c = src[i]!
    if (c === '\\') i++
    else if (c === "'" || c === '"') {
      for (i++; i < src.length && src[i] !== c; i++) if (c === '"' && src[i] === '\\') i++
    } else if (c === '(') depth++
    else if (c === ')' && --depth === 0) return src[i + 1] === ')' ? i : -1
  }

  return -1
}

function parseFrom(src: string, start: number, isSubstitution: boolean, outer: readonly number[], ids: { last: number }): { segments: Segment[]; end: number } {
  const segments: Segment[] = []
  const pending: { delimiter: string; isTabStripped: boolean; into: Segment }[] = []
  let scope = outer
  let current: Segment = { words: [], heredocs: [], scope }
  let word = ''
  let hasWord = false
  let depth = 0

  // The word after `<<<` is a here-string: a shell reads it as script, as it does a heredoc
  let isHereString = false

  const endWord = () => {
    if (hasWord) {
      current.words.push(word)
      if (isHereString) current.heredocs.push(word)
      isHereString = false
    }
    word = ''
    hasWord = false
  }
  const endSegment = () => {
    endWord()
    isHereString = false
    if (current.words.length > 0) segments.push(current)
    current = { words: [], heredocs: [], scope }
  }
  const enter = () => [...scope, ++ids.last]
  // `$(…)` from just after its `(`: resolves to the index of its `)`
  const substitute = (from: number) => {
    const inner = parseFrom(src, from, true, enter(), ids)
    segments.push(...inner.segments)
    word += '$(…)'
    hasWord = true
    return inner.end
  }
  // A backtick body from just after its opening backtick: resolves to the index of the closing one
  const backtick = (from: number) => {
    let j = from
    let body = ''
    for (; j < src.length && src[j] !== '`'; j++) body += src[j] === '\\' && j + 1 < src.length ? src[++j] : src[j]
    segments.push(...parseFrom(body, 0, false, enter(), ids).segments)
    word += '$(…)'
    hasWord = true
    return j
  }
  // The heredoc bodies that start after a newline: resolves to the index after the last delimiter line
  const readHeredocs = (from: number) => {
    let pos = from
    for (const { delimiter, isTabStripped, into } of pending) {
      const body: string[] = []
      while (pos < src.length) {
        const newline = src.indexOf('\n', pos)
        const line = src.slice(pos, newline < 0 ? src.length : newline)
        pos = newline < 0 ? src.length : newline + 1
        if ((isTabStripped ? line.replace(/^\t+/, '') : line).replace(/\r$/, '') === delimiter) break
        body.push(line)
      }
      into.heredocs.push(body.join('\n'))
    }
    pending.length = 0
    return pos
  }

  // Up to here it is arithmetic, where `<<` shifts and starts no heredoc
  let arithmetic = isSubstitution && src[start] === '(' ? arithmeticEnd(src, start) : -1

  let i = start
  for (; i < src.length; i++) {
    const c = src[i]!

    if (c === '\\') {
      if (src[i + 1] === '\n') i++
      else if (i + 1 < src.length) {
        word += src[++i]
        hasWord = true
      }
    } else if (c === "'") {
      const close = src.indexOf("'", i + 1)
      const end = close < 0 ? src.length : close
      word += src.slice(i + 1, end)
      hasWord = true
      i = end
    } else if (c === '"') {
      hasWord = true
      let j = i + 1
      for (; j < src.length && src[j] !== '"'; j++) {
        if (src[j] === '\\' && '$`"\\\n'.includes(src[j + 1] ?? 'x')) {
          if (src[j + 1] !== '\n') word += src[j + 1]
          j++
        } else if (src[j] === '$' && src[j + 1] === '(') {
          j = substitute(j + 2)
        } else if (src[j] === '`') {
          j = backtick(j + 1)
        } else {
          word += src[j]
        }
      }
      i = j
    } else if (c === '$' && src[i + 1] === '(') {
      i = substitute(i + 2)
    } else if (c === '$' && src[i + 1] === "'") {
      // `$'it\'s'`: a backslash escapes in it, the closing quote too
      hasWord = true
      for (i += 2; i < src.length && src[i] !== "'"; i++) {
        if (src[i] === '\\' && i + 1 < src.length) word += ANSI_ESCAPES[src[++i]!] ?? src[i]
        else word += src[i]
      }
    } else if (c === '`') {
      i = backtick(i + 1)
    } else if (c === '#' && !hasWord) {
      while (i + 1 < src.length && src[i + 1] !== '\n') i++
    } else if (c === ' ' || c === '\t' || c === '\r') {
      endWord()
    } else if ((c === '<' || c === '>') && src[i + 1] === '(') {
      // `<(…)` and `>(…)`: a command line of its own, standing in the word as the file it is read from
      const inner = parseFrom(src, i + 2, true, enter(), ids)
      segments.push(...inner.segments)
      word += `${c}(…)`
      hasWord = true
      i = inner.end
    } else if (c === '<' || c === '>' || (c === '&' && src[i + 1] === '>')) {
      // A redirection is a word of its own (`>`, `2>&`, `&>>`, `<<<`), its target the next word
      if (hasWord && !/^\d+$/.test(word)) endWord()
      let op = word
      word = ''
      hasWord = false
      while (i < src.length && '<>&|'.includes(src[i]!) && !(op.endsWith('&') && src[i] === '&')) {
        if (src[i] === '|' && !op.endsWith('>')) break
        op += src[i++]
      }
      i--
      if (i < arithmetic && op.includes('<<')) continue
      if (/(?:^|[^<])<<$/.test(op)) {
        // A heredoc: `<<EOF`, `<<-'EOF'`, `<< "EOF"`; its body starts after the next newline
        const isTabStripped = src[i + 1] === '-'
        if (isTabStripped) i++
        while (src[i + 1] === ' ' || src[i + 1] === '\t') i++
        let delimiter = ''
        while (i + 1 < src.length && !/[\s;|&()<>]/.test(src[i + 1]!)) delimiter += src[++i]
        pending.push({ delimiter: delimiter.replace(/['"\\]/g, ''), isTabStripped, into: current })
      } else {
        current.words.push(op)
        isHereString = op === '<<<'
      }
    } else if (c === '\n') {
      endSegment()
      i = readHeredocs(i + 1) - 1
    } else if (c === '(') {
      endSegment()
      if (src[i + 1] === '(' && i > arithmetic) arithmetic = arithmeticEnd(src, i + 1)
      depth++
      scope = enter()
      current.scope = scope
    } else if (c === ')') {
      endSegment()
      if (isSubstitution && depth === 0) return { segments, end: i }
      if (depth > 0) {
        depth--
        scope = scope.slice(0, -1)
        current.scope = scope
      }
    } else if (c === ';' || c === '|' || c === '&') {
      endSegment()
    } else {
      word += c
      hasWord = true
    }
  }
  endSegment()

  return { segments, end: i }
}

/**
 * Drops wrappers (`sudo -u x`, `env A=1`, `VAR=1`, `nohup`, `timeout 5`,
 * `flock app.lock`, `coproc`) and
 * the reserved words a command follows (`then`, `do`, `else`, `{`, `!`) and
 * the redirections written before it (`2>/dev/null git push`) to reach the
 * program and its arguments.
 */
function stripPrefixes(words: string[]): string[] {
  const rest = [...words]

  for (;;) {
    const first = rest[0]
    if (first === undefined) return rest
    const name = basename(first)
    const valued = Object.hasOwn(PREFIXES, name) ? PREFIXES[name] : undefined

    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(first) || KEYWORDS.has(first)) {
      rest.shift()
    } else if (REDIRECT.test(first) || first === '<<<') {
      rest.splice(0, 2)
    } else if (first === 'coproc') {
      // `coproc cmd`, and with a name before a compound command only: `coproc JOB { cmd; }`
      rest.splice(0, KEYWORDS.has(rest[2] ?? '') ? 2 : 1)
    } else if (name === 'env') {
      rest.shift()
      while (rest[0] !== undefined && (rest[0].startsWith('-') || rest[0].includes('='))) {
        const option = rest.shift()!
        if (ENV_VALUED.has(option)) rest.shift()
      }
    } else if (valued) {
      rest.shift()
      while (rest[0]?.startsWith('-')) {
        const option = rest.shift()!
        if (valued.has(option)) rest.shift()
      }
      if (name === 'timeout' && /^\d/.test(rest[0] ?? '')) rest.shift()
      if (name === 'flock') {
        // `flock app.lock -c '…'` hands the string to a shell, which stands here in the file's place
        if (/^(?:-c|--command)$/.test(rest[1] ?? '')) return ['sh', '-c', ...rest.slice(2)]
        rest.shift()
      }
    } else {
      return rest
    }
  }
}

/**
 * The command line a shell is given to run, if any: the string after `-c`
 * (`bash -c`, `sh -lc`, `bash -o pipefail -c`), or the words of `eval`.
 */
function innerScript(words: readonly string[]): string | undefined {
  const name = basename(words[0] ?? '')
  if (name === 'eval') return words.slice(1).join(' ')
  if (!SHELLS.has(name)) return undefined

  let hasScript = false
  for (let i = 1; i < words.length; i++) {
    const word = words[i]!
    if (word === '--') return hasScript ? words[i + 1] : undefined
    if (/^[-+][A-Za-z]+$/.test(word)) {
      if (word.startsWith('-') && word.includes('c')) hasScript = true
      if (/^[-+][oO]$/.test(word)) i++
    } else if (!word.startsWith('--')) {
      return hasScript ? word : undefined
    }
  }

  return undefined
}

const basename = (word: string) => normalize(word).split('/').pop() ?? word

const normalize = (path: string) => path.replace(/\\/g, '/')

const shortFlags = (args: string[]) => args.filter(arg => /^-[^-]/.test(arg)).join('')

/** How deep `bash -c "sh -c '…'"` is followed. */
const MAX_DEPTH = 4

/** What of a command line starts workflow runs. */
export type Triggers = {
  /** It runs `gh workflow run`, or `gh api` with a POST to a workflow's `dispatches`. */
  isDispatch: boolean
  /** It runs a `git push` that sends something: not `--dry-run`. */
  isPush: boolean
  /** The folder that push runs in when the line names one: `../other` in `git -C ../other push` and `cd ../other && git push`. */
  pushDir?: string
  /** The folder that dispatch runs in when the line names one. */
  dispatchDir?: string
  /** The `owner/name` that dispatch names itself: `gh workflow run ci.yml -R acme/site`. */
  dispatchRepo?: string
  /** The folder and the repo of each dispatch after the first, for a line that runs several. */
  moreDispatches?: Target[]
  /** Each `gh run rerun` that names its run or its job by number. */
  reruns?: Rerun[]
}

/** Where a dispatch goes: the folder it runs in and the repo it names, when the line says. */
export type Target = { dir?: string | undefined; repo?: string | undefined }

/** What `gh run rerun` starts again: a run by its id, or the run of a job by the job's. */
export type Rerun = Target & { run?: string; job?: string }

/** The options of `gh run rerun` and of `gh api` that take a value in the next word. */
const RERUN_VALUED = new Set(['-j', '--job', '-R', '--repo'])
const API_VALUED = new Set(['-X', '--method', '-f', '--raw-field', '-F', '--field', '-H', '--header', '-q', '--jq', '-t', '--template', '-p', '--preview', '--input', '--hostname', '--cache'])

/** The first argument that is neither an option nor the value of one. */
const firstPlain = (args: readonly string[], valued: ReadonlySet<string>) =>
  args.find((arg, i) => !arg.startsWith('-') && !valued.has(args[i - 1] ?? ''))

/** The value of an option, in its own word or the next: `-j 7`, `-j7`, `--job=7`. */
function optionValue(args: readonly string[], short: string, long: string): string | undefined {
  for (const [i, arg] of args.entries()) {
    if (arg === short || arg === long) return args[i + 1]
    if (arg.startsWith(`${long}=`)) return arg.slice(long.length + 1)
    if (!arg.startsWith('--') && arg.startsWith(short)) return arg.slice(short.length).replace(/^=/, '')
  }

  return undefined
}

/** What `gh run rerun` is given: `7 --failed`, `--job 12`; undefined when only the shell knows the number: `"$ID"`. */
function rerunOf(args: readonly string[]): Pick<Rerun, 'run' | 'job'> | undefined {
  const job = optionValue(args, '-j', '--job')
  if (job !== undefined) return /^\d+$/.test(job) ? { job } : undefined
  const run = firstPlain(args, RERUN_VALUED)

  return run !== undefined && /^\d+$/.test(run) ? { run } : undefined
}

/**
 * The repo of a dispatch through the API: `gh api -X POST
 * repos/acme/site/actions/workflows/ci.yml/dispatches -f ref=main`, a POST also
 * without `-X` when it sends fields. Undefined for any other call; without
 * `repo` when the path leaves it to gh (`{owner}/{repo}`) or to the shell.
 */
function apiDispatch(args: readonly string[]): { repo?: string } | undefined {
  const path = firstPlain(args, API_VALUED)?.replace(/\?.*$/, '')
  if (path === undefined || !/(?:^|\/)actions\/workflows\/[^/]+\/dispatches\/?$/.test(path)) return undefined
  const isSending = args.some(arg => /^(?:-[fF]|--(?:raw-)?field\b|--input\b)/.test(arg))
  const method = optionValue(args, '-X', '--method') ?? (isSending ? 'POST' : 'GET')
  if (method.toUpperCase() !== 'POST') return undefined
  const repo = /(?:^|\/)repos\/([\w.-]+\/[\w.-]+)\/actions\//.exec(path)?.[1]

  return repo === undefined ? {} : { repo }
}

/** Adds a dispatch to what a line starts: the first in its own fields, the rest in `moreDispatches`. */
function addDispatch(found: Triggers, { dir, repo }: Target) {
  if (found.isDispatch) {
    found.moreDispatches = [...(found.moreDispatches ?? []), { ...(dir === undefined ? {} : { dir }), ...(repo === undefined ? {} : { repo }) }]
    return
  }
  found.isDispatch = true
  if (dir !== undefined) found.dispatchDir = dir
  if (repo !== undefined) found.dispatchRepo = repo
}

/** The repo gh's `-R` / `--repo` names, before or after the command: `owner/name`, with a host before it or as a URL. */
function repoOption(args: readonly string[]): string | undefined {
  for (const [i, arg] of args.entries()) {
    const value = arg === '-R' || arg === '--repo' ? args[i + 1] : /^(?:--repo=|-R=?)(.+)$/.exec(arg)?.[1]
    const found = value === undefined ? undefined : /(?:^|\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(value)?.[1]
    if (found !== undefined) return found
  }

  return undefined
}

/** `next` as seen from `dir`: `cd app && git -C ../site push` runs in `app/../site`. */
const join = (dir: string | undefined, next: string) => (dir === undefined || /^(?:[\\/~]|[A-Za-z]:)/.test(next) ? next : `${dir}/${next}`)

/** The folder a `cd` or `pushd` goes to; undefined when only the shell knows it: `cd -`, `cd "$DIR"`, `cd "$(…)"`. */
function cdTarget(args: readonly string[]): string | undefined {
  const target = args.find(arg => !/^-[A-Za-z@]|^--$/.test(arg)) ?? '~'

  return target === '-' || target.includes('$') ? undefined : target
}

/**
 * Finds the `gh workflow run`, `gh run rerun` and `git push` a command line runs, alone or in
 * a compound command, behind `sudo`, `env` or `timeout`, in `$(…)`, or in
 * what a shell is handed (`bash -c "…"`, `eval`, a heredoc to `sh`). Text
 * that only mentions them is not a command, and asking for help runs nothing.
 */
export function triggersOf(command: string, depth = 0, startDir?: string): Triggers {
  const found: Triggers = { isDispatch: false, isPush: false }
  // The folder each subshell is in, where a `cd` in it or around it named one
  const dirs = new Map<string, string | undefined>([['', startDir]])
  const dirIn = (scope: readonly number[]) => {
    for (let n = scope.length; n > 0; n--) {
      const key = scope.slice(0, n).join('.')
      if (dirs.has(key)) return dirs.get(key)
    }
    return dirs.get('')
  }

  for (const segment of parseBash(command)) {
    const here = dirIn(segment.scope)
    const [program = '', ...args] = stripPrefixes(segment.words)
    const name = basename(program)
    const isHelp = args.includes('--help') || args.includes('-h')

    if (name === 'cd' || name === 'pushd') {
      const target = cdTarget(args)
      if (target !== undefined) dirs.set(segment.scope.join('.'), join(here, target))
    }
    if (name === 'gh' && !isHelp) {
      // `gh -R owner/repo workflow run`: an option before the command takes a value unless it has one in it
      let i = 0
      while (i < args.length && args[i]!.startsWith('-')) i += args[i]!.includes('=') ? 1 : 2
      if (args[i] === 'workflow' && args[i + 1] === 'run') addDispatch(found, { dir: here, repo: repoOption(args) })
      const sent = args[i] === 'api' ? apiDispatch(args.slice(i + 1)) : undefined
      if (sent) addDispatch(found, { dir: here, repo: sent.repo })
      const rerun = args[i] === 'run' && args[i + 1] === 'rerun' ? rerunOf(args.slice(i + 2)) : undefined
      if (rerun) {
        const repo = repoOption(args)
        const target = { ...(here === undefined ? {} : { dir: here }), ...(repo === undefined ? {} : { repo }) }
        found.reruns = [...(found.reruns ?? []), { ...target, ...rerun }]
      }
    }
    if (name === 'git' && !isHelp) {
      let i = 0
      let dir = here
      while (i < args.length && args[i]!.startsWith('-')) {
        // Each `-C` is relative to the one before it, as git reads them
        if (args[i] === '-C' && args[i + 1] !== undefined) dir = join(dir, args[i + 1]!)
        // git answers for the repo from inside its .git folder too
        const gitDir = args[i] === '--git-dir' ? args[i + 1] : /^--git-dir=(.+)$/.exec(args[i]!)?.[1]
        if (gitDir !== undefined) dir = join(dir, gitDir)
        i += GIT_VALUED.has(args[i]!) ? 2 : 1
      }
      const rest = args.slice(i + 1)
      if (args[i] === 'push' && !rest.includes('--dry-run') && !shortFlags(rest).includes('n')) {
        if (!found.isPush && dir !== undefined) found.pushDir = dir
        found.isPush = true
      }
    }

    if (depth >= MAX_DEPTH) continue
    const inner = innerScript([program, ...args])
    const scripts = inner !== undefined ? [inner] : SHELLS.has(name) ? segment.heredocs : []
    for (const script of scripts) {
      const nested = triggersOf(script, depth + 1, here)
      if (nested.isDispatch) addDispatch(found, { dir: nested.dispatchDir, repo: nested.dispatchRepo })
      for (const target of nested.moreDispatches ?? []) addDispatch(found, target)
      if (nested.reruns) found.reruns = [...(found.reruns ?? []), ...nested.reruns]
      if (!found.isPush && nested.pushDir !== undefined) found.pushDir = nested.pushDir
      found.isPush ||= nested.isPush
    }
  }

  return found
}
