import { describe, expect, test } from 'claude-code/testing'

import { buildRules, redactBlocks, redactText } from '../hooks/rules'

const { rules, allow } = buildRules({})
const clean = (text: string) => redactText(text, rules, allow).text

describe('known formats', () => {
  test('are replaced wherever they appear', async () => {
    const cases: [string, string][] = [
      ['token ghp_FAKEfake0123456789abcdefghijABCDEFGHIJ here', 'token [redacted:github-token] here'],
      [`github_pat_${'A1b2'.repeat(20)}`, '[redacted:github-token]'],
      ['glpat-FAKEfake0123456789abcd', '[redacted:gitlab-token]'],
      ['key=AKIAFAKEFAKE12345678', 'key=[redacted:aws-access-key]'],
      [`aws_secret_access_key = ${'aB3/'.repeat(10)}`, 'aws_secret_access_key = [redacted:aws-secret-key]'],
      [`sk-ant-api03-${'x1Y2'.repeat(10)}`, '[redacted:anthropic-key]'],
      [`OPENAI_API_KEY: sk-proj-${'Ab9_'.repeat(10)}`, 'OPENAI_API_KEY: [redacted:openai-key]'],
      ['xoxb-1234567890-abcdefghij', '[redacted:slack-token]'],
      ['sk_live_FAKEfake0123456789', '[redacted:stripe-key]'],
      [`AIza${'B'.repeat(10)}c${'D'.repeat(24)}`, '[redacted:google-api-key]'],
      [`npm_${'a1B2'.repeat(9)}`, '[redacted:npm-token]'],
      ['eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.c2lnbmF0dXJlLXZhbHVl', '[redacted:jwt]'],
      ['postgres://app:SuperSecretPw9@db:5432/app', 'postgres://app:[redacted:url-password]@db:5432/app'],
      ['REDIS_URL=redis://:SuperSecretPw9@cache:6379/0', 'REDIS_URL=redis://:[redacted:url-password]@cache:6379/0'],
      ['rediss://:SuperSecretPw9@cache.example.com:6380', 'rediss://:[redacted:url-password]@cache.example.com:6380'],
      ['Authorization: Bearer abcDEF123456789xyz', 'Authorization: Bearer [redacted:auth-header]'],
    ]
    for (const [input, output] of cases) expect(clean(input)).toBe(output)
  })

  test('more services: Hugging Face, DigitalOcean, SendGrid, Azure, Telegram', async () => {
    const azureKey = `${'Ab3+'.repeat(21)}Ab==`
    const cases: [string, string][] = [
      [`HF_TOKEN set: hf_${'aB3d'.repeat(9)}`, 'HF_TOKEN set: [redacted:huggingface-token]'],
      [`token dop_v1_${'a1'.repeat(32)}`, 'token [redacted:digitalocean-token]'],
      [`refresh dor_v1_${'f0'.repeat(32)}`, 'refresh [redacted:digitalocean-token]'],
      [`SG.${'A1b2_c3D4e'.repeat(2)}xy.${'Q9w8E7r6T5'.repeat(4)}abc`, '[redacted:sendgrid-key]'],
      [
        `DefaultEndpointsProtocol=https;AccountName=app;AccountKey=${azureKey};EndpointSuffix=core.windows.net`,
        'DefaultEndpointsProtocol=https;AccountName=app;AccountKey=[redacted:azure-storage-key];EndpointSuffix=core.windows.net',
      ],
      [
        'https://app.blob.core.windows.net/c/f.zip?sv=2022-11-02&ss=b&se=2026-12-01&sig=Q1w2E3r4T5y6U7i8O9p0A1s2D3f4G5h6J7k8L9z0x%3D',
        'https://app.blob.core.windows.net/c/f.zip?sv=2022-11-02&ss=b&se=2026-12-01&sig=[redacted:azure-sas]',
      ],
      [`bot 123456789:AA${'Hd8Kq2'.repeat(5)}xyz`, 'bot [redacted:telegram-bot-token]'],
    ]
    for (const [input, output] of cases) expect(clean(input)).toBe(output)
  })

  test('a token as a URL user name is one placeholder, and a password after it still goes', async () => {
    const token = 'ghp_FAKEfake0123456789abcdefghijABCDEFGHIJ'
    const cases: [string, string, Record<string, number>][] = [
      [`https://${token}@github.com/o/r.git`, 'https://[redacted:github-token]@github.com/o/r.git', { 'github-token': 1 }],
      [
        `https://${token}:SuperSecretPw9@github.com/o/r.git`,
        'https://[redacted:github-token]:[redacted:url-password]@github.com/o/r.git',
        { 'github-token': 1, 'url-password': 1 },
      ],
      [`https://x-access-token:${token}@github.com/o/r.git`, 'https://x-access-token:[redacted:github-token]@github.com/o/r.git', { 'github-token': 1 }],
      ['http://user:SuperSecretPw9@[::1]:8080/', 'http://user:[redacted:url-password]@[::1]:8080/', { 'url-password': 1 }],
    ]
    for (const [input, output, hits] of cases) expect(redactText(input, rules, allow)).toEqual({ text: output, hits })
  })

  test('their look-alikes stay', async () => {
    for (const text of [
      'see https://huggingface.co/hf_hub_download',
      'hf_transfer enabled',
      `sha256: ${'a1'.repeat(32)}`,
      'SG.config.load',
      'AccountKey=<your-key>',
      'https://example.com/?sig=short',
      'time 12:34:56, port 8080:80',
      'open http://localhost:3000/@scope/pkg or https://example.com:8443/a@b',
      'file:///C:/Users/me/a@b.txt and ssh://git@example.com:22/org/app.git',
      'issue 123456789:fixed in v2',
    ]) {
      expect(clean(text)).toBe(text)
    }
  })

  test('a long CSS class that starts with sk- stays', async () => {
    for (const text of ['<div class="sk-loading-spinner-container-wrapper-size-2 card">', '.sk-circle-fade__dot--animated-with-long-delay {', '--sk-button-primary-background-color-hover: red']) {
      expect(clean(text)).toBe(text)
    }
    for (const key of [`sk-${'a1b2'.repeat(8)}`, `sk-or-v1-${'0f9e'.repeat(16)}`, `sk-proj-${'abcD'.repeat(10)}`, `sk-${'abcdefgh'.repeat(4)}`]) {
      expect(clean(`key ${key}`)).toBe('key [redacted:openai-key]')
    }
  })

  test('a private key block goes whole', async () => {
    const pem = '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\nAAAA\n-----END OPENSSH PRIVATE KEY-----'
    expect(clean(`before\n${pem}\nafter`)).toBe('before\n[redacted:private-key]\nafter')
    const pgp = '-----BEGIN PGP PRIVATE KEY BLOCK-----\n\nlQVYBGNvZGVkLWtleS1ib2R5\n=abcd\n-----END PGP PRIVATE KEY BLOCK-----'
    expect(clean(`before\n${pgp}\nafter`)).toBe('before\n[redacted:private-key]\nafter')
  })

  test('the private part of a PuTTY key goes, its header and public key stay', async () => {
    const line = 'FAKEfake01'.repeat(6) + 'abcd'
    const head = ['PuTTY-User-Key-File-3: ssh-rsa', 'Encryption: none', 'Comment: me@host', 'Public-Lines: 2', line, 'AAAApub==', 'Private-Lines: 3']
    const secret = [line, line, 'FAKE12==', 'Private-MAC: ' + '0a'.repeat(32)]
    const whole = [...head, ...secret]
    const show = (prefix: (n: number) => string, lines: string[]) => lines.map((text, i) => prefix(i + 1) + text).join('\n')

    for (const prefix of [() => '', (n: number) => `    ${n}→`, (n: number) => `keys/a.ppk:${n}:`, (n: number) => `a.ppk-${n}-`]) {
      const expected = show(prefix, [...head, '[redacted:private-key]'])
      expect(redactText(show(prefix, whole), rules, allow).text).toBe(expected)
      // Cut before its end: `head -9 key.ppk`
      expect(redactText(show(prefix, whole.slice(0, 9)), rules, allow).text).toBe(expected)
    }
    expect(redactText(JSON.stringify({ key: whole.join('\r\n') }), rules, allow).text).toBe(JSON.stringify({ key: [...head, '[redacted:private-key]'].join('\r\n') }))
    expect(redactText(`${whole.join('\n')}\nDone\nName: app\n`, rules, allow).text).toBe(`${[...head, '[redacted:private-key]'].join('\n')}\nDone\nName: app\n`)
    for (const text of ['Private-Lines: 3\nhow many lines follow', 'Private-Lines: the count\nPrivate-MAC: the hash']) {
      expect(redactText(text, rules, allow).text).toBe(text)
    }
  })

  test('a private key block cut before its end goes too', async () => {
    const begin = '-----BEGIN RSA PRIVATE KEY-----'
    const line = 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj'
    const hidden = '[redacted:private-key]'
    expect(clean(`${begin}\n${line}\n${line}\n`)).toBe(`${hidden}\n`)
    expect(clean(`${begin}\n${line}\nMIIEv`)).toBe(hidden)
    expect(clean(`${begin}\r\nProc-Type: 4,ENCRYPTED\r\nDEK-Info: AES-128-CBC,00FF\r\n\r\n${line}\r\n`)).toBe(`${hidden}\r\n`)
    expect(clean(`     1→${begin}\n     2→${line}\n     3→${line}`)).toBe(`     1→${hidden}`)
    expect(clean(`id_rsa:1:${begin}\nid_rsa-2-${line}`)).toBe(`id_rsa:1:${hidden}`)
    expect(clean(`{"key":"${begin}\\n${line}\\n${line}`)).toBe(`{"key":"${hidden}`)
    expect(clean(`${begin}\n${line}\n\n... [40 lines truncated] ...\nnext file`)).toBe(`${hidden}\n... [40 lines truncated] ...\nnext file`)
    // Text about the format, with no key in it
    for (const text of [`Starts with \`${begin}\`, then base64.`, `if (pem.startsWith('${begin}')) {\n  return load(pem)\n}`, `${begin}\nyour key here\n`]) expect(clean(text)).toBe(text)
  })
})

