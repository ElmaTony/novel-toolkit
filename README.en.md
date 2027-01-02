<div align="center">

# Novel Toolkit · 小说工具箱

**A Vermilion &amp; Ink VS Code workbench for proofreading, formatting, Traditional-to-Simplified conversion, and offline novel archiving**

<p>
  <a href="https://github.com/ElmaTony/novel-toolkit/releases/latest">
    <img src="https://img.shields.io/badge/Download-Latest%20VSIX-B03A28?style=flat-square" alt="Latest Release" />
  </a>
  <img src="https://img.shields.io/badge/VS%20Code-1.70%2B-2A2622?style=flat-square" alt="VS Code 1.70+" />
  <img src="https://img.shields.io/badge/Zero%20Deps-Pure%20JS-6C6459?style=flat-square" alt="Pure JavaScript Zero Dependencies" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-CC%20BY--NC%204.0-6A645B?style=flat-square" alt="CC BY-NC 4.0" />
  </a>
</p>

<p>
  <a href="README.md">简体中文</a> · <strong>English</strong> · <a href="CHANGELOG.md">Changelog</a> · <a href="https://github.com/ElmaTony/novel-toolkit/releases">Releases</a>
</p>

</div>

---

## Highlights

- **🖌️ Vermilion &amp; Ink Workbench**: A distraction-free side panel crafted for long-form reading and editing, with **Rice Paper** (light) and **Night Ink** (dark) themes synced to VS Code and High Contrast modes, switching automatically to a two-column layout on wider panels.
- **🔍 4-Way Proofreading &amp; Outline**: Catches leading whitespace, stray CJK spaces, leftover punctuation stubs, and mismatched quote pairs with exact range jumps, paired with a searchable volume/chapter outline, live reading progress rail, and missing/duplicate chapter checks.
- **✨ One-Click Formatting &amp; Context-Aware T2S**: Merges hard line wraps, normalizes indentation and blank lines, converts Arabic chapter numerals to Chinese, cleans ellipses and quotes, converts fullwidth characters, and performs Traditional-to-Simplified conversion that protects personal names and proper nouns (with optional Diff preview).
- **📥 Novel Scraping &amp; Folder Batching**: Built-in offline archivers for **Pixiv Novels** and **cool18** with resume, incremental updates, and instant cancellation, plus multi-encoding folder batch formatting with automatic `.bak` backups.

---

## Installation & Quick Start

Requires **VS Code 1.70+** with zero external dependencies—no Python or extra runtime needed.

