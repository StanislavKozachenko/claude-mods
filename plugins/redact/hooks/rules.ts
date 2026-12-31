// What a secret looks like and how a row's blocks are rewritten, as pure
// functions: no `$`, so tests call them directly.

export type Rule = {
  /** What the placeholder names: `[redacted:<kind>]`. */
  kind: string
  /**
   * Global. Without groups the whole match is the secret; with named groups
   * `pre` and `post` around `secret`, only the secret is replaced.
   */
  pattern: RegExp
}

export type Hits = Record<string, number>

const NAME_WORD = String.raw`(?:SECRET|TOKEN|PASSWORD|PASSWD|PASSPHRASE|API_?KEY|PRIVATE_?KEY|ACCESS_?KEY|AUTH_?KEY|CLIENT_SECRET|CREDENTIALS?)`
const KEY_WORD = String.raw`(?:secret|token|password|passwd|passphrase|api[_-]?key|private[_-]?key|access[_-]?key|auth[_-]?key|client[_-]?secret|credentials?)`

/**
 * A name that holds a secret word: a whole run of name characters, checked
 * for the word once. What follows a name in every rule (a quote, a space,
 * `=`, `:`) is not a name character, so the name always ends where its run
 * does; `[…]*word[…]*` matched the same names, but went over the run's tail
 * again for every secret word in it.
 */
const named = (word: string) => String.raw`(?=[A-Za-z0-9_.-]*${word})[A-Za-z0-9_.-]+`
const SECRET_NAME = named(NAME_WORD)
const SECRET_KEY = named(KEY_WORD)

/**
 * The `-` a line prefix may end at, among the many a line can hold: one a name
 * cannot follow at once (`compose.yml-  - KEY=…`), one before `export` or
 * `set`, or the first of its run of name characters. A name after a later `-`
 * of the run is the tail of the name after the first, with the same value, so
 * nothing more is found there; trying each made a long run with a secret word
 * in it quadratic, as every try reads the run to its end.
 */
const PREFIX_DASH = String.raw`-(?:(?![A-Za-z0-9_.-])|(?=(?:export|set)[ \t])|(?<=(?:^|[^A-Za-z0-9_.-])[A-Za-z0-9_.]*-))`

/**
 * What a tool puts before a file's line: a line number (Read, `cat -n`:
 * `     2→`, `2\t`) or a path with or without one (Grep, `grep -rn`:
 * `.env:2:`, `C:\app\.env-3-` on a context line, `.env:`).
 */
const LINE_PREFIX = String.raw`(?:[ \t]*\d+(?:\t|→|:)|(?:[A-Za-z]:)?[^\s:]*?(?:[:-]\d+)?(?::|${PREFIX_DASH}))?`

/**
 * What stands before a line in a log: the service `docker compose logs` names
 * (`web-1  | `), a timestamp (`logs -t`), or both.
 */
const LOG_PREFIX = String.raw`(?:[A-Za-z0-9][\w.-]*[ \t]*\|[ \t]+)?(?:\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:?\d\d)[ \t]+)?`

/** What stands between two words of a `.netrc`: spaces, or a line break and what a tool puts before the next line. */
const NETRC_GAP = String.raw`(?:[ \t]+|\r?\n(?:[ \t]*\d+(?:\t|→|:)|[^\s:]*(?::(?:\d+:)?|-\d+-))?[ \t]*)`

const COOKIE_START = String.raw`(?:(?<![\w-])|(?<=-\d+-))`
const COOKIE_NAME = String.raw`[\w!#$%&*+.^|~-]+`
const COOKIE_VALUE = String.raw`(?:"[^\s"']+"|(?:[^\s;,"'\`<>]|,(?=[^\s"'\`]))+)`
const COOKIE_PAIR = `${COOKIE_NAME}=${COOKIE_VALUE}`

/** Keys that stand beside the password in an ADO.NET, ODBC or Npgsql connection string. */
const CONNECTION_KEY = String.raw`(?:Server|Host|Data Source|Address|Port|Database|Initial Catalog|User ?Id|User ?Name|User|Uid|Driver|Provider|Persist Security Info|Integrated Security|Trusted_Connection|Encrypt|TrustServerCertificate|MultipleActiveResultSets|SSL ?Mode|Pooling|(?:Connect(?:ion)? )?Timeout)`

