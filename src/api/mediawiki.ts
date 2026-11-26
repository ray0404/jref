/**
 * @module API/MediaWiki
 * Bidirectional MediaWiki (wikitext) conversion, metadata extraction,
 * and batch processing utilities.
 */

import { createHash } from 'node:crypto';
import { basename, extname } from 'node:path';

export type MediaWikiDirection =
  | 'to-markdown'
  | 'to-html'
  | 'from-markdown'
  | 'from-html';

export type MediaWikiCollisionPolicy = 'error' | 'skip' | 'overwrite';

export interface MediaWikiHeading {
  level: number; // 1..6
  text: string;
}

export interface MediaWikiLink {
  target: string;
  label?: string;
  kind: 'internal' | 'external' | 'category' | 'file';
}

export interface MediaWikiConversionWarning {
  code:
    | 'UNRESOLVED_TEMPLATE'
    | 'UNSUPPORTED_TAG'
    | 'COMPLEX_TABLE'
    | 'LOSSY_CONSTRUCT'
    | 'FALLBACK_CONVERTER';
  message: string;
  location?: string;
}

export interface MediaWikiMetadata {
  title: string | null;
  headings: MediaWikiHeading[];
  links: MediaWikiLink[];
  categories: string[];
  templates: string[];
}

export interface ConvertMediaWikiOptions {
  direction: MediaWikiDirection;
  title?: string;
  sourcePath?: string;
  includeRaw?: boolean;
  includeMetadata?: boolean;
  wikiTableClass?: string; // e.g. "wikitable"
  // Optional injectable adapters for testing or custom engines
  adapters?: {
    wikitextToHtml?: (wikitext: string, opts: ConvertMediaWikiOptions) => Promise<string> | string;
    htmlToMarkdown?: (html: string, opts: ConvertMediaWikiOptions) => Promise<string> | string;
    markdownToHtml?: (markdown: string, opts: ConvertMediaWikiOptions) => Promise<string> | string;
    htmlToWikitext?: (html: string, opts: ConvertMediaWikiOptions) => Promise<string> | string;
    markdownToWikitext?: (markdown: string, opts: ConvertMediaWikiOptions) => Promise<string> | string;
  };
}

export interface ConvertMediaWikiResult {
  direction: MediaWikiDirection;
  sourcePath?: string;
  output: string;
  markdown?: string;
  html?: string;
  mediawiki?: string;
  raw?: string;
  metadata?: MediaWikiMetadata;
  warnings: MediaWikiConversionWarning[];
  contentHash: string; // sha256 hex digest of `output`
  convertedAt: string; // ISO-8601 timestamp
}

export interface MediaWikiBatchEntry {
  sourcePath: string;
  content: string;
  title?: string;
}

export interface MediaWikiBatchError {
  sourcePath: string;
  error: string;
}

export interface MediaWikiBatchResult {
  results: ConvertMediaWikiResult[];
  warnings: MediaWikiConversionWarning[];
  errors: MediaWikiBatchError[];
}

const VALID_DIRECTIONS = new Set<MediaWikiDirection>([
  'to-markdown',
  'to-html',
  'from-markdown',
  'from-html',
]);

