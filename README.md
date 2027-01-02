<div align="center">

# 小说工具箱 · Novel Toolkit

**面向中文网文阅读、校对、排版整理与离线归档的 VS Code 朱墨主题工作台**

<p>
  <a href="https://github.com/ElmaTony/novel-toolkit/releases/latest">
    <img src="https://img.shields.io/badge/Release-VSIX%20%E9%80%9A%E7%94%A8%20%2F%20%E5%A4%9A%E5%B9%B3%E5%8F%B0-2A2622?style=flat-square" alt="Latest Release" />
  </a>
  <img src="https://img.shields.io/badge/VS%20Code-1.70%2B-6C6459?style=flat-square" alt="VS Code 1.70+" />
  <img src="https://img.shields.io/badge/Runtime-Pure%20JavaScript%20%C2%B7%20Zero%20Deps-837A6D?style=flat-square" alt="Pure JavaScript Zero Dependencies" />
  <img src="https://img.shields.io/badge/Theme-%E6%9C%B1%E5%A2%A8%E5%B7%A5%E4%BD%9C%E5%8F%B0%20%E5%AE%A3%E7%BA%B8%2F%E5%A4%9C%E5%A2%A8-B03A28?style=flat-square" alt="Vermilion and Ink Workbench" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-CC%20BY--NC%204.0-6A645B?style=flat-square" alt="CC BY-NC 4.0" />
  </a>
</p>

<p>
  <strong>简体中文</strong> · <a href="README.en.md">English</a>
</p>

<p>
  <a href="#核心特性">核心特性</a> ·
  <a href="#快速上手">快速上手</a> ·
  <a href="#朱墨工作台">朱墨工作台</a> ·
  <a href="#文本校对与整理">文本校对与整理</a> ·
  <a href="#小说抓取与归档">小说抓取与归档</a> ·
  <a href="#文件夹批量整理">文件夹批量整理</a> ·
  <a href="#参考速查">参考速查</a> ·
  <a href="#开发者指南">开发者指南</a>
</p>

</div>

---

## 核心特性

<table>
  <tr>
    <td width="50%">
      <strong>🖌️ 朱墨自适应工作台</strong><br />
      以墨色作纸笔基底，朱砂仅用于问题批注与当前位置：内置「宣纸」浅色与「夜墨」深色主题，并自动适配 VS Code 主题与深浅高对比度；宽面板自动切为左工具栏 + 右全高目录双栏，所有资源完全离线内嵌。
    </td>
    <td width="50%">
      <strong>🔍 四维校对与精准定位</strong><br />
      一站式检查行首空白、正文汉字间空格与行尾空格、合并残留标点短行、行内顺序引号配对（自动豁免英文撇号与章节分隔空格）；支持逐处精确列选区跳转，以及分卷目录导航与缺章、重号、乱序核查。
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>✨ 一键排版与语境繁转简</strong><br />
      支持智能合并段内折行、缩进统一、空行清理、章节前单空行、卷章阿拉伯数字转汉字、省略号整改、直角引号替换、双模式全角转半角，以及基于词界与语境的繁体转简体（支持左右 Diff 预览确认与分类清单）。
    </td>
    <td width="50%">
      <strong>📥 Pixiv &amp; cool18 抓取与批处理</strong><br />
      集成 Pixiv 小说与 cool18 书屋抓取，统一单任务队列、实时进度条、随时取消、日志与历史记录；支持 Pixiv 私密 Cookie、断点续传与安全重抓，cool18 全本爬取、跟帖续更与跨书防护，以及多编码文件夹后台批处理。
    </td>
  </tr>
</table>

---

## 快速上手

### 安装插件

要求 **VS Code 1.70 或更新版本**。插件采用纯 JavaScript 零外部依赖实现，无需安装 Python 或其他运行环境。

