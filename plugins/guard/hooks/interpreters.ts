// Interpreters that run what they read when they are given no program:
// `curl … | python3` runs the download as `curl … | sh` does.

type Interpreter = {
  /** Letters that give the program another way, or run none: `-c`, `-m`, `--version`'s `-V`. */
  own: string
  /** Letters that take a value: the rest of the word, or the next one. */
  valued: string
  /** Letters that take the rest of the word, if anything: `-i.bak`, `-MList::Util`. */
  attached: string
  /** Long options that give the program another way, or run none. */
  ownLong: RegExp
  /** Long options that take a value in the next word. */
  valuedLong: RegExp
}

const NONE = /^$/

const INTERPRETERS: Record<string, Interpreter> = {
  python: { own: 'cmVh?', valued: 'WX', attached: '', ownLong: /^--(?:version|help.*)$/, valuedLong: /^--check-hash-based-pycs$/ },
  node: {
    own: 'epcvh',
    valued: 'rC',
    attached: '',
    ownLong: /^--(?:eval|print|check|version|help|test|run|watch-path|v8-options|completion-bash)(?:=.*)?$/,
    valuedLong: /^--(?:require|import|loader|experimental-loader|conditions|input-type|title|env-file|env-file-if-exists)$/,
  },
  perl: { own: 'eEcvVh?', valued: 'I', attached: 'iMmFDdx', ownLong: /^--(?:version|help)$/, valuedLong: NONE },
  ruby: { own: 'ecvhy', valued: 'IrCE', attached: 'iFKxTW', ownLong: /^--(?:version|help|copyright|yydebug)$/, valuedLong: /^--(?:encoding|external-encoding|internal-encoding)$/ },
  php: { own: 'rBREFfimvhlswS', valued: 'cdzt', attached: '', ownLong: /^--(?!no-php-ini$|php-ini|define)/, valuedLong: /^--(?:php-ini|define)$/ },
}
INTERPRETERS.pypy = INTERPRETERS.python!
INTERPRETERS.nodejs = INTERPRETERS.node!

/** The interpreter a program's name stands for: `python3.12`, `php8.3`, `node.exe`. */
function interpreterOf(name: string): Interpreter | undefined {
  const plain = name.toLowerCase().replace(/\.exe$/, '').replace(/[\d.]+$/, '')

  return Object.hasOwn(INTERPRETERS, plain) ? INTERPRETERS[plain] : undefined
}

export const isInterpreter = (name: string) => interpreterOf(name) !== undefined

/**
 * Where an interpreter's program stands among the command's words: the file
 * (`python3 app.py`, `node <(…)`) or what its input is redirected from; -1
 * when it reads the program from a pipe (`python3`, `node -`, `php -- --quiet`);
 * undefined when it is given one in its options, or runs none.
 */
export function programWord(name: string, words: readonly string[]): number | undefined {
  const known = interpreterOf(name)
  if (known === undefined) return undefined
  const input = words.findIndex((_, at) => at > 1 && /^0?<$/.test(words[at - 1]!))

  for (let i = 1; i < words.length; i++) {
    const word = words[i]!
    if (word === '<<<' || /^(?:\d*|&)(?:>>?\|?|<>?)&?$/.test(word)) i++
    else if (word === '-') return input
    // What follows php's `--` are arguments; for the others it is the file
    else if (word === '--') return known === INTERPRETERS.php || i + 1 >= words.length ? input : words[i + 1] === '-' ? input : i + 1
    else if (word.startsWith('--')) {
      if (known.ownLong.test(word)) return undefined
      if (known.valuedLong.test(word)) i++
    } else if (word.startsWith('-')) {
      for (let at = 1; at < word.length; at++) {
        const letter = word[at]!
        if (known.own.includes(letter)) return undefined
        if (known.attached.includes(letter)) break
        if (known.valued.includes(letter)) {
          if (at === word.length - 1) i++
          break
        }
      }
    } else return i
  }

  return input
}