function sha256Hex(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function unescapeHtml(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function deriveFallbackTitle(options: ConvertMediaWikiOptions): string | undefined {
  if (options.title) return options.title;
  if (!options.sourcePath) return undefined;
  const base = basename(options.sourcePath);
  const ext = extname(base);
  return ext ? base.slice(0, -ext.length) : base;
}

/**
 * Extracts headings, internal/external/file/category links, and template names
 * from MediaWiki wikitext.
 */
export function extractMediaWikiMetadata(
  wikitext: string,
  fallbackTitle?: string
): MediaWikiMetadata {
  const headings: MediaWikiHeading[] = [];
  const links: MediaWikiLink[] = [];
  const categories: string[] = [];
  const templates: string[] = [];
  const seenCategories = new Set<string>();
  const seenTemplates = new Set<string>();

  const lines = wikitext.split(/\r?\n/);
  for (const line of lines) {
    const headingMatch = line.match(/^(=+)\s*(.+?)\s*\1\s*$/);
    if (headingMatch) {
      const level = Math.min(6, Math.max(1, headingMatch[1].length));
      headings.push({ level, text: headingMatch[2].trim() });
    }
  }

  // Extract [[...]] links (internal, category, file/image)
  const wikiLinkRegex = /\[\[([^\[\]]+)\]\]/g;
  let match: RegExpExecArray | null;
  while ((match = wikiLinkRegex.exec(wikitext)) !== null) {
    const raw = match[1].trim();
    const pipeIdx = raw.indexOf('|');
    const targetRaw = (pipeIdx >= 0 ? raw.slice(0, pipeIdx) : raw).trim();
    const labelRaw = pipeIdx >= 0 ? raw.slice(pipeIdx + 1).trim() : undefined;

    if (/^Category:/i.test(targetRaw)) {
      const categoryName = targetRaw.replace(/^Category:/i, '').trim();
      if (categoryName && !seenCategories.has(categoryName)) {
        seenCategories.add(categoryName);
        categories.push(categoryName);
      }
      links.push({
        target: targetRaw,
        ...(labelRaw ? { label: labelRaw } : {}),
        kind: 'category',
      });
    } else if (/^(File|Image):/i.test(targetRaw)) {
      const fileTarget = targetRaw.replace(/^(File|Image):/i, '').trim();
      links.push({
        target: fileTarget,
        ...(labelRaw ? { label: labelRaw } : {}),
        kind: 'file',
      });
    } else {
      links.push({
        target: targetRaw,
        ...(labelRaw ? { label: labelRaw } : {}),
        kind: 'internal',
      });
    }
  }

  // Extract external links [https://... label]
  const extLinkRegex = /(?<!\[)\[(https?:\/\/[^\s\]]+)(?:\s+([^\]]+))?\](?!\])/g;
  while ((match = extLinkRegex.exec(wikitext)) !== null) {
    links.push({
      target: match[1].trim(),
      ...(match[2] ? { label: match[2].trim() } : {}),
      kind: 'external',
    });
  }

  // Extract templates {{TemplateName|...}}
  const templateRegex = /\{\{([^{}|]+)(?:\|[^{}]*)?\}\}/g;
  while ((match = templateRegex.exec(wikitext)) !== null) {
    const name = match[1].trim();
    if (name && !seenTemplates.has(name)) {
      seenTemplates.add(name);
      templates.push(name);
    }
  }

  const title = headings.length > 0 ? headings[0].text : (fallbackTitle ?? null);

  return {
    title,
    headings,
    links,
    categories,
    templates,
  };
}

function addWarning(
  warnings: MediaWikiConversionWarning[],
  warning: MediaWikiConversionWarning
): void {
  warnings.push(warning);
}

function convertInlineWikitextToHtml(
  text: string,
  warnings: MediaWikiConversionWarning[],
  targetDirection: 'to-html' | 'to-markdown'
): string {
  // Handle templates safely
  let out = text.replace(/\{\{([^{}]+)\}\}/g, (full, inner) => {
    const name = String(inner).split('|')[0].trim();
    addWarning(warnings, {
      code: 'UNRESOLVED_TEMPLATE',
      message: `Unresolved MediaWiki template "{{${name}}}" preserved verbatim.`,
    });
    return full;
  });

  // Handle [[...]] links
  out = out.replace(/\[\[([^\[\]]+)\]\]/g, (_full, inner: string) => {
    const pipeIdx = inner.indexOf('|');
    const targetRaw = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
    const labelRaw = pipeIdx >= 0 ? inner.slice(pipeIdx + 1).trim() : undefined;

    if (/^Category:/i.test(targetRaw)) {
      if (targetDirection === 'to-markdown') {
        addWarning(warnings, {
          code: 'LOSSY_CONSTRUCT',
          message: `Category link "[[${targetRaw}]]" cannot be represented natively in plain Markdown.`,
        });
      }
      return '';
    }

    if (/^(File|Image):/i.test(targetRaw)) {
      const fileTarget = targetRaw.replace(/^(File|Image):/i, '').trim();
      const alt = labelRaw || fileTarget;
      return `<img src="${fileTarget}" alt="${alt}" />`;
    }

    const href = targetRaw.replace(/\s+/g, '_');
    const label = labelRaw || targetRaw;
    return `<a href="${href}" data-wiki-target="${targetRaw}">${label}</a>`;
  });

  // Handle external links [https://... label]
  out = out.replace(
    /(?<!\[)\[(https?:\/\/[^\s\]]+)(?:\s+([^\]]+))?\](?!\])/g,
    (_full, url: string, label?: string) => {
      const textLabel = (label || url).trim();
      return `<a href="${url}">${textLabel}</a>`;
    }
  );

  // Emphasis: '''''both''''', '''bold''', ''italic''
  out = out.replace(/'''''(.+?)'''''/g, '<strong><em>$1</em></strong>');
  out = out.replace(/'''(.+?)'''/g, '<strong>$1</strong>');
  out = out.replace(/''(.+?)''/g, '<em>$1</em>');

  return out;
}

