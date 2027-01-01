# Changelog

## 0.20.24

- **cool18 抓取引擎重大修复与优化（基于 410 标题与多形态线上实测）**：
  - 修复 `bodyToText` 未将 PHP `nl2br` 生成的 `<br>\n` 及块级闭合标签后的单一换行折叠为单个换行哨兵的严重缺陷：此前大量含全角/半角缩进的 35~40 字硬折行帖因 `<br>\n` 被拆成双换行而误判为空行，导致整本硬折行合并失效、出现数十至上百处引号断行与标点短行，无缩进帖也会在单换行处凭空多出空行。实网验收 5 篇典型帖子后，标点短行与跨折行引号断行全部归零。
  - 增强跨书防护：`Cool18Core.scrape` 在从带明确括号书名的借楼回复帖（如 `《红楼一梦》第28卷` 借楼回复在无关主帖下）反查主帖（`isRootBacktrack`）时主动拦截异书主帖并阻断扩散，同时完整保留无书名子帖正常反查主帖能力。
  - 补充正文裸 URL 提取与金豆全锁定兜底：`extractThread` 支持提取正文中未被 `<a>` 包裹的纯文本 cool18/6park 章节裸 URL（同步沿用前文旧文书名跨书拦截）；全锁定金豆帖（剥离提示后无公开正文）标记 `locked: true` 并写出清晰锁定占位说明（不再落盘 0 字空壳），`ScrapeManager` 与朱墨工作台同步区分「全锁定无公开正文」与「试读部分」并以琥珀警示态高亮。
  - 完善搜索解析、标题编号与合作署名：`parsePageDataArray` 改用带字符串转义感知的括号深度状态机解析 `_PageData = [...]`（兼容 `const`/`let`/`var`/`window.` 且不被字符串内 `];` 截断）；`chapterKey` 圆括号单章兼容 `（17 完結最終章）` 等尾缀；`buildMergedName` 调整 `cleanAuthor` 顺序并拦截单字合作标（`翻:`/`译:`/`校:`），修复 `作:多人翻:译者` 误抽成 `多人翻` 的问题。
- **Pixiv 抓取引擎、Cookie 校验与网络传输层可靠性加固**：
  - 修复 `pixiv/api.js` `seriesAll` 翻页提前截断缺陷：当服务端因隐藏/删除章节导致某页返回不足 30 条但 `minOrder > 1` 且尚未拿满 `publishedContentCount` 时继续向更早页翻查，防止漏抓系列早期章节。
  - 增强 `pixiv/render.js` 与 `pixiv/index.js`：还原带全角 `＞` 分隔的 `[[jumpuri:...]]`/`[[rb:...]]`/`[[emphasismark:...]]` 及冒号后含空格的 `[pixivimage: ...]`/`[uploadedimage: ...]`/`[jump: ...]`；`dedupeChapterPayload` 对正文首行自带全角/半角缩进的重复标题自动去缩进贴左；`CHAPTER_MARK_RE` 同步补齐无「第」字高位汉字章、`最终回`/`终幕`/`闲话`/`前書き`/`後書き` 与 `Vol.`/`Volume`。
  - 修复 `pixiv/fetcher.js` `_parseBufferResponse` 兼容带 UTF-8 BOM 的 JSON 响应；`commands/scrape.js` `pixivSetCookie` 输入校验与 `extractCookie` 对齐，允许引号包裹或尾随分号的裸 `PHPSESSID`。
  - 加固公共传输层 `http.js`：为代理 `CONNECT` 隧道补齐 `response` 与 `close` 事件兜底，防止代理返回普通 HTTP 407/5xx 响应或提前断开时请求无响应挂死，其中 `HTTP 407` 标记为 `isConfigError` 避免无意义重试。
- **核心章节识别、空白校对与繁简转换引擎修复**：
  - `chapters.js` 与 `transforms.js` 同步补全 `最终回`/`最終回`、`终幕`/`終幕`、`闲话`/`閑話`、`前書き`/`後書き` 及英文 `Vol.`/`Volume N` 识别；`transforms.js` `findLineSpaceIssues` 自动豁免 cool18 合并分隔头（`=== 标题 (日期) ===`），消除合并稿自带的汉字间空格假警报。
  - `zh-convert.js` 基于近 9 万字真实繁体网文实测进一步收敛漏转：修复繁体 `乾著...` 因一阶段保留 `著` 未命中 `GAN_NEXT` 导致 `乾著嗓子`/`乾著高潮` 漏转，补齐 `乾乾的`/`乾性`/`又乾了……`/`喉咙好乾…`；`YU_PREP_PREV` 与固定短语补全 `发表於`/`缘起於`/`耿耿於怀`/`置我於死地`/`仅只於`；`ZHE_HE_VERB_PREV2` 补入 `综合`/`整合`/`符合` 等动词修复 `综合著`；`SHEN_STATE_BEFORE_RE` 兼容繁体 `[着著]` 与 `沈默的`/`沈默了很久`，修复 `抱著沈重的心情`/`他沈默的`/`听完沈默了很久`，同时全量零误伤保护 `两人合著《史论》`/`沈默说`/`沈思远`/`大乾`/`於先生`/`神祇`/`狼藉`/`翻云覆雨`。
- **扩充多站端到端测试样本与回归覆盖**：
  - 新增 3 份 cool18 fixtures（`c18-brnl-hardwrap.html`、`c18-bareurl-locked.html`、`c18-pagedata-tricky.html`）与 1 组 Pixiv 全角标记多语种系列 fixture（`series_fullwidth_marks_and_indent`），并补充短页防截断、借楼跨书拦截、代理 407/断连兜底、UTF-8 BOM JSON、Cookie 校验与面板金豆全锁定警告态回归测试，`test/site-samples.test.js` 扩充至 167 项断言（全量测试 1,825 项断言全部通过）。

## 0.20.23

- **cool18 抓取引擎修复与优化（基于全量线上实测）**：
  - 修复 `chapterKey` 中 `VOL_TOKEN_RE` 等正则混写汉字与阿拉伯数字字符类导致 `(卷二30）` / `(卷一15）` 连写标题被一口吞掉并解析失败（归入 `1e9` 末尾）的严重缺陷（将纯阿拉伯与纯中文数字分离为互斥分支）；同时在无「第X章」回退分支隔离 `【书名】`/`《书名》` 内部数字，杜绝 `【1999-2000往事】（下）`、`【重生(1)记忆】完结` 误把书名内年份或编号当章号。
  - 修复 `bodyToText` 未兼容 HTML `&nbsp;`（`\u00a0`）半角缩进硬折行帖的缺陷，并自动清除手机富文本粘贴残留的对象替换字符 `￼`（`U+FFFC`），同步补全全角/半角硬折行保护中的繁/英文章节头正则。
  - 完善 `extractThread`、`extractExplicitBookTitle` 与 `buildMergedName`：删帖/权限受限提示页直接标为 `noRetry` 给出精准提示不再重排队白等；泛指锚文本（如 `旧文《沧海旧梦》：<a ...>点击这里</a>`，兼容书名后紧接冒号/破折号）提前入队前拦截跨书链接；支持行首中文方括号书名 `[青冥归途]`；分部/分卷完结（如 `(107 第1 部完)`、`（第一卷完）`）不再误判全书 `【完】`；`NON_AUTHOR_TAIL_RE` 补充拦截「本章无绿」等章节提示语（保护「绿色系」「潜绿」等真实笔名）；支持英文双词裸尾作者名（如 `Orusis Archives`）并清理无括号标题尾部裸 `短篇`/`原创`；合并分隔头去掉冗余双空格与空日期括号；`findGaps` 章号范围护栏提升至 `10000` 兼容 2000+ 章超长连载。
- **Pixiv 抓取引擎、面板状态与传输层可靠性修复（基于多语种线上实测）**：
  - 修复 `renderContent` 遇到作者手误在 `[[jumpuri:...]]` 标签内多写 `]` 或含方括号导致整个跳转标记源码泄露并误报未知标记的缺陷；当链接标签末尾已含同 URL 时不再重复拼接双份 URL；空 `[b:]`/`[i:]` 干净剥除不再报未知标记，顶行 `[newpage]` 不再注入多余前导空行。
  - 修复 `dedupeChapterPayload` 三项实测重复标题残留：支持第 1~9 章短章号首行（如网页标题 `第二章 风起云涌` + 正文首行 `第二章`）精准消重（同时防止误删 `第一章正文` 单行正文）；`looseKey` 补充忽略句末标点 `。！？!?…⋯` 消除末尾句号差异双写；支持正文首行系列书名 + 次行重复卷/章头联合消重（消除双卷头）。
  - 完善非 R-18 登录限定章节（`isLoginOnly`）处理：`downloadSeries` 标记结构化 `loginOnly`，`_合并.txt` 写出精准「登录限定章节，请设置有效 Cookie 后重跑补齐」占位而非误报「下载失败」，`checkUpdates` 在无 Cookie 时免重复空扫，`ScrapeManager.snapshot` 与工作台面板新增「需登录 / 可补登录章」微徽标并在任务结束后立即失效 `snapshotCache`；`CHAPTER_MARK_RE` 兼容无「第」字数字话章（如 `207話　『朧月の二人』`）。
  - 加固网络传输与通道自愈：`pixiv/fetcher.js` `getJson` 改为 `try/finally` 统一兜底，确保重试切直连后无论因限速/取消/非 JSON 异常退出均自动恢复代理通道；HTTP 200 返回非 JSON 文本给出明确解析错误提示；`extractCookie` 兼容尾随误粘分号的裸 `PHPSESSID` 并拒绝无 `=` 非法碎片；`http.js` 为代理 CONNECT 隧道 `socket` 提前绑定静默 `error` 监听防止异常销毁触发未捕获异常，并规范明文 HTTP 代理 `Host` 头去重。
- **核心章节识别、排版校对与繁简引擎修复**：
  - `chapters.js` 放宽带括号/分隔符特殊章节（如 39 字长 `【番外編】`）与 `looseChapterTail` 标题上限至 48 字；支持书名带句号后紧跟短序号的独立章节行（如 `…である。2` / `…である。10・完`）；支持无「第」字阿拉伯/高位中文数字章节（如 `207話　『朧月の二人』`、`一百一十一章 通缉`），同步更新 `chapterNumber` 与 `transforms.js` 正文空格豁免。
  - `transforms.js` `DECOR_DIVIDER_RE` 补入 `▪▫◼◻◾◽♡♥♪♫♣♠♦` 与变体选择符 `\uFE0E\uFE0F`，消除日轻常见场景分隔符 `◾︎` 标点短行误报。
  - `zh-convert.js` 修复 `YU_SURNAME_FOLLOW_RE` 放在 `YU_PREP_PREV` 之前且单字尊称未检查词界导致 `至於公會`/`對於公司`/`關於家庭`/`對於老師` 等高频词批量漏转 `于` 的重大缺陷；补全 `乾而`/`乾得`（排除 `大乾得到`）、`乾衣区`/`乾披肩` 与 `快点乾`/`都能乾` 语境收敛，持续严格保护 `大乾`/`於先生`/`樊於期`/`神祇`/`覆盖`。
- **大幅扩充多站端到端测试样本**：
  - 新增 4 份 cool18 fixtures（`c18-nbsp-wrap.html`、`c18-multivol-partend.html`、`c18-pagedata-search.html`、`c18-ending-tree.json`）与 2 组 Pixiv 多形态系列 fixtures（`series_jp_special`、`series_cn_dedupe_and_marks`），`test/site-samples.test.js` 由 62 项断言扩充至 124 项断言，同步补充 `panel.test.js` 与 `panel-host.test.js` 面板徽标及快照缓存回归测试。

## 0.20.22

- **cool18 抓取引擎修复与优化（基于多形态实测）**：
  - 修复 `bodyToText` 在全角缩进无 `<p>` 帖中将顶格独立章节标题行与场景分隔线误吞入前一段末尾的缺陷（同时保护带全角缩进及含逗号的长硬折行）。
  - 修复 `threadHead` 单帖元信息行使用 4 个半角空格分隔 `时间:` 导致抓取落盘后第 2 行自带「正文汉字之间有空格」假警报的问题（改为全角间隔）。
  - 修复 `chapterKey` 在 `（续写第一卷 41）` 等括号内带续写前缀时被裸数字兜底的作者清理规则误吞章号的缺陷，并让圆括号单章兼容 `续写`/`续`/`补` 前缀。
  - 修复 `extractBookCore` 漏剥单字完结括号（如 `（6完）`）的缺陷，并与 `buildMergedName` 同步兼容精华区前导 `. *...*` 活动前缀。
- **Pixiv 抓取引擎与网络传输层可靠性修复**：
  - 修复 `dedupeChapterPayload` 在正文首两行拆分「书名+卷/部头」与「章名」时被单行前缀规则抢先短路导致次行重复章名残留的缺陷；强化 `HEAD_VOL_PREFIX_RE` 支持 `第一部《命運女神》第三章` 零空格直连与 `第一部：《命運執刑者》` 冒号分隔；`looseKey` 补充忽略 `〈〉` 并支持去卷前缀互为精简/扩展前缀（覆盖长副标题与正文附英文副标题）精准消重；`CHAPTER_MARK_RE` 兼容括号内单元前缀（如 `《书名》（单元一 第一章:...）`）。
  - 修复 `pixiv/fetcher.js` `getJson` 在配置代理遇临时网络故障翻直连同样失败后，将 `_useProxy` 永久锁死在不可达直连导致后续章节连续失败的缺陷（重试均失败退出前自动恢复代理通道）；`extractCookie` 同步兼容成对单/双引号包裹的裸 `PHPSESSID`。
  - 增强共享传输层 `http.js` 实时取消能力：`requestHttpBuffer` 新增实时 `AbortSignal` 监听，在连接建立、等待响应头或读取响应流任意阶段取消时立即销毁底层请求、响应流与代理隧道并解绑监听零泄漏。
- **核心章节识别、排版校对与繁简引擎修复**：
  - `chapters.js` 新增自动识别「汉字大章紧邻阿拉伯细章（如 `第一章：…` 后紧接 `第1章 …`）」的大章套细章结构（至少 2 组且严格递增），将外层大章升级为分卷节点消除重复与乱序误报；支持 `第六卷 1.1 …` 小数节号归类为章节而非吸顶卷头；支持括号内 `单元一` 前缀；新增 `isTrailingClosingChapter` 过滤篇尾独立完结落款（如 `第一章·新生（Rebirth）` 紧随 `—— 完 ——` 且后无长正文）。
  - `transforms.js` 的 `splitInlineBreaks` 支持拆分句末标点后紧跟行内 Tab 的段落接缝（不误伤无句读普通表格/对齐 Tab）；同步豁免 `单元一` 前缀合法分隔空格。
  - `zh-convert.js` 修复 `QIAN_NEXT` 含 `'后'` 导致繁体动补 `X乾後`（`舔乾後`/`擦乾後`/`吹乾後`/`晾乾後` 等在一阶段转 `後→后` 后撞中规则）漏转 `干` 的缺陷；`YU_PREP_PREV` 补入 `座当惊近同`（修复 `落座於`/`相当於`/`震惊於`/`趋近於`/`等同於`）；`SHEN_STATE_BEFORE_RE` 补入 `而/却/且/更/愈/越/又/仍/亦/颇/甚/极/微/略/稍`（修复 `提琴而沈重`），持续零误伤保护专名与合法简体。