describe('a password with @ or # in it', () => {
  test('goes to its end', async () => {
    expect(clean('postgres://app:my@pass99@db:5432/x')).toBe('postgres://app:[redacted:url-password]@db:5432/x')
    expect(clean('postgres://app:p@ssw0rd@db')).toBe('postgres://app:[redacted:url-password]@db')
    expect(clean('DB_PASSWORD=abcdefgh#ijk')).toBe('DB_PASSWORD=[redacted:secret-value]')
    expect(clean('DB_PASSWORD=ab#cd9812efg')).toBe('DB_PASSWORD=[redacted:secret-value]')
  })

  test('an @ or a # after it stays', async () => {
    expect(clean('https://u:abcdefg@h?mail=a@b.c')).toBe('https://u:[redacted:url-password]@h?mail=a@b.c')
    expect(clean('redis://u:abcdefg@h1,redis://u:abcdefg@h2')).toBe('redis://u:[redacted:url-password]@h1,redis://u:[redacted:url-password]@h2')
    expect(clean('["https://u:abcdefg@h","me@site.org"]')).toBe('["https://u:[redacted:url-password]@h","me@site.org"]')
    expect(clean('DB_PASSWORD=abcdefgh # rotate')).toBe('DB_PASSWORD=[redacted:secret-value] # rotate')
    for (const text of ['DB_PASSWORD=#later', 'DB_PASSWORD=   # set in CI', 'http://localhost:3000/@me/a@b']) expect(clean(text)).toBe(text)
  })
})

