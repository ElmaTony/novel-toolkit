<div align="center">

# Novel Toolkit · 小说工具箱

**A Vermilion-and-Ink VS Code workbench for reading, proofreading, formatting, and archiving Chinese web novels**

<p>
  <a href="https://github.com/ElmaTony/novel-toolkit/releases/latest">
    <img src="https://img.shields.io/badge/Release-Universal%20%2F%20Multi--Platform%20VSIX-2A2622?style=flat-square" alt="Latest Release" />
  </a>
  <img src="https://img.shields.io/badge/VS%20Code-1.70%2B-6C6459?style=flat-square" alt="VS Code 1.70+" />
  <img src="https://img.shields.io/badge/Runtime-Pure%20JS%20%C2%B7%20Zero%20Deps-837A6D?style=flat-square" alt="Pure JavaScript Zero Dependencies" />
  <img src="https://img.shields.io/badge/Theme-Rice%20Paper%20%2F%20Night%20Ink-B03A28?style=flat-square" alt="Rice Paper and Night Ink Theme" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-CC%20BY--NC%204.0-6A645B?style=flat-square" alt="CC BY-NC 4.0 License" />
  </a>
</p>

<p>
  <a href="README.md">简体中文</a> · <strong>English</strong> · <a href="CHANGELOG.md">Changelog</a>
</p>

<p>
  <a href="#key-features">Key Features</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#vermilion--ink-workbench">Workbench</a> ·
  <a href="#proofreading--formatting">Proofreading &amp; Formatting</a> ·
  <a href="#novel-scraping--archiving">Novel Scraping</a> ·
  <a href="#folder-batch-processing">Folder Batching</a> ·
  <a href="#reference">Reference</a> ·
  <a href="#development--testing">Development</a>
</p>

</div>

---

## Key Features

<table>
  <tr>
    <td width="50%">
      <strong>🖌️ Vermilion &amp; Ink Adaptive Workbench</strong><br />
      Ink-first surfaces with vermilion reserved strictly for diagnostics and active focus. Ships with Rice Paper (light) and Night Ink (dark), automatic VS Code and High Contrast syncing, responsive two-column layout at <code>&ge; 640px</code>, and 100% offline bundled assets.
    </td>
    <td width="50%">
      <strong>🔍 4-Way Proofreading &amp; Exact Navigation</strong><br />
      Checks leading whitespace, stray CJK mid-line and trailing spaces, punctuation stubs, and sequential inline quote pairing, with exact character-range jumping plus sticky volume-grouped outlines and chapter gap/order checks.
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>✨ Formatting &amp; Context-Aware T2S</strong><br />
      One-click line-wrap merging, indent normalization, blank-line cleanup, single chapter spacing, Chinese chapter numeral unification, ellipsis and corner-quote fixes, fullwidth conversion, and context-aware Traditional-to-Simplified conversion with Diff preview.
    </td>
    <td width="50%">
      <strong>📥 Pixiv &amp; cool18 Scraping &amp; Batching</strong><br />
      Unified task queue with live progress bar, cancellation, logs, and history. Supports Pixiv SecretStorage cookies, self-healing resume, and safe force re-downloads; cool18 full-book crawling, follow-up replies, and cross-book guards; plus multi-encoding background folder batching.
    </td>
  </tr>
</table>

---

## Quick Start

### Installation

Requires **VS Code 1.70 or newer**. Implemented in pure JavaScript with zero external dependencies—no Python or extra runtime required.

