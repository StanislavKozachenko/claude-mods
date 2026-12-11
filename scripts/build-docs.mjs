// Generates the mod pages of the documentation site from the marketplace and
// each mod's README, so a mod is documented in one place: its own README.
//
//   node scripts/build-docs.mjs     (or `npm run docs:dev` / `npm run docs:build`)
//
// Writes docs/mods/<name>.md and docs/mods/index.md. The folder is git-ignored:
// edit the READMEs, not the output.

import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const OUT = join(ROOT, 'docs', 'mods')
const GITHUB = 'https://github.com/StanislavKozachenko/claude-mods'

const { plugins } = JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'marketplace.json'), 'utf8'))
const mods = [...plugins].sort((a, b) => a.name.localeCompare(b.name, 'en'))
const names = new Set(mods.map(mod => mod.name))

// YAML scalar for an arbitrary string: JSON.stringify quotes and escapes the
// colons, quotes and backslashes a description may carry.
const yaml = value => JSON.stringify(value)

const page = (fields, body) =>
  ['---', ...Object.entries(fields).map(([key, value]) => `${key}: ${yaml(value)}`), '---', '', body].join('\n')

// A README links its neighbours as `../<mod>` (relative to plugins/<mod>/); on
// the site that is `/mods/<mod>`.
const siteLinks = text =>
  text.replace(/\]\(\.\.\/([a-z0-9-]+)\)/g, (match, name) => (names.has(name) ? `](/mods/${name})` : match))

const readme = (name, description) => {
  const path = join(ROOT, 'plugins', name, 'README.md')
  const text = siteLinks(readFileSync(path, 'utf8')).trimEnd()

  return page(
    { description, editLink: false },
    [
      text,
      '',
      `[Edit this README on GitHub](${GITHUB}/blob/main/plugins/${name}/README.md)`,
      '',
    ].join('\n'),
  )
}

const cell = text => String(text).replace(/\|/g, '\\|')

const index = () => {
  const rows = mods.map(mod => `| [${mod.name}](/mods/${mod.name}) | ${cell(mod.category ?? '')} | ${cell(mod.description)} |`)

  return page(
    {
      title: 'Mods',
      description: `Every mod in the claude-mods marketplace: ${mods.map(mod => mod.name).join(', ')}.`,
      editLink: false,
    },
    [
      `# Mods`,
      '',
      `${mods.length === 1 ? 'One mod' : `${mods.length} mods`}, each installed from the marketplace and versioned on its own.`,
      '',
      '| Mod | Category | What it does |',
      '| --- | --- | --- |',
      ...rows,
      '',
      'Add the marketplace once, then install the ones you want:',
      '',
      '```text',
      '/plugin marketplace add StanislavKozachenko/claude-mods',
      '/plugin install <mod>@claude-mods',
      '```',
      '',
      'See [Install](/install) for the HTTPS form and how updates arrive.',
      '',
    ].join('\n'),
  )
}

mkdirSync(OUT, { recursive: true })

for (const mod of mods) {
  writeFileSync(join(OUT, `${mod.name}.md`), readme(mod.name, mod.description), 'utf8')
}
writeFileSync(join(OUT, 'index.md'), index(), 'utf8')

// A mod that left the marketplace leaves no page behind. Only this folder is
// touched: docs/mods holds nothing but generated pages.
for (const file of readdirSync(OUT)) {
  const isGenerated = file === 'index.md' || (file.endsWith('.md') && names.has(file.slice(0, -3)))
  if (!isGenerated) rmSync(join(OUT, file), { recursive: true, force: true })
}

console.log(`docs: ${mods.length} mod pages in docs/mods/`)
