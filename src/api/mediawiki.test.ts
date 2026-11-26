import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import {
  convertMediaWiki,
  extractMediaWikiMetadata,
  convertMediaWikiBatch,
} from './mediawiki.js';
import { ProjectSnapshotSchema } from '../types/index.js';

describe('MediaWiki API', () => {
  describe('validation and core result fields', () => {
    it('throws on invalid direction or nullish input', async () => {
      await expect(
        convertMediaWiki('hello', { direction: 'invalid' as any })
      ).rejects.toThrow(/direction/i);

      await expect(
        convertMediaWiki(null as any, { direction: 'to-markdown' })
      ).rejects.toThrow();
    });

    it('computes deterministic SHA-256 contentHash and ISO-8601 convertedAt', async () => {
      const res = await convertMediaWiki('= Title =\n\nHello world.', {
        direction: 'to-html',
      });
      const expectedHash = createHash('sha256').update(res.output, 'utf8').digest('hex');

      expect(res.direction).toBe('to-html');
      expect(res.html).toBe(res.output);
      expect(res.contentHash).toBe(expectedHash);
      expect(() => new Date(res.convertedAt).toISOString()).not.toThrow();
      expect(res.convertedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });

    it('includes raw input when includeRaw is true and metadata when includeMetadata is true', async () => {
      const input = '== Overview ==\nSee [[Architecture|the arch]].';
      const res = await convertMediaWiki(input, {
        direction: 'to-markdown',
        sourcePath: 'docs/overview.mediawiki',
        includeRaw: true,
        includeMetadata: true,
      });

      expect(res.raw).toBe(input);
      expect(res.sourcePath).toBe('docs/overview.mediawiki');
      expect(res.markdown).toBe(res.output);
      expect(res.html).toBeTruthy();
      expect(res.metadata).toBeDefined();
      expect(res.metadata?.title).toBe('Overview');
      expect(res.metadata?.headings).toEqual([{ level: 2, text: 'Overview' }]);
      expect(res.metadata?.links).toEqual([
        { target: 'Architecture', label: 'the arch', kind: 'internal' },
      ]);
    });
  });

  describe('to-html and to-markdown conversions', () => {
    it('converts headings levels 1 through 6 and clamps >6 to 6', async () => {
      const wiki = [
        '= H1 =',
        '== H2 ==',
        '=== H3 ===',
        '==== H4 ====',
        '===== H5 =====',
        '====== H6 ======',
        '======= H7 =======',
      ].join('\n');

      const htmlRes = await convertMediaWiki(wiki, { direction: 'to-html' });
      expect(htmlRes.output).toContain('<h1>H1</h1>');
      expect(htmlRes.output).toContain('<h2>H2</h2>');
      expect(htmlRes.output).toContain('<h3>H3</h3>');
      expect(htmlRes.output).toContain('<h4>H4</h4>');
      expect(htmlRes.output).toContain('<h5>H5</h5>');
      expect(htmlRes.output).toContain('<h6>H6</h6>');
      expect(htmlRes.output).toContain('<h6>H7</h6>');

      const mdRes = await convertMediaWiki(wiki, { direction: 'to-markdown' });
      expect(mdRes.output).toContain('# H1');
      expect(mdRes.output).toContain('## H2');
      expect(mdRes.output).toContain('###### H6');
      expect(mdRes.output).toContain('###### H7');
    });

    it('converts bold, italic, combined bold+italic, and inline code without mis-nesting', async () => {
      const wiki = `This has '''bold''', ''italic'', '''''both''''', and <code>inline()</code>.`;
      const htmlRes = await convertMediaWiki(wiki, { direction: 'to-html' });
      expect(htmlRes.output).toContain('<strong>bold</strong>');
      expect(htmlRes.output).toContain('<em>italic</em>');
      expect(htmlRes.output).toContain('<strong><em>both</em></strong>');
      expect(htmlRes.output).toContain('<code>inline()</code>');

      const mdRes = await convertMediaWiki(wiki, { direction: 'to-markdown' });
      expect(mdRes.output).toContain('**bold**');
      expect(mdRes.output).toContain('*italic*');
      expect(mdRes.output).toContain('***both***');
      expect(mdRes.output).toContain('`inline()`');
    });

    it('converts syntaxhighlight and pre/code blocks', async () => {
      const wiki = '<syntaxhighlight lang="ts">\nconst x = 1;\n</syntaxhighlight>';
      const htmlRes = await convertMediaWiki(wiki, { direction: 'to-html' });
      expect(htmlRes.output).toContain('<pre><code class="language-ts">const x = 1;</code></pre>');

      const mdRes = await convertMediaWiki(wiki, { direction: 'to-markdown' });
      expect(mdRes.output).toContain('```ts\nconst x = 1;\n```');
    });

    it('converts nested unordered and ordered lists', async () => {
      const wiki = [
        '* Item 1',
        '** Nested 1.1',
        '* Item 2',
        '',
        '# First',
        '## Sub-first',
        '# Second',
      ].join('\n');

      const htmlRes = await convertMediaWiki(wiki, { direction: 'to-html' });
      expect(htmlRes.output).toContain('<ul>');
      expect(htmlRes.output).toContain('<li>Item 1');
      expect(htmlRes.output).toContain('<li>Nested 1.1</li>');
      expect(htmlRes.output).toContain('<ol>');
      expect(htmlRes.output).toContain('<li>First');
      expect(htmlRes.output).toContain('<li>Sub-first</li>');

      const mdRes = await convertMediaWiki(wiki, { direction: 'to-markdown' });
      expect(mdRes.output).toContain('- Item 1');
      expect(mdRes.output).toContain('  - Nested 1.1');
      expect(mdRes.output).toContain('1. First');
      expect(mdRes.output).toContain('  1. Sub-first');
    });

    it('converts MediaWiki tables to HTML and Markdown tables', async () => {
      const wiki = [
        '{| class="wikitable"',
        '! Name !! Role',
        '|-',
        '| Alice || Admin',
        '|-',
        '| Bob || User',
        '|}',
      ].join('\n');

      const htmlRes = await convertMediaWiki(wiki, { direction: 'to-html' });
      expect(htmlRes.output).toContain('<table');
      expect(htmlRes.output).toContain('<th>Name</th>');
      expect(htmlRes.output).toContain('<td>Alice</td>');

      const mdRes = await convertMediaWiki(wiki, { direction: 'to-markdown' });
      expect(mdRes.output).toContain('| Name | Role |');
      expect(mdRes.output).toContain('| --- | --- |');
      expect(mdRes.output).toContain('| Alice | Admin |');
    });

    it('converts internal links, external links, files, and categories with lossiness warning in markdown', async () => {
      const wiki = [
        'See [[Main Page]] and [[Help:Contents|Help]].',
        'Visit [https://example.com Example Site].',
        '[[File:diagram.png|Architecture Diagram]]',
        '[[Category:Documentation]]',
      ].join('\n');

      const mdRes = await convertMediaWiki(wiki, { direction: 'to-markdown' });
      expect(mdRes.output).toContain('[Main Page](Main_Page)');
      expect(mdRes.output).toContain('[Help](Help:Contents)');
      expect(mdRes.output).toContain('[Example Site](https://example.com)');
      expect(mdRes.output).toContain('![Architecture Diagram](diagram.png)');
      expect(mdRes.warnings.some((w) => w.code === 'LOSSY_CONSTRUCT')).toBe(true);
    });

    it('handles templates and special tags safely without crashing', async () => {
      const wiki = [
        '{{Infobox|title=JREF|version=1.5}}',
        '<nowiki>[[Not a link]]</nowiki>',
        '<ref>Citation 1</ref>',
      ].join('\n');

      const res = await convertMediaWiki(wiki, {
        direction: 'to-markdown',
        includeMetadata: true,
      });

      expect(res.metadata?.templates).toContain('Infobox');
      expect(res.warnings.some((w) => w.code === 'UNRESOLVED_TEMPLATE')).toBe(true);
      expect(res.output).toContain('{{Infobox|title=JREF|version=1.5}}');
      expect(res.output).toContain('[[Not a link]]');
    });
  });

  describe('from-markdown and from-html conversions', () => {
    it('converts Markdown to MediaWiki wikitext', async () => {
      const md = [
        '# Guide',
        '',
        'This is **bold**, *italic*, and `code`.',
        '',
        '- Bullet A',
        '  - Nested B',
        '',
        '1. Step One',
        '',
        '[Example](https://example.com)',
        '',
        '```ts',
        'const a = 42;',
        '```',
        '',
        '| Col1 | Col2 |',
        '| --- | --- |',
        '| Val1 | Val2 |',
      ].join('\n');

      const res = await convertMediaWiki(md, {
        direction: 'from-markdown',
        wikiTableClass: 'wikitable sortable',
      });

      expect(res.mediawiki).toBe(res.output);
      expect(res.output).toContain('= Guide =');
      expect(res.output).toContain("'''bold'''");
      expect(res.output).toContain("''italic''");
      expect(res.output).toContain('<code>code</code>');
      expect(res.output).toContain('* Bullet A');
      expect(res.output).toContain('** Nested B');
      expect(res.output).toContain('# Step One');
      expect(res.output).toContain('[https://example.com Example]');
      expect(res.output).toContain('<syntaxhighlight lang="ts">\nconst a = 42;\n</syntaxhighlight>');
      expect(res.output).toContain('{| class="wikitable sortable"');
      expect(res.output).toContain('! Col1 !! Col2');
      expect(res.output).toContain('| Val1 || Val2');
      expect(res.output).toContain('|}');
    });

    it('converts HTML to MediaWiki wikitext', async () => {
      const html = `
        <h2>Section</h2>
        <p>Hello <strong>world</strong> and <em>universe</em>.</p>
        <p><a href="https://example.org">Org</a></p>
        <ul><li>One</li><li>Two</li></ul>
      `;

      const res = await convertMediaWiki(html, { direction: 'from-html' });
      expect(res.mediawiki).toBe(res.output);
      expect(res.output).toContain('== Section ==');
      expect(res.output).toContain("'''world'''");
      expect(res.output).toContain("''universe''");
      expect(res.output).toContain('[https://example.org Org]');
      expect(res.output).toContain('* One');
      expect(res.output).toContain('* Two');
    });
  });

  describe('extractMediaWikiMetadata', () => {
    it('extracts headings, internal/external/category/file links, templates, and fallback title', () => {
      const wiki = [
        '{{Stub}}',
        '== First Heading ==',
        'Link to [[Alpha|A]] and [https://test.dev Test].',
        '[[File:logo.svg|Logo]]',
        '[[Category:CLI]]',
        '[[Category:Tools]]',
      ].join('\n');

      const meta = extractMediaWikiMetadata(wiki, 'Fallback Title');
      expect(meta.title).toBe('First Heading');
      expect(meta.headings).toEqual([{ level: 2, text: 'First Heading' }]);
      expect(meta.categories).toEqual(['CLI', 'Tools']);
      expect(meta.templates).toEqual(['Stub']);
      expect(meta.links).toEqual(
        expect.arrayContaining([
          { target: 'Alpha', label: 'A', kind: 'internal' },
          { target: 'https://test.dev', label: 'Test', kind: 'external' },
          { target: 'logo.svg', label: 'Logo', kind: 'file' },
          { target: 'Category:CLI', kind: 'category' },
        ])
      );

      const noHeadingMeta = extractMediaWikiMetadata('Just plain text.', 'My Page');
      expect(noHeadingMeta.title).toBe('My Page');
    });
  });

  describe('round-trip stability & custom adapters', () => {
    it('round-trips Markdown -> MediaWiki -> Markdown cleanly', async () => {
      const md = '## Intro\n\nHello **world** and [Docs](https://docs.example.com).';
      const toWiki = await convertMediaWiki(md, { direction: 'from-markdown' });
      const backToMd = await convertMediaWiki(toWiki.output, { direction: 'to-markdown' });

      expect(backToMd.output).toContain('## Intro');
      expect(backToMd.output).toContain('**world**');
      expect(backToMd.output).toContain('[Docs](https://docs.example.com)');
    });

    it('supports custom injectable adapters', async () => {
      const res = await convertMediaWiki('custom input', {
        direction: 'to-markdown',
        adapters: {
          wikitextToHtml: async (w) => `<p>ADAPTED:${w}</p>`,
          htmlToMarkdown: async (h) => `MD(${h})`,
        },
      });

      expect(res.html).toBe('<p>ADAPTED:custom input</p>');
      expect(res.output).toBe('MD(<p>ADAPTED:custom input</p>)');
    });
  });

  describe('convertMediaWikiBatch', () => {
    it('converts a batch of entries and aggregates warnings and errors', async () => {
      const batch = await convertMediaWikiBatch(
        [
          { sourcePath: 'a.mediawiki', content: '= A =\n{{WarnMe}}' },
          { sourcePath: 'b.mediawiki', content: null as any },
        ],
        { direction: 'to-markdown', includeMetadata: true }
      );

      expect(batch.results).toHaveLength(1);
      expect(batch.errors).toHaveLength(1);
      expect(batch.errors[0].sourcePath).toBe('b.mediawiki');
      expect(batch.warnings.some((w) => w.code === 'UNRESOLVED_TEMPLATE')).toBe(true);
    });
  });

  describe('ProjectSnapshotSchema MediaWiki integration', () => {
    it('validates snapshots with mediawikiMetadata, mediawikiConversions, and sources[].mediawiki', async () => {
      const res = await convertMediaWiki('= Page =\n\n[[Category:Docs]]', {
        direction: 'to-markdown',
        sourcePath: 'docs/page.mediawiki',
        includeMetadata: true,
      });

      const snapshot = {
        directoryStructure: 'docs/page.mediawiki',
        files: {
          'docs/page.mediawiki': '= Page =\n\n[[Category:Docs]]',
          'docs/page.md': res.output,
        },
        mediawikiMetadata: {
          'docs/page.mediawiki': res.metadata!,
        },
        mediawikiConversions: [
          {
            direction: res.direction,
            sourcePath: 'docs/page.mediawiki',
            targetPath: 'docs/page.md',
            contentHash: res.contentHash,
            convertedAt: res.convertedAt,
            warnings: res.warnings,
          },
        ],
        sources: [
          {
            url: 'https://wiki.example.com/Page',
            scrapedAt: res.convertedAt,
            markdown: res.output,
            html: res.html!,
            mediawiki: '= Page =',
            mediawikiMetadata: res.metadata!,
          },
        ],
      };

      const parsed = ProjectSnapshotSchema.safeParse(snapshot);
      expect(parsed.success).toBe(true);
    });
  });
});
