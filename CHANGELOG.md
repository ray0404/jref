# Changelog

All notable changes to `jref` are documented in this file.

Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versioning follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [1.6.0] — 2026-11-26

### Added

#### `wiki` Command — Bidirectional MediaWiki Conversion
- New `jref wiki convert <input> [output]` subcommand to convert `.mediawiki` / `.wiki` files ↔ Markdown (`.md`)
- New `jref wiki inspect <file>` subcommand to display metadata extracted from a MediaWiki document (title, headings, links, templates, categories, word count, SHA-256 hash)
- Bidirectional conversion: MediaWiki → Markdown and Markdown → MediaWiki
- Batch directory processing: `jref wiki convert ./docs-dir/ ./out-dir/` processes all `.mediawiki`/`.wiki`/`.md` files
- Collision policy flag `--on-conflict <skip|overwrite|rename>` (default: `skip`) for batch runs
- Full MCP server registration — `wiki.convert` and `wiki.inspect` exposed as MCP tools

#### `pack --convert-mediawiki` Flag
- New `--convert-mediawiki` flag for `jref pack`: automatically converts `.mediawiki`/`.wiki` files to Markdown during snapshot creation
- Packed snapshots gain `mediawikiMetadata` (per-file metadata) and `mediawikiConversions` (conversion records with warnings) fields
- Conversion warnings (unsupported templates, complex tables, etc.) are surfaced inline

#### MediaWiki API (`jref/api`)
- `convertMediaWiki(content, direction, options?)` — core conversion function with injectable adapter support
- `extractMediaWikiMetadata(content)` — metadata extractor returning headings, links, templates, categories, word count, SHA-256 hash
- `convertMediaWikiBatch(files, options?)` — batch conversion with per-file warning reporting
- All functions re-exported from the top-level `jref` package entry point

#### Schema & Types
- `MediaWikiHeadingSchema`, `MediaWikiLinkSchema`, `MediaWikiConversionWarningSchema`, `MediaWikiMetadataSchema`, `MediaWikiConversionRecordSchema` added to `jref/types`
- `ProjectSnapshotSchema` extended with `mediawikiMetadata`, `mediawikiConversions`, `encodings`, `roadmap`, `roadmap_status`, `chunks`
- `ScrapedSourceSchema` extended with optional `mediawiki`, `mediawikiMetadata` fields
- `schemas/project-snapshot-schema.json` updated with all new `$defs` and root fields

#### Documentation
- `README.md` updated: `wiki` command added to feature list and command reference; Data Schema section reflects new snapshot fields
- `AGENTS.md` updated: `wiki` row added to Command Reference table

### Changed
- `summarize` command: `.mediawiki` and `.wiki` files are now preserved as documentation (not stripped)
- MCP server version aligned with package version (`1.6.0`)

---

## [1.5.0] — (prior release)

Initial public release baseline prior to MediaWiki feature work. See git log for full history.

---

[1.6.0]: https://github.com/example/jref/compare/v1.5.0...v1.6.0
[1.5.0]: https://github.com/example/jref/releases/tag/v1.5.0
