<div align="center">

# Novel Toolkit · 小说工具箱

**A Vermilion-and-Ink VS Code workbench for reading, proofreading, formatting, and archiving Chinese web novels**

<p>
  <a href="https://github.com/ElmaTony/novel-toolkit/releases/latest">
    <img src="https://img.shields.io/badge/Release-Universal%20%2F%20Multi--Platform%20VSIX-2A2622?style=flat-square" alt="Latest Release" />
  </a>
  <img src="https://img.shields.io/badge/VS%20Code-1.70%2B-6C6459?style=flat-square" alt="VS Code 1.70+" />
  <img src="https://img.shields.io/badge/Runtime-Pure%20JavaScript%20%C2%B7%20Zero%20Deps-837A6D?style=flat-square" alt="Pure JavaScript Zero Dependencies" />
  <img src="https://img.shields.io/badge/Theme-Vermilion%20%26%20Ink%20Light%2FDark-B03A28?style=flat-square" alt="Vermilion and Ink Workbench" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-CC%20BY--NC%204.0-6A645B?style=flat-square" alt="CC BY-NC 4.0 License" />
  </a>
</p>

<p>
  <a href="README.md">简体中文</a> · <strong>English</strong>
</p>

<p>
  <a href="#key-features">Key Features</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#vermilion--ink-workbench">Vermilion &amp; Ink Workbench</a> ·
  <a href="#proofreading--formatting">Proofreading &amp; Formatting</a> ·
  <a href="#novel-scraping">Novel Scraping</a> ·
  <a href="#folder-batch-processing">Folder Batch Processing</a> ·
  <a href="#reference">Reference</a> ·
  <a href="#developer-guide">Developer Guide</a>
</p>

</div>

---

## Key Features

<table>
  <tr>
    <td width="50%">
      <strong>🖌️ Vermilion &amp; Ink Adaptive Workbench</strong><br />
      Ink-first surfaces with vermilion reserved strictly for diagnostics and active focus: ships with Rice Paper (light) and Night Ink (dark), automatic VS Code and High Contrast syncing, responsive two-column layout at <code>&ge; 640px</code>, and 100% offline bundled assets.
    </td>
    <td width="50%">
      <strong>🔍 4-Way Proofreading &amp; Exact Navigation</strong><br />
      Checks leading whitespace, stray CJK mid-line and trailing spaces, punctuation stubs, and sequential inline quote pairing (exempting English apostrophes and valid chapter separators), with exact-range jumping plus volume-grouped outline and chapter gap/order checks.
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>✨ One-Click Formatting &amp; Context-Aware T2S</strong><br />
      Smart line-wrap merging, indent normalization, blank-line cleanup, single chapter spacing, Chinese chapter numeral unification, ellipsis and corner-quote fixes, dual-mode fullwidth conversion, and context-aware Traditional-to-Simplified conversion with side-by-side Diff preview.
    </td>
    <td width="50%">
      <strong>📥 Pixiv &amp; cool18 Scraping &amp; Batching</strong><br />
      Unified task queue with progress bar, cancellation, logs, and history. Supports Pixiv SecretStorage cookies, self-healing resume, and safe force re-downloads; cool18 full-book crawling, follow-up replies, and cross-book protection; plus multi-encoding background folder batching.
    </td>
  </tr>
</table>

---

## Quick Start

### Installation

Requires **VS Code 1.70 or newer**. Implemented in pure JavaScript with zero external dependencies—no Python or extra runtime required.