Download a `.vsix` package from [GitHub Releases (Latest)](https://github.com/ElmaTony/novel-toolkit/releases/latest) (pick the **universal package** if you are unsure about your platform):

| Package | Target Platform | Note |
| --- | --- | :---: |
| `novel-toolkit-<version>.vsix` | Windows / macOS / Linux | Universal (Recommended) |
| `novel-toolkit-win32-x64-<version>.vsix` | Windows x64 | Platform build |
| `novel-toolkit-darwin-arm64-<version>.vsix` | macOS Apple Silicon (M-series) | Platform build |
| `novel-toolkit-darwin-x64-<version>.vsix` | macOS Intel | Platform build |
| `novel-toolkit-linux-x64-<version>.vsix` | Linux x64 | Platform build |

- **Option 1: Command Line (Recommended)**
  ```bash
  code --install-extension novel-toolkit-<version>.vsix --force
  ```
- **Option 2: VS Code UI**
  Open the Extensions view (`Ctrl+Shift+X` / `Cmd+Shift+X`) → click `...` → choose **Install from VSIX...** (or drag the `.vsix` directly into the Extensions view).
- After installing or updating, run **`Developer: Reload Window`**.

> [!TIP]
> **Install from source**: Run `npm run update` at the repository root (requires Node.js and the `code` CLI) to package, force-install into VS Code, verify the installed version, and clean up temporary artifacts automatically.

### Recommended 6-Step Workflow

Checking only reports diagnostics and never alters your text. Every active-file formatting command supports `Ctrl+Z` undo, while folder batch processing writes atomically and keeps `.bak` backups before the first overwrite by default.

```mermaid
flowchart LR
  S1["1. Open or Scrape Text"] --> S2["2. Merge Line Wraps"]
  S2 --> S3["3. Check Stubs & Quotes"]
  S3 --> S4["4. Dedent & Clean Spaces"]
  S4 --> S5["5. Verify Chapters & Numerals"]
  S5 --> S6["6. Convert, Space & Re-Indent"]
```

| Step | Action | Purpose |
| :---: | --- | --- |
| **1** | **Open or Scrape Text** | Open a local `.txt` / untitled file, or download novels from Pixiv / cool18 in the Scrape tab |
| **2** | **Merge Line Wraps** | Run while source indentation is intact so indentation and punctuation accurately restore paragraphs |
| **3** | **Check Stubs &amp; Quotes** | Inspect Punctuation Stubs (`Alt+F7`) and Quote Pairs to fix leftover punctuation fragments and broken quotes |
| **4** | **Dedent &amp; Clean Spaces** | Strip leading indentation, then step through Whitespace diagnostics (`Alt+F8`) to remove stray spaces |
| **5** | **Verify Chapters &amp; Numerals** | Review the volume outline, run Missing/Duplicate Chapter checks, and optionally unify chapter numerals |
| **6** | **Convert, Space &amp; Re-Indent** | Run T2S, ellipsis/quote fixes, and chapter spacing, then add first-line indentation and save |

> [!NOTE]
> By default, diagnostics clear and auto-checking pauses after **saving** or **adding first-line indentation** so standard paragraph indentation does not flood the Problems view. Click **Resume Check**, run **Check Current File**, or press `Alt+F8` to resume immediately, or disable `novelToolkit.silenceAfterSave`.

---

## Vermilion & Ink Workbench

Press `Alt+F10` / `Alt+F11` or click **$(book) 小说工具箱** in the status bar to open the panel. At `640px` or wider, the Organize tab automatically switches to a left-tools / right-outline two-column layout; narrow sidebars switch to a compact single column.

| Theme Mode | Visual Style | Description |
| --- | --- | --- |
| **Follow VS Code** | Auto-synced | Default mode synced live with VS Code light/dark and High Contrast themes |
| **Rice Paper (Light)** | Warm paper · Vermilion | Soft paper tones and crisp dark ink for comfortable daytime proofreading |
| **Night Ink (Dark)** | Warm charcoal · Soft vermilion | Low-glare dark canvas with balanced accents for extended night sessions |

| Region | Capabilities |
| --- | --- |
| **Header &amp; File Bar** | Features a vermilion seal mark, Organize / Scrape tab switching (arrow, `Home`, and `End` keys, with a live amber dot on the Scrape tab while busy), three-state theme cycling, and direct extension settings access. The two-row file card shows the active filename, saved/dirty state, and zero-copy line count, character count, and active chapter position; click the filename to safely rename in place (preserving extensions, supporting case-only renames, and blocking invalid or reserved names) |
| **Proofread** | Features a section-level status summary pill (`All Clear ✓` / `N Issues` / `Paused` / `Scanning…`) above three cards summarizing Whitespace, Punctuation Stubs, and Quote Pairs with live detail sub-lines (the Whitespace card breaks down leading vs. mid/trailing counts) across unchecked, excluded/disabled, scanning, paused, failed, warning, and clean states. Click any card, use prev/next arrows, or press `Enter`/`Space` to jump to exact ranges; a Resume banner appears while paused |
| **Organize** | Groups 11 active-file actions plus **Batch Process Folder** into **Paragraphs / Text / Chapters &amp; Batch** with dedicated icon badges, concise hover tooltips, and visual emphasis for core workflow actions inside a collapsible drawer that remembers its state |
| **Outline** | Automatically groups volumes and chapters with sticky volume headers and a live vermilion reading progress rail synced with the editor cursor. Filter live by title or numeric chapter ID (showing `matched/total` badges while filtering, `Enter` jumps to first match, `Esc` clears, and switching documents automatically clears stale queries), locate the active chapter, step prev/next, and stay synced with editor scrolling |
| **Scrape &amp; Footer** | Switch between Pixiv and cool18 with status bars displaying Cookie state and `Proxy / Direct` badges. The card-styled composer offers live link previews (with cross-source paste warnings and stale-response protection), one-click clear, and `Ctrl+Enter` quick start (single-line full-book crawl vs. multi-line batch list on cool18). Pixiv shows tracked series cards sorted by recent updates (auto-showing a live filter bar at 6+ series, mini progress bars for incomplete runs, status badges for resume/restricted/R-18/login-only chapters, and a summary badge whenever Force Re-Download is enabled). Footer highlights busy runs with a progress bar, Cancel button, Scrape Log, and 50-entry Scrape History |

---

## Proofreading & Formatting

### 4-Way Proofreading &amp; Exact Navigation

- **Honest Status States**: Clean checkmarks appear only after a scan finishes with zero issues. Large files explicitly report scanning or failure states rather than false greens. Even when `novelToolkit.enabled` is `false`, manual checks (`Alt+F8` / `Alt+F7` or **Check Current File**) remain available on demand.
- **Whitespace Checks (`Alt+F8` / `Shift+Alt+F8`)**:
  - Detects leading whitespace (distinguishing ASCII spaces, Tabs, `UTF-8 BOM`, and fullwidth/NBSP; blank lines ignored by default), stray spaces between CJK characters, and trailing whitespace.
  - Exempts English word spacing, CJK–Latin spacing, valid chapter heading separators, and merged-book divider headers, stepping across exact character ranges.
- **Punctuation Stubs (`Alt+F7` / `Shift+Alt+F7`)**:
  - Flags isolated punctuation lines up to `shortLineMaxChars` (default `2`) left behind after merging wraps.
  - Exempts ellipses (`……`), scene dividers (`——`, `⸻`, `＊`, `※`, `◇`, `◾︎`, `✿`, etc.), zero-width-only lines, kana, fullwidth alphanumerics, and longer divider lines.
- **Quote Pairs**:
  - Checks `「」`, `『』`, `“”`, and `‘’` sequentially per line, catching both unclosed quotes and closing-before-opening inversions.
  - Exempts common English apostrophes (`don’t`, `James’`, `doin’`).

### Paragraph Formatting

- **Smart Line-Wrap Merging**: Combines leading indentation, sentence-ending punctuation, and opening dialogue quotes to detect paragraph starts even when nearly every line is indented (`smartParagraphs`), while splitting inline multi-space and post-punctuation Tab breaks and keeping chapter headings and dividers intact.
- **Indentation &amp; Blank Lines**: Strips all leading indentation, removes blank lines, normalizes blank lines before chapters to exactly one (except the first chapter), or adds/normalizes first-line indentation (`indentString`, default two fullwidth spaces) with optional chapter skipping.

### Volumes &amp; Chapters

- **Built-In Multi-Format Chapter Detection** (active when `novelToolkit.chapterPattern` is empty; providing a valid regex strictly overrides built-in rules):
  - **Chinese Chapter Styles**: Recognizes `第X章/节/卷/回/部/集/话/幕/篇` (including Traditional `節/話`, Japanese `巻`, `廿/卅/卌`, `兩/萬/億`, and financial numerals `壹贰叁…`), bracketed book/unit prefixes (`【Title】`, `《Title》`), unbracketed short-prefix chapters (spaced, dash-delimited, or tight-joined such as `學園篇　第一話`, `小說-書名-第一章`, and `やっくん編01第二章`), and bare numeric chapters (`207話`, `一百一十一章`).
  - **Volumes &amp; Nested Hierarchies**: Supports inline volume+chapter lines (`第一卷・第N章`, `第一卷·Subtitle·第N章`, `第一卷《Subtitle》｜第N章`, `第一卷之一`, `第六卷 1.1`, `第一部第N章`) and 3-tier headers (`第一部：第一章：第一話`, grouped automatically by super-chapter). When fine-grained chapters exist, automatically promotes standalone `第X部`, multi-chapter range headings (`第1~5章`), Chinese-super/Arabic-sub pairs, and chapter/`Chapter1-01`-over-episode pairs to volume headers.
  - **Multilingual Headings &amp; Fallbacks**: Supports `前言/序章/序　章/楔子/前篇/前編/间章/闲话/外传/外伝/尾声/番外/番外編/終章/最終話/最終回/终幕/後記/プロローグ/あとがき/前書き/後書き` and `Chapter/Episode/EP./Ch./Part/Act/Vol./Volume` (with space, dot, colon, hyphen, or `#` numbering such as `Chapter.1`, `Chapter:PROLOGUE`, `Chapter1-01`, `Chapter #4`) plus `Prologue/Epilogue`, dash/colon long titles, and standalone period-ended or single-inner-period short headings.
  - **Ending-Banner Filtering &amp; Split-Part Exemptions**: Automatically ignores bracketed closing lines (`全章完`, `完`, `了`, `終`, `END`), dash-ended closing lines (`――完`), unbracketed `完 待续…` / same-chapter closers, and trailing standalone end banners, while exempting split parts sharing one chapter number (`前編`/`後編`, `①`/`②`/`🈡`) so outlines stay free of false duplicates.
- **Missing, Duplicate &amp; Out-of-Order Checks**: Scans per volume for skipped, duplicated, or reversed chapter numbers, warns on non-1 starts or cross-volume gaps, and lets you jump straight to any issue.
- **Unify Chapter Numerals**: Converts leading Arabic/fullwidth numerals in recognized chapter headings (including combined `卷+章` and `部+章` prefixes) to Chinese numerals in one pass without modifying body text.

### Text Conversions &amp; Large-File Performance

- **Traditional to Simplified (T2S)**: Two-stage zero-dependency engine pairing a deterministic pure-Traditional character table with word-boundary and syntactic disambiguation (`著/乾/瞭/祇/徵/於/藉/覆/沈/麽/甦/昇/麴`, `鍊→链/炼`, `畫→划/画`) and document-level tone awareness, protecting personal names, proper nouns, and orthodox Simplified text. Offers **Context Smart** and **Strict Pure-Traditional** modes, optional VS Code Diff preview confirmation, and a three-section categorized report.
- **Ellipsis Normalization**: Normalizes runs of dots (`≥ 4` dots → `……`, `2–3` dots → `…`), keeps decimals and middots (`哈利·波特`, `3·15`), and flags isolated dots with exact line/column jump selection.
- **Corner Quotes &amp; Fullwidth Conversion**: Maps `「」→“”` and `『』→‘’` with nested counts; converts fullwidth characters in either safe mode (keeping Chinese punctuation) or full mode while always preserving fullwidth spaces (`　`) and CJK/kana.
- **Background Worker Offloading**: Documents exceeding `8,000` lines or `300 KB` run scans, outlines, gap checks, line-wrap merging, and T2S in a background worker thread; small edits write back sparsely.

---

## Novel Scraping & Archiving

The Scrape tab brings **Pixiv** and **cool18** behind one task queue, live progress bar, instant cancellation, unified log output, and 50-entry local-time Scrape History (with one-click clear).

### Pixiv Novels

Supports novel, series, and author URLs (including `/n/<id>`, `/u/<id>` short links, and legacy `show.php` / `member.php` URLs) in mixed multi-line batches. **Bare numeric IDs (ASCII or fullwidth) work one per line**:

| Entry Point | Bare Number Meaning |
| --- | --- |
| **Start Scraping** / `novelToolkit.pixivGrab` | Single novel ID (single/multi-line, or multiple IDs separated by spaces/commas on one line) |
| **Author All…** / `novelToolkit.pixivGrabUser` | Author (user) ID (multi-line, or multiple IDs separated by spaces/commas on one line) |

- **ID-Isolated Layout** (defaults to `~/Novels/pixiv`, UTF-8 + CRLF):

```text
~/Novels/pixiv/
├── pixiv-manifest.json               # Relative-path progress manifest (legacy compatible)
└── Author Name [AuthorID]/
    ├── Novel Title [NovelID].txt
    └── Series Title [SeriesID]/
        ├── 001 Chapter 1 Title.txt   # Normalized heading (deduplicates body headings)
        ├── _合并.txt                 # Merged volume with clear per-reason placeholders
        └── Series Title（链接）.txt  # Optional source URL note (plus optional .meta.json)
```

- **Rich Marker Rendering &amp; Heading Deduplication**: Cleanly converts ruby, emphasis marks, bold/italic, artwork pages, embedded images, page breaks, and jump tags (handling fullwidth separators, multiline nested tags, and common author typos), strips markup leaked into web titles and zero-width-only lines, and deduplicates matching body headings across Markdown `#` title/chapter prefixes with numeric web titles, reverse volume prefixes, leading prologues followed by matching headings, long bare prefixes with concise body headings, nested chapter/episode headers, bare chapter numbers with richer body subtitles, pure series-title heads, and indented first lines.
- **Self-Healing Resume, Reordering &amp; Incremental Updates**: Skips valid chapters and repairs missing or title-only shell files; keeps paginating past short pages when hidden chapters exist; reorders local chapter files safely in two phases when authors reorder chapters; **Check Updates** detects new chapters, same-count replacements, missing files, and interrupted downloads; downloading a single novel in an ungrabbed series offers to grab the full series afterward.
- **Access Tiers &amp; Safe Force Re-Download**: Distinguishes mypixiv/private restricted chapters, hidden R-18 chapters, and login-only chapters—downloading all public chapters with accurate placeholders when logged out, and prompting resume in the panel once a Cookie is set. **Force Re-Download** fetches fresh content first and backs up replaced files as `.bak`, keeping originals untouched on failure or cancellation.
- **Cookie Management**: Stores `PHPSESSID` or a full Cookie header in VS Code `SecretStorage` via **Manage Cookie** (enter `CLEAR` to wipe; warns if a plaintext fallback setting is still active). Login-only and R-18 works require a valid Cookie with R-18 viewing enabled in your Pixiv account.

### cool18 Library

Supports thread URLs or IDs (including multi-board `bbsX` paths and multiple links per line), keyword search with multi-select, and scraping links from the active file or selection.

- **Full-Book Crawl &amp; List Mode**: A single link defaults to full-book crawling, following in-body chapter links (including bare URLs) and follow-up reply trees while filtering likes, red-packet/gift notices, empty replies, and comments; multiple entries scrape in list order.
- **Multi-Layer Cross-Book Protection**: Filters unrelated old-work/recommended links, unrelated standalone works under the same author's thread tree, and unrelated root threads reached from hijacked replies (still rescuing same-book replies if the root thread was deleted).
- **3-Level Ordering &amp; Merged Naming**: Orders threads by **volume → chapter → part (上/中/下)** while isolating prequels, extras, afterwords, and multi-part endings; keeps the longer body for duplicate chapter+part threads; detects fullwidth and tight-author completion markers, labels restarted multi-volume ranges cleanly (e.g. `【1.1-2.22】`), and reports missing chapters accurately. Keyword search defaults to main threads with automatic pagination and deduplication, falling back to all posts when main-thread search returns empty.
- **Clean Formatting &amp; Safe Output**: Saves UTF-8 BOM + CRLF files under `~/Novels/cool18/<first-thread-title>/` and builds a merged book for multi-thread crawls without ever overwriting existing files (updated merges save as ` (2).txt`). Merges fullwidth-, ASCII-, and `&nbsp;`-indented hard wraps (including `<br>\n`), conservatively removes site ads, edit footers, and permission notices (logged for review), and writes clear placeholders and alerts for gold-bean preview or fully locked threads.

### Proxy &amp; Network Protection

Both cool18 and Pixiv default to HTTP proxy **`http://127.0.0.1:7897`** (supporting `host:port` shorthand, IPv6, and Basic authentication).

> [!IMPORTANT]
> Set `novelToolkit.cool18Proxy` or `novelToolkit.pixivProxy` explicitly to `""` to connect directly; legacy plugin settings and the default proxy are only used when the new setting is unset. The shared transport layer provides bounded streaming decompression, connect and total timeouts, fast-fail on proxy auth errors (`HTTP 407`), truncated-stream checks, and redirect blocking for loopback, private, and link-local addresses.

---

## Folder Batch Processing

Run **Batch Process Folder** to recursively process `.txt` files under a directory (skipping `.bak` files and symlinks; single-task lock; cancellable between files):

- **Pipeline**: Runs `Merge Line Wraps → Dedent → Add First-Line Indent`. Files with changes or non-UTF-8 encodings are written atomically as UTF-8 + CRLF (preserving existing BOMs without adding BOMs to BOM-less files).
- **Safety Guards**: Detects open unsaved editors inside the target folder (save and continue, skip dirty files, or cancel); creates `file.txt.bak` once before first overwrite by default; processes files `> 512 KB` in a background worker and verifies file metadata before writing.
- **Automatic Decoding**: Detects **UTF-8 / UTF-8 BOM / UTF-16 LE &amp; BE / GB18030 (GBK/GB2312) / Big5** automatically; skips files decoding with replacement characters or `NUL` untouched for manual review.
- **Scope Note**: The extension never alters VS Code global/workspace encoding settings and does not ship standalone transcoding commands or startup encoding prompts.

---

## Reference

<details>
<summary><strong>⌨️ Keyboard Shortcuts (8) &amp; All Commands (37)</strong></summary>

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
<summary><strong>⚙️ All Configuration Settings (32, prefix <code>novelToolkit.</code>)</strong></summary>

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

## Development & Testing

Requires **VS Code 1.70+** and **Node.js**. See [CHANGELOG.md](CHANGELOG.md) for the complete release history.

| Command | Purpose |
| --- | --- |
| `npm test` | Runs `node test/run-all.js` across syntax, engine, multi-site offline fixtures, panel, batch, command, and regression suites |
| `node test/wiring-audit.js` | Audits alignment across command registration, `package.json`, keybindings, all-source settings reads, and panel message protocols |
| `npm run update` | Packages a local VSIX, force-installs it into VS Code, verifies the installed version, and cleans up temporary artifacts |
| `node scripts/gen-zh-data.js` | Regenerates deterministic character table `src/engine/zh-convert-data.js` from OpenCC source dictionaries |

> Offline scraping tests run against local fixtures and mocked network layers to validate parsing, ordering, resume, and safety guards without depending on live upstream sites.

```text
novel-toolkit/
├── extension.js                  # Entry point: service wiring, 37 commands, editor listeners
├── package.json                  # Extension manifest: commands, keybindings, 32 settings
├── src/
│   ├── core/                     # Shared editor helpers (doc checks, line reads, sparse edits, exact jumps)
│   ├── commands/                 # Command modules (navigation, organize, files, batch, scrape)
│   ├── engine/                   # Pure JS engines (transforms, chapters, encoding, zh-convert, worker, cool18, pixiv)
│   ├── service/                  # Checker diagnostics, ScrapeManager coordinator, BatchProcessor
│   └── ui/                       # Vermilion & Ink webview HTML, client script, host controller, message protocol
├── scripts/                      # OpenCC table generator and local VSIX updater
└── test/                         # Test suites, multi-site HTML/JSON fixtures, and wiring audit script
```

---

<div align="center">
  Licensed under <a href="LICENSE">CC BY-NC 4.0</a> (Creative Commons Attribution-NonCommercial 4.0 International) · Deterministic character table built from OpenCC (Apache-2.0) data with built-in syntactic disambiguation
</div>