- **测试基础设施修复与多站样本扩充**：
  - 修复 `test/audit-regression.test.js` 第 22.9 节因假事件源配合 `unref()` 定时器导致 Node 事件循环提前以退出码 `0` 静默退出的严重测试盲区（此前第 23~26 节未实际执行），同步修正 23.2 与 26.4 断言错误并增设 `beforeExit` 未完成守卫；`test/run-all.js` 强化所有测试套件的完成汇总标记校验，杜绝静默提前退出冒充通过。
  - 新增多站端到端专项测试套件 `test/site-samples.test.js`（62 项断言）与 8 份多形态本地 fixtures，系统覆盖 cool18（半角硬折行、金豆付费墙、大章套细章多卷、跟帖树跨书隔离、站内搜索翻页、Big5 编码）、Pixiv（繁体多部富标记、双行拆头消重、全年龄/R-18/好P友混排续传）及传输层取消与代理自愈场景。

## 0.20.21

- **cool18 抓取引擎修复与优化（基于线上实测）**：
  - 修复半角空格段首缩进（2~4 半角空格）搭配论坛定长硬折行帖未被识别导致整本出现数百处引号断行与标点短行的缺陷（实测《新婚妻子同人-员工福利》修复后标点短行由 17 处归零、引号断行由 401 处降至 21 处原文笔误）：`bodyToText` 新增保守的 `hasAsciiIndentHardWraps` 检测，自动按空行、段首半角缩进、独立章节头与分隔线分段并合并顶格硬换行，同时严格保护短诗歌与元信息不误合并。
  - 修复标题与署名解析多处实测缺陷：全面兼容字间带空格的作者标签（如 `作 者：修道`、`翻 译：…`，不再回退搬运工）；收紧 `cleanAuthor` 协作者尾缀截断规则，保护含「作家/作者」的正常笔名（如 `作者：小作家` 不再截断成 `小`）；`extractExplicitBookTitle` 与 `buildMergedName` 以章号/区间/破折号为界优先取主标题区 `【】`/`《》`，防止后半段作者括号覆盖真实书名（如 `【顽石录】第二十八章 ... - 【神秘书生】`）；无括号书名剥除紧贴区间后收拢括号前冗余空格并清理尾部短英文标签（如 `「NTL」「NTR」`）。
  - 完善多卷混排、分部结局、IF 篇与系统通知过滤：`findGaps` 在含默认正文 `vol=0` 与第二卷番外混排时不再误报「第 1 卷整卷缺失」，`buildMergedName` 优先按非番外主卷算章号避免错拼跨卷区间（如 `【14-102】`）；支持 `（30终 上/下）`、`】下完`、`（番外：… 上、中）` 部序与完结判定；将 `（IF篇 1-2）` 隔离至番外虚拟卷；独立大结局在尾部虚拟卷中稳排无编号番外之前；扩展拦截 `(^-^)` 前缀金豆幸运红包与小黄人赠送通知，裸数字兜底严禁提取字母/下划线/小数粘连数字（如 `flz3721`/`u71oz`），从红包通知子帖反查主帖后自动剔除空正文系统通知帖；同步兼容 `6park.com/bbsX/` 板块路径。
- **Pixiv 抓取引擎与增量更新修复（基于线上实测）**：
  - `CHAPTER_MARK_RE` 新增支持多章合集范围头（如 `第1~5章`、`第6~10章`）与省略号后置边界（如 `前言…`），不再将范围章错拼成 `第N话 第1~5章` 引发合集乱序与重复误报。
  - 全面增强 `dedupeChapterPayload` 首行标题去重：归一化阿拉伯/中文数字、繁简单位与范围章号，支持跨数字格式（`第2章 焚殿` vs 正文 `第二章 焚殿`）、纯书名前缀（`【书名】第3章` vs 正文 `第三章`）及无章号标题（`雨夜邂逅` → `第1话 雨夜邂逅`）正文首行重复标题精准消重。
  - 修复首次抓取空章节系列时仍创建空系列目录、空链接文件与 `0` 章 `manifest` 脏记录的问题（若 `publishedContentCount > 0` 且未配置 Cookie 则输出 R-18/登录限定提示）；`writeMerged` 将路径校验纳入单章 `try/catch` 隔离，防止单条损坏路径中断整本 `_合并.txt` 生成；`ScrapeManager.pixivUpdate` 对仅删章/重排同步而 `saved === 0` 的系列提示「已同步」而非「新增 0 章」。
- **核心章节识别、校对与繁简引擎修复（基于线上真实网文实测）**：
  - `chapters.js` 新增支持无括号章尾完结落款过滤（如 Pixiv《星雨纪元》的 `第八十八章　完` 仅在紧随同号章时过滤，`第一章 全章完` 直接过滤，绝不误杀独立 `第28章 完`）；识别多章范围头（`第1~5章`）并在含细粒度单章文档中自动升级为 `volume` 分组节点且不占用主章号，消除《建文往事》类合集全部乱序与重复误报；`SPECIAL_CHAP_BOUNDED` 后置边界补充 `…⋯`。
  - `transforms.js` 同步豁免范围章号分隔空格，`isShortPunctLine` 豁免独立双破折号场景分隔符 `——`（继续严格拦截单破折号 `—`、句号与孤立引号残留）。
  - `zh-convert.js` 基于 31 万字真实繁体 Pixiv 样本进一步收敛剩余漏转：`ACTION_VERBS_BEFORE_ZHU` 补入 `说讲谈聊唱诉`（修复 `说著)`），`YU_PREP_PREV` 补入 `似囚陷堕埋葬封锁缚绑蒙`（修复 `类似於`/`囚於`/`蒙於`），持续零误伤保护 `乾清宫`/`於先生`/`樊於期`/`覆盖`/`狼藉`。

## 0.20.20

- **cool18 抓取引擎修复与优化（基于线上实测）**：
  - 修复跟帖树（`achildlist`）误将楼主低字数提问/闲聊回复（如 `tid=14657106` 742B 提问帖）抓取为续更正文，且在 `EXTRA_VOL`（番外/完结篇）主帖场景下因无编号子帖掉回普通卷 `0` 而反超主帖、抢占输出目录名与合并文件名的严重缺陷：`filterFollowupChapters` 拦截无书名无章号的提问与短闲聊回复，`Cool18Core.scrape` 让 `EXTRA_VOL` 主帖衍生的无编号跟帖保留在尾部虚拟卷，并支持无括号主帖以 `extractBookCore` 兜底 `rootBook` 强化跨书隔离。
  - 修复 `bodyToText` 未将 `<center>` 切分为段落边界导致 `贴主:...编辑` 尾注与 `<center><b>楼主设置：谢绝布衣用户参与回复交流</b></center>` 粘连成行而双双漏清的问题，`isAdLine` 同步新增清理站内「楼主/贴主设置：谢绝…回复交流」权限提示行。
  - 完善 `chapterKey`、`extractBookCore` 与 `buildMergedName`：新增三段小数点部卷章区间（如 `1.1.1-1.4.108`）与紧贴裸作者提取，补全 `翻译：`/`翻譯：` 署名识别（不再回退搬运工），无括号书名剥除含副标题的括号章节名（如 `（第八章 妈妈的檀香皂）`）及活动前缀后孤立左 `[`。
  - 优化 `ScrapeManager.searchCool18`：默认优先仅搜主帖保持列表清爽，若主帖搜索为空自动回退全帖范围重搜，避免漏掉续更子帖标题。
- **Pixiv 抓取引擎修复与优化（基于线上实测）**：
  - 修复 `renderContent` 跨行 `[i:...]` / `[b:...]` 剥离受限于 500 字上限导致长段引言/书信残留 `[i:` 与 `]` 源码泄露进正文的缺陷（上限放宽至 5000 字且仍不跨 `[newpage]`）；连续 `[uploadedimage:...]` / `[pixivimage:...]` 产出 URL 后紧贴另一插图或正文时自动换行分隔，避免多张插图 URL 与正文粘连成一行。
  - 修复 `downloadSeries` 在页面标题带卷前缀（如 `第一卷 如此生活三十年  第三章 南林一日`）而正文首行自带去卷前缀章名（如 `第三章 南林一日` / 含标点差异 `第十二章 好邻居，坏邻居`）时双写重复标题导致全书报重复章的 BUG（保留完整卷+章头并去除重复首行）。
  - 修复 `downloadSeries` 在远端异常返回空章节列表（`chapters.length === 0`）时清空既有 `manifest` 记录并覆写破坏已有 `_合并.txt` 的高危隐患。
  - `CHAPTER_MARK_RE` 补充支持 `最终话`/`最終話` 防重复拼 `第N话`；`writeMerged` 当系列名已以 `《` 开头（如 `《霧冠紀》…`、`《唐末再起：…》`）时不再叠写双书名号 `《《` 。
- **核心章节识别、校对与繁简引擎修复（基于线上真实网文实测）**：
  - 修复 `chapters.js` 将 4 类高频带卷章节标题（日文中点直连 `第一卷・第001章`、`【第一卷・第 1 章：…】`、双中点副标题 `第一卷·缘起·第1章`、书名号+竖线 `第一卷《霧都撿到一條龍》｜第一章`）全部错判为独立 `volume` 导致目录全成吸顶卷头且缺章检查返回 0 章的严重缺陷；同步更新 `chapterNumber`、`unifyChapterNumbers`、`transforms.js` 正文空格豁免并补充 `最终话`/`最終話`。
  - 修复 `transforms.js` `isShortPunctLine` 将独立成行的装饰性场景分隔符（如 `＊`/`※`/`◇`）误报为合并残留标点短行的问题（继续严格拦截句号、逗号、引号等残留标点）。
  - `zh-convert.js` 基于 13 万字真实繁体网文实测进一步收敛剩余漏转：`GAN_NEXT` 补入 `硬/掉/布`，`GAN_PREFIX_KIN` 补入 `乾地上/乾地面/乾衣服/乾毛巾`，`GAN_VERB_PREV` 补入 `舔`，`YU_PREP_PREV` 补入 `将/请/须/应/可/宜/勿/特/曾/已/亦/并/乃/遂/复/又/再/均/皆/俱/悉`，持续保护 `覆纸`/`大乾`/`於先生`。

## 0.20.19

- **cool18 抓取引擎修复与优化（基于线上实测）**：
  - 修复无编号主帖与纯 `（上）`/`（中）`/`（下）` 跟帖树排序倒置的严重缺陷（如 `突然觉醒读心` 线上实测中跟帖 `（下）` 反超主帖 `（上）` 排在首位并抢占输出目录名）：`chapterKey` 完整识别独立分部 `（上/中/下）`、`（下，完结）`、`】上 短篇 完结`、`（引子）`、`（同人前传：... 上）`、无号独立 `（前传）`/`（完结篇）`、顿号多卷 `（第一、二、三卷）` 与开放起始区间 `（15-）`；`Cool18Core.scrape` 将无编号真正主帖定位至第 0 卷起始，防止被跟帖树子帖（`sortChap = 1e8`）反超甩到末尾。
  - 修复 `findGaps` 对精华区搬运长篇（主帖标题标示全书范围如 `1-15`/`1-14`/`1-8`，正文用同书段头 `【书名】（1-2）` 或独立数字/冒号分节 `1`/`2`/`02：`/`04` 而非标准「第X章」）普遍误报缺章的问题，同时严格保持对纯目录帖与真缺章的准确检出。
  - 完善 `buildMergedName`：`NON_AUTHOR_TAIL_RE` 补充过滤 `完結合集`/`完结合集`/`完整版`/`合集`/`连载` 等避免误把「完結合集」当作作者名；纯卷主帖（如 `【寻秦记原稿】第1-2卷`）正文实含第 1 章时自动修正合集起始章为 `【1-23】`（不再误标 `【4-23】`）；新增 `by 作者名` 识别与清理，同步剥除无括号标题中空格分隔的 `作者 署名` 与裸尾作者末尾孤立点号。
  - 修复 `bodyToText` 居中多全角标题后紧跟无 `<p>` 换行长简介时仍粘连成行的边界，并将 `<hr>` 转为强段落边界防粘连。
- **Pixiv 抓取引擎修复与优化（基于线上实测）**：
  - 修复 `writeMerged` 在系列改名或复用旧版目录且遇下载失败/受限/R-18 跳过章节时，误调 `writer.chapterPath` 凭空在磁盘上创建新的空系列目录的 BUG。
  - 修复 `downloadSeries` 在远端移除已抓章节（`pruned > 0`）或原失败章清零且无新增章节时未及时重写 `_合并.txt` 的缺陷。
  - `CHAPTER_MARK_RE` 补充支持 `Act.N` / `Scene N` / `Stage N`（含小数章号如 `Act.11.5`），杜绝把 `Act.1`、`Act.11.5` 重复拼接成 `第N话 Act.11.5`；`renderContent` 的 `[uploadedimage:id-page]` 优先匹配复合键再回退基础 ID。
- **核心章节识别、校对与繁简引擎修复（基于线上真实网文实测）**：
  - 修复 `chapters.js` 将带副标题的同行卷+章（如 Pixiv《石角春秋》43 章 `第一卷·石角一期　第一章 白沙渡口`）全部错判成独立 `volume` 导致目录全成吸顶卷头且缺章检查失灵的严重缺陷；同步在 `unifyChapterNumbers` 与 `transforms.js` 正文空格豁免中支持卷副标题。
  - 修复 `chapters.js` 将整行单一括号包裹的章节结束落款（如 `【第二章 《跟隨者》 全章完】`、`（第一章〈最後的舞台〉 完）`、`【第一部 《命運女神》 完結】`、`（第三部《海因斯坦城的微笑》 全劇終）`）误判为新章节导致目录重复与乱序误报的 BUG（继续保留正常章节 `第28章（完结）`、`【第一章】`）。
  - 含细粒度章节的文档中，独立成行的 `第X部`（如 `第三部：《海因斯坦城的微笑》`）自动升级为分卷节点，消除按部重编第 1 章时的乱序/重复误报（纯 `第一部/第二部` 文档保持章节识别）；同步支持 `Act.N`（小数如 `Act.11.5` 不抢主章号）。
  - `zh-convert.js` 收敛真实繁体网文实测剩余漏转：`YU_PREP_PREV` 补入 `正/嵌/失/睡/卧/贴/漫/用/较/胜` 等动介前字，`ACTION_VERBS_BEFORE_ZHU` 补入 `视/认/察/观/测/审/验/辨/判` 修复 `监视著史昂`/`确认著文宣` 被 `著史`/`著文` 规则误拦截的问题，持续严格保护 `於先生`/`樊於期`/`著史`/`神祇`/`覆盖`/`狼藉`。

## 0.20.18

