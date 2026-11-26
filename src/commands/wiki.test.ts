import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { WikiCommand } from './wiki.js';
import { registry, registerBuiltinCommands } from '../utils/command.js';

describe('WikiCommand', () => {
  let command: WikiCommand;
  let tempDir: string;

  beforeEach(() => {
    command = new WikiCommand();
    tempDir = mkdtempSync(join(tmpdir(), 'jref-wiki-test-'));
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('has the expected command definition', () => {
    expect(command.definition.name).toBe('wiki');
    expect(command.definition.options.length).toBeGreaterThan(0);
  });

  it('converts a single .mediawiki file to markdown with --format json, --include-metadata, and --include-raw', async () => {
    const srcFile = join(tempDir, 'guide.mediawiki');
    const wikiContent = '= User Guide =\n\nSee [[Architecture|the architecture]] and {{Draft}}.\n[[Category:Docs]]';
    writeFileSync(srcFile, wikiContent, 'utf8');

    const res = await command.execute(
      ['convert', srcFile, '--direction', 'to-markdown', '--format', 'json', '--include-metadata', '--include-raw'],
      { json: true, silent: true },
      { stdinIsPipe: false }
    );

    expect(res.success).toBe(true);
    const parsed = JSON.parse(res.output!);
    expect(parsed.direction).toBe('to-markdown');
    expect(parsed.output).toContain('# User Guide');
    expect(parsed.raw).toBe(wikiContent);
    expect(parsed.metadata?.title).toBe('User Guide');
    expect(parsed.metadata?.categories).toEqual(['Docs']);
    expect(parsed.metadata?.templates).toEqual(['Draft']);
    expect(parsed.warnings.some((w: any) => w.code === 'UNRESOLVED_TEMPLATE')).toBe(true);
  });

  it('converts a single file to --output and respects collision policies (error, skip, overwrite)', async () => {
    const srcFile = join(tempDir, 'doc.mediawiki');
    const outFile = join(tempDir, 'doc.md');
    writeFileSync(srcFile, '== Hello ==\n\nWorld.', 'utf8');
    writeFileSync(outFile, 'EXISTING CONTENT', 'utf8');

    // Default / explicit 'error'
    const errRes = await command.execute(
      ['convert', srcFile, '--direction', 'to-markdown', '--output', outFile],
      { silent: true },
      { stdinIsPipe: false }
    );
    expect(errRes.success).toBe(false);
    expect(readFileSync(outFile, 'utf8')).toBe('EXISTING CONTENT');

    // 'skip'
    const skipRes = await command.execute(
      ['convert', srcFile, '--direction', 'to-markdown', '--output', outFile, '--collision', 'skip'],
      { json: true, silent: true },
      { stdinIsPipe: false }
    );
    expect(skipRes.success).toBe(true);
    expect(readFileSync(outFile, 'utf8')).toBe('EXISTING CONTENT');

    // 'overwrite'
    const overwriteRes = await command.execute(
      ['convert', srcFile, '--direction', 'to-markdown', '--output', outFile, '--collision', 'overwrite'],
      { json: true, silent: true },
      { stdinIsPipe: false }
    );
    expect(overwriteRes.success).toBe(true);
    expect(readFileSync(outFile, 'utf8')).toContain('## Hello');
  });

  it('converts a directory of .mediawiki files into an output directory', async () => {
    const inDir = join(tempDir, 'wiki-src');
    const outDir = join(tempDir, 'md-out');
    mkdirSync(inDir, { recursive: true });
    writeFileSync(join(inDir, 'a.mediawiki'), '= Page A =\nText A', 'utf8');
    writeFileSync(join(inDir, 'b.mediawiki'), '= Page B =\nText B', 'utf8');

    const res = await command.execute(
      ['convert', inDir, '--direction', 'to-markdown', '--output', outDir, '--format', 'json'],
      { json: true, silent: true },
      { stdinIsPipe: false }
    );

    expect(res.success).toBe(true);
    expect(existsSync(join(outDir, 'a.md'))).toBe(true);
    expect(existsSync(join(outDir, 'b.md'))).toBe(true);
    expect(readFileSync(join(outDir, 'a.md'), 'utf8')).toContain('# Page A');
  });

  it('inspects .mediawiki file and directory without mutating files', async () => {
    const fileA = join(tempDir, 'alpha.mediawiki');
    const content = '== Alpha ==\nSee [[Beta]] and {{Note}}.\n[[Category:Core]]';
    writeFileSync(fileA, content, 'utf8');

    const fileRes = await command.execute(
      ['inspect', fileA, '--format', 'json'],
      { json: true, silent: true },
      { stdinIsPipe: false }
    );
    expect(fileRes.success).toBe(true);
    const data = JSON.parse(fileRes.output!);
    expect(data.files).toHaveLength(1);
    expect(data.files[0].metadata.headings).toHaveLength(1);
    expect(data.files[0].metadata.categories).toEqual(['Core']);
    expect(data.files[0].metadata.templates).toEqual(['Note']);
    expect(readFileSync(fileA, 'utf8')).toBe(content);

    const dirRes = await command.execute(
      ['inspect', tempDir, '--format', 'text'],
      { silent: true },
      { stdinIsPipe: false }
    );
    expect(dirRes.success).toBe(true);
    expect(dirRes.output).toContain('alpha.mediawiki');
  });

  it('registers wiki in global command registry for CLI, shell, and MCP', async () => {
    await registerBuiltinCommands();
    const registered = registry.get('wiki');
    expect(registered).toBeDefined();
    expect(registered?.definition.name).toBe('wiki');
  });
});
