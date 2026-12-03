/**
 * Pack Command
 * Create a snapshot from a local directory using Repomix programmatic API
 */

import { Command } from '../utils/command.js';
import type { CLIOptions, CommandResult, CommandContext, ProjectSnapshot } from '../types/index.js';
import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from 'fs';
import { readFile, unlink, writeFile } from 'fs/promises';
const fsPromises = { readFile, unlink, writeFile };
import { resolve, relative, join } from 'path';
import { pack, mergeConfigs, runRemoteAction, isExplicitRemoteUrl, isValidShorthand, setLogLevel } from 'repomix';
import { generateDirectoryStructure } from '../utils/streaming-json.js';
import { generateInstruction } from '../utils/instruction.js';
import { isBinaryBuffer, encodeBase64 } from '../utils/binary.js';
import { chunkCode } from '../utils/chunking.js';
import { generateEmbedding } from '../utils/embeddings.js';
import { generateFileHashMap, getDeltaPaths, type FileHashMap } from '../utils/hashing.js';
import { readFromInput } from '../utils/input.js';
import { homedir, tmpdir } from 'os';
import { createHash } from 'crypto';
import { execSync } from 'child_process';
import { scrapeSources } from '../api/scrape.js';
import { convertMediaWiki, type MediaWikiMetadata } from '../api/mediawiki.js';
import type { ScrapedSource } from '../types/index.js';

interface PackFlags {
  instruction?: string;
  summary?: string;
  maxSize?: number;
  outputStyle?: 'json' | 'markdown' | 'xml' | 'plain';
  branch?: string;
  commit?: string;
  compress?: boolean;
  removeComments?: boolean;
  removeEmptyLines?: boolean;
  topFilesLength?: number;
  tokenLimit?: number;
  includeBinaries?: boolean;
  maxBinarySize?: number;
  semantic?: boolean;
  hashes?: boolean;
  delta?: string | boolean;
  stream?: boolean;
  scrape?: string[];
  scrapeFile?: string;
  scrapeFormat?: 'markdown' | 'html';
  scrapeCrawl?: boolean;
  scrapeDepth?: number;
  scrapeMaxPages?: number;
  scrapeOnlySubpaths?: boolean;
  scrapeDynamic?: boolean;
  scrapeDelay?: number;
  includeRawHtml?: boolean;
  convertMediawiki?: 'to-markdown' | 'to-html' | 'from-markdown';
}

/**
 * Collects the URLs to scrape from --scrape flags and a --scrape-file
 * (one URL per line, `#` comments and blank lines ignored), deduped
 * in first-seen order.
 */
function resolveScrapeUrls(flags: PackFlags): string[] {
  const urls: string[] = [...(flags.scrape ?? [])];
  if (flags.scrapeFile) {
    const content = readFileSync(flags.scrapeFile, 'utf8');
    for (const line of content.split('\n')) {
      const trimmed = line.trim();
      if (trimmed && !trimmed.startsWith('#')) urls.push(trimmed);
    }
  }
  return [...new Set(urls)];
}