- **cool18 抓取引擎修复与优化（基于线上实测）**：
  - 修复 `0` 起始区间主帖（如精华长篇 `【退役勇者淫堕旅行】（0-20完结）`、`1.0-1.5`）在 `Cool18Core.scrape` 中因 `chapStart > 0` 判断被当成无编号帖（`sortChap = 1e9`）甩到全书大结局末尾且跳过 `findGaps` 的严重排序/缺章缺陷。
  - 修复复合部卷章标题（如 `【乳胶女神们的生活】（第一部第4卷113-119/120-123/124-127）`、`第一部（1-10）`）被 `第一部` 抢占 `chap = 1` 导致同部多帖被误判重复互相吞章的缺陷。
  - 修复结局/外传分部帖乱序与部序丢失（如从 `（be结局 上)` 反查全本时 `（be结局 下)` 倒序排在 `（be结局 上)` 前面、`（大结局上）` 丢部序且误判完结、`第一卷（外传 下）` 丢卷号与部序）：扩展尾部虚拟卷与部序识别（覆盖 `BE/HE/GE/大结局/终章` 与紧邻 `上/中/下`），保留带正卷号卷内外传的卷属并置该卷末尾，完结判定排除 `大结局上/be结局上` 并兼容混排括号 `（be结局 下)`。
  - 修复多种实测标题漏编号：`（15+番外）` 不再被 `18+` 去毒误删 `15` 且正文附番外不误归番外虚拟卷；圆括号中文数字扩展支持 `（前传一 ）`/`（前传二）`/`（番外二：种驴）`/`（十六 大结局）`；`（前传1-3）` 保持前传虚拟卷不被数字区间截断。
  - 完善 `buildMergedName` 与输出目录命名：全虚拟卷（纯前传/纯番外合集）回退使用真实章号区间；含前传帖的整本书优先选用正文主帖书名、作者与输出目录名；无括号标题清理带前缀括号区间与嵌套署名（如 `作者：GStar（原）改编者：...`、`前部作者：... 续写作者：...`）不再残留孤立括号；普通感叹/疑问句含「作者」不再误抽半句话当作者名。
  - 修复 `bodyToText` 居中多全角空格书名行（如 `　　　　【妖尘录】（1-12）`）误触发正文模式导致后续无缩进元信息（`作者：九落` / `字数：46094`）粘连成行的 BUG；`extractThread` 收紧日期提取防止吞入正文日期，并支持跨行回看裸 URL 前一行旧文书名提前拦截跨书链接。
- **Pixiv 抓取引擎与工作台优化（基于线上实测）**：
  - 修复 `renderContent` 中 `[b:[chapter:标题]]` / `[i:[chapter:标题]]` 双向嵌套因展开顺序导致外层 `[b:...]` 残留并误报未知标记的 BUG。
  - 扩充 `CHAPTER_MARK_RE` 对齐线上中/日/英真实标题（`前言`、`前传`/`后传`、`前編`/`中編`/`後編`/`上編`/`下編`/`外伝`/`あとがき`、日文 `巻`、`Prologue`/`Epilogue`/`Interlude`），杜绝重复拼 `第N话`；首行标题去重归一全半角空格差异防双写。
  - 修复 `writeMerged` 在下载失败章节已有列表标题时丢失真实章名只写 `第N话` 的缺陷；重跑已存在系列或作者全部跳过时仍定位到对应单目录，便于通知一键打开。
  - 朱墨工作台任务栏 `renderTask` 补充识别 cool18 金豆试读提醒文案（`金豆解锁` / `试读部分`），以琥珀警示态清晰提示。
- **核心文本与繁简引擎修复（基于真实网文实测）**：
  - `chapters.js` 与 `transforms.js` 同步修复真实 Pixiv/网文标题大面积漏识别与编号错乱：支持 `：:·—–` 紧贴章节号分隔的长标题（如 `第七回——闖入！猛鬼廢校！上！`）；安全兼容带行尾单句号 `。` 的独立/带标点章节标题（如 `第三回——初次的合作直播。`、`第51话 标题。`）；修复 `第一部《命運女神》第二章` 被 `第一部` 抢号导致缺章检查误报重复第 1 章的 BUG 并支持按部自动分卷；修复 `第一卷之一`~`之六` 被误判为独立卷标题（`volume`）的 BUG；同步支持 `前言`、`前編`/`中編`/`後編`/`外伝`/`あとがき`、日文 `巻` 与 `Prologue`/`Epilogue`/`Interlude`。
  - `zh-convert.js` 收敛真实繁体网文实测剩余 `乾` 漏转：补全 `很乾/太乾/真乾/好乾/略乾/稍乾/颇乾/微乾`、`榨乾/抽乾/吸乾/擦乾/晾乾` 等动补带宾语槽及 `乾了杯/乾了这杯/乾了一杯` 饮酒槽，持续严格保护 `大乾`/`乾坤` 与人名。

## 0.20.17

- **文档与发行说明整理（无运行逻辑变更）**：
  - 面向使用者全面重写中英文自述文件（`README.md` / `README.en.md`），以对称结构清晰呈现核心特性、快速上手、朱墨工作台、文本校对与整理、Pixiv/cool18 抓取归档、文件夹批量整理，以及折叠式快捷键、命令与设置速查表。
  - 统一整理并重写 GitHub 仓库全部历史发行版（`v0.16.3` ~ `v0.20.16`）的标题与中英双语发行说明，清理旧版本安装包附件，仅保留各版本发行说明并将安装包下载入口集中到最新版本。
  - **说明**：本版本仅包含文档与发行说明更新，不包含新的运行逻辑变更，运行逻辑沿用 `0.20.16`。

## 0.20.16

- **cool18 抓取引擎修复与优化（基于线上实测）**：
  - 修复 `bodyToText` 在半角缩进帖或元信息行尾含装饰性全角填充空格时误触发全角缩进模式的缺陷（如《西门采莲》等精华帖不再把元信息粘连成行）；同时将 `stripAdLines` 接入 `collapseBlankRuns` 消除清理尾部广告后残留的空行。
  - 新增站内金豆解锁付费墙识别与引导广告清理：`extractThread` 识别「设置本帖为：赠送…金豆礼物后刷新页面解锁」并标记 `paywalled`，`isAdLine` 自动清理金豆解锁提示与获取金豆引导行（同步兼容含空格用户名与繁体 `編輯` 尾注），`Cool18Core.scrape` 与 `ScrapeManager.cool18` 在日志和完成通知中明确告知试读帖数量。
  - 强化跟帖树（`achildlist`）跨书隔离与繁简兼容：`filterFollowupChapters` 在同楼主跟帖含明确异书括号（如作者在完结帖楼下顺手附带无关独立作品）时主动拦截，非同发帖人续更兼容繁简书名归一匹配，`Cool18Core` 抓取后同样对 `childTree` 来源执行跨书校验并阻断扩散。
  - 修复多卷长篇排序互吞与多种实测标题解析边界：
    - `chapterKey` 支持书名括号后紧贴卷号（如 `【仙母种情录】２（１０－１５）` 映射为卷 2）、小数点卷首 `.0` 与全角点 `．`（如 `1.0-2.57`）、`上卷`/`中卷`/`下卷` 卷序、（`35重写版`/`修订版` 等）括号尾缀，并跳过纯年份括号（如 `（2024）`）与裸数字年份防误拼区间；
    - 为带编号或部序的 `前传`（`PREQUEL_VOL`）与 `番外`/`外传`/`后记`（`EXTRA_VOL`）分配独立虚拟卷，彻底防止前传/番外与正文第 1/2/3 章编号撞车互吞，同时保留无数字番外的 `上`/`中`/`下` 部序，且 `findGaps` 自动忽略虚拟卷不误报整卷缺失。
  - 完善 `buildMergedName` 与 `extractBookCore`：括号章号后紧接冒号章节副标题（如 `阴蒂茎茎（11）：副标题`）不再把副标题误当作者名；支持无括号区间后的裸作者提取（如 `1-12zhyjd` / `1-10 绿色系`）；全小数点卷章帖子合集名保留完整卷点区间（如 `【66.3-66.7】` / `【1.1-2.11】`）。
- **Pixiv 抓取引擎与工作台优化（基于线上实测）**：
  - 修复系列章节正文首行已含 `[chapter:与标题相同]`（如 `第二十六章 值班室`）时落盘文件与 `_合并.txt` 重复双写两次章节标题的问题。
  - 修复非 R-18 登录限定空正文在 `emptyContentHint` 误附「R-18」文案并连带导致 `writeMerged`、`checkUpdates` 与面板快照误判为 R-18 缺章的缺陷（新增结构化 `r18Hidden` 标记并收敛正则判定）；无 Cookie 抓混排系列重跑且仅余相同不可操作缺章时免于重复重写 `_合并.txt`；面板已抓系列在用户配置 Cookie 后将原「含 R-18」徽标自动切换为琥珀「可补 R-18」以提醒续传补齐。
  - `pixiv/fetcher.js` 对 `302` 重定向到 `accounts.pixiv.net` 或 `/login` 归类为 `auth` 错误触发 Cookie 引导；`extractCookie` 与 `pixivSetCookie` 兼容带双/单引号包裹的 `PHPSESSID="..."`；`Api.userWorks` 对 `profile/all` 已正常返回空小说字段的无小说作者静默忽略已下线的 `novels/all` 404，不再输出误导性日志。
- **核心引擎与网络层修复**：
  - `chapters.js` 与 `transforms.js` 与 Pixiv 抓取输出全面对齐：内置章节识别、编号提取、号转汉字与正文空格豁免同步支持 `【书名】`/`《书名》` 括号前缀（带卷/章括号防误吃保护）、`前篇`/`中篇`/`后篇`/`间章`/`幕间`/`外传`（带后置边界防正文句误判）、`Ch. N`/`Part N` 与日文 `番外編`/`プロローグ`/`エピローグ`。
  - `zh-convert.js` 基于 7 万字真实繁体网文体检大幅收敛漏转：补充 `喘息著说`/`呻吟著说`/`哽咽著说`/`接著说`/`闹著说` 与 `迎合著`/`配合著` 动宾/口语槽（持续保护 `合著` 专名），补充 `乾物女`/`吹乾之后`/`快乾` 与 `擅於`，真实样本漏转率近乎归零。
  - `http.js` 在请求总耗时超时触发时同步销毁正在阻塞读取的响应流 `activeRes`，防止挂起响应泄漏连接句柄。

## 0.20.15

- **cool18 抓取引擎修复与优化（基于线上实测）**：
  - 修复 `chapterKey` 与 `cnNumeral` 四项实测排序/解析缺陷：
    - 优先识别圆括号单章数字（如 `【重生诡情2022重编全集 (卷一 虬龙出穴)】(1)`）并在裸数字兜底前剥除 `【...】`/`《...》` 书名内年份，杜绝把书名内年份 `2022` 错拼成 `1-2022` 区间触发缺章误报与合集命名错乱；
    - `cnNumeral` 与所有章节号正则全面支持财务大写数字（`壹贰貳叁參肆伍陆陸柒捌玖拾佰仟`），修复 `妻情如冰（五十叁）`、`妻心如刀 第叁十六章` 解析失败；
    - 区间分隔符兼容连续双破折号 `——`（修复 `（一百——一百零九）` / `（八十一——九十）` 落入无编号末尾堆积）；
    - 当标题同时出现 `第X集`/`第X部` 与 `第Y章/节/回/话` 且未声明卷号时（如 `第十一集 草露沾衣 第十三章`），映射为卷 X 章 Y 防止同一集多章互相覆盖去重。
  - 完善 `extractExplicitBookTitle`、`extractBookCore` 与 `buildMergedName`：`EXPLICIT_BOOK_IGNORE_RE` 补充过滤 `重贴/失效重贴/补档/求文/求书` 标签，修复 `【重贴】《黑丝蕾小说系列合集》` 把「重贴」错当书名的问题；`extractBookCore` 与 `buildMergedName` 同步剥除圆括号单章数字、中文数字区间及 `（全）`/`（全集）`/`（全本完整版）` 尾标，并将 `（全）`/`（全集）` 纳入完结判定。
  - 修复 `bodyToText` 残留版主编辑 `<font>` 拼写错误导致的孤立 `siz>` 属性碎片行。
  - 升级站内搜索：`Cool18Core.search` 支持分页抓取（检测到 `p=2` 分页链接时自动拉取第 2 页并按 `board:tid` 去重），`ScrapeManager.searchCool18` 启用 `firstOnly: true`（`&first=1`）默认仅搜主帖，避免结果被海量无关评论回复淹没。
- **Pixiv 抓取引擎与工作台优化（基于线上实测）**：
  - 修复 `renderContent` 对线上作者常见漏写尾部 `]` 的单边注音/傍点标记（如 `[[rb:また > ・・]`、`[[emphasismark:重点>﹅]`）还原时残留多余左括号 `[` 的 BUG。
  - 优化无 Cookie 抓取全年龄+R-18 混排系列体验：`downloadSeries` 在无 Cookie 且系列含公开可见章时直接预跳过 `maybeR18Hidden` 章节（零无效网络请求），`checkUpdates` 在无 Cookie 且仅余 R-18 隐藏章、无新章发布时不再反复重扫，`ScrapeManager.snapshot` 同步输出 `r18HiddenOnly` / `r18HiddenCount`，面板已抓系列卡片显示温和暖石「含 R-18」徽标并附 Cookie 补齐提示。
  - `CHAPTER_MARK_RE` 补充日文 `番外編` 及财务大写数字章节支持，杜绝为 `番外編　掲示板` 重复拼接 `第N话`。
  - `commands/scrape.js` `pixivGrabUser` 同步折叠全角裸数字作者 ID，与 `parseInput` 与说明文档保持一致。
- **核心文本引擎优化**：
  - `chapters.js` 与 `transforms.js` 同步支持财务大写数字章节识别、编号提取、缺章检查与正文空格豁免（如 `第壹章`、`第叁章`）。
  - `zh-convert.js` 补全 `乾乾癟癟`/`乾乾澀澀` 与 `不相乾`/`無乾係`/`何乾係` 语境转 `干`，持续保护 `乾坤` 等专名。

## 0.20.14

- **cool18 抓取引擎修复与优化（基于线上实测）**：
  - 新增**两级跨书串链防护**：`parse.js` 新增 `extractExplicitBookTitle` / `isRelatedBook`（兼容繁简切换与衍生后缀），`extractThread` 识别裸 URL 前同行「旧文/前作/新作/推荐 + 书名括号」语境并升级按 `board:tid` 去重；`Cool18Core` 爬全本时在入队前拦截明显异书链接、抓取后拦截目标帖明确异书标题并阻断扩散，彻底避免作者在短篇或连载帖内贴出旧文链接时将多本无关小说混入同一合集。
  - 修复跟帖树（`achildlist`）无编号「番外篇 / 后记 / 尾声 / 序章」排序被主帖 `chapEnd` 锁死而腰斩插进正文中间的 BUG：来自跟帖树的无编号子帖按语义将序章/楔子/前言排至卷首、番外/后记/尾声排至全书末尾（帖内正文链接仍保留原有分数键顺序）。
  - 完善 `buildMergedName`：`cleanAuthor` 在 `-续写:`/`-润色:`/`-整理:` 等协作标签处干净截断（修复 `原著：孙伟-续写：HKTK2000` 抽出脏作者名），首帖缺少书名括号时自动顺查其余帖显式书名，并剥除无括号标题末尾的 `短篇完结`/`全本N章` 与装饰 emoji。
  - 修复 `bodyToText` 遇到 `</div>`/`</h1-6>`/`</li>`/`</blockquote>` 块级闭合标签直接拼接粘连的问题；`chapterKey` 裸数字兜底剥离 `3500字`/`10万字`/`18+` 等非章号单位避免短篇误判章号；`filterFollowupChapters` 同时排除 `rootTid`；`parseSearchResults` 兼容大写 `</LI>`、过滤外站与管理链接并保留非默认板块 `board`，`cool18Search` 选中结果自动沿用对应板块路径。