function renderListBlock(
  lines: string[],
  startIdx: number,
  warnings: MediaWikiConversionWarning[],
  targetDirection: 'to-html' | 'to-markdown'
): { html: string; nextIdx: number } {
  const stack: Array<{ tag: 'ul' | 'ol'; depth: number }> = [];
  const out: string[] = [];
  let i = startIdx;

  const closeToDepth = (targetDepth: number) => {
    while (stack.length > targetDepth) {
      const popped = stack.pop()!;
      out.push(`</li></${popped.tag}>`);
    }
  };

  while (i < lines.length) {
    const match = lines[i].match(/^([*#]+)\s*(.*)$/);
    if (!match) break;

    const markers = match[1];
    const depth = markers.length;
    const tag: 'ul' | 'ol' = markers[markers.length - 1] === '#' ? 'ol' : 'ul';
    const content = convertInlineWikitextToHtml(match[2].trim(), warnings, targetDirection);

    if (depth > stack.length) {
      while (stack.length < depth) {
        const nextTag: 'ul' | 'ol' = markers[stack.length] === '#' ? 'ol' : 'ul';
        out.push(`<${nextTag}>`);
        stack.push({ tag: nextTag, depth: stack.length + 1 });
      }
      out.push(`<li>${content}`);
    } else if (depth === stack.length) {
      if (stack[stack.length - 1].tag !== tag) {
        closeToDepth(depth - 1);
        out.push(`<${tag}>`);
        stack.push({ tag, depth });
        out.push(`<li>${content}`);
      } else {
        out.push(`</li><li>${content}`);
      }
    } else {
      closeToDepth(depth);
      out.push(`</li><li>${content}`);
    }
    i++;
  }

  closeToDepth(0);
  return { html: out.join(''), nextIdx: i };
}

function renderWikiTableBlock(
  lines: string[],
  startIdx: number,
  warnings: MediaWikiConversionWarning[],
  targetDirection: 'to-html' | 'to-markdown'
): { html: string; nextIdx: number } {
  const rows: Array<{ isHeader: boolean; cells: string[] }> = [];
  let currentCells: string[] = [];
  let currentIsHeader = false;
  let i = startIdx + 1; // skip {|

  const flushRow = () => {
    if (currentCells.length > 0) {
      rows.push({ isHeader: currentIsHeader, cells: currentCells });
      currentCells = [];
      currentIsHeader = false;
    }
  };

  while (i < lines.length) {
    const line = lines[i].trim();
    if (line.startsWith('|}')) {
      flushRow();
      i++;
      break;
    }
    if (line.startsWith('|-')) {
      flushRow();
    } else if (line.startsWith('!')) {
      currentIsHeader = true;
      const parts = line.slice(1).split('!!').map((c) => convertInlineWikitextToHtml(c.trim(), warnings, targetDirection));
      currentCells.push(...parts);
    } else if (line.startsWith('|')) {
      const parts = line.slice(1).split('||').map((c) => convertInlineWikitextToHtml(c.trim(), warnings, targetDirection));
      currentCells.push(...parts);
    }
    i++;
  }

  const rowHtml = rows.map((row) => {
    const tag = row.isHeader ? 'th' : 'td';
    return `<tr>${row.cells.map((c) => `<${tag}>${c}</${tag}>`).join('')}</tr>`;
  });

  return {
    html: `<table>${rowHtml.join('')}</table>`,
    nextIdx: i,
  };
}

function defaultWikitextToHtml(
  wikitext: string,
  warnings: MediaWikiConversionWarning[],
  targetDirection: 'to-html' | 'to-markdown'
): string {
  const placeholders: string[] = [];
  const hold = (value: string): string => {
    const id = `\u0000MWPH_${placeholders.length}\u0000`;
    placeholders.push(value);
    return id;
  };

  let working = wikitext;

  // Protect <syntaxhighlight lang="...">...</syntaxhighlight>
  working = working.replace(
    /<syntaxhighlight(?:\s+lang=["']?([^"'>\s]+)["']?)?\s*>([\s\S]*?)<\/syntaxhighlight>/gi,
    (_m, lang: string | undefined, body: string) => {
      const trimmed = body.replace(/^\r?\n|\r?\n$/g, '');
      const cls = lang ? ` class="language-${lang}"` : '';
      return hold(`<pre><code${cls}>${escapeHtml(trimmed)}</code></pre>`);
    }
  );

  // Protect <pre>...</pre>
  working = working.replace(/<pre>([\s\S]*?)<\/pre>/gi, (_m, body: string) => {
    const trimmed = body.replace(/^\r?\n|\r?\n$/g, '');
    return hold(`<pre><code>${escapeHtml(trimmed)}</code></pre>`);
  });

  // Protect <nowiki>...</nowiki>
  working = working.replace(/<nowiki>([\s\S]*?)<\/nowiki>/gi, (_m, body: string) => {
    return hold(escapeHtml(body));
  });

  // Protect inline <code>...</code>
  working = working.replace(/<code>([\s\S]*?)<\/code>/gi, (_m, body: string) => {
    return hold(`<code>${escapeHtml(body)}</code>`);
  });

  // Protect <ref>...</ref>
  working = working.replace(/<ref(?:\s+[^>]*)?>([\s\S]*?)<\/ref>/gi, (_m, body: string) => {
    addWarning(warnings, {
      code: 'LOSSY_CONSTRUCT',
      message: 'MediaWiki <ref> citation converted to inline footnote text.',
    });
    return hold(`<sup>[${escapeHtml(body.trim())}]</sup>`);
  });

  const lines = working.split(/\r?\n/);
  const blocks: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    const headingMatch = trimmed.match(/^(=+)\s*(.+?)\s*\1$/);
    if (headingMatch) {
      const level = Math.min(6, Math.max(1, headingMatch[1].length));
      const inner = convertInlineWikitextToHtml(headingMatch[2], warnings, targetDirection);
      blocks.push(`<h${level}>${inner}</h${level}>`);
      i++;
      continue;
    }

    if (trimmed.startsWith('{|')) {
      const table = renderWikiTableBlock(lines, i, warnings, targetDirection);
      blocks.push(table.html);
      i = table.nextIdx;
      continue;
    }

    if (/^[*#]+/.test(trimmed)) {
      const list = renderListBlock(lines, i, warnings, targetDirection);
      blocks.push(list.html);
      i = list.nextIdx;
      continue;
    }

    // Check if the line is solely a block placeholder (<pre>...</pre>)
    if (/^\u0000MWPH_\d+\u0000$/.test(trimmed)) {
      blocks.push(trimmed);
      i++;
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(=+)\s*(.+?)\s*\1$/.test(lines[i].trim()) &&
      !lines[i].trim().startsWith('{|') &&
      !/^[*#]+/.test(lines[i].trim()) &&
      !/^\u0000MWPH_\d+\u0000$/.test(lines[i].trim())
    ) {
      paraLines.push(convertInlineWikitextToHtml(lines[i].trim(), warnings, targetDirection));
      i++;
    }
    const joined = paraLines.filter(Boolean).join('\n');
    if (joined) {
      blocks.push(`<p>${joined}</p>`);
    }
  }

  let result = blocks.join('\n');
  result = result.replace(/\u0000MWPH_(\d+)\u0000/g, (_m, idx) => placeholders[Number(idx)]);
  return result;
}

function convertHtmlListToMarkdown(html: string, ordered: boolean, depth: number): string {
  const indent = '  '.repeat(depth);
  const items: string[] = [];
  let idx = 1;
  let cursor = 0;

  while (cursor < html.length) {
    const liStart = html.indexOf('<li>', cursor);
    if (liStart === -1) break;

    // Find matching </li> accounting for nested lists
    let pos = liStart + 4;
    let nesting = 1;
    while (pos < html.length && nesting > 0) {
      const nextOpen = html.indexOf('<li>', pos);
      const nextClose = html.indexOf('</li>', pos);
      if (nextClose === -1) break;
      if (nextOpen !== -1 && nextOpen < nextClose) {
        nesting++;
        pos = nextOpen + 4;
      } else {
        nesting--;
        if (nesting === 0) {
          const inner = html.slice(liStart + 4, nextClose);
          const nestedMatch = inner.match(/^([\s\S]*?)(<(?:ul|ol)>[\s\S]*<\/(?:ul|ol)>)$/);
          const prefix = ordered ? `${idx++}. ` : '- ';
          if (nestedMatch) {
            const textPart = nestedMatch[1].trim();
            const nestedHtml = nestedMatch[2];
            const isOrdered = nestedHtml.startsWith('<ol>');
            const innerList = nestedHtml.slice(4, -5);
            items.push(`${indent}${prefix}${textPart}`);
            items.push(convertHtmlListToMarkdown(innerList, isOrdered, depth + 1));
          } else {
            items.push(`${indent}${prefix}${inner.trim()}`);
          }
          cursor = nextClose + 5;
          break;
        }
        pos = nextClose + 5;
      }
    }
    if (nesting > 0) break;
  }

  return items.join('\n');
}

function replaceTopLevelHtmlLists(html: string): string {
  let out = '';
  let cursor = 0;

  while (cursor < html.length) {
    const ulIdx = html.indexOf('<ul>', cursor);
    const olIdx = html.indexOf('<ol>', cursor);
    let startIdx = -1;
    let tag: 'ul' | 'ol' = 'ul';

    if (ulIdx !== -1 && (olIdx === -1 || ulIdx < olIdx)) {
      startIdx = ulIdx;
      tag = 'ul';
    } else if (olIdx !== -1) {
      startIdx = olIdx;
      tag = 'ol';
    }

    if (startIdx === -1) {
      out += html.slice(cursor);
      break;
    }

    out += html.slice(cursor, startIdx);
    const openTag = `<${tag}>`;
    const closeTag = `</${tag}>`;
    let pos = startIdx + openTag.length;
    let depth = 1;

    while (pos < html.length && depth > 0) {
      const nextOpen = html.indexOf(openTag, pos);
      const nextClose = html.indexOf(closeTag, pos);
      if (nextClose === -1) break;
      if (nextOpen !== -1 && nextOpen < nextClose) {
        depth++;
        pos = nextOpen + openTag.length;
      } else {
        depth--;
        if (depth === 0) {
          const inner = html.slice(startIdx + openTag.length, nextClose);
          out += `\n${convertHtmlListToMarkdown(inner, tag === 'ol', 0)}\n`;
          cursor = nextClose + closeTag.length;
          break;
        }
        pos = nextClose + closeTag.length;
      }
    }

    if (depth > 0) {
      out += html.slice(startIdx);
      break;
    }
  }

  return out;
}

function defaultHtmlToMarkdown(html: string): string {
  let md = html;

  // Code blocks
  md = md.replace(
    /<pre><code(?:\s+class="language-([^"]+)")?>([\s\S]*?)<\/code><\/pre>/gi,
    (_m, lang: string | undefined, body: string) => {
      const decoded = unescapeHtml(body);
      return `\n\`\`\`${lang || ''}\n${decoded}\n\`\`\`\n`;
    }
  );

  // Headings
  md = md.replace(/<h([1-6])>([\s\S]*?)<\/h\1>/gi, (_m, lvl, text) => {
    return `\n${'#'.repeat(Number(lvl))} ${text.trim()}\n`;
  });

  // Tables
  md = md.replace(/<table>([\s\S]*?)<\/table>/gi, (_m, tableBody: string) => {
    const rowMatches = [...tableBody.matchAll(/<tr>([\s\S]*?)<\/tr>/gi)];
    if (rowMatches.length === 0) return '';
    const mdRows: string[] = [];
    rowMatches.forEach((rowMatch, idx) => {
      const cells = [...rowMatch[1].matchAll(/<(?:th|td)>([\s\S]*?)<\/(?:th|td)>/gi)].map((c) =>
        c[1].trim()
      );
      if (cells.length === 0) return;
      mdRows.push(`| ${cells.join(' | ')} |`);
      if (idx === 0) {
        mdRows.push(`| ${cells.map(() => '---').join(' | ')} |`);
      }
    });
    return `\n${mdRows.join('\n')}\n`;
  });

  // Lists (top-level ul/ol; nested handled recursively)
  md = replaceTopLevelHtmlLists(md);

  // Inline formatting
  md = md.replace(/<strong><em>([\s\S]*?)<\/em><\/strong>/gi, '***$1***');
  md = md.replace(/<em><strong>([\s\S]*?)<\/strong><\/em>/gi, '***$1***');
  md = md.replace(/<strong>([\s\S]*?)<\/strong>/gi, '**$1**');
  md = md.replace(/<em>([\s\S]*?)<\/em>/gi, '*$1*');
  md = md.replace(/<code>([\s\S]*?)<\/code>/gi, (_m, code: string) => `\`${unescapeHtml(code)}\``);

  // Images and links
  md = md.replace(/<img\s+src="([^"]*)"\s+alt="([^"]*)"\s*\/?>/gi, '![$2]($1)');
  md = md.replace(
    /<a\s+href="([^"]*)"(?:\s+data-wiki-target="([^"]*)")?>([\s\S]*?)<\/a>/gi,
    (_m, href: string, _target: string | undefined, label: string) => {
      return `[${label}](${href})`;
    }
  );

  // Paragraphs
  md = md.replace(/<p>([\s\S]*?)<\/p>/gi, '$1\n\n');

  return md.replace(/\n{3,}/g, '\n\n').trim();
}

function convertInlineMarkdownToWikitext(text: string): string {
  let out = text;

  // Inline code
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');

  // Images ![alt](src)
  out = out.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_m, alt: string, src: string) => {
    return alt ? `[[File:${src}|${alt}]]` : `[[File:${src}]]`;
  });

  // Links [label](url)
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label: string, url: string) => {
    if (/^https?:\/\//i.test(url)) {
      return `[${url} ${label}]`;
    }
    const cleanTarget = url.replace(/_/g, ' ');
    return cleanTarget === label ? `[[${cleanTarget}]]` : `[[${cleanTarget}|${label}]]`;
  });

  // Bold + italic, bold, italic
  out = out.replace(/\*\*\*(.+?)\*\*\*/g, "'''''$1'''''");
  out = out.replace(/\*\*(.+?)\*\*/g, "'''$1'''");
  out = out.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, "''$1''");
  out = out.replace(/(?<!_)_([^_]+)_(?!_)/g, "''$1''");

  return out;
}

