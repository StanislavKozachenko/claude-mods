---
layout: home
title: claude-mods — Claude Code mods, shipped as plugins
titleTemplate: false
description: 'Small TypeScript functions that hook into Claude Code: guard destructive commands, redact secrets, watch context and Actions spend. Install once from the marketplace.'

hero:
  name: claude-mods
  text: Claude Code mods, shipped as plugins
  tagline: 'Small TypeScript functions that hook into Claude Code: guard destructive commands, redact secrets, watch context and Actions spend. Install once from the marketplace.'
  actions:
    - theme: brand
      text: Install
      link: /install
    - theme: alt
      text: View on GitHub
      link: https://github.com/StanislavKozachenko/claude-mods

features:
  - title: Safe by default
    details: Guard blocks destructive shell commands and secret files before they run, in Bash and PowerShell. Redact keeps keys, tokens and passwords that tools print out of what the model reads and the next request sends.
  - title: See the context
    details: context-bar draws the context window as a stacked bar above the prompt, one colour per /context category, so you see where the window goes without running /context.
  - title: Know what a turn did
    details: turn-stats adds tool calls by tool, failures, files changed and cost to the "Worked for" line each turn ends with.
  - title: Actions spend
    details: ci-budget keeps GitHub Actions spend in sight — the month's minutes and cost, budgets, cache and artifacts, risky workflows as they are written, and runs that hang.
  - title: Notifications
    details: notify says what happened — a long turn finished, a permission prompt or a question waiting, an Actions budget running low — on the desktop and, through Claude Code push, on your phone.
  - title: Project tint
    details: tint gives each repository a calm hue of its own on the desktop app's backdrop, and a warning glow on main, release branches and production folders.
  - title: One marketplace
    details: Add claude-mods once, install the mods you want from it, and turn on auto-update so each new release arrives on its own.
---
