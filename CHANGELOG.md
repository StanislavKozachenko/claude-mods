# Changelog

All notable changes to this project will be documented in this file.

Each mod is versioned on its own: entries are headed `[<mod> <version>]` and tagged `<mod>--v<version>`.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and each mod adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [guard 0.8.0] - 2026-12-31

### Added

- block find that deletes a home or a project, or prints a secret file (#292)
- block a download piped to python, node, perl, ruby or php (#290)

### Fixed

- do not take a pattern or an excluded file for a file that is read (#282)

---

## [ci-budget 0.3.1] - 2026-12-31

### Fixed

- stop watching runs GitHub does not list (#280)

---

## [redact 0.7.0] - 2026-12-31

### Added

- hide the tokens of more services (#286)

### Fixed

- hide secrets inside a line and in more spellings (#288)
- leave words code has under a secret-looking name (#284)

---

## [ci-budget 0.3.0] - 2026-12-29

### Added

- follow gh run rerun and block a dispatch through gh api (#274)

### Fixed

- keep a new run watch when the one it replaced ends (#276)
- see gh workflow run in the Monitor tool (#270)
- keep the block after /clear (#269)

---

## [turn-stats 0.2.2] - 2026-12-29

### Fixed

- show the summaries of a transcript resumed with /resume (#268)

---

## [context-bar 0.2.4] - 2026-12-29

### Fixed

- keep the band hidden after /clear (#267)

---

## [redact 0.6.0] - 2026-12-29

### Added

- hide secrets in the output of ! commands (#273)

### Fixed

- draw the status line again after /clear (#266)
- hide values in Monitor events and docker compose logs (#264)
- hide the private part of a PuTTY key (#265)

---

## [guard 0.7.1] - 2026-12-29

### Fixed

- check a download a loop reads and prints to a shell (#278)
- draw the status line again after /clear (#263)
- check a shell in a group a download or a script is piped into (#262)
- check the commands the Monitor tool runs (#261)

---

## [redact 0.5.0] - 2026-12-28

### Fixed

- hide credentials on a command line, in a .netrc and in Slack URLs (#247)
- hide secret-named values in diffs, curl -v headers, escaped JSON and docker inspect (#243)
- hide a private key cut before its end, and PGP ones (#237)
- leave a long CSS class that starts with sk- (#249)
- hide a password with @ or # in it to its end (#239)

---

## [guard 0.7.0] - 2026-12-24

### Fixed

- check what a group or a substitution hands a shell (#245)

---

## [context-bar 0.2.3] - 2026-12-24

### Fixed

- measure again after /clear, /resume and /rewind (#241)

---

## [ci-budget 0.2.5] - 2026-12-24

### Fixed

- find a push behind setsid, flock and coproc, and after an arithmetic shift (#235)

---

## [guard 0.6.0] - 2026-12-24

### Fixed

- read << in arithmetic as a shift, not a heredoc (#229)
- check literal text piped into a shell (#233)
- check the command behind setsid, flock and coproc (#231)

---

## [notify 0.3.3] - 2026-12-23

### Fixed

- follow a permission prompt by the call it is for (#222)

---

## [ci-budget 0.2.4] - 2026-12-23

### Fixed

- block and remind only for runs the measured owner pays for (#226)
- find a push or a dispatch in a here-string, after env -u and git --git-dir (#218)

---

## [guard 0.5.0] - 2026-12-23

### Added

- block the other git commands and aws s3 cp - that print a secret file (#220)
- block rm -rf of $(git rev-parse --show-toplevel) and git push --prune of all refs (#216)

### Fixed

- block a download that echo, printf or cat prints into a shell (#214)
- check a command after env -u, git --git-dir and a $'…' word (#212)

---

## [context-bar 0.2.2] - 2026-12-22

### Fixed

- show the percentage alone where the summary does not fit (#177)

---

## [turn-stats 0.2.1] - 2026-12-22

### Fixed

- keep the summaries another session stored (#175)

---

## [tint 0.1.1] - 2026-12-22

### Fixed

- name a repository whose remote is a Windows path (#205)
- match production branches by default, not every name that starts with prod (#185)

---

## [notify 0.3.2] - 2026-12-22

### Fixed

- do not call a failed or refused turn done (#183)
- keep backslashes in a Linux notification (#179)
- announce an open question whatever other calls do meanwhile (#181)

---

## [ci-budget 0.2.3] - 2026-12-22

### Fixed

- watch the repo a dispatch names with -R (#209)
- watch the repo a cd before the push or the dispatch leads to (#193)
- find a push or a dispatch after a leading redirection (#191)

---

## [redact 0.4.0] - 2026-12-22

### Added

- hide cookies, URL query secrets, connection string passwords and --password (#187)

---

## [guard 0.4.0] - 2026-12-22

### Added

- block rm -rf of // and ../.., and pushes that delete on the remote (#201)
- block git show, git diff and aws s3 uploads of a secret file (#203)

### Fixed

- block a download a shell runs from /dev/stdin or a piped process substitution (#195)
- check a command and its files after a leading redirection (#189)
- check every path of a PowerShell list (#199)
- do not take a Select-String pattern for a secret file (#197)
- check curl.exe and wget.exe secret files in PowerShell (#170)
- check a here-string script handed to a shell (#168)

---

## [context-bar 0.2.1] - 2026-12-15

### Fixed

- show 1M, not 1000k, just below a million tokens (#144)

---

## [redact 0.3.3] - 2026-12-15

### Changed

- read a long line dense in dashes in linear time (#150)

---

## [ci-budget 0.2.2] - 2026-12-15

### Fixed

- read a process substitution as part of its command (#162)
- watch the repo and commit a push from another folder sends (#158)
- warn again when a new month reaches a warnAt level (#154)
- count a runner as macOS or Windows only by a label that names it (#148)
- recognise a GitHub remote behind an SSH host alias (#146)

---

## [guard 0.3.4] - 2026-12-15

### Fixed

- block a shell handed a download as its script (#164)
- block a shell run on a download through a process substitution (#160)
- block a shell pattern aimed at a secret file (#156)
- do not take a grep pattern or a jq filter for a secret file (#152)

---

## [notify 0.3.1] - 2026-12-11

### Fixed

- keep the underscores of file and variable names in the notification text (#127)

---

## [guard 0.3.3] - 2026-12-11

### Fixed

- block a secret file attached to a curl or wget option (#119)

---

## [ci-budget 0.2.1] - 2026-12-11

### Fixed

- recognise a remote on ssh.github.com:443 and ignore look-alike hosts (#131)
- check a schedule written without quotes (#129)
- report a workflow_run loop only when the workflow lists its own name (#125)
- act on a real git push or gh workflow run, not on text that mentions one (#123)
- count a schedule's runs only on the days it fires (#121)
- warn about a job without a timeout when only its steps have one (#117)

---

## [redact 0.3.2] - 2026-12-10

### Fixed

- keep one placeholder for a token that is a URL's user name (#110)

### Changed

- check a long unbroken run for secret names in linear time (#112)

---

## [guard 0.3.2] - 2026-12-10

### Fixed

- block a curl form upload of a secret file (#108)

---

## [redact 0.3.1] - 2026-12-03

### Fixed

- hide a URL password without a user name and withhold a row redact could not check (#104)

---

## [guard 0.3.1] - 2026-12-03

### Fixed

- check commands after shell keywords and read pipe-to-shell from the parsed line (#102)
- refuse a call guard could not check (#100)

---

## [tint 0.1.0] - 2026-11-25

### Added

- add the tint mod (#95)

---

## [redact 0.3.0] - 2026-11-23

### Added

- plain YAML values, compose lists and .properties keys (#92)

### Fixed

- hide .env lines as Read and Grep show them (#88)
- leave code and names that point at a secret (#84)

---

## [guard 0.3.0] - 2026-11-23

### Added

- more secret files (#90)

### Fixed

- read Bash quoting and check what a shell is handed to run (#87)

---

## [turn-stats 0.2.0] - 2026-11-13

### Added

- the whole breakdown in the ctrl+o view (#77)
- lines added and removed (#75)

### Fixed

- keep each summary on its own turn's line and count only written files (#73)

---

## [redact 0.2.0] - 2026-10-22

### Added

- recognise more token formats (#62)

---

## [context-bar 0.2.0] - 2026-10-22

### Added

- show the tokens left before auto-compaction (#58)

---

## [ci-budget 0.2.0] - 2026-10-22

### Added

- show the status line only when the budget matters (#56)

---

## [guard 0.2.0] - 2026-10-22

### Added

- inspect PowerShell commands (#54)

---

## [notify 0.3.0] - 2026-10-05

### Added

- phone notifications through Claude Code push (#33)

---

## [ci-budget 0.1.1] - 2026-10-05

### Changed

- point to notify for desktop budget notifications (#29)

---

## [notify 0.2.0] - 2026-10-05

### Added

- **Breaking:** budget notifications, one switch per notification (#27)

---

## [ci-budget 0.1.0] - 2026-10-05

### Added

- add the ci-budget mod (#25)

---

## [redact 0.1.0] - 2026-10-05

### Added

- add the redact mod (#23)

---

## [notify 0.1.0] - 2026-10-05

### Added

- add the notify mod (#21)

---

## [turn-stats 0.1.0] - 2026-10-05

### Added

- add the turn-stats mod (#19)

---

## [context-bar 0.1.0] - 2026-10-05

### Added

- add the context-bar mod (#17)

---

## [guard 0.1.0] - 2026-10-05

### Added

- add the guard mod (#8)

---