function defaultMarkdownToWikitext(
  markdown: string,
  opts: ConvertMediaWikiOptions
): string {
  const placeholders: string[] = [];
  const hold = (value: string): string => {
    const id = `\u0000MDPH_${placeholders.length}\u0000`;
    placeholders.push(value);
    return id;
  };

  let working = markdown.replace(/```([a-zA-Z0-9_-]*)\r?\n([\s\S]*?)```/g, (_m, lang: string, body: string) => {
    const trimmed = body.replace(/\r?\n$/, '');
    if (lang) {
      return hold(`<syntaxhighlight lang="${lang}">\n${trimmed}\n</syntaxhighlight>`);
    }
    return hold(`<pre><code>${trimmed}</code></pre>`);
  });

  const tableClass = opts.wikiTableClass || 'wikitable';
  const lines = working.split(/\r?\n/);
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Headings
    const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const eq = '='.repeat(headingMatch[1].length);
      out.push(`${eq} ${convertInlineMarkdownToWikitext(headingMatch[2].trim())} ${eq}`);
      i++;
      continue;
    }

    // Markdown table
    if (
      line.trim().startsWith('|') &&
      i + 1 < lines.length &&
      /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])
    ) {
      const parseCells = (row: string) =>
        row
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => convertInlineMarkdownToWikitext(c.trim()));

      const headers = parseCells(line);
      out.push(`{| class="${tableClass}"`);
      out.push(`! ${headers.join(' !! ')}`);
      i += 2; // skip header and separator

      while (i < lines.length && lines[i].trim().startsWith('|')) {
        const cells = parseCells(lines[i]);
        out.push('|-');
        out.push(`| ${cells.join(' || ')}`);
        i++;
      }
      out.push('|}');
      continue;
    }

    // Unordered or ordered list
    const listMatch = line.match(/^(\s*)([-*]|\d+\.)\s+(.+)$/);
    if (listMatch) {
      const depth = Math.floor(listMatch[1].length / 2) + 1;
      const markerChar = /^\d+\./.test(listMatch[2]) ? '#' : '*';
      out.push(`${markerChar.repeat(depth)} ${convertInlineMarkdownToWikitext(listMatch[3])}`);
      i++;
      continue;
    }

    out.push(convertInlineMarkdownToWikitext(line));
    i++;
  }

  return out
    .join('\n')
    .replace(/\u0000MDPH_(\d+)\u0000/g, (_m, idx) => placeholders[Number(idx)])
    .trim();
}

