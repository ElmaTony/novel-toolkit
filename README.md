<div align="center">

# 小说工具箱 · Novel Toolkit

**一款在 VS Code 中校对、排版、繁简转换与离线归档网文的朱墨主题工具箱**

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
  <strong>简体中文</strong> · <a href="README.en.md">English</a> · <a href="CHANGELOG.md">更新日志</a> · <a href="https://github.com/ElmaTony/novel-toolkit/releases">全部版本</a>
</p>

</div>

---

## 它能帮你做什么

- **🖌️ 朱墨工作台**：专为长文阅读和校对打造的侧边面板，提供「宣纸」浅色与「夜墨」深色主题（默认跟随 VS Code 与高对比度主题），宽窗口自动切为“左工具 + 右全高目录”双栏布局。
- **🔍 四维校对与目录导航**：自动揪出行首空白、正文多余空格、残余标点短行和错漏引号，支持逐处跳转；右侧目录自动区分卷与章，支持搜索筛选、阅读进度联动与缺章/重号检查。
- **✨ 一键整理与语境繁转简**：合并硬折行、统一缩进与空行、章节号转汉字、省略号与引号整改、全角转半角，以及保护人名与专名的繁体转简体（支持左右对比确认后再写入）。
- **📥 小说抓取与批量整理**：内置 Pixiv 小说与 cool18 书屋离线抓取，支持断点续传、增量更新与随时取消；另提供多编码文件夹批量整理，默认保留 `.bak` 原始备份。

---

## 安装与上手

需要 **VS Code 1.70 及以上版本**，开箱即用，无需 Python 或额外运行环境。

