// What a `find` command does to what it finds, read from its expression.

/** Something `find` does: `-delete`, or a command it runs with `-exec` and the like. */
export type FindAction = {
  /** The command's words; undefined for `-delete`. */
  command?: string[]
  /** Whether a test before it picks files by name, age, size or the like, and not all there are. */
  isNarrowed: boolean
  /** The patterns of the names it picks: `.env` of `-name .env`. */
  names: string[]
}

export type Find = { starts: string[]; actions: FindAction[] }

/** Tests that look for a name, a path, or what a link names. */
const NAME_TESTS = /^-(?:i?name|i?path|i?wholename|i?regex|i?lname)$/
/** Other tests that pick some files of many: by age, size, owner, inode. */
const PICKING_TESTS = /^-(?:[amc](?:time|min)|[ac]?newer|newer[aBcm][aBcmt]|size|used|user|group|uid|gid|inum|samefile)$/
/** The rest of what takes a value. */
const VALUED = /^-(?:type|xtype|maxdepth|mindepth|perm|links|fstype|regextype|context|printf|fprint0?|fls)$/
const RUNNERS = /^-(?:exec|execdir|ok|okdir)$/

/** A pattern every name matches: `*`, `*.*`, `./*`. */
const isAnything = (pattern: string) => /^[.*/?]*$/.test(pattern)

type Picked = Pick<FindAction, 'isNarrowed' | 'names'>

/** What the tests of one `-a` chain pick together: any of them narrows it. */
const both = (tests: readonly Picked[]): Picked => ({ isNarrowed: tests.some(test => test.isNarrowed), names: tests.flatMap(test => test.names) })

/** Reads the arguments of `find`: where it starts, and its actions with the tests that lead to each. */
export function parseFind(args: readonly string[]): Find {
  let i = 0
  while (/^-(?:[HLP]+|O\d*|D|[EXdsx]+)$/.test(args[i] ?? '')) i += args[i] === '-D' ? 2 : 1
  const starts: string[] = []
  // BSD's `-f path` names a start too
  for (; i < args.length && !/^(?:-.*|[(!,])$/.test(args[i]!); i++) starts.push(args[i]!)

  const actions: FindAction[] = []
  // The open parentheses, the whole expression first: the chain being read, and those before its `-o`
  const levels: { chain: Picked[]; others: Picked[]; isNegated: boolean }[] = [{ chain: [], others: [], isNegated: false }]
  let isNegated = false

  for (; i < args.length; i++) {
    const arg = args[i]!
    const level = levels.at(-1)!
    if (arg === '!' || arg === '-not') {
      isNegated = !isNegated
      continue
    }
    if (arg === '(') levels.push({ chain: [], others: [], isNegated })
    else if (arg === ')') {
      if (levels.length > 1) {
        levels.pop()
        const branches = [...level.others, both(level.chain)]
        if (!level.isNegated) {
          levels.at(-1)!.chain.push({ isNarrowed: branches.every(branch => branch.isNarrowed), names: branches.flatMap(branch => branch.names) })
        }
      }
    } else if (arg === '-o' || arg === '-or' || arg === ',') {
      level.others.push(both(level.chain))
      level.chain = []
    } else if (NAME_TESTS.test(arg)) {
      const pattern = args[++i] ?? ''
      if (!isNegated) level.chain.push({ isNarrowed: !isAnything(pattern), names: isAnything(pattern) ? [] : [pattern] })
    } else if (PICKING_TESTS.test(arg)) {
      i++
      if (!isNegated) level.chain.push({ isNarrowed: true, names: [] })
    } else if (arg === '-empty') {
      if (!isNegated) level.chain.push({ isNarrowed: true, names: [] })
    } else if (VALUED.test(arg)) i++
    else if (arg === '-fprintf') i += 2
    else if (arg === '-delete') actions.push(both(levels.flatMap(open => open.chain)))
    else if (RUNNERS.test(arg)) {
      const command: string[] = []
      for (i++; i < args.length && args[i] !== ';' && !(args[i] === '+' && args[i - 1] === '{}'); i++) command.push(args[i]!)
      actions.push({ command, ...both(levels.flatMap(open => open.chain)) })
    }
    isNegated = false
  }

  return { starts: starts.length > 0 ? starts : ['.'], actions }
}
