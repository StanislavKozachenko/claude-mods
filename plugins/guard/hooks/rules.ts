// The guard's rules as pure functions: no `$`, so tests call them directly.

import { isInterpreter, programWord } from './interpreters'
import { expandBraces, globPieces, isAimedAt } from './patterns'
import { parseFind } from './find'

export type Verdict = {
  /** The rule that fired, as /guard lists it. */
  rule: string
  /** What was matched: a command segment or a path. */
  subject: string
  /** Why it is blocked, for the model and the person. */
  reason: string
  /** What to do instead. */
  hint: string
}

export type RmMode = 'dangerous' | 'any'

export type Policy = {
  destructive: boolean
  rmMode: RmMode
  commands: { source: string; pattern: RegExp }[]
  secrets: boolean
  protect: { source: string; pattern: RegExp }[]
  allow: RegExp[]
}

export const SECRET_GLOBS = [
  '.env',
  '.env.*',
  '*.pem',
  '*.key',
  '*.p12',
  '*.pfx',
  'id_rsa',
  'id_dsa',
  'id_ecdsa',
  'id_ed25519',
  '.npmrc',
  '.pypirc',
  '.netrc',
  '.git-credentials',
  '.aws/credentials',
  '.docker/config.json',
  // direnv, database clients, web server and Java keystores
  '.envrc',
  '.pgpass',
  '.my.cnf',
  '.htpasswd',
  '*.jks',
  '*.keystore',
  // CLI tokens: Kubernetes, GitHub CLI (Unix and Windows), Vault, Terraform,
  // gcloud, Azure CLI, Cargo, RubyGems, the user's Gradle properties
  '.kube/config',
  'gh/hosts.yml',
  'GitHub CLI/hosts.yml',
  '.vault-token',
  '.terraformrc',
  'credentials.tfrc.json',
  'gcloud/application_default_credentials.json',
  'gcloud/credentials.db',
  '.azure/msal_token_cache.json',
  '.cargo/credentials',
  '.cargo/credentials.toml',
  '.gem/credentials',
  '.gradle/gradle.properties',
]

export const SECRET_EXCEPTIONS = ['.env.example', '.env.sample', '.env.template', '.env.dist', '*.pub']

const SECRETS = SECRET_GLOBS.map(glob => globToRegExp(glob))
const EXCEPTIONS = SECRET_EXCEPTIONS.map(glob => globToRegExp(glob))

/**
 * A gitignore-like glob: `*` and `?` stay within one path segment, `**`
 * crosses them, and a pattern matches the end of the path at a segment
 * boundary, so `.env` matches `/repo/.env` and `.aws/credentials` matches
 * `~/.aws/credentials`. Case-insensitive, since some file systems are.
 */
export function globToRegExp(glob: string): RegExp {
  const g = glob.replace(/\\/g, '/').replace(/^\.\//, '')
  let source = ''

  for (let i = 0; i < g.length; i++) {
    const char = g[i]!
    if (char === '*' && g[i + 1] === '*') {
      i++
      if (g[i + 1] === '/') {
        i++
        source += '(?:.*/)?'
      } else {
        source += '.*'
      }
    } else if (char === '*') {
      source += '[^/]*'
    } else if (char === '?') {
      source += '[^/]'
    } else {
      source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    }
  }

  return new RegExp(`(?:^|/)${source}$`, 'i')
}

const normalize = (path: string) => path.replace(/\\/g, '/')

const asList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.trim() !== '') : []

/** Builds the policy from the mod's options; bad patterns are reported, not thrown. */
export function buildPolicy(options: Readonly<Record<string, unknown>>): { policy: Policy; problems: string[] } {
  const problems: string[] = []
  const commands: Policy['commands'] = []

  for (const source of asList(options.blockCommands)) {
    try {
      commands.push({ source, pattern: new RegExp(source) })
    } catch {
      problems.push(`invalid blockCommands pattern /${source}/`)
    }
  }

  return {
    policy: {
      destructive: options.destructive !== false,
      rmMode: options.rmMode === 'any' ? 'any' : 'dangerous',
      commands,
      secrets: options.secrets !== false,
      protect: asList(options.protectPaths).map(source => ({ source, pattern: globToRegExp(source) })),
      allow: asList(options.allowPaths).map(source => globToRegExp(source)),
    },
    problems,
  }
}

/** Checks one path (as given, or resolved) against the secret files and the protected paths. */
export function checkPath(path: string, policy: Policy): Verdict | undefined {
  const p = normalize(path)
  if (policy.allow.some(pattern => pattern.test(p))) return undefined

  if (policy.secrets && SECRETS.some(pattern => pattern.test(p)) && !EXCEPTIONS.some(pattern => pattern.test(p))) {
    return {
      rule: 'secret-file',
      subject: path,
      reason: 'it is a secret file (credentials, keys, environment)',
      hint: 'Work from an example file such as .env.example, or ask the user for the value you need.',
    }
  }

  const protectedBy = policy.protect.find(({ pattern }) => pattern.test(p))
  if (protectedBy) {
    return {
      rule: 'protected-path',
      subject: path,
      reason: `it matches the protected path ${protectedBy.source}`,
      hint: 'Leave this file alone, or ask the user to change it.',
    }
  }

  return undefined
}

const SECRET_PIECES = SECRET_GLOBS.map(glob => ({ glob, pieces: globPieces(glob) }))

/**
 * Checks a word of a command line that names files: a path, or a shell
 * pattern the shell expands before the program sees it. `cat .env*` reads
 * `.env`, and so do `.en?`, `.en[v]` and `.en{v,}`; a pattern is refused when
 * it is aimed at a secret file or a protected path (isAimedAt), not when it
 * is merely wide enough to reach one (`cat *`).
 */
