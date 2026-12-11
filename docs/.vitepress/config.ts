import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitepress';

const { plugins } = JSON.parse(
  readFileSync(new URL('../../.claude-plugin/marketplace.json', import.meta.url), 'utf8'),
);
const mods = [...plugins].sort((a, b) => a.name.localeCompare(b.name, 'en'));

const SITE = 'https://stanislavkozachenko.github.io/claude-mods/';
const DESCRIPTION =
  'A collection of Claude Code mods, shipped as plugins: guard destructive commands, redact secrets, watch context and Actions spend.';

export default defineConfig({
  lang: 'en-US',
  title: 'claude-mods',
  titleTemplate: ':title — claude-mods',
  description: DESCRIPTION,
  base: '/claude-mods/',
  cleanUrls: true,
  lastUpdated: true,
  sitemap: { hostname: SITE },
  head: [
    ['link', { rel: 'icon', type: 'image/svg+xml', href: '/claude-mods/favicon.svg' }],
    ['meta', { property: 'og:type', content: 'website' }],
    ['meta', { property: 'og:site_name', content: 'claude-mods' }],
    ['meta', { name: 'twitter:card', content: 'summary' }],
  ],
  markdown: {
    // A README's inline code may contain `{{ … }}` (a GitHub Actions
    // expression, say). Vue would read that as interpolation and fail the
    // paragraph, so such a code span is marked v-pre: VitePress already does
    // this for fenced blocks.
    config(md) {
      md.renderer.rules.code_inline = (tokens, idx, options, _env, self) => {
        const token = tokens[idx];
        if (token.content.includes('{{')) token.attrSet('v-pre', '');
        return `<code${self.renderAttrs(token)}>${md.utils.escapeHtml(token.content)}</code>`;
      };
    },
  },
  // Each page's own address, title and description, for search engines and link previews.
  transformPageData(pageData) {
    const path = pageData.relativePath.replace(/(?:^|\/)index\.md$/, '').replace(/\.md$/, '');
    const title = pageData.frontmatter.layout === 'home' ? pageData.title : `${pageData.title} — claude-mods`;
    const description = pageData.description || DESCRIPTION;
    pageData.frontmatter.head ??= [];
    pageData.frontmatter.head.push(
      ['link', { rel: 'canonical', href: SITE + path }],
      ['meta', { property: 'og:url', content: SITE + path }],
      ['meta', { property: 'og:title', content: title }],
      ['meta', { property: 'og:description', content: description }],
    );
  },

  themeConfig: {
    logo: { src: '/favicon.svg', alt: 'claude-mods', width: 24, height: 24 },
    nav: [
      { text: 'Mods', link: '/mods/' },
      { text: 'Install', link: '/install' },
      { text: 'Develop', link: '/develop' },
      { text: 'GitHub', link: 'https://github.com/StanislavKozachenko/claude-mods' },
    ],

    sidebar: [
      {
        text: 'Guide',
        items: [
          { text: 'Install', link: '/install' },
          { text: 'Develop', link: '/develop' },
        ],
      },
      {
        text: 'Mods',
        items: mods.map(mod => ({ text: mod.name, link: `/mods/${mod.name}` })),
      },
    ],

    socialLinks: [
      { icon: 'github', link: 'https://github.com/StanislavKozachenko/claude-mods' },
    ],

    search: {
      provider: 'local',
    },

    footer: {
      message: 'Released under the MIT License.',
      copyright: 'Copyright © Stanislav Kozachenko',
    },

    editLink: {
      pattern: 'https://github.com/StanislavKozachenko/claude-mods/edit/main/docs/:path',
      text: 'Edit this page on GitHub',
    },
  },
});
