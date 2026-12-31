# redact

Keeps secrets that tools print out of what the model reads. A `cat .env`, `env`, a config file or a failing `curl -v` puts keys and passwords into a tool result, and from there into every later request; redact replaces them before the row is stored.

```text
GITHUB_TOKEN=[redacted:github-token]
AWS_ACCESS_KEY_ID=[redacted:aws-access-key]
DB_PASSWORD=[redacted:secret-value]
DATABASE_URL=postgres://app:[redacted:url-password]@db.local:5432/app
LOG_LEVEL=debug
```

That block is what the model answered in a live run after `cat creds.txt` on a file of fake keys: it never saw the values.

```text
/plugin install redact@claude-mods
```

## What it hides

**Known formats**, wherever they appear: private key blocks (PGP ones too, the private lines of a PuTTY `.ppk`, and one cut before its end), AWS access and secret keys, GitHub and GitLab tokens, Anthropic, OpenAI, Slack, Stripe, Google, npm, PyPI, Hugging Face, DigitalOcean and SendGrid keys, Azure Storage account keys and SAS signatures (`sig=` in a URL), Telegram bot tokens, Shopify, HashiCorp Vault, Atlassian, Databricks, Docker Hub, Grafana, Groq, xAI, Linear, Notion and Supabase tokens, Stripe webhook secrets, age keys, JWTs, the password in a connection string (with or without a user name: `redis://:…@cache`; `Password=…` or `Pwd=…` next to another key of an ADO.NET, ODBC or Npgsql string), `Authorization: Bearer|Basic|Token` values, and `Cookie:` headers whole (in `Set-Cookie:` the value alone). A cookie header whose values are all shorter than six characters or placeholders stays.

Formats are added where a token has a shape of its own. Some services' secrets do not (Twilio's auth token is 32 hex characters, like any hash): those are caught only under a secret-looking name, by the rule below. Slack and Discord webhook URLs (`hooks.slack.com/services/…`, `discord.com/api/webhooks/…`), Slack app tokens (`xapp-…`) and `Authorization: ApiKey` values are known formats too.

**Secret-named values** (`generic`): values whose name contains secret, token, password, passphrase, api key, private key, access key, auth key, client secret or credentials, in `.env`, shell, cmd and `.properties` lines (`DB_PASSWORD=…`, `export API_KEY="…"`, `set TOKEN=…`, `spring.datasource.password=…`, a compose list item `- POSTGRES_PASSWORD=…`, a quoted `"DB_PASSWORD=…"` as `docker inspect` prints), plain YAML (`POSTGRES_PASSWORD: s3cr3t`, `password: hunter2  # comment`) and quoted JSON/YAML/code (`"apiKey": "…"`, `password: '…'`); also as Read, Grep, `cat -n` and `grep -rn` show a file's lines, after a line number or a path, as `docker compose logs` prints them (`web-1  | …`, also with `-t`), in a diff and as a `curl -v` header, and in JSON inside a JSON string (`\"apiKey\": \"…\"`). In code also with a type (`apiKey: string = '…'`), as `:=`, `=>` and `define('DB_PASSWORD', '…')`; a variable in capitals inside a line (`ENV DB_PASSWORD=…`, `Environment=API_KEY=…`, `NODE_ENV=production DB_PASSWORD=… node app.js`, a log line); and the `value` after a `name` in capitals, as Kubernetes and ECS list an environment. Placeholders stay: `changeme`, `<your-key>`, `${API_KEY}`, `$TOKEN`, `xxxx`, numbers, booleans, `process.env.X`, versions (`^3.0.0`), words code has there (`credentials: 'include'`, `secrets: inherit`), and anything shorter than six characters. In plain YAML, a value with spaces (prose, `${{ secrets.X }}`), a block scalar, an anchor, an alias, a tag or a type (`password: string`) stays too.

Also under such a name: a query parameter or form field (`?access_token=…`, `&client_secret=…`, and signatures as in `X-Amz-Signature=…`; page tokens such as `nextPageToken` stay, as they are needed to read on) and the value after `--password`, `--passwd`, `--passphrase` or `--…-password` on a command line. After a space, an unquoted word of letters alone stays (`--password string` in a help text), so a password that is one plain word is hidden only as `--password=word` or in quotes. The same goes for a variable set on a command line (`docker run -e DB_PASSWORD=…`, `--env`, `--build-arg`), the password in `curl -u user:…`, the one in a `.netrc` entry with a login and a header (`curl -H 'X-API-Key: …'`).

Code stays as it is, so the model edits the code it read: a call (`password = getpass.getpass()`, `api_key = os.getenv("API_KEY")`) and, with spaces around `=`, a variable or attribute (`API_KEY = settings.OPENAI_KEY`); a literal in code (`password = "hunter2"`) still goes. So do names that point at a secret rather than hold one: `TOKEN_URL`, `DB_PASSWORD_FILE`, `"secretName"`, `token_type` (`…_name`, `…_file`, `…_path`, `…_url`, `…_id`, `…_type`, `…_policy` and the like), and names that only contain a secret word (`tokenizer`, `max_tokens`, `js-tokens`).

Each secret becomes `[redacted:<kind>]`, so the model knows a value was there and asks for it, or reads it through an environment variable, instead of guessing.

## Where

Rows from the outside world: tool results, rows tools hand over, what a `Monitor` or a subagent reports from the background, attachments (`@file`), settings-hook context, messages from other agents, and what a command prints that you run with `!` (`!cat .env`, its output and its errors). Your own prompts, and the `!` command as you typed it, pass untouched unless `prompts` is on: a key you paste on purpose is one you meant to give.

## What it does not change

The model and the API never receive the value. Two things keep it, as Claude Code stores them and no plugin can change them:

- **your screen**: a tool's row draws from its own record, so you still see what the tool printed. The output of a `!` command has no such record: you see `[redacted:…]` there too, in the transcript file as well. Run the command in another terminal, or after `/redact off`, to read the value
- **the local transcript file**: next to each tool result Claude Code keeps that record (`toolUseResult`) as the tool made it

So redact protects what leaves your machine and what the model can repeat, not the transcript on disk.

If redact itself fails on a row (its hook throws or runs out of time), the row's text is withheld as `[redacted:unchecked]` with a note rather than sent as it came; `/redact off` lets it through.

## `/redact`

`/redact` shows what was hidden this session by kind; the status line shows the count. `/redact off` lets secrets through for the session, until `/clear`, `/resume` or `/branch` at the latest; `/redact on` resumes; both only from the person at the prompt, never from another agent or a channel.

## Options

| Option | Default | |
| --- | --- | --- |
| `prompts` | `false` | Redact your prompts too |
| `generic` | `true` | Hide secret-named values, not only known formats |
| `patterns` | `[]` | Extra regular expressions, hidden as `[redacted:custom]` |
| `allow` | `[]` | Exact values that are not secrets (a public test key) |