function defaultHtmlToWikitext(
  html: string,
  opts: ConvertMediaWikiOptions
): string {
  let wiki = html;
  const tableClass = opts.wikiTableClass || 'wikitable';

  // Code blocks
  wiki = wiki.replace(
    /<pre><code(?:\s+class="language-([^"]+)")?>([\s\S]*?)<\/code><\/pre>/gi,
    (_m, lang: string | undefined, body: string) => {
      const decoded = unescapeHtml(body).trim();
      return lang
        ? `<syntaxhighlight lang="${lang}">\n${decoded}\n</syntaxhighlight>\n`
        : `<pre><code>${decoded}</code></pre>\n`;
    }
  );

  // Headings
  wiki = wiki.replace(/<h([1-6])>([\s\S]*?)<\/h\1>/gi, (_m, lvl, text) => {
    const eq = '='.repeat(Number(lvl));
    return `${eq} ${text.trim()} ${eq}\n`;
  });

  // Tables
  wiki = wiki.replace(/<table>([\s\S]*?)<\/table>/gi, (_m, tableBody: string) => {
    const rows = [...tableBody.matchAll(/<tr>([\s\S]*?)<\/tr>/gi)];
    if (rows.length === 0) return '';
    const lines = [`{| class="${tableClass}"`];
    rows.forEach((row, idx) => {
      const headers = [...row[1].matchAll(/<th>([\s\S]*?)<\/th>/gi)].map((c) => c[1].trim());
      const cells = [...row[1].matchAll(/<td>([\s\S]*?)<\/td>/gi)].map((c) => c[1].trim());
      if (idx > 0) lines.push('|-');
      if (headers.length > 0) lines.push(`! ${headers.join(' !! ')}`);
      if (cells.length > 0) lines.push(`| ${cells.join(' || ')}`);
    });
    lines.push('|}');
    return `${lines.join('\n')}\n`;
  });

  // Lists
  wiki = wiki.replace(/<(ul|ol)>([\s\S]*?)<\/\1>/gi, (_m, tag: string, inner: string) => {
    const marker = tag.toLowerCase() === 'ol' ? '#' : '*';
    const items = [...inner.matchAll(/<li>([\s\S]*?)<\/li>/gi)].map(
      (item) => `${marker} ${item[1].trim()}`
    );
    return `${items.join('\n')}\n`;
  });

  // Inline tags
  wiki = wiki.replace(/<strong><em>([\s\S]*?)<\/em><\/strong>/gi, "'''''$1'''''");
  wiki = wiki.replace(/<strong>([\s\S]*?)<\/strong>/gi, "'''$1'''");
  wiki = wiki.replace(/<em>([\s\S]*?)<\/em>/gi, "''$1''");
  wiki = wiki.replace(/<img\s+src="([^"]*)"\s+alt="([^"]*)"\s*\/?>/gi, '[[File:$1|$2]]');
  wiki = wiki.replace(/<a\s+href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, label: string) => {
    if (/^https?:\/\//i.test(href)) {
      return `[${href} ${label.trim()}]`;
    }
    return `[[${href}|${label.trim()}]]`;
  });

  wiki = wiki.replace(/<p>([\s\S]*?)<\/p>/gi, '$1\n\n');
  return wiki.replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Converts content bidirectionally between MediaWiki wikitext, Markdown, and HTML.
 */
