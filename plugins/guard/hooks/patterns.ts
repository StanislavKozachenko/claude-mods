// Shell patterns against the guard's globs, as pure functions: whether a word
// such as `.env*`, `~/.aws/cred*` or `id_?sa` is aimed at a file a glob covers.
// Nothing is expanded against the disk: what the pattern could name counts.

/** One position of a pattern: the characters it takes (`chars`, or all but `not`), once or any number of times. */
export type Piece = { chars?: string; not?: string; isMany?: true }

const one = (char: string): Piece => ({ chars: char.toLowerCase() })

const isFixed = (piece: Piece) => piece.chars?.length === 1 && piece.chars !== '/'

/** Whether two positions can take the same character. */
function meet(a: Piece, b: Piece): boolean {
  if (a.chars !== undefined && b.chars !== undefined) return [...a.chars].some(char => b.chars!.includes(char))
  if (a.chars !== undefined) return [...a.chars].some(char => !(b.not ?? '').includes(char))
  if (b.chars !== undefined) return [...b.chars].some(char => !(a.not ?? '').includes(char))

  return true
}

/**
 * A glob of the guard's (`globToRegExp` reads the same ones) as positions:
 * `*` and `?` stay within a path segment, `**` crosses them.
 */
export function globPieces(glob: string): Piece[] {
  const g = glob.replace(/\\/g, '/').replace(/^\.\//, '')
  const pieces: Piece[] = []

  for (let i = 0; i < g.length; i++) {
    const char = g[i]!
    if (char === '*' && g[i + 1] === '*') {
      i++
      if (g[i + 1] === '/') i++
      pieces.push({ not: '', isMany: true })
    } else if (char === '*') {
      pieces.push({ not: '/', isMany: true })
    } else if (char === '?') {
      pieces.push({ not: '/' })
    } else {
      pieces.push(one(char))
    }
  }

  return pieces
}

/** `a{b,c}d` as Bash expands it: `abd`, `acd`. At most `max` words; what is left over stays as written. */
export function expandBraces(word: string, max = 32): string[] {
  const done: string[] = []
  const open = [word]

  while (open.length > 0 && done.length + open.length < max) {
    const next = open.shift()!
    const group = /\{([^{}]*,[^{}]*)\}/.exec(next)
    if (group === null) {
      done.push(next)
      continue
    }
    for (const option of group[1]!.split(',')) open.push(next.slice(0, group.index) + option + next.slice(group.index + group[0].length))
  }

  return [...done, ...open]
}

/** The characters of a bracket expression's body: `a-c_` is `abc_`. */
function setChars(body: string): string {
  let chars = ''
  for (let i = 0; i < body.length; i++) {
    const from = body.charCodeAt(i)
    const to = body[i + 1] === '-' && i + 2 < body.length ? body.charCodeAt(i + 2) : from
    if (to > from && to - from < 128) {
      for (let code = from; code <= to; code++) chars += String.fromCharCode(code)
      i += 2
    } else {
      chars += body[i]
    }
  }

  return chars.toLowerCase()
}

/**
 * One path segment of a shell pattern, in each way it can be read. A leading
 * wildcard takes no leading dot (`*rc` is not `.npmrc`), so a leading `*` is
 * either nothing or starts with another character.
 */
function segmentPieces(segment: string): Piece[][] {
  const pieces: Piece[] = []

  for (let i = 0; i < segment.length; i++) {
    const char = segment[i]!
    const dotless = pieces.length === 0 ? '/.' : '/'
    const close = char === '[' ? segment.indexOf(']', i + 2) : -1

    if (char === '*') {
      if (pieces.at(-1)?.isMany !== true) pieces.push({ not: '/', isMany: true })
    } else if (char === '?') {
      pieces.push({ not: dotless })
    } else if (close > 0) {
      const isNegated = segment[i + 1] === '!' || segment[i + 1] === '^'
      const chars = setChars(segment.slice(i + (isNegated ? 2 : 1), close))
      pieces.push(isNegated ? { not: chars + dotless } : { chars })
      i = close
    } else {
      pieces.push(one(char))
    }
  }

  const [first, ...rest] = pieces
  if (first?.isMany !== true) return [pieces]
  const filled = [{ not: '/.' }, first, ...rest]

  return rest.length === 0 || rest[0]!.chars === '.' ? [filled] : [rest, filled]
}

/** The most ways one word is read in. */
const MAX_READINGS = 16

/** A shell pattern from each of its path segments on, as a glob is matched: `a/b*` is `a/b*` and `b*`. */
function suffixes(word: string): Piece[][] {
  const segments = word.replace(/\\/g, '/').split('/').map(segmentPieces)
  const all: Piece[][] = []

  for (let from = 0; from < segments.length; from++) {
    let readings: Piece[][] = [[]]
    for (const [i, variants] of segments.slice(from).entries()) {
      readings = readings.flatMap(head => variants.map(tail => [...head, ...(i > 0 ? [one('/')] : []), ...tail])).slice(0, MAX_READINGS)
    }
    all.push(...readings)
  }

  return all
}

/**
 * The most fixed characters of `pattern` that fall on fixed characters of
 * `glob` in a name both take, or -1 when no name is taken by both.
 */
function shared(pattern: readonly Piece[], glob: readonly Piece[]): number {
  const width = glob.length + 1
  const best = new Array<number>((pattern.length + 1) * width).fill(-1)
  best[0] = 0
  const reach = (i: number, j: number, score: number) => {
    if (score > best[i * width + j]!) best[i * width + j] = score
  }

  for (let i = 0; i <= pattern.length; i++) {
    for (let j = 0; j <= glob.length; j++) {
      const score = best[i * width + j]!
      if (score < 0) continue
      const a = pattern[i]
      const b = glob[j]
      if (a?.isMany) reach(i + 1, j, score)
      if (b?.isMany) reach(i, j + 1, score)
      if (a === undefined || b === undefined || !meet(a, b) || (a.isMany && b.isMany)) continue
      reach(a.isMany ? i : i + 1, b.isMany ? j : j + 1, score + (isFixed(a) && isFixed(b) ? 1 : 0))
    }
  }

  return best[best.length - 1]!
}

/**
 * Whether a shell pattern is aimed at what a glob covers: some name is taken
 * by both, and the pattern spells out at least half of the glob's own
 * characters (two at least). `.env*`, `.en?`, `~/.aws/cred*` and `id_*` are
 * aimed at `.env`, `.aws/credentials` and `id_rsa`. A pattern that only
 * happens to reach such a file is not: `*`, `src/*` and `README*` could name
 * `server.pem`, and `*.json` could name `credentials.tfrc.json`, as any wide
 * pattern could.
 */
export function isAimedAt(word: string, glob: readonly Piece[]): boolean {
  const fixed = glob.filter(isFixed).length
  const needed = Math.min(fixed, Math.max(2, Math.ceil(fixed / 2)))

  return suffixes(word).some(pattern => shared(pattern, glob) >= needed)
}
