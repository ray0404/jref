# jref - JSON Reference CLI

A lightweight CLI tool to interact with "condensed" JSON project snapshots. Designed for both human developers and AI agents.

## Features

- **Inspect** - View directoryStructure and metadata without loading entire file
- **Search** - High-speed regex or keyword searching across all file entries
- **Validate** - Analyze git diff blast radius and generate AI validation context
- **Extract** - Unpack specific files, directories, or entire project to filesystem (supports --stdout piping)
- **Query** - Get content by path or perform **Semantic Search** (RAG) across chunks
- **Reconstruct** - Dry-run mode to verify if local directory matches snapshot
- **UI** - Interactive Terminal User Interface for browsing snapshots (mobile-friendly)
- **Patch** - Update/add files and metadata in a snapshot via stdin or args
- **Serve** - Model Context Protocol (MCP) server for agentic interoperability
- **Diff** - Compare snapshot against local filesystem
- **Pack** - Native creation of snapshots from local directories (.gitignore support)
- **BPack** - Specialized binary-first snapshot creation for large assets
- **BExtract** - Specialized binary-first extraction (supports --stdout piping)
- **Summarize** - Generate token-efficient architectural maps (signatures only)
- **OpenAPI** - Transform OpenAPI specs into virtual filesystem snapshots
- **Run** - Execute scripts directly from a snapshot without extraction
- **Graph** - Analyze and visualize symbol/module dependency relationships
- **Alias** - Create and manage command shortcuts for complex workflows
- **Bin** - Manage virtual binaries and executable scripts
- **Config** - Persistent CLI configuration management
- **Tool** - Execute external commands and parse output into snapshots
- **Get** - Retrieve specific metadata or file content from any JSON file using dot-notation
- **Set** - Update specific metadata or file content in any JSON file using dot-notation
- **Flatten** - Convert nested snapshots to flat key-value pairs
- **Unflatten** - Restore flat snapshots to their original nested structure
- **Shell** - Interactive JavaScript REPL for real-time snapshot manipulation
- **Mount** - Expose snapshots as virtual filesystems via WebDAV (supports --proot for Termux)
- **Git** - Virtualized or local Git operations with a high-fidelity interactive TUI (diffing, staging, commits)
- **Topology** - Analyze project structure and complexity metrics (SLOC, cyclomatic complexity)
- **UMFS** - Native integration with the Unified Metadata Filename Specification for filename validation and parsing
- **Wiki** - Bidirectional `.mediawiki` conversion (Markdown/HTML) and structural metadata inspection

## High Performance

jref is optimized for speed and efficiency, especially when dealing with large repositories:
- **Concurrent Graph Extraction** - Uses `p-limit` to parallelize symbol analysis with intelligent resource bounding.
- **Parallel Git Status** - Leverages asynchronous I/O to check file statuses across snapshots in parallel.
- **WASM Concurrency** - Orchestrates simultaneous retrieval of required WASM binaries for AST analysis.
- **Memory-Efficient Streaming** - Processes multi-gigabyte snapshots using custom streaming JSON parsers.
- **Remote Caching** - Automatically caches remote repository snapshots to reduce network overhead for repeated access.
- **Termux Optimizations** - Automatically rewrites binary paths (/usr/bin/env, etc.) for seamless script execution on Android.


## Target Environments

- Termux (Android/ARM)
- Raspberry Pi 4 (Linux/ARM)
- Standard x86 Linux

## Multi-Format Support

jref natively supports multiple snapshot formats:
- **JSON / JSON5 / JSONC** (.json, .json5, .jsonc)
- **YAML / YML** (.yaml, .yml)
- **TOML** (.toml)
- **Repomix XML** (.xml)

The tool automatically detects the format from the file extension or content.

## Installation

```bash
# From source
npm install
npm run build

# Link globally
npm link

# Or install directly
npm install -g jref
```

## Quick Start

```bash
# Create a snapshot from current directory
jref pack . > snapshot.json

# Inspect a snapshot
jref inspect snapshot.json

# Interactive browsing (mobile-friendly)
jref ui snapshot.json

# Search for patterns
jref search "function" snapshot.json

# Compare snapshot to local disk
jref diff snapshot.json

# Start MCP server for agents
jref serve snapshot.json
```

## Programmatic Usage (Library)

`jref` can be used as a TypeScript/JavaScript library in your own projects.