export class PackCommand extends Command {
  readonly definition = {
    name: 'pack',
    description: 'Create a snapshot from a local directory or remote repository',
    usage: 'jref pack [directory|url] [options]',
    options: [
      {
        flags: '--semantic',
        description: 'Enable AST-aware semantic chunking and local embeddings'
      },
      {
        flags: '--instruction <text>',
        description: 'Add custom AI instructions to the snapshot'
      },
      {
        flags: '--summary <text>',
        description: 'Add a high-level file summary to the snapshot'
      },
      {
        flags: '--max-size <bytes>',
        description: 'Split snapshot into chunks if it exceeds this size (JSON only)'
      },
      {
        flags: '-s, --output-style <json|markdown|xml|plain>',
        description: 'Choose output format optimized for different LLMs'
      },
      {
        flags: '--branch <name>',
        description: 'Target a specific branch for remote repositories'
      },
      {
        flags: '--commit <hash>',
        description: 'Target a specific commit for remote repositories'
      },
      {
        flags: '--compress',
        description: 'Enable source code compression (removes unnecessary whitespace)'
      },
      {
        flags: '--remove-comments',
        description: 'Strip code comments from the output'
      },
      {
        flags: '--remove-empty-lines',
        description: 'Strip blank lines from the output'
      },
      {
        flags: '--top-files-length <number>',
        description: 'Limit the number of top-level files processed'
      },
      {
        flags: '--token-limit <number>',
        description: 'Set a maximum token limit for the output'
      },
      {
        flags: '--include-binaries',
        description: 'Include binary files encoded as Base64 in the snapshot'
      },
      {
        flags: '--max-binary-size <bytes>',
        description: 'Maximum size for a single binary file to be included'
      },
      {
        flags: '--hashes',
        description: 'Output a hash map of the directory files instead of a snapshot'
      },
      {
        flags: '--delta [remote-hashes]',
        description: 'Create a delta snapshot based on remote hashes (reads from stdin if no file given)'
      },
      {
        flags: '--stream',
        description: 'Enable real-time streaming mode for piped synchronization'
      },
      {
        flags: '--scrape <url>',
        description: 'Also scrape a web page into the snapshot (repeatable)'
      },
      {
        flags: '--scrape-file <file>',
        description: 'Scrape URLs listed in a file (one per line, # comments allowed)'
      },
      {
        flags: '--scrape-format <markdown|html>',
        description: 'Default representation for query --source-url (default: markdown; both are always stored)'
      },
      {
        flags: '--scrape-crawl',
        description: 'Crawl same-domain links from the scraped URLs (BFS)'
      },
      {
        flags: '--scrape-depth <number>',
        description: 'Maximum crawl depth for --scrape-crawl (default: 2)'
      },
      {
        flags: '--scrape-max-pages <number>',
        description: 'Maximum pages to fetch for --scrape-crawl (default: 10)'
      },
      {
        flags: '--scrape-only-subpaths',
        description: 'Only follow links under the seed URL subpaths when crawling'
      },
      {
        flags: '--scrape-dynamic',
        description: 'Render scraped pages with a headless browser (requires Playwright + Chromium)'
      },
      {
        flags: '--scrape-delay <seconds>',
        description: 'Delay before each scrape fetch, for politeness (default: 1)'
      },
      {
        flags: '--include-raw-html',
        description: 'Also store the full raw HTML of scraped pages (roughly doubles snapshot size)'
      },
      {
        flags: '--convert-mediawiki <to-markdown|to-html|from-markdown>',
        description: 'Convert .mediawiki (or .md) files into sibling representations and extract metadata'
      }
    ],
    examples: [
      'jref pack . > snapshot.json',
      'jref pack . --include-binaries --max-binary-size 1048576 > snapshot.json',
      'jref pack https://github.com/user/repo --branch main > snapshot.json',
      'jref pack . --output-style markdown --compress > project.md',
      'jref pack . --hashes > local.hashes.json',
      'jref pack . --delta remote.hashes.json > delta.json',
      'jref pack . --scrape https://example.com/docs > snapshot.json',
      'jref pack . --scrape https://example.com --scrape-crawl --scrape-depth 2 > snapshot.json',
      'ssh remote "jref pack . --hashes" | jref pack . --delta --stream | ssh remote "jref extract --listen"'
    ],
    workflows: [
      'Codebase Snapshotting: Capture the current state of a project for archival or sharing.',
      'Remote Packing: Snapshot public or private repositories by providing a URL (GitHub, GitLab, Bitbucket).',
      'Hybrid Snapshot: Use --include-binaries to bundle code and assets (images, icons) together.',
      'Token Optimization: Reduce context overhead using compression, comment stripping, and file limits.',
      'Chunked Packing: Manage large projects by splitting them into smaller, manageable snapshots.',
      'Delta Syncing: Minimize transfer size by sending only changed files between environments.'
    ]
  };