- **Pixiv 抓取引擎修复与优化（基于线上实测）**：
  - 修复全年龄与 R-18 混排系列在无 Cookie 或未开启 R-18 显示时，因连续 3 章 R-18 空正文触发熔断而丢弃后续公开章节的缺陷：`api.seriesContentPage` 兼容 `null` 字段并对缺标题的 `viewableType: 3` 标记 `maybeR18Hidden`（不误标 `restricted`），`downloadSeries` 检测到后续仍有公开可见章节时自动跳过剩余不可见 R-18 并继续抓完全部公开章节，`_合并.txt` 为 R-18 缺章写入精准占位提示。
  - 修复 `downloadUser` 在某系列抓取失败（网络超时等）后将该系列下所有章节当成散篇胡乱下载到作者根目录的缺陷：`downloadNovel` 支持按 `skipSeriesIds` 跳过归属失败系列的章节，保持目录整洁。
  - 优化 `CHAPTER_MARK_RE`：支持开头带书名括号前缀的章节标题（如 `【光之战姬·阿尔特琳】第四十五章`、`【书名】前篇`）以及 `前篇/中篇/后篇/间章/幕间/外传/Ch./Part` 等格式，杜绝重复拼接 `第N话`。
  - 未配置 Cookie 请求 R-18 或登录限定作品/系列遇到 404 时，在错误消息中补充明确的 Cookie 排障提示。
  - `renderContent` 加固 `jumpuri` 冒号回退正则不误拆含空格 `>` 语法，`[b:]/[i:]` 单行剥离支持内部含普通单层方括号（如 `[b:注释[1]说明]`）。
- **核心文本引擎与面板宿主修复**：
  - `chapters.js` 与 `transforms.js` 与 Pixiv 抓取输出对齐：内置章节识别、章节号转汉字、缺章检测与正文空格豁免同步支持 `第X幕`、`第X篇` 及 `Episode N` / `EP.N`，同时在 `BODY_START_RE` 补充 `文章/论文/报道/帖子/日记/故事/小说` 防止正文句误判。
  - `zh-convert.js` 扩充 `乾` 语境判定（覆盖 `乾拌/乾煸/乾煎/乾燒/乾炒/乾鍋/乾電池/乾癬` 及 `香菇/蘑菇/番薯/山芋/紫薯 + 乾`），持续保护 `乾坤` 等专名。
  - `ui/panel.js` `scrapePreview` 在 cool18 来源跨站误贴检测中补充识别 Pixiv 旧式 `member.php` / `users.php` 链接。

## 0.20.13

- **cool18 抓取引擎修复与优化（基于线上实测）**：
  - 修复 `bodyToText` 在无全角缩进且无 `<p>` 帖子遇 `贴主:...编辑` 尾注时泄露 NUL (`\x00`) 字符且漏清广告行的 BUG（改用 `/[\x00\x01]/` 切分）。
  - 完善 `chapterKey` 解析边界：支持跨副标题中文范围（如 `第二百三十三章 与母女同床~第二百四十三章`）、小数点卷节带完结/部序尾巴（如 `（9.8-完结）`/`（2.3上）`），并在裸数字兜底前剥离作者/译者/作家/原著署名与含非数字内容的方括号标签（如 `[19P]`、`寒冰9999`），避免章号被污染。
  - 完善 `buildMergedName` 命名与完结判定：支持 `作家：`/`译者：`/`譯者：`/`原著：` 前缀与 `〖标签〗` 剥离（杜绝 `作者：作家：` 重复拼接）；完结检测先将非状态书名括号内容替换为占位边界 `【】`/`《》` 以避免书名内「完结篇/大结局」误判（同时保留 `【书名】完` 结构）；补全 `没有完结`/`非全本`/`求全本` 排除及 `全本`/`（97-完结）` 识别。
  - `Cool18Core` 统一复用 `TID_PARAM_RE` 词界校验；`deep` 模式引入 `queued` 集合去重消除互链队列膨胀，避免因队列残余重复项误报达到访问上限；`search()` 新增可选 `firstOnly` 参数。
  - `cool18Search` QuickPick 将主帖稳定排在回复之前，并在混合结果中明确标注「回复」。
- **Pixiv 抓取引擎修复与优化（基于线上实测）**：
  - `parseInput` 与 `pixivGrabUser` 支持官方分享短链 `/n/<id>`（单篇）与 `/u/<id>`（作者），并折叠全角裸数字 ID，继续严格过滤非 `pixiv.net` 域名及 `open/` 等误配路径。
  - `renderContent` 补充安全跨行 `[b:...]` / `[i:...]` 还原（限制长度 ≤ 500 且不跨 `[newpage]` 防误吞）。
  - `fetcher.js` 对 `noRetry` 错误快速失败不再无效退避重试，`_acquire()` 排队取消统一转为 `PixivError('network', '已取消')`。
  - `api.js` `seriesAll` 将滞后偏小的 `publishedContentCount` 回填为实际抓取章数；`index.js` `CHAPTER_MARK_RE` 扩充 `幕`/`篇` 及 `Episode`/`EP.` 前缀；`checkUpdates` 与 `downloadSeries` 识别纯受限章（好P友/非公开）并免除无新章时的反复翻页重扫与重复重写 `_合并.txt`。
  - `service/scrape.js` `snapshot()` 对已抓完可看章节但含受限章的系列标记 `restrictedOnly` 与 `restrictedCount`。
- **核心文本引擎与面板宿主修复**：
  - `zh-convert.js` 修复一阶段分化字 `著` 导致二阶段 `乾`/`沈`/`昇`/`瞭` 批量漏转的根因：各判定集补入 `著`，新增 `乾著急`/`乾著眼`/`乾著等`、`乾濕` 与非 `大乾` 语境下的 `乾冷`/`乾熱`/`乾悶`，`SHEN_STATE_AFTER_RE` 补入 `[着著]`（覆盖 `陰沈著`/`沈默著不語`/`沈思著`/`上昇著`/`明瞭著`，持续保护 `大乾著名`/`大乾冷宫`/`沈思远`）。
  - `transforms.js` `quoteIssues` 豁免英文口语 `in’` 词尾省略撇号（如 `doin’`/`nothin’`/`waitin’`），继续严格拦截中文孤立右单引号。
  - `ui/panel.js` 在已打开面板 `reveal()` 时清理挂起的 `updateTimer` 消除重复刷新；`scrapePreview` 跨来源检测同步识别 Pixiv `/n/` 与 `/u/` 短链。
- **朱墨工作台主题显示效果完善**：
  - 精修「夜墨（深色）」与「宣纸（浅色）」细节变量：新增 `--chrome-hi`、`--input-shadow`、`--vol-grad`、`--badge-bg` 与 `--badge-line`；顶栏/底栏增加极淡内高光，激活标签下划线升级朱砂渐变印线，任务栏增加 `.taskbar-sep` 细竖隔线与 `#taskText.is-error`/`.is-warn` 语义着墨。
  - 校对三卡悬停增加微浮起与语义阴影，左右箭头增加圆角按压微缩；整理区工具网下限调至 `118px` 优化中窄侧栏利用率，工具按钮悬停增添左侧细微朱砂印条；目录计数 `#chCount` 升级暖墨微胶囊，行号默认微柔并在悬停/当前章清晰呈现，吸顶卷标题使用柔和渐染。
  - 抓取页输入框增添纸面微凹内影；已抓系列对 `restrictedOnly` 系列渲染温和暖石「含受限」微徽标并附悬浮说明，不再误标「待续传」。
  - 深/浅高对比度模式重置新增阴影/渐变变量，并补全 `.sbadge.restricted`、`.section-title .count:not(:empty)`、`.ch .ln`（禁用淡化保持 `opacity: 1`）与 `#taskText.is-error`/`.is-warn` 保护规则。

## 0.20.12

- **cool18 抓取引擎修复与升级（基于线上实测）**：
  - 加固 `tid=` 词界校验（`(?<![a-zA-Z0-9_])tid=`），防止误配 `uptid=` / `rootid=` / `postid=`；`extractThread` 过滤非 `cool18.com` / `6park.com` 外部站点链接与非阅读页 `act=` 链接（`threadmanage`/`achildlist`/`post`/`reply`/`del`/`edit`），同时保留跨板块 `bbsX` 链接并在 `Cool18Core` 中跟随抓取（`bodyToText` 保留外部普通链接文字不误删）。
  - 修复 `bodyToText` 在全角缩进帖中未把连续空行（`\n\n` / `<br><br>`）转为强段落边界的缺陷，防止无缩进章节标题或分隔线粘连到上一段正文末尾（单个硬换行仍正常合并）。
  - 升级 `chapterKey` 与 `filterFollowupChapters`：支持顿号/逗号多章列举（如 `（第六、七章）`、`第1、2、3章`）与圆括号纯中文数字序号/区间（如 `（一）`、`（三下）`、`（一-三）`，不匹配 `【】` 避免误伤书名）；过滤赠送礼物打赏通知与 `(无内容)` 空跟帖。
  - 修复 `buildMergedName` 截断含空格英文作者名（如 `none wn`）、剥除双星活动前缀后的孤立半边 `[` 与无括号章号区间（如 `56-95章`）；修复 `findGaps` 对多章主帖+跟帖树的缺章误报（扫描主帖正文内真实章号，仅补足 `< 首个子帖起始章` 的区间）。
- **Pixiv 抓取引擎修复与升级（基于线上实测）**：
  - `pixiv/fetcher.js`：代理偶发连接/TLS 错误首轮先保持代理通道重试一次，连续失败才翻转通道，避免立即切到不通直连。
  - `pixiv/api.js` & `pixiv/index.js`：识别 `series_content` 中缺 `title`/`textLength` 的 `viewableType: 1/2`（非公开/好P友限定）章节并在 `downloadSeries` 预跳过（不误标 `viewableType: 3` R-18 作品，不触发 `emptyStreak` 熔断，`_合并.txt` 写入准确占位文案）；`seriesAll` 以 `minOrder <= 1` 结束翻页防止 `publishedContentCount` 滞后漏章；`checkUpdates` 在旧版 manifest 缺 `latestNovelId` 时借尾章 ID 检出同章数替换更新。
  - `pixiv/render.js`：全部官方标记正则支持大小写不敏感，补齐 `[b:]/[i:]` 与 `[[rb:]]`/`[[emphasismark:]]` 双向嵌套还原，`[uploadedimage:...]` 补充首个 `https?://` URL 兜底。
  - `service/scrape.js`：`snapshot()` 已抓系列按 `fetchedAt` 倒序排列（无时间记录的旧项保持原顺序置后）。
- **核心引擎、网络层与宿主修复**：
  - `engine/http.js`：非默认端口 HTTP/HTTPS 请求在缺失 `Host` 头时补齐 `Host: u.host` 与 `port`，并记录 `tunnelSocket` 在超时/取消/异常路径兜底销毁防半开隧道泄漏。
  - `engine/transforms.js`：修复 `quoteIssues` 中 `’n’` 位于句首或中文旁时漏替换后置撇号造成误报的缺陷。
  - `engine/chapters.js`：`unifyChapterNumbers` 兼容 `【第1卷（上）】 第2章` 一次转汉字；`chapterGaps` 正确使用第零卷真实卷号 `0` 并放宽独立编卷次卷条件至 `min <= prevMax`。
  - `engine/zh-convert.js`：书名号前动作动词补充 `对望瞧照按跟顺沿凭护守撕烧`（修复 `對著《秘笈》`/`望著《家書》` 漏转且继续保护 `曹雪芹著《紅樓夢》`）；补充 `弄搞耗甩脱` 与双字食物词 `豆腐/葡萄/萝卜/红薯/地瓜/芒果/桂圆/龙眼/荔枝` + `乾` 转 `干`。
  - `commands/files.js` & `commands/organize.js`：重命名、孤立点号跳转及繁简预览均优先复用 `tabGroups` 真实栏位。
  - `ui/panel.js`：`openSettings`/`renameFile` 补齐 `await` 纳入异常捕获；`update()` 新增 `updateSeq` 防并发乱序覆盖；`scrapePreview` 补充跨来源链接粘贴警示（cool18 粘贴 Pixiv 链接 / Pixiv 粘贴 cool18 链接）。
- **朱墨工作台主题显示效果完善**：
  - `#cookieStatusLine` 增加 `.is-ok`/`.is-warn` 降级类以兼容旧版 VS Code（Chromium < 105）语义色标与渐染；校对三卡强化状态描边并防止 `0 ✓` 折行，新增 `@media (max-width:400px)` 中窄侧栏过渡断点与 `@media (max-width:340px)` 紧凑断点。
  - 精修「宣纸（浅色）」与「夜墨（深色）」视觉层次：新增主按钮墨影（`--btn-shadow` / `--btn-shadow-hover`）与底栏微影（`--chrome-bottom-shadow`）；宽面板左栏改用 `clamp(300px,42%,368px)`；文稿栏改为顶部对齐且悬停铅笔染朱；目录首行吸顶卷标题消除双顶线、普通章节悬停增加细微导引条、搜索框支持 `.search.active` 态；分段按钮悬停与选中态增加内高光、实时预览区分 `.has-match` 与 `.is-warn`；主题浮标增加朱砂圆点与柔和入场动画（尊重 `prefers-reduced-motion`）。
  - 高对比度深/浅色补全 `.check.warn`/`.ok`/`.paused`、`.search.active`、`.status-line.is-ok`/`.is-warn` 与 `.preview.is-warn` 轮廓保护。

## 0.20.11

- **网络层局部重构与抓取可靠性修复**：
  - 抽取公共底层 HTTP/HTTPS + `CONNECT` 代理传输层（`src/engine/http.js`），消除 `cool18/fetcher.js` 与 `pixiv/fetcher.js` 之间的百余行重复网络代码，统一墙钟超时、IPv4/IPv6 代理隧道、响应流安全解压与迟到 Socket 清理（并保留传输模块可注入接口以兼容离线单元测试）。
  - `proxy.js` 新增 `parseRetryAfter`：同时支持纯数字秒与 RFC 7231 HTTP-date 两种 `Retry-After` 响应头格式，统一夹紧边界，并被 cool18（`429`）与 Pixiv（`429`/`412`）共同复用。
  - `pixiv/fetcher.js`：修复并发排队等待期间取消信号无法打断 `_acquire()` 队列的隐患（中止时立即剔除排队句柄并 reject）；补充 HTTP `200` 返回 HTML 登录页或风控挑战页时的明确错误分类提示。
