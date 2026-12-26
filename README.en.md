<div align="center">

# Novel Toolkit · 小说工具箱

**A Vermilion-and-Ink VS Code workbench for reading, proofreading, formatting, and archiving Chinese web novels**

<p>
  <a href="https://github.com/ElmaTony/novel-toolkit/releases/latest">
    <img src="https://img.shields.io/badge/Release-Universal%20%2F%20Multi--Platform%20VSIX-2A2622?style=flat-square" alt="Latest Release" />
  </a>
  <img src="https://img.shields.io/badge/VS%20Code-1.70%2B-6C6459?style=flat-square" alt="VS Code 1.70+" />
  <img src="https://img.shields.io/badge/Runtime-Pure%20JavaScript%20%C2%B7%20Zero%20Deps-837A6D?style=flat-square" alt="Pure JavaScript" />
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
  <a href="#batch-processing--encoding">Batch Processing &amp; Encoding</a> ·
  <a href="#reference">Reference</a> ·
  <a href="#developer-guide">Developer Guide</a>
</p>

</div>

---

## Key Features

<table>
  <tr>
    <td width="50%">
      <strong>🖌️ Vermilion &amp; Ink Split Workbench</strong><br />
      Ink-first styling with vermilion reserved strictly for diagnostics and active focus: ships with Rice Paper (light) and Night Ink (dark), automatic VS Code / High Contrast syncing, responsive two-column layout at <code>&ge; 640px</code>, WAI-ARIA arrow-key tab navigation, and 100% offline bundled assets.
    </td>
    <td width="50%">
      <strong>🔍 4-Way Proofreading &amp; Exact Navigation</strong><br />
      Pinpoints leading whitespace (ASCII space, Tab, BOM, fullwidth/NBSP), stray spaces/NBSP between CJK characters (exempting valid chapter-heading separators including numbered extras), trailing spaces (including fullwidth/NBSP), punctuation stubs, and unbalanced inline quotes (exempting contractions and s-possessives like <code>don’t</code> and <code>James’</code>). Accurately reflects unchecked, scanning, failed, disabled-rule, silenced, and clean states without false greens, jumping directly to exact character ranges alongside a volume-grouped outline.
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>✨ One-Click Formatting &amp; Context-Aware T2S</strong><br />
      Smart line-wrap merging, indent normalization, blank-line cleanup, chapter spacing, one-pass volume+chapter numeral conversion, ellipsis normalization (preserving alphanumeric middots like <code>3·15</code>), corner-to-curly quotes, dual-mode fullwidth conversion, and two-stage Traditional-to-Simplified conversion (deterministic pure-Traditional map + <code>Intl.Segmenter</code> syntactic disambiguation) with Strict/Smart modes and side-by-side Diff preview confirmation.
    </td>
    <td width="50%">
      <strong>📥 Pixiv &amp; cool18 Scraping &amp; Folder Batching</strong><br />
      Single task queue with real progress, cancellation, logs, and 50-entry history. Pixiv supports SecretStorage cookies, self-healing resume, and backup-on-overwrite force re-downloads; cool18 supports full-book crawling, keyword search, and 3-level ordering/deduplication; folder batching handles multi-encoding decoding and background-worker atomic writes.
    </td>
  </tr>
</table>

---

## Quick Start

### Installation

Requires **VS Code 1.70 or newer**. Implemented in pure JavaScript with zero external dependencies—no Python or extra runtime required.

