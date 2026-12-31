# guard

Blocks destructive shell commands and access to secret files before they run.

Settings `permissions.deny` rules match command prefixes, so `cd app && rm -rf ~`, `rm -fr /`, `rm -r -f /` or `git push origin main -f` get past them. guard sees every tool call inside Claude Code, splits compound commands the way Bash quotes them, looks inside what a shell is handed to run (`bash -c "…"`, `eval`, `$(…)`, a heredoc to `sh`, `echo '…' | sh`, `(…; echo '…') | sh`, `eval "$(echo '…')"`), normalizes flags and wrappers (`sudo`, `env`, `VAR=1`, `timeout`), reads past the reserved words a command follows (`then`, `do`, `else`, `{`, `!`) and the redirections before it (`2>/dev/null rm …`), and resolves symlinks before it lets a file through. Quoted text and heredoc data are not commands: a commit message that mentions `rm -rf ~` or `curl … | sh` passes.

```text
/plugin install guard@claude-mods
```

## What it blocks

**Destructive commands** (`Bash`, and `Monitor`, which runs a shell command too), anywhere in a compound command:

| Rule | Blocks | Lets through |
| --- | --- | --- |
| `rm-rf` | `rm` recursive + force on `/`, `~`, `$HOME`, `.`, `..`, `../..`, `$(pwd)`, `$(git rev-parse --show-toplevel)`, `*`, `/usr`, `/home/me`, `C:/`, a bare `$VAR/`, however it is spelled (`//`, `src/../..`) | `rm -rf node_modules`, `rm -rf ./dist`, `rm -rf "${OUT:?}/"` |
| `find-delete` | `find … -delete` and `find … -exec rm` under `/`, `~`, `$HOME` or `/home/me` whatever it looks for, and under the other `rm-rf` targets (`.`, `..`, `/usr`) when nothing picks the files: `find . -type f -delete` | `find . -name '*.pyc' -delete`, `find . -type d -empty -delete`, `find node_modules -delete`, `find /tmp/x -delete` |
| `git-force-push` | `--force`, `-f`, `-fu`, `+refspec` | `--force-with-lease` |
| `git-push-delete` | `git push --delete` / `-d`, `git push origin :branch`, `--mirror`, `--prune` with `--all`, `--tags` or a `*` refspec, on any branch or tag, as a force push is | `--dry-run`, `git push origin HEAD:main`, `git branch -d` |
| `git-reset-hard` | `git reset --hard` | `--soft`, `--mixed` |
| `git-clean` | `git clean -f…` | `git clean -n` |
| `chmod-777` | `chmod -R 777` | `chmod 755 file` |
| `disk-write` | `mkfs*`, `dd of=/dev/…` | `dd of=./disk.img` |
| `pipe-to-shell` | `curl … \| sh`, `wget … \| sudo bash`, `curl … \| /bin/bash -s`, `curl … \| tee install.sh \| sh`, `cat <(curl …) \| sh`, `echo "$(curl …)" \| sh`, `curl … \| (cd /tmp && sh)`, `curl … \| source /dev/stdin`, `curl … \| python3 -` (also `node`, `perl`, `ruby` and `php` without a program of their own), `bash <(curl …)`, `sh < <(curl …)`, `source <(curl …)`, `bash -c "$(curl …)"`, `eval "$(curl …)"` | `curl -o install.sh …`, `curl … \| jq .`, `curl … \| bash import.sh`, `curl … \| python3 -m json.tool`, `curl … \| node -e '…'`, `diff <(curl …) <(curl …)`, `eval "$(ssh-agent -s)"` |
| `fork-bomb` | `:(){ :\|:& };:` | |

**Secret files**: `.env`, `.env.*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa`, `id_ed25519` and friends, `.npmrc`, `.pypirc`, `.netrc`, `.git-credentials`, `.aws/credentials`, `.docker/config.json`, direnv's `.envrc`, `.pgpass`, `.my.cnf`, `.htpasswd`, keystores (`*.jks`, `*.keystore`), and CLI tokens: `.kube/config`, GitHub CLI's `hosts.yml`, `.vault-token`, Terraform's `.terraformrc` and `credentials.tfrc.json`, gcloud's `application_default_credentials.json` and `credentials.db`, Azure CLI's `msal_token_cache.json`, `.cargo/credentials`, `.gem/credentials` and your own `.gradle/gradle.properties`; except `.env.example`, `.env.sample`, `.env.template`, `.env.dist` and `*.pub`.