```typescript
import { pack, query, buildGraph } from 'jref';

// Create a snapshot programmatically
const snapshot = await pack('./src', { 
  compress: true,
  semantic: true 
});

// Query a file from the snapshot
const { content } = await query(snapshot, { 
  path: 'src/index.ts' 
});

// Perform a semantic search
const results = await query(snapshot, { 
  semantic: 'How does authentication work?' 
});

// Build a dependency graph
const graph = await buildGraph(snapshot);
```

## Data Schema

jref works with JSON snapshots following this schema:

```json
{
  "directoryStructure": "String representing the file tree",
  "files": {
    "path/to/file1.ts": "file contents...",
    "path/to/file2.ts": "file contents..."
  },
  "instruction": "Optional context or AI instructions",
  "roadmap": "Optional project technical roadmap",
  "roadmap_status": "Optional status of the roadmap",
  "fileSummary": "Optional summary of files",
  "userProvidedHeader": "Optional custom header",
  "sources": "Optional scraped web pages (url, metadata, markdown, html, mediawiki — see jref scrape)",
  "mediawikiMetadata": "Optional map of .mediawiki file paths to extracted structural metadata",
  "mediawikiConversions": "Optional audit trail of MediaWiki conversions performed on snapshot files"
}
```

## Global Options

The following flags can be used with any command:

- `--json, -j`: Output in JSON format (for AI agents)
- `--silent, -s`: Suppress all progress and decorative output
- `--raw, -r`: Raw output mode (no formatting)
- `--jq, -q <filter>`: Apply a `jq` filter to reshape the snapshot before command execution
- `--help, -h`: Show help message
- `--version, -v`: Show version information

## Commands
### pack

Create a snapshot from a local directory or remote repository (optimized for LLMs).

```bash
jref pack [directory|url] [options]

Options:
  --semantic               Enable AST-aware semantic chunking and local embeddings
  --instruction <text>     Add custom AI instructions (auto-generated if omitted)
  --summary <text>         Add a high-level file summary
  --max-size <bytes>       Split snapshot into chunks (JSON only)
  -s, --output-style <st>  Output format: json, markdown, xml, plain
  --branch <name>          Target specific branch (remote)
  --commit <hash>          Target specific commit (remote)
  --compress               Enable AST-aware whitespace removal
  --remove-comments        Strip code comments
  --remove-empty-lines     Strip blank lines
  --token-limit <n>        Cap the total output tokens
  --hashes                 Output a hash map of the directory instead of a snapshot
  --delta [remote-hashes]  Create a delta snapshot based on remote hashes
  --stream                 Enable real-time streaming mode for piped synchronization
```

**Features:**
- **Remote Packing**: Snapshot public or private repositories by providing a URL.
- **Optimization**: Use `--compress` and `--remove-comments` to reduce token counts for AI agents.
- **Multi-Format**: Export to Markdown or XML for better performance with specific LLMs.
- **Secret Scanning**: Automatically redacts secrets (API keys, tokens) using `secretlint`.
- **Token Authentication**: Automatically uses `GITHUB_TOKEN` or `GITLAB_TOKEN` from the environment.

**Examples:**
```bash
jref pack . --compress > project.json
jref pack https://github.com/user/repo --branch main > remote.json
jref pack . --output-style xml > snapshot.xml
jref pack . --max-size 1048576 # 1MB chunks (JSON only)
```

### scrape