1. Download a `.vsix` package from [GitHub Releases (Latest)](https://github.com/ElmaTony/novel-toolkit/releases/latest) (older releases retain release notes only; pick the universal package if unsure):

| Package | Target Platform | Note |
| --- | --- | :---: |
| `novel-toolkit-<version>.vsix` | Windows / macOS / Linux | Universal (Recommended) |
| `novel-toolkit-win32-x64-<version>.vsix` | Windows x64 | Platform build |
| `novel-toolkit-darwin-arm64-<version>.vsix` | macOS Apple Silicon (M-series) | Platform build |
| `novel-toolkit-darwin-x64-<version>.vsix` | macOS Intel | Platform build |
| `novel-toolkit-linux-x64-<version>.vsix` | Linux x64 | Platform build |

2. Run `Extensions: Install from VSIX...` from the VS Code Command Palette and select the package, or drag the `.vsix` onto the Extensions view.
3. Run `Developer: Reload Window` after installing or updating.

> [!TIP]
> **Install from source**: Run `npm run update` at the repository root (requires Node.js and the `code` CLI) to package, force-install into VS Code, verify the installed version, and clean up temporary build artifacts automatically.

### Recommended 6-Step Workflow

Checking only reports diagnostics and never edits your text. Every active-file formatting command supports `Ctrl+Z` undo, while folder batch processing writes atomically and keeps `.bak` backups before the first overwrite by default.

```mermaid
flowchart LR
  S1["1. Open or Scrape Text"] --> S2["2. Merge Line Wraps"]
  S2 --> S3["3. Check Stubs & Quotes"]
  S3 --> S4["4. Dedent & Clean Spaces"]
  S4 --> S5["5. Verify Chapters & Numerals"]
  S5 --> S6["6. Convert, Space & Re-Indent"]
```

| Step | Action | Goal |
| :---: | --- | --- |
| **1** | **Open or Scrape Text** | Open a local `.txt` / untitled file, or download novels from Pixiv / cool18 in the Scrape tab |
| **2** | **Merge Line Wraps** | Run while source indentation is intact so indentation and punctuation guide natural paragraphs |
| **3** | **Check Stubs &amp; Quotes** | Inspect Punctuation Stubs (`Alt+F7`) and Quote Pairs to fix leftover fragments or unclosed quotes |
| **4** | **Dedent &amp; Clean Spaces** | Strip leading indentation, then step through Whitespace diagnostics (`Alt+F8`) to clean stray spaces |
| **5** | **Verify Chapters &amp; Numerals** | Review the volume outline, run Missing/Duplicate Chapter checks, and optionally unify chapter numerals |
| **6** | **Convert, Space &amp; Re-Indent** | Run T2S, ellipsis/quote fixes, and chapter spacing, then add first-line indentation and save |

> [!NOTE]
> By default, diagnostics clear and auto-checking pauses after **saving** or **adding first-line indentation** so standard paragraph indentation does not flood the Problems view. Click **Resume Check**, run **Check Current File**, or press `Alt+F8` to resume immediately, or disable `novelToolkit.silenceAfterSave`.

---

## Vermilion & Ink Workbench

Press `Alt+F10` / `Alt+F11` or click **$(book) 小说工具箱** in the status bar to open the panel. At `640px` or wider, the Organize tab automatically switches to a left-tools / right-outline split view; narrow sidebars switch to a compact single column.

| Theme Mode | Aesthetic | Description |
| --- | --- | --- |
| **Follow VS Code** | Auto-synced | Default mode synced live with your VS Code light/dark and High Contrast themes |
| **Rice Paper (Light)** | Warm paper · Vermilion | Soft paper tones and crisp dark ink for comfortable daytime editing |
| **Night Ink (Dark)** | Warm charcoal · Soft vermilion | Low-glare dark canvas with clear status accents for long reading sessions |

| Region | Capabilities |
| --- | --- |
| **Header &amp; File Bar** | Switch between Organize and Scrape tabs (supporting arrow, `Home`, and `End` keys), cycle themes, or open extension settings. The file bar shows the active filename and saved/dirty status; click the filename to safely rename in place (preserving extensions, supporting case-only renames, and blocking invalid or Windows reserved names) |
| **Proofread** | Three cards summarizing Whitespace (leading + mid/trailing spaces), Punctuation Stubs, and Quote Pairs with clear unchecked, excluded/disabled, scanning, paused, failed, warning, and clean states. Click any card or prev/next arrow to jump to exact ranges; a Resume banner appears when paused |
| **Organize** | Groups 11 active-file actions plus **Batch Process Folder** into **Paragraphs / Text / Chapters & Batch** inside a collapsible section that remembers its state |
| **Outline** | Automatically groups volumes and chapters with sticky volume headers. Search by title or numeric chapter ID (`Enter` jumps to first match, `Esc` clears filter), locate the active chapter, step prev/next, and stay synced with editor scrolling |
| **Scrape &amp; Footer** | Switch between Pixiv and cool18 with live link previews and cross-source paste warnings. Pixiv displays Cookie status and tracked series cards sorted by recent updates (with clear badges for pending resume, restricted chapters, hidden/resumable R-18 chapters, and login-only chapters plus quick update and open-folder actions). Footer shows a status dot, progress bar, Cancel button, Scrape Log, and 50-entry Scrape History |

---

## Proofreading & Formatting

### 4-Way Proofreading &amp; Exact Navigation

- **Honest Ready States**: Clean checkmarks appear only after a scan completes with zero issues. Large files explicitly show scanning or failure states rather than false greens. Even when `novelToolkit.enabled` is `false`, manual checks (`Alt+F8` / `Alt+F7` or **Check Current File**) remain available on demand.
- **Whitespace Checks &amp; Per-Range Navigation**:
  - Detects leading whitespace (distinguishing ASCII spaces, Tabs, `UTF-8 BOM`, and fullwidth/NBSP; blank lines ignored by default), stray spaces between CJK characters, and trailing whitespace, while ignoring English spacing, CJK–Latin spacing, and valid chapter-heading separators.
  - `Alt+F8` / `Shift+Alt+F8` step through exact character ranges matching the panel counts 1:1.
- **Punctuation Stubs &amp; Quote Pairs**:
  - **Punctuation stubs** (`Alt+F7` / `Shift+Alt+F7`): Flags non-ellipsis, non-divider (`——`/`⸻`/`＊`/`※`/`◇`/`◾︎`/`✿`), non-zero-width punctuation lines up to `shortLineMaxChars` (default `2`), leaving kana, fullwidth alphanumerics, and longer divider lines untouched.
  - **Quote pairs**: Matches `「」`, `『』`, `“”`, and `‘’` sequentially per line—catching closing-before-opening inversions while exempting common English apostrophes (`don’t`, `James’`, `doin’`).

### Formatting &amp; Chapters

- **Smart Line-Wrap Merging**: Uses leading indentation, sentence-ending punctuation, and opening dialogue quotes to detect natural paragraph starts even when almost every line is indented (`smartParagraphs`), while splitting inline multi-space and post-punctuation Tab breaks and preserving chapter headings and dividers.
- **Indentation &amp; Blank Lines**: Strips all leading indentation, removes blank lines, normalizes blank lines before chapters to exactly one (except the first chapter), or adds/normalizes first-line indentation (`indentString`, defaulting to two fullwidth spaces) with optional chapter skipping.
- **Chapter Detection, Gap Checks &amp; Numeral Unification**:
  - Built-in detection supports `【Title】`/`《Title》` and unit prefixes, `第X章/节/卷/巻/回/部/集/话/幕/篇` (including Traditional `節/話`, Japanese `巻`, `廿/卅/卌`, `兩/萬/億`, and financial Chinese numerals `壹贰叁…`), bare numeric chapter headings (`207話`, `一百一十一章`), multi-chapter range headings (`第1~5章`, auto-grouped as volumes when fine chapters exist), nested Chinese-super / Arabic-sub and chapter-over-episode auto-grouping, `卷N`, inline volume+chapter lines (including `第一卷・第N章`, `第一卷·Subtitle·第N章`, `第一卷《Subtitle》｜第N章`, `第一卷之一`, `第六卷 1.1`, `第一部第N章`) and standalone `第X部` volume grouping when chapters are present, automatic filtering of bracketed (including `了`/`終`/`END`), dash-ended, unbracketed same-chapter, and trailing standalone ending banners, `前言/序章/楔子/前篇/前編/间章/闲话/外传/外伝/尾声/番外/番外編/終章/最終話/最終回/终幕/後記/尾聲/プロローグ/あとがき/前書き/後書き`, `Chapter/Episode/EP./Ch./Part/Act/Vol./Volume N/Prologue/Epilogue`, dash/colon-delimited titles, and contextual fallback for unspaced or period/period+index-ended titles. Providing a valid `novelToolkit.chapterPattern` switches strictly to that regex.
  - **Missing, Duplicate &amp; Out-of-Order Checks**: Scans per volume for skipped, duplicated, or reversed chapter numbers, warns on non-1 starts or cross-volume gaps, and offers quick-jump localization.
  - **Unify Chapter Numerals**: Converts leading Arabic/fullwidth digits in recognized chapter headings (including combined volume+chapter prefixes) to Chinese numerals in one pass without altering body text.

### Text Conversions &amp; Large-File Performance

- **Traditional to Simplified (T2S)**: Two-stage zero-dependency engine combining a deterministic pure-Traditional character table with word-boundary and syntactic context disambiguation (`著/乾/瞭/祇/徵/於/藉/覆/沈/麽/甦/昇/麴`, `鍊→链/炼`, `畫→划/画`) and document-level tone awareness, protecting personal names, proper nouns, and orthodox Simplified characters. Supports **Context Smart** and **Strict Pure-Traditional** modes, optional side-by-side VS Code Diff preview confirmation, and a categorized report.
- **Ellipsis Normalization**: Normalizes runs of dots (`≥ 4` dots → `……`, `2–3` dots → `…`), keeps decimals and middots (`哈利·波特`, `3·15`) intact, and flags isolated dots with exact row/column jump selection.
- **Corner Quotes &amp; Fullwidth Conversion**: Maps `「」→“”` and `『』→‘’` with nested counts; converts fullwidth ASCII in either safe mode (keeping Chinese punctuation) or full mode while preserving fullwidth spaces (`　`) and CJK/kana.
- **Background Worker Offloading**: Documents exceeding `8,000` lines or `300 KB` run scans, outline parsing, gap checks, line-wrap merging, and T2S on a background worker thread; sparse edits patch only modified lines.

---

## Novel Scraping

The Scrape tab combines **Pixiv** and **cool18** behind a single task lock, live progress bar, cancellation, unified output log, and 50-entry local-time Scrape History (with one-click clear).

### Pixiv Novels

Supports novel, series, and author URLs (including `/n/<id>`, `/u/<id>` short URLs, and legacy `show.php` / `member.php` links) in mixed multi-line batches. **Bare numeric IDs (ASCII or fullwidth) are supported one per line**:

| Entry Point | Bare Number Meaning |
| --- | --- |
| **Start Scraping** / `novelToolkit.pixivGrab` | Single novel ID (single or multi-line) |
| **Author All…** / `novelToolkit.pixivGrabUser` | Author (user) ID (single or multi-line) |

- **ID-Isolated Layout** (defaults to `~/Novels/pixiv`, UTF-8 + CRLF):

```text
~/Novels/pixiv/
├── pixiv-manifest.json               # Relative-path progress manifest (legacy compatible)
└── Author Name [AuthorID]/
    ├── Novel Title [NovelID].txt
    └── Series Title [SeriesID]/
        ├── 001 Chapter 1 Title.txt   # Normalized heading line (avoids duplicating body heading)
        ├── _合并.txt                 # Merged volume with clear per-reason placeholders
        └── Series Title（链接）.txt  # Optional source URL note (plus optional .meta.json)
```

- **Self-Healing Resume, Reordering &amp; Incremental Updates**:
  - Re-running a series skips valid chapters and repairs missing or title-only shell files; when authors insert or reorder chapters, local files and `_合并.txt` are reordered safely in two phases. Official ruby, emphasis marks, bold/italic, illustration pages, embedded image URLs, and intra-novel jump markers are rendered cleanly.
  - Distinguishes mypixiv/private restricted chapters, hidden R-18 chapters, and non-R-18 login-only chapters: in mixed series without a Cookie, hidden R-18 and login-only chapters receive accurate placeholders so all public chapters still download; once a Cookie is set, panel badges switch to prompt resuming missing chapters.
  - **Check Updates** detects new chapters, same-count chapter replacements, missing local files, and previously interrupted downloads. Downloading a single novel that belongs to an ungrabbed series offers an async prompt to grab the full series afterward.
- **Safe Force Re-Download**: Downloads fresh text first and backs up replaced files as `.bak` only after success; originals stay intact on failure or cancellation, and series folders are never wiped.
- **Cookie Management**: Store `PHPSESSID` or a full Cookie header in VS Code `SecretStorage` via **Manage Cookie** (enter `CLEAR` to wipe). Accessing login-only or R-18 works requires a valid Cookie with R-18 viewing enabled in your Pixiv account.

### cool18 Library

Supports thread URLs or IDs (single or multi-line, including multi-board `bbsX` paths), keyword search with multi-select, and scraping links from the active file or selection.

- **Full-Book Crawl &amp; List Mode**:
  - A single entry defaults to full-book crawling, following linked chapters (including bare thread URLs in body text) and serialized follow-up replies while filtering out likes, gift notices, empty replies, and comments; multiple entries scrape in list order.
  - Built-in cross-book guards filter unrelated old-work/recommended links, hijacked-reply unrelated root threads, and standalone unrelated same-author replies so separate novels never mix into one book.
  - Keyword search defaults to main threads with automatic second-page pagination and deduplication (automatically falling back to all posts if main-thread search returns zero results), excluding header sticky posts.
- **3-Level Ordering, Deduplication &amp; Gap Reporting**:
  - Orders threads by **volume → chapter → part (上/中/下)** across Chinese/financial numerals, parenthesized ranges (including `0`-based ranges, open ranges like `15-`, `+番外`, and standalone `（上/中/下）`), dotted volume-chapter notations, combined part/volume/chapter titles, and comma-listed / `上/中/下卷`. Prequels, extras, and multi-part endings are isolated so they never overwrite main chapters; duplicate chapter+part threads keep the longer body, and gap detection inspects multi-chapter root posts accurately.
- **Cleaning &amp; Safe Output**:
  - Writes UTF-8 BOM + CRLF files into `~/Novels/cool18/<first-thread-title>/` and builds a named merged file when multiple threads are fetched; never overwrites existing files (updated merged builds save as ` (2).txt`).
  - Preserves paragraph and metadata boundaries across fullwidth- and ASCII-indented posts (including merging `<br>\n` and fixed-width hard wraps), conservatively strips site ads, edit footers, and gold-bean unlock banners (logging all removals, writing clear placeholders for fully locked gold-bean posts, and warning how many threads are preview-only or locked), with exponential backoff retries and failed-page re-queuing.

### Proxy &amp; Network Protection

Both cool18 and Pixiv default to HTTP proxy **`http://127.0.0.1:7897`** (supporting `host:port` shorthand, IPv6, and Basic authentication).

> [!IMPORTANT]
> Set `novelToolkit.cool18Proxy` or `novelToolkit.pixivProxy` explicitly to `""` to connect directly; legacy plugin proxy settings and the default proxy are only used when the new setting is unset. The shared transport layer provides bounded streaming decompression, connect and total timeouts, truncated-stream detection, and redirect blocking for loopback, private, and link-local addresses.

---

## Folder Batch Processing

Run **Batch Process Folder** to recursively process `.txt` files under a directory (skipping `.bak` files and symlinks; single-task lock; cancellable between files):

- **Pipeline**: Runs `Merge Line Wraps → Dedent → Add First-Line Indent`. Files with text changes or non-UTF-8 encodings are written atomically as UTF-8 + CRLF (preserving existing BOMs without adding BOMs to BOM-less files).
- **Safety Guards**: Prompts when open editors inside the folder have unsaved edits (save and continue, skip dirty files, or cancel); saves `file.txt.bak` once before first overwrite by default; processes files `> 512 KB` on a background worker and re-checks file metadata before writing.
- **Automatic Decoding**: Detects **UTF-8 / UTF-8 BOM / UTF-16 LE &amp; BE / GB18030 (GBK/GB2312) / Big5** automatically; files decoding with replacement characters or `NUL` are skipped untouched and logged for review.
- **Scope Note**: The extension never modifies VS Code global/workspace encoding settings and does not include standalone transcoding commands or startup encoding prompts.

---

## Reference

<details>
<summary><strong>⌨️ Keyboard Shortcuts &amp; All 37 Commands</strong></summary>

<br />

#### Keyboard Shortcuts

| Shortcut | Action | Context |
| --- | --- | --- |
| `Alt+F7` / `Shift+Alt+F7` | Next / Previous punctuation stub line | `editorTextFocus` |
| `Alt+F8` / `Shift+Alt+F8` | Next / Previous whitespace issue (leading + mid/trailing) | `editorTextFocus` |
| `Alt+F9` / `Shift+Alt+F9` | Next / Previous chapter (including volumes) | `editorTextFocus` |
| `Alt+F10` | Open Novel Toolkit panel | `editorTextFocus` |
| `Alt+F11` | Open Novel Toolkit panel | Global |

#### All Commands (37)

| Group | Command ID | Description |
| --- | --- | --- |
| **Workbench** | `novelToolkit.panel` | Open Novel Toolkit panel (actions + outline) |
| **Proofread &amp; Nav** | `novelToolkit.check` | Check current file (whitespace, stubs, quotes) |
| | `novelToolkit.nextProblem` / `prevProblem` | Jump to next / previous whitespace issue |
| | `novelToolkit.nextShort` / `prevShort` | Jump to next / previous punctuation stub line |
| | `novelToolkit.nextQuote` / `prevQuote` | Jump to next / previous quote-pair issue |
| | `novelToolkit.nextChapter` / `prevChapter` | Jump to next / previous chapter |
| | `novelToolkit.chapterList` | Open QuickPick chapter list and jump |
| **Paragraphs** | `novelToolkit.merge` | Merge line wraps inside paragraphs |
| | `novelToolkit.dedent` | Remove all leading indentation |
| | `novelToolkit.indent` | Add/normalize first-line indentation |
| | `novelToolkit.removeBlankLines` | Remove all blank lines |
| | `novelToolkit.blankBeforeChapters` | Insert single blank line before chapters (except first) |
| **Text &amp; Chapters** | `novelToolkit.t2sFile` | Convert Traditional to Simplified Chinese (Smart/Strict, Diff preview) |
| | `novelToolkit.normalizeEllipsis` | Normalize ellipsis dots |
| | `novelToolkit.replaceCornerQuotes` | Replace corner quotes (`「」` → `“”`, `『』` → `‘’`) |
| | `novelToolkit.fullwidthToHalfwidth` | Convert fullwidth characters to halfwidth (2 modes) |
| | `novelToolkit.unifyChapterNumbers` | Convert Arabic chapter/volume numbers to Chinese |
| | `novelToolkit.checkChapters` | Check missing or duplicate chapter numbers |
| **Files &amp; Batch** | `novelToolkit.renameFile` | Safely rename the active file in place |
| | `novelToolkit.batchProcess` | Batch process folder (`merge → dedent → indent`) |
| **cool18** | `novelToolkit.cool18Search` | Search cool18 and multi-select threads to scrape |
| | `novelToolkit.cool18Grab` | Scrape cool18 URLs or IDs (single entry crawls book) |
| | `novelToolkit.cool18GrabFile` | Scrape all cool18 links in active file/selection |
| | `novelToolkit.cool18OpenOutput` | Open cool18 output folder |
| **Pixiv** | `novelToolkit.pixivGrab` | Scrape Pixiv novel/series/author links or ID |
| | `novelToolkit.pixivGrabFile` | Scrape all Pixiv links in active file/selection |
| | `novelToolkit.pixivGrabUser` | Scrape all novels by a Pixiv author |
| | `novelToolkit.pixivUpdate` | Incrementally update and resume tracked Pixiv series |
| | `novelToolkit.pixivSetCookie` | Set, update, or `CLEAR` SecretStorage Pixiv Cookie |
| | `novelToolkit.pixivOpenOutput` | Open Pixiv output folder |
| **Tasks** | `novelToolkit.scrapeCancel` | Cancel active scraping or search task |
| | `novelToolkit.showScrapeLog` | Show scraping output channel |
| | `novelToolkit.showHistory` | View last 50 scrape history entries |

</details>

<details>
<summary><strong>⚙️ All 32 Configuration Settings (prefix <code>novelToolkit.</code>)</strong></summary>

<br />

| Setting | Default / Range | Description |
| --- | --- | --- |
| `enabled` | `true` | Auto-check leading whitespace, mid/trailing spaces, stubs, and quotes |
| `ignoreBlankLines` | `true` | Ignore whitespace-only blank lines during leading-space checks |
| `excludedLanguages` | `[]` | VS Code language IDs excluded from checks (e.g. `["python", "yaml"]`) |
| `silenceAfterSave` | `true` | Clear warnings and pause auto-check after save until `Alt+F8` or manual check |
| `shortLineCheck` | `true` | Flag punctuation-only stub lines left after merging |
| `shortLineMaxChars` | `2` (`&ge; 1`) | Max length for punctuation stub lines; longer symbol lines are treated as dividers |
| `quotePairCheck` | `true` | Check per-line `「」『』“”‘’` pairing |
| `indentStartsParagraph` | `true` | Treat leading indent as paragraph start when merging wraps |
| `smartParagraphs` | `true` | Fall back to sentence punctuation/dialogue quotes when nearly every line is indented |
| `keepBlankLines` | `true` | Keep blank lines between paragraphs when merging (`false` strips them) |
| `indentString` | `"　　"` | First-line indent prefix (default two fullwidth spaces) |
| `indentSkipChapterTitles` | `false` | Leave chapter heading lines unindented during bulk indentation |
| `indentNormalizeExisting` | `true` | Normalize mismatched existing indentation to `indentString` |
| `chapterPattern` | `""` | Custom chapter regex; empty uses built-in rules, valid regex overrides strictly |
| `batchBackup` | `true` | Save `.bak` once before first overwrite during folder batching |
| `cool18OutputRoot` | `""` | cool18 root folder (defaults to `~/Novels/cool18`, fallback `cool18Novel.outputRoot`) |
| `cool18Proxy` | `"http://127.0.0.1:7897"` | cool18 HTTP proxy; explicit `""` connects directly; unset falls back |
| `cool18Delay` | `1` (`&ge; 0`) | Seconds between cool18 requests (±20% jitter; `0` disables delay) |
| `cool18MaxPages` | `300` (`&ge; 1`) | Max thread visits per cool18 crawl (including duplicates and re-queued retries) |
| `cool18MaxRetries` | `4` (`1–10`) | Max per-page attempts (exponential backoff; crawl mode re-queues up to 2 rounds) |
| `scrapeCleanAds` | `true` | Conservatively remove explicit site ad/signature lines and log removals |
| `pixivOutputRoot` | `""` | Pixiv root folder (defaults to `~/Novels/pixiv`, fallback `pixivNovel.outputRoot`) |
| `pixivCookie` | `""` | Plaintext `PHPSESSID` / Cookie fallback (SecretStorage via Manage Cookie recommended) |
| `pixivProxy` | `"http://127.0.0.1:7897"` | Pixiv HTTP proxy; explicit `""` connects directly; unset falls back |
| `pixivIntervalMs` | `1200` (`&ge; 200`) | Minimum start interval in ms between Pixiv requests (±30% jitter) |
| `pixivConcurrency` | `1` (`1–3`) | Request-layer concurrency cap (target &amp; chapter workflows execute sequentially) |
| `pixivMaxRetries` | `3` (`0–10`) | Max retries for Pixiv network/rate-limit errors |
| `pixivPageSeparator` | `""` | Divider inserted at `[newpage]` markers (empty leaves blank lines only) |
| `pixivRubyKeep` | `false` | Keep ruby annotations from `[[rb:base>ruby]]` markers |
| `pixivSaveUrlNote` | `true` | Write a source-URL `（链接）.txt` file per novel/series |
| `pixivSaveMeta` | `false` | Write `.meta.json` sidecar files without modifying novel txt headers |
| `pixivRawCache` | `false` | Cache raw Pixiv ajax JSON in extension globalStorage for offline re-parsing |

</details>

---

## Developer Guide

Requires **VS Code 1.70+** and **Node.js**. See [CHANGELOG.md](CHANGELOG.md) for the full release history.

| Command | Purpose |
| --- | --- |
| `npm test` | Runs `node test/run-all.js` across syntax, engine, offline scraping, panel, batch, command, and regression suites |
| `node test/wiring-audit.js` | Audits alignment across command registration, `package.json`, keybindings, all-source settings reads, and panel message whitelists |
| `npm run update` | Packages a local VSIX, force-installs it into VS Code, verifies the installed version, and cleans up temporary artifacts |
| `node scripts/gen-zh-data.js` | Regenerates deterministic character table `src/engine/zh-convert-data.js` from OpenCC source dictionaries |

> Offline scraping tests run against local fixtures and mocked HTTP/Fetcher layers to verify parsing, ordering, resume, and safety logic—they do not assert live upstream site availability.

```text
novel-toolkit/
├── extension.js                  # Entry point: service wiring, 37 commands, editor listeners
├── package.json                  # Extension manifest: commands, keybindings, configuration schema
├── src/
│   ├── core/                     # Shared editor helpers (doc checks, line reads, sparse edits, exact jumps)
│   ├── commands/                 # Domain command modules (navigation, organize, files, batch, scrape)
│   ├── engine/                   # Pure JS engines (transforms, chapters, encoding, zh-convert, worker, cool18, pixiv)
│   ├── service/                  # Checker diagnostics, ScrapeManager coordinator, BatchProcessor
│   └── ui/                       # Vermilion & Ink webview HTML, client script, host controller, message whitelist
├── scripts/                      # OpenCC table generator and local VSIX updater
└── test/                         # Test suites, multi-site HTML/JSON fixtures, and wiring audit script
```

---

<div align="center">
  Licensed under <a href="LICENSE">CC BY-NC 4.0</a> (Creative Commons Attribution-NonCommercial 4.0 International) · Deterministic character table built from OpenCC (Apache-2.0) data with built-in syntactic disambiguation
</div>