1. 前往 [GitHub Releases（最新版）](https://github.com/ElmaTony/novel-toolkit/releases/latest) 下载对应 `.vsix` 安装包（历史版本仅保留发行说明；不确定平台时推荐下载通用包）：

| 安装包 | 适用平台 | 说明 |
| --- | --- | :---: |
| `novel-toolkit-<版本>.vsix` | Windows / macOS / Linux | 通用包（推荐） |
| `novel-toolkit-win32-x64-<版本>.vsix` | Windows x64 | 平台包 |
| `novel-toolkit-darwin-arm64-<版本>.vsix` | macOS Apple Silicon（M 系列） | 平台包 |
| `novel-toolkit-darwin-x64-<版本>.vsix` | macOS Intel | 平台包 |
| `novel-toolkit-linux-x64-<版本>.vsix` | Linux x64 | 平台包 |

2. 在 VS Code 命令面板执行 `Extensions: Install from VSIX...` 选择安装包，或直接将 `.vsix` 拖入扩展视图。
3. 安装或升级完成后执行 `Developer: Reload Window` 使新版本生效。

> [!TIP]
> **从源码本机安装**：在仓库根目录运行 `npm run update`（需具备 Node.js 与可用的 `code` CLI），脚本会自动完成打包、强制安装、版本核对与临时产物清理。

### 推荐六步校排流程

检查操作只标出问题，不会改动正文；当前文件的所有整理命令均支持 `Ctrl+Z` 撤销；文件夹批量整理采用原子写盘，默认首次改写前保存 `.bak` 原始备份。

```mermaid
flowchart LR
  S1["1. 打开或抓取文稿"] --> S2["2. 合并段内换行"]
  S2 --> S3["3. 核对短行与引号"]
  S3 --> S4["4. 贴左并清理空白"]
  S4 --> S5["5. 核对卷章与编号"]
  S5 --> S6["6. 转换排版并加缩进"]
```

| 步骤 | 推荐操作 | 核心目的 |
| :---: | --- | --- |
| **1** | **打开或抓取文稿** | 打开本地 `.txt` / 未保存文本，或在「抓取」页下载 Pixiv / cool18 小说 |
| **2** | **合并段内换行** | 趁原文缩进完整时先合并硬折行，利用缩进与标点信号还原自然段落 |
| **3** | **核对短行与引号** | 通过「标点短行」（`Alt+F7`）与「引号配对」排查合并后残留的孤立标点与漏闭合引号 |
| **4** | **贴左并清理空白** | 先「去除行首缩进」，再用「空白」跳转（`Alt+F8`）清理行首空白、汉字间空格与行尾空白 |
| **5** | **核对卷章与编号** | 在目录区查看分卷结构，运行「检查缺章重复」，按需将章节号统一为汉字 |
| **6** | **转换排版并加缩进** | 按需执行繁简转换、省略号与引号整改、章节前插空行，最后「添加首行缩进」并保存 |

> [!NOTE]
> 为避免「添加首行缩进」或保存成稿后满屏出现行首空白警告，插件默认在**保存文件**或**添加首行缩进**后清空诊断并暂停自动检查。点击提示条「恢复检查」、运行「检查全文」或按 `Alt+F8` 即可恢复；也可在设置中关闭 `novelToolkit.silenceAfterSave`。

---

## 朱墨工作台

按 `Alt+F10` / `Alt+F11` 或点击右下角状态栏的 **$(book) 小说工具箱** 即可打开工作台面板。面板宽度 `≥ 640px` 时自动切为「左侧工具栏 + 右侧全高目录」双栏布局，窄侧栏自动切换为紧凑单栏。

| 主题模式 | 配色定位 | 说明 |
| --- | --- | --- |
| **跟随 VS Code** | 自动适配 | 默认模式，实时同步当前 VS Code 深浅主题及深/浅高对比度配色 |
| **宣纸（浅色）** | 暖米宣纸底 · 朱砂批注 | 柔和纸面层次与高可读墨色正文，适合日间校对与阅读 |
| **夜墨（深色）** | 暖炭墨底 · 柔光朱砂 | 低眩光暖炭底色配清晰状态标识，适合夜间长时间整理 |

| 面板区域 | 核心能力 |
| --- | --- |
| **顶栏与文件栏** | 切换「整理 / 抓取」页（支持方向键、`Home`/`End` 键盘导航），右上角可循环切换三态主题或直达本插件设置；文件栏实时显示当前文稿名及「已保存 / 未保存」状态，点击文件名可在同目录安全重命名（支持大小写改名、自动补扩展名并拦截非法字符与 Windows 保留名） |
| **校对区** | 以三张计数卡片集中展示「空白（行首 + 正文空格）」「标点短行」「引号配对」，清晰区分未检查、已排除/已关闭、扫描中、已暂停、失败、有警告与已通过状态；点击卡片或左右箭头即可逐处精确跳转，暂停检查时自动显示「恢复检查」提示条 |
| **整理区** | 按 **段落 / 文字 / 章节与批量** 三组排布 11 项当前文件整理工具与「批量整理文件夹」，支持折叠并记住展开状态 |
| **目录区** | 自动识别分卷与章节，独立卷标题吸顶显示；支持按标题关键词或阿拉伯数字章号搜索（`Enter` 跳转首个匹配，`Esc` 清空筛选），提供定位当前章与上/下一章跳转，并在滚动与编辑时与编辑器双向同步 |
| **抓取与任务栏** | 切换「Pixiv 小说 / cool18 书屋」来源，实时校验粘贴链接并提示跨站误贴；Pixiv 展示 Cookie 状态与按最近抓取倒序排列的「已抓系列」卡片（清晰标注「待续传」「含受限」「含 R-18 / 可补 R-18」「需登录 / 可补登录章」并提供一键续传与直达目录）；底部任务栏实时展示状态圆点、进度条、取消按钮、运行日志与最近 50 条抓取历史 |

---

## 文本校对与整理

### 四维校对与精确导航

- **诚实的状态反馈**：仅当扫描完成且确认零问题时才显示通过标记；大文件后台扫描期间明确提示「扫描中」，分析异常提示「失败」，绝不以空诊断冒充通过。关闭自动检查（`novelToolkit.enabled: false`）后，仍可随时通过 `Alt+F8`/`Alt+F7` 或「检查全文」按需手动扫描。
- **空白检查与逐处跳转**：
  - 检出行首空白（区分半角空格、Tab、`UTF-8 BOM` 与全角/不间断空格；默认忽略纯空行）、汉字间多余空格及行尾空白；自动放行英文词间空格、中英文间空格与章节标题合法分隔空格。
  - `Alt+F8` / `Shift+Alt+F8` 按精确字符列区间逐处跳转并选中问题空白，总处数与面板计数完全一致。
- **标点短行与引号配对**：
  - **标点短行**（`Alt+F7` / `Shift+Alt+F7`）：标出非纯省略号、非独立场景分隔符（如 `——`/`⸻`/`＊`/`※`/`◇`/`◾︎`/`✿`）、非纯零宽空白且长度不超过 `shortLineMaxChars`（默认 `2`）的孤立标点行，放行假名、全角英数与长分隔线。
  - **引号配对**：按左→右顺序检查行内 `「」`、`『』`、`“”`、`‘’` 的开合匹配，可检出闭前开后错序引号，并自动豁免 `don’t`、`James’`、`doin’` 等常见英文撇号。

### 排版整理与章节处理

- **合并段内换行**：结合行首缩进、句末标点与对话开引号判断自然段落边界；开启 `smartParagraphs` 时，即使源文件几乎每行都有缩进也能正确合并段内硬折行，同时自动拆开行内连续多空格与句末标点后的行内 Tab 接缝，并保留章节标题与分隔线边界。
- **缩进与空行整理**：支持一键去除全文件行首缩进、消除全部空白行、将章节名前空行统一为恰好一个（首章除外），以及按 `indentString`（默认两个全角空格）批量添加或规范化已有缩进（可选跳过章节名）。
- **章节识别、核查与号转汉字**：
  - 内置规则兼容 `【书名】`/`《书名》` 与单元前缀、`第X章/节/卷/巻/回/部/集/话/幕/篇`（含繁体 `節/話`、日文 `巻`、`廿/卅/卌`、`兩/萬/億` 与财务大写数字 `壹贰叁…`）、无「第」字数字话章（如 `207話`、`一百一十一章`）、多章范围头（如 `第1~5章`，含细粒度单章时自动归分卷）、汉字大章套阿拉伯细章与大章套细话/节自动分卷、`卷N`、同行卷+章（含 `第一卷・第N章`、`第一卷·卷名·第N章`、`第一卷《卷名》｜第N章`、`第一卷之一`、`第六卷 1.1`、`第一部第N章`）与独立 `第X部` 自动分卷、自动过滤整行括号包裹（含 `了`/`終`/`END`）、无括号破折号收尾/同号章尾与篇尾独立完结落款、`前言/序章/楔子/前篇/前編/间章/闲话/外传/外伝/尾声/番外/番外編/終章/最終話/最終回/终幕/後記/尾聲/プロローグ/あとがき/前書き/後書き`、`Chapter/Episode/EP./Ch./Part/Act/Vol./Volume N/Prologue/Epilogue`、破折号/冒号长标题与行尾单句号/句号加短序号独立标题兜底；配置合法 `novelToolkit.chapterPattern` 后严格按自定义正则匹配。
  - **缺章、重复与乱序检查**：按分卷检查编号跳号、重复与倒序乱序，提醒首章非第 1 章及跨卷衔接缺口，并支持列表一键跳转定位。
  - **章节号转汉字**：仅转换已识别章节行头部的阿拉伯/全角数字，支持同行卷+章双前缀一次转完，不触碰正文与标题内无关数字。

### 文字转换与大文件性能

- **繁体转简体**：采用「确定性纯繁字形表 + 原生词界与句法语境判定」两阶段架构，结合全文繁简基调精准分流 `著/乾/瞭/祇/徵/於/藉/覆/沈/麽/甦/昇/麴` 及 `鍊→链/炼`、`畫→划/画` 等一繁多简字，有效保护人名、专名与合法简体正字。提供 **语境智能 / 严格纯繁** 两档模式，支持打开 VS Code 左右 Diff 对比预览确认后再应用，并输出分类转换与共用字保留清单。
- **省略号整改**：合并连续点类字符（`≥ 4` 点 → `……`，`2~3` 点 → `…`），保留小数点与 `哈利·波特`、`3·15` 等正常间隔号；孤立点号单列提示并支持一键定位到行列。
- **直角引号与全角半角**：一键将 `「」→“”`、`『』→‘’` 并统计嵌套数；全角转半角提供「仅全角英数（保留中文标点）」与「全部全角字符」两档，均保留全角空格 `　` 与汉字/假名。
- **大文档后台处理**：超过 `8,000` 行或 `300 KB` 的文稿自动在后台线程执行扫描、目录解析、缺章检查、合并换行与繁简转换，不阻塞编辑体验；少量行修改自动采用局部替换缩短写回耗时。

---

## 小说抓取与归档

「抓取」页集成 **Pixiv 小说** 与 **cool18 书屋**，共享单任务互斥队列、底部实时进度条、随时取消、统一运行日志与最近 50 条本地时区抓取历史（支持一键清空历史）。

### Pixiv 小说

支持单篇、系列、作者主页（含 `/n/<id>`、`/u/<id>` 短链及 `show.php`、`member.php` 等旧式链接），支持多行混合粘贴按序批量抓取；**裸数字 ID（兼容全角数字）可每行填一条**：

| 入口 | 裸数字含义 |
| --- | --- |
| **开始抓取** / `novelToolkit.pixivGrab` | 单篇小说 ID（可多行） |
| **作者全量…** / `novelToolkit.pixivGrabUser` | 作者（用户）ID（可多行） |

- **ID 隔离目录结构**（默认 `~/Novels/pixiv`，UTF-8 + CRLF 输出）：

```text
~/Novels/pixiv/
├── pixiv-manifest.json               # 相对路径进度清单（兼容旧版目录）
└── 作者名 [作者ID]/
    ├── 单篇标题 [作品ID].txt
    └── 系列标题 [系列ID]/
        ├── 001 第一章 标题.txt       # 首行规范为可识别章节行（不与正文重复双写）
        ├── _合并.txt                 # 整本合集（缺章按原因留清晰占位，续传自动更新）
        └── 系列标题（链接）.txt      # 可选原始链接注记（及可选 .meta.json 元数据）
```

- **续传、重排与增量更新**：
  - 重新抓取系列时自动跳过已有正常正文，补抓缺失文件或空壳文件；作者插章或调序后安全两阶段重排本地章节与 `_合并.txt`；支持完整还原官方注音、傍点、粗斜体、插图页码、内嵌图链接与页内跳转标记。
  - 智能区分好P友/非公开受限章、R-18 隐藏章与登录限定章：在全年龄与 R-18/登录限定混排系列中，无 Cookie 时自动跳过或精准占位并抓完全部公开章；配置 Cookie 后，面板系列卡片自动转为「可补 R-18 / 可补登录章」提醒一键补齐。
  - 「检查更新」可检出章数增长、同章数替换更新、本地文件缺失与未完成续传；单篇抓取若发现所属未抓系列，会在任务结束后异步询问是否顺手抓全系列。
- **安全强制重抓**：勾选「强制重抓」后，先成功下载新正文再将旧文件备份为 `.bak` 替换，失败或取消时保留原文，绝不误删系列目录。
- **Cookie 管理**：通过「管理 Cookie」将 `PHPSESSID` 或整段 Cookie 安全存入 VS Code 私密存储（输入 `CLEAR` 可清除）；抓取需登录或 R-18 作品时需保证有效登录 Cookie 且账号已开启 R-18 显示设置。

### cool18 书屋

支持粘贴帖子链接或 ID（每行一条，亦兼容单行多链接与多板块 `bbsX` 路径）、站内关键词搜索多选抓取，以及抓取当前文件或选区中的链接。

- **爬全本与列表批量**：
  - 单条链接默认启用「爬全本」，从首帖出发自动跟随帖内章节链（含纯文本裸 URL）与楼下跟帖续更树（过滤点赞/打赏通知、空回复与无关讨论）；多条输入默认按列表顺序抓取。
  - 内置跨书防护：自动拦截帖内旧文/推荐链接、借楼回复反查到的无关主帖及同楼主跟帖中无关独立作品，防止多本小说混入同一合集。
  - 站内搜索默认优先仅搜主帖并自动翻抓合并去重（主帖无命中时自动回退全帖范围），排除页头精华热帖干扰，支持多选抓取。
- **三级排序、去重与缺章提示**：
  - 按 **卷号 → 章号 → 上/中/下部序** 排序，兼容中文章节号（含财务大写数字）、圆括号序号/区间（含 `0` 起始区间、开放区间 `15-`、`+番外` 与独立 `（上/中/下）`）、小数点卷章、复合部卷章、紧贴书名卷标与顿号多卷/上中下卷；前传与番外/后记/结局自动隔离排布，不与正文卷章冲突互吞；同章同部序保留正文更长的版本，并在结束后结合主帖正文分节准确报告缺章情况。
- **正文清理与安全归档**：
  - 输出至 `~/Novels/cool18/<首帖标题>/`（UTF-8 BOM + CRLF），多帖自动生成带完结/区间标记与作者名的合集文件；只新建不覆盖，补抓新章后自动递增另存为 ` (2).txt`。
  - 智能识别段落与元信息边界，支持全角缩进与半角缩进硬折行（含 `<br>\n` 折行）自动合并分段并避免块级标签粘连；保守清理站点广告行、贴主编辑尾注及站内金豆解锁提示（所有删除行记录到日志，遇金豆试读/全锁定帖会自动写入占位说明并在日志与通知中明确提示）；单页支持指数退避重试与失败重排队。

### 代理与网络安全

cool18 与 Pixiv 的默认 HTTP 代理均为 **`http://127.0.0.1:7897`**（支持 `host:port` 简写、IPv6 与 Basic 鉴权）。

> [!IMPORTANT]
> 在设置中将 `novelToolkit.cool18Proxy` 或 `novelToolkit.pixivProxy` 显式清空为空字符串 `""` 即可直连；仅当新设置项未显式配置时，才会回退读取旧插件命名空间配置或默认代理。底层网络层内置流式解压、响应体积熔断、连接与总耗时超时保护，以及重定向拦截本机回环、私网与链路本地地址的安全校验。

---

## 文件夹批量整理

运行 **批量整理文件夹** 可递归整理选定目录下的全部 `.txt` 文件（自动跳过 `.bak` 与符号链接，单任务运行，随时可取消）：

- **整理流水线**：依次执行 `合并段内换行 → 去除行首缩进 → 添加首行缩进`。文本有改动或原文件非 UTF-8 时，原子写盘为 UTF-8 + CRLF（保留原有 BOM，不为无 BOM 文件额外注入 BOM）。
- **安全护栏**：运行前检测目标目录内已在编辑器打开且未保存的文档（支持先保存继续、跳过未保存或取消）；默认首次改写前保存 `原文件.txt.bak`（已有备份绝不覆盖）；大于 `512 KB` 的文件在后台线程处理并在写入前核对文件未发生外部变动。
- **自动编码识别**：内置支持 **UTF-8 / UTF-8 BOM / UTF-16 LE & BE / GB18030（兼容 GBK/GB2312）/ Big5** 解码；若检出损坏字符或 `NUL`，则跳过并保留原文件供人工复核。
- **边界说明**：插件不修改 VS Code 全局/工作区编码设置，也不提供独立的转码命令或启动编码引导。

---

## 参考速查

<details>
<summary><strong>⌨️ 快捷键与全部 37 个命令速查</strong></summary>

<br />

#### 快捷键

| 快捷键 | 功能 | 生效条件 |
| --- | --- | --- |
| `Alt+F7` / `Shift+Alt+F7` | 跳到下一处 / 上一处标点短行 | `editorTextFocus` |
| `Alt+F8` / `Shift+Alt+F8` | 跳到下一处 / 上一处空白问题（行首 + 正文空格） | `editorTextFocus` |
| `Alt+F9` / `Shift+Alt+F9` | 跳到下一章 / 上一章（含卷名行） | `editorTextFocus` |
| `Alt+F10` | 打开小说工具箱面板 | `editorTextFocus` |
| `Alt+F11` | 打开小说工具箱面板 | 全局 |

#### 全部命令（37）

| 分类 | 命令 ID | 说明 |
| --- | --- | --- |
| **工作台** | `novelToolkit.panel` | 打开工具面板（功能按钮 + 章节列表） |
| **检查与跳转** | `novelToolkit.check` | 检查当前文件（空白、短行、引号） |
| | `novelToolkit.nextProblem` / `prevProblem` | 跳到下一处 / 上一处空白问题 |
| | `novelToolkit.nextShort` / `prevShort` | 跳到下一处 / 上一处标点短行 |
| | `novelToolkit.nextQuote` / `prevQuote` | 跳到下一处 / 上一处引号配对问题 |
| | `novelToolkit.nextChapter` / `prevChapter` | 跳到下一章 / 上一章 |
| | `novelToolkit.chapterList` | 章节列表（点击跳转） |
| **段落整理** | `novelToolkit.merge` | 合并段落内换行（当前文件） |
| | `novelToolkit.dedent` | 去除所有行首缩进（当前文件） |
| | `novelToolkit.indent` | 批量添加首行缩进（当前文件） |
| | `novelToolkit.removeBlankLines` | 消除空白行（当前文件） |
| | `novelToolkit.blankBeforeChapters` | 章节名前插入空行（首个章节除外） |
| **文字与章节** | `novelToolkit.t2sFile` | 繁体转简体（语境智能/严格纯繁，支持 Diff 预览） |
| | `novelToolkit.normalizeEllipsis` | 省略号整改（当前文件） |
| | `novelToolkit.replaceCornerQuotes` | 直角引号换弯引号（「」→ “”）（当前文件） |
| | `novelToolkit.fullwidthToHalfwidth` | 全角字符转半角（双模式）（当前文件） |
| | `novelToolkit.unifyChapterNumbers` | 章节号统一（阿拉伯数字 → 汉字） |
| | `novelToolkit.checkChapters` | 章节缺失检查（当前文件） |
| **文件与批量** | `novelToolkit.renameFile` | 重命名当前文件 |
| | `novelToolkit.batchProcess` | 批量整理文件夹（合并换行→贴左→缩进） |
| **cool18 抓取** | `novelToolkit.cool18Search` | cool18 搜索（输入关键词，结果可多选抓取） |
| | `novelToolkit.cool18Grab` | cool18 抓取（粘贴链接/ID，单链接自动爬全本） |
| | `novelToolkit.cool18GrabFile` | cool18 抓取本文件全部链接 |
| | `novelToolkit.cool18OpenOutput` | cool18 打开输出目录 |
| **Pixiv 抓取** | `novelToolkit.pixivGrab` | Pixiv 抓取链接（单篇/系列/作者） |
| | `novelToolkit.pixivGrabFile` | Pixiv 抓取本文件全部链接 |
| | `novelToolkit.pixivGrabUser` | Pixiv 抓取作者全部小说 |
| | `novelToolkit.pixivUpdate` | Pixiv 增量更新已抓系列 |
| | `novelToolkit.pixivSetCookie` | Pixiv 设置/更新或清除（`CLEAR`）Cookie |
| | `novelToolkit.pixivOpenOutput` | Pixiv 打开输出目录 |
| **任务管理** | `novelToolkit.scrapeCancel` | 取消当前抓取任务 |
| | `novelToolkit.showScrapeLog` | 显示抓取运行日志 |
| | `novelToolkit.showHistory` | 查看抓取历史（最近 50 条） |

</details>

<details>
<summary><strong>⚙️ 全部 32 项设置参数参考表（前缀 <code>novelToolkit.</code>）</strong></summary>

<br />

| 设置项 | 默认值 / 范围 | 说明 |
| --- | --- | --- |
| `enabled` | `true` | 自动检查行首空白、正文空格及已启用的标点短行与引号问题 |
| `ignoreBlankLines` | `true` | 贴左检查忽略只有空白字符的空行 |
| `excludedLanguages` | `[]` | 不检查的语言 ID 列表，例如 `["python", "yaml"]` |
| `silenceAfterSave` | `true` | 保存后清空警告并停止自动检查，直到手动按 `Alt+F8` 或运行检查命令 |
| `shortLineCheck` | `true` | 检查疑似合并残留的标点短行（如单独成行的句号） |
| `shortLineMaxChars` | `2`（`≥ 1`） | 标点短行判定的最大字符数；更长的符号行视为分隔线不报 |
| `quotePairCheck` | `true` | 检查引号配对（`「」『』“”‘’` 在行内开合匹配） |
| `indentStartsParagraph` | `true` | 合并换行时把行首缩进视为新段落开头；关闭后不使用缩进分段 |
| `smartParagraphs` | `true` | 当源文件几乎每行都有缩进时，改用句末标点/对话引号判断段落起点 |
| `keepBlankLines` | `true` | 合并换行时保留段落之间的空行；`false` 则删除空行 |
| `indentString` | `"　　"` | 批量添加首行缩进使用的前缀（默认两个全角空格） |
| `indentSkipChapterTitles` | `false` | 批量缩进时跳过章节名行（保持章节名贴左） |
| `indentNormalizeExisting` | `true` | 批量缩进时把不一致的已有缩进统一为设定的缩进字符串 |
| `chapterPattern` | `""` | 自定义章节名识别正则；留空使用内置识别，填写合法正则时严格按其匹配 |
| `batchBackup` | `true` | 批量整理首次改写前备份原文件为 `.bak`（已有备份不覆盖） |
| `cool18OutputRoot` | `""` | cool18 输出根目录，留空默认 `~/Novels/cool18`（回退 `cool18Novel.outputRoot`） |
| `cool18Proxy` | `"http://127.0.0.1:7897"` | cool18 HTTP 代理；显式设 `""` 直连，未显式设置时回退旧配置或默认代理 |
| `cool18Delay` | `1`（`≥ 0`） | cool18 相邻请求间隔秒数（实际 ±20% 抖动；`0` 表示不额外等待） |
| `cool18MaxPages` | `300`（`≥ 1`） | cool18 自动爬全本帖子访问上限（含重复帖与失败重排队） |
| `cool18MaxRetries` | `4`（`1–10`） | cool18 单页最大尝试次数（指数退避；自动遍历失败页还会重排队 2 轮） |
| `scrapeCleanAds` | `true` | 抓取时保守清理明确的站点广告/签名行并将删除内容写入抓取日志 |
| `pixivOutputRoot` | `""` | Pixiv 输出根目录，留空默认 `~/Novels/pixiv`（回退 `pixivNovel.outputRoot`） |
| `pixivCookie` | `""` | 明文 `PHPSESSID` 或 Cookie 兜底（推荐通过「设置/更新 Cookie」存至私密存储） |
| `pixivProxy` | `"http://127.0.0.1:7897"` | Pixiv HTTP 代理；显式设 `""` 直连，未显式设置时回退旧配置或默认代理 |
| `pixivIntervalMs` | `1200`（`≥ 200`） | Pixiv 相邻请求起步间隔毫秒数（±30% 抖动） |
| `pixivConcurrency` | `1`（`1–3`） | Pixiv 请求层并发上限（当前目标与章节下载依次串行执行） |
| `pixivMaxRetries` | `3`（`0–10`） | Pixiv 网络错误/限速的最大重试次数 |
| `pixivPageSeparator` | `""` | Pixiv `[newpage]` 处插入的分隔线（留空只留空行） |
| `pixivRubyKeep` | `false` | Pixiv 注音标记 `[[rb:本字>注音]]` 是否保留注音括号 |
| `pixivSaveUrlNote` | `true` | Pixiv 每本/每系列写一个只含原始链接的 `（链接）.txt` |
| `pixivSaveMeta` | `false` | Pixiv 额外写 `.meta.json` 元数据旁车（正文 txt 内不写头部） |
| `pixivRawCache` | `false` | 保存 Pixiv ajax 原始 JSON 到插件存储区供日后离线重解析 |

</details>

---

## 开发者指南

开发环境要求 **VS Code 1.70+** 与 **Node.js**。完整版本演变见 [CHANGELOG.md](CHANGELOG.md)。

| 命令 | 说明 |
| --- | --- |
| `npm test` | 执行 `node test/run-all.js`，运行语法、核心引擎、离线抓取、面板、批量、命令与全部回归测试 |
| `node test/wiring-audit.js` | 审计命令注册、`package.json` 声明、快捷键、全源码设置读取与面板消息白名单一致性 |
| `npm run update` | 打包本地 VSIX、强制安装到本机 VS Code、核对版本并清理临时产物 |
| `node scripts/gen-zh-data.js` | 从 OpenCC 原始单字字典重新生成确定性纯繁字形表 `src/engine/zh-convert-data.js` |

> 离线抓取测试使用本地 fixtures 与模拟 HTTP/Fetcher 响应验证解析、排序、续传与边界护栏，不代表对外部站点当前线上可达性的保证。

```text
novel-toolkit/
├── extension.js                  # 扩展入口：装配服务、注册 37 个命令与编辑器事件
├── package.json                  # 扩展清单：命令、快捷键、配置 Schema 声明
├── src/
│   ├── core/                     # 共享编辑器操作（文档判定、行读取、稀疏替换、精确跳转）
│   ├── commands/                 # 命令层（navigation / organize / files / batch / scrape）
│   ├── engine/                   # 纯 JS 引擎（transforms / chapters / encoding / zh-convert / worker / cool18 / pixiv）
│   ├── service/                  # 服务层（Checker 诊断、ScrapeManager 调度、BatchProcessor 批处理）
│   └── ui/                       # 朱墨工作台 Webview（HTML 模板、前端交互、宿主控制器、消息白名单）
├── scripts/                      # OpenCC 字表生成脚本与本机一键打包安装脚本
└── test/                         # 测试套件、多站 HTML/JSON fixtures 与接线完整性审计脚本
```

---

<div align="center">
  基于 <a href="LICENSE">CC BY-NC 4.0</a> 协议发布（署名-非商业性使用 4.0 国际） · 纯繁字形表基于 OpenCC（Apache-2.0）单字数据构建并由引擎语境层判定分化字
</div>