They are blocked for `Read`, `Edit`, `Write`, `NotebookEdit` and `Grep`, on the path as given and on where it resolves (a symlink to `.env` is `.env`), and in shell commands that read, send or write them: `cat .env`, `grep KEY .env`, `curl -d @.env`, `curl -d@.env`, `curl -F file=@.env`, `wget --post-file=.env`, `echo X >> .env`, `exec 3<.env`, `cp .env /tmp`, `git add .env`, `find . -name .env -exec cat {} \;`. A shell pattern aimed at one counts as naming it: `cat .env*`, `cat .en?`, `cat .en{v,}`, `cat ~/.aws/cred*`, `cat ~/.ssh/id_*`. A pattern is aimed at a file when it spells out at least half of its name; one that is only wide enough to reach it (`cat *`, `cat src/*`, `cat *.json`) passes, as nothing is expanded against the disk. Commands that only name them pass: `cp .env.example .env`, `echo .env >> .gitignore`, `source .env`.

So are the git commands that print one (`git show HEAD:.env`, `git diff .env`, `git log -p .env`, `git blame .env`, `git cat-file -p HEAD:.env`, `git grep KEY -- .env`), `aws s3 cp .env s3://…`, which uploads it, and `aws s3 cp s3://…/.env -`, which prints it. What shows no content passes: `git log .env`, `git diff --stat .env`, `git diff -- . ':!.env'`, `git grep -l KEY`, a download from a bucket to a file.

**PowerShell** (the `PowerShell` tool of Claude Code on Windows) gets the same rules and options, read in PowerShell's own syntax: cmdlets and their aliases, case-insensitive parameters that may be abbreviated (`-rec`, `-fo`), and `-Name:value`.

| Rule | Blocks | Lets through |
| --- | --- | --- |
| `rm-rf` | `Remove-Item -Recurse` (and `rm`, `del`, `rd`, `ri`, `cmd /c rd /s`) on `C:\`, `C:\Users\me`, `$env:USERPROFILE`, `$HOME`, `.`, `..`, a bare `$dir\`. PowerShell's `-Recurse` deletes without asking even without `-Force`, so `-Force` is not required for the block | `Remove-Item -Recurse -Force .\node_modules`, `rm -r dist` |
| `pipe-to-shell` | `iwr … \| iex`, `irm … \| Invoke-Expression`, `iex (New-Object Net.WebClient).DownloadString(…)` | `iwr … -OutFile install.ps1` |
| `disk-write` | `Format-Volume`, `Clear-Disk`, `Initialize-Disk`, `Remove-Partition`, `diskpart`, `format D:` | `Get-Volume` |
| `chmod-777` | `icacls … /grant Everyone:F /T` | `icacls … /grant me:R` |
| git rules | as for Bash | |

Secret files are blocked in `Get-Content`/`gc`/`type`, `Select-String`, `Copy-Item`/`Move-Item` sources, `Set-Content`/`Add-Content`/`Out-File` paths, redirections (`> .env`) and `Invoke-WebRequest -InFile`; `Copy-Item .env.example .env` and `Add-Content .gitignore ".env"` pass.

The model gets the rule and what to do instead, e.g.:

```text
guard blocked this (git-force-push): it force-pushes and can overwrite commits on the remote. Use --force-with-lease, or ask the user.
```

## `/guard`

- `/guard` lists the active rules and what was blocked this session
- `/guard off` pauses it for the session, until `/clear`, `/resume` or `/branch` at the latest; `/guard on` resumes it. Only accepted from the person (the prompt, Remote Control, the SDK host), never from another agent, a peer session or a channel message

The status line shows `guard: N blocked` (or `guard: paused`).

## Options

Set them in `/config` or under `pluginConfigs.guard.options` in settings:

| Option | Default | |
| --- | --- | --- |
| `destructive` | `true` | Block destructive commands |
| `rmMode` | `dangerous` | `any` blocks every `rm -rf` |
| `secrets` | `true` | Protect secret files |
| `blockCommands` | `[]` | Extra regular expressions tested against every `Bash` and `Monitor` command, e.g. `\bnpm publish\b` |
| `protectPaths` | `[]` | Extra gitignore-like globs no tool may read or write, e.g. `migrations/**` |
| `allowPaths` | `[]` | Globs exempt from the file rules, e.g. `test/fixtures/**` |

## Limits

If guard itself fails on a call (its hook throws or runs out of time), the call is refused rather than run unchecked; `/guard off` pauses guard if that ever gets in the way.

guard is a safety net against accidents, not a sandbox. The command check is a heuristic, not a full shell: aliases, functions, variables built up and expanded (`c=rm; $c -rf ~`), scripts the model writes and then runs, interpreters (`python -c`, `node -e`), PowerShell script blocks and `Start-Process` are not inspected. Use Claude Code's sandbox and permission modes for containment.