describe('tokens of more services', () => {
  // Put together here, so that no scanner takes a line of this file for a key
  const FAKES: [string, string][] = [
    ['gitlab-token', `glrt-${'aB3d'.repeat(5)}`],
    ['gitlab-token', `glcbt-64_${'aB3d'.repeat(5)}`],
    ['shopify-token', `shpat_${'a1b2c3d4'.repeat(4)}`],
    ['vault-token', `hvs.${'aB3d'.repeat(24)}`],
    ['atlassian-token', `ATATT3xFf${'aB3_'.repeat(40)}=1A2B3C4D`],
    ['databricks-token', `dapi${'a1b2c3d4'.repeat(4)}-2`],
    ['docker-token', `dckr_pat_${'aB3_'.repeat(7)}`],
    ['grafana-token', `glsa_${'aB3d'.repeat(8)}_a1b2c3d4`],
    ['groq-key', `gsk_${'aB3d'.repeat(13)}`],
    ['xai-key', `xai-${'aB3d'.repeat(20)}`],
    ['linear-key', `lin_api_${'aB3d'.repeat(10)}`],
    ['notion-token', `ntn_${'1234'.repeat(3)}${'aB3d'.repeat(9)}`],
    ['supabase-key', `sbp_${'a1b2c3d4'.repeat(5)}`],
    ['stripe-webhook-secret', `whsec_${'aB3d'.repeat(8)}`],
    ['age-key', `AGE-SECRET-KEY-1${'QPZRY9X8'.repeat(7)}QP`],
  ]

  test('are found in text of any kind', async () => {
    for (const [kind, token] of FAKES) {
      const { text, hits } = redactText(`using ${token}, ok`, rules, allow)
      expect(text).toBe(`using [redacted:${kind}], ok`)
      expect(hits).toEqual({ [kind]: 1 })
    }
    const webhook = 'https://discord.com/api/webhooks/123456789012345678/'
    expect(redactText(`${webhook}${'aB3_'.repeat(17)}`, rules, allow).text).toBe(`${webhook}[redacted:discord-webhook]`)
  })

  test('names that only start like one stay', async () => {
    for (const text of [
      'glob-parent-directory-of-a-long-path',
      'shpat_token',
      'dapi_client_for_databricks_notebooks_v2',
      'gsk_enterprise_customer_table',
      'xai-grok-code-fast-latest',
      'hvs.example',
      'whsec_...',
      'https://discord.com/api/webhooks/{webhook.id}/{webhook.token}',
    ]) {
      expect(redactText(text, rules, allow).text).toBe(text)
    }
  })
})

