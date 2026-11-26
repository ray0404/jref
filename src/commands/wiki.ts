/**
 * Wiki Command
 * Bidirectional .mediawiki conversion and structural inspection.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { Command } from '../utils/command.js';
import type { CLIOptions, CommandContext, CommandResult } from '../types/index.js';
import {
  convertMediaWiki,
  extractMediaWikiMetadata,
  type ConvertMediaWikiResult,
  type MediaWikiCollisionPolicy,
  type MediaWikiDirection,
  type MediaWikiMetadata,
} from '../api/mediawiki.js';

interface WikiFlags {
  direction?: MediaWikiDirection;
  output?: string;
  format?: 'json' | 'text';
  collision?: MediaWikiCollisionPolicy;
  includeMetadata?: boolean;
  includeRaw?: boolean;
  tableClass?: string;
}

const VALID_DIRECTIONS = new Set<MediaWikiDirection>([
  'to-markdown',
  'to-html',
  'from-markdown',
  'from-html',
]);

const VALID_COLLISIONS = new Set<MediaWikiCollisionPolicy>([
  'error',
  'skip',
  'overwrite',
]);

function targetExtensionForDirection(direction: MediaWikiDirection): string {
  switch (direction) {
    case 'to-markdown':
      return '.md';
    case 'to-html':
      return '.html';
    case 'from-markdown':
    case 'from-html':
      return '.mediawiki';
  }
}

function sourceExtensionsForDirection(direction: MediaWikiDirection): string[] {
  switch (direction) {
    case 'to-markdown':
    case 'to-html':
      return ['.mediawiki', '.wiki'];
    case 'from-markdown':
      return ['.md', '.markdown'];
    case 'from-html':
      return ['.html', '.htm'];
  }
}

function replaceExtension(filePath: string, newExt: string): string {
  const ext = extname(filePath);
  return ext ? `${filePath.slice(0, -ext.length)}${newExt}` : `${filePath}${newExt}`;
}

function collectFiles(dir: string, extensions: string[]): string[] {
  const results: string[] = [];
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(full, extensions));
    } else if (entry.isFile()) {
      const ext = extname(entry.name).toLowerCase();
      if (extensions.includes(ext)) {
        results.push(full);
      }
    }
  }
  return results.sort();
}

function writeWithCollisionPolicy(
  destPath: string,
  content: string,
  policy: MediaWikiCollisionPolicy
): 'written' | 'skipped' {
  if (existsSync(destPath)) {
    if (policy === 'error') {
      throw new Error(`Destination file already exists: ${destPath} (use --collision skip|overwrite)`);
    }
    if (policy === 'skip') {
      return 'skipped';
    }
  }
  mkdirSync(dirname(destPath), { recursive: true });
  writeFileSync(destPath, content, 'utf8');
  return 'written';
}

export class WikiCommand extends Command {
  readonly definition = {
    name: 'wiki',
    description: 'Convert and inspect .mediawiki (wikitext) files bidirectionally',
    usage: 'jref wiki <convert|inspect> <input> [options]',
    options: [
      {
        flags: '--direction <to-markdown|to-html|from-markdown|from-html>',
        description: 'Conversion direction for wiki convert',
      },
      {
        flags: '--output <path>',
        description: 'Output file or directory path (defaults to stdout for single file)',
      },
      {
        flags: '--format <json|text>',
        description: 'Output format (json or text)',
        defaultValue: 'text',
      },
      {
        flags: '--collision <error|skip|overwrite>',
        description: 'Collision policy when output file exists',
        defaultValue: 'error',
      },
      {
        flags: '--include-metadata',
        description: 'Include extracted headings, links, categories, and templates',
      },
      {
        flags: '--include-raw',
        description: 'Include original input string in JSON output',
      },
      {
        flags: '--table-class <class>',
        description: 'CSS class for generated wikitext tables',
        defaultValue: 'wikitable',
      },
    ],
    examples: [
      'jref wiki convert docs/guide.mediawiki --direction to-markdown',
      'jref wiki convert docs/guide.md --direction from-markdown --output docs/guide.mediawiki --collision overwrite',
      'jref wiki inspect docs/guide.mediawiki --format json',
    ],
  };

  async execute(
    args: string[],
    options: CLIOptions,
    _context: CommandContext
  ): Promise<CommandResult> {
    try {
      const { subcommand, inputPath, flags } = this.parseArgs(args);

      if (!subcommand || (subcommand !== 'convert' && subcommand !== 'inspect')) {
        return this.error('Subcommand must be "convert" or "inspect". Usage: jref wiki <convert|inspect> <input>', options);
      }

      if (!inputPath) {
        return this.error('Input file or directory path is required.', options);
      }

      const resolvedInput = resolve(inputPath);
      if (!existsSync(resolvedInput)) {
        return this.error(`Input path not found: ${inputPath}`, options);
      }

      const format = flags.format ?? (options.json ? 'json' : 'text');

      if (subcommand === 'inspect') {
        return await this.executeInspect(resolvedInput, format, options);
      }

      if (!flags.direction || !VALID_DIRECTIONS.has(flags.direction)) {
        return this.error(
          'Valid --direction is required: to-markdown | to-html | from-markdown | from-html',
          options
        );
      }

      const collision: MediaWikiCollisionPolicy = flags.collision ?? 'error';
      if (!VALID_COLLISIONS.has(collision)) {
        return this.error(`Invalid --collision policy: ${collision}`, options);
      }

      return await this.executeConvert(resolvedInput, flags, collision, format, options);
    } catch (err) {
      return this.error(`Wiki command failed: ${(err as Error).message}`, options);
    }
  }

  private async executeInspect(
    resolvedInput: string,
    format: 'json' | 'text',
    options: CLIOptions
  ): Promise<CommandResult> {
    const stat = statSync(resolvedInput);
    const files = stat.isDirectory()
      ? collectFiles(resolvedInput, ['.mediawiki', '.wiki'])
      : [resolvedInput];

    const inspected: Array<{ path: string; metadata: MediaWikiMetadata }> = files.map((file) => {
      const content = readFileSync(file, 'utf8');
      const rel = stat.isDirectory() ? relative(resolvedInput, file) : file;
      return {
        path: rel,
        metadata: extractMediaWikiMetadata(content),
      };
    });

    const payload = {
      count: inspected.length,
      files: inspected,
    };

    if (format === 'json' || options.json) {
      return this.success(JSON.stringify(payload, null, 2), payload);
    }

    const lines = inspected.map((item) => {
      const m = item.metadata;
      return `${item.path}: title=${m.title ?? 'null'}, headings=${m.headings.length}, links=${m.links.length}, categories=${m.categories.length}, templates=${m.templates.length}`;
    });
    const textOut = lines.join('\n') || 'No .mediawiki files found.';
    if (!options.silent) {
      process.stdout.write(textOut + '\n');
    }
    return this.success(textOut, payload);
  }

  private async executeConvert(
    resolvedInput: string,
    flags: WikiFlags,
    collision: MediaWikiCollisionPolicy,
    format: 'json' | 'text',
    options: CLIOptions
  ): Promise<CommandResult> {
    const direction = flags.direction!;
    const stat = statSync(resolvedInput);

    if (stat.isFile()) {
      const content = readFileSync(resolvedInput, 'utf8');
      const result = await convertMediaWiki(content, {
        direction,
        sourcePath: resolvedInput,
        includeMetadata: flags.includeMetadata,
        includeRaw: flags.includeRaw,
        wikiTableClass: flags.tableClass,
      });

      let writeStatus: 'stdout' | 'written' | 'skipped' = 'stdout';
      if (flags.output) {
        const dest = resolve(flags.output);
        writeStatus = writeWithCollisionPolicy(dest, result.output, collision);
      }

      if (format === 'json' || options.json) {
        const jsonPayload = { ...result, writeStatus };
        return this.success(JSON.stringify(jsonPayload, null, 2), jsonPayload);
      }

      if (!flags.output && !options.silent) {
        process.stdout.write(result.output + '\n');
      }
      return this.success(result.output, { ...result, writeStatus });
    }

    // Directory batch conversion
    if (!flags.output) {
      return this.error('--output <dir> is required when converting a directory.', options);
    }

    const outDir = resolve(flags.output);
    const targetExt = targetExtensionForDirection(direction);
    const sourceFiles = collectFiles(resolvedInput, sourceExtensionsForDirection(direction));

    const items: Array<{
      sourcePath: string;
      targetPath: string;
      status: 'written' | 'skipped';
      result: ConvertMediaWikiResult;
    }> = [];

    for (const srcFile of sourceFiles) {
      const rel = relative(resolvedInput, srcFile);
      const destFile = join(outDir, replaceExtension(rel, targetExt));
      const content = readFileSync(srcFile, 'utf8');
      const result = await convertMediaWiki(content, {
        direction,
        sourcePath: rel,
        includeMetadata: flags.includeMetadata,
        includeRaw: flags.includeRaw,
        wikiTableClass: flags.tableClass,
      });
      const status = writeWithCollisionPolicy(destFile, result.output, collision);
      items.push({ sourcePath: rel, targetPath: destFile, status, result });
    }

    const payload = { count: items.length, items };
    if (format === 'json' || options.json) {
      return this.success(JSON.stringify(payload, null, 2), payload);
    }

    const summary = items.map((i) => `${i.status}: ${i.sourcePath} -> ${i.targetPath}`).join('\n');
    if (!options.silent) {
      process.stdout.write(summary + '\n');
    }
    return this.success(summary, payload);
  }

  protected parseArgs(args: string[]): {
    subcommand?: string;
    inputPath?: string;
    flags: WikiFlags;
  } {
    const flags: WikiFlags = {};
    const positional: string[] = [];

    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg === '--direction') {
        flags.direction = args[++i] as MediaWikiDirection;
      } else if (arg === '--output' || arg === '-o') {
        flags.output = args[++i];
      } else if (arg === '--format' || arg === '-f') {
        flags.format = args[++i] as 'json' | 'text';
      } else if (arg === '--collision') {
        flags.collision = args[++i] as MediaWikiCollisionPolicy;
      } else if (arg === '--include-metadata') {
        flags.includeMetadata = true;
      } else if (arg === '--include-raw') {
        flags.includeRaw = true;
      } else if (arg === '--table-class') {
        flags.tableClass = args[++i];
      } else if (!arg.startsWith('-')) {
        positional.push(arg);
      }
    }

    return {
      subcommand: positional[0],
      inputPath: positional[1],
      flags,
    };
  }
}