- **cool18 解析与爬取边界修复**：
  - `cool18/parse.js`：`extractThread` 与 `filterFollowupChapters` 统一校验有效非零 `uid`，杜绝 `uid='0'` 时将不同匿名回复误判为同楼主续更；`parseEntries` 过滤非 `cool18.com` / `6park.com` 域名的完整 `http(s)://` URL，防止外部站点 `?tid=` 被误吸（同时完整保留 `bbsX`、`6park.com`、裸 `tid=` 与纯数字 ID）。
  - `cool18/core.js`：`seen` 与 `fetchedChildTrees` 升级为板块感知键（`board:tid`）避免跨板块撞车；从非主帖发现 `rootTid` 时改为 `unshift` 插队优先抓主帖获取权威信息，并新增 `filteredNonRoot` 状态避免多个非主帖对同一 `achildlist` 重复筛选与刷屏日志；移除 `scrape` 结束时重复执行的第二次 `findGaps`。
- **Pixiv 核心、快照与 Cookie 安全修复**：
  - `pixiv/index.js`：抽取带随机后缀防撞名的 `archiveFile` 供单篇与系列章节改名归档复用；修复两阶段重排失败回滚丢失 UTF-8 BOM 的缺陷；对大于 4KB 的已存章节跳过全量 `readFileSync` 空壳检测，显著降低长系列增量核查的磁盘 I/O。
  - `service/scrape.js`：`snapshot()` 对 `0/N` 失败或中断系列正确输出 `0/N`，使工作台前端显示「待续传」微徽标。
  - `commands/scrape.js`：`pixivSetCookie` 拦截含换行或控制字符的 Cookie 注入，并校验 `PHPSESSID=` 实际值满足长度与字符集要求。
- **核心引擎修复与性能优化**：
  - `chapters.js`：`chapterGaps` 为每组保留真实卷号 `volNum`，解决前文含无编号卷时次卷非第 1 章起始警告错报卷号的问题。
  - `transforms.js`：`quoteIssues` 扩充豁免 `’00s`、`’10s` 与 `Rock ’n’ roll` 英文省略撇号，继续严格拦截中文孤立右单引号。
  - `zh-convert.js`：`GAN_NEXT` 补充 `瘦爽躁饭`（修复 `乾瘦`/`乾爽`/`乾躁`/`乾飯` 漏转）；ICU `Intl.Segmenter` 分词改为惰性构建（仅进入 `覆`/`沈` 分支时触发），且 `strict` 模式跳过无意义的全文基调预扫描。
- **共享文档层收敛、大文件后台整理与面板性能提升**：
  - `src/core/doc.js` 收敛公共 `uriKey`、`findTabViewColumn` 与 `readDocLines`（优先单次 `getText().split(/\r\n|\n|\r/)`），消除 `doc.js`、`editor.js`、`panel.js` 与 `checker.js` 中的重复实现。
  - `analysis-worker.js` 与 `commands/organize.js`：大文档「合并段内换行 (`merge`)」接入后台工作线程执行并校验文档版本变动；`service/batch.js` 为 `processFolder` 绑定取消监听，收到取消信号立即 `dispose()` 后台 Worker 实现瞬时取消且不计入错误。
  - `extension.js`、`panel.js` 与 `panel-webview.js`：过滤非当前聚焦文档的编辑/保存触发的额外面板刷新；`PanelManager` 缓存预计算 `num` 的章节目录数组，避免重复解析；抓取结束后前端改发 `refresh({ scope: 'scrape' })` 局部刷新，不再重扫当前大文稿目录。

## 0.20.10

- **cool18 抓取引擎修复与升级（基于线上页面实测）**：
  - 支持多板块（`bbsX`）链接保留与跟帖树板块跟随：`parseEntries` 保留 `cool18.com/bbsX/` 完整板块路径（默认仍兼容 `bbs4`），`Cool18Core` 拉取子帖与 `achildlist` 沿用源帖所属板块。
  - 修复 `chapterKey` 与 `partIndex` 边界缺陷：`VOL_TOKEN_RE` 支持卷区间（如 `第3-4卷` 解析为卷 3 章 0，不再误落入章号兜底）；`partIndex` 不再把章区间尾章部序（如 `59-60上`）错套在起始章上，保留 `60下-61` 起始章部序。
  - 修复 `buildMergedName` 完结误判与作者污染：排除 `［未完结］`/`完结了?` 等未完结或疑问句误判，识别繁体 `（完結）`/`［完本］`，剥离 `**双星前缀**` 与末尾 `［...］`/`『...』` 标签，多作者连写区间（如 `1-64作者：wise55第65-124作者：MUSE`）干净截断到首位作者名，修复书名含「作者」二字时的作者误提取。
  - 升级跟帖树重筛与缺章统计：从非楼主子帖反查主帖后复用缓存 `achildlist` 按主帖权威信息重筛楼主续更（零重复请求），`findGaps` 计入跟帖树续更链接防止总区间主帖掩盖缺章；`LIKE_REWARD_RE` 扩展过滤玫瑰花/打赏系统跟帖。
  - 增强 `parseSearchResults` 与搜索展示：提取主帖加粗、作者、日期元数据并支持首页 `_PageData` JSON 兜底（无元数据时保持严格 `{ tid, title }`）；`cool18Search` QuickPick 展示主帖/作者/日期/体积/tid。
  - `cool18/fetcher.js`：HTTP `429` 重试优先遵循响应头 `Retry-After`（上限 60s）。
- **Pixiv 抓取引擎修复与升级（基于线上接口实测）**：
  - 完善 `renderContent` 官方标记还原：补齐 `[b:...]`（粗体）、`[i:...]`（斜体）循环嵌套还原（含 `[chapter:[b:标题]]`），`[pixivimage:id-page]` 保留页码（`（P2）`），`[uploadedimage:...]` 补充 `1200x1200` / `480mw` / `240mw` 多尺寸回退；按官方语义将 `[jump:N]` 还原为本篇页内跳转 `[→第N页]`；未知标记检测覆盖单字母标签并豁免常见 URI 协议（`http`/`https`/`ftp`/`mailto`）。
  - 增强增量更新与记录一致性：`Api.seriesMeta` 增加 `latestNovelId` 与 `lastPublishedTimestamp` 指纹，`checkUpdates` 可检出同章数“删一发一/替换最新章”更新；`downloadSeries` 清理已移出远端系列的孤儿记录（绝不删本地文件）并在两阶段重排时兼容首行 UTF-8 BOM；`downloadNovel` 强制重抓改名后归档旧单篇及 `.meta.json` 为 `.bak`。
  - 修复 `parseInput` 跨站误吸：过滤非 `pixiv.net` 域名的完整 `http(s)://` URL（避免误抓 `github.com/users/123` 等），完整保留 `pixiv.net`、相对路径与裸 ID。
- **核心文本引擎修复**：
  - `chapters.js`：`looseChapterTail` 支持结尾连续 `！！`/`……`/`？！` 的中等长度无空格标题；`chapterGaps` 对独立编号次卷非第 1 章起始补充可跳转提示。
  - `transforms.js`：`quoteIssues` 豁免常见英文词首省略撇号（如 `’90s`、`’cause`、`’em`），不放过中文孤立右单引号。
  - `zh-convert.js`：`GAN_VERB_NEXT` 补充 `的得地机`（修复 `晾乾的衣服`、`烘乾机` 等漏转），扩充书名号前动作动词（如 `怀揣著《秘笈》`）且持续保护作者署名。
- **朱墨工作台主题显示效果完善**：
  - 精修「夜墨（深色）」与「宣纸（浅色）」对比度，新增 `--card-hi`、`--zhu-ring`、`--zhu-bright`、`--tool-hover-line` 及三态状态点柔光外环变量，输入控件加入朱砂光标 `caret-color`。
  - 顶栏激活标签增添朱砂微晕染，`#themeButton.locked` 在手动锁定浅/深色时呈淡朱高亮；文稿栏「已保存」升级为松绿圆点徽章（`.file-status.saved`）；校对卡片加入顶部内高光与 3px 状态竖标；整理区组头增添暖墨圆点标与工具按钮暖朱悬停边；宽面板左栏增加书案分隔线。
  - 目录当前章改用宣纸朱砂渐染底并强化吸顶卷标题质感；向上滚动避让动态测量吸顶卷标题高度；Cookie 状态条增加左侧语义色标，输入框聚焦升级半透明朱砂光环，未抓完系列新增 `.sbadge`「待续传」微徽标；任务进度条升至 `2.5px` 渐变光尾。
  - 高对比度深/浅模式补全 `.check.clickable:hover`、`.quick button:hover`、`.secondary:hover`、`.search:focus-within`、`.link-input:focus`、`.status-line`、`.sbadge`、`.file-status.saved` 边框保护并加粗激活标签下划线至 `3px`。

## 0.20.9

- **cool18 抓取效果修复与升级（基于线上页面实测）**：
  - 接入 `achildlist` 跟帖续更树（`BBS4_CHILD_LIST`）与子帖 `rootid` 反查主帖：在「爬全本」模式下自动发现挂在主帖楼下的后续连载子帖，区分同发帖人续更与热心搬运工同书名大体积续更，过滤点赞打赏通知、短评及无关长评；整棵跟帖树仅请求一次且不计入页面访问上限。
  - 修复搜索结果污染：`parseSearchResults` 在真实 cool18 搜索页存在 `<ul class="...thread-list...">` 容器时仅扫描该容器内链接，彻底排除页头「精华热帖」，搜索无命中时严格返回 `[]`。
  - 修复正文末尾 `贴主:...编辑` 尾注粘连与漏清：`bodyToText` 在合并硬换行前将紧贴末尾正文的编辑尾注前置切为独立边界，`isAdLine` 在 `cleanAds` 开启时自动清理并记录到 `onRemove` 日志。
  - 修复 `chapterKey` 解析边界：支持紧贴书名号后的 `卷N`（如 `《娇妻清禾》卷一:第第八十章`）与小数点卷章区间/单节（如 `(1.1-1.10)` / `(2.1-2.11)`），跨卷不再撞车互删。
  - 完善 `buildMergedName`：支持 `作:` 缩写、`作者:名字[原创]`、末尾 `[标签]` 剥离、`】完` 完结标记、最长 24 位英文作者名、无括号 `1-19完` 及 `《书名》` 兜底提取。
  - `cool18/fetcher.js` 补充 `Accept-Language` 与可选 `Referer` 请求头透传，并对 HTTP `400` / `404` / `410` 快速失败不浪费重试。
- **Pixiv 抓取效果修复与升级（基于线上接口实测）**：
  - 修复 `Api.novel` 致命字段映射缺陷：兼容线上实际返回的 `seriesNavData`（`title` 字段），恢复抓取单篇后「顺手抓全系列」提示链路；`seriesMeta` 补全 `displaySeriesContentCount` / `total` 回退，`seriesContentPage` 保留章节标题用于进度展示与失败提示。
  - 修复 `Api.userWorks` 优先调用 `profile/all`，仅在其不可用或无小说列表时降级 `novels/all`，消除作者全量抓取时必现的 404 请求。
  - 增强 `renderContent`：支持官方傍点（着重号）标记 `[[emphasismark:文字>﹅]]` 与 `[emphasismark:...]`、容忍 `jumpuri` 尾部空格，并在传入 `textEmbeddedImages` 时为 `[uploadedimage:...]` 附带原图/中等图 URL。
  - 修复 `parseInput` 同行多条 `show.php` / `users.php` / `member.php` 链接跨 `?` 贪婪吞并问题。
  - `Fetcher` 在 HTTP `429` / `412` 限速退避时优先遵循响应头 `Retry-After`。
  - 修复 `downloadSeries` 在 Windows 大小写改名归档旧文件时误删刚写入新章节/新 `.meta.json` 的缺陷，`writeMerged` 剥除章节首行可能存在的 UTF-8 BOM，空正文提示区分登录限定与 R-18 作品。
- **核心引擎、服务与命令优化**：
  - `zh-convert.js`：在排除三字人名后，繁体/混合基调文档中的 `沈闷/沈沦/沈淀/沈积/沈滞/沈郁/沈疴` 即使后字已为简体也能准确转为 `沉`。
  - `scrape.js` & `commands/scrape.js`：`cool18`、`executePixiv` 与 `pixivUpdate` 完成后点「打开输出目录」精准直达本次实际输出子目录；单篇跟进弹窗在 `order=0` 时不再显示 `（第 0 话）`；更新 `cool18` 单帖提示文案以涵盖跟帖区。
  - `extension.js`：配置变更重扫文档时优先扫描当前活跃与可见编辑器文档，再扫描其余已打开文档。
- **朱墨工作台主题显示效果完善**：
  - 精修「夜墨（深色）」与「宣纸（浅色）」次要文字 `--ink-3`、朱砂强调与渐染对比度，新增 `--warn-line` / `--ok-line` / `--hover-soft` / `--vol-shadow` / `--shadow-hover` / `--chrome-shadow` 语义变量。
  - 补全深/浅高对比度模式对 `.segmented`、选中分段、`.srow .spine` 书脊（防首字隐身）、`.theme-hint`、`.file-status.dirty` 与 `.cancel` 的对比边框与前景色适配。
  - 优化视觉层次与交互质感：全局朱墨选区配色、顶栏微阴影与标签悬停柔底、文件栏底细线与未保存琥珀胶囊徽章、校对卡悬停朱砂/琥珀微光与「恢复检查」按钮描边、整理与快捷入口轻盈微抬与朱砂点染、搜索聚焦图标朱砂着色、当前章 3px 朱砂左竖标与吸顶卷标题微阴影、双线书脊悬停点亮、取消按钮朱砂柔底及进度条微光。
  - `panel-webview.js`：「跟随 VS Code（`auto`）」主题按钮 `title` / `aria-label` 与切换提示动态体现当前宿主主题（宣纸 / 夜墨 / 高对比度浅色 / 高对比度深色），并通过 `MutationObserver` 实时响应宿主主题切换。

## 0.20.8

- **全页面交互链路修复**：
  - 状态栏与焦点联动：`Checker` 新增 `getFallbackEditor`，当焦点在工作台面板（`activeTextEditor` 为空）时保持状态栏显示当前文稿检查状态，切到 `output` 等非文稿面板仍干净隐藏；重命名完成后立即刷新状态栏；`onDidChangeTextDocument` 在无内容变更（如 Revert）但 `isDirty` 变化时及时刷新面板「未保存」圆点；`tabGroups.onDidChangeTabs` 覆盖从无文档到有可见文稿的切换。
  - 分屏/拖拽防重开与选区同步：`ensureVisibleEditor` 与 `panel.jump()` 优先复用 `visibleTextEditors` 中同文档实时编辑器实例及 `tabGroups` 实际 `viewColumn`，避免拖拽分屏后克隆重开旧栏位标签页；`panel.jump()` 立即推送光标前清理挂起 `cursorTimer`；`navigation.js` 在无文档时给出状态栏提示，并基于实时可见编辑器选区计算跳转目标。
  - 整理与任务反馈：`t2sFile` 增加自增代数拦截旧预览关闭后再启新转换时的迟到确认写回，确认或放弃恢复文档后同步 `panel.lastEditor` 并触发刷新；大文件 `checkChapters` 后台期间校验文档版本变动；`jumpToEllipsisSingle` 定位后同步 `panel.lastEditor` 与 `panel.onCursor`；`panel.handle` 改为 `await` 转发 `run` 命令异常，点击「取消」后立即反馈取消中并暂禁按钮防连点，`_panelReporter` 消除 `cool18` 报错双发通知。
  - 前端目录与校对交互：搜索框新增主题一致的清除按钮 `#searchClearBtn`，`Escape` 清空补充 `stopPropagation()`；无文档时重置 `cursorLine` 与 `lastRenderedDirty`；光标位于第一章之前点「定位当前章」不再误清搜索框；吸顶卷标题向上滚动采用 `pad=4` 贴顶避免双卷头叠留；点击校对卡片本体非按钮区可直接触发对应「下一处」跳转。