  async execute(
    args: string[],
    options: CLIOptions,
    _context: CommandContext
  ): Promise<CommandResult> {
    const originalLog = console.log;

    try {
      const { flags, targetDir } = this.parseArgs(args);
      
      const isRemote = targetDir && (isExplicitRemoteUrl(targetDir) || isValidShorthand(targetDir));
      let result: any;
      let rootDir = targetDir ? resolve(targetDir) : process.cwd();

      // Caching Logic for Remote Repos
      const cacheBaseDir = join(homedir(), '.jref', 'cache');
      let cacheKey = '';
      let cachePath = '';
      
      if (isRemote && targetDir) {
        cacheKey = createHash('md5').update(`${targetDir}-${flags.branch || 'default'}-${flags.commit || 'head'}`).digest('hex');
        cachePath = join(cacheBaseDir, `${cacheKey}.json`);
        
        // Try to get remote head hash if possible (online check)
        let remoteHead = '';
        try {
            // Basic ping to check if remote has changed
            remoteHead = execSync(`git ls-remote ${targetDir} ${flags.branch || 'HEAD'}`, { stdio: 'pipe' }).toString().split(/\s+/)[0];
        } catch (err) {
            // If offline or fail, we'll rely on cache if it exists
        }

        try {
            const cacheContent = await fsPromises.readFile(cachePath, 'utf8');
            const cachedData = JSON.parse(cacheContent);
            const isFresh = remoteHead && cachedData._remoteHead === remoteHead;
            
            if (isFresh || !remoteHead) {
                if (!options.silent) {
                    console.error(`🚚 Using cached snapshot for ${targetDir} ${!remoteHead ? '(Offline Mode)' : '(Fresh)'}`);
                }
                const output = JSON.stringify(cachedData, null, 2);
                if (options.json || options.silent) {
                    return this.success(output, cachedData);
                }
                process.stdout.write(output + '\n');
                return this.success(undefined, cachedData);
            }
        } catch (err: any) {
            // Ignore if cache file doesn't exist or is invalid JSON
        }
      }

      if (!existsSync(rootDir) && !isRemote) {
        return this.error(`Directory not found: ${rootDir}`, options);
      }

      // Handle --hashes flag
      if (flags.hashes) {
        const hashMap = generateFileHashMap(rootDir);
        const output = JSON.stringify(hashMap, null, 2);
        if (options.json || options.silent) {
          return this.success(output);
        }
        process.stdout.write(output + '\n');
        return this.success();
      }

      // Handle --delta flag
      let deltaPaths: string[] | undefined;
      if (flags.delta) {
        let remoteHashMap: FileHashMap;
        if (typeof flags.delta === 'string' && existsSync(flags.delta)) {
          remoteHashMap = JSON.parse(readFileSync(flags.delta, 'utf8'));
        } else {
          // Read from stdin
          if (!options.silent) console.error('📥 Reading remote hashes from stdin...');
          const input = await readFromInput();
          remoteHashMap = JSON.parse(input);
        }
        
        const localHashMap = generateFileHashMap(rootDir);
        deltaPaths = getDeltaPaths(localHashMap, remoteHashMap);
        
        if (!options.silent) {
          console.error(`🔍 Delta analysis: ${deltaPaths.length} files changed/new.`);
        }

        if (deltaPaths.length === 0) {
          if (!options.silent) console.error('✅ No changes detected.');
          return this.success(options.json ? JSON.stringify({ message: 'No changes detected', files: [] }) : 'No changes detected.');
        }
      }

      // Validate flag combinations
      if (flags.maxSize && flags.outputStyle && flags.outputStyle !== 'json') {
        console.error(`⚠️  Warning: --max-size chunking is only supported for JSON output. Proceeding without chunking.`);
        flags.maxSize = undefined;
      }

      // Scraped sources can only live in a single JSON snapshot: other
      // output styles, chunked output, and hash/delta modes produce no
      // snapshot to attach them to.
      const scrapeUrls = resolveScrapeUrls(flags);
      if (scrapeUrls.length > 0) {
        if (flags.outputStyle && flags.outputStyle !== 'json') {
          return this.error('--scrape requires JSON output: omit --output-style (sources cannot be stored in markdown/xml/plain output).', options);
        }
        if (flags.maxSize) {
          return this.error('--scrape cannot be combined with --max-size chunking: sources need a single JSON snapshot.', options);
        }
        if (flags.hashes || flags.delta) {
          return this.error('--scrape cannot be combined with --hashes or --delta: those modes produce no snapshot to attach sources to.', options);
        }
      }

      // Validate --convert-mediawiki flag up front
      const validConvertDirections = new Set(['to-markdown', 'to-html', 'from-markdown']);
      if (flags.convertMediawiki !== undefined) {
        if (!validConvertDirections.has(flags.convertMediawiki)) {
          return this.error(
            `Invalid --convert-mediawiki value "${flags.convertMediawiki}". Must be one of: to-markdown, to-html, from-markdown`,
            options
          );
        }
        if (flags.outputStyle && flags.outputStyle !== 'json') {
          return this.error('--convert-mediawiki requires JSON output: omit --output-style.', options);
        }
      }

      const outputStyle = flags.outputStyle || 'json';
      const outputExt = outputStyle === 'json' ? 'json' : outputStyle === 'markdown' ? 'md' : outputStyle === 'xml' ? 'xml' : 'txt';
      const outputFileName = `repomix-output.${outputExt}`;

      // Always redirect console.log to console.error during repomix calls
      // to ensure stats and progress don't pollute stdout (critical for piping)
      console.log = (...args: any[]) => {
        console.error(...args);
      };

      // Apply silent mode to repomix if requested
      if (options.silent) {
        setLogLevel(-1); // SILENT
      }

      if (isRemote && targetDir) {
        if (!options.silent) {
          console.error(`📦 Packing remote repository ${targetDir} using Repomix...`);
        }
        
        // Prepare CLI-style options for remote action
        const cliOptions: any = {
          output: outputFileName,
          style: outputStyle,
          securityCheck: true,
          fileSummary: !!flags.summary,
          directoryStructure: true,
          includeFullDirectoryStructure: true,
          verbose: !options.silent,
          quiet: options.silent,
          compress: !!flags.compress,
          removeComments: !!flags.removeComments,
          removeEmptyLines: !!flags.removeEmptyLines,
          topFilesLength: flags.topFilesLength || 100
        };

        // Handle branch/commit for remote repositories (support both legacy and repomix 1.18+ remoteBranch)
        if (flags.branch) {
          cliOptions.branch = flags.branch;
          cliOptions.remoteBranch = flags.branch;
        }
        if (flags.commit) {
          cliOptions.commit = flags.commit;
          cliOptions.remoteBranch = flags.commit;
        }

        const actionResult = await runRemoteAction(targetDir, cliOptions);
        result = actionResult.packResult;

        const outputFilePath = resolve(process.cwd(), outputFileName);

        // If not JSON, we need to read the generated file
        if (outputStyle !== 'json') {
          try {
            const output = await readFile(outputFilePath, 'utf8');
            // Clean up
            await unlink(outputFilePath);
            
            // Restore logger before returning
            console.log = originalLog;

            if (options.json || options.silent) {
              return this.success(output);
            }
            process.stdout.write(output + '\n');
            return this.success();
          } catch (e) { /* file doesn't exist, ignore */ }
          
          // Fallback: check result.outputFiles
          const outputFiles = result.outputFiles as string[] | undefined;
          if (outputFiles && outputFiles.length > 0) {
            const path = outputFiles[0];
            try {
              const output = await readFile(path, 'utf8');
              try { await unlink(path); } catch {}
              console.log = originalLog;
              if (options.json || options.silent) return this.success(output);
              process.stdout.write(output + '\n');
              return this.success();
            } catch (e) { /* file doesn't exist, ignore */ }
          }

          // If we requested a specific style but couldn't find the file, it's an error
          console.log = originalLog;
          return this.error(`Failed to find generated ${outputStyle} file for remote repository.`, options);
        } else {
          // Clean up intermediate JSON file produced by repomix remote action
          try { await unlink(outputFilePath); } catch {}
        }

      } else {
        let tempDir = rootDir;
        try {
          const sysTmp = tmpdir();
          if (sysTmp && existsSync(sysTmp)) {
            tempDir = sysTmp;
          }
        } catch {}
        const tempOutputFilePath = resolve(tempDir, `jref-repomix-${process.pid}-${Date.now()}.${outputExt}`);

        // Prepare repomix configuration for local packing
        const rawConfig: any = {
          cwd: rootDir,
          input: {
            maxFileSize: 10 * 1024 * 1024,
          },
          output: {
            filePath: tempOutputFilePath,
            style: outputStyle,
            filePathStyle: 'target-relative',
            parsableStyle: true,
            fileSummary: !!flags.summary,
            directoryStructure: true,
            files: true,
            removeComments: !!flags.removeComments,
            removeEmptyLines: !!flags.removeEmptyLines,
            showLineNumbers: false,
            copyToClipboard: false,
            includeEmptyDirectories: false,
            includeFullDirectoryStructure: true,
            compress: !!flags.compress,
            topFilesLength: flags.topFilesLength || 100,
            truncateBase64: true,
            git: {
              sortByChanges: false,
              sortByChangesMaxCommits: 10,
              includeDiffs: false,
              includeLogs: false,
              includeLogsCount: 10
            },
            tokenCountTree: !!flags.tokenLimit
          },
          include: deltaPaths || [],
          ignore: {
            useGitignore: false,
            useDotIgnore: true,
            useDefaultPatterns: true,
            customPatterns: [],
          },
          security: {
            enableSecurityCheck: true,
          },
          tokenCount: {
            encoding: 'cl100k_base'
          }
        };

        let config: any = rawConfig;
        if (typeof mergeConfigs === 'function') {
          try {
            const merged = mergeConfigs(rootDir, {}, rawConfig) as any;
            config = {
              ...rawConfig,
              ...merged,
              output: {
                ...rawConfig.output,
                ...merged?.output,
                filePathStyle: merged?.output?.filePathStyle || 'target-relative'
              }
            };
          } catch {
            config = rawConfig;
          }
        }

        if (!options.silent) {
          console.error(`📦 Packing ${rootDir} using Repomix...`);
        }

        // Use absolute path for packing
        result = await pack([rootDir], config);

        const resolvedOutputPath = config?.output?.filePath
          ? resolve(rootDir, config.output.filePath)
          : tempOutputFilePath;

        // If not JSON, read the file and output
        if (outputStyle !== 'json') {
          const candidatePaths = [resolvedOutputPath, tempOutputFilePath, resolve(rootDir, outputFileName)];
          for (const candidatePath of candidatePaths) {
            try {
              const output = await readFile(candidatePath, 'utf8');
              try { await unlink(candidatePath); } catch {}

              // Restore logger
              console.log = originalLog;

              if (options.json || options.silent) {
                return this.success(output);
              }
              process.stdout.write(output + '\n');
              return this.success();
            } catch (e) { /* file doesn't exist, try next */ }
          }
        } else {
          // Clean up temporary repomix output file when packing JSON
          try { await unlink(resolvedOutputPath); } catch {}
          if (resolvedOutputPath !== tempOutputFilePath) {
            try { await unlink(tempOutputFilePath); } catch {}
          }
        }
      }

      // Restore logger for the rest of processing
      console.log = originalLog;
      
      if (!options.silent) {
        console.error(`✅ Packed ${result.processedFiles?.length || 0} files.`);
      }

      // Handle semantic chunking and embeddings
      const allChunks: any[] = [];
      if (flags.semantic) {
        if (!options.silent) {
          console.error(`🧠 Generating semantic embeddings for code chunks...`);
        }
        if (result.processedFiles) {
          // Accumulate chunks
          const chunksToEmbed: { chunk: any, file: string }[] = [];
          for (const file of result.processedFiles) {
            // Only chunk text files that look like code
            const isCode = /\.(ts|tsx|js|jsx|py|zig|rs|c|cpp|h|hpp)$/.test(file.path);
            if (isCode) {
              const chunks = chunkCode(file.path, file.content);
              for (const chunk of chunks) {
                chunksToEmbed.push({ chunk, file: file.path });
              }
            }
          }

          // Process chunks with bounded concurrency to avoid memory/CPU exhaustion
          const concurrencyLimit = 5;
          let i = 0;
          const executing = new Set<Promise<void>>();

          while (i < chunksToEmbed.length) {
            if (executing.size >= concurrencyLimit) {
              await Promise.race(executing);
            }
            if (i < chunksToEmbed.length) {
              const { chunk, file } = chunksToEmbed[i];
              const p = (async () => {
                try {
                  chunk.embedding = await generateEmbedding(chunk.content);
                  allChunks.push(chunk);
                } catch (err) {
                  if (!options.silent) console.error(`⚠️  Failed to embed chunk in ${file}: ${(err as Error).message}`);
                }
              })().finally(() => executing.delete(p));

              executing.add(p);
              i++;
            }
          }
          await Promise.all(executing);
        }
        if (!options.silent) {
          console.error(`✅ Generated ${allChunks.length} semantic chunks.`);
        }
      }

      // Handle instruction generation (JSON style only beyond this point)
      const instruction = flags.instruction || (isRemote ? 'Analyze this codebase snapshot.' : await generateInstruction(rootDir));

      // Convert repomix result to jref snapshot format
      const allFiles: Record<string, string> = {};
      const encodings: Record<string, 'utf8' | 'base64'> = {};

      if (result.processedFiles) {
        for (const file of result.processedFiles) {
          allFiles[file.path] = file.content;
        }
      }

      // Hybrid mode: Append binaries
      if (flags.includeBinaries && !isRemote) {
        if (!options.silent) {
          console.error(`🔍 Post-processing: Scanning for binaries to append...`);
        }
        const deltaPathsSet = deltaPaths ? new Set(deltaPaths) : undefined;
        const binaryScanWalk = (dir: string) => {
          const entries = readdirSync(dir, { withFileTypes: true });
          for (const entry of entries) {
            const fullPath = join(dir, entry.name);
            const relPath = relative(rootDir, fullPath);

            // Basic safety/speed ignores for hybrid scan
            if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === 'dist') continue;

            if (entry.isDirectory()) {
              binaryScanWalk(fullPath);
            } else if (entry.isFile()) {
              // If already in allFiles, we trust repomix unless it's truncated
              if (allFiles[relPath]) continue;
              
              // If in delta mode, only include if it was in deltaPaths
              if (deltaPathsSet && !deltaPathsSet.has(relPath)) continue;

              const buffer = readFileSync(fullPath);
              if (isBinaryBuffer(buffer)) {
                if (flags.maxBinarySize && buffer.length > flags.maxBinarySize) {
                  if (!options.silent) console.error(`⚠️  Skipping large binary: ${relPath} (${buffer.length} bytes)`);
                  continue;
                }
                allFiles[relPath] = encodeBase64(buffer);
                encodings[relPath] = 'base64';
              }
            }
          }
        };
        binaryScanWalk(rootDir);
      }

      // Web scraping: skipped entirely when no --scrape flags are given,
      // so existing pack behaviour is unchanged.
      let sources: ScrapedSource[] | undefined;
      if (scrapeUrls.length > 0) {
        if (!options.silent) {
          console.error(`🌐 Scraping ${scrapeUrls.length} URL(s) into the snapshot...`);
        }
        sources = await scrapeSources(scrapeUrls, {
          format: flags.scrapeFormat ?? 'markdown',
          crawl: flags.scrapeCrawl,
          depth: flags.scrapeDepth,
          maxPages: flags.scrapeMaxPages,
          onlySubpaths: flags.scrapeOnlySubpaths,
          dynamic: flags.scrapeDynamic,
          delay: flags.scrapeDelay ?? 1,
          includeRawHtml: flags.includeRawHtml,
        });
        if (!options.silent) {
          for (const s of sources.filter((s) => s.error)) {
            console.error(`⚠️  Failed to scrape ${s.url}: ${s.error}`);
          }
          console.error(`✅ Scraped ${sources.length} page(s).`);
        }
      }

      // Optional MediaWiki conversion & metadata extraction
      const mediawikiMetadata: Record<string, MediaWikiMetadata> = {};
      const mediawikiConversions: NonNullable<ProjectSnapshot['mediawikiConversions']> = [];

      if (flags.convertMediawiki) {
        const direction = flags.convertMediawiki;
        const targetExt = direction === 'to-markdown' ? '.md' : direction === 'to-html' ? '.html' : '.mediawiki';
        const isTargetSource = (p: string) =>
          direction === 'from-markdown'
            ? p.endsWith('.md') || p.endsWith('.markdown')
            : p.endsWith('.mediawiki') || p.endsWith('.wiki');

        for (const [srcPath, content] of Object.entries({ ...allFiles })) {
          if (encodings[srcPath] === 'base64' || !isTargetSource(srcPath)) continue;
          const res = await convertMediaWiki(content, {
            direction,
            sourcePath: srcPath,
            includeMetadata: true,
          });
          const destPath = srcPath.replace(/\.[^.]+$/, targetExt);
          if (!(destPath in allFiles)) {
            allFiles[destPath] = res.output;
          }
          if (res.metadata) {
            const metaKey = direction === 'from-markdown' ? destPath : srcPath;
            mediawikiMetadata[metaKey] = res.metadata;
          }
          mediawikiConversions.push({
            direction: res.direction,
            sourcePath: srcPath,
            targetPath: destPath,
            contentHash: res.contentHash,
            convertedAt: res.convertedAt,
            warnings: res.warnings,
          });
        }
      }

      // Helper to create a snapshot object
      const createSnapshot = (filesMap: Record<string, string>, encodingMap?: Record<string, any>, sourceList?: ScrapedSource[]): ProjectSnapshot => ({
        directoryStructure: generateDirectoryStructure(Object.keys(filesMap)),
        encodings: encodingMap && Object.keys(encodingMap).length > 0 ? encodingMap : undefined,
        files: filesMap,
        instruction,
        fileSummary: flags.summary,
        chunks: allChunks.length > 0 ? allChunks : undefined,
        sources: sourceList && sourceList.length > 0 ? sourceList : undefined,
        mediawikiMetadata: Object.keys(mediawikiMetadata).length > 0 ? mediawikiMetadata : undefined,
        mediawikiConversions: mediawikiConversions.length > 0 ? mediawikiConversions : undefined,
      });

      // Handle Chunking
      if (flags.maxSize && flags.maxSize > 0) {
        const sortedPaths = Object.keys(allFiles).sort();
        let currentChunkFiles: Record<string, string> = {};
        let currentChunkEncodings: Record<string, 'base64'> = {};
        let currentChunkSize = 0;
        let chunkIndex = 1;
        const totalFiles = sortedPaths.length;

        for (let i = 0; i < totalFiles; i++) {
          const path = sortedPaths[i];
          const content = allFiles[path];
          const fileSize = Buffer.byteLength(path + content, 'utf8');

          // If adding this file exceeds the limit, emit current chunk
          if (currentChunkSize + fileSize > flags.maxSize && Object.keys(currentChunkFiles).length > 0) {
            const snapshot = createSnapshot(currentChunkFiles, currentChunkEncodings);
            const chunkPath = `snapshot.part${chunkIndex}.json`;
            writeFileSync(chunkPath, JSON.stringify(snapshot, null, 2));
            if (!options.silent) {
              console.error(`📦 Wrote chunk ${chunkIndex} to ${chunkPath} (${currentChunkSize} bytes)`);
            }
            
            // Reset for next chunk
            currentChunkFiles = {};
            currentChunkEncodings = {};
            currentChunkSize = 0;
            chunkIndex++;
          }

          currentChunkFiles[path] = content;
          if (encodings[path]) currentChunkEncodings[path] = encodings[path] as any;
          currentChunkSize += fileSize;
        }

        // Emit final chunk
        if (Object.keys(currentChunkFiles).length > 0) {
          const snapshot = createSnapshot(currentChunkFiles, currentChunkEncodings);
          const chunkPath = `snapshot.part${chunkIndex}.json`;
          writeFileSync(chunkPath, JSON.stringify(snapshot, null, 2));
          if (!options.silent) {
            console.error(`📦 Wrote final chunk ${chunkIndex} to ${chunkPath} (${currentChunkSize} bytes)`);
          }
        }

        return this.success(`Chunking complete. Created ${chunkIndex} snapshot parts.`);
      }

      // Normal single-file output
      const snapshot = createSnapshot(allFiles, encodings, sources);
      
      // Save to cache if remote
      if (isRemote && cachePath) {
          if (!existsSync(cacheBaseDir)) {
              mkdirSync(cacheBaseDir, { recursive: true });
          }
          
          let remoteHead = '';
          try {
              remoteHead = execSync(`git ls-remote ${targetDir} ${flags.branch || 'HEAD'}`, { stdio: 'pipe' }).toString().split(/\s+/)[0];
          } catch (err) {}

          const cacheObject = {
              ...snapshot,
              _remoteHead: remoteHead,
              _cachedAt: Date.now(),
              _url: targetDir
          };
          writeFileSync(cachePath, JSON.stringify(cacheObject, null, 2));
          if (!options.silent) {
              console.error(`💾 Remote snapshot cached to ${cachePath}`);
          }
      }

      // If streaming mode, wrap in protocol markers
      if (flags.stream) {
        const payload = JSON.stringify({
            jref_protocol: '1.0',
            type: deltaPaths ? 'delta' : 'snapshot',
            timestamp: Date.now(),
            ...snapshot
        });
        // Use a clear boundary marker
        process.stdout.write('\n--JREF-START--\n');
        process.stdout.write(payload + '\n');
        process.stdout.write('--JREF-END--\n');
        return this.success();
      }

      const output = JSON.stringify(snapshot, null, 2);
      
      if (options.json || options.silent) {
        return this.success(output, snapshot);
      }

      process.stdout.write(output + '\n');
      return this.success(undefined, snapshot);

    } catch (err) {
      if ((err as any).code === 'EPIPE') {
        return this.success(); // Silent exit on broken pipe
      }
      return this.error(`Pack failed: ${(err as Error).message}`, options);
    }
  }

  protected parseArgs(args: string[]): { flags: PackFlags; targetDir?: string } {
    const flags: PackFlags = {};
    let targetDir: string | undefined;

    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg === '--instruction') {
        flags.instruction = args[++i];
      } else if (arg === '--summary') {
        flags.summary = args[++i];
      } else if (arg === '--max-size') {
        flags.maxSize = parseInt(args[++i], 10);
      } else if (arg === '-s' || arg === '--output-style') {
        flags.outputStyle = args[++i] as any;
      } else if (arg === '--branch') {
        flags.branch = args[++i];
      } else if (arg === '--commit') {
        flags.commit = args[++i];
      } else if (arg === '--compress') {
        flags.compress = true;
      } else if (arg === '--remove-comments') {
        flags.removeComments = true;
      } else if (arg === '--remove-empty-lines') {
        flags.removeEmptyLines = true;
      } else if (arg === '--top-files-length') {
        flags.topFilesLength = parseInt(args[++i], 10);
      } else if (arg === '--token-limit') {
        flags.tokenLimit = parseInt(args[++i], 10);
      } else if (arg === '--include-binaries') {
        flags.includeBinaries = true;
      } else if (arg === '--semantic') {
        flags.semantic = true;
      } else if (arg === '--max-binary-size') {
        flags.maxBinarySize = parseInt(args[++i], 10);
      } else if (arg === '--hashes') {
        flags.hashes = true;
      } else if (arg === '--delta') {
        if (i + 1 < args.length && !args[i + 1].startsWith('-')) {
            flags.delta = args[++i];
        } else {
            flags.delta = true;
        }
      } else if (arg === '--stream') {
        flags.stream = true;
      } else if (arg === '--scrape') {
        if (!flags.scrape) flags.scrape = [];
        flags.scrape.push(args[++i]);
      } else if (arg === '--scrape-file') {
        flags.scrapeFile = args[++i];
      } else if (arg === '--scrape-format') {
        flags.scrapeFormat = args[++i] as any;
      } else if (arg === '--scrape-crawl') {
        flags.scrapeCrawl = true;
      } else if (arg === '--scrape-depth') {
        flags.scrapeDepth = parseInt(args[++i], 10);
      } else if (arg === '--scrape-max-pages') {
        flags.scrapeMaxPages = parseInt(args[++i], 10);
      } else if (arg === '--scrape-only-subpaths') {
        flags.scrapeOnlySubpaths = true;
      } else if (arg === '--scrape-dynamic') {
        flags.scrapeDynamic = true;
      } else if (arg === '--scrape-delay') {
        flags.scrapeDelay = parseFloat(args[++i]);
      } else if (arg === '--include-raw-html') {
        flags.includeRawHtml = true;
      } else if (arg === '--convert-mediawiki') {
        flags.convertMediawiki = args[++i] as any;
      } else if (!arg.startsWith('-')) {
        targetDir = arg;
      }
    }

    return { flags, targetDir };
  }
}