describe('secret-named values', () => {
  test('.env, shell, JSON and YAML styles', async () => {
    expect(clean('DB_PASSWORD=hunter2-is-not-real')).toBe('DB_PASSWORD=[redacted:secret-value]')
    expect(clean('export STRIPE_SECRET="abc123def456"')).toBe('export STRIPE_SECRET="[redacted:secret-value]"')
    expect(clean('{ "apiKey": "abcdef123456" }')).toBe('{ "apiKey": "[redacted:secret-value]" }')
    expect(clean("password: 'correct-horse-battery'")).toBe("password: '[redacted:secret-value]'")
  })

  test('in a diff, a curl -v header, escaped JSON and a quoted NAME=value', async () => {
    const hidden = '[redacted:secret-value]'
    expect(clean('+DB_PASSWORD=hunter2abc\n-DB_PASSWORD=hunter3abc')).toBe(`+DB_PASSWORD=${hidden}\n-DB_PASSWORD=${hidden}`)
    expect(clean('+  password: hunter2abc')).toBe(`+  password: ${hidden}`)
    expect(clean('> X-Api-Key: abcdef0123456789\r\n< X-Auth-Token: abcdef0123456789\r\n')).toBe(`> X-Api-Key: ${hidden}\r\n< X-Auth-Token: ${hidden}\r\n`)
    expect(clean(String.raw`{"body":"{\"user\":\"me\",\"apiKey\": \"hunter2abc\",\"n\":1}"}`)).toBe(String.raw`{"body":"{\"user\":\"me\",\"apiKey\": \"${hidden}\",\"n\":1}"}`)
    expect(clean(String.raw`"password": "a\b9c\\d1"`)).toBe(`"password": "${hidden}"`)
    expect(clean('"Env": ["PATH=/usr/bin", "DB_PASSWORD=hunter2abc"]')).toBe(`"Env": ["PATH=/usr/bin", "DB_PASSWORD=${hidden}"]`)
    for (const text of [
      '+const token = readToken(file)',
      '+  password: string',
      '> token: changeme',
      '+TOKEN_URL=https://a.example/x',
      String.raw`{\"password\": \"\", \"token_type\": \"bearer1\"}`,
      String.raw`html += "<input token=\"" + value + "\">"`,
      '"password=" + password',
      '"DB_PASSWORD=${DB_PASSWORD}"',
      '"API_KEY=changeme"',
    ]) {
      expect(clean(text)).toBe(text)
    }
  })

  test('docker compose logs, with or without a timestamp', async () => {
    for (const prefix of ['web-1  | ', 'web-1  | 2026-12-28T10:00:00.123456789Z ', '2026-12-28T10:00:00+01:00 ', 'app.log:12:web-1  | ', '    12→my_app.web.1 | ']) {
      for (const [open, close] of [['DB_PASSWORD=', ''], ['export API_KEY="', '"'], ['password: ', '']] as const) {
        const line = `${prefix}${open}hunter2-is-not-real${close}`
        expect(redactText(line, rules, allow).text).toBe(`${prefix}${open}[redacted:secret-value]${close}`)
      }
    }
    for (const line of [
      'web-1  | listening on 8080',
      'web-1  | token: string',
      'web-1  | TOKEN_URL=https://example.com/token',
      'web-1  | password = settings.PASSWORD',
      'SECRET=$TOKEN | API_KEY=$KEY deploy',
      '| password | the account password, required |',
    ]) {
      expect(redactText(line, rules, allow).text).toBe(line)
    }
  })

  test('placeholders, numbers, types and references stay', async () => {
    for (const text of [
      'DB_PASSWORD=changeme',
      'API_KEY=<your-key>',
      'API_KEY=${API_KEY}',
      'SECRET_TOKEN=$SECRET',
      'MAX_TOKENS=100000',
      'TOKENIZERS_PARALLELISM=false',
      'PASSWORD=xxxxxxxx',
      'password: string',
      'const token = process.env.TOKEN',
      '"token": "your_token_here"',
      'LOG_LEVEL=debug',
      'PWD=/home/me/project',
      'https://example.com/path?a=1',
      'git@github.com:owner/repo.git',
    ]) {
      expect(clean(text)).toBe(text)
    }
  })

  test('words code and workflows have under such a name stay', async () => {
    for (const text of [
      "fetch(url, { credentials: 'include' })",
      'credentials: "same-origin",',
      '    secrets: inherit',
      "password: 'required'",
      '| password: optional',
      'PASSWORD_LOGIN=disabled',
    ]) {
      expect(clean(text)).toBe(text)
    }
    expect(clean("password: 'include-9f3a'")).toBe("password: '[redacted:secret-value]'")
    expect(clean('password: requiredhunter2')).toBe('password: [redacted:secret-value]')
  })

  test('a variable inside a line', async () => {
    const hidden = '[redacted:secret-value]'
    for (const [before, after] of [
      ['ENV DB_PASSWORD=', ''],
      ['ARG NPM_TOKEN="', '"'],
      ['Environment=DB_PASSWORD=', ''],
      ['Environment="DB_PASSWORD=', '"'],
      ['NODE_ENV=production DB_PASSWORD=', ' node app.js'],
      ['PORT=80; API_KEY=', '; run'],
      ['(API_KEY=', ')'],
      ['2026-12-31 07:00:00,123 INFO DB_PASSWORD=', ''],
      ['[2026-12-31 07:00:00] DB_PASSWORD=', ''],
      ['Dec 31 07:00:00 host app[12]: DB_PASSWORD=', ''],
      ['\u001b[36mweb-1  | \u001b[0mDB_PASSWORD=', ''],
    ]) {
      expect(clean(`${before}hunter2-is-not-real${after}`)).toBe(`${before}${hidden}${after}`)
    }
    for (const text of [
      'NODE_ENV=production DB_PASSWORD=$PW node app.js',
      'run: API_KEY=${{ secrets.KEY }} npm test',
      'if [ "$x" ]; then TOKEN=$(pass show token); fi',
      'if (TOKEN==expected) return',
      'ENV DB_PASSWORD_FILE=/run/secrets/db',
      'llama --ctx 1 MAX_TOKENS=100000',
      'the form sends password=whatever you typed',
      '<Field PASSWORD={password} />',
      'docs: set API_KEY=your_key first',
    ]) {
      expect(clean(text)).toBe(text)
    }
  })

  test('an environment as Kubernetes and ECS list it', async () => {
    const hidden = '[redacted:secret-value]'
    for (const [before, after] of [
      ['- name: DB_PASSWORD\n  value: ', ''],
      ['- name: DB_PASSWORD\r\n  value: "', '"\r\n'],
      ['    12\t- name: DB_PASSWORD\n    13\t  value: ', '\n    14\t- name: PORT'],
      ['app.yml:12:- name: DB_PASSWORD\napp.yml:13:  value: ', ''],
      ['{"name":"DB_PASSWORD","value":"', '"}'],
      ['"name": "API_KEY",\n      "value": "', '"\n'],
      ['"Key": "API_KEY", "Value": "', '"'],
    ]) {
      expect(clean(`${before}hunter2-is-not-real${after}`)).toBe(`${before}${hidden}${after}`)
    }
    for (const text of [
      '- name: DB_PASSWORD\n  valueFrom:\n    secretKeyRef:',
      '- name: DB_PASSWORD\n  value: $(VAULT_PASSWORD)',
      '- name: DB_PASSWORD\n  value: "{{ .Values.password }}"',
      '- name: DB_PASSWORD_FILE\n  value: /run/secrets/db',
      '- name: LOG_LEVEL\n  value: information',
      "{ name: 'password', value: values.password }",
      "{ name: 'API_KEY', value: apiKey }",
    ]) {
      expect(clean(text)).toBe(text)
    }
  })

  test('a long run of spaces after a name is read once', async () => {
    const text = `- name: DB_PASSWORD${' '.repeat(60_000)}`
    const start = performance.now()
    expect(redactText(text, rules, allow).text === text).toBe(true)
    expect(performance.now() - start).toBeLessThan(1_000)
  })

  test('a typed, a Go, a PHP and a header spelling', async () => {
    const hidden = '[redacted:secret-value]'
    for (const [before, after] of [
      ["const apiKey: string = '", "'"],
      ['val password: String = "', '"'],
      ['password := "', '"'],
      ["'password' => '", "',"],
      ["define('DB_PASSWORD', '", "');"],
      [`curl -H "X-API-Key: `, '" https://example.com'],
      ["curl --header 'Private-Token: ", "' https://example.com"],
    ]) {
      expect(clean(`${before}hunter2-is-not-real${after}`)).toBe(`${before}${hidden}${after}`)
    }
    expect(clean("define( 'AUTH_KEY', 'a1 b2;c3 d4 e5' );")).toBe(`define( 'AUTH_KEY', '${hidden}' );`)
    for (const text of [
      "'password' => 'required|string|min:8',",
      "'password' => 'hashed',",
      "'password' => env('DB_PASSWORD'),",
      "define('DB_PASSWORD', getenv('DB_PASSWORD'));",
      'password === "" ? 1 : 2',
      'curl -H "X-API-Key: $API_KEY" https://example.com',
      'curl -H "X-API-Key: <your-key>" https://example.com',
      "expect(token).toBe('abcdef123456')",
    ]) {
      expect(clean(text)).toBe(text)
    }
  })

  test('.env lines as Read, cat -n, Grep and grep -rn show them', async () => {
    const cases: [string, string][] = [
      ['     2→DB_PASSWORD=hunter2hunter2', '     2→DB_PASSWORD=[redacted:secret-value]'],
      ['2\texport STRIPE_SECRET=abc123def456', '2\texport STRIPE_SECRET=[redacted:secret-value]'],
      ['     3\tAPI_KEY="abcdef123456"', '     3\tAPI_KEY="[redacted:secret-value]"'],
      ['.env:2:DB_PASSWORD=hunter2hunter2', '.env:2:DB_PASSWORD=[redacted:secret-value]'],
      ['config/.env.production:DB_PASSWORD=hunter2hunter2', 'config/.env.production:DB_PASSWORD=[redacted:secret-value]'],
      ['C:\\app\\.env:7:DB_PASSWORD=hunter2hunter2', 'C:\\app\\.env:7:DB_PASSWORD=[redacted:secret-value]'],
      ['my-app/.env-3-DB_PASSWORD=hunter2hunter2', 'my-app/.env-3-DB_PASSWORD=[redacted:secret-value]'],
      ['12:DB_PASSWORD=hunter2hunter2', '12:DB_PASSWORD=[redacted:secret-value]'],
    ]
    for (const [input, output] of cases) expect(clean(input)).toBe(output)
  })

  test('a line prefix does not make code or placeholders secret', async () => {
    for (const text of [
      '     4→    token = request.headers.get("Authorization")',
      '     6→    API_KEY = settings.OPENAI_KEY',
      'app.py:4:    password = getpass.getpass()',
      '     2→DB_PASSWORD=changeme',
      '.env.example:3:API_KEY=<your-key>',
      '     9→    String password = readPassword();',
    ]) {
      expect(clean(text)).toBe(text)
    }
  })

  test('plain YAML, compose lists, cmd and .properties', async () => {
    const cases: [string, string][] = [
      ['      POSTGRES_PASSWORD: s3cr3tP4ss', '      POSTGRES_PASSWORD: [redacted:secret-value]'],
      ['  password: hunter2hunter2   # rotate monthly', '  password: [redacted:secret-value]   # rotate monthly'],
      ['  - API_TOKEN: abcdef123456', '  - API_TOKEN: [redacted:secret-value]'],
      ['  "client-secret": abcdef123456', '  "client-secret": [redacted:secret-value]'],
      ['data:\n  password: cGFzc3dvcmQxMjM=\n', 'data:\n  password: [redacted:secret-value]\n'],
      ['  password: hunter2hunter2\r\n', '  password: [redacted:secret-value]\r\n'],
      ['     5→  password: hunter2hunter2', '     5→  password: [redacted:secret-value]'],
      ['compose.yml:12:      - POSTGRES_PASSWORD=s3cr3tP4ss', 'compose.yml:12:      - POSTGRES_PASSWORD=[redacted:secret-value]'],
      ['      - "POSTGRES_PASSWORD=s3cr3tP4ss"', '      - "POSTGRES_PASSWORD=[redacted:secret-value]"'],
      ['set API_KEY=abcdef123456', 'set API_KEY=[redacted:secret-value]'],
      ['spring.datasource.password=s3cr3tP4ss', 'spring.datasource.password=[redacted:secret-value]'],
    ]
    for (const [input, output] of cases) expect(clean(input)).toBe(output)
  })

  test('YAML look-alikes stay', async () => {
    for (const text of [
      '  token: ${{ secrets.GITHUB_TOKEN }}',
      '  password: |',
      '  password: >-',
      '  password: &pw',
      '  password: *pw',
      '  password: !Ref DbPassword',
      '  tokens: [a, b]',
      '  password: changeme',
      '  password: 12345678',
      '  secretName: prod-db-credentials',
      '  secretKeyRef:',
      '  tokenizer: bert-base-uncased',
      '  max_tokens: 4096',
      '  password_policy: strict',
      '- password: the database password, from the vault',
      'Token: see the setup guide',
      '    this.token=token;',
      '  apiKey: string;',
      '  token: Optional[str]',
      '  secret: Promise<Secret>',
      '  password: SecretStr',
      '"@aws-sdk/credential-providers": "^3.637.0",',
      '"secret-handshake": "1.1.21"',
    ]) {
      expect(clean(text)).toBe(text)
    }
  })

  test('code that assigns to a secret-named variable stays', async () => {
    for (const text of [
      '    token = request.headers.get("Authorization")',
      '    password = getpass.getpass()',
      'api_key = os.getenv("API_KEY")',
      'API_KEY = settings.OPENAI_KEY',
      '        self.token = token',
      'secret = hashlib.sha256(data).hexdigest()',
      'password_hash=bcrypt.hashpw(pw, salt)',
    ]) {
      expect(clean(text)).toBe(text)
    }
  })

  test('names that point at a secret stay', async () => {
    for (const text of [
      'TOKEN_URL=https://oauth2.googleapis.com/token',
      'DB_PASSWORD_FILE=/run/secrets/db_password',
      '"passwordFile": "/run/secrets/db"',
      '"secret-name": "prod-db-credentials"',
      "token_type = 'Bearer-token'",
      'AWS_ACCESS_KEY_ID_PATH=/etc/aws/key-id',
    ]) {
      expect(clean(text)).toBe(text)
    }
  })

  test('literal values in code and config still go', async () => {
    expect(clean('password = "hunter2-is-not-real"')).toBe('password = "[redacted:secret-value]"')
    expect(clean('    self.api_key = "abcdef123456"')).toBe('    self.api_key = "[redacted:secret-value]"')
    expect(clean('DB_PASSWORD=hunter2hunter2')).toBe('DB_PASSWORD=[redacted:secret-value]')
    expect(clean('SECRET_KEY_BASE=0a1b2c3d4e5f')).toBe('SECRET_KEY_BASE=[redacted:secret-value]')
    expect(clean('CLIENT_SECRET=P@ss(w0rd)!')).toBe('CLIENT_SECRET=[redacted:secret-value]')
  })

  test('a long unbroken run is left as it is, and secrets around it still go', async () => {
    const hex = '0a1b2c3d4e5f6071'.repeat(18_750)
    const slug = 'my-token-store-'.repeat(700)
    const kebab = 'a-b.c_d'.repeat(40_000)
    const text = [hex, `"apiKey": "${hex}"`, slug, `${slug}=hunter2hunter2`, kebab, `src/.env-3-DB_PASSWORD=hunter2hunter2`, `{"hash":"${hex}","token":"abcdef123456"}`].join('\n')
    const expected = [hex, '"apiKey": "[redacted:secret-value]"', slug, `${slug}=[redacted:secret-value]`, kebab, 'src/.env-3-DB_PASSWORD=[redacted:secret-value]', `{"hash":"${hex}","token":"[redacted:secret-value]"}`].join('\n')

    expect(hex.length).toBe(300_000)
    const redacted = redactText(text, rules, allow)
    expect(redacted.text === expected).toBe(true)
    expect(redacted.hits).toEqual({ 'secret-value': 4 })
  })

  test('a long line dense in dashes is read once, with or without a secret word', async () => {
    // 60 000 characters a line: read once it is milliseconds; tried from each `-` it was seconds
    const dashes = 'a-'.repeat(30_000)
    const numbers = '1-'.repeat(30_000)
    const path = 'l-1.2-3.4c-.5-.2-1.1.3-1.4'.repeat(2_300)
    const lines = [`${dashes}password`, `${numbers}secret`, `${'-'.repeat(60_000)}token`, `password${dashes}`, `${dashes} token: x`, path]
    const startedAt = performance.now()
    for (const line of lines) expect(redactText(line, rules, allow).text === line).toBe(true)

    const found = redactText(`${dashes}password=hunter2hunter2\n${dashes}password: hunter2hunter2\n${dashes}://app:hunter2hunter2@db`, rules, allow)
    expect(found.text === `${dashes}password=[redacted:secret-value]\n${dashes}password: [redacted:secret-value]\n${dashes}://app:[redacted:url-password]@db`).toBe(true)
    expect(performance.now() - startedAt).toBeLessThan(1_000)
  })

  test('a grep context line of a file with dashes in its name', async () => {
    const cases: [string, string][] = [
      ['docker-compose.yml-      - DB_PASSWORD=hunter2hunter2', 'docker-compose.yml-      - DB_PASSWORD=[redacted:secret-value]'],
      ['my-app.env-export API_KEY=abcdef123456', 'my-app.env-export API_KEY=[redacted:secret-value]'],
      ['my-app.env-API_KEY=abcdef123456', 'my-app.env-API_KEY=[redacted:secret-value]'],
      ['conf/my-app.env-12-API_KEY=abcdef123456', 'conf/my-app.env-12-API_KEY=[redacted:secret-value]'],
      ['my-app/values.yaml-  password: hunter2hunter2', 'my-app/values.yaml-  password: [redacted:secret-value]'],
      ['conf/my-app.env-12-MAX_TOKENS=4096000', 'conf/my-app.env-12-MAX_TOKENS=4096000'],
      ['db-1.postgres://app:hunter2hunter2@db', 'db-1.postgres://app:[redacted:url-password]@db'],
    ]
    for (const [input, output] of cases) expect(clean(input)).toBe(output)
  })

  test('cookies, query parameters, connection strings and --password', async () => {
    const cases: [string, string][] = [
      ['Cookie: sid=s3cr3tSession; theme=dark', 'Cookie: [redacted:cookie]'],
      ["curl -H 'Cookie: sid=abcdef123456' https://x", "curl -H 'Cookie: [redacted:cookie]' https://x"],
      ['> cookie: sid="abcdef123456"; b=1', '> cookie: [redacted:cookie]'],
      ['  "Cookie": "sid=abc,def123456",', '  "Cookie": "[redacted:cookie]",'],
      ['req.http-3-Cookie: sid=abcdef123456', 'req.http-3-Cookie: [redacted:cookie]'],
      ['< set-cookie: sid=abcdef123456; Path=/; HttpOnly', '< set-cookie: sid=[redacted:cookie]; Path=/; HttpOnly'],
      ['GET /v1?access_token=abcdef123456&page=2 HTTP/1.1', 'GET /v1?access_token=[redacted:secret-value]&page=2 HTTP/1.1'],
      ['grant_type=x&client_secret=abcdef123456', 'grant_type=x&client_secret=[redacted:secret-value]'],
      ['<a href="/x?a=1&amp;api_key=abcdef123456">', '<a href="/x?a=1&amp;api_key=[redacted:secret-value]">'],
      ['https://b.example.com/k?X-Amz-Signature=0123456789abcdef&x-id=Get', 'https://b.example.com/k?X-Amz-Signature=[redacted:secret-value]&x-id=Get'],
      ['Server=db;User Id=sa;Password=Sup3rS3cret;Encrypt=True', 'Server=db;User Id=sa;Password=[redacted:connection-password];Encrypt=True'],
      ['"Password=Sup3rS3cret;Data Source=db"', '"Password=[redacted:connection-password];Data Source=db"'],
      ['Host=db;Username=app;Pwd=Sup3rS3cret', 'Host=db;Username=app;Pwd=[redacted:connection-password]'],
      ['mysql -u root --password hunter2hunter2 db', 'mysql -u root --password [redacted:secret-value] db'],
      ['mysql --password=correcthorse db', 'mysql --password=[redacted:secret-value] db'],
      ['docker login --password "correct horse" host', 'docker login --password "[redacted:secret-value]" host'],
      ['tool --db-password hunter2! --yes', 'tool --db-password [redacted:secret-value] --yes'],
    ]
    for (const [input, output] of cases) expect(clean(input)).toBe(output)
  })

  test('credentials on a command line, in a .netrc and in a Slack URL', async () => {
    const hidden = '[redacted:secret-value]'
    const slack = `T0AB12CD3/B0EF45GH6/${'aB3d'.repeat(6)}`
    const cases: [string, string][] = [
      ['docker run -e DB_PASSWORD=hunter2x -p 80:80 app', `docker run -e DB_PASSWORD=${hidden} -p 80:80 app`],
      ['docker run --env="API_KEY=hunter2x" app', `docker run --env="API_KEY=${hidden}" app`],
      ['docker build --build-arg NPM_TOKEN=hunter2x .', `docker build --build-arg NPM_TOKEN=${hidden} .`],
      ['curl -u admin:hunter2x https://example.com', `curl -u admin:${hidden} https://example.com`],
      ["curl -sSfu 'admin:hunter2x' https://example.com", `curl -sSfu 'admin:${hidden}' https://example.com`],
      ['curl https://example.com/?a=1 \\\n  --user "admin:hunter2x"', `curl https://example.com/?a=1 \\\n  --user "admin:${hidden}"`],
      ['machine example.com login me password hunter2x', `machine example.com login me password ${hidden}`],
      ['machine example.com\n  login me\n  password hunter2x\n', `machine example.com\n  login me\n  password ${hidden}\n`],
      ['     1→machine example.com\n     2→  login me\n     3→  password hunter2x', `     1→machine example.com\n     2→  login me\n     3→  password ${hidden}`],
      ['.netrc:1:machine example.com\n.netrc:2:login me\n.netrc:3:password hunter2x', `.netrc:1:machine example.com\n.netrc:2:login me\n.netrc:3:password ${hidden}`],
      [`https://hooks.slack.com/services/${slack}`, 'https://hooks.slack.com/services/[redacted:slack-webhook]'],
      [`xapp-1-A0AB12CD3-1234567890-${'a1b2'.repeat(16)}`, '[redacted:slack-token]'],
      ['Authorization: ApiKey VnVhQ2ZHY0JDZGJrUQ==', 'Authorization: ApiKey [redacted:auth-header]'],
    ]
    for (const [input, output] of cases) expect(clean(input)).toBe(output)

    for (const text of [
      'docker run -e DB_PASSWORD -e DB_PASSWORD=$DB_PASSWORD -e DB_PASSWORD="${DB_PASSWORD}" app',
      'docker run -e DB_PASSWORD_FILE=/run/secrets/db -e NODE_ENV=production app',
      'curl -u "$USER:$PASSWORD" https://example.com',
      'curl -u "admin:$(pass show example)" https://example.com',
      'curl -u <user>:<password> https://example.com',
      'curl -u user:password https://example.com',
      'curl -u admin https://example.com:8443/path',
      'curl -H "X-Url: a" -o output:file https://example.com/x:longer-value',
      'curl -u [redacted:stripe-key]: https://example.com',
      'curl -s https://example.com | sort -u name:something',
      'the machine learning login page password reset',
      'machine example.com login me password $TOKEN',
      `https://hooks.slack.com/services/T00000000/B00000000/${'X'.repeat(24)}`,
      'https://hooks.slack.com/services/T.../B.../...',
    ]) {
      expect(clean(text)).toBe(text)
    }
  })

  test('their look-alikes in prose, code and help texts stay', async () => {
    for (const text of [
      'Cookie: theme=dark',
      'Cookie: sid=<session-id>',
      'headers: { Cookie: cookieHeader }',
      'Cookie: `session=${token}`',
      "'Cookie: session=' + token",
      'Cookie: see the docs',
      'https://api.example.com/v1?page_token=abcdef123456&nextPageToken=abcdef123456',
      'https://api.example.com/v1?token=${token}&x=1',
      'https://api.example.com/v1?token={token}',
      'https://api.example.com/v1?token=YOUR_TOKEN',
      'https://api.example.com/v1?token_type=bearer12&max_tokens=100000',
      'fetch("/x?token=" + token)',
      'e&&token=getToken()',
      'const x = cond ?token:other',
      'Server=db;User Id=sa;Password=${DB_PASSWORD};Encrypt=True',
      'Server=db;User Id=sa;Password={0};',
      'a=1;password=userInput;b=2',
      '  -p, --password string   Password',
      '  --password PASSWORD   the password',
      'Use --password to set the password.',
      'the --password option, or --password-stdin',
      'mysql --password $DB_PASS',
      'mysql --password="$DB_PASS"',
      'mysql --password <password>',
      'tool --password $(pass show db)',
      'tool --password --verbose',
      'parser.add_argument("--password", help="the password")',
    ]) {
      expect(clean(text)).toBe(text)
    }
  })

  test('long runs that look like the start of one are read once', async () => {
    const startedAt = performance.now()
    for (const unit of ['Cookie: a=', 'cookie:', '?token=', '&a', 'password=,', ';password= ', ';', ' ', 'Server=a;', '--password ', '--password "', '--a']) {
      redactText(unit.repeat(Math.ceil(60_000 / unit.length)), rules, allow)
      redactText(`Password=${unit.repeat(Math.ceil(60_000 / unit.length))}`, rules, allow)
    }
    expect(performance.now() - startedAt).toBeLessThan(2_000)
  })

  test('generic: false keeps only known formats', async () => {
    const { rules: strict, allow: none } = buildRules({ generic: false })
    expect(redactText('DB_PASSWORD=hunter2-is-not-real', strict, none).text).toBe('DB_PASSWORD=hunter2-is-not-real')
  })
})