- **朱墨工作台主题显示效果完善**：
  - 拆分高对比度浅色（`vscode-high-contrast-light`）与深色（`vscode-high-contrast`）独立主题规则，修复浅色高对比度退化为深色配色的问题，并为当前章、暂停提示条、工具按钮与主按钮悬停补全对比边框。
  - 精修「宣纸（浅色）」与「夜墨（深色）」色彩层次与小字对比度：顶栏/底栏采用独立 `--chrome` 书案边栏色，滚动条悬停加深；校对三卡补全 `warn` / `ok` / `paused` / `pending` / `inactive` 五态渐染与悬停反馈；整理区组标题延伸细线，工具按钮增加轻盈悬停微抬；吸顶卷标题改用 `--serif` 宋体与独立不透字 `--vol-bg` 底色，当前章增加淡朱砂内描边；Cookie 状态条随设置状态渐染呼应，线装书脊升级双线装订质感；任务栏补全四态状态点（绿就绪 / 琥珀呼吸运行中 / 琥珀警示取消或缺章 / 朱砂失败）。
- **核心引擎与抓取服务修复**：
  - `chapters.js`：`DEFAULT_CHAPTER_PATTERN` 与 `LOOSE_HEAD_RE` 原生支持带卷分部括号的同行卷+章长标题（如 `第一卷（上） 第一章 ...`）；`UNNUMBERED_HEAD_RE`、`CHAP_HEAD_NUM_RE`、`EN_HEAD_NUM_RE` 同步覆盖卷分部括号，修复 `第一卷（上） 番外 他在第三节车厢醒来` 误提副标题数字的问题。
  - `transforms.js`：`quoteIssues` 豁免 `s’` 所有格后紧跟中文省略号或破折号；`mergeLines` 在英文标点/字母数字硬换行拼接处补空格。
  - `zh-convert.js`：扩充书名号前放置/携带类动词（`放/摆/藏/带/夹/留/托/提/举/背/握/掀/借/买`），避免 `桌上放著《紅樓夢》` 等被误当作者署名漏转。
  - `cool18/parse.js`：`parseSearchResults` 提取搜索链接前先剥除 HTML 注释、`<script>` 与 `<style>` 中的假 `tid=`。
  - `pixiv/index.js` & `scrape.js`：`checkUpdates` 补全旧版无 `f.file` 记录对应的本地文件缺失自愈检测；单篇顺手抓全系列完成后点「打开输出目录」直达对应系列文件夹。

## 0.20.7

- **全页面交互链路与编辑器联动修复**：
  - 修复 `novelToolkit.enabled: false`（关闭自动检查）下手动扫描结果在切回标签页或切回面板焦点时被误清空的问题：切回编辑器保留既有手动诊断与状态栏计数，仅在文档实际编辑改动防抖后清理过时诊断；同步限制 `Checker.silence()` 拦截 `excludedLanguages` 排除语言，`indent` 命令在未暂停自动检查时不误报暂停提示。
  - 修复关闭文稿标签后工作台仍残留“幽灵文件”的问题：新增 `isUriOpenInTabs` 结合 `tabGroups.onDidChangeTabs` 与 `visibleTextEditors` 实时识别被关闭的非活动标签页并立即同步面板与状态栏。
  - 修复后台/被遮挡文稿编辑器执行校对跳转、章节跳转及目录点击时的联动失步：新增 `ensureVisibleEditor` 自动唤出被遮挡文稿、`panel.jump()` 支持锁定目标文档及立即同步 `cursor` 高亮、分屏/多编辑器选区变更同步跟踪，并在 `t2sFile` 左右 Diff 预览时保持打开于原文档所在栏位避免覆盖工作台面板。
  - 修复 `files.js` 重命名等待输入框期间文档变脏或关闭导致竞态改名的问题，补充二次校验拦截。
- **工作台面板状态与目录交互优化**：
  - 修复无打开文档时三张校对卡片 `title` 误显示为“已排除检查”、以及切换为空文档后残留上次 `pending`/`failed` 状态的问题。
  - 优化目录体验：大文件章节分析失败时向前端下发 `chaptersFailed` 并提供一键「重试」按钮；搜索框无匹配时提供一键「清空筛选」按钮；吸顶卷标题 `.ch.vol` 滚动偏移读取临时切回 `static` 消除定位偏差并修复顶部裁切与透字；`Esc` 键清空筛选补充阻止事件传播。
  - 优化任务栏状态与按钮联动：抓取乐观启动期（`taskConfirmed` 为假）暂禁取消按钮并拦截过期空闲 `scrapeState` 覆盖；扩展失败提示红点判定正则（涵盖需要更新 Cookie / 无法创建目录等提示）；cool18 链接预览按单条/多条准确说明「爬全本」与「按列表批量」的区别。
- **Pixiv / cool18 抓取引擎与批处理安全加固**：
  - Pixiv：`checkUpdates` 遍历多系列检查时实时汇报逐系列进度；`openSeriesOutput` 补充旧版无 `dir` 与文件列表记录的目录兜底定位；`offerSetCookie` 弹窗文案准确涵盖所有需登录或 R-18 作品场景。
  - cool18：`writeMergedCool18` 读取既有合集前强制执行符号链接拦截；`cool18Grab` / `cool18GrabFile` 透传重复与无效链接日志；多条输入点选「爬全本」时写入明确日志提醒。
  - 批处理：`BatchProcessor` 大文件改用 `fs.promises.lstat` 拦截并发替换符号链接，并在单文件异常后继续推进已完成进度计数（`commands/batch.js` 同步显示出错跳过提示）。

## 0.20.6

- **繁简转换、章节检查与正文排版修复**：
  - 修复 `zh-convert.js` 语境判定中的空串 `.includes('')` 陷阱：行首无缩进的 `沈默。`、`沈默`、`沈黙` 现可正确转为 `沉默`，且行首无前缀的 `著《书名》` 不再受前字为空串误判；修复 `朝乾夕惕` 与 `乾乾翼翼` 索引偏移，使位于句中的此类成语不再受误改。
  - 增强 `chapters.js` 与 `transforms.js`：`chapterGaps` 新增同卷章节编号逆序/乱序检查（`totalOutOfOrder`、`outOfOrderSamples`、`issues` 含 `kind: 'order'` 可跳转项），`checkChapters` 命令同步汇总并支持列表跳转；`unifyChapterNumbers` 与 `scanLines` 支持带分部括号的同行卷+章前缀（如 `第一卷(上) 第3章` 一次转为汉字，`第一卷（上） 第一章` 免报分隔空格）；`organize.js` 修复 `merge` 仅行内拆段无换行合并时提示“已合并 0 处”的文案。
- **编码检测、网络安全与数据流加固**：
  - 修复 `encoding.js` 中含少量 `NUL`（`0x00`）的非 UTF-16 合法 UTF-8 文件在排除 UTF-16 后跳过 `utf-8` 严格校验导致错判为 `gb18030` 乱码的问题。
  - 加固 `proxy.js`：`isPrivateOrLocalHost` 补全 IPv4-compatible IPv6（`::a.b.c.d`）拦截；`consumeResponseBuffer` 在未压缩和压缩分支补齐 `close` 且 `res.complete === false` 的断连截断检测，防止异常半断开流永久挂起，并修复自定义 `maxBytes` 超限时的错误提示上限。
- **cool18 / Pixiv 抓取引擎完善**：
  - cool18：`extractThread` 在提取正文链接前先剥除 HTML 注释、`<script>` 与 `<style>` 假链接，对同帖重复 `tid` 去重并保留首个有效标题；`parseEntries` 支持单行多链接与大写 `TID=`，`parseSearchResults` / `isCool18ish` / `Cool18Core` 统一不区分大小写匹配 `tid=`；`chapterKey` 支持半单位范围格式（如 `第10章-15`）；`buildMergedName` 对无 `【】` 标题自动剥除重复完结标、`裸尾作者名` 与多帖末尾单章编号。
  - Pixiv：`api.seriesAll` 翻页遇到 `order=0` 条目或跨页重叠 ID 时不再提前中止漏章；`extractCookie` 拦截空值 `PHPSESSID=`（返回空串），`pixivSetCookie` 命令改为优先检查整段中的有效 `PHPSESSID=`，放行带 `uids=` 前缀的浏览器完整 Cookie 并拦截空值；`renderContent` 支持带页码后缀的 `[uploadedimage:id-page]`；`downloadSeries` 两阶段重排在更新 `.meta.json` 异常时连同当前章正文与文件名完整回滚，跳过已有磁盘章节且 `.meta.json` 已存在时不重复覆写；`downloadUser` 异常路径在 `finally` 清理 `forceUsers` 标记；`openSeriesOutput` 复用 `Writer` 校验与 manifest 读取。
- **校对、批处理、命令与工作台面板体验修复**：
  - 检查与编辑：`Checker` 命中 `scanCache` 时如 `pendingUris` 仍存在（防抖等待中被手动检查）会立即清理 `pendingUris` 与挂起定时器并发布结果，避免卡在“扫描中”；大文件后台任务回调严格校验当前 `job` 实例，防止过期任务失败或完成干扰新版状态；`applyLines` 对 `< 200` 行的无改动文档同样跳过空 `WorkspaceEdit`；`navigation.js` 在关闭短行/引号分项检查时在汇总消息中明确标出 `已关闭`。
  - 文件、批处理与面板：`renameFile` 拦截纯点主干（如 `..txt`）与主干尾随点/空格；`jumpToEllipsisSingle` 增加行号边界检查并使用 `showTextDocument` 返回的活跃编辑器实例聚焦；`t2sFile` 在应用阶段并发重入时先关闭预览标签并给出明确提示；`BatchProcessor` 大文件后台处理取消时正确计入 `cancelled` 而非 `errors`；`PanelManager.update()` 在大文件后台章节分析失败时降级空目录并记日志，仍推送文件名与校对计数；前端切回「整理」页时自动滚动目录至当前章，前置拦截提示状态点统一标红。

## 0.20.5

- **开源协议变更**：项目开源协议由 MIT 变更为 **CC BY-NC 4.0**（署名-非商业性使用 4.0 国际），更新 `LICENSE`（官方完整法律文本）、`package.json`（`CC-BY-NC-4.0`）及中英文自述文档说明。
- **校对、导航与面板体验修复**：
  - 修复 `Checker.silence()` 在 `novelToolkit.enabled: false` 下仍将文件记入静音集合导致误显「自动检查已暂停」横幅的问题；修复大文件旧版本后台扫描失败污染新版本 `failedUris` 的竞态，并避免 `restoreState`/`moveState` 将瞬时 `pending` 状态迁移到新 URI。
  - 修复面板与 `navigation.js` 跳转光标定位：`leadingWhitespaceLength` 统一识别全角空格、`NBSP`、BOM 与 Tab，`nextChapter` / `prevChapter` 跳转精准停在章节行首个非空白字符；`applyLines` 对无改动大文档跳过空编辑以保持文档未修改状态与干净撤销栈。
  - 修复 `shortLineCheck` / `quotePairCheck` 关闭时按跳转快捷键或点击面板误报 `✓` 的问题，面板卡片现准确区分 `关`（已关闭）、`…`（后台扫描中）与 `!`（检查失败）；面板在目录搜索过滤时点击「定位当前章」可自动清空筛选并居中滚动，前置校验失败信息也能以朱色状态点提示；`onDidChangeConfiguration` 刷新后保底同步状态栏，`panel.onDidDispose` 及时清理未触发定时器；修复大小写重命名复用同一规范化 URI 时误关新开标签的问题。
- **文本引擎、章节与繁简转换修复**：
  - 文本扫描与排版：`quoteIssues` 豁免 `James’` / `teachers’` 等 s 结尾英文所有格撇号；`scanLines` 检出汉字间不间断空格 `&nbsp;` 与行尾全角/不间断空格，同时豁免带编号的 `番外一` / `序章2` 分隔空格；`mergeLines` 将冒号视为句末换段信号；`indentLines` 对空缩进前缀准确计入 `skipped`。
  - 章节识别：`DEFAULT_CHAPTER_PATTERN` 直接支持 `【第一章】 风起`、`（第一卷） 序幕` 等括号前缀后接空格标题；`looseChapterTail` 过滤括号包裹的正文长句误判；`第一卷（上） 第一章` 正确归类为章节而非独立卷；`第0章` 与 `第零章` 返回一致；`chapterGaps` 采用线性最值避免大章节数堆栈溢出。
  - 繁简转换：修复 `RAW_AMBIGUOUS_SET` 中 CJK 兼容区码点笔误（`\uFA77` → `\uFAB7`，解决 `反覆` 漏转 `反复`）；扩充 `衣服乾了嗎`/`頭髮乾了`/`眼淚乾了` 等干燥状态语境词槽；清理冗余条件并补齐 `gen-zh-data.js` 目标字排除校验。
- **编码、批处理、网络与抓取引擎加固**：
  - 编码与批处理：修复短文件双字节编码评分错误开启流式解码导致末尾半个损坏字节漏计 `U+FFFD` 的问题；`BatchProcessor` 不再把 `needsReview` 文件同时统计为 `unchanged`，增加原子写盘 Windows 兜底与符号链接拦截；`batchProcess` 未保存检测仅扫描 `.txt`（排除 `.bak`）。
  - 网络与抓取：`proxy.js` 剥除尾随点（拦截 `localhost.` / `.local.`）并补全 IPv6 组播 `ff00::/8` 与站点本地 `fec0::/10` 拦截；`cool18` 对 HTTP 404/配置错误/SSRF 直接快速失败不浪费重试，修复仅含卷号楔子帖排序与多帖显式作者提取，并拦截悬空符号链接写入。
  - Pixiv：系列在作者或系列改名时沿用已有安全目录避免同一本书分裂；两阶段章节重排新增前置无写入冲突检验、同步更新 `.meta.json` 的 `series.order` 及全量异常回滚；作者全量抓取结果纳入历史直达目录；修复全空格代理字符串崩溃、`extractCookie` 键名边界、`parseInput` 大小写与词界、异常时 `force` 标记清理及 `snapshot()` 符号链接与坏条目容错。

## 0.20.4