const KEY_BEGIN = String.raw`-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----`

/**
 * What follows a key's first line, by line: base64, a header, or nothing,
 * after what a tool puts before a line (`2→`, `id_rsa:2:`). A line break may
 * be the `\\n` of a JSON string. A line of fewer than 16 characters counts
 * at the end of the text only, where the output was cut.
 */
const KEY_LINE = String.raw`(?:\\r)?(?:\\n|\r?\n)(?:[ \t]*\d+(?:\t|→|:)|[^\s:\\]*(?::(?:\d+:)?|-\d+-))?[ \t]*(?:[A-Za-z0-9+/=]{16,}|[A-Za-z0-9+/=]+(?=\s*$)|(?:Proc-Type|DEK-Info|Version|Comment|Hash):[^\r\n\\]*|(?=[\r\n\\]))`

/**
 * The private part of a PuTTY key: `Private-Lines: 8`, as many lines of base64,
 * and the MAC, which tells a right guess of the passphrase from a wrong one. A line may
 * have what a tool puts before it, and its break may be the `\\n` of a JSON
 * string. A line of fewer than 16 characters counts as the last only.
 */
const PPK_BREAK = String.raw`(?:\\r)?(?:\\n|\r?\n)(?:[ \t]*\d+(?:\t|→|:)|(?!Private-MAC:)[^\s:\\]*(?::(?:\d+:)?|-\d+-))?[ \t]*`
const PPK_MAC = String.raw`Private-MAC:[ \t]*[0-9a-f]+`
const PPK_LINE = String.raw`(?:[A-Za-z0-9+/=]{16,}|[A-Za-z0-9+/=]+(?=\s*$|${PPK_BREAK}Private-MAC:))`

