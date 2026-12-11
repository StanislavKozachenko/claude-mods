---
title: Develop
description: Where a mod lives, how to load one from disk with hot reload, and how to validate, typecheck and test it before opening a pull request.
---

# Develop

Each mod lives in `plugins/<name>/` and is a regular Claude Code plugin whose `hooks/hooks.json` names a TypeScript hooks module.

```text
plugins/<name>/
  .claude-plugin/plugin.json   # name, version, description, userConfig
  hooks/hooks.json             # { "modules": ["./register.ts"] }
  hooks/register.ts            # export const register: Register = (on, options) => { ... }
  hooks/*.test.ts              # tests run by `claude plugin test`
  types/index.d.ts             # only if the mod keeps values in $.state
  tsconfig.json                # extends the types Claude Code writes on load
  README.md
```

```bash
npm ci                                    # pins the Claude Code version CI checks against
npx claude --plugin-dir plugins/<name>    # load a mod from disk; saving a file hot-reloads it
npm run check -- <name>                   # validate, typecheck and test one mod
```

`npm run check -- <name>` runs `claude plugin validate --strict`, `tsc` and `claude plugin test` for that mod; without a name it checks every mod.

Loading writes the API's types for that Claude Code build to `plugins/<name>/.claude-plugin/types/` (git-ignored), which your editor and `tsc` read. That `.d.ts` is the API reference; inside Claude Code, the `plugin-authoring` skill explains it.

## Adding a mod

- Start at version `0.0.0`; the first release makes it `0.1.0`
- Add the mod to `.claude-plugin/marketplace.json` with its name, `"version": "0.0.0"` and `"source": "./plugins/<name>"`, and to the `mod` options in `.github/workflows/release.yml` (`npm run check` fails until both are there). The first release moves its source to its release tag
- Mods run on Linux, Windows and macOS, whose builds have different built-in tools (Linux has no `Grep`): match a tool that is not on every build by name, not by its types. CI checks each mod on all three

## Submitting changes

Nothing is pushed to `main` directly. Every change goes through an issue and a pull request:

1. Open (or pick) an issue
2. Branch from `main`: `feat/…`, `fix/…`, `docs/…`, `ci/…`, `chore/…`
3. Make the change, add or update tests
4. Run `npm run check` — it must pass
5. Open a pull request with `Closes #N` in the body; CI runs automatically
6. A maintainer squash-merges it once the `CI ok` check is green

One change per branch, issue and PR.

## Commit and PR titles

PRs are squash-merged and the PR title becomes the commit on `main`, so it is a single [Conventional Commits](https://www.conventionalcommits.org/) line:

```text
feat(guard): block git push --force to protected branches
fix(guard): match rm with split -r -f flags
docs: describe local development
ci: cache npm in the mods job
```

- The scope is the mod name when the change is inside `plugins/<name>/`
- `feat` → minor, `fix` / `perf` / `refactor` → patch, `!` after the type (`feat(guard)!:`) → major
- No `Closes #N` in commit messages, only in the PR body; no co-author trailers

CI checks the PR title.

The full workflow, including releases and dependencies, is in [CONTRIBUTING.md](https://github.com/StanislavKozachenko/claude-mods/blob/main/CONTRIBUTING.md).