- 修复 `novelToolkit.enabled: false`（关闭自动检查）下手动执行「检查全文」、上下空白/短行/引号跳转及面板校对失效的问题：将语言排除资格 `canCheck` 与自动检查开关 `enabled` 分离，`excludedLanguages` 仍严格拦截，关闭自动检查时状态栏默认显示 `贴左:关` 并在手动检查后实时展示问题统计；同时拦截 `vscode-userdata` 等虚拟设置文档触发 `silence` 静音状态泄漏，并修正关闭文档与保存事件的先后时序。
- 完善章节识别、缺章检查、文本变换与繁简转换边界：
  - 内置章节识别、`unifyChapterNumbers`、`scanLines` 分隔空格豁免及 Pixiv 章节头判定全面支持繁体 `節`/`話` 与 `兩`/`萬`/`億` 及部序 `後`；`LOOSE_HEAD_RE` 支持同行「卷+章」后无空格中等标题兜底；`chapterNumber` 过滤 `序章`/`番外` 副标题内嵌数字误判；`chapterGaps` 支持大文件后台线程执行并新增首章非第 1 章与跨卷通排缺章跳转警告；`mergeLines` 句末判定补充港台省略号 `⋯` 与半角 `!?`。
  - `zh-convert` 扩充 `鍊→链` 现代链条语境字集，并在严格纯繁（`strict`）模式下对 100% 纯繁字 `鍊`/`錬` 与 `畫`/`畵` 同步分流为 `链`/`炼` 与 `划`/`画`（杜绝 `项炼`/`计画` 错字），同时保持 13 个简繁共用分化字零触碰。
- 加固编辑器操作、文件重命名、Diff 预览与批处理：
  - `applyLines` 与 `removeBlankLines` 统一空行列表归一，防止空文档替换范围越界；`files.js` 在执行大小写重命名第二步失败时自动将临时文件回滚回原文件名，并在打开新文档后关闭旧 URI 的未脏残留标签；`t2sFile` 预保存原编辑器栏位、为大文件后台转换补充错误提示并彻底清理关闭预览标签后的会话状态；`BatchProcessor` 对后台已完成计算的大文件跳过主线程冗余切分。
- 升级 Pixiv / cool18 抓取引擎、网络安全与工作台面板体验：
  - Pixiv `parseInput` 改为按出现顺序单趟解析并兼容 `member.php?id=` 与多行裸数字 ID（`pixivGrabUser` 同步支持多行作者 ID）；`renderContent` 支持双方括号 `[[jumpuri:...]]`、修剪 `[[rb:...]]` 空格并避免 `[chapter:...]` 含内嵌括号被提前截断；`userWorks` 统一校验纯数字 ID；`downloadSeries` 在系列插章或调序后两阶段无损重排本地章节文件（同步更新 `.meta.json`、首行话数与 `_合并.txt`）；`checkUpdates` 自动检测本地章节或合集缺失并自愈补齐；异步「顺手抓全系列」完成后主动提示结果、处理 Auth 错误并刷新面板。
  - cool18 `bodyToText` 修复无全角缩进帖吞掉段首半角缩进及元信息行因双空格被错误拆行的缺陷；`extractThread` 增强标题/作者/`<pre>` 匹配容错；`buildMergedName` 识别 `【完】` 与末尾 `章完` 完结标记并过滤状态括号及全角范围；`Cool18Core` 增加输出目录越界与符号链接/目录联接拦截；`proxy.js` 扩充 `.local`、`198.18.0.0/15`、组播段与 SIIT/NAT64/6to4 内嵌私网地址拦截；HTTP/CONNECT 请求器补齐超时迟到 Socket 清理。
  - 面板 `postScrapeState` 增加异步序号防乱序覆盖，`jump` 将光标精准停留在首个非空白字符（不选中缩进空白）；目录搜索与 `chapterList` QuickPick 均支持通过阿拉伯数字编号直接定位汉字章节；「抓取历史」按本地时区格式化时间戳。

## 0.20.3

- 修复章节识别、卷章分类与双前缀号转汉字边界问题：修正同行「卷+章」（如 `第一卷 第一章 起风了`、`【卷2】 第5章`）被误判为独立卷导致缺章检查漏检与目录章数归零的连锁故障；支持括号包裹卷+章前缀的严格正则识别与 `scanLines` 分隔空格豁免，收紧 `Chapter` 正文长句过滤，并补齐「汉字卷号+阿拉伯章号」及紧贴括号双前缀一次转汉字与按行首卷自动分卷。
- 修复校对、预览、重命名与面板交互缺陷：补全 `Checker` 精确正文空格处数 `midCount` 与大文件防抖期 `pending` 状态防闪烁；重命名通过 `snapshotState`/`restoreState` 保留静音与诊断状态；`t2sFile` 预览确认改为先写回再关闭对比标签并确保原文件非 Preview 可见；扩充 `WORDISH_RE` 避免假名与全角英数误报短行/分隔线；修复面板静音下跳转箭头被误禁用、清空搜索框未重置滚动位置，以及 `Checker` 与 `extension.js` 关闭文档释放与旧配置联动。
- 加固网络请求、解码安全与 cool18/Pixiv 引擎：支持 HTTP `gzip`/`deflate`/`br` 流式解压与双端大小熔断，支持 IPv6 代理规范化并拦截公网重定向到私网/回环/IPv4-mapped IPv6 地址；拦截奇数截断及孤立代理项损坏 UTF-16 文件避免批处理破坏原文；修复 cool18 多层无编号子帖继承父卷并按槽宽递减防跨章溢出、扩充 `&emsp;` 与大小写命名实体、补抓新章合集自动递增另存不覆盖；补齐 Pixiv 元数据缺省章数翻页上限与改名 `.meta.json` 同步归档。
- 补全多项高频交互功能：支持 `checkChapters` 缺章/重号一键列表跳转与 `normalizeEllipsis` 孤立点号精准行列定位；批量整理前自动检测已打开未保存文件并支持先保存/跳过/取消；面板「已抓系列」新增续传检查与直达系列目录快捷按钮，增量更新与历史记录精准指向子目录并支持一键清空历史记录；命令面板抓取结束自动同步面板状态并过滤误吸普通数字文本。

## 0.20.2

- 扩充一繁多简与异形词分流判定：`鍊→链/炼`（`項鍊/鎖鍊/拉鍊` 转 `链`，`修鍊/鍛鍊/百鍊` 转 `炼`）、`畫→划/画`（`計畫/籌畫/企畫/規畫/策畫` 转 `划`，保护 `設計畫面` 等后字）、`彷彿→仿佛`、`傢俱→家具`、`海哩/英哩→海里/英里`、`要麽→要么`，并补齐衣字旁纯繁副词 `衹→只`（`U+8879`）。
- 修正日文新字体 `徴`/`麹`：严格纯繁模式保持 `徴` 不反向繁化为 `徵`，语境智能模式按 `徵` 规则分流；`麹` 直接收敛为 `曲`。
- 改进 `沈` 词界判定：放行 `沈思往事`、`沈浸於`、`沈澱法`、`沈積石`、`沈湎酒色`、`沈痛萬分`、`沈寂無聲`，同时继续拦截 `沈思遠` 等三字姓名。
- 修复预览确认异步死锁隐患：进入 `vscode.diff` 预览确认前释放转换计算锁并监听预览标签页关闭，即使通知被折叠或直接关闭预览标签也不会锁死后续转换，取代旧预览后点击迟到确认亦不会重复写回。

## 0.20.1

- 精修繁简引擎 `著` / `瀋` 边界判定：新增书名号前作者署名保护（`曹雪芹著《紅樓夢》` 保留 `著`）、收紧无标点行尾署名槽以解决 `還活著/正睡著` 等状态谓语漏转、细化 `V+著+作X` 连动区分（`忙著作戰` 转 `忙着作战` 而 `这本著作` 保留 `著`），并将 `瀋→沈` 归回确定性纯繁统计避免进入 `沈→沉` 语境分支。

## 0.20.0

- 重构繁体转简体引擎（`src/engine/zh-convert.js` 与 `scripts/gen-zh-data.js`）：彻底移除静态词库硬匹配（`PHRASES` / `EXTRA_PHRASES`）与污染正常文本的历史补丁，采用「确定性纯繁字形表 + `Intl.Segmenter` 分词与句法语境判定」两阶段架构，结合全文/行级繁简基调感知，杜绝 `打坏→打坯`、`沈思远→沉思远`、`大乾→大干`、`地祇→地只`、`远瞭→远了`、`茵藉→茵借` 及合法简体正字（`捱/薹/吒/袷/榘/濛`）误伤，并完成异体/日文新字体传递闭包链式收敛（`戱/薴/挙/渋/郷/鉱/闘/隣/隷`）。
- 升级 `novelToolkit.t2sFile` 交互体验：支持选择「语境智能转换 / 严格纯繁转换」双档模式与「VS Code 原生左右 Diff 预览确认后再应用 / 直接应用」，转换与预览等待期间均校验文档版本号防止覆盖并发编辑；「繁简转换清单」面板升级为「语境智能转换 / 纯繁字形转换 / 简繁共用字保留」三段式分类报告。
- 大文件后台线程（`AnalysisWorker`）同步升级为两阶段语境转换与双模式支持。

## 0.19.4

- 重写仓库中文自述文件（`README.md`）与英文自述文件（`README.en.md`），重构内容结构并采用对称的“朱墨工作台”信息架构，新增推荐六步校排 Mermaid 流程图、Pixiv 输出目录示例、全部 37 个命令与 32 项配置参数速查表。
- 校准文档说明与 `v0.19.3` 实际代码行为一致：补全检查未就绪/扫描中/失败/静音/通过状态区分、空白精确列区间跳转与计数对齐、小文件 100ms / 大文件 250ms 防抖与后台线程机制、繁简真专名保护清单、`unifyChapterNumbers` 双前缀转换与间隔号放行、Pixiv 异步系列跟进询问、强制重抓覆盖范围及代理/直连重排拦截说明。
- 本版仅更新文档与发行说明，不包含新的运行逻辑变更，运行逻辑沿用 0.19.3。

## 0.19.3

- 修复大文件首次打开、后台扫描期间或后台分析异常时，状态栏与面板误报 `✓` / `0`（已通过）的问题；引入已就绪/扫描中/失败状态区分，扫描完成后再显示通过状态。
- 修复空白跳转在章节标题行选中合法分隔空格而非脏空格、无行首空白仅含正文空格时状态栏误报“行首空白”，以及同行多处空格与面板计数不一致的问题；支持按诊断精确区间逐处前后跳转。
- 修复繁简转换二次保护将 400+ 个纯简体词计入「繁简转换清单」“词组保护”刷屏的问题，仅对二次运行确实会被破坏的专名补充保护条目。
- 修复 Pixiv 系列增量更新中途取消后再次运行（全部单章跳过时）不更新 `_合并.txt`、单篇触发“顺手抓全系列”弹窗期间占死全局任务锁及重复计数、面板勾选「强制重抓」对「作者全量…」不生效，以及 `CHAPTER_MARK_RE` 未识别括号包裹/繁体终章/带空格章节名导致重复冠名的问题。
- 修复 `unifyChapterNumbers` 对 `第 12 章` 保留不对称空格及同行 `第1卷 第12章` 需执行两次的问题；修复关闭 `keepBlankLines` 时对空文档执行合并换行不幂等、以及 `normalizeEllipsis` 误报 `蒙奇·D·路飞` / `3·15` 等含字母数字间隔号的问题。
- 修复 `sanitizeName`（cool18 / Pixiv）在先校验保留设备名后截断剥尾导致可退化为裸 `CON` 等保留名的问题；修复 cool18 正文残留 `<script>` / HTML 注释、未闭合 `<a>` 吞掉后续章节链、失败重排零间隔消耗配额，以及目录索引帖掩盖子章缺口的问题。
- 性能优化、网络加固与工程完善：小文件编辑增加 100ms 轻量防抖避开输入法组词高频重扫；优化 CONNECT 隧道超时清理与整次请求墙钟超时，直连重定向拦截本机回环/链路本地地址；补全面板标签页 WAI-ARIA 键盘切换；强化 `wiring-audit.js` 全目录配置与 `PUSH_TYPES` 双向审计，并改进 `scripts/update.js` 在多布局 Windows 环境下的 CLI 定位。

## 0.19.2

- 修复 `AnalysisWorker` 在旧工作线程异常置空后异步触发 `exit` 事件误杀新线程请求，以及 `postMessage` 同步抛错泄漏请求句柄的问题；后台切行统一兼容纯 `\r` 换行。
- 修复 Pixiv `Fetcher` 传入非法 `maxRetries`（`NaN`）陷入无限重试死循环的问题；代理解析拦截非 HTTP 协议与非法端口并标记配置错误（立即中止而不重试或误翻直连）；`extractCookie` 剔除换行等控制字符并支持大小写不敏感匹配 `PHPSESSID=`；cool18 与 Pixiv HTTP 响应流均增加 `aborted` 及 `res.complete === false` 截断拦截。
- 修复面板 cool18「按列表批量」在仅输入单个链接时被强行改为「爬全本」、前置校验失败误清「强制重抓」复选框、任务进度双倍重复推送及消息处理缺少异常兜底的问题；补全文件名铅笔图标，优化目录签名增量渲染与 $O(1)$ 当前章高亮。
- 修复 cool18 `buildMergedName` 在爬全本模式下错取 `cover.b` 截断多章合帖范围、`decodePage` 先试 GB18030 导致 Big5 页面乱码、`unescapeEntities` 还原控制字符实体，以及 `bodyToText` 把 `<pre>` 误匹配为 `<p>` 的问题。
- 修复文件重命名省略扩展名但主干名未变时误报同名冲突并支持大小写改名；修复 Pixiv 旧版无 `dir` manifest 中途取消续传丢失旧路径、Windows 下 `safePath` 盘符大小写越界误判，以及 `t2sFile` 写回失败时仍输出假转换清单且比较器非严格弱序的问题。
- 修复设置界面直接清空 `novelToolkit.cool18Proxy` / `pixivProxy` 无法直连的问题（显式设定新项即直接生效，未设置时才回退旧配置与默认代理）；`pixivSetCookie` 支持输入 `CLEAR` 清除私密 Cookie 并对齐字符校验。
- 修复 `chapterNumber` 漏提取 `第X部`、严格正则拒绝 6 字紧贴右括号标题、`scanLines` 误报卷+章双前缀分隔空格，以及批量遍历遇无权限子目录直接中断任务的问题；Pixiv 正文渲染新增兼容 `[jumpuri:标题 > URL]` 格式。
- 性能优化与交互提升：过滤 `output` 等非文稿变更及空变更触发面板与大文件判定；大文件双字节编码评分改为 64KB 流式采样；`normalizeEllipsis` 去掉逐行数组分配；`Checker` 移除多余整行缓存并复用大文件并发扫描；大文档稀疏行更新改用局部行替换；`jumpToLine` 精确选中正文汉字间或行尾空格列范围；大文件批量整理使用文件状态核对替代二次全量读取。

## 0.19.1