export function checkWord(word: string, policy: Policy): Verdict | undefined {
  const spelled = checkPath(word, policy)
  if (spelled || !/[*?[{]/.test(word)) return spelled

  for (const name of expandBraces(word)) {
    const expanded = name === word ? undefined : checkPath(name, policy)
    if (expanded) return { ...expanded, subject: word }

    const p = normalize(name)
    if (!/[*?[]/.test(name) || policy.allow.some(pattern => pattern.test(p))) continue

    const secret =
      policy.secrets && !EXCEPTIONS.some(pattern => pattern.test(p))
        ? SECRET_PIECES.find(({ pieces }) => isAimedAt(p, pieces))
        : undefined
    if (secret) {
      return {
        rule: 'secret-file',
        subject: word,
        reason: `the pattern ${word} takes in a secret file (${secret.glob})`,
        hint: 'Name the files you need one by one; work from an example file such as .env.example, or ask the user for the value you need.',
      }
    }

    const protectedBy = policy.protect.find(({ source }) => isAimedAt(p, globPieces(source)))
    if (protectedBy) {
      return {
        rule: 'protected-path',
        subject: word,
        reason: `the pattern ${word} takes in the protected path ${protectedBy.source}`,
        hint: 'Leave these files alone, or ask the user to change them.',
      }
    }
  }

  return undefined
}

// ---------------------------------------------------------------------------
// Shell commands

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

/** Shells whose `-c` string, or heredoc, is a command line of its own. */
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'ash'])

/** A redirection's operator, a word of its own: `>`, `2>`, `&>>`, `<`, `3<>`, `2>&`. */
const REDIRECT = /^(?:\d*|&)(?:>>?\|?|<>?)&?$/

/** A redirection that takes a command's output away from the pipe: `> notes.md`, `&>> log`, `>&2`. */
const TAKES_OUTPUT = /^[1&]?>/

/** Reserved words a command may follow: `then rm -rf ~`, `do git push -f`, `{ git reset --hard`, `! rm -rf /`. */
const KEYWORDS = new Set(['if', 'then', 'elif', 'else', 'while', 'until', 'do', '!', '{'])

/** Programs that print what they download. */
const DOWNLOADERS = new Set(['curl', 'wget'])

/** How deep `bash -c "sh -c '…'"` is followed. */
const MAX_DEPTH = 4

/** Programs that read, copy, send or edit the files they are given. */
const FILE_TOUCHERS = new Set([
  'cat', 'tac', 'less', 'more', 'head', 'tail', 'bat', 'nl', 'xxd', 'od', 'hexdump', 'strings', 'base64',
  'grep', 'egrep', 'fgrep', 'rg', 'ag', 'awk', 'sed', 'cut', 'sort', 'uniq', 'diff', 'jq', 'yq',
  'cp', 'mv', 'ln', 'scp', 'rsync', 'tee', 'curl', 'wget', 'nc', 'zip', 'tar', 'gzip',
  'nano', 'vi', 'vim', 'nvim', 'emacs', 'code', 'open', 'type', 'truncate', 'shred',
])

/** Programs whose last argument is a destination: writing a secret file from a template is fine. */
const COPIERS = new Set(['cp', 'mv', 'ln', 'scp', 'rsync'])

const unquote = (token: string) => token.replace(/^(['"])(.*)\1$/, '$2')

/**
 * Splits a command line into simple commands (on `;`, `&&`, `||`, `|`, `&`,
 * newlines, `$(`, backticks and parentheses) and each into words. Quoting is
 * honoured for grouping only: this is a heuristic, not a shell parser. The
 * PowerShell check reads with it; Bash has parseBash.
 */
export function splitCommand(command: string): string[][] {
  return command
    .split(/\|\||&&|[;&|\n()`]|\$\(/)
    .map(part => (part.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map(unquote))
    .filter(words => words.length > 0)
}

/** One simple command of a Bash line: its words, quotes removed, and the bodies of the heredocs it reads. */
export type Segment = { words: string[]; heredocs: string[] }

/**
 * The commands whose output a command reads: the one before its `|`, those of
 * the group before it (`(a; b) | c`), or what the group it is in was given:
 * `a` for both commands of `a | (b; c)`.
 */
const FEEDS = new WeakMap<Segment, readonly Segment[]>()

/** Commands that print nothing of what is piped to them: `curl … | (read -r v; echo ls) | sh`. */
const NOT_PASSED_ON = new Set(['echo', 'printf', 'read', 'cd', 'pushd', 'mkdir', 'export', 'set', 'true', ':'])

/**
 * Whether a command may print what is piped to it. `echo` and `printf` do when
 * `xargs` hands it to them, or when a word starts with what a `read` among the
 * sources took: `curl … | while read -r l; do echo "$l"; done | sh`. In
 * `echo "git clone $l"` the line itself says what runs.
 */
function isPassingOn(segment: Segment, sources: ReadonlySet<Segment>): boolean {
  const [program = '', ...args] = stripPrefixes(segment.words)
  const name = basename(program)
  if (!NOT_PASSED_ON.has(name)) return true
  if (name !== 'echo' && name !== 'printf') return false
  if (segment.words.some(word => basename(word) === 'xargs')) return true
  const printed = args.flatMap(arg => /^\$\{?(\w+)/.exec(arg)?.[1] ?? [])

  return printed.length > 0 && [...sources].some(source => {
    const [reader = '', ...names] = stripPrefixes(source.words)

    return reader === 'read' && printed.some(variable => variable === 'REPLY' || names.includes(variable))
  })
}

/** The commands a command's input came through, nearest first: `a | b | c` gives `[b, a]` for `c`. */
export function pipedFrom(segment: Segment): Segment[] {
  const sources = new Set(FEEDS.get(segment))
  // A set also visits what is added to it on the way
  for (const source of sources) {
    if (!isPassingOn(source, sources)) continue
    for (const further of FEEDS.get(source) ?? []) sources.add(further)
  }

  return [...sources]
}

/** The commands of each `<(…)` a command is given, by the word that holds it. */
const READS = new WeakMap<Segment, Map<number, Segment[]>>()

/** The commands whose output the word at `index` stands for: those of `<(curl …)`; none for any other word. */
export function substitutedAt(segment: Segment, index: number): Segment[] {
  return READS.get(segment)?.get(index) ?? []
}

/** The commands of each `$(…)` and backtick body in a command's words, by the word that holds it. */
const OUTPUTS = new WeakMap<Segment, Map<number, Segment[]>>()

/** The commands whose output is in the word at `index`: those of `"$(curl …)"`; none for a word without one. */
export function outputAt(segment: Segment, index: number): Segment[] {
  return OUTPUTS.get(segment)?.get(index) ?? []
}

/** Of the commands of a `<(…)`, `$(…)` or backtick body, those whose output comes out of it: `b` and `c` of `$(a | b; c)`. */
const PRINTS = new WeakMap<Segment, Map<number, Segment[]>>()

const TOPLEVEL = '$(git rev-parse --show-toplevel)'

/** How a `$(…)` stands in its word: as it is written for `$(pwd)` and `$(git rev-parse --show-toplevel)`, which name a folder. */
const stand = (inner: readonly Segment[]) => {
  const words = inner.length === 1 ? inner[0]!.words : []
  if (words[0] === 'pwd') return '$(pwd)'

  return `$(${words.slice(0, 3).join(' ')})` === TOPLEVEL ? TOPLEVEL : '$(…)'
}

/** What a backslash and a letter stand for in `$'…'`; the rest (`\\`, `\'`) stand for themselves. */
const ANSI_ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t' }

const keep = (into: WeakMap<Segment, Map<number, Segment[]>>, segment: Segment, inner: Segment[]) => {
  const byWord = into.get(segment) ?? new Map<number, Segment[]>()
  byWord.set(segment.words.length, [...(byWord.get(segment.words.length) ?? []), ...inner])
  into.set(segment, byWord)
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
export function parseBash(command: string): Segment[] {
  return parseFrom(command, 0, false).segments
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

/** What a parenthesis, a brace or a reserved word opens is one command to a pipe after it; by its first word, its last. */
const GROUPS: Record<string, string> = { '{': '}', if: 'fi', while: 'done', until: 'done', for: 'done', select: 'done', case: 'esac' }

/** The group ends a command's first words open: `do {`, `if ! {`, `for`. */
function opened(words: readonly string[]): string[] {
  const ends: string[] = []
  for (const word of words) {
    if (Object.hasOwn(GROUPS, word)) ends.push(GROUPS[word]!)
    if (!KEYWORDS.has(word)) break
  }

  return ends
}

/** `segments` are all the commands of the line, `prints` those whose output no pipe or file takes. */
type Parsed = { segments: Segment[]; prints: Segment[]; end: number }

function parseFrom(src: string, start: number, isSubstitution: boolean): Parsed {
  const segments: Segment[] = []
  // The groups that are open, the line itself first, each with the commands that print to its output
  // and those it reads, which any command in it may take
  const groups: { end: string; prints: Segment[]; reads?: Segment[] | undefined }[] = [{ end: '', prints: [] }]
  // The commands of the group that just closed, until what follows it is read: a redirection, a pipe
  let closed: Segment[] | undefined
  const pending: { delimiter: string; isTabStripped: boolean; into: Segment }[] = []
  let current: Segment = { words: [], heredocs: [] }
  let word = ''
  let hasWord = false
  let depth = 0
  // The word after `<<<` is the here-string's body — a shell reads it as
  // script, just like a heredoc (see checkCommand).
  let hereString = false
  // The command a `|` just ended, until the command that reads it is complete
  let source: Segment[] | undefined
  let ended: Segment[] | undefined

  const endWord = () => {
    if (hasWord) {
      current.words.push(word)
      if (hereString) {
        current.heredocs.push(word)
        hereString = false
      }
    }
    word = ''
    hasWord = false
  }
  // Closes the innermost group if `end` is its last word: what it prints, the group around it prints
  const closeGroup = (end: string) => {
    if (groups.at(-1)!.end !== end) return undefined
    const { prints } = groups.pop()!
    for (const segment of prints) groups.at(-1)!.prints.push(segment)
    return prints
  }
  // Takes the last command, or group, off what the group around it prints
  const takeOutput = (from: readonly Segment[]) => {
    groups.at(-1)!.prints.length -= from.length
  }
  const endSegment = () => {
    endWord()
    hereString = false
    const [first] = current.words
    ended = closed
    closed = undefined
    if (first !== undefined) {
      segments.push(current)
      const reads = source ?? groups.at(-1)!.reads
      if (reads) FEEDS.set(current, reads)
      source = undefined
      const group = closeGroup(first) ?? (REDIRECT.test(first) ? ended : undefined)
      ended = group ?? [current]
      if (group === undefined) {
        for (const end of opened(current.words)) groups.push({ end, prints: [], reads })
        groups.at(-1)!.prints.push(current)
      } else if (current.words.some(word => TAKES_OUTPUT.test(word))) {
        takeOutput(group)
        ended = []
      }
    }
    current = { words: [], heredocs: [] }
  }
  // `$(…)` from just after its `(`: resolves to the index of its `)`
  const substitute = (from: number) => {
    const inner = parseFrom(src, from, true)
    segments.push(...inner.segments)
    keep(OUTPUTS, current, inner.segments)
    keep(PRINTS, current, inner.prints)
    word += stand(inner.segments)
    hasWord = true
    return inner.end
  }
  // A backtick body from just after its opening backtick: resolves to the index of the closing one
  const backtick = (from: number) => {
    let j = from
    let body = ''
    for (; j < src.length && src[j] !== '`'; j++) body += src[j] === '\\' && j + 1 < src.length ? src[++j] : src[j]
    const inner = parseFrom(body, 0, false)
    segments.push(...inner.segments)
    keep(OUTPUTS, current, inner.segments)
    keep(PRINTS, current, inner.prints)
    word += stand(inner.segments)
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
      const inner = parseFrom(src, i + 2, true)
      segments.push(...inner.segments)
      if (c === '<') {
        keep(READS, current, inner.segments)
        keep(PRINTS, current, inner.prints)
      }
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
      if (op === '<<<') {
        current.words.push(op)
        hereString = true
      } else if (/(?:^|[^<])<<$/.test(op)) {
        // A heredoc: `<<EOF`, `<<-'EOF'`, `<< "EOF"`; its body starts after the next newline
        const isTabStripped = src[i + 1] === '-'
        if (isTabStripped) i++
        while (src[i + 1] === ' ' || src[i + 1] === '\t') i++
        let delimiter = ''
        while (i + 1 < src.length && !/[\s;|&()<>]/.test(src[i + 1]!)) delimiter += src[++i]
        pending.push({ delimiter: delimiter.replace(/['"\\]/g, ''), isTabStripped, into: current })
      } else {
        current.words.push(op)
      }
    } else if (c === '\n') {
      endSegment()
      i = readHeredocs(i + 1) - 1
    } else if (c === '(') {
      endSegment()
      if (src[i + 1] === '(' && i > arithmetic) arithmetic = arithmeticEnd(src, i + 1)
      groups.push({ end: ')', prints: [], reads: source ?? groups.at(-1)!.reads })
      source = undefined
      depth++
    } else if (c === ')') {
      endSegment()
      if (isSubstitution && depth === 0) return { segments, prints: groups.flatMap(({ prints }) => prints), end: i }
      closed = closeGroup(')')
      depth = Math.max(0, depth - 1)
    } else if (c === '|' && src[i + 1] !== '|') {
      // `a | b` and `a |& b`: b reads a
      endSegment()
      if (ended) takeOutput(ended)
      source = ended ?? source
    } else if (c === ';' || c === '|' || c === '&') {
      if (c === '|') i++
      endSegment()
      // `a |& b` keeps the pipe; any other separator ends it
      if (!(c === '&' && src[i - 1] === '|')) source = undefined
    } else {
      word += c
      hasWord = true
    }
  }
  endSegment()

  return { segments, prints: groups.flatMap(({ prints }) => prints), end: i }
}

/**
 * Drops wrappers (`sudo -u x`, `env A=1`, `VAR=1`, `nohup`, `timeout 5`,
 * `flock app.lock`, `coproc`) and
 * the reserved words a command follows (`then`, `do`, `else`, `{`, `!`) and
 * the redirections written before it (`2>/dev/null rm x`, `<<< text sh`) to
 * reach the program and its arguments.
 */
export function stripPrefixes(words: string[]): string[] {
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
export function innerScript(words: readonly string[]): string | undefined {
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

/** git's own options that take a value in the next word: `git -C app push`, `git --git-dir app/.git push`. */
const GIT_VALUED = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env'])

/** The git command of a line's arguments, past git's own options, and what it is given. */
function gitCommand(args: readonly string[]): { sub: string | undefined; rest: string[] } {
  let i = 0
  while (i < args.length && args[i]!.startsWith('-')) i += GIT_VALUED.has(args[i]!) ? 2 : 1

  return { sub: args[i], rest: args.slice(i + 1) }
}

const shortFlags = (args: string[]) => args.filter(arg => /^-[^-]/.test(arg)).join('')

const hasFlag = (args: string[], short: string, long: string) =>
  args.includes(long) || shortFlags(args).includes(short)

/** A path with its repeated slashes, `.` and `name/..` taken out: `//` is `/`, `./../x/..` is `..`. */
function plainPath(path: string): string {
  const root = /^\/+/.test(path) ? '/' : ''
  const parts: string[] = []
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..' && parts.length > 0 && parts.at(-1) !== '..') parts.pop()
    else if (part !== '..' || root === '') parts.push(part)
  }

  // `./$f` with f unset is the folder it stands in, never the root as `$f/` is
  if (path.startsWith('./') && parts[0]?.startsWith('$')) parts.unshift('.')

  return root + parts.join('/') || (path === '' ? '' : '.')
}

/** A target an `rm -rf` must not reach: a root, a home, the whole project or a folder above it, an unset variable. */
export function isDangerousTarget(target: string): boolean {
  const t = normalize(target).replaceAll('$(pwd)', '$PWD').replaceAll(TOPLEVEL, '$PWD')
  // `$DIR/` is `/` when DIR is unset, so its slash stays
  const p = /^\$\{?\w+\}?\/*$/.test(t) ? t.replace(/\/+$/, '') : plainPath(t)

  return (
    /^(\/|\/\*|~|~\/\*|\$\{?HOME\}?(\/\*)?)$/.test(p) ||
    /^(\.|\*|\.\*|\.\.(\/\.\.)*(\/\*)?)$/.test(p) ||
    /^\/[^/]+(\/[^/]+)?(\/\*)?$/.test(p) ||
    /^(~|\$\{?HOME\}?)\/[^/]+$/.test(p) ||
    /^[A-Za-z]:(\/[^/]*)?$/.test(p) ||
    // `$DIR/` or `"$DIR"/*` with DIR unset is `/`; `${DIR:?}` refuses to expand empty
    (/^\$\{?[A-Za-z_][A-Za-z0-9_]*\}?(\/\*?)?$/.test(p) && !p.includes(':?'))
  )
}

const deny = (rule: string, words: string[], reason: string, hint: string): Verdict => ({
  rule,
  subject: words.join(' '),
  reason,
  hint,
})

export function checkDestructive(words: string[], rmMode: RmMode): Verdict | undefined {
  const [program = '', ...args] = words
  const name = basename(program)

  if (name === 'rm') {
    const end = args.indexOf('--')
    const flags = (end < 0 ? args : args.slice(0, end)).filter(arg => arg.startsWith('-'))
    const targets = args.filter((arg, i) => !(arg.startsWith('-') && (end < 0 || i < end)) && arg !== '--')
    const isRecursive = flags.includes('--recursive') || /[rR]/.test(shortFlags(flags))
    const isForced = flags.includes('--force') || shortFlags(flags).includes('f')

    if (isRecursive && isForced) {
      if (rmMode === 'any') {
        return deny('rm-rf', words, 'it force-deletes recursively', 'Delete specific files, or ask the user to run it.')
      }
      const target = targets.find(isDangerousTarget)
      if (target !== undefined) {
        return deny(
          'rm-rf',
          words,
          `it force-deletes ${target} recursively`,
          'Name a specific path inside the project, guard variables with ${VAR:?}, or ask the user to run it.',
        )
      }
    }
  }

  if (name === 'git') {
    const { sub, rest } = gitCommand(args)

    if (sub === 'push') {
      const isForced =
        rest.includes('--force') || shortFlags(rest).includes('f') || rest.some(arg => /^\+[^+]/.test(arg))
      if (isForced) {
        return deny(
          'git-force-push',
          words,
          'it force-pushes and can overwrite commits on the remote',
          'Use --force-with-lease, or ask the user.',
        )
      }
    }
    if (sub === 'push' && !rest.includes('--dry-run') && !rest.some(arg => /^-[^-o]*n/.test(arg))) {
      // `--prune` deletes what a whole set of refs is missing here; with one branch, or none named, it deletes nothing
      const isPruned = rest.includes('--prune') && rest.some(arg => /^--(?:all|branches|tags)$/.test(arg) || /^[^-].*\*/.test(arg))
      const isDeleted =
        rest.includes('--delete') || rest.includes('--mirror') || rest.some(arg => /^-[^-o]*d/.test(arg) || /^:[^:]/.test(arg))
      if (isDeleted || isPruned) {
        return deny(
          'git-push-delete',
          words,
          rest.includes('--mirror')
            ? 'it overwrites the remote with the local refs and deletes the ones missing here'
            : isPruned
              ? 'it deletes the branches or tags on the remote that are missing here'
              : 'it deletes a branch or a tag on the remote',
          'Ask the user to run it.',
        )
      }
    }
    if (sub === 'reset' && rest.includes('--hard')) {
      return deny(
        'git-reset-hard',
        words,
        'it discards uncommitted changes for good',
        'Use git stash, or ask the user.',
      )
    }
    if (sub === 'clean' && hasFlag(rest, 'f', '--force') && !hasFlag(rest, 'n', '--dry-run')) {
      return deny(
        'git-clean',
        words,
        'it deletes untracked files for good',
        'Preview with git clean -n and ask the user.',
      )
    }
  }

  if (name === 'chmod' && hasFlag(args, 'R', '--recursive') && args.some(arg => /^(0?777|a\+rwx|ugo\+rwx)$/.test(arg))) {
    return deny('chmod-777', words, 'it makes a whole tree world-writable', 'Grant the narrowest permission needed.')
  }

  if (name.startsWith('mkfs') || (name === 'dd' && args.some(arg => /^of=\/dev\//.test(arg)))) {
    return deny('disk-write', words, 'it writes a file system or raw data to a device', 'Ask the user to run it.')
  }

  return undefined
}

/** A root or a home, where a `find` that deletes is refused whatever it looks for. */
const ROOT_OR_HOME = /^(?:\/|\/\*|(?:~|\$\{?HOME\}?)(?:\/\*)?|\/root|\/(?:home|Users)(?:\/[^/]+)?|[A-Za-z]:\/?)$/

/** A folder of its own among the temporary files. */
const IN_TMP = /^(?:\/private)?(?:\/var)?\/tmp\/[^/*]+$/

/** A start `find` must not delete all under: what `rm -rf` must not reach, except a folder in `/tmp`. */
function isDangerousStart(start: string, isNarrowed: boolean): boolean {
  const path = plainPath(normalize(start))
  if (ROOT_OR_HOME.test(path)) return true

  return !isNarrowed && !IN_TMP.test(path) && isDangerousTarget(start)
}

/**
 * `find` that deletes, with `-delete` or `-exec rm`: refused under a root or a home, and under the other
 * targets of `rm-rf` when no test picks some of the files: `find . -delete`, not `find . -name '*.pyc' -delete`.
 * Another command it runs is checked as one, with the names it looks for in place of `{}`.
 */
function checkFind(words: readonly string[], policy: Policy): Verdict | undefined {
  if (basename(words[0] ?? '') !== 'find') return undefined
  const { starts, actions } = parseFind(words.slice(1))

  for (const { command, isNarrowed, names } of actions) {
    const inner = stripPrefixes(command ?? [])
    if (policy.destructive) {
      const isDeleting = command === undefined || basename(inner[0] ?? '') === 'rm'
      const start = isDeleting ? starts.find(path => isDangerousStart(path, isNarrowed)) : undefined
      if (start !== undefined) {
        return deny(
          'find-delete',
          [...words],
          `it deletes what it finds under ${start}`,
          "Start from a specific folder inside the project, or pick the files (-name '*.log'); run it with -print first, or ask the user to run it.",
        )
      }
      const verdict = checkDestructive(inner, policy.rmMode)
      if (verdict) return { ...verdict, subject: words.join(' ') }
    }
    if (policy.secrets || policy.protect.length > 0) {
      for (const file of [...names, ...starts]) {
        const verdict = checkSecretMentions(inner.map(word => word.replaceAll('{}', file)), policy)
        if (verdict) return { ...verdict, subject: words.join(' ') }
      }
    }
  }

  return undefined
}

const isDownload = (segment: Segment) => DOWNLOADERS.has(basename(stripPrefixes(segment.words)[0] ?? ''))

/** A shell's options that take a value in the next word. */
const SHELL_VALUED = /^[-+][A-Za-z]*[oO]$|^--(?:rcfile|init-file)$/

/**
 * The word a shell takes its script from, as an index into the command's
 * words: the file it is given (`bash install.sh`, `bash <(…)`), else what
 * its input is redirected from (`sh < <(…)`); for `source` and `.`, the file.
 * -1 when it reads a pipe or the terminal.
 */
function scriptWord(name: string, words: readonly string[]): number {
  if (name === 'source' || name === '.') return words.length > 1 ? 1 : -1

  let i = 1
  for (; i < words.length; i++) {
    const word = words[i]!
    if (REDIRECT.test(word)) i++
    else if (word === '--') return i + 1 < words.length ? i + 1 : -1
    else if (SHELL_VALUED.test(word)) i++
    // `-s` reads the script from the input, whatever follows
    else if (/^-[A-Za-z]*s[A-Za-z]*$/.test(word)) break
    else if (!/^[-+]/.test(word)) return i
  }

  return words.findIndex((word, at) => at > 0 && /^0?<$/.test(words[at - 1]!))
}

/** A word that is nothing but the output of a command: `"$(curl …)"`. */
const isOutput = (word: string | undefined) => word?.trim() === '$(…)'

/**
 * The word that is the whole script a shell is handed as the output of a
 * command, as an index into the command's words: `bash -c "$(…)"`,
 * `eval "$(…)"`, `sh <<< "$(…)"`; -1 without one. A script that only has one
 * in it (`bash -c "echo $(…)"`) is text of its own.
 */
function outputWord(name: string, words: readonly string[]): number {
  const inner = name === 'eval' ? undefined : innerScript(words)
  if (name === 'eval') return words.length === 2 && isOutput(words[1]) ? 1 : -1
  if (inner !== undefined) return isOutput(inner) ? words.indexOf(inner) : -1

  return words.findIndex((word, i) => words[i - 1] === '<<<' && isOutput(word))
}

/** Names of the input a pipe feeds: `source /dev/stdin`. */
const STDIN = /^(?:\/dev\/stdin|\/dev\/fd\/0|\/proc\/self\/fd\/0)$/

/** The commands whose output is all a command prints: `echo "$(…)"`, `printf '%s\n' "$(…)"`, `cat <<< "$(…)"`. */
function printedOutput(segment: Segment): Segment[] {
  const words = stripPrefixes(segment.words)
  const name = basename(words[0] ?? '')
  const from = name === 'echo' ? words.findIndex((word, i) => i > 0 && !/^-[neE]+$/.test(word)) : name === 'printf' && /^%[sb](?:\\n)?$/.test(words[1] ?? '') ? 2 : -1
  const at =
    from > 0
      ? isOutput(words[from]) && (from === words.length - 1 || REDIRECT.test(words[from + 1]!))
        ? from
        : -1
      : name === 'cat'
        ? words.findIndex((word, i) => words[i - 1] === '<<<' && isOutput(word))
        : -1

  return at < 0 ? [] : outputAt(segment, at + segment.words.length - words.length)
}

/**
 * A download that comes through a pipe: a command in it, one it was given to
 * read (`cat <(curl …) | sh`), or one it prints (`echo "$(curl …)" | sh`).
 */
function pipedDownload(segment: Segment): Segment | undefined {
  for (const source of pipedFrom(segment)) {
    // `(curl … > data.json; echo ls) | sh`: the shell gets nothing of it
    if (!printing(source).isPiped) continue
    const found = isDownload(source) ? source : [...[...(READS.get(source)?.values() ?? [])].flat(), ...printedOutput(source)].find(isDownload)
    if (found) return found
  }

  return undefined
}

/** Whether a shell, an interpreter, `source` or `.` runs what a pipe feeds it: one given a file runs that, and the pipe is its input: `… | sh build.sh`. */
function isPipeRun(name: string, words: readonly string[]): boolean {
  const script = isInterpreter(name) ? programWord(name, words) : scriptWord(name, words)
  if (script === undefined) return false

  return script < 0 ? name !== 'source' && name !== '.' : STDIN.test(words[script]!)
}

/** A command's words without its redirections, and whether what it prints still goes to the pipe. */
function printing(segment: Segment): { words: string[]; isPiped: boolean } {
  const words: string[] = []
  let isPiped = true
  const all = stripPrefixes(segment.words)
  for (let i = 0; i < all.length; i++) {
    if (REDIRECT.test(all[i]!) || all[i] === '<<<') {
      if (TAKES_OUTPUT.test(all[i]!)) isPiped = false
      i++
    } else words.push(all[i]!)
  }

  return { words, isPiped }
}

/** The backslash escapes `printf` and `echo -e` read: `\\n` is a newline. */
const unescape = (text: string) => text.replace(/\\([\s\S])/g, (_, char: string) => ANSI_ESCAPES[char] ?? char)

/** What `printf` prints: its format, used again until every value has its place. */
function formatted(format: string, values: readonly string[]): string {
  let at = 0
  let out = ''
  do {
    const from = at
    out += unescape(format).replace(/%%|%[-+ #0]*\d*(?:\.\d+)?([a-zA-Z])/g, (spec, type: string | undefined) => {
      if (type === undefined) return '%'
      const value = values[at++] ?? ''
      return type === 'b' ? unescape(value) : value
    })
    if (at === from) break
  } while (at < values.length)

  return out
}

/**
 * The text a command prints when the line itself spells it out: `echo '…'`,
 * `printf '%s\n' '…'`, `cat <<EOF`; undefined when only running it tells.
 */
function printedText(segment: Segment): string | undefined {
  const { words, isPiped } = printing(segment)
  const [program = '', ...args] = words
  const name = basename(program)
  if (!isPiped) return undefined

  if (name === 'echo') {
    let from = 0
    while (/^-[neE]+$/.test(args[from] ?? '')) from++
    const text = args.slice(from).join(' ')
    return args.slice(0, from).some(flag => flag.includes('e')) ? unescape(text) : text
  }
  if (name === 'printf') {
    const [format, ...values] = args[0] === '--' ? args.slice(1) : args
    return format === undefined || format.startsWith('-') ? undefined : formatted(format, values)
  }

  return name === 'cat' && isInputCopied(args) ? segment.heredocs.at(-1) : undefined
}

/** Whether `cat` prints its input: it is given no file, or `-` among them. */
const isInputCopied = (args: readonly string[]) => args.includes('-') || args.every(arg => arg.startsWith('-'))

/**
 * The text commands print one after the other, when the line spells it out,
 * also through a `tee` or a `cat` that pass it on as it is. What only running
 * a command tells is left out, and so is what a filter (`sed`, `base64 -d`)
 * makes of a text. Each command counts once, however many read it.
 */
function spelledOut(sources: readonly Segment[], seen = new Set<Segment>()): string | undefined {
  const texts: string[] = []
  for (const source of sources) {
    if (seen.has(source)) continue
    seen.add(source)
    const { words, isPiped } = printing(source)
    const [program = '', ...args] = words
    const isPassedOn = isPiped && (basename(program) === 'tee' || (basename(program) === 'cat' && isInputCopied(args)))
    const text = printedText(source) ?? (isPassedOn ? spelledOut(FEEDS.get(source) ?? [], seen) : undefined)
    if (text !== undefined) texts.push(text)
  }

  return texts.length > 0 ? texts.join('\n') : undefined
}

/**
 * The text a shell is handed to run as the output of commands, when the line
 * spells it out: through a pipe (`echo 'git push -f' | sh`,
 * `(cd app; echo 'git push -f') | sh`), as the script itself
 * (`eval "$(echo '…')"`, `bash -c "$(cat <<EOF …)"`) or in place of its file
 * or its input (`bash <(echo '…')`, `sh < <(echo '…')`). `sh -n` reads the
 * script and runs none of it.
 */
function printedScript(segment: Segment, words: readonly string[]): string | undefined {
  const name = basename(words[0] ?? '')
  const isShell = SHELLS.has(name)
  if (!isShell && !['eval', 'source', '.'].includes(name)) return undefined
  // Its options end at the first plain word or `--`: `bash -s -- -n` runs what it reads
  const end = words.findIndex((word, i) => i > 0 && (word === '--' || !word.startsWith('-')))
  if (isShell && words.slice(1, end < 0 ? undefined : end).some(word => /^-[A-Za-z]*n[A-Za-z]*$/.test(word))) return undefined

  const printed = (at: number) => PRINTS.get(segment)?.get(at + segment.words.length - words.length) ?? []
  const handed = outputWord(name, words)
  if (handed >= 0) return spelledOut(printed(handed))
  if (name === 'eval' || innerScript(words) !== undefined || segment.heredocs.length > 0) return undefined

  const script = scriptWord(name, words)
  if (words[script] === '<(…)') return spelledOut(printed(script))

  return isPipeRun(name, words) ? spelledOut(FEEDS.get(segment) ?? []) : undefined
}

/**
 * A shell that runs what a download prints: fed through a pipe (`curl … | sh`,
 * `wget … | sudo -E /bin/bash -s`, `curl … | tee install.sh | sh`,
 * `cat <(curl …) | sh`, `echo "$(curl …)" | sh`, `(curl … || wget …) | sh`,
 * `curl … | (cd /tmp && sh)`, `curl … | source /dev/stdin`), as a process
 * substitution in place of its script or its input (`bash <(curl …)`,
 * `sh < <(curl …)`, `source <(curl …)`), or as the script itself
 * (`bash -c "$(curl …)"`, `eval "$(curl …)"`). A shell given a script of its
 * own (`sh -c '…'`, `bash build.sh <(curl …)`, `curl … | bash build.sh`) does
 * not run what it reads. An interpreter without a program of its own is one more
 * shell: `curl … | python3 -`, but not `curl … | python3 -m json.tool`.
 */
function checkPipeToShell(segment: Segment, words: string[]): Verdict | undefined {
  const name = basename(words[0] ?? '')
  const program = programWord(name, words)
  if (!SHELLS.has(name) && !['fish', 'eval', 'source', '.'].includes(name) && program === undefined) return undefined

  const run = (download: Segment, subject: string): Verdict => ({
    rule: 'pipe-to-shell',
    subject,
    reason: 'it runs a downloaded script without review',
    hint: 'Download the script to a file, show it to the user, and run it only after they agree.',
  })

  const output = program === undefined ? outputWord(name, words) : -1
  const handed = output < 0 ? undefined : outputAt(segment, output + segment.words.length - words.length).find(isDownload)
  if (handed) return run(handed, words.join(' ').replace('$(…)', `$(${handed.words.join(' ')})`))
  if (name === 'eval' || innerScript(words) !== undefined) return undefined

  const script = program ?? scriptWord(name, words)
  const read = script < 0 ? [] : substitutedAt(segment, script + segment.words.length - words.length)
  const substituted = words[script]?.startsWith('<(…)') ? read.find(isDownload) : undefined
  if (substituted) return run(substituted, `${words[0]} <(${substituted.words.join(' ')})`)

  // `curl … | while read -r host; do sh <<EOF`: the shell reads its heredoc, not the pipe
  const piped = segment.heredocs.length === 0 && isPipeRun(name, words) ? pipedDownload(segment) : undefined

  return piped ? run(piped, `${piped.words.join(' ')} | ${words.join(' ')}`) : undefined
}

function checkWhole(command: string): Verdict | undefined {
  if (/:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/.test(command)) {
    return { rule: 'fork-bomb', subject: ':(){ :|:& };:', reason: 'it is a fork bomb', hint: 'Do not run it.' }
  }

  return undefined
}

/**
 * The file an argument names: itself, `@.env` (curl -d), `name=.env`, or
 * the file of a curl form part: `file=@.env` uploads it, `notes=<.env`
 * reads a field from it, either with a `;type=…` suffix or a quoted name.
 */
function fileOf(arg: string): string {
  const part = /^[^=]+=[@<]"?([^";]*)/.exec(arg)
  if (part) return part[1]!

  return arg.replace(/^@/, '').replace(/^[A-Za-z_]+=/, '')
}

/** curl's and wget's one-letter options that take a value, which may be attached to them: `-d@.env`, `-T.env`. */
const VALUED_SHORT: Record<string, string> = {
  curl: 'AbcCdDeEFHKmoPQrtTuUwxXyYz',
  wget: 'aABDeiIlLoOPQRtTUwX',
}

/**
 * The value an option of curl or wget carries in its own word:
 * `--post-file=.env`, `-d@.env`, `-sSFfile=@.env`. Other programs' options
 * are left alone: `rsync --exclude=.env` names the file to keep it out.
 */
function attachedValue(name: string, arg: string): string | undefined {
  const valued = Object.hasOwn(VALUED_SHORT, name) ? VALUED_SHORT[name] : undefined
  if (valued === undefined) return undefined
  const long = /^--[^=]+=(.+)$/.exec(arg)
  if (long) return long[1]
  if (!/^-[^-]/.test(arg)) return undefined
  const at = [...arg].findIndex((char, i) => i > 0 && valued.includes(char))

  return at < 0 || at === arg.length - 1 ? undefined : arg.slice(at + 1)
}

/** Options with which `git diff`, `git show` and `git log` name files and do not print what is in them. */
const NO_CONTENT = /^(?:--(?:stat|numstat|shortstat|dirstat|summary|name-only|name-status|no-patch|quiet)(?:=.*)?|-s)$/

/** Options that print the changes themselves: `git log` needs one, `git diff --stat` prints them again with one. */
const PATCH = /^(?:-p|-u|-U\d+|--unified=.*|--patch|--patch-with-stat|--patch-with-raw|--binary|-c|--cc)$/

/** Options whose next word is no file: the text `-S` and `-G` look for, a message, a date. */
const TEXT_VALUED = /^(?:-[SGOn]|--(?:grep|author|committer|since|until|after|before|format|date|max-count|skip))$/

/** `git grep`'s options that take a value in the next word, and the ones that print no line of a file. */
const GREP_VALUED = /^(?:-[ABCmefO]|--(?:max-depth|max-count|threads|context|after-context|before-context))$/
const GREP_NO_CONTENT = /^(?:-[A-Za-z]*[lLcq][A-Za-z]*|--(?:files-with-matches|files-without-match|name-only|count|quiet))$/

/** The files among git's arguments: `.env`, and what is inside a revision or a pathspec, as in `HEAD:.env`. */
function gitFiles(args: readonly string[], valued: RegExp): string[] {
  return args.flatMap((arg, at) => {
    // An option, its value, and `:!.env`, which keeps a file out
    if (arg.startsWith('-') || valued.test(args[at - 1] ?? '') || /^:(?:[!^]|\([^)]*\bexclude\b)/.test(arg)) return []
    const inside = /^(?::\([^)]*\)|[^:]*:(?:[0-3]:)?)(.+)$/.exec(arg)?.[1]
    return inside === undefined ? [arg] : [arg, inside]
  })
}

/** The files a git command prints: `show HEAD:.env`, `diff .env`, `log -p .env`, `blame .env`, `cat-file -p HEAD:.env`, `grep KEY -- .env`. */
function gitPrinted(args: readonly string[]): string[] {
  const { sub, rest } = gitCommand(args)

  if (sub === 'show' || sub === 'diff') {
    return rest.some(arg => NO_CONTENT.test(arg)) && !rest.some(arg => PATCH.test(arg)) ? [] : gitFiles(rest, TEXT_VALUED)
  }
  if (sub === 'log') {
    // `-L 1,5:.env` and `-L1,5:.env` print the lines without -p
    const ranges = rest.flatMap((arg, at) => (rest[at - 1] === '-L' ? [arg] : /^-L./.test(arg) ? [arg.slice(2)] : []))
    return [...gitFiles(ranges, TEXT_VALUED), ...(rest.some(arg => PATCH.test(arg)) ? gitFiles(rest, TEXT_VALUED) : [])]
  }
  if (sub === 'blame' || sub === 'annotate') return gitFiles(rest, TEXT_VALUED)
  if (sub === 'cat-file') {
    // `-t`, `-s` and `-e` tell the type, the size and whether it is there
    return rest.some(arg => /^-[tse]$/.test(arg)) ? [] : gitFiles(rest, TEXT_VALUED)
  }
  if (sub === 'grep') {
    if (rest.some(arg => GREP_NO_CONTENT.test(arg))) return []
    // The first plain argument is the pattern, unless -e or -f gives it
    const pattern = rest.some(arg => /^-[ef]/.test(arg)) ? -1 : rest.findIndex((arg, at) => !arg.startsWith('-') && !GREP_VALUED.test(rest[at - 1] ?? ''))
    return gitFiles(rest.slice(pattern + 1), GREP_VALUED)
  }

  return []
}

/** The files `aws s3 cp` and `mv` upload, what stands before the bucket, and one in a bucket they print: `s3://b/.env -`. */
function s3Sent(args: readonly string[]): string[] {
  const at = args.indexOf('s3')
  if (at < 0 || !/^(?:cp|mv)$/.test(args[at + 1] ?? '')) return []
  const rest = args.slice(at + 2)
  const bucket = rest.findIndex(arg => arg.startsWith('s3://'))
  if (bucket >= 0 && /^(?:-|\/dev\/(?:stdout|stderr|tty))$/.test(rest[bucket + 1] ?? '')) return [rest[bucket]!]
  // A bucket in a variable: the first plain argument is the source
  const end = bucket < 0 ? rest.findIndex(arg => !arg.startsWith('-')) + 1 : bucket

  return rest.slice(0, end).filter((arg, i) => !arg.startsWith('-') && rest[i - 1] !== '--exclude')
}

const SEARCH = { short: 'ef', long: ['--regexp', '--file'] }
const FILTER = { short: 'f', long: ['--from-file'] }

/**
 * Programs whose first plain argument is what they run, not a file they
 * read: a pattern, a script, a filter. With the options that give it
 * another way (`grep -e`, `sed -f`, `jq --from-file`), every plain argument
 * is a file.
 */
const SCRIPT_FIRST: Record<string, { short: string; long: string[] }> = {
  grep: SEARCH,
  egrep: SEARCH,
  fgrep: SEARCH,
  rg: SEARCH,
  ag: { short: '', long: [] },
  sed: { short: 'ef', long: ['--expression', '--file'] },
  awk: { short: 'ef', long: ['--file', '--source'] },
  jq: FILTER,
  yq: FILTER,
}

/**
 * Where a program's pattern, script or filter stands among its arguments:
 * `.key` in `jq .key package.json`, `\.env` in `grep -rn "\.env" src`; -1
 * when it has none. An option's value before it (`grep -A 3 TODO src`) is
 * taken for it, which leaves the real one checked as a file, as before.
 */
function scriptIndex(name: string, args: readonly string[]): number {
  const given = Object.hasOwn(SCRIPT_FIRST, name) ? SCRIPT_FIRST[name] : undefined
  if (given === undefined) return -1

  // `yq e .env x.yml`: the subcommand comes before the filter
  const first = name === 'yq' && /^(?:e|ea|eval|eval-all)$/.test(args[0] ?? '') ? 1 : 0

  for (let i = first; i < args.length; i++) {
    const arg = args[i]!
    if (arg === '--') return i + 1 < args.length ? i + 1 : -1
    if (REDIRECT.test(arg)) i++
    else if (arg.startsWith('--')) {
      if (given.long.some(option => arg === option || arg.startsWith(`${option}=`))) return -1
    } else if (/^-./.test(arg)) {
      if ([...arg.slice(1)].some(flag => given.short.includes(flag))) return -1
    } else if (!/^\d*(>>?|<)/.test(arg)) {
      return i
    }
  }

  return -1
}

/** Options whose next word is the pattern or the script itself: `grep -rne .env src`, `sed -e s/a/b/`. */
const TEXT_GIVEN: Record<string, RegExp> = {
  grep: /^(?:-[A-Za-z]*e|--regexp)$/,
  sed: /^(?:-[A-Za-z]*e|--expression)$/,
  awk: /^(?:-e|--source)$/,
}
for (const name of ['egrep', 'fgrep', 'rg']) TEXT_GIVEN[name] = TEXT_GIVEN.grep!

/** Whether the word at `index` is text or a file kept out, by the option before it: `grep -e .env`, `--exclude .env`, `zip -x .env '*.pem'`. */
function isNoFile(name: string, args: readonly string[], index: number): boolean {
  const before = args[index - 1] ?? ''
  if (/^--exclude(-dir)?$/.test(before)) return true
  // In `-fe` and `-m1e` the `e` is the value of the option before it
  if (Object.hasOwn(TEXT_GIVEN, name) && TEXT_GIVEN[name]!.test(before) && !/^-[A-Za-z]*[fmABCdD][A-Za-z]*e$/.test(before)) return true
  if (name !== 'zip' || /^(?:-|\d*[<>])/.test(args[index]!) || REDIRECT.test(before)) return false
  // zip's list goes on to the next option
  const option = args.slice(0, index).findLast(arg => arg.startsWith('-'))

  return option === '-x' || option === '--exclude'
}

/** Checks the files redirections name before the program: `< .env cat`, or with none at all: `exec 3<.env`. */
function checkLeadingRedirects(head: readonly string[], policy: Policy): Verdict | undefined {
  for (let i = 0; i < head.length - 1; i++) {
    const verdict = REDIRECT.test(head[i]!) ? checkWord(head[i + 1]!, policy) : undefined
    if (verdict) return { ...verdict, subject: head.join(' ') }
  }

  return undefined
}

export function checkSecretMentions(words: string[], policy: Policy): Verdict | undefined {
  const [program = '', ...args] = words
  const name = basename(program)
  for (const file of name === 'git' ? gitPrinted(args) : name === 'aws' ? s3Sent(args) : []) {
    const verdict = checkWord(file, policy)
    if (verdict) return { ...verdict, subject: words.join(' ') }
  }
  const isGitAdd = name === 'git' && args.includes('add')
  const destination = COPIERS.has(name) ? args.findLastIndex(arg => !arg.startsWith('-')) : -1
  const script = scriptIndex(name, args)

  for (let i = 0; i < args.length; i++) {
    // `rsync --exclude '.env*'` names the files to keep them out
    if (i === destination || i === script || isNoFile(name, args, i)) continue
    const arg = args[i]!
    const isRedirect = REDIRECT.test(arg)
    const target = isRedirect ? args[i + 1] : arg.replace(/^\d*(>>?|<)&?/, '')

    if (!isRedirect && !/^\d*(>>?|<)/.test(arg) && !FILE_TOUCHERS.has(name) && !isGitAdd) continue
    const value = target?.startsWith('-') ? attachedValue(name, target) : target
    if (value === undefined || value === '') continue

    // curl --data-urlencode name@.env sends the file as the field `name`
    const field = name === 'curl' ? /^[^=@/]*@(.+)$/.exec(value)?.[1] : undefined
    for (const file of field === undefined ? [fileOf(value)] : [fileOf(value), field]) {
      const verdict = checkWord(file, policy)
      if (verdict) return { ...verdict, subject: words.join(' ') }
    }
  }

  return undefined
}

/**
 * Checks a whole Bash command line; the first rule that fires wins. What a
 * shell is handed to run (`bash -c "…"`, `eval "…"`, `bash <<EOF`,
 * `echo "…" | sh`, `eval "$(echo "…")"`) is checked as a command line of its own.
 */
export function checkCommand(command: string, policy: Policy, depth = 0): Verdict | undefined {
  for (const { source, pattern } of policy.commands) {
    if (pattern.test(command)) {
      return {
        rule: 'blocked-command',
        subject: command,
        reason: `it matches the blocked pattern /${source}/`,
        hint: 'Find another way, or ask the user to run it.',
      }
    }
  }

  if (policy.destructive) {
    const whole = checkWhole(command)
    if (whole) return whole
  }

  for (const segment of parseBash(command)) {
    const words = stripPrefixes(segment.words)
    const isFilesChecked = policy.secrets || policy.protect.length > 0
    const redirected = isFilesChecked ? checkLeadingRedirects(segment.words.slice(0, segment.words.length - words.length), policy) : undefined
    if (redirected) return redirected
    if (words.length === 0) continue
    const verdict =
      (policy.destructive ? (checkDestructive(words, policy.rmMode) ?? checkPipeToShell(segment, words)) : undefined) ??
      (isFilesChecked ? checkSecretMentions(words, policy) : undefined) ??
      checkFind(words, policy)
    if (verdict) return verdict

    if (depth >= MAX_DEPTH) continue
    const printed = printedScript(segment, words)
    const inner = printed ?? innerScript(words)
    const scripts = inner !== undefined ? [inner] : SHELLS.has(basename(words[0]!)) ? segment.heredocs : []
    for (const script of scripts) {
      const nested = checkCommand(script, policy, depth + 1)
      if (nested) return nested
    }
  }

  return undefined
}

/** The text the model receives in place of the tool's result. */
export function denyMessage(verdict: Verdict): string {
  return `guard blocked this (${verdict.rule}): ${verdict.reason}. ${verdict.hint}`
}

/** The active rules, one per line, for /guard. */
export function describePolicy(policy: Policy): string[] {
  const lines: string[] = []
  if (policy.destructive) {
    lines.push(
      `destructive commands: rm -rf (${policy.rmMode === 'any' ? 'any target' : 'dangerous targets'}), git push --force, --delete and --mirror, git reset --hard, git clean -f, chmod -R 777, mkfs/dd to devices, curl|sh, curl|python`,
    )
  }
  if (policy.destructive) lines.push('find -delete and -exec rm on a root or a home, or on a whole project')
  if (policy.secrets) lines.push(`secret files: ${SECRET_GLOBS.join(', ')} (except ${SECRET_EXCEPTIONS.join(', ')})`)
  if (policy.protect.length > 0) lines.push(`protected paths: ${policy.protect.map(({ source }) => source).join(', ')}`)
  if (policy.commands.length > 0) lines.push(`blocked patterns: ${policy.commands.map(({ source }) => `/${source}/`).join(', ')}`)
  if (policy.allow.length > 0) lines.push('allowed paths override the file rules')
  if (lines.length === 0) lines.push('no rules are on')

  return lines
}