Scrape web pages into a snapshot (`files: {}` + `sources: [...]`) using the
[`@ray0404/pyscraper-md-ts`](https://www.npmjs.com/package/@ray0404/pyscraper-md-ts)
library (static scraping plus optional Playwright dynamic rendering).

```bash
jref scrape <url...> [options]

Options:
  --format <markdown|html>  Default representation for query --source-url (default: markdown)
  --crawl                   Follow same-domain links from the seed URLs (BFS)
  --depth <number>          Maximum crawl depth, 0 = seeds only (default: 2)
  --max-pages <number>      Maximum pages to fetch in a crawl (default: 10)
  --only-subpaths           Only follow links under the seed URL subpaths
  --dynamic                 Render pages with a headless browser (Playwright + Chromium)
  --delay <seconds>         Delay before each fetch, for politeness (default: 0)
  --retries <number>        Retries on network/5xx failures (default: 3)
  --include-raw-html        Also store the full raw HTML per page
  --output, -o <file>       Write the snapshot JSON to a file instead of stdout
```

```bash
jref scrape https://example.com > web.json
jref scrape https://example.com --crawl --depth 2 --max-pages 10
jref scrape https://a.example https://b.example --format html
```

To bundle code and its documentation in one snapshot, use `pack --scrape`
instead (same options, prefixed with `--scrape-`; `--scrape-delay`
defaults to 1s there):

```bash
jref pack . --scrape https://example.com/docs > snapshot.json
jref pack . --scrape https://example.com --scrape-crawl --scrape-depth 2 > snapshot.json
jref pack . --scrape-file urls.txt > snapshot.json   # one URL per line, # comments allowed
```

**What is stored:** each entry in `sources` keeps the page URL, scrape
timestamp, engine name/version, crawl depth/parent URL, page metadata
(title, description, author, date, tags), the cleaned Markdown and HTML,
nav/internal links, and a SHA-256 hash of the Markdown. The standalone HTML
document is *not* stored — it is regenerable from the HTML + metadata + URL.
Raw HTML is opt-in (`--include-raw-html`) because it roughly doubles the
snapshot size. In a crawl, one failed page is recorded with empty content
and an `error` field instead of aborting the whole crawl.

**Reading scraped sources:** `jref inspect` lists them (see Web Sources in
`--metadata`), `jref search --sources` searches their Markdown
(`--include-html` also searches the stored HTML),
`jref query --source-url <url> [--format markdown|html]` returns one page,
`jref extract --sources` writes them to `web/<host>/<slug>.md`
(+ `.html` with `--format html`), and `jref serve` exposes them as MCP
resources (`jref://snapshot/sources/<url>`) and `scrape` as an MCP tool.

**Limits:** requires Node.js >= 20. Dynamic mode needs the `playwright`
package and a Chromium install (or `CHROMIUM_PATH`). jref does not check
`robots.txt` or a site's terms of use — scrape only pages you are allowed
to fetch. Snapshots with `sources` need jref >= 1.5.0 to read them: older
versions silently drop the `sources` key when loading.

### wiki

Bidirectional `.mediawiki` (wikitext) conversion and structural metadata
inspection across Markdown, HTML, and `jref` snapshots.

```bash
jref wiki convert <input> --direction <to-markdown|to-html|from-markdown|from-html> [options]
jref wiki inspect <file-or-dir> [--format <json|text>]

Options:
  --direction <dir>         Conversion direction (to-markdown|to-html|from-markdown|from-html)
  --output, -o <path>       Output file or directory (defaults to stdout for single file)
  --format, -f <json|text>  Output format (default: text)
  --collision <policy>      Collision policy: error, skip, or overwrite (default: error)
  --include-metadata        Include extracted headings, links, categories, and templates
  --include-raw             Include original input string in JSON output
  --table-class <class>     CSS class for generated wikitext tables (default: wikitable)
```

```bash
jref wiki convert docs/guide.mediawiki --direction to-markdown
jref wiki convert docs/guide.md --direction from-markdown --output docs/guide.mediawiki --collision overwrite
jref wiki inspect docs/ --format json
jref pack . --convert-mediawiki to-markdown > snapshot.json
```

`jref summarize` preserves `.mediawiki` and `.wiki` files as documentation
without stripping, `jref pack --semantic` excludes them from code-only AST
chunking, and `jref serve` automatically exposes `wiki` as an MCP tool.

### bpack

Specialized binary-first snapshot creation for large datasets and assets.

```bash
jref bpack [directory] [options]

Options:
  --output, -o <file>      Output filename (default: stdout)
  --exclude <pattern>      Exclude files matching pattern
  --max-size <bytes>       Limit maximum size of a single binary file
```

### bextract

Unpack a JSON binary archive back to the filesystem.

```bash
jref bextract <file> [options] [patterns...]

Options:
  --output, -o <dir>  Target directory (default: ./extracted)
  --overwrite, -w     Overwrite existing files
  --dry-run           Show what would be extracted
  --stdout            Pipes a single decoded asset directly to stdout
```

### patch

Update or add files and metadata in a snapshot without extraction.

```bash
jref patch [path] [content] [file.json]

Options:
  --instruction <text>  Update snapshot instructions
  --summary <text>      Update snapshot summary
```

**Examples:**
```bash
# Update from args
jref patch src/main.ts "new code" project.json > updated.json

# Update from stdin
cat fix.ts | jref patch src/main.ts project.json > updated.json

# Update metadata only
jref patch --instruction "New rules" project.json > updated.json
```

### diff

Compare snapshot contents against the local filesystem.

```bash
jref diff [options] [file.json]

Options:
  --directory, -d <dir>   Target directory to compare against
  --all, -a               Find extra local files not in snapshot
```

**Examples:**
```bash
jref diff snapshot.json
jref diff --directory ./my-app snapshot.json
```

### validate

Analyze git diff blast radius and generate AI validation context.

```bash
jref validate <target-branch> [options]

Options:
  --output, -o <file>  Output the validation snapshot to a file
  --depth, -d <n>      Maximum depth for dependency traversal (default: 1)
  --all, -a            Include all tracked files (ignores blast radius)
```

**Workflows:**
- **Blast Radius**: Automatically identify which files are affected by a change based on imports (supports TS, JS, Python, Rust, C++).
- **AI Verification**: Generates a snapshot with specific instructions for an LLM to perform boolean pass/fail validation of the changes.

**Examples:**
```bash
jref validate main --output validation.json
jref validate HEAD~1 --depth 2
```

### openapi

Transform an OpenAPI/RESTful specification into a queryable jref snapshot.

```bash
jref openapi <spec.json>
```

**Examples:**
```bash
# Transform and save
jref openapi api.json > snapshot.json

# Browse the virtual API structure
jref openapi api.json | jref ui
```

### api

Universal interactive wrapper for any OpenAPI/Swagger API. Instantly generate a full interactive TUI for any new API by just providing its schema.

```bash
jref api <schema.json|yaml> [options]

Options:
  --env, -e            Environment variable name for the API Key (default: API_KEY)
  --base-url, -b       Override the base URL for the API
```

**Examples:**
```bash
# Provide a local schema and specify the token environment variable
jref api schemas/api/venice/venice-api.json --env VENICE_API_KEY

# Provide a remote OpenAPI schema
jref api https://api.example.com/openapi.json --env MY_TOKEN
```

### venice

Interactive wrapper specifically tailored for the VeniceAI API, providing an interactive dashboard and automation commands.

```bash
jref venice [action] [options]

Options:
  --ui, -u             Open interactive Venice AI dashboard
  --prompt, -p         Prompt for chat completions
```

**Examples:**
```bash
# Open the interactive UI
jref venice --ui

# Headless command to list models
jref venice models

# Headless command to run a chat completion
jref venice chat --prompt "Hello"
```

### serve

Start a Model Context Protocol (MCP) server to expose the snapshot to AI agents.

```bash
jref serve [file.json]
```

**MCP Tools Exposed:**
- `inspect`: Get metadata and structure
- `search`: Regex search across files
- `query`: Read specific file content
- `jq_query`: Execute jq filter against snapshot
- `summarize`: Get token-efficient map of specific files
- `list_directory`: Localized tree inspection (ls style)
- `find_references`: Cross-file symbol reference tracing

### summarize

Generate a token-efficient architectural map by stripping implementation details.

```bash
jref summarize [file.json]
```

**Implementation:** Strips function/class bodies, leaving only signatures and imports.

### ui

Interactive Terminal User Interface for browsing project snapshots.

```bash
jref ui [file]

Controls:
  ↑↓ Arrows / j,k Navigate tree/file
  ←→ Arrows / h,l Expand/collapse directories
  Enter           Select file (view) or toggle directory
  Space           Toggle selection (for multi-extraction)
  /               Fuzzy search files by name or content
  x               Extract selected files (or current file if no selection)
  y               Yank (copy) current file content to clipboard
  e               Edit current file in-memory using $EDITOR
  c               Toggle compact mode
  Esc             Back/Exit

Keybinds for Mobile/Termux:
- Yank (y): Uses `termux-clipboard-set` if available.
- Edit (e): Spawns your local editor (vi, nano, etc.) for temporary edits.
- Selection ([*]): Mark multiple files for batch extraction using `x`.
```

### inspect

View directoryStructure and metadata without loading entire file.

```bash
jref inspect [options] [file]

Options:
  --metadata, -m     Show only metadata
  --structure, -t    Show only directory structure
  --files, -f        Show only file list
  --summary          Show instruction/summary/header
```

### search

High-speed regex or keyword searching across all entries.

```bash
jref search <pattern> [options] [file]
```

### query

Get content of a specific file path or perform natural language **Semantic Search** (RAG) across code chunks.

```bash
jref query [options] [file]

Options:
  --path, -p <path>        Path of the file to query
  --semantic, -s <query>   Perform natural language search across code chunks
  --top-k <n>              Number of results for semantic search (default: 5)
  --raw, -r                Emit pure content without headers
```

**Examples:**
```bash
# Targeted reading
jref query --path "src/main.ts" snapshot.json

# Semantic RAG (requires snapshot packed with --semantic)
jref query --semantic "How are authentication tokens handled?" snapshot.json
```

### extract

Unpack files from snapshot to local filesystem. Supports wildcards and directory prefixes.

```bash
jref extract [options] [file] [patterns...]

Options:
  --output, -o <dir>  Target directory (default: ./extracted)
  --overwrite, -w     Overwrite existing files
  --dry-run, -n       Show what would be extracted
  --flat              Extract files into a single directory (no subfolders)
  --stdout            Pipe a single decoded asset directly to stdout
  --listen            Listen on stdin for continuous stream of snapshots/deltas
```

**Examples:**
```bash
# Extract everything
jref extract project.json

# Extract specific files/dirs with wildcards
jref extract snapshot.json "src/**/*.ts" "docs/*"

# Pipe asset to another tool
jref extract --stdout snapshot.json "kick.wav" | ./dsp_tool

# Continuous sync (RPC mode)
jref extract --listen --output ./mirror
```

### reconstruct

Verify if a local directory matches the snapshot (dry-run mode). Useful for state validation before extraction or deployment audits.

```bash
jref reconstruct [options] [file]

Options:
  --directory, -d <dir>    Target directory to verify (default: current directory)
  --verbose, -v            Show detailed comparison results
  --ignore-missing         Do not fail if files from the snapshot are missing locally
  --ignore-extra           Do not fail if extra local files are found
```

**Examples:**
```bash
# Basic validation
jref reconstruct snapshot.json

# Check specific directory
jref reconstruct --directory ./my-project snapshot.json

# Piped validation
cat snapshot.json | jref reconstruct --directory ./src
```

### run

Execute a script directly from the JSON snapshot without permanent extraction. Automatically detects the appropriate runner based on file extension or shebang (`#!`).

```bash
jref run --path <script-path> [file] [script-args...]
```

Options:
  --path, -p <path>   Path to the script within the snapshot

**Examples:**
```bash
# Run a setup script
jref run --path scripts/setup.ts project.json

# Run with arguments
jref run -p main.js snapshot.json -- --port 8080
```

### graph

Analyze and visualize dependency relationships between symbols and modules.

```bash
jref graph <subcommand> [target] [options]

Subcommands:
  build [target]           Build the knowledge graph from directory or snapshot
  query [target] [args]    Query the knowledge graph (experimental)
  wasm-update              Pre-fetch registered WASM binaries for offline use
  ui [target]              Start a local web server to visualize the graph

Options:
  --output, -o <file>      Save graph data to a file
  --format <fmt>           Output format: json, dot, mermaid (default: json)
  --depth <n>              Traversal depth (default: 1)
  --cluster                Detect and highlight modular clusters (Louvain method)
  --centrality             Highlight high-impact nodes using degree centrality
  --no-llm                 Skip semantic extraction using LLM
  -p, --port <number>      Port for the graph UI server (default: 8080)
```

**Examples:**
```bash
# Build a graph from the current directory
jref graph build .

# Start the interactive graph UI server
jref graph ui

# Pre-fetch WASM binaries
jref graph wasm-update
```

### alias

Create and manage command shortcuts for complex or frequent workflows.

```bash
jref alias <action> [name] [expansion]

Actions:
  set <name> <exp>     Create or update an alias
  remove <name>        Delete an alias
  list                 List all active aliases
```

**Examples:**
```bash
# Shortcut for compressed architecture map
jref alias set map "summarize --compress"

# Use the alias
jref map project.json
```

### bin

Manage virtual binaries and executable scripts stored within snapshots.

```bash
jref bin <action> [args...]

Actions:
  list                 List all virtual binaries in $JREF_BIN_PATH
  exec <name> [args]   Execute a virtual binary
  setup                Interactive setup of the bin environment
```

**Features:**
- **jbin**: When linked, `jbin` automatically executes the `bin` command for seamless script running.

### config

Persistent CLI configuration management.

```bash
jref config <action> [key] [value]

Actions:
  set <key> <val>      Update a configuration setting
  get <key>            View a configuration setting
  list                 Show all current settings
  ui                   Open the interactive configuration TUI
```

**Settings:**
- `defaultOutput`: json, pretty, raw
- `theme`: dark, light, system
- `silent`: true, false
- `aliasToggle`: true, false

### tool

Execute external commands and parse their output directly into snapshots.

```bash
jref tool <name> <command> [args...]

Parsers available:
  ls                   Standard directory listing to JSON
  git-log              Git history to structured JSON
  ps                   Process list to structured JSON
```

**Examples:**
```bash
# Snapshoting a directory listing via ls tool
jref tool ls "ls -la" > files.json
```

### get

Retrieve specific data nodes from any JSON file or snapshot using dot-notation (e.g., `files.src/main.ts`).

```bash
jref get <path> [file.json]
```

**Features:**
- **Universal Mode**: Operates on any valid JSON structure, not just snapshots.
- **Raw Output**: Use `--raw` to emit pure string content.

**Examples:**
```bash
# Get version from package.json
jref get version package.json --raw

# Get content of a specific file in a snapshot
jref get "files['src/index.ts']" project.json
```

### set

Update or create specific nodes in any JSON file or snapshot using dot-notation.

```bash
jref set <path> <value> [file.json]
```

**Features:**
- **Universal Mutation**: Programmatically update metadata or content in any JSON file.
- **Snapshot Awareness**: Automatically recalculates `directoryStructure` when modifying files in a snapshot.

**Examples:**
```bash
# Update version in package.json
jref set version "1.2.1" package.json

# Inject a new file into a snapshot
jref set "files['new-file.ts']" "console.log('hello');" project.json
```

### flatten

Flatten a nested snapshot into a one-level key-value map. Useful for legacy tool compatibility or simplified parsing.

```bash
jref flatten [file.json]
```

### unflatten

Restore a flattened snapshot back to its original nested structure.

```bash
jref unflatten [file.json]
```

### shell

Launch an interactive JavaScript REPL to manipulate snapshots in real-time.

```bash
jref shell [file.json]

# Available in shell:
# - ctx: The current snapshot object
# - files: The files map
# - .save [filename]: Save current state
# - .reload: Reload from source
```

### mount

Mount a snapshot as a virtual filesystem and expose it via a WebDAV server. This allows browsing snapshots as local drives in any file manager.

```bash
jref mount <file.json> [options]

Options:
  -p, --port <number>   Port for the WebDAV server (default: 8080)
  --proot               Execute a proot jail binding the mount to /workspace (Termux/ARM only)
  --read-only           Mount in read-only mode
```

**Examples:**
```bash
# Mount and open in file manager
jref mount project.json

# Start a proot shell inside the snapshot virtual environment
jref mount project.json --proot
```

### topology

Analyze project structure and complexity metrics across the codebase.

```bash
jref topology [directory|snapshot]
```

**Features:**
- **Complexity Analysis**: Calculates cyclomatic complexity and SLOC for supported languages.
- **Structural Mapping**: Identifies deep nesting and architectural bottlenecks.

### umfs

Unified Metadata Filename Specification (UMFS) utilities. Allows for validation, parsing, stringification, and directory checking of UMFS-compliant filenames.

```bash
jref umfs <action> [options] [args]

Actions:
  validate <filename>   Check if a filename strictly conforms to UMFS
  parse <filename>      Parse a UMFS filename into a JSON metadata object
  stringify [options]   Generate a UMFS filename from metadata flags
  check-dir [dir]       Audit a directory for UMFS compliance
```

**Features:**
- **Strict Compliance:** Enforces UMFS regex and structuring constraints.
- **Inspect Integration:** Running `jref inspect <snapshot>` automatically detects and extracts UMFS metadata from the filename if it is compliant.

**Examples:**
```bash
# Validate a filename
jref umfs validate my-app_v01-00-00_20260601.log

# Audit the current directory
jref umfs check-dir .

# Programmatically parse to JSON
jref umfs parse my-app_v01-00-00_20260601.json --json
```

### git

Virtualized or local Git operations. Supports an advanced dual-pane interactive TUI for virtual staging and diffing.

```bash
jref git <subcommand> [args] [file]

Options:
  ui                       Launch interactive Git TUI (lazygit-style)
  -l, --local              Force operation on local repository (ignore snapshot)
  -m, --message <text>     Commit message
```

**Features:**
- **Interactive TUI**: Dual-pane view with scrollable diffs, staging, and commit management.
- **Virtual Versioning**: Track changes within snapshots without needing a `.git` directory.

**Examples:**
```bash
jref git status snapshot.json
jref git ui project.json
jref git commit -m "fix: logic error" snapshot.json
```

## AI Agent Usage

jref is designed for agentic workflows. Use `--json` for structured output or `--raw` for pure content.

```bash
# Get summarized map for context
jref summarize project.json > map.json

# Use MCP in agent-enabled IDEs
jref serve project.json
```

## License

MIT