1. Download a `.vsix` package from [GitHub Releases](https://github.com/ElmaTony/novel-toolkit/releases/latest) (pick the universal package if unsure):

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

Checking never edits your text—it only highlights diagnostics. Every formatting command on the active editor supports `Ctrl+Z` undo, while folder batch processing writes atomically to disk and keeps `.bak` backups by default.

```mermaid
flowchart LR
  S1["1. Open or Scrape Text"] --> S2["2. Merge Line Wraps"]
  S2 --> S3["3. Check Stubs & Quotes"]
  S3 --> S4["4. Dedent & Clean Spaces"]
  S4 --> S5["5. Verify Chapters & Numerals"]
  S5 --> S6["6. Convert, Space & Re-Indent"]
```

| Step | Action | Key Details |
| :---: | --- | --- |
| **1** | **Open or Scrape Text** | Open a local `.txt` / untitled document, or download novels from Pixiv / cool18 via the Scrape tab |
| **2** | **Merge Line Wraps** | Run while original paragraph indentation is intact so indentation signals guide paragraph boundaries |
| **3** | **Check Stubs &amp; Quotes** | Inspect Punctuation Stubs (`Alt+F7`) and Quote Pairs to catch leftover fragments or unclosed quotes |
| **4** | **Dedent &amp; Clean Spaces** | Strip leading indentation, then step through Whitespace diagnostics (`Alt+F8`) to clean leading, mid-CJK, and trailing spaces |
| **5** | **Verify Chapters &amp; Numerals** | Inspect the volume/chapter outline, run Missing/Duplicate Chapter checks, and optionally convert chapter numerals to Chinese |
| **6** | **Convert, Space &amp; Re-Indent** | Run T2S, ellipsis, corner-quote, or fullwidth conversions, insert single blank lines before chapters, then add first-line indentation and save |

> [!NOTE]
> By default, diagnostics clear and auto-checking pauses after **saving** or **adding first-line indentation** so standard indentation does not flood the Problems view. Click **Resume Check**, run **Check Current File**, or press `Alt+F8` to resume immediately, or disable `novelToolkit.silenceAfterSave`.

---

## Vermilion & Ink Workbench

Press `Alt+F10` / `Alt+F11` or click **$(book) 小说工具箱** in the status bar to open the panel. At `640px` or wider, the Organize view splits into a fixed-width tools sidebar and a full-height chapter outline.

| Theme Mode | Canvas / Accent | Style |
| --- | :---: | --- |
| **Follow VS Code** | Auto (split dark/light High Contrast) | Default mode synced live with your active VS Code theme and shown in the button tooltip; light and dark High Contrast declare separate `color-scheme` and contrast outlines (including book spines, segmented tabs, and Cancel button) |
| **Rice Paper (Light)** | `#F4EFE4` · `#A63221` | Warm rice-paper canvas with workbench chrome, file-bar divider, AA-refined text contrast, ink-black primary actions, and vermilion annotations and caret |
| **Night Ink (Dark)** | `#171614` · `#ED8168` | Warm charcoal canvas with workbench chrome, parchment text, subtle card highlights, soft glowing status rings, and balanced vermilion/pine tints for low-glare reading |

| Region | Capabilities |
| --- | --- |
| **Header** | Organize / Scrape tabs (soft vermilion wash on active tab, `←` / `→` / `Home` / `End` keyboard navigation), 3-mode theme cycler (tinted vermilion when manually locked to light/dark), and direct extension settings shortcut |
| **File Bar** | Active filename and status badge (amber pill when dirty, pine badge when saved, synced even on Revert; immediately clears or switches to remaining visible editors when tabs close); status bar stays synced when focus is inside the panel; click filename to safely rename within the same directory (reusing the tab's real view column, supporting case-only renames with rollback protection, post-prompt dirty/closed guards, stale-tab cleanup, extension preservation, and Windows reserved-name protection) |
| **Proofread** | Three 5-state bordered tinted cards with top inner highlight, non-wrapping counts, and 3px status bars (gracefully adapting across `341–400px` sidebars) for Whitespace (leading + mid/trailing spaces), Short Punctuation Lines, and Quote Pairs: `—` (unchecked) with no file open, muted `inactive` when excluded or disabled, pulsing amber `pending` (`…`), amber `paused` (`—`), vermilion `warn` (count or `!` failure), pine `ok` (`0 ✓`); click the card body or prev/next arrows to jump per exact range (kept enabled when silenced or auto-check is off, reusing live split columns automatically); Resume banner appears when paused |
| **Organize** | Collapsible section (state persisted) grouping 11 active-file tools plus **Batch Process Folder** into **Paragraphs / Text / Chapters & Batch** (with dotted hairline dividers, a `118px` grid min-width for narrow sidebars, warm vermilion hover borders with subtle left accent bars, and a responsive `clamp(300px, 42%, 368px)` desktop split sidebar) |
| **Outline** | Opaque serif gradient sticky standalone volume headers (double top borders eliminated; combined volume+chapter lines including volume part brackets stay classified as chapters; non-empty chapter counts rendered as subtle pill badges), search filter supporting title text and numeric chapter IDs for Chinese headings (active border highlight and themed clear button, `Enter` jumps to first match, `Esc` stops propagation and restores scroll position to active chapter, empty search offers one-click **Clear Filter**, failed worker parsing shows **Retry**), subtle hover guide bars, softened line numbers that brighten on hover/active (`opacity: 1` in High Contrast), vermilion gradient active-chapter highlight, Locate Current (keeps filter if cursor is before chapter 1; otherwise clears filter if needed to center active chapter), prev/next chapter, and click-to-jump with dynamic sticky-header clearance |
| **Scrape & Footer** | Cookie bar uses legacy-compatible `.is-ok`/`.is-warn` classes for accent bars and tints across VS Code 1.70+; inputs feature subtle recessed paper shadows, vermilion caret, and translucent focus rings; previews distinguish matches vs. cross-source pasted links (including Pixiv `/n/` and `/u/` short URLs); tracked series cards sort by most recent `fetchedAt` with double-stitched book spines, amber **Pending Resume** badges for partial series, stone **Restricted** badges when only mypixiv/private chapters remain, stone **R-18** badges when only hidden R-18 chapters remain without a Cookie (upgrading to amber **Resume R-18** once a Cookie is set), and quick update/open-folder buttons; cool18 preview accurately distinguishes full-book crawl vs. list batch for single/multi-line inputs; footer adds a subtle top highlight and vertical divider alongside a 4-state soft-ring status dot, semantic `#taskText` coloring, `2.5px` gradient progress bar, double-click-guarded Cancel button, Scrape Log, and 50-entry local-time Scrape History (with clear-history action) |

---

## Proofreading & Formatting

### Proofreading Boundaries

- **Accurate Ready Tracking**: `贴左:✓` and green `0 ✓` cards appear only after a scan completes with zero issues. Large files show `贴左:扫描中…` (panel `…`) while scanning in the background and `贴左:失败` (panel `!`) if a worker scan fails. When `novelToolkit.enabled` is `false`, the status bar shows `贴左:关`, while manual scans (`Alt+F8`/`Alt+F7` or **Check Current File**) remain available for all non-excluded files; manual scan results stay intact across tab switches and clear automatically after edits are debounced.
- **Whitespace Checks &amp; Exact Navigation**:
  - **Leading whitespace**: Distinguishes ASCII spaces, Tabs, `BOM` (`U+FEFF`), and other spaces (fullwidth/NBSP); `ignoreBlankLines` skips whitespace-only lines by default.
  - **In-line &amp; trailing spaces**: Flags stray spaces/tabs between CJK characters (including CJK Extension A) and trailing whitespace, while ignoring spaces between English words, between CJK and Latin/digits, and valid single separators after chapter markers (including inline volume+chapter headings with part brackets).
  - **Per-range navigation**: `Alt+F8` / `Shift+Alt+F8` step through exact diagnostic ranges (including multiple spaces on the same line and skipping valid chapter separators), matching the panel badge counts 1:1.
- **Stub Lines &amp; Quote Pairs**:
  - **Punctuation stubs** (`Alt+F7` / `Shift+Alt+F7`): Flags non-blank, non-pure-ellipsis punctuation lines up to `shortLineMaxChars` (default `2`), leaving kana, fullwidth alphanumerics, and longer divider lines untouched.
  - **Quote pairs**: Matches `「」`, `『』`, `“”`, and `‘’` sequentially per line—catching inverted closing-before-opening pairs while ignoring English contractions, s-possessives, and `in’` elisions (`don’t`, `John’s`, `doin’`).

### Formatting &amp; Chapters

- **Smart Line-Wrap Merging**: Combines indentation, sentence-ending punctuation (`。！？!?…⋯”’」』】）)`), and dialogue opening quotes (`“「『‘`) to detect true paragraph starts even when almost every source line is indented (`smartParagraphs`). Automatically splits inline multi-space/fullwidth-space breaks, preserves chapter headings and dividers, and stays idempotent on empty documents when `keepBlankLines` is `false`.
- **Indentation &amp; Blank Lines**: Strips all leading indentation, removes all blank lines, normalizes spacing before chapter headings to exactly one blank line (excluding the first chapter), or adds/normalizes first-line indentation (`indentString`, defaulting to two fullwidth spaces) with optional chapter-title skipping.
- **Chapter Detection, Gap Checks &amp; Numeral Conversion**:
  - Built-in detection covers `【Title】`/`《Title》` prefixes, `第X章/节/卷/回/部/集/话/幕/篇` (including Traditional `節/話`, `廿/卅/卌`, `兩/萬/億`, financial Chinese numerals `壹贰叁…`, and spaced `第 12 章`), `卷N`, bracketed and combined volume+chapter prefixes, `序章/楔子/前篇/间章/外传/尾声/番外/番外編/終章/後記/尾聲/プロローグ`, `Chapter/Episode/EP./Ch./Part N`, and contextual fallback for medium-length unspaced headings. Supplying a valid `novelToolkit.chapterPattern` switches strictly to that pattern.
  - **Gap, Duplicate &amp; Order Checks**: Runs on the background worker for large files, groups chapters per volume (including inline volume prefix transitions) to detect skipped, duplicated, or out-of-order numbers across Arabic, Chinese (including abbreviated forms like `一百一二`), and English `Chapter N` headings, ignores numbers embedded inside prologue/extra subtitles, warns on non-1 start or cross-volume boundary gaps, and offers quick-jump buttons to locate missing, duplicate, or out-of-order lines.
  - **Unify chapter numerals**: Converts leading volume and chapter Arabic/fullwidth digits in recognized chapter headings to Chinese numerals in a single pass (including `第 12 章` → `第十二章`, `第12話` → `第十二話`, `第1卷 第12章` → `第一卷 第十二章`, `第一卷 第12章` → `第一卷 第十二章`, `第一卷（上） 第3章` → `第一卷（上） 第三章`, and `【卷1】第12章` → `【卷一】第十二章`), leaving body numbers untouched.
- **Text Conversions**:
  - **Traditional to Simplified (T2S)**: Two-stage zero-dependency engine combining a deterministic pure-Traditional character table (OpenCC characters + CJK Compatibility Ideographs + Japanese Shinjitai with transitive closure) and `Intl.Segmenter` word-boundary/syntactic disambiguation with document-level tone awareness—eliminating static phrase-table false positives while handling 1-to-many splits (`鍊→链/炼`, `畫→划/画`, `彷彿→仿佛`, `傢俱→家具`) and protecting personal names and orthodox Simplified characters (`捱/薹/吒/袷/榘/濛`). Supports **Context Smart** and **Strict Pure-Traditional** modes (Strict mode also disambiguates pure-Traditional `鍊`/`畫` into `链`/`划` while leaving all 13 ambiguous characters untouched), optional side-by-side `vscode.diff` preview confirmation (writing back before closing the preview tab so documents stay open safely), and a three-section report (contextual changes, strict character changes, retained ambiguous characters).
  - **Ellipsis Normalization**: Collapses runs of punctuation dots (`≥4` dots → `……`, `2–3` dots → `…`), leaves decimals/periods and alphanumeric/CJK middots (`哈利·波特`, `3·15`) alone, and reports stray isolated dots with quick-jump selection to the exact column.
  - **Corner Quotes &amp; Fullwidth to Halfwidth**: Maps `「」→“”` and `『』→‘’` with nested counts; converts fullwidth ASCII either in safe mode (preserving Chinese punctuation) or full mode while always keeping fullwidth spaces (`　`) and CJK/kana intact.

### Large-File Performance

- Documents over `8,000` lines or `300 KB` run diagnostics, outline parsing, line-wrap merging, and T2S conversion on a background `worker_threads` worker with per-version caching and stale-job cancellation. Editing uses `100ms` debouncing on small files (avoiding IME composition churn) and `250ms` on large files; T2S uses lazy `Intl.Segmenter` tokenization and skips pre-scanning in strict mode; sparse line-preserving edits (`≥ 200` lines, `≤ 20%` and `≤ 200` changed lines) patch only modified lines.

---

## Novel Scraping

The Scrape tab houses **Pixiv** and **cool18**, sharing a single active-task lock, progress bar, cancellation, output log, and 50-entry scrape history.

### Pixiv Novels

Supports novel, series, author (including `/n/<id>`, `/u/<id>` short URLs, and `member.php?id=...`), and legacy `novel/show.php?id=...` URLs, preserving paste order across mixed multi-line entries. **Bare numeric IDs (ASCII or fullwidth) are supported one per line**:

| Entry Point | Bare Number Meaning |
| --- | --- |
| **Start Scraping** / `novelToolkit.pixivGrab` | Single novel ID (single or multi-line) |
| **Author All…** / `novelToolkit.pixivGrabUser` | Author (user) ID (single or multi-line) |

- **ID-Isolated Layout** (defaults to `~/Novels/pixiv`, written as UTF-8 + CRLF):

```text
~/Novels/pixiv/
├── pixiv-manifest.json                 # Relative-path progress manifest (legacy layout compatible)
└── Author Name [AuthorID]/
    ├── Novel Title [NovelID].txt
    └── Series Title [SeriesID]/
        ├── 001 Chapter 1 Title.txt     # First line normalized to a chapter heading
        ├── _合并.txt                   # Merged book (visible placeholders for failed chapters)
        └── Series Title（链接）.txt    # Optional URL note (plus optional .meta.json sidecar)
```

- **Self-Healing Resume &amp; Incremental Updates**: Re-running a series skips valid chapters (skipping full-file empty-shell reads for files `> 4 KB`), pre-skips `series_content` mypixiv/private restricted entries without triggering the empty-content circuit breaker (writing clear permission placeholders in `_合并.txt`), pre-skips hidden R-18 chapters in mixed all-ages/R-18 series when no Cookie is configured (avoiding wasted requests and redundant `_合并.txt` rewrites when only identical unactionable chapters remain) and continues downloading remaining public chapters after 3 consecutive hidden R-18 chapters when a Cookie is set (writing distinct placeholders for R-18 vs. non-R-18 login-only empty bodies), retries failures, re-fetches missing files or title-only shells while keeping legitimate short texts, prevents chapters of failed series from spilling into the author's root folder during `downloadUser`, preserves the existing series folder if an author or series is renamed, and performs conflict-checked two-phase reorders with full rollback (case-only renames on Windows never delete newly written files, preserves leading UTF-8 BOMs on both reorder and rollback, updating `.meta.json` order metadata, auto-numbered headings, and `_合并.txt` while stripping leading BOMs) when authors insert or reorder chapters; remote-removed orphan entries are pruned from active tracking without deleting local files; pagination terminates cleanly at `minOrder <= 1` so lagging `publishedContentCount` never drops chapters; 404 errors without a Cookie include a clear Cookie hint for R-18/login-only works; chapter heading detection handles leading book-title brackets (e.g. `【Title】第X章`), Japanese `番外編`, financial Chinese numerals, plus `前篇/间章/幕/篇/Episode/Ch./Part` without adding duplicate `第N话` prefixes or duplicating chapter headings already starting the body. **Check Updates** reports per-series progress while checking, detects new chapter counts, same-count replacements via `latestNovelId` (with last-chapter fallback for legacy manifests) / `lastPublishedTimestamp`, missing local files/merged files, avoids repeated empty rescans on series missing only hidden R-18 chapters without a Cookie, and resumes incomplete or previously aborted series (the panel sorts series by most recent `fetchedAt`, shows `待续传` for `0/N` series, and switches `含 R-18` to amber `可补 R-18` once a Cookie is set), rebuilding `_合并.txt` and recording history once new chapters are saved (**Open Output Folder** after Pixiv downloads or updates jumps directly to the actual folder, and history can be cleared via QuickPick). Tracked series cards in the panel offer one-click update/resume and folder-open buttons (with legacy folder fallback when `dir` is absent), and finishing a scrape triggers a scrape-only panel refresh without re-scanning the active document outline. Transient proxy errors retry once on the proxy channel before flipping channels. The API reads live `seriesNavData` / `displaySeriesContentCount`, prefers `profile/all` (silently ignoring retired `novels/all` 404s for authors without novels), classifies `302` login redirects as `auth` errors, ignores non-`pixiv.net` full URLs during input parsing, classifies HTTP `200` HTML login/challenge pages cleanly, and renders official markers case-insensitively including bidirectional `[b:]`/`[i:]` (with single-level plain brackets inside), `[[rb:]]`/`[[emphasismark:]]` nesting (including malformed single-closing-bracket `[[rb:base>ruby]` / `[[emphasismark:base>﹅]`), illustration page numbers, intra-novel jumps (`[jump:N]` → `[→第N页]`), and fallback embedded image URLs. Single novels belonging to an ungrabbed series prompt asynchronously *after* the task lock is released, reporting completion and syncing panel state cleanly.
- **Safe Force Re-Download**: Applies to **Start Scraping**, **Current File Links**, and **Author All…**. Downloads fresh text first, backs up existing files (including renamed single novels and their `.meta.json`) as collision-safe random-suffix `.bak` files only after success, keeps originals on error/cancel (retaining force flags across API network errors so retries still overwrite), never deletes whole series folders, and rejects out-of-root or symlink/junction paths (including dangling symlinks).
- **Cookies &amp; Restricted Works**: Save `PHPSESSID` or a full Cookie header containing a valid `PHPSESSID=` (stripping optional quotes, checking value length/charset, and rejecting newlines or control characters) in VS Code `SecretStorage` via **Manage Cookie** (enter `CLEAR` to wipe; rejects empty values and invalid tracking-only cookies like `uids=`). Empty bodies count as failures, and 3 consecutive empty chapters abort the remaining series cleanly.

### cool18 Library

Supports thread URLs/IDs (including multiple URLs on a single line and case-insensitive `TID=`), keyword search with multi-select, and scraping links from the active editor or selection.

- **Full-Book Crawl &amp; List Mode**: A single entry preserves multi-board (`bbsX`) paths with board-aware deduplication (`board:tid`) and cross-board link following, enforces `tid=` word boundaries against `uptid=`/`rootid=`, ignores external non-`cool18.com`/`6park.com` URLs and non-view `act=` links so stray links are never picked up, applies two-stage cross-book link protection (filtering explicit other-book/old-work links before enqueueing while ignoring `【重贴】`/`【失效重贴】` repost tags, blocking unrelated same-author standalone replies in `achildlist` with Traditional/Simplified matching, and blocking unrelated book titles after fetching) so author back-catalog links never contaminate a book, crawls linked `tid=` chapters via BFS, and queries the thread follow-up tree (`achildlist`) once per root thread to catch serialized replies while filtering out likes/rose/gift-reward notices, `(无内容)` empty replies, invalid `uid=0` anonymous matches, and comments (prioritizing the root thread via `rootid` and re-filtering cached tree data with authoritative root metadata once without repeated non-root log spam). Keyword search defaults to main threads (`first=1`) and auto-fetches a second page when pagination exists (deduplicating by `board:tid`), restricts extraction to `thread-list` containers so header sticky posts never pollute results, handles case-insensitive closing tags, extracts bold/author/date/board metadata with homepage `_PageData` fallback; multiple entries scrape strictly in list order.
- **Ordering, Deduplication &amp; Gap Detection**: Orders by **volume → chapter → part (上/中/下)**, supporting volume markers immediately after book titles (e.g. `《Title》卷一`, `【Title】2（10-15）`), `上卷/中卷/下卷`, volume ranges (`第3-4卷`), `第X集/部 + 第Y章` volume-chapter mapping, multi-chapter lists (`（第六、七章）`), financial Chinese numerals (`（五十叁）`, `第叁十六章`), parenthesized double-dash/Chinese numerals/revised-edition suffixes (`（一）`, `（三下）`, `（35重写版）`, `（一百——一百零九）`), and dotted volume-chapter ranges (including `.0` prologues and fullwidth dots like `1.0-2.57`, `66.3-66.7`), skipping standalone year parentheses (`（2024）`) and stripping book-title years and quantity units (e.g. `3500字`/`18+`) before bare-number fallback without applying trailing range-end parts (`59-60上`) onto start chapters; isolates numbered/parted prequels (`前传`) and extras (`番外`/`外传`/`后记`) into virtual volumes so they never collide with main chapters while preserving `上/中/下` ordering; keeps longer bodies on duplicate chapter+part threads, places unnumbered follow-up prologues at the volume start and extras/afterwords at the end instead of bisecting main chapters, inherits parent volume with decaying fractional spans for multi-level unnumbered body-linked threads so they never spill into the next chapter, counts follow-up tree links so multi-link index threads never mask missing child chapters while scanning multi-chapter root bodies and ignoring virtual volumes to prevent false gaps, and reports detected gaps.
- **Output &amp; Retries**: Saves UTF-8 BOM + CRLF files into `~/Novels/cool18/<first-thread-title>/` (with out-of-root and symlink/junction path guards; **Open Output Folder** jumps directly to the actual book folder) alongside a merged volume file when multiple threads are fetched without overwriting existing files (recognizing `【完】`, `】完`, `（全）`, `（全集）`, `（完結）`, `［完本］`, `作:`, `1-19完`, bare authors after unbracketed ranges like `1-12zhyjd`, `《Title》` and subsequent-thread explicit title fallbacks, double-asterisk prefixes, stray leading `[`, avoiding treating colon chapter subtitles as authors, preserving dotted ranges like `【66.3-66.7】`/`【1.1-2.11】`, bare/Chinese parenthesized ranges, trailing emoji, spaced English author names, and clean first-author extraction on `-续写:` / multi-author ranges, ignoring `［未完结］`/`完结了?` false positives; updated merged editions save as ` (2).txt`); strips trailing fullwidth padding spaces before detecting fullwidth indentation so metadata never glues together, preserves line breaks on block closing tags (`</div>`/`</h1-6>`/`</li>`/`</blockquote>`) and promotes blank lines inside fullwidth-indented posts to paragraph boundaries so unindented chapter headings never glue onto the previous paragraph, strips stray broken-tag fragments like isolated `siz>` lines, strips `<script>`/`<style>`/HTML comments before extracting and board-deduplicating thread links and avoids unclosed `<a>` bleed, decodes `&emsp;` and case-insensitive entities safely, logs conservatively stripped ad lines, gold-bean paywall unlock banners (reporting preview-only paywalled thread counts in logs and completion notices), and inline-attached `贴主:...编辑`/`編輯` edit footers (including spaced usernames, collapsing leftover trailing blank lines), fails fast on HTTP `400`/`404`/`410`, honors HTTP `429` `Retry-After` headers, retries transient failures up to 4 times with backoff, and re-queues failed crawl pages up to 2 rounds with delay pacing.

### Proxy &amp; Connection Hardening

Both cool18 and Pixiv default to HTTP proxy **`http://127.0.0.1:7897`** (`novelToolkit.cool18Proxy` and `novelToolkit.pixivProxy`, supporting `host:port` shorthand, IPv6 literals, and `http://user:pass@host:port` Basic auth).

> [!IMPORTANT]
> Setting `novelToolkit.cool18Proxy` or `novelToolkit.pixivProxy` explicitly to an empty string `""` switches directly to a direct connection. Legacy `cool18Novel.proxy` / `pixivNovel.proxy` and the default proxy are only used when the new setting has not been explicitly configured (check the Scrape Log to verify). Both cool18 and Pixiv share a unified HTTP/HTTPS and `CONNECT` proxy transport supporting bounded streaming decompression (`gzip`, `deflate`, `br`), numeric and RFC HTTP-date `Retry-After` backoff parsing, cancellable concurrency queues, premature `close` truncation detection, redirect blocking for loopback, `.local`, private RFC1918/benchmark/multicast ranges (including SIIT, NAT64, 6to4, IPv4-compatible, and IPv4-mapped IPv6) and link-local hosts, plus connect and total-duration timeouts.

---

## Batch Processing &amp; Encoding

Run **Batch Process Folder** (Organize · Chapters & Batch or Command Palette) to recursively process `.txt` files under a directory (skipping `.bak` files and symlinks/junctions; one batch job at a time; cancellable between files):

- **Pipeline**: Executes `Merge Line Wraps → Dedent → Add First-Line Indent`. Files with text changes or non-UTF-8 encodings are written atomically as UTF-8 + CRLF (preserving existing UTF-8 BOMs without injecting BOMs into BOM-less files); 0-byte empty files remain untouched.
- **Backups &amp; Concurrency**: Prompts before starting if open editors in the target folder have unsaved changes (allowing save-and-continue, skip dirty files, or cancel); `novelToolkit.batchBackup` is enabled by default and saves `file.txt.bak` once without overwriting existing backups. Files over `512 KB` run on a background worker (terminating the worker immediately on cancel without counting it as an error) and re-check file size and mtime before writing.
- **Internal Decoding**: Automatically detects **UTF-8 / UTF-8 BOM / UTF-16 LE &amp; BE / GB18030 (GBK/GB2312) / Big5**. Files decoding with `U+FFFD` (including truncated odd-byte or lone-surrogate UTF-16) or `NUL` are skipped untouched and logged for review.
- **Removed Standalone Encoding Tools**: The extension never alters your VS Code encoding settings and no longer includes standalone encoding detection, transcoding commands, or startup encoding prompts.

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

#### Command Reference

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
| **Text &amp; Chapters** | `novelToolkit.t2sFile` | Convert Traditional to Simplified Chinese (Smart/Strict modes, optional Diff preview) |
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
| | `novelToolkit.showHistory` | View last 50 scrape history entries and open output folder |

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
| `node test/wiring-audit.js` | Audits alignment across command registration, `package.json`, keybindings, all-source settings reads, and `RUNNABLE` / `HOST_COMMANDS` / `PUSH_TYPES` |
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
└── test/                         # 8 test suites, HTML fixtures, and wiring audit script
```

---

<div align="center">
  Licensed under <a href="LICENSE">CC BY-NC 4.0</a> (Creative Commons Attribution-NonCommercial 4.0 International) · Deterministic character table built from OpenCC (Apache-2.0) data with built-in syntactic disambiguation
</div>