Download a `.vsix` package from [Latest Release](https://github.com/ElmaTony/novel-toolkit/releases/latest) (pick the **Universal** package if unsure):

| Package | Platform |
| --- | --- |
| `novel-toolkit-<version>.vsix` | Universal (Windows / macOS / Linux, recommended) |
| `novel-toolkit-win32-x64-<version>.vsix` | Windows x64 |
| `novel-toolkit-darwin-arm64-<version>.vsix` | macOS Apple Silicon (M-series) |
| `novel-toolkit-darwin-x64-<version>.vsix` | macOS Intel |
| `novel-toolkit-linux-x64-<version>.vsix` | Linux x64 |

**Install** (either method):
- **CLI**: `code --install-extension novel-toolkit-<version>.vsix --force`
- **UI**: Open Extensions (`Ctrl+Shift+X` / `Cmd+Shift+X`) → `...` → **Install from VSIX...**
- Run **`Developer: Reload Window`** after installing or updating.

### Recommended Workflow

Press `Alt+F10` / `Alt+F11` or click **小说工具箱** in the status bar to open the panel. Checks never alter text, and every single-file edit supports `Ctrl+Z` undo:

1. **Open or Download** — Open a local `.txt` file, or download novels from Pixiv / cool18 in the Scrape tab.
2. **Merge Line Wraps** — Restore broken paragraphs while original indentation is still intact.
3. **Check Stubs &amp; Quotes** — Step through leftover punctuation stubs (`Alt+F7`) and broken quotes.
4. **Dedent &amp; Clean Spaces** — Strip leading indents, then press `Alt+F8` to clean stray spaces and trailing whitespace.
5. **Verify Outline &amp; Chapters** — Review volumes/chapters in the outline, check missing or duplicate numbers, and unify chapter numerals if needed.
6. **Convert &amp; Re-Indent** — Run T2S, ellipsis/quote cleanup, and add first-line indentation before saving.

> [!NOTE]
> By default, diagnostics clear and auto-checking pauses after **saving** or **adding first-line indentation** so finished manuscripts stay clean. Click **Resume Check** or press `Alt+F8` anytime, or turn off `novelToolkit.silenceAfterSave`.

---

## Core Features

### 1. Workbench &amp; Outline

- **At-a-Glance Document Bar**: Displays filename, saved/unsaved status, line count, character count, and current chapter position; click the filename to safely rename in place.
- **Volume/Chapter Outline**: Recognizes common Chinese, Japanese, and English chapter headings while ignoring closing banners; sticky volume headers, live search by title or chapter number, and a cursor-synced reading progress rail.
- **Smooth Large-File Handling**: Scanning, outline indexing, chapter gap checks, wrap merging, and T2S automatically offload to a background worker for large novels so typing stays responsive.

### 2. Proofreading &amp; Text Formatting

- **4-Way Proofreading**: Flags leading whitespace, stray CJK/trailing spaces, punctuation stubs, and unbalanced quotes (`「」『』“”‘’`) while exempting English spacing, scene dividers, and common English apostrophes.
- **Paragraphs &amp; Chapters**: Smart wrap merging (handles universally indented drafts and inline multi-space breaks), dedent/indent, blank-line cleanup, single blank line before chapters, Arabic-to-Chinese chapter numeral unification, and per-volume missing/duplicate/out-of-order checks.
- **T2S &amp; Punctuation Tools**: **Context Smart** and **Strict Pure-Traditional** T2S modes protect personal names and valid Simplified words, with optional VS Code Diff confirmation and a categorized change report; also includes ellipsis normalization (with jump-to-isolated-dot), corner-to-curly quote conversion, and two-mode fullwidth-to-halfwidth conversion.

### 3. Novel Scraping (Pixiv &amp; cool18)

Both scrapers share a single task queue, progress bar, instant cancellation, live log, and 50-entry history. While running, a live amber dot appears on the Scrape tab and status bars show the active Proxy/Direct mode.

- **Pixiv Novels**
  - Accepts novel, series, and author URLs (including short and legacy links) as well as bare IDs (multi-line or separated by spaces/commas on one line). Bare IDs download single novels in **Start Scraping** and authors in **Author All…**.
  - Renders ruby, emphasis marks, bold/italic, artwork/embedded images, and page breaks cleanly, removes duplicate body headings, and archives into `~/Novels/pixiv` by author/work ID with an auto-generated `_合并.txt`.
  - Supports resume, safe local reordering when authors reorder chapters, incremental series updates, and one-click full-series follow-up after grabbing a single chapter. **Manage Cookie** stores credentials in VS Code `SecretStorage`, and **Force Re-Download** backs up replaced files as `.bak`.
- **cool18 Library**
  - Accepts thread URLs or IDs (single/multi-line), active-file links, and in-panel keyword search with multi-select.
  - A single link defaults to full-book crawling across in-body links and follow-up reply trees while filtering likes, gift/red-packet notices, comments, and unrelated cross-book links.
  - Orders chapters by volume, chapter, and part (`上/中/下`), builds merged books, merges forum hard wraps, strips site ads/edit footers, marks paywalled previews/locks, and saves to `~/Novels/cool18` without ever overwriting existing files.
- **Proxy Settings**
  - Defaults to HTTP proxy `http://127.0.0.1:7897`. Set `novelToolkit.cool18Proxy` or `novelToolkit.pixivProxy` explicitly to `""` to connect directly.

### 4. Folder Batch Processing

- Recursively formats all `.txt` files in a folder (skipping `.bak` and symlinks) via `Merge Line Wraps → Dedent → Add First-Line Indent`.
- Automatically detects UTF-8, UTF-16, GB18030 (GBK/GB2312), and Big5 encodings and saves as UTF-8; files with questionable decoding are skipped untouched.
- Creates a `.bak` backup once before first modification by default, prompts when unsaved open editors overlap the target folder, and supports cancellation at any time.

---

## Reference

<details>
<summary><strong>⌨️ Keyboard Shortcuts (8) &amp; Commands (37)</strong></summary>

<br />

#### Keyboard Shortcuts

| Shortcut | Action | Context |
| --- | --- | --- |
| `Alt+F7` / `Shift+Alt+F7` | Next / Previous punctuation stub | Editor |
| `Alt+F8` / `Shift+Alt+F8` | Next / Previous whitespace issue | Editor |
| `Alt+F9` / `Shift+Alt+F9` | Next / Previous chapter | Editor |
| `Alt+F10` | Open Novel Toolkit panel | Editor |
| `Alt+F11` | Open Novel Toolkit panel | Global |

#### All Commands (37)

| Group | Command ID | Description |
| --- | --- | --- |
| **Workbench** | `novelToolkit.panel` | Open Novel Toolkit panel |
| **Proofread &amp; Nav** | `novelToolkit.check` | Check current file (whitespace, stubs, quotes) |
| | `novelToolkit.nextProblem` / `prevProblem` | Jump to next / previous whitespace issue |
| | `novelToolkit.nextShort` / `prevShort` | Jump to next / previous punctuation stub |
| | `novelToolkit.nextQuote` / `prevQuote` | Jump to next / previous quote-pair issue |
| | `novelToolkit.nextChapter` / `prevChapter` | Jump to next / previous chapter |
| | `novelToolkit.chapterList` | Open QuickPick chapter list and jump |
| **Paragraphs** | `novelToolkit.merge` | Merge line wraps inside paragraphs |
| | `novelToolkit.dedent` | Remove all leading indentation |
| | `novelToolkit.indent` | Add or normalize first-line indentation |
| | `novelToolkit.removeBlankLines` | Remove all blank lines |
| | `novelToolkit.blankBeforeChapters` | Keep one blank line before chapters (except first) |
| **Text &amp; Chapters** | `novelToolkit.t2sFile` | Traditional to Simplified Chinese (with Diff preview) |
| | `novelToolkit.normalizeEllipsis` | Normalize ellipsis dots |
| | `novelToolkit.replaceCornerQuotes` | Replace corner quotes (`「」` → `“”`) |
| | `novelToolkit.fullwidthToHalfwidth` | Convert fullwidth characters to halfwidth |
| | `novelToolkit.unifyChapterNumbers` | Convert Arabic chapter numerals to Chinese |
| | `novelToolkit.checkChapters` | Check missing, duplicate, or out-of-order chapters |
| **Files &amp; Batch** | `novelToolkit.renameFile` | Rename active file safely in place |
| | `novelToolkit.batchProcess` | Batch format folder |
| **cool18** | `novelToolkit.cool18Search` | Search cool18 and multi-select threads |
| | `novelToolkit.cool18Grab` | Scrape thread URLs or IDs |
| | `novelToolkit.cool18GrabFile` | Scrape all cool18 links in active file |
| | `novelToolkit.cool18OpenOutput` | Open cool18 output folder |
| **Pixiv** | `novelToolkit.pixivGrab` | Scrape novel / series / author URLs or IDs |
| | `novelToolkit.pixivGrabFile` | Scrape all Pixiv links in active file |
| | `novelToolkit.pixivGrabUser` | Scrape all novels by a Pixiv author |
| | `novelToolkit.pixivUpdate` | Incrementally update tracked series |
| | `novelToolkit.pixivSetCookie` | Set, update, or `CLEAR` SecretStorage Cookie |
| | `novelToolkit.pixivOpenOutput` | Open Pixiv output folder |
| **Tasks** | `novelToolkit.scrapeCancel` | Cancel active scraping task |
| | `novelToolkit.showScrapeLog` | Show scraping log |
| | `novelToolkit.showHistory` | View scrape history (last 50 entries) |

</details>

<details>
<summary><strong>⚙️ Configuration Settings (32, prefix <code>novelToolkit.</code>)</strong></summary>

<br />

| Setting | Default | Description |
| --- | --- | --- |
| `enabled` | `true` | Auto-check whitespace, punctuation stubs, and quotes |
| `ignoreBlankLines` | `true` | Ignore whitespace-only blank lines during leading-space checks |
| `excludedLanguages` | `[]` | Language IDs excluded from checks (e.g. `["python", "yaml"]`) |
| `silenceAfterSave` | `true` | Clear warnings and pause auto-check after saving until resumed |
| `shortLineCheck` | `true` | Enable punctuation stub checks |
| `shortLineMaxChars` | `2` | Max length for punctuation stubs (longer symbol lines count as dividers) |
| `quotePairCheck` | `true` | Enable per-line quote-pair checks |
| `indentStartsParagraph` | `true` | Treat leading indent as paragraph start when merging wraps |
| `smartParagraphs` | `true` | Use sentence punctuation and dialogue quotes when nearly every line is indented |
| `keepBlankLines` | `true` | Keep blank lines between paragraphs when merging |
| `indentString` | `"　　"` | First-line indent prefix |
| `indentSkipChapterTitles` | `false` | Leave chapter headings unindented during bulk indentation |
| `indentNormalizeExisting` | `true` | Normalize mismatched existing indentation to `indentString` |
| `chapterPattern` | `""` | Custom chapter regex (leave empty for built-in multi-format detection) |
| `batchBackup` | `true` | Create `.bak` backup once before first overwrite in folder batching |
| `cool18OutputRoot` | `""` | cool18 output root (defaults to `~/Novels/cool18`) |
| `cool18Proxy` | `"http://127.0.0.1:7897"` | cool18 HTTP proxy (set `""` to connect directly) |
| `cool18Delay` | `1` | Base delay in seconds between cool18 requests (`0` for no delay) |
| `cool18MaxPages` | `300` | Max thread visits per cool18 full-book crawl |
| `cool18MaxRetries` | `4` | Max attempts per cool18 page (1–10) |
| `scrapeCleanAds` | `true` | Conservatively remove site ad/signature lines and log removals |
| `pixivOutputRoot` | `""` | Pixiv output root (defaults to `~/Novels/pixiv`) |
| `pixivCookie` | `""` | Plaintext Cookie fallback (SecretStorage via Manage Cookie recommended) |
| `pixivProxy` | `"http://127.0.0.1:7897"` | Pixiv HTTP proxy (set `""` to connect directly) |
| `pixivIntervalMs` | `1200` | Minimum start interval in ms between Pixiv requests (&ge; 200) |
| `pixivConcurrency` | `1` | Request-layer concurrency cap (1–3) |
| `pixivMaxRetries` | `3` | Max retries for Pixiv network/rate-limit errors (0–10) |
| `pixivPageSeparator` | `""` | Divider inserted at `[newpage]` markers (empty leaves blank lines) |
| `pixivRubyKeep` | `false` | Keep ruby annotations in parentheses |
| `pixivSaveUrlNote` | `true` | Write a source-URL note file per novel/series |
| `pixivSaveMeta` | `false` | Write `.meta.json` sidecar files |
| `pixivRawCache` | `false` | Cache raw API JSON in extension storage |

</details>

---

## Development

Requires Node.js and the VS Code CLI:

- `npm test` — Run all unit, multi-site offline fixture, panel, and regression tests
- `node test/wiring-audit.js` — Verify commands, keybindings, settings, and panel message alignment
- `npm run update` — Package and install the extension locally into VS Code

---

<div align="center">
  Licensed under <a href="LICENSE">CC BY-NC 4.0</a> (Attribution-NonCommercial 4.0 International) · Base character table derived from OpenCC (Apache-2.0)
</div>