export async function convertMediaWiki(
  input: string,
  options: ConvertMediaWikiOptions
): Promise<ConvertMediaWikiResult> {
  if (typeof input !== 'string') {
    throw new Error('convertMediaWiki requires a string input');
  }
  if (!options || !VALID_DIRECTIONS.has(options.direction)) {
    throw new Error(`Invalid MediaWiki conversion direction: ${String(options?.direction)}`);
  }

  const warnings: MediaWikiConversionWarning[] = [];
  const adapters = options.adapters ?? {};
  const fallbackTitle = deriveFallbackTitle(options);

  let output = '';
  let html: string | undefined;
  let markdown: string | undefined;
  let mediawiki: string | undefined;

  switch (options.direction) {
    case 'to-html': {
      html = adapters.wikitextToHtml
        ? await adapters.wikitextToHtml(input, options)
        : defaultWikitextToHtml(input, warnings, 'to-html');
      output = html;
      break;
    }
    case 'to-markdown': {
      html = adapters.wikitextToHtml
        ? await adapters.wikitextToHtml(input, options)
        : defaultWikitextToHtml(input, warnings, 'to-markdown');
      markdown = adapters.htmlToMarkdown
        ? await adapters.htmlToMarkdown(html, options)
        : defaultHtmlToMarkdown(html);
      output = markdown;
      break;
    }
    case 'from-markdown': {
      if (adapters.markdownToWikitext) {
        mediawiki = await adapters.markdownToWikitext(input, options);
      } else if (adapters.markdownToHtml && adapters.htmlToWikitext) {
        html = await adapters.markdownToHtml(input, options);
        mediawiki = await adapters.htmlToWikitext(html, options);
      } else {
        mediawiki = defaultMarkdownToWikitext(input, options);
      }
      output = mediawiki;
      break;
    }
    case 'from-html': {
      mediawiki = adapters.htmlToWikitext
        ? await adapters.htmlToWikitext(input, options)
        : defaultHtmlToWikitext(input, options);
      output = mediawiki;
      break;
    }
  }

  const metadataSource =
    options.direction === 'to-html' || options.direction === 'to-markdown'
      ? input
      : output;
  const metadata = options.includeMetadata
    ? extractMediaWikiMetadata(metadataSource, fallbackTitle)
    : undefined;

  return {
    direction: options.direction,
    ...(options.sourcePath ? { sourcePath: options.sourcePath } : {}),
    output,
    ...(markdown !== undefined ? { markdown } : {}),
    ...(html !== undefined ? { html } : {}),
    ...(mediawiki !== undefined ? { mediawiki } : {}),
    ...(options.includeRaw ? { raw: input } : {}),
    ...(metadata !== undefined ? { metadata } : {}),
    warnings,
    contentHash: sha256Hex(output),
    convertedAt: new Date().toISOString(),
  };
}

/**
 * Converts a batch of input entries, collecting per-item results, aggregated
 * warnings, and non-fatal per-item errors.
 */
export async function convertMediaWikiBatch(
  entries: MediaWikiBatchEntry[],
  options: Omit<ConvertMediaWikiOptions, 'sourcePath' | 'title'>
): Promise<MediaWikiBatchResult> {
  const results: ConvertMediaWikiResult[] = [];
  const warnings: MediaWikiConversionWarning[] = [];
  const errors: MediaWikiBatchError[] = [];

  for (const entry of entries) {
    try {
      const res = await convertMediaWiki(entry.content, {
        ...options,
        sourcePath: entry.sourcePath,
        title: entry.title,
      });
      results.push(res);
      warnings.push(...res.warnings);
    } catch (err) {
      errors.push({
        sourcePath: entry.sourcePath,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { results, warnings, errors };
}