/** Well-known formats: precise enough to redact wherever they appear. */
export const FORMAT_RULES: Rule[] = [
  { kind: 'private-key', pattern: new RegExp(String.raw`${KEY_BEGIN}[\s\S]*?-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----`, 'g') },
  // Cut before its last line: `head -20 key.pem`, a part of a file, a long output
  { kind: 'private-key', pattern: new RegExp(`${KEY_BEGIN}(?:${KEY_LINE})+`, 'g') },
  { kind: 'private-key', pattern: new RegExp(String.raw`(?<pre>Private-Lines:[ \t]*\d+${PPK_BREAK})(?<secret>[A-Za-z0-9+/=]{16,}(?:${PPK_BREAK}${PPK_LINE})*(?:${PPK_BREAK}${PPK_MAC})?)`, 'g') },
  { kind: 'aws-access-key', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { kind: 'aws-secret-key', pattern: /(?<pre>aws_secret_access_key["']?\s*[=:]\s*["']?)(?<secret>[A-Za-z0-9/+=]{40})/gi },
  { kind: 'github-token', pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/g },
  { kind: 'gitlab-token', pattern: /\bgl(?:pat|dt|rt|rtr|cbt|ptt|ft|imt|agent|oas|soat)-[A-Za-z0-9_-]{20,}/g },
  { kind: 'anthropic-key', pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { kind: 'openai-key', pattern: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{32,}/g },
  { kind: 'slack-token', pattern: /\bxox[abposr]-[A-Za-z0-9-]{10,}/g },
  { kind: 'slack-token', pattern: /\bxapp-\d-[A-Z0-9]+-\d+-[A-Za-z0-9]{32,}/g },
  // Who has the URL can post to the channel; Slack's docs write its last part as X's
  { kind: 'slack-webhook', pattern: /(?<pre>\bhooks\.slack\.com\/services\/)(?<secret>T[A-Z0-9]+\/B[A-Z0-9]+\/(?!X+\b)[A-Za-z0-9]{16,})/g },
  { kind: 'stripe-key', pattern: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g },
  { kind: 'google-api-key', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { kind: 'npm-token', pattern: /\bnpm_[A-Za-z0-9]{36}\b/g },
  { kind: 'pypi-token', pattern: /\bpypi-[A-Za-z0-9_-]{50,}/g },
  { kind: 'jwt', pattern: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g },
  // `postgres://app:pw@db`, and with no user name, as Redis writes it: `redis://:pw@cache:6379`.
  // A user name a rule above replaced is one whole placeholder, never split at its `:`.
  // A password may hold an `@` as it is: the last one before the path ends it.
  // The scheme is read from the start of its run only: from each word in it, a long
  // run of `a-b-c…` was read to its end once per word
  { kind: 'url-password', pattern: /(?<pre>(?<![a-z0-9+.-])[a-z0-9+.-]+:\/\/(?:\[redacted:[a-z-]+\]|(?!\[redacted:)[^\s:/@])*:)(?<secret>[^\s@/]+(?:@[^\s@/?#"'`,;<>]+)*)(?<post>@)/gi },
  { kind: 'auth-header', pattern: /(?<pre>\bAuthorization["']?\s*[:=]\s*["']?(?:Bearer|Basic|Token|ApiKey)\s+)(?<secret>[A-Za-z0-9._~+/=-]{12,})/gi },
  // `Cookie: sid=…; theme=dark` whole, and the pair a `Set-Cookie:` sets, its attributes left.
  // On a grep context line the name follows the line number's dash: `req.http-3-Cookie: …`
  { kind: 'cookie', pattern: new RegExp(String.raw`(?<pre>${COOKIE_START}Cookie["']?[ \t]*:[ \t]*["']?)(?<secret>${COOKIE_PAIR}(?:;[ \t]*${COOKIE_PAIR})*)`, 'gi') },
  { kind: 'cookie', pattern: new RegExp(String.raw`(?<pre>${COOKIE_START}Set-Cookie["']?[ \t]*:[ \t]*["']?${COOKIE_NAME}=)(?<secret>${COOKIE_VALUE})`, 'gi') },
  // `Server=db;User Id=sa;Password=…;`: only next to another key of a connection string,
  // as `;password=…;` alone is also how minified code assigns
  { kind: 'connection-password', pattern: new RegExp(String.raw`(?<pre>(?=(?:Password|Pwd)[ \t]*=)(?<=(?<![A-Za-z])${CONNECTION_KEY}[ \t]*=[^;"'\r\n]*;[ \t]*)(?:Password|Pwd)[ \t]*=[ \t]*["']?)(?<secret>[^\s;"']+)`, 'gi') },
  { kind: 'connection-password', pattern: new RegExp(String.raw`(?<pre>(?<=^|[\s"';])(?:Password|Pwd)[ \t]*=[ \t]*["']?)(?<secret>[^\s;"']+)(?=["']?;[ \t]*${CONNECTION_KEY}[ \t]*=)`, 'gim') },
  { kind: 'huggingface-token', pattern: /\bhf_[A-Za-z0-9]{30,}\b/g },
  { kind: 'digitalocean-token', pattern: /\bdo[opr]_v1_[a-f0-9]{64}\b/g },
  { kind: 'sendgrid-key', pattern: /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/g },
  { kind: 'azure-storage-key', pattern: /(?<pre>\bAccountKey=)(?<secret>[A-Za-z0-9+/]{86}==)/g },
  // A SAS URL's signature: `…?sv=2022-11-02&ss=b&…&sig=abc%2Fdef%3D`
  { kind: 'azure-sas', pattern: /(?<pre>[?&]sig=)(?<secret>[A-Za-z0-9%+/=]{40,})/g },
  { kind: 'shopify-token', pattern: /\bshp(?:at|ca|pa|ss)_[a-fA-F0-9]{32}\b/g },
  { kind: 'vault-token', pattern: /\bhv[sbr]\.[A-Za-z0-9_-]{24,}/g },
  { kind: 'atlassian-token', pattern: /\bATATT3[A-Za-z0-9_=-]{60,}/g },
  { kind: 'databricks-token', pattern: /\bdapi[a-f0-9]{32}(?:-\d)?\b/g },
  { kind: 'docker-token', pattern: /\bdckr_(?:pat|oat)_[A-Za-z0-9_-]{27,}/g },
  { kind: 'grafana-token', pattern: /\bglsa_[A-Za-z0-9]{32}_[a-f0-9]{8}\b/g },
  { kind: 'groq-key', pattern: /\bgsk_[A-Za-z0-9]{50,}\b/g },
  { kind: 'xai-key', pattern: /\bxai-[A-Za-z0-9]{70,}\b/g },
  { kind: 'linear-key', pattern: /\blin_(?:api|oauth)_[A-Za-z0-9]{40,}\b/g },
  { kind: 'notion-token', pattern: /\bntn_[A-Za-z0-9]{40,}\b/g },
  { kind: 'supabase-key', pattern: /\bsbp_[a-f0-9]{40}\b/g },
  { kind: 'stripe-webhook-secret', pattern: /\bwhsec_[A-Za-z0-9+/=]{32,}/g },
  { kind: 'age-key', pattern: /\bAGE-SECRET-KEY-1[0-9A-Z]{58}\b/g },
  // Who has the URL can post to the channel, as with Slack's
  { kind: 'discord-webhook', pattern: /(?<pre>\bdiscord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d{17,20}\/)(?<secret>[A-Za-z0-9_-]{60,})/g },
  { kind: 'telegram-bot-token', pattern: /\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/g },
]

/** How a value a program fills in starts: `${token}`, `$(pass db)`, `{token}`, `<token>`, `%s`. */
const TEMPLATED = String.raw`(?:\$[{(]|\{[^{}\s]*\}|<[^<>\s]*>|%[sd(]|\{\{)`

/** What a diff puts before an added line, and `curl -v` before a header; the `-` of a removed one ends a line prefix. */
const LINE_MARK = '[+<>]?'

/** What stands between a name and its quoted value: `:`, `=`, `:=`, `=>`, and a type before the `=`. */
const ASSIGNS = String.raw`(?:=>|:=|:[ \t]*[A-Za-z_][\w.]*\??[ \t]*=|[:=])`

/** What starts a variable's name inside a line: a space, a separator, `Environment=`, or the end of a colour code. */
const INLINE_START = String.raw`(?<=[\s;|(=]|\x1b\[[\d;]*m)`

/** A line break between the two halves of a pair, and what a tool puts before the next line. */
const PAIR_GAP = String.raw`[ \t]*(?:,[ \t]*)?(?:\r?\n(?:[ \t]*\d+(?:\t|→|:)|[^\s:]*(?::(?:\d+:)?|-\d+-))?[ \t]*)?`

/**
 * Values under a secret-looking name: catch what has no known format. The
 * groups `name` (the name) and `eq` (the `=` with its spacing) let
 * isNotSecretValue tell a value from code and from a name that only points at one.
 * The two line rules look for a secret word in the line first, so a line
 * without one is not tried from each `-` and `:` a line prefix could end at.
 */
export const GENERIC_RULES: Rule[] = [
  // .env, shell, cmd and .properties style: DB_PASSWORD=..., export API_KEY="...",
  // set TOKEN=..., spring.datasource.password=..., a compose list item
  // `- POSTGRES_PASSWORD=...`; also as a line of Read or cat -n (`2→`), or of
  // Grep or grep -n (`.env:2:`). A `#` inside a value is part of it, as in a shell
  {
    kind: 'secret-value',
    pattern: new RegExp(
      String.raw`(?<pre>^(?=.*${NAME_WORD})${LINE_PREFIX}${LOG_PREFIX}${LINE_MARK}[ \t]*(?:-[ \t]+["']?)?(?:(?:export|set)[ \t]+)?(?<name>${SECRET_NAME})(?<eq>[ \t]*=[ \t]*)["']?)(?<secret>[^\s"'#][^\s"']*)`,
      'gim',
    ),
  },
  // The whole of a quoted string, as `docker inspect` lists the environment: "DB_PASSWORD=..."
  { kind: 'secret-value', pattern: new RegExp(String.raw`(?<pre>["'](?<name>${SECRET_NAME})=)(?<secret>[^\s"'\\]+)(?<post>["'])`, 'gi') },
  // JSON, YAML, code: "apiKey": "...", password: '...', token = "...", with a type
  // `apiKey: string = '...'`, Go's `token := "..."`, PHP's 'password' => '...', and
  // JSON in a JSON string, its quotes escaped: \"apiKey\": \"...\". The
  // name starts where its run of name characters does: a start further in
  // matches nothing more, and trying each made a long run quadratic.
  { kind: 'secret-value', pattern: new RegExp(String.raw`(?<pre>["']?(?<![A-Za-z0-9_.-])(?<name>${SECRET_KEY})(?:\\*["'])?[ \t]*${ASSIGNS}[ \t]*\\*["'])(?<secret>(?:[^"'\s\\]|\\+(?!["'\\]))+)(?<post>\\*["'])`, 'gi') },
  // A query parameter or a form field: `?access_token=…`, `&client_secret=…`,
  // `&X-Amz-Signature=…`. Page tokens are positions in a list, needed to read on
  {
    kind: 'secret-value',
    pattern: new RegExp(
      String.raw`(?<pre>(?:\?|(?<!&)&(?:amp;)?)(?![\w.-]*(?:page|next|continuation|cursor))(?<name>(?=[\w.-]*(?:${KEY_WORD}|signature|passw|pwd))[\w.-]+)=)(?!${TEMPLATED})(?<secret>[^\s&#"'\`<>;,)\]}]+)`,
      'gi',
    ),
  },
  // A command line: `--password hunter2`, `--db-password=…`. After a space, a word of
  // letters alone is prose or a help text (`--password string`, `--password DB_PASS`)
  {
    kind: 'secret-value',
    pattern: new RegExp(
      String.raw`(?<pre>(?<![\w-])--(?:[a-z0-9]+-)*(?:password|passwd|passphrase)(?:=["']?|[ \t]+["']|[ \t]+(?![A-Za-z_]+(?![^\s"'\`,;.:)\]])|-)))(?!${TEMPLATED})(?<secret>(?<=["'])[^"'\r\n]+(?=["'])|[^\s"'\`]+)`,
      'gi',
    ),
  },
  // A variable inside a line: `ENV DB_PASSWORD=…` of a Dockerfile, `Environment=DB_PASSWORD=…` of a
  // systemd unit, `NODE_ENV=production DB_PASSWORD=… node app.js`, a log line after its time and level.
  // In capitals only: `password=` in prose and markup is no variable
  {
    kind: 'secret-value',
    pattern: new RegExp(
      String.raw`(?<pre>${INLINE_START}(?<name>(?=[A-Z0-9_]*${NAME_WORD})[A-Z][A-Z0-9_]*)=["']?)(?!=|${TEMPLATED})(?<secret>[^\s"'\`]*[^\s"'\`;)])`,
      'g',
    ),
  },
  // An environment as Kubernetes and ECS list it: `- name: DB_PASSWORD`, then `value: …`
  {
    kind: 'secret-value',
    pattern: new RegExp(
      String.raw`(?<pre>\b(?:[Nn]ame|[Kk]ey)["']?[ \t]*:[ \t]*["']?(?<name>(?=[A-Z0-9_]*${NAME_WORD})[A-Z][A-Z0-9_]*)["']?${PAIR_GAP}["']?[Vv]alue["']?[ \t]*:[ \t]*)(?!["']?${TEMPLATED})(?<open>["']?)(?<secret>(?<=["'])[^"'\r\n]+(?=["'])|(?<!["'])[^\s"'|>&*!{\[]\S*(?=[ \t]*\r?$))`,
      'gm',
    ),
  },
  // wp-config.php: `define('DB_PASSWORD', '…')`; WordPress's keys hold spaces
  {
    kind: 'secret-value',
    pattern: new RegExp(String.raw`(?<pre>\bdefine\([ \t]*["'](?<name>${SECRET_NAME})["'][ \t]*,[ \t]*["'])(?!${TEMPLATED})(?<secret>[^"'\r\n]+)(?<post>["'])`, 'gi'),
  },
  // A header a command line sends: `curl -H 'X-API-Key: …'`
  {
    kind: 'secret-value',
    pattern: new RegExp(String.raw`(?<pre>(?<![\w-])(?:-H|--header)(?:=|[ \t]*)["'](?<name>${SECRET_KEY}):[ \t]*)(?!${TEMPLATED})(?<secret>[^\s"']+)(?<post>["'])`, 'gi'),
  },
  // An environment variable a command line sets: `docker run -e DB_PASSWORD=…`, `--build-arg NPM_TOKEN=…`
  {
    kind: 'secret-value',
    pattern: new RegExp(
      String.raw`(?<pre>(?<![\w-])(?:-e|--env|--build-arg)(?:=|[ \t]+)["']?(?<name>${SECRET_NAME})=["']?)(?!${TEMPLATED})(?<secret>[^\s"'\`]+)`,
      'gi',
    ),
  },
  // `curl -u user:password`, also as `-su` and `--user`, on the same command line within reach
  {
    kind: 'secret-value',
    pattern: new RegExp(
      String.raw`(?<pre>\bcurl[ \t](?:[^\n|]|\\\r?\n){0,500}?(?<=\s)(?:-[fgikLnNOsSv]*u[ \t]*|--(?:proxy-)?user(?:=|[ \t]+))["']?(?:\[redacted:[a-z-]+\]|(?!\[redacted:)[^\s:"'\`]*):)(?!${TEMPLATED})(?<secret>[^\s"'\`]+)`,
      'g',
    ),
  },
  // `.netrc`: `machine github.com login me password …`, on one line or three
  {
    kind: 'secret-value',
    pattern: new RegExp(
      String.raw`(?<pre>(?<![\w-])machine[ \t]+[\w.-]+${NETRC_GAP}login[ \t]+\S+${NETRC_GAP}password[ \t]+)(?!${TEMPLATED})(?<secret>\S+)`,
      'g',
    ),
  },
  // Plain YAML: `password: hunter2`, `  - POSTGRES_PASSWORD: s3cr3t`, one word
  // to the end of the line or a comment. Not block scalars, anchors, aliases,
  // tags, flow collections or anything with spaces (prose, `${{ … }}`).
  {
    kind: 'secret-value',
    pattern: new RegExp(
      String.raw`(?<pre>^(?=.*${KEY_WORD})${LINE_PREFIX}${LOG_PREFIX}${LINE_MARK}[ \t]*(?:-[ \t]+)?["']?(?<name>${SECRET_KEY})["']?(?<colon>:[ \t]+))(?<secret>[^\s"'#|>&*!{\[%@${'`'}]\S*)(?=[ \t]+#|[ \t]*\r?$)`,
      'gim',
    ),
  },
]

/**
 * Name endings that point at a secret rather than hold it: `TOKEN_URL`,
 * `passwordFile`, `secret-name`, `API_KEY_ID`.
 */
const POINTER =
  /(?:^|_)(?:names?|files?|paths?|dirs?|url|uri|endpoint|host|type|ref|ids?|count|length|size|limit|ttl|expiry|expires(?:_in|_at)?|header|prefix|env|var|field|label|policy|rotation|strength|algorithm|format|mode|scheme|provider|store|backend|manager|version|enabled|required|source)$/

/** Names that only contain a secret word: `tokenizer`, `max_tokens`, `prompt_tokens`. */
const NOT_SECRET_NAME = /tokeniz|(?:^|_)tokens$/

/** `TOKEN_URL`, `tokenUrl`, `token-url` and `token.url` all read `token_url`. */
const snake = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[.-]/g, '_')
    .toLowerCase()

/** A call (`getpass.getpass()`, `os.getenv("KEY")`): a value no `.env` holds. */
const CALL = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\(/
/** A variable or an attribute (`settings.OPENAI_KEY`, `self.token`). */
const REFERENCE = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/

/** A type where plain YAML would hold a value: `password: string`, `token: Optional[str]`, `apiKey: string;`. */
const TYPE =
  /^(?:string|str|number|int|integer|float|bytes|bool|boolean|any|unknown|object|secretstr)[;,]?$|[[<(]|[;,]$/i

/**
 * Whether a secret-named match is not a secret after all: code that assigns
 * to the name (a call, or a reference with code's spaces around `=`), a type
 * in a plain-YAML-looking line (`isPlain`), or a name that points at a secret
 * (a file, a URL, an id) instead of holding it.
 */
export function isNotSecretValue(name: string, secret: string, eq?: string, isPlain = false): boolean {
  const snaked = snake(name)
  if (POINTER.test(snaked) || NOT_SECRET_NAME.test(snaked)) return true
  if (isPlain && TYPE.test(secret)) return true
  // a call, or a statement that ends in `;` (`this.token=token;`)
  if (CALL.test(secret) || (secret.endsWith(';') && REFERENCE.test(secret.slice(0, -1)))) return true
  return eq !== undefined && eq.trim() !== eq && REFERENCE.test(secret)
}

/**
 * Values that are not secrets even under a secret-looking name: placeholders, and words code and
 * workflows have there, as `fetch(url, { credentials: 'include' })` and `secrets: inherit`.
 */
const NOT_SECRET =
  /^(?:changeme|change_me|change-me|secret|password|token|your[_-].*|xxx+|\*+|\.{3,}|<.*>|\$\{.*\}|\$[A-Za-z_][A-Za-z0-9_]*|\{\{.*\}\}|%.*%|example.*|placeholder|dummy|test|include|same-origin|inherit|required|optional|enabled|disabled|none|null|nil|undefined|true|false|yes|no|on|off|\d+(?:\.\d+)?|[\^~>=<v]*\d+(?:\.\d+){1,3}(?:[-+][\w.]+)?|process\.env\..*|os\.environ.*|\[redacted:.*)$/i

/** A validation rule or a cast of Laravel: `'password' => 'required|min:8'`, `'password' => 'hashed'`. */
const LARAVEL = /^(?:hashed|encrypted|(?:bail|required|nullable|sometimes|string|confirmed|current_password)(?:[|:].*)?)$/

const MIN_GENERIC_LENGTH = 6

/** A CSS class that starts as a key does: words and short numbers alone, `sk-loading-spinner-container-size-2`. */
const CSS_CLASS = /^sk(?:[-_]+(?:[a-z]+|\d{1,3})){2,}[-_]*$/

const TEMPLATE = new RegExp(`^${TEMPLATED}`)

/** `name=value; …` where no value is long enough, or real enough, to be a secret: `theme=dark`. */
const isHarmlessCookie = (secret: string) =>
  secret.split(';').every(pair => {
    const value = pair.slice(pair.indexOf('=') + 1).trim()
    return value.length < MIN_GENERIC_LENGTH || TEMPLATE.test(value) || isPlaceholder(value)
  })

export function isPlaceholder(value: string): boolean {
  return NOT_SECRET.test(value) || LARAVEL.test(value) || /^(.)\1*$/.test(value)
}

export const placeholder = (kind: string) => `[redacted:${kind}]`

/** Builds the rules from the mod's options; bad patterns are reported, not thrown. */
export function buildRules(options: Readonly<Record<string, unknown>>): { rules: Rule[]; allow: Set<string>; problems: string[] } {
  const problems: string[] = []
  const custom: Rule[] = []
  const list = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item !== '') : [])

  for (const source of list(options.patterns)) {
    try {
      custom.push({ kind: 'custom', pattern: new RegExp(source, 'g') })
    } catch {
      problems.push(`invalid pattern /${source}/`)
    }
  }

  return {
    rules: [...FORMAT_RULES, ...(options.generic === false ? [] : GENERIC_RULES), ...custom],
    allow: new Set(list(options.allow)),
    problems,
  }
}

/** Replaces every secret in `text`, counting them by kind. */
export function redactText(text: string, rules: Rule[], allow: ReadonlySet<string> = new Set()): { text: string; hits: Hits } {
  const hits: Hits = {}
  let out = text

  for (const { kind, pattern } of rules) {
    out = out.replace(pattern, (...args) => {
      const match = args[0] as string
      const groups = args.at(-1) as Record<string, string | undefined> | undefined
      const hasGroups = typeof groups === 'object' && groups !== null && groups.secret !== undefined
      const secret = hasGroups ? groups.secret! : match

      if (allow.has(secret) || secret.startsWith('[redacted:')) return match
      if (kind === 'secret-value' && (secret.length < MIN_GENERIC_LENGTH || isPlaceholder(secret))) return match
      if (kind === 'secret-value' && hasGroups && isNotSecretValue(groups.name ?? '', secret, groups.eq, groups.colon !== undefined)) return match
      if (kind === 'openai-key' && CSS_CLASS.test(secret)) return match
      if (kind === 'url-password' && isPlaceholder(secret)) return match
      if (kind === 'connection-password' && (isPlaceholder(secret) || TEMPLATE.test(secret))) return match
      if (kind === 'cookie' && isHarmlessCookie(secret)) return match

      hits[kind] = (hits[kind] ?? 0) + 1
      return hasGroups ? `${groups.pre ?? ''}${groups.open ?? ''}${placeholder(kind)}${groups.post ?? ''}` : placeholder(kind)
    })
  }

  return { text: out, hits }
}

export function addHits(into: Hits, from: Hits): Hits {
  const sum = { ...into }
  for (const [kind, n] of Object.entries(from)) sum[kind] = (sum[kind] ?? 0) + n
  return sum
}

export const countHits = (hits: Hits) => Object.values(hits).reduce((sum, n) => sum + n, 0)

/**
 * The tags Claude Code puts right before and after what a background task said
 * (`<event>DB_PASSWORD=…</event>` for a line a Monitor printed, `<result>…` for a
 * subagent's answer) or a `!` command printed (`<bash-stdout>…`). What is between them is read as a text of its own, since
 * several rules look for the start or the end of a line.
 */
const TASK_TAG = /(<\/?(?:event|result|bash-stdout|bash-stderr)>)/

type Block = { type: string; [field: string]: unknown }

/**
 * Whether a row is what a command printed that the person ran with `!`:
 * `<bash-stdout>…</bash-stdout><bash-stderr>…</bash-stderr>`. The command itself
 * is a row of its own, `<bash-input>…`.
 */
export const isShellOutput = (content: readonly Block[]) =>
  content.some(block => block.type === 'text' && typeof block.text === 'string' && /^\s*<bash-(?:stdout|stderr)>/.test(block.text))

/** What stands in for text redact could not check. */
export const UNCHECKED = `${placeholder('unchecked')} redact failed on this text and withheld it. Ask the user to look at it, or to pause redact with /redact off.`

/**
 * The same blocks with every text redactBlocks would have read withheld: for
 * a row redact failed on, which must not go on as it came.
 */
export function withholdBlocks(content: readonly Block[]): Block[] {
  return content.map(block => {
    if (block.type === 'text' && typeof block.text === 'string') return { ...block, text: UNCHECKED }
    if (block.type === 'tool_result') return { ...block, content: UNCHECKED }
    return block
  })
}

/**
 * Rewrites the blocks a row may change: text blocks, and a tool_result's
 * content, a string or text blocks. Every other block is left as it is.
 */
export function redactBlocks(content: readonly Block[], rules: Rule[], allow: ReadonlySet<string>): { content: Block[]; hits: Hits } {
  let hits: Hits = {}
  const redact = (text: string) => {
    // Every second part is a tag
    const parts = text.split(TASK_TAG).map((part, i) => {
      if (i % 2 === 1) return part
      const result = redactText(part, rules, allow)
      hits = addHits(hits, result.hits)
      return result.text
    })
    return parts.join('')
  }
  const redactInner = (inner: unknown): unknown => {
    if (typeof inner === 'string') return redact(inner)
    if (!Array.isArray(inner)) return inner
    return inner.map(part =>
      part !== null && typeof part === 'object' && (part as Block).type === 'text' && typeof (part as Block).text === 'string'
        ? { ...(part as Block), text: redact((part as Block).text as string) }
        : part,
    )
  }

  const next = content.map(block => {
    if (block.type === 'text' && typeof block.text === 'string') return { ...block, text: redact(block.text) }
    if (block.type === 'tool_result') return { ...block, content: redactInner(block.content) }
    return block
  })

  return { content: next, hits }
}