前往 [Releases 页面](https://github.com/ElmaTony/novel-toolkit/releases/latest) 下载 `.vsix` 安装包（不确定系统平台时直接选**通用包**）：

| 安装包 | 适用平台 |
| --- | --- |
| `novel-toolkit-<版本>.vsix` | 通用包（Windows / macOS / Linux，推荐） |
| `novel-toolkit-win32-x64-<版本>.vsix` | Windows x64 |
| `novel-toolkit-darwin-arm64-<版本>.vsix` | macOS Apple Silicon（M 系列） |
| `novel-toolkit-darwin-x64-<版本>.vsix` | macOS Intel |
| `novel-toolkit-linux-x64-<版本>.vsix` | Linux x64 |

**安装方法**（任选其一）：
- **命令行**：`code --install-extension novel-toolkit-<版本>.vsix --force`
- **图形界面**：打开扩展视图（`Ctrl+Shift+X` / `Cmd+Shift+X`）→ 右上角 `...` → **从 VSIX 安装...**
- 安装或升级后执行 **`Developer: Reload Window`** 即可生效。

### 推荐整理顺序

按 `Alt+F10` / `Alt+F11` 或点击右下角状态栏的 **小说工具箱** 打开工作台。检查只标问题不改正文，当前文件的所有整理均可 `Ctrl+Z` 撤销：

1. **打开或抓取文稿** — 打开本地 `.txt`，或在「抓取」页下载 Pixiv / cool18 小说。
2. **合并段内换行** — 趁原文缩进还在，先还原被硬折行拆断的自然段。
3. **排查短行与引号** — 用 `Alt+F7` 与引号检查处理合并残留的孤立标点和断行引号。
4. **贴左并清理空白** — 去除行首缩进后，按 `Alt+F8` 逐处清理多余空格与行尾空白。
5. **核对目录与章节** — 浏览右侧目录，检查缺章、重号与乱序，按需将章号统一为汉字。
6. **文字处理并加缩进** — 按需繁转简、整改省略号/引号，最后添加首行缩进并保存。

> [!NOTE]
> 默认在**保存**或**添加首行缩进**后自动清空警告并暂停检查，避免成品满屏提示。点面板「恢复检查」或按 `Alt+F8` 可随时重新检查，也可在设置里关闭 `novelToolkit.silenceAfterSave`。

---

## 核心功能

### 1. 朱墨工作台与目录

- **文稿状态一眼掌握**：顶部文件栏显示文件名、保存状态、行数、字数与当前所在章位；点击文件名即可在同目录安全重命名。
- **分卷目录与即时筛选**：自动识别常见中、日、英文卷章标题与序章/番外并过滤章尾完结落款；独立卷名吸顶显示，支持按标题或章节号筛选、回车跳转，顶部进度轨随光标实时同步。
- **大文件不卡顿**：超长文稿的扫描、目录识别、缺章检查、合并换行与繁简转换自动在后台完成，不阻塞正常编辑。

### 2. 校对与排版整理

- **四维校对**：同时检查行首空白、汉字间/行尾空格、孤立标点短行和引号配对（`「」『』“”‘’`）；自动放行英文间距、正常分隔线与常见英文撇号，按精确选区逐处跳转。
- **段落与章节**：智能合并硬折行（兼容全行缩进和行内多空格断段）、去缩进/加缩进、消空行、章前统一留一空行、阿拉伯数字章节号转汉字，以及按卷定位缺章、重复与乱序。
- **繁简与符号**：繁体转简体提供「语境智能」与「严格纯繁」两档，保护常见人名、专名与合法简体字，可先打开左右 Diff 对比确认并查看分类清单；同时提供省略号整改（可定位孤立点号）、直角引号转弯引号和双档全角转半角。

### 3. 小说抓取（Pixiv & cool18）

抓取页共享统一任务队列、进度条、随时取消、运行日志与最近 50 条历史记录；运行期间页眉「抓取」标签会亮起指示点，状态条直接显示当前代理/直连模式。

- **Pixiv 小说**
  - 支持粘贴单篇、系列、作者主页链接（含短链与旧式链接）及裸数字 ID（支持多行或同行用空格/逗号分隔）；「开始抓取」中裸数字按单篇处理，「作者全量…」中按作者 ID 处理。
  - 自动还原注音、傍点、粗斜体、插图与翻页标记，并智能去除正文重复标题；按作者与作品 ID 隔离归档到 `~/Novels/pixiv`，自动生成 `_合并.txt`。
  - 支持断点续传、作者调序后自动重排本地文件、系列增量更新，以及单篇抓完后一键跟进全系列；「管理 Cookie」将登录信息存入 VS Code 私密存储，安全重抓模式会在覆盖前备份 `.bak` 保留原文。
- **cool18 书屋**
  - 支持粘贴帖子链接或 ID（多行或同行多 ID）、抓取当前文件链接以及站内关键词搜索多选抓取。
  - 单条链接默认「爬全本」，自动跟随帖内章节链与楼下续更回复，过滤点赞、红包、礼物通知和无关评论，并拦截跨书旧文/推荐链接防止串书。
  - 按卷、章、上下分部自动排序并生成合集，自动合并论坛硬折行与清理站内广告/编辑尾注，标注金豆试读或锁定帖，输出至 `~/Novels/cool18` 且绝不覆盖已有文件。
- **网络代理**
  - 默认使用 HTTP 代理 `http://127.0.0.1:7897`；如需直连，在设置中将 `novelToolkit.cool18Proxy` 或 `novelToolkit.pixivProxy` 显式清空为 `""` 即可。

### 4. 文件夹批量整理

- 递归整理选定文件夹内的全部 `.txt` 文件（自动跳过 `.bak` 和符号链接），依次执行 `合并段内换行 → 去除行首缩进 → 添加首行缩进`。
- 自动识别 UTF-8、UTF-16、GB18030（GBK/GB2312）与 Big5 编码并统一写为 UTF-8；解码存疑时跳过并保留原文件。
- 首次改写前默认自动创建 `.bak` 备份（已有备份不覆盖），运行前会检测编辑器内未保存文件并提供保存、跳过或取消选项，全程支持随时取消。

---

## 参考速查

<details>
<summary><strong>⌨️ 快捷键（8 组）与命令列表（37 个）</strong></summary>

<br />

#### 快捷键

| 快捷键 | 功能 | 生效范围 |
| --- | --- | --- |
| `Alt+F7` / `Shift+Alt+F7` | 下一处 / 上一处标点短行 | 编辑器内 |
| `Alt+F8` / `Shift+Alt+F8` | 下一处 / 上一处空白问题 | 编辑器内 |
| `Alt+F9` / `Shift+Alt+F9` | 下一章 / 上一章 | 编辑器内 |
| `Alt+F10` | 打开工具面板 | 编辑器内 |
| `Alt+F11` | 打开工具面板 | 全局 |

#### 全部命令（37）

| 分类 | 命令 ID | 说明 |
| --- | --- | --- |
| **工作台** | `novelToolkit.panel` | 打开小说工具箱面板 |
| **校对导航** | `novelToolkit.check` | 检查当前文件（空白、短行、引号） |
| | `novelToolkit.nextProblem` / `prevProblem` | 跳到下一处 / 上一处空白问题 |
| | `novelToolkit.nextShort` / `prevShort` | 跳到下一处 / 上一处标点短行 |
| | `novelToolkit.nextQuote` / `prevQuote` | 跳到下一处 / 上一处引号配对问题 |
| | `novelToolkit.nextChapter` / `prevChapter` | 跳到下一章 / 上一章 |
| | `novelToolkit.chapterList` | 打开章节列表并跳转 |
| **段落整理** | `novelToolkit.merge` | 合并段落内换行 |
| | `novelToolkit.dedent` | 去除所有行首缩进 |
| | `novelToolkit.indent` | 批量添加或统一首行缩进 |
| | `novelToolkit.removeBlankLines` | 消除空白行 |
| | `novelToolkit.blankBeforeChapters` | 章节名前统一留一空行（首章除外） |
| **文字章节** | `novelToolkit.t2sFile` | 繁体转简体（支持对比预览） |
| | `novelToolkit.normalizeEllipsis` | 省略号整改 |
| | `novelToolkit.replaceCornerQuotes` | 直角引号换弯引号（「」→“”） |
| | `novelToolkit.fullwidthToHalfwidth` | 全角字符转半角 |
| | `novelToolkit.unifyChapterNumbers` | 章节号统一为汉字 |
| | `novelToolkit.checkChapters` | 章节缺失、重复与乱序检查 |
| **文件批量** | `novelToolkit.renameFile` | 重命名当前文件 |
| | `novelToolkit.batchProcess` | 批量整理文件夹 |
| **cool18** | `novelToolkit.cool18Search` | 搜索 cool18 并多选抓取 |
| | `novelToolkit.cool18Grab` | 抓取链接或帖子 ID |
| | `novelToolkit.cool18GrabFile` | 抓取当前文件全部链接 |
| | `novelToolkit.cool18OpenOutput` | 打开 cool18 输出目录 |
| **Pixiv** | `novelToolkit.pixivGrab` | 抓取单篇 / 系列 / 作者链接或 ID |
| | `novelToolkit.pixivGrabFile` | 抓取当前文件全部链接 |
| | `novelToolkit.pixivGrabUser` | 抓取作者全部小说 |
| | `novelToolkit.pixivUpdate` | 增量更新已抓系列 |
| | `novelToolkit.pixivSetCookie` | 设置、更新或清除（`CLEAR`）Cookie |
| | `novelToolkit.pixivOpenOutput` | 打开 Pixiv 输出目录 |
| **任务管理** | `novelToolkit.scrapeCancel` | 取消当前抓取任务 |
| | `novelToolkit.showScrapeLog` | 显示抓取运行日志 |
| | `novelToolkit.showHistory` | 查看抓取历史（最近 50 条） |

</details>

<details>
<summary><strong>⚙️ 设置项说明（32 项，前缀 <code>novelToolkit.</code>）</strong></summary>

<br />

| 设置项 | 默认值 | 说明 |
| --- | --- | --- |
| `enabled` | `true` | 自动检查打开与编辑文件中的空白、短行与引号问题 |
| `ignoreBlankLines` | `true` | 贴左检查时忽略纯空白行 |
| `excludedLanguages` | `[]` | 跳过检查的语言 ID 列表（如 `["python", "yaml"]`） |
| `silenceAfterSave` | `true` | 保存后清空警告并暂停自动检查，直到手动恢复 |
| `shortLineCheck` | `true` | 开启标点短行检查 |
| `shortLineMaxChars` | `2` | 标点短行判定的最大字符数（更长符号行视为分隔线） |
| `quotePairCheck` | `true` | 开启行内引号配对检查 |
| `indentStartsParagraph` | `true` | 合并换行时把行首缩进视为新段落起点 |
| `smartParagraphs` | `true` | 全行均有缩进时改用句末标点与对话引号分段 |
| `keepBlankLines` | `true` | 合并换行时保留段间空行 |
| `indentString` | `"　　"` | 批量添加首行缩进使用的前缀 |
| `indentSkipChapterTitles` | `false` | 批量缩进时跳过章节标题行 |
| `indentNormalizeExisting` | `true` | 批量缩进时统一已有的不一致缩进 |
| `chapterPattern` | `""` | 自定义章节识别正则（留空使用内置多格式识别） |
| `batchBackup` | `true` | 批量整理首次改写前自动备份 `.bak` |
| `cool18OutputRoot` | `""` | cool18 输出目录（留空默认 `~/Novels/cool18`） |
| `cool18Proxy` | `"http://127.0.0.1:7897"` | cool18 HTTP 代理（显式留空 `""` 可直连） |
| `cool18Delay` | `1` | cool18 相邻请求基础间隔秒数（`0` 为不等待） |
| `cool18MaxPages` | `300` | cool18 自动爬全本的最大帖子访问上限 |
| `cool18MaxRetries` | `4` | cool18 单页最大尝试次数（1–10） |
| `scrapeCleanAds` | `true` | 抓取时保守清理站内广告与签名行并写入日志 |
| `pixivOutputRoot` | `""` | Pixiv 输出目录（留空默认 `~/Novels/pixiv`） |
| `pixivCookie` | `""` | 明文 Cookie 兜底（推荐使用「管理 Cookie」私密存储） |
| `pixivProxy` | `"http://127.0.0.1:7897"` | Pixiv HTTP 代理（显式留空 `""` 可直连） |
| `pixivIntervalMs` | `1200` | Pixiv 相邻请求起步间隔毫秒数（≥ 200） |
| `pixivConcurrency` | `1` | Pixiv 请求层并发上限（1–3） |
| `pixivMaxRetries` | `3` | Pixiv 网络错误与限速的最大重试次数（0–10） |
| `pixivPageSeparator` | `""` | Pixiv 翻页标记处插入的分隔线（留空只留空行） |
| `pixivRubyKeep` | `false` | 是否保留 Pixiv 注音括号 |
| `pixivSaveUrlNote` | `true` | 每本/每系列额外生成原始链接注记文件 |
| `pixivSaveMeta` | `false` | 额外生成 `.meta.json` 元数据文件 |
| `pixivRawCache` | `false` | 缓存原始接口 JSON 至插件存储区 |

</details>

---

## 本地开发

需要 Node.js 与 VS Code CLI：

- `npm test` — 运行全部单元测试、多站离线抓取样本与回归测试
- `node test/wiring-audit.js` — 核对命令、快捷键、设置项与面板消息一致性
- `npm run update` — 打包并一键安装当前版本到本机 VS Code

---

<div align="center">
  基于 <a href="LICENSE">CC BY-NC 4.0</a> 协议发布（署名-非商业性使用 4.0 国际） · 繁简基础字表源自 OpenCC（Apache-2.0）
</div>