describe('options', () => {
  test('patterns and allow', async () => {
    const built = buildRules({ patterns: ['ACME-[0-9]{6}', '('], allow: ['sk_test_PUBLICsample000000'] })
    expect(built.problems).toEqual(['invalid pattern /(/'])
    expect(redactText('id ACME-123456', built.rules, built.allow).text).toBe('id [redacted:custom]')
    expect(redactText('sk_test_PUBLICsample000000', built.rules, built.allow).text).toBe('sk_test_PUBLICsample000000')
  })

  test('counts hits by kind, and a second pass finds nothing new', async () => {
    const once = redactText('ghp_FAKEfake0123456789abcdefghijABCDEFGHIJ\nDB_PASSWORD=hunter2-is-not-real', rules, allow)
    expect(once.hits).toEqual({ 'github-token': 1, 'secret-value': 1 })
    expect(redactText(once.text, rules, allow).hits).toEqual({})
  })
})

describe('redactBlocks', () => {
  test('text blocks and tool_result content, other blocks untouched', async () => {
    const tool = { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'cat .env' } }
    const { content, hits } = redactBlocks(
      [
        tool,
        { type: 'tool_result', tool_use_id: 't1', content: 'TOKEN=ghp_FAKEfake0123456789abcdefghijABCDEFGHIJ' },
        { type: 'tool_result', tool_use_id: 't2', content: [{ type: 'text', text: 'DB_PASSWORD=hunter2-is-not-real' }] },
        { type: 'text', text: 'AKIAFAKEFAKE12345678' },
      ],
      rules,
      allow,
    )
    expect(content[0]).toBe(tool)
    expect(content[1]).toEqual({ type: 'tool_result', tool_use_id: 't1', content: 'TOKEN=[redacted:github-token]' })
    expect(content[2]).toEqual({ type: 'tool_result', tool_use_id: 't2', content: [{ type: 'text', text: 'DB_PASSWORD=[redacted:secret-value]' }] })
    expect(content[3]).toEqual({ type: 'text', text: '[redacted:aws-access-key]' })
    expect(hits).toEqual({ 'github-token': 1, 'secret-value': 1, 'aws-access-key': 1 })
  })

  test('what a background task said, between its tags', async () => {
    const note = (event: string) => `<task-notification>\n<summary>Monitor event: "env"</summary>\n<event>${event}</event>\n</task-notification>`
    const read = (text: string) => (redactBlocks([{ type: 'text', text }], rules, allow).content[0] as { text?: unknown }).text

    expect(read(note('DB_PASSWORD=hunter2-is-not-real'))).toBe(note('DB_PASSWORD=[redacted:secret-value]'))
    expect(read(note('password: hunter2-is-not-real'))).toBe(note('password: [redacted:secret-value]'))
    expect(read('<result>API_KEY=hunter2-is-not-real\nPORT=80</result>')).toBe('<result>API_KEY=[redacted:secret-value]\nPORT=80</result>')
    expect(read(note('tests passed'))).toBe(note('tests passed'))
  })
})