- 修复章节标题行（如 `第一章 初入江湖`、`第1话 初遇`）中章节标记后的正常分隔空格被误报为“正文汉字之间有空格”的问题；补齐正文空格检测的 CJK 扩展 A 区范围，并在行首空白提示中区分 `UTF-8 BOM` 字符。
- 修复切换至抓取日志或转换清单等 `output` 非文稿面板时污染 `panel.lastEditor` 的问题；修复状态栏在关闭自动检查、切换到非文稿视图或仅有引号配对问题时显示状态不准确的问题。
- 修复 Pixiv 系列抓取中途取消或存在失败章节后“检查更新”漏检未完成系列的问题，并在面板系列列表直观展示 `已存/总话数`；修复作者全量抓取将系列内失败章节降级当成独立单篇抓取，以及强制重抓对作者链接不生效的问题；章节改名重抓后自动归档旧文件名。
- 修复 cool18 `chapterKey` 在“卷号 + 括号区间”（如 `第二卷 (1-5)`）、显式章号区间（如 `第10章-第15章`）及“章前卷后”标题上丢失章号/卷号的问题，以及同章长版替换未同步更新区间终点掩盖缺章的问题。
- 修复 cool18 正文硬换行合并 `unwrapWrap` 吞掉连续英文换行空格及长帖 $O(N^2)$ 性能问题；放宽 `<a>` 链接解析以支持任意属性顺序与单双引号，补全作者与日期的 HTML 实体反转义，并支持 HTTP 重定向跟随。
- 修复 `mergeLines` 行内切分误吞行首半角/混排空格缩进、`quoteIssues` 漏检闭前开后错序引号及误报英文缩写撇号（如 `don’t`）、空文档执行“消除空白行”虚报消除、括号包裹卷号（如 `【卷1】`）无法转汉字，以及 `cnNumeral` 解析中文略位数字（如 `一百一二`、`一百二`）与 `廿/卅/卌` 的边界问题。
- 修复批量整理跳过“排版已规范的非 UTF-8 文件（GB18030 / Big5 / UTF-16）”未转码的问题，且不再向无 BOM 的 UTF-8 文件强制注入 BOM。
- 修复 Pixiv 请求层在收到 HTTP 5xx 时误将代理通道翻转为直连导致连接超时的问题；代理配置支持省略 `http://` 前缀及 `Proxy-Authorization` 鉴权。
- 优化大文档性能与交互：`isLargeDocument` 优先使用 `offsetAt` 零拷贝计算长度，避免按键时触发全量 `getText()`；大文件“繁体转简体”移入后台线程并校验文档版本；解耦正文编辑防抖与抓取状态 I/O，跳过无变更系列的 `_合并.txt` 重复生成，定制 `chapterPattern` 时不再叠加内置松散规则。

## 0.19.0

- 面板主题重做为“朱墨”：以墨色为主、朱色作批注，浅色“宣纸”（`#F4F0E6` · `#B03A28`）与深色“夜墨”（`#181715` · `#E2745D`），保留跟随 VS Code 与高对比度适配；主题按钮图标随当前模式显示自动 / 浅色 / 深色，切换时短暂提示。
- 精简页眉结构，顶栏直接放置“整理 / 抓取”标签与主题/设置按钮；任务栏改为单行，进度条贴在任务栏顶部，日志与历史改为图标按钮，失败结果以朱色状态点提示。
- 整理页重新布局：文件栏显示未保存圆点；“校对”改为三张计数卡（朱色问题数 / 绿色通过），自动检查暂停时显示“恢复检查”提示条；全部 11 个整理工具按“段落 / 文字 / 章节与批量”分组平铺，段落工具按推荐流程排序，整理区可折叠并记住状态。
- 目录占据剩余高度：卷标题吸顶，上一章 / 下一章 / 定位改为目录标题栏的图标按钮；搜索框支持回车跳到首个匹配、Esc 清空；光标移动时只滚动目录本身，不再带动整个面板。
- 面板宽度不小于 640px 时自动切换为“左侧工具栏 + 右侧全高目录”双栏布局；窄于 330px 时计数卡改为逐行排列。
- 抓取页去掉大标题，改为来源分段切换、Cookie 状态条、等宽链接输入框、主操作按钮及三格快捷入口（当前文件链接 / 作者全量或搜索 / 输出目录）；cool18 的“爬全本”与“按列表批量”并排；已抓系列以作品首字书脊展示。
- 同步更新中英文自述文件中的主题与界面说明，补充面板测试。

## 0.18.3

- 重写项目自述文件（`README.md`），并新增英文自述文件（`README.en.md`），采用统一头部导航、核心特性卡片、快速上手流程表、纸墨工作台说明、cool18/Pixiv 抓取说明及折叠速查区。
- 统一整理历史版本 Git 标签标注与全部 GitHub Releases 标题及中英双语发行说明。
- 本版仅更新文档与发行说明，不包含新的运行逻辑变更，运行逻辑沿用 0.18.2。

## 0.18.2

- 修复 Pixiv 文件原子写入在不支持硬链接的磁盘/环境下失败的问题，自动降级为独占新建并不覆盖已有文件；加强符号链接校验，拦截断链符号链接。
- 修复 Pixiv 在无 manifest 记录但磁盘已有同名文件时强制重抓不生效、取消抓取误记为章节失败，以及合并版读取数字型章节 ID 和作者降级抓取字典格式兼容问题。
- 修复面板在任务运行中点击抓取破坏取消按钮状态、前置校验失败提示被刷新擦除、Pixiv 代理默认展示与实际回退不一致，以及后台章节分析失败后永久缓存异常的问题。
- 修复 cool18 搜索在忙碌、取消或网络出错时误报“没有搜到”，以及文件夹标题含控制字符或尾随点号导致的问题；抓取等待改用统一可中断实现。
- 修复后台分析线程空闲退出后未自动重建、批量整理改写空文件及大文件主线程重复去缩进、大文件扫描过期误报文件类型已排除、重命名接受无主干名扩展名，以及部分章节号/卷号与 UTF-8 BOM 解码边界问题。
- 清理未使用的命令白名单项、死代码与过时注释引用，补充上述边界场景的回归测试。

## 0.18.1

- 修复 Pixiv 缺失章节补抓后没有回填 manifest 的边界问题，重启后仍能正确识别已补抓章节。
- 补充补抓记录在内存和磁盘上的一致性回归测试；包含 0.18.0 的全部数据保护、抓取修复与后台分析优化。

## 0.18.0

- Pixiv 新文件和目录包含作品/系列及作者 ID，隔离同名内容；manifest 使用相对路径并兼容旧系列记录。
- 强制重抓改为成功下载后备份替换，取消或失败时保留旧文件；拒绝输出目录之外及符号链接路径操作。
- 保留正常短正文，仅为空正文壳补抓；文件独占新建避免并发覆盖，系列进度分批原子保存并在任务退出时落盘。
- 批量整理优先保留合法 UTF-8，完善无 BOM UTF-16 识别；解码含替换字符或 NUL 时跳过原文件并记录复核清单。
- 合并换行保留章节边界，修复只拆段不写回，以及关闭缩进分段仍生效的问题。
- cool18 取消后保存已抓内容；重复帖继续遍历后续链接，卷号随分支继承，访问上限包含重复帖和失败后重新排队。
- cool18 非成功 HTTP 状态进入重试；搜索纳入统一任务锁与取消，零秒间隔可正确生效。
- Pixiv 按实际新增篇/章汇总结果，保留章节级失败；更新失败、取消和 Cookie 问题不再显示无更新。
- 修复繁简词组重复转换破坏专名，以及逐位中文、英文编号和大跨度缺章检查问题。
- 大文件诊断、目录和批量变换使用后台线程；按文档版本缓存目录与诊断，按文件状态缓存抓取列表。
- 配置变化即时刷新；限制重命名为同目录文件名，清理计时器、任务订阅和取消监听。
- 修复字表生成缺少输入时覆盖空表、带空格路径安装和测试临时目录残留；加强设置读取审计及边界回归。

## 0.17.0

- 面板采用“纸墨工作台”设计：暖白与松绿、配套深色主题，可选择跟随 VS Code 或手动切换。
- 整理页突出全文检查、问题跳转和四个常用操作，其他处理折叠收纳；章节目录支持搜索、分卷和当前章定位。
- 抓取页按 Pixiv / cool18 切换来源，统一任务进度、取消和结果显示；保留 Cookie、系列更新、输出目录及强制重抓。
- 删除独立编码检测、当前文件转码、编码自动识别设置及启动引导、批量转码命令与相关界面。保留批量整理和抓取所需的内部文本解码。
- 面板空白计数包含正文空格；修复当前文件链接抓取未携带强制重抓选项，以及命令启动的任务状态未同步到面板的问题。

## 0.16.8

- 更新自述文件：补齐正文空格、引号、批量备份、编码处理及强制重抓的使用说明。
- 按实际实现修正代理默认值与旧配置回退、cool18 合集命名、Pixiv ID 输入和增量更新条件的说明。
- 修正设置项中的代理、章节识别和并发说明，补充平台安装包选择。
- 删除贡献指南和失效引用；本机工作约定移出仓库，仅在本地保留。
- 复核仓库与安装包内容，排除本机配置、个人路径、凭据及临时产物。
- 整理 GitHub 发行版说明，明确安装方法与使用边界。本版更新文档和设置说明，运行逻辑沿用 0.16.7。

## 0.16.7

- 修复 Pixiv 面板「输出目录」按钮被消息白名单拦截的问题。
- 修复批量整理/转码无法取消：兼容 VS Code 取消令牌和 AbortSignal，文件之间让出事件循环，取消后完成当前文件即停止；防止多个批量任务同时运行。
- 修复同一行多处汉字间空格只标记第一处的问题，现在会逐处标记。
- 修复 Pixiv「作者全量」把裸作者 ID 当作单篇 ID 的问题；普通抓取中的裸 ID 仍按单篇处理。
- 补充面板 HTML 按钮白名单检查、实际命令接线及批量取消的回归测试。

## 0.16.6

- 面板：「增强处理」按钮组移到「一键整理」和「检查与跳转」之间
- **空白检查新增正文空格检测**（此前只检查行首缩进，正文里的空格一直查不到）：
  - 汉字之间的半角空格（"他 说"）→ 波浪线标记，可跳转
  - 行尾空格/制表符 → 波浪线标记，可跳转
  - 英文单词间、中英文之间的空格**不误报**（排版规范允许）
- 「空白」跳转（Alt+F8 / Shift+Alt+F8）现在覆盖行首缩进 + 正文空格
- 状态栏显示正文空格计数（如 `贴左:2 空格:3`）

## 0.16.5

- **误伤还原映射**（补救 v0.16.2 错误映射造成的历史损伤）：
  - 新增 13 个异体字还原映射：襃→褒、痺→痹、飜→翻、晄→晃、郞→郎、萠→萌、甁→瓶、愼→慎、敍→叙、硏→研、睪→睾、簷→檐、㩩→罗（含 槪→概、著→着 原有共 15 个可还原）
  - 新增 6 个还原词组：艺艺→芸芸、豫以→予以、沙家滨→沙家浜、滤剧/滤上/滤语→沪剧/沪上/沪语
  - 冲突值（滤/缺/豫/辨/艺/滨/罐/夹/丝/糖 本身是合法简体）无法映射还原，需用原文重转或重新抓取

## 0.16.4

- 词库扩充：OpenCC STCharacters（简→繁表）反查挖漏，新增 14 个台湾正字/异体字
  （暱→昵、菓→果、鎗→枪、燄→焰、瑯→琅、揹→背、甦→苏、籐→藤、荳→豆、隄→堤、拏→拿、斲→斫、蘗→檗、濬→浚）
- 新增保护词组：乾嘉/乾道（年号）、文徵明（人名）、宮商角徵羽（徵 zhǐ）
- 转换清单统计修正：恒等词组保护命中（合著→合著等，文本未变）不再计入替换总数，
  单列"词组保护 ×N 处"段；纯保护行不再计入"行变化"
- 新增 createChangeSummary() 聚合器（引擎层纯函数，可单测）

## 0.16.3

- **简体保护回归**：遍历 GB2312 字集检查额外简体字误转，保留测试中约定的转换例外；这不是对任意文本零误转的保证
  - 修复 `着→著` 反向转换（TWVariants 数据源方向搞反，简体"看着"会变"看著"）
  - 修复 `沪→滤`、`欠→缺`、`芸→艺`、`叙→敍` 等 40 个简体字误转（日文新字体与简体同形，生成器新增 GB2312 拦截，共拦 119 条）
  - 补全著系简体键词组保护：显著/著称/编著/译著/论著/遗著/专著/著录 等（此前简体"显著"会被转成"显着"）
  - 新增保护：哪吒/瞭哨/乾清宫/乾陵
- **转换清单**：执行 繁→简 后在「小说工具箱 · 繁简转换清单」输出面板展示明细——共替换多少处、每个字/词转换次数与行号（按次数排序，词组单独标记）
- 引擎新增 `t2sDetail()` API 返回逐处转换明细
- 词库微调：字表 3,651 → 3,616 对（移除 7 条反向映射 + 拦截 119 条简体同形，净减为安全让路）

## 0.16.2

- 字符表扩充 2,976 → 3,651 对：合并 OpenCC 变体数据源
  - CJK 兼容区字符 +453（U+F900 区，BIG5/GBK 转码残留，如 豈→岂）
  - 日文新字体 +216（pixiv 机翻残留，如 対→对、辺→边、亀→龟、栄→荣）
  - 台湾字形变体 +7
- 修复 儸 的错误映射：OpenCC 映射为生僻字 㑩，小说语境（侏儸紀）应为 罗
- 新增异体字 倐→倏
- 说明：貪/墮/畢/渾/棲/訣 已在 0.16.1 覆盖；倏/欸/譬喻 为简繁同形字，无需转换

## 0.16.1

- 繁→简转换升级为 OpenCC 全量字表（1,111 对 → 2,976 对），修复大量漏转（並/晉/賢/畢/鬆/揚/邇 等用户实测字全部覆盖）
- 歧义字按小说语境设定默认：著→着、祇→只、瞭→了；著作/著名/神祇/瞭望/乾坤/乾隆/回覆 等 480+ 词组保护不被误转
- 甚麼→什么、覆蓋→覆盖、藉著→借着 等词组层补全
- 数据由 `scripts/gen-zh-data.js` 从 OpenCC（Apache-2.0）生成，可重复生成
- 词组匹配改为按首字分桶 + 长词优先，大文件无全表扫描

## 0.16.0

- 基于 open-claude-ui 的 Claude CDS 令牌重做面板 UI（陶土橙、暖灰表面、发丝边框、弹簧动效）
- 深浅色跟随 VSCode 主题
- 去掉面板 emoji，改为内联 SVG 与纯文本

## 0.15.0

- 架构重构：`extension.js` 拆分为 `src/commands/` 按领域模块 + `src/core/editor.js`
- 抓取优化：可中断指数退避重试、失败页重排队、默认间隔 1.0s ±20% 抖动、广告行保守清理
- 文本整理：智能合并段落、缩进规范化、章节前空行折叠、嵌套引号转换
- 章节识别：允许标题内 `！？…`、放宽长度、上下文兜底识别中等长度标题
- 新增设置：`smartParagraphs` / `indentNormalizeExisting` / `cool18MaxRetries` / `scrapeCleanAds`

## 0.14.0

- 初始公开基线：贴左检查、排版整理、章节导航、cool18/Pixiv 抓取、面板
