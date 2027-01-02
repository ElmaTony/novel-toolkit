'use strict';

// 识别不依赖 vscode; cool18/parse 的中文数字解析为纯函数, 供编号提取复用
const { cnNumeral } = require('./cool18/parse');

// 章节行 = 整行只有章节标记 + 短标题。防正文误判的关键不在单一长度, 而在:
//   1) 标题段不得跨过句末标点（。！？；…） —— 正文句子很快会遇到
//   2) 紧贴标题（无空格）上限 6 字且其后必须是行尾/句末标点 —— "第一节课数学课"这类碎句放行,
//      "第二节课正是数学课，铃声……"里逗号后还有内容, 行尾锚点匹配不上
//   3) 空格分隔的标题上限 30 字（长标题不再被截）
//   4) 编号 1~9 位（覆盖 第一千零二十四章 这类长数字）, 且允许 第 12 章 式空格
//   5) 容忍整行被 【】（）[] 包裹, Chapter 大小写, 繁体 終章/後記/尾聲
const NUM_CHARS = '〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟0-9０-９';
// 标题尾部规则 v4:
//   - 空格或明确标题分隔符（：:·—–）分隔的标题放宽到 40 字，允许 ！？…（章节标题常见），但仍禁止 。；
//   - 无空格紧贴标题保留 6 字上限，避免把正文句子当成章节名；
//   - 6 字以上的无空格标题以及带行尾单句号“。”的独立标题由 chapterEntries 的上下文候选逻辑兜底。
const TITLE_TAIL = '(?:(?:[ \\t\\u3000]+|[：:·・—–]+\\s*)[^。；\\n]{0,40}|[^。；\\n\\s]{0,6}(?![^。；\\s\\]】）)]))?';
const BOOK_PREFIX_INNER_GUARD = '(?!\\s*(?:第\\s*[' + NUM_CHARS + ']{1,9}\\s*[章节節卷巻回部集话話幕篇]|[卷巻][' + NUM_CHARS + ']{1,9}))';
const BOOK_PREFIX_OPT = '(?:[【《]' + BOOK_PREFIX_INNER_GUARD + '[^】》\\n]{1,36}[】》]\\s*)?';
const BARE_BOOK_PREFIX_OPT = '(?:[^。！？!?；，,“”‘’「」『』【】《》\\n]{1,24}(?:[ \\t\\u3000]+|[·・|｜/／\\-—–]\\s*)|[^。！？!?；，,“”‘’「」『』【】《》\\n]{0,18}(?:[0-9０-９]|[編编篇卷巻部]))?';
const UNIT_PREFIX_OPT = '(?:(?:单元|單元)\\s*[' + NUM_CHARS + ']{1,6}\\s+)?';
const VOL_PART_OPT = '(?:\\s*[\\[【（(][^\\]】）)\\n]{1,6}[\\]】）)])?';
const PART_BOOK_OPT = '(?:\\s*[:：]?\\s*[《【][^》】\\n]{1,30}[》】])?';
const VOL_SEP_CLASS = '[·・：:—–\\-|｜/／]';
const SPECIAL_CHAP_BOUNDED = '(?:前言|前传|前傳|后传|後傳|前篇|中篇|后篇|後篇|上篇|下篇|前編|中編|後編|上編|下編|间章|間章|幕间|幕間|闲话|閑話|外传|外傳|外伝|プロローグ|エピローグ|あとがき|前書き|後書き)(?=$|[\\s:：·・—–\\-…⋯（）()【】\\[\\]「」『』《》0-9０-９])';
const SPECIAL_CHAP_OPEN = '(?:序[ \\t\\u3000]?章|序言|楔子|引子|尾声|终[ \\t\\u3000]?章|最终章|最終章|最终话|最終話|最终回|最終回|终幕|終幕|后[ \\t\\u3000]?记|番外編|番外编|番[ \\t\\u3000]?外|終[ \\t\\u3000]?章|後[ \\t\\u3000]?記|尾聲)';
const VOL_SUBTITLE_GUARD = '(?!第\\s*[' + NUM_CHARS + ']{1,9}\\s*[章节節回部集话話幕篇]|' + SPECIAL_CHAP_OPEN + '|' + SPECIAL_CHAP_BOUNDED + ')';
const VOL_SUBTITLE_OPT = '(?:\\s*[《【（(][^》】）)\\n]{1,24}[》】）)]|(?:\\s*' + VOL_SEP_CLASS + '\\s*|\\s+)' + VOL_SUBTITLE_GUARD + '[^。！？；\\n\\s·・：:—–\\-|｜/／]{1,16})?';
const VOL_AFTER_SEP_OPT = '(?:\\s*' + VOL_SEP_CLASS + '\\s*|\\s*)';
const VOL_PREFIX_OPT = '(?:(?:[\\[【（(]\\s*)?(?:第\\s*[' + NUM_CHARS + ']{1,9}\\s*[卷巻](?![章节節话話回集部幕篇])' + VOL_SUBTITLE_OPT + '|[卷巻][' + NUM_CHARS + ']{1,9}' + VOL_SUBTITLE_OPT + '|第\\s*[' + NUM_CHARS + ']{1,9}\\s*部' + PART_BOOK_OPT + ')(?:\\s*[\\]】）)])?' + VOL_PART_OPT + VOL_AFTER_SEP_OPT + ')?';
const EN_CHAP_HEAD = '(?:(?:Chapter|CHAPTER|chapter|Episode|EPISODE|episode|EP|ep|Ch|CH|ch|Part|PART|part|Act|ACT|act|Vol|VOL|vol|Volume|VOLUME|volume)(?:(?:\\.?\\s*[:：]\\s*|\\.\\s*|\\s+)(?:#?\\d+(?:[.\\-]\\d+)?|(?:Prologue|PROLOGUE|prologue|Epilogue|EPILOGUE|epilogue|Interlude|INTERLUDE|interlude|EX|Ex|ex)(?=$|[\\s:：\\-—–(（【\\[]))|#?\\d+(?:[.\\-]\\d+)?)|(?:Prologue|PROLOGUE|prologue|Epilogue|EPILOGUE|epilogue|Interlude|INTERLUDE|interlude)(?=$|[\\s:：\\-—–]))';
const BARE_NUM_CHAP_HEAD = '(?:[0-9０-９]{1,4}|[〇零一二三四五六七八九两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖]*[十百千拾佰仟廿卅卌][〇零一二三四五六七八九十百千拾佰仟两兩壹贰貳叁參肆伍陆陸柒捌玖]{0,7})\\s*[章节節回话話幕](?=$|[\\s:：·・—–\\-（(【\\[『「《])';
const CHAP_NUM_RANGE_OPT = '(?:\\s*[-~～至到]+\\s*第?\\s*[' + NUM_CHARS + ']{1,9})?';
const SPECIAL_TITLE_TAIL = '(?:\\s*[\\]】）)]\\s*[^。；\\n]{0,48}|(?:[ \\t\\u3000]+|[：:·・—–\\-]+\\s*)[^。；\\n]{0,48}|[^。；\\n]{0,20})';
const DEFAULT_CHAPTER_PATTERN = '^\\s*' + BOOK_PREFIX_OPT + VOL_PREFIX_OPT + '(?:[\\[【（(]\\s*)?' + UNIT_PREFIX_OPT + '(?:'
  + BARE_BOOK_PREFIX_OPT + '第\\s*[' + NUM_CHARS + ']{1,9}' + CHAP_NUM_RANGE_OPT + '\\s*[章节節卷巻回部集话話幕篇](?:\\s*[\\]】）)])?' + TITLE_TAIL
  + '|' + BARE_NUM_CHAP_HEAD + '(?:\\s*[\\]】）)])?' + TITLE_TAIL
  + '|[卷巻][' + NUM_CHARS + ']{1,9}(?:\\s*[\\]】）)])?' + TITLE_TAIL
  + '|(?:' + SPECIAL_CHAP_OPEN + '|' + SPECIAL_CHAP_BOUNDED + ')' + SPECIAL_TITLE_TAIL
  + '|(?:' + EN_CHAP_HEAD + ')(?:\\s*[\\]】）)])?\\s*[^。；\\n]{0,48}'
  + ')\\s*(?:[\\]】）)]\\s*)?$';

// 中等长度章节候选: 严格正则漏掉时，用“章节标记 + 上下文”兜底。
// 只接受标题特征明显、或明显独立成行的候选，避免把“第二节课开始了……”当章节。
const LOOSE_HEAD_RE = new RegExp(
  '^\\s*' + BOOK_PREFIX_OPT + VOL_PREFIX_OPT + '(?:[\\[【（(]\\s*)?' + UNIT_PREFIX_OPT + '('
  + BARE_BOOK_PREFIX_OPT + '第\\s*[' + NUM_CHARS + ']{1,9}' + CHAP_NUM_RANGE_OPT + '\\s*[章节節卷巻回部集话話幕篇]'
  + '|' + BARE_NUM_CHAP_HEAD
  + '|[卷巻][' + NUM_CHARS + ']{1,9}'
  + '|' + SPECIAL_CHAP_OPEN
  + '|' + SPECIAL_CHAP_BOUNDED
  + '|' + EN_CHAP_HEAD
  + ')([^\\n]*)$'
);
const TITLE_PUNCT_RE = /[：:·—–\-（）()【】「」『』“”‘’《》]/;
const BODY_START_RE = /^(?:课|天|次|个|些|位|名|种|样|时|刻|年|月|日|周|秒|分|小时|会儿|文章|论文|报道|帖子|日记|故事|小说|开始|结束|之后|以前|的|是|有|在|我|你|他|她|它|我们|你们|他们|大家|老师|同学)/;
const STRICT_CHAP_BODY_START_RE = /^(?:课|天|次|个|些|位|名|种|样|时|刻|年|月|日|周|秒|分|小时|会儿|的|之后|以前)/;

const isBlank = (s) => String(s || '').trim() === '';

// 返回 { tail, endsWithPeriod } 或 null；tail 已去掉包裹括号与首尾空白
const PERIOD_SHORT_SUFFIX_RE = /。(?:\s*(?:[0-9０-９]{1,4}|[①-⑳])(?:\s*[·・\-—–\s]*(?:完[结結]?|上|中|下|前|后|後))?|\s*[（(\[【](?:完[结結]?|上|中|下|前|后|後|[0-9０-９]{1,4})[）)\]】])?$/;

function looseChapterTail(line) {
  const m = String(line || '').match(LOOSE_HEAD_RE);
  if (!m) { return null; }
  const head = m[1] || '';
  const rawTail = m[2] || '';
  const hasExplicitSep = /^\s*(?:[\]】）)]\s*)?(?:[ \t\u3000]|[：:·—–\-])/.test(rawTail);
  const isStrictChapterHead = /^第\s*[\s\S]*[章回话話集幕]$/.test(head);
  let tail = rawTail.trim().replace(/^\s*[\]】）)]\s*/, '').replace(/\s*(?:[\]】）)]\s*)?$/, '').trim();
  if (!tail) { return { tail: '', endsWithPeriod: false, hasExplicitSep, isStrictChapterHead }; }
  if (tail.length > 48) { return null; }
  // 行尾单句号（及书名以句号收尾后紧跟短序号如 "…である。2" / "…である。10・完"）或明确编号章名（第N章/回/话/集/幕）含单个句内句号的短标题（如 "第251章 是吗？是吗。是…"，≤24字）仅对带明确分隔符的编号章放行；分号与超长多句严格拦截
  const endsWithPeriod = PERIOD_SHORT_SUFFIX_RE.test(tail);
  const coreTail = endsWithPeriod ? tail.replace(PERIOD_SHORT_SUFFIX_RE, '').trim() : tail;
  if (/；/.test(coreTail)) { return null; }
  const innerPeriods = (coreTail.match(/。/g) || []).length;
  let hasInnerPeriod = false;
  if (innerPeriods > 0) {
    if (innerPeriods > 1 || !isStrictChapterHead || !hasExplicitSep || tail.length > 24) { return null; }
    hasInnerPeriod = true;
  }
  if (endsWithPeriod) {
    const isNumberedHead = /^第\s*[\s\S]*[章节節回部集话話幕篇]$/.test(head);
    if (!isNumberedHead || !hasExplicitSep || !coreTail) { return null; }
  }
  // ！？… 在无分隔符时只允许出现在标题末尾；已有明确标题分隔符（如 第七回——闖入！猛鬼廢校！上！）时允许标题内含 ！？
  if (!hasExplicitSep && /[！？…](?![！？…\s"'”’」』】）)\]]*$)/.test(coreTail)) { return null; }
  return { tail, endsWithPeriod: endsWithPeriod || hasInnerPeriod, hasInnerPeriod, hasExplicitSep, isStrictChapterHead, coreAfterSep: coreTail.replace(/^[：:·—–\-\s]+/, '').trim() };
}

function isLooseChapterLine(lines, i, cand) {
  if (!cand) { return false; }
  const prev = i > 0 ? lines[i - 1] : '';
  const next = i < lines.length - 1 ? lines[i + 1] : '';
  const blankAround = isBlank(prev) || isBlank(next);
  const neighborLong = (prev.trim().length >= 50) || (next.trim().length >= 50);
  const neighborIndented = !/^\s/.test(String(lines[i] || '')) && (/^[\u3000\u2003]/.test(prev) || /^[\u3000\u2003]/.test(next));
  const standalone = blankAround || neighborLong || neighborIndented;
  const hasTitlePunct = TITLE_PUNCT_RE.test(cand.tail);
  // 明显的正文口吻（“第二节课开始了……”“第一节 老师讲完了课。”）直接拒绝；明确大章单位（第N章/回/话/集/幕）+ 明确分隔符允许以代词/动词开头的短标题（如 “第251章 是吗？是吗。是…”）
  const bodyRe = (cand.hasExplicitSep && cand.isStrictChapterHead) ? STRICT_CHAP_BODY_START_RE : BODY_START_RE;
  if (bodyRe.test(cand.tail) || (cand.coreAfterSep && bodyRe.test(cand.coreAfterSep))) { return false; }
  if (cand.hasInnerPeriod) {
    return standalone;
  }
  if (cand.endsWithPeriod) {
    return standalone || (hasTitlePunct && cand.tail.length <= 24);
  }
  if (standalone) { return true; }
  if (hasTitlePunct && cand.tail.length <= 30) { return true; }
  return cand.tail.length <= 8;
}

// 编译结果按模式串缓存: 面板每次防抖更新都会调 buildChapterRegex，避免重复编译
const _regexCache = new Map();
const _invalidPatterns = new Set();

function buildChapterRegex(pattern) {
  const key = String(pattern || '').trim();
  let re = _regexCache.get(key);
  if (re) {
    return re;
  }
  let invalid = false;
  try {
    re = new RegExp(key || DEFAULT_CHAPTER_PATTERN);
  } catch (e) {
    invalid = true;
    re = new RegExp(DEFAULT_CHAPTER_PATTERN);
  }
  if (_regexCache.size >= 64) {
    const oldest = _regexCache.keys().next().value;
    if (oldest !== undefined) {
      _regexCache.delete(oldest);
      _invalidPatterns.delete(oldest);
    }
  }
  if (invalid) {
    _invalidPatterns.add(key);
  } else {
    _invalidPatterns.delete(key);
  }
  _regexCache.set(key, re);
  return re;
}

// 返回所有章节名所在行号（升序）
function chapterLines(lines, pattern) {
  return chapterEntries(lines, pattern).map((e) => e.line);
}

// 卷-章两级结构: 独立卷行（第一卷/卷二/【第一卷】/第 1 卷/第一巻）标记 kind='volume', 同行卷+章（第一卷 第一章 / 第一卷·石角一期 第一章 / 第一卷之一 / 第一部《卷名》第一章）标记 kind='chapter'
const LEADING_VOLUME_RE = /^\s*(?:[\[【（(]\s*)?(?:第\s*([〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟0-9０-９]{1,9})\s*[卷巻](?![章节節话話回集部幕篇])|[卷巻]([〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟0-9０-９]{1,9}))/;
const LEADING_PART_WITH_CHAP_RE = new RegExp('^\\s*(?:[\\[【（(]\\s*)?第\\s*([' + NUM_CHARS + ']{1,9})\\s*部' + PART_BOOK_OPT + '(?=\\s*(?:[\\]】）)]\\s*)?(?:[\\[【（(]\\s*)?第\\s*[' + NUM_CHARS + ']{1,9}\\s*[章节節回话話幕篇])');
const LEADING_STANDALONE_PART_RE = new RegExp('^\\s*(?:[\\[【（(]\\s*)?第\\s*([' + NUM_CHARS + ']{1,9})\\s*部(?![章节節话話回集卷巻幕篇])');
const AFTER_VOL_CHAP_START_RE = new RegExp('^\\s*(?:[\\]】）)]\\s*)?(?:\\s*[\\[【（(][^\\]】）)\\n]{1,6}[\\]】）)]\\s*)?' + VOL_SUBTITLE_OPT + '(?:\\s*' + VOL_SEP_CLASS + '\\s*|\\s*)(?:[\\[【（(]\\s*)?(?:第\\s*[' + NUM_CHARS + ']{1,9}\\s*[章节節回部集话話幕篇]|之[' + NUM_CHARS + ']{1,6}(?=$|[\\s:：·・—–\\-（(【\\[])|\\d{1,3}\\.\\d{1,4}(?=$|[\\s:：·・—–\\-])|' + SPECIAL_CHAP_OPEN + '|' + SPECIAL_CHAP_BOUNDED + '|(?:' + EN_CHAP_HEAD + '))');
// 章节结束落款过滤（如【第二章 《跟隨者》 全章完】、（第一章〈最後的舞台〉 完）、【第一章 特例措置と、不遜なる同居人 了】、【第一部 《命運女神》 完結】、（第一章完）），
// 严格要求整行被单一成对括号包裹且以完结收尾词结尾，不误杀“第28章（完结）”“【书名】第28章（完结）”“【第一章】”
const CLOSING_BANNER_WRAPPED_RE = /^\s*(?:【[^】\n]+】|（[^）\n]+）|\([^)\n]+\)|\[[^\]\n]+\])\s*$/;
const CLOSING_BANNER_TAIL_RE = new RegExp('(?:(?:全章|本章|本卷|本部|全卷|全文)完[结結]?|全[剧劇][终終]|[剧劇][终終]|(?:[\\s\\u3000:：·—–―\\-》】〉」』）)]|第\\s*[' + NUM_CHARS + ']{1,9}\\s*[章节節卷巻回部集话話幕篇])(?:完(?:[结結])?|了|終|终|おわり|END|Fin))\\s*[】）)\\]]\\s*$', 'i');
// 无括号章尾完结落款（如 第八十八章　完 / 第一章 全章完 / 第一章：第一話「村の朝」――完）：
// 含明确“全章完/本章完/剧终”或明确破折号收尾（――完/——了/— END）时直接过滤；仅“第N章 完/完结”时仅当紧随同编号章之后才过滤，避免误杀独立“第28章 完”标题
const UNWRAPPED_CLOSING_RE = new RegExp('^\\s*第\\s*([' + NUM_CHARS + ']{1,9})\\s*[章节節回部集话話幕篇]\\s+(?:(全章|本章|本卷|本部|全卷|全文)完[结結]?|(全?[剧劇][终終])|完[结結]?(?:\\s+(未完)?(待[续續])[.。…⋯]*)?)\\s*$');
const UNWRAPPED_DASH_CLOSING_RE = new RegExp('^\\s*' + BOOK_PREFIX_OPT + VOL_PREFIX_OPT + '(?:第\\s*[' + NUM_CHARS + ']{1,9}\\s*[章节節卷巻回部集话話幕篇]|[卷巻][' + NUM_CHARS + ']{1,9})[^\\n。；]{0,48}(?:[—–―\\-]{2,}|\\s+[—–―\\-]\\s*)\\s*(?:(?:全章|本章|本卷|本部|全卷|全文)?完(?:[结結]|本)?|全?[剧劇][终終]|了|終|终|おわり|END|Fin)\\s*$', 'i');
const STANDALONE_END_MARKER_RE = /^\s*(?:[-—–─━═=~～*＊]{1,8}\s*)?(?:[（(\[【]\s*)?(?:全文完|全章完|本章完|本卷完|本部完|全剧终|全劇終|剧终|劇終|完结|完結|完)(?:\s*[）)\]】])?(?:\s*[-—–─━═=~～*＊]{1,8})?\s*$/;
const STANDALONE_RANGE_CHAP_RE = new RegExp('^\\s*(?:[\\[【（(]\\s*)?第\\s*[' + NUM_CHARS + ']{1,9}\\s*[-~～至到]+\\s*第?\\s*[' + NUM_CHARS + ']{1,9}\\s*[章节節回话話幕篇](?:\\s*[\\]】）)])?(?:\\s|$)');
const FINE_CHAPTER_UNIT_RE = new RegExp('(?:第\\s*[' + NUM_CHARS + ']{1,9}\\s*[章节節回话話幕篇]|^\\s*' + BARE_NUM_CHAP_HEAD + '|(?:' + EN_CHAP_HEAD + '))');
const CN_SUPER_CHAP_RE = /^\s*第\s*[〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟]{1,8}\s*章/;
const ARABIC_SUB_FIRST_CHAP_RE = /^\s*第\s*0*1\s*[章节節回话話](?:$|[\s:：·・—–\-（(【\[])/;
const SUPER_ZHANG_HEAD_RE = new RegExp('^\\s*(?:[\\[【（(]\\s*)?(?:第\\s*[' + NUM_CHARS + ']{1,9}\\s*章|(?:chapter|part|vol|volume)\\.?[\\s:：]*\\d+-\\d+)(?:\\s*[\\]】）)])?(?:$|[\\s:：·・—–\\-「『《【（(])', 'i');
const SUB_HUA_JIE_HEAD_RE = new RegExp('^\\s*(?:[\\[【（(]\\s*)?(?:第\\s*[' + NUM_CHARS + ']{1,9}|[0-9０-９]{1,4})\\s*[节節话話](?:\\s*[\\]】）)])?(?:$|[\\s:：·・—–\\-「『《【（(])');

function isTrailingClosingChapter(lines, idx, lastChapterNum, candidateTitle) {
  if (lastChapterNum === null) return false;
  const candNum = chapterNumber(candidateTitle);
  if (candNum !== null && candNum > lastChapterNum) return false;
  // 跳过最多 1 个空行检查紧随其后是否为独立完结落款行（如 —— 完 —— / （完） / 全文完）
  let endLineIdx = -1;
  for (let j = idx + 1; j <= Math.min(lines.length - 1, idx + 2); j++) {
    const t = String(lines[j] || '').trim();
    if (!t) continue;
    if (STANDALONE_END_MARKER_RE.test(t)) endLineIdx = j;
    break;
  }
  if (endLineIdx < 0) return false;
  // 确认该完结落款行后没有正常长正文段落（防止误杀真正新开一章）
  let checkedNonBlank = 0;
  for (let j = endLineIdx + 1; j < lines.length && checkedNonBlank < 5; j++) {
    const t = String(lines[j] || '').trim();
    if (!t) continue;
    checkedNonBlank++;
    if (t.length >= 40 || /[。！？]/.test(t)) return false;
  }
  return true;
}

function isChapterClosingBanner(line) {
  const s = String(line || '');
  return CLOSING_BANNER_WRAPPED_RE.test(s) && CLOSING_BANNER_TAIL_RE.test(s);
}

function parseVolumeToken(raw) {
  if (!raw) return null;
  const normalized = String(raw).replace(/[０-９]/g, (c) => FW_DIG_MAP[c]);
  if (/^\d+$/.test(normalized)) return Number(normalized);
  if (/^[零〇]+$/.test(normalized)) return 0;
  const n = cnNumeral(normalized);
  return n > 0 ? n : null;
}

function extractLeadingVolume(line, allowStandalonePart = false) {
  const s = String(line || '').replace(BOOK_PREFIX_STRIP_RE, '');
  let m = s.match(LEADING_VOLUME_RE);
  if (m) {
    return { vol: parseVolumeToken(m[1] || m[2]), rest: s.slice(m[0].length) };
  }
  m = s.match(LEADING_PART_WITH_CHAP_RE);
  if (m) {
    return { vol: parseVolumeToken(m[1]), rest: s.slice(m[0].length), isPartPrefix: true };
  }
  if (allowStandalonePart) {
    m = s.match(LEADING_STANDALONE_PART_RE);
    if (m) {
      return { vol: parseVolumeToken(m[1]), rest: s.slice(m[0].length), isStandalonePart: true };
    }
  }
  return null;
}

function isStandaloneVolumeLine(line) {
  const hit = extractLeadingVolume(line);
  if (!hit || hit.isPartPrefix) return false;
  return !AFTER_VOL_CHAP_START_RE.test(hit.rest);
}

function chapterEntries(lines, pattern) {
  const key = String(pattern || '').trim();
  const re = buildChapterRegex(key);
  const useLooseFallback = !key || _invalidPatterns.has(key);
  const out = [];
  let lastChapterNum = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (useLooseFallback && isChapterClosingBanner(line)) continue;
    if (useLooseFallback && UNWRAPPED_DASH_CLOSING_RE.test(line)) continue;
    if (useLooseFallback) {
      const um = line.match(UNWRAPPED_CLOSING_RE);
      if (um) {
        const closeNum = parseChapterNumToken(um[1]);
        if (um[2] || um[3] || um[5] || (closeNum !== null && closeNum === lastChapterNum)) {
          continue;
        }
      }
    }
    let ok = re.test(line);
    if (!ok && useLooseFallback) {
      const cand = looseChapterTail(line);
      ok = isLooseChapterLine(lines, i, cand);
    }
    if (ok) {
      const title = line.trim().slice(0, 80) || ('第 ' + (i + 1) + ' 行');
      if (useLooseFallback && isTrailingClosingChapter(lines, i, lastChapterNum, title)) {
        continue;
      }
      const kind = isStandaloneVolumeLine(line) ? 'volume' : 'chapter';
      if (kind === 'chapter') {
        const num = chapterNumber(title);
        if (num !== null) lastChapterNum = num;
      }
      out.push({ line: i, title, kind });
    }
  }
  // 当文档同时存在细粒度单章（第X章/节/回/话/幕/篇 或 Chapter/Act 等）时，
  // 独立“第X部”标题行与多章合集范围头（如 第6~10章 / 第11~15章）升级为分卷/合集节点，防止与细粒度单章冲突误报乱序/重复
  if (useLooseFallback && out.length > 1 && out.some((e) => e.kind === 'chapter' && FINE_CHAPTER_UNIT_RE.test(e.title) && !STANDALONE_RANGE_CHAP_RE.test(e.title.replace(BOOK_PREFIX_STRIP_RE, '')))) {
    for (const e of out) {
      if (e.kind !== 'chapter') continue;
      const stripped = e.title.replace(BOOK_PREFIX_STRIP_RE, '');
      if (STANDALONE_RANGE_CHAP_RE.test(stripped)) {
        e.kind = 'volume';
        continue;
      }
      const partHit = extractLeadingVolume(e.title, true);
      if (partHit && partHit.isStandalonePart && !AFTER_VOL_CHAP_START_RE.test(partHit.rest)) {
        e.kind = 'volume';
      }
    }
    // 识别“汉字大章（第一章：…）紧邻阿拉伯细章（第1章 …）”的大章套细章结构（至少 2 组且大章号递增），将外层大章升级为分卷节点
    const superCandidates = [];
    for (let k = 0; k < out.length - 1; k++) {
      const cur = out[k];
      const nxt = out[k + 1];
      if (cur.kind !== 'chapter' || nxt.kind !== 'chapter') continue;
      if (nxt.line - cur.line > 2) continue;
      if (nxt.line - cur.line === 2 && String(lines[cur.line + 1] || '').trim() !== '') continue;
      if (!CN_SUPER_CHAP_RE.test(cur.title) || !ARABIC_SUB_FIRST_CHAP_RE.test(nxt.title)) continue;
      const superNum = chapterNumber(cur.title);
      if (superNum !== null && superNum > 0) {
        superCandidates.push({ entry: cur, num: superNum });
      }
    }
    if (superCandidates.length >= 2) {
      let strictlyIncreasing = true;
      for (let k = 1; k < superCandidates.length; k++) {
        if (superCandidates[k].num <= superCandidates[k - 1].num) {
          strictlyIncreasing = false;
          break;
        }
      }
      if (strictlyIncreasing) {
        for (const item of superCandidates) item.entry.kind = 'volume';
      }
    }
    // 识别“大章（第X章）紧邻细话/细节（第Y話/话/节/節）”的双层结构（常见于日轻与连载合集），将紧贴细话/节的大章升级为分卷节点
    const fineSubCount = out.filter((e) => e.kind === 'chapter' && SUB_HUA_JIE_HEAD_RE.test(e.title.replace(BOOK_PREFIX_STRIP_RE, ''))).length;
    if (fineSubCount >= 2) {
      for (let k = 0; k < out.length - 1; k++) {
        const cur = out[k];
        const nxt = out[k + 1];
        if (cur.kind !== 'chapter' || nxt.kind !== 'chapter') continue;
        if (nxt.line - cur.line > 2) continue;
        if (nxt.line - cur.line === 2 && String(lines[cur.line + 1] || '').trim() !== '') continue;
        const curStripped = cur.title.replace(BOOK_PREFIX_STRIP_RE, '');
        const nxtStripped = nxt.title.replace(BOOK_PREFIX_STRIP_RE, '');
        if (SUPER_ZHANG_HEAD_RE.test(curStripped) && SUB_HUA_JIE_HEAD_RE.test(nxtStripped)) {
          cur.kind = 'volume';
        }
      }
    }
  }
  return out;
}

// ---------- 章节号统一（阿拉伯 → 汉字） ----------

const CN_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const CN_UNITS = ['', '十', '百', '千'];
const CN_GROUPS = ['', '万', '亿'];
const FW_DIGITS = { '０': 0, '１': 1, '２': 2, '３': 3, '４': 4, '５': 5, '６': 6, '７': 7, '８': 8, '９': 9 };

// 整数 → 汉字数字（小写: 一二三…十百千万亿）。
// 规则: 末尾零不写（110→一百一十）；数中间的零只补一个（105→一百零一）；
// 万/亿组缺千位时跨组补零（10001→一万零一）；10~19 开头不写"一"（10→十、12→十二）。
function numToCn(num) {
  const n = Number(num);
  if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n) || n >= 1e12) { return ''; }
  if (n === 0) { return '零'; }
  const groups = [];
  let v = n;
  while (v > 0) { groups.push(v % 10000); v = Math.floor(v / 10000); }
  const parts = []; // 从高到低 [{ g, seg, out }]
  for (let g = groups.length - 1; g >= 0; g--) {
    const seg = groups[g];
    if (seg === 0) { continue; } // 整组为零: 不输出, 跨组零在拼接时按需补
    let segOut = '';
    for (let i = 3; i >= 0; i--) {
      const d = Math.floor(seg / Math.pow(10, i)) % 10;
      if (d === 0) {
        if (segOut && !segOut.endsWith('零')) { segOut += '零'; }
      } else {
        segOut += CN_DIGITS[d] + CN_UNITS[i];
      }
    }
    segOut = segOut.replace(/零+$/, '');
    parts.push({ g, seg, out: segOut + CN_GROUPS[g] });
  }
  let res = '';
  for (let i = 0; i < parts.length; i++) {
    if (i > 0 && (parts[i - 1].g - parts[i].g > 1 || parts[i].seg < 1000)) { res += '零'; } // 跨空组或本组无千位 → 补零
    res += parts[i].out;
  }
  if (res.startsWith('一十')) { res = res.slice(1); }
  return res;
}

// 第N+单位（第123章 / 第 12 章 / 第４５卷…）。
// 行首"卷N"样式（卷123 / 【卷1】 / （卷2）），支持同一行“第1卷 第12章”、“第一卷 第12章”、“【卷1】第12章”与“【书名】第12章”一次转完
const CH_ARABIC_AT_HEAD_RE = new RegExp('^(\\s*' + BOOK_PREFIX_OPT + '(?:[\\[【（(]\\s*)?)(第\\s*)([0-9０-９]+)\\s*(?=[章节節卷巻回部集话話幕篇])');
const VOL_ARABIC_RE = new RegExp('^(\\s*' + BOOK_PREFIX_OPT + '(?:[\\[【（(]\\s*)?[卷巻])([0-9０-９]+)');
const CN_VOL_AT_HEAD_RE = new RegExp('^(\\s*' + BOOK_PREFIX_OPT + '(?:[\\[【（(]\\s*)?(?:第\\s*[〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟]{1,9}\\s*[卷巻部](?![章节節话話回集幕篇])|[卷巻][〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟]{1,9}))');
const AFTER_VOL_CH_RE = new RegExp('^(\\s*[\\]】）)]?(?:\\s*[\\[【（(][^\\]】）)\\n]{1,6}[\\]】）)])?\\s*[\\]】）)]?' + VOL_SUBTITLE_OPT + '(?:\\s*' + VOL_SEP_CLASS + '\\s*|\\s*)(?:[\\[【（(]\\s*)?)(第\\s*)([0-9０-９]+)\\s*(?=[章节節回部集话話幕篇])');

function fwToInt(s) {
  let v = 0;
  for (const ch of s) {
    const d = FW_DIGITS[ch] !== undefined ? FW_DIGITS[ch] : (ch >= '0' && ch <= '9' ? ch.charCodeAt(0) - 48 : -1);
    if (d < 0) { return NaN; }
    v = v * 10 + d;
  }
  return v;
}

// 只改"已识别为章节名"的行头部标记: 第123章→第一百二十三章, 卷99→卷九十九, 第1卷 第12章→第一卷 第十二章; 正文数字不动
function unifyChapterNumbers(lines, pattern) {
  const chapterSet = new Set(chapterEntries(lines, pattern).map((e) => e.line));
  const out = lines.slice();
  const changed = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!/[0-9０-９]/.test(line) || !chapterSet.has(i)) { continue; }
    let cur = line;
    let prefixEnd = -1;
    let m = cur.match(VOL_ARABIC_RE);
    if (m) {
      const cn = numToCn(fwToInt(m[2]));
      if (cn) {
        const from = '卷' + m[2];
        const to = '卷' + cn;
        cur = m[1] + cn + cur.slice(m[0].length);
        prefixEnd = m[1].length + cn.length;
        changed.push({ line: i, from, to });
      }
    } else if ((m = cur.match(CH_ARABIC_AT_HEAD_RE))) {
      const cn = numToCn(fwToInt(m[3]));
      if (cn) {
        const from = m[2] + m[3];
        const to = '第' + cn;
        cur = m[1] + to + cur.slice(m[0].length);
        prefixEnd = m[1].length + to.length;
        changed.push({ line: i, from, to });
        const unitMatch = cur.slice(prefixEnd).match(/^\s*[卷巻部]/);
        if (unitMatch) {
          prefixEnd += unitMatch[0].length;
        } else {
          prefixEnd = -1;
        }
      }
    } else if ((m = cur.match(CN_VOL_AT_HEAD_RE))) {
      prefixEnd = m[0].length;
    }
    if (prefixEnd >= 0) {
      const rest = cur.slice(prefixEnd);
      const m2 = rest.match(AFTER_VOL_CH_RE);
      if (m2) {
        const cn2 = numToCn(fwToInt(m2[3]));
        if (cn2) {
          const from2 = m2[2] + m2[3];
          const to2 = '第' + cn2;
          cur = cur.slice(0, prefixEnd) + m2[1] + to2 + rest.slice(m2[0].length);
          changed.push({ line: i, from: from2, to: to2 });
        }
      }
    }
    if (cur !== line) out[i] = cur;
  }
  return { lines: out, changed };
}

// ---------- 章节缺失检查 ----------

const FW_DIG_MAP = { '０': '0', '１': '1', '２': '2', '３': '3', '４': '4', '５': '5', '６': '6', '７': '7', '８': '8', '９': '9' };
const BOOK_PREFIX_STRIP_RE = new RegExp('^\\s*[【《]' + BOOK_PREFIX_INNER_GUARD + '[^】》\\n]{1,36}[】》]\\s*');
const UNNUMBERED_HEAD_RE = new RegExp('^\\s*(?:[\\]】）)]\\s*)?' + VOL_PART_OPT + '(?:\\s*' + VOL_SEP_CLASS + '\\s*|\\s*)(?:[\\[【（(]\\s*)?(?:' + SPECIAL_CHAP_OPEN + '|' + SPECIAL_CHAP_BOUNDED + '|(?:prologue|epilogue|interlude)(?=$|[\\s:：\\-—–]))', 'i');
const VOL_ZHI_NUM_RE = new RegExp('^\\s*(?:[\\]】）)]\\s*)?之([' + NUM_CHARS + ']{1,6})(?=$|[\\s:：·・—–\\-（(【\\[])');
const CHAP_HEAD_NUM_RE = new RegExp('^\\s*(?:[\\]】）)]\\s*)?' + VOL_PART_OPT + VOL_SUBTITLE_OPT + '(?:\\s*' + VOL_SEP_CLASS + '\\s*|\\s*)(?:[\\[【（(]\\s*)?(?:第\\s*([0-9０-９〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟]+)\\s*[章节節回部集话話幕篇]|([0-9０-９]{1,4}|[〇零一二三四五六七八九两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖]*[十百千拾佰仟廿卅卌][〇零一二三四五六七八九十百千拾佰仟两兩壹贰貳叁參肆伍陆陸柒捌玖]{0,7})\\s*[章节節回话話幕](?=$|[\\s:：·・—–\\-（(【\\[『「《]))');
const CHAP_FINE_ANY_NUM_RE = /第\s*([0-9０-９〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟]+)\s*[章节節回话話幕篇]/;
const CHAP_SUB_HUA_NUM_RE = /(?:[：:·・—–\-|｜/／]\s*|\s+)第\s*([0-9０-９〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟]+)\s*[话話节節]/;
const CHAP_ANY_NUM_RE = /第\s*([0-9０-９〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟]+)\s*[章节節回部集话話幕篇]/;
const EN_HEAD_NUM_RE = new RegExp('^\\s*(?:[\\]】）)]\\s*)?' + VOL_PART_OPT + VOL_SUBTITLE_OPT + '(?:\\s*' + VOL_SEP_CLASS + '\\s*|\\s*)(?:[\\[【（(]\\s*)?(?:chapter|episode|ep|ch|part|act|vol|volume)(?:\\.?\\s*[:：]\\s*|\\.\\s*|\\s+)?#?([0-9０-９]+(?:[.\\-][0-9０-９]+)?)', 'i');
const EN_ANY_NUM_RE = /\b(?:chapter|episode|ep|ch|part|act|vol|volume)(?:\.?\s*[:：]\s*|\.\s*|\s+)?#?([0-9０-９]+(?:[.\-][0-9０-９]+)?)/i;
const SUB_PART_TAG_RE = /(?:[【（(\[『「]\s*(前[编編篇]|中[编編篇]|后[编編篇]|後[编編篇]|上[篇部]?|中[篇部]?|下[篇部]?|Part\.?\s*\d+)\s*[】）)\]』」]|[\s　\-—–·・](前[编編篇]|中[编編篇]|后[编編篇]|後[编編篇]|上篇|中篇|下篇|Part\.?\s*\d+)|([①-⑳]|\u{1F221}))(?:\s*[【\[（(][^】\]）)\n]{1,20}[】\]）)])*\s*$/iu;

function extractChapterSubPart(title) {
  const m = String(title || '').trim().match(SUB_PART_TAG_RE);
  if (!m) return '';
  return String(m[1] || m[2] || m[3] || '').replace(/\s+/g, '').replace(/編/g, '编').replace(/後/g, '后').toLowerCase();
}

function extractInlineSuperContext(title) {
  const s = String(title || '').replace(BOOK_PREFIX_STRIP_RE, '');
  const subM = s.match(CHAP_SUB_HUA_NUM_RE);
  if (!subM) return '';
  const before = s.slice(0, subM.index);
  const superM = before.match(/第\s*([0-9０-９〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟]+)\s*章/);
  if (!superM) return '';
  const superNum = parseChapterNumToken(superM[1]);
  if (superNum === null) return '';
  const hit = extractLeadingVolume(s, true);
  return (hit && hit.vol !== null ? hit.vol : 0) + ':' + superNum;
}

function parseChapterNumToken(token) {
  const raw = String(token || '').replace(/[０-９]/g, (c) => FW_DIG_MAP[c]);
  if (/^\d+\.\d+$/.test(raw)) return null; // 小数番外/幕间（如 Act.11.5）不与主章撞号
  if (/^\d+-\d+$/.test(raw)) return Number(raw.split('-')[1]) || null; // Chapter1-01 / Chapter4-09 取节号防全部撞成第1章
  if (/^\d+$/.test(raw)) {
    const n = Number(raw);
    return n > 0 ? n : null;
  }
  const n = cnNumeral(raw);
  return n > 0 ? n : null;
}

// 从章节行提取编号: 第12章→12, 第十二章→12, 第一千零二十四章→1024, 第一卷之一→1; 序章/番外/范围合集头(第6~10章)→null（不被副标题数字误导）
function chapterNumber(title) {
  const s = String(title || '').replace(BOOK_PREFIX_STRIP_RE, '');
  const hit = extractLeadingVolume(s);
  const rest = hit ? hit.rest : s;
  if (UNNUMBERED_HEAD_RE.test(rest) || STANDALONE_RANGE_CHAP_RE.test(rest)) { return null; }
  if (hit && !hit.isPartPrefix) {
    const zm = rest.match(VOL_ZHI_NUM_RE);
    if (zm) return parseChapterNumToken(zm[1]);
  }
  let m = rest.match(CHAP_HEAD_NUM_RE) || rest.match(EN_HEAD_NUM_RE);
  if (m && /[部集]$/.test(m[0])) {
    const fine = rest.slice(m.index + m[0].length).match(CHAP_FINE_ANY_NUM_RE);
    if (fine) {
      const afterFine = rest.slice(m.index + m[0].length + fine.index + fine[0].length);
      const subHua = /章$/.test(fine[0]) ? afterFine.match(CHAP_SUB_HUA_NUM_RE) : null;
      return parseChapterNumToken(subHua ? subHua[1] : fine[1]);
    }
  }
  if (m && /章$/.test(m[0])) {
    const subHua = rest.slice(m.index + m[0].length).match(CHAP_SUB_HUA_NUM_RE);
    if (subHua) return parseChapterNumToken(subHua[1]);
  }
  if (!m) {
    m = rest.match(CHAP_FINE_ANY_NUM_RE) || rest.match(CHAP_ANY_NUM_RE) || rest.match(EN_ANY_NUM_RE);
    if (m && /章$/.test(m[0])) {
      const subHua = rest.slice(m.index + m[0].length).match(CHAP_SUB_HUA_NUM_RE);
      if (subHua) return parseChapterNumToken(subHua[1]);
    }
  }
  return m ? parseChapterNumToken(m[1] || m[2]) : null;
}

// 分卷检查编号连续性: 每卷内提取编号, 找 [min,max] 间缺失; 无编号章不计入
function chapterGaps(lines, pattern) {
  const entries = chapterEntries(lines, pattern);
  const rawGroups = [{ entries: [], volNum: null, volTitle: '', superKey: '' }];
  let groupVol = null;
  let groupSuperKey = '';
  let groupHasNumbered = false;
  for (const e of entries) {
    if (e.kind === 'volume') {
      const hit = extractLeadingVolume(e.title, true);
      const vol = hit ? hit.vol : null;
      const normVolTitle = String(e.title || '').replace(/[\s\u3000]+/g, ' ').trim();
      const curGroup = rawGroups[rawGroups.length - 1];
      // 同一大章/卷名在续话顶部重复出现时归入当前分组，避免无意义拆组
      if (normVolTitle && curGroup.volTitle && curGroup.volTitle === normVolTitle) {
        continue;
      }
      rawGroups.push({ entries: [], volNum: vol, volTitle: normVolTitle, superKey: '' });
      groupVol = vol;
      groupSuperKey = '';
      groupHasNumbered = false;
    } else {
      const hit = extractLeadingVolume(e.title, true);
      const lineVol = hit ? hit.vol : null;
      const lineSuperKey = extractInlineSuperContext(e.title);
      if (lineSuperKey) {
        const cur = rawGroups[rawGroups.length - 1];
        if (cur.entries.length && ((groupSuperKey && lineSuperKey !== groupSuperKey) || (!groupSuperKey && groupHasNumbered))) {
          rawGroups.push({ entries: [], volNum: lineVol, volTitle: '', superKey: lineSuperKey });
          groupHasNumbered = false;
        } else if (!cur.superKey) {
          cur.superKey = lineSuperKey;
          if (cur.volNum === null && lineVol !== null) cur.volNum = lineVol;
        }
        groupSuperKey = lineSuperKey;
        if (lineVol !== null) groupVol = lineVol;
      } else if (lineVol !== null) {
        const cur = rawGroups[rawGroups.length - 1];
        if (cur.entries.length && ((groupVol !== null && lineVol !== groupVol) || (groupVol === null && groupHasNumbered))) {
          rawGroups.push({ entries: [], volNum: lineVol, volTitle: '', superKey: '' });
          groupHasNumbered = false;
        } else if (cur.volNum === null) {
          cur.volNum = lineVol;
        }
        groupVol = lineVol;
      }
      rawGroups[rawGroups.length - 1].entries.push(e);
      const num = chapterNumber(e.title);
      if (num !== null && num > 0) {
        groupHasNumbered = true;
      }
    }
  }
  let totalChapters = 0;
  let totalMissing = 0;
  let totalUnparsed = 0;
  let totalDuplicates = 0;
  let totalOutOfOrder = 0;
  const duplicateSamples = [];
  const outOfOrderSamples = [];
  const groups = [];
  const issues = [];
  const warnings = [];
  const warningIssues = [];
  let numberedGroupIdx = 0;
  let prevMax = 0;
  let prevLastEntry = null;
  for (const g of rawGroups) {
    const groupEntries = g.entries;
    if (!groupEntries.length) { continue; }
    const numbers = [];
    const byNumber = new Map();
    const outOfOrder = [];
    let unparsed = 0;
    let prevNumInOrder = null;
    for (const e of groupEntries) {
      const n = chapterNumber(e.title);
      if (n === null || n <= 0) {
        unparsed++;
      } else {
        if (prevNumInOrder !== null && n < prevNumInOrder) {
          totalOutOfOrder++;
          outOfOrder.push({ prev: prevNumInOrder, current: n, line: e.line });
          outOfOrderSamples.push('第' + prevNumInOrder + '章→第' + n + '章');
          issues.push({
            kind: 'order',
            label: '乱序第' + n + '章（前章为第' + prevNumInOrder + '章）',
            detail: e.title.slice(0, 40) + '（第 ' + (e.line + 1) + ' 行）',
            line: e.line,
          });
        }
        prevNumInOrder = n;
        numbers.push(n);
        if (!byNumber.has(n)) byNumber.set(n, []);
        byNumber.get(n).push(e);
      }
    }
    const frequencies = new Map();
    for (const n of numbers) frequencies.set(n, (frequencies.get(n) || 0) + 1);
    const dup = [...frequencies.keys()].filter((n) => {
      if (frequencies.get(n) <= 1) return false;
      const dupEntries = byNumber.get(n) || [];
      const partTags = dupEntries.map((entry) => extractChapterSubPart(entry.title));
      // 同一编号的相邻拆发章节均携带互异分部标记（如【前編】/【後編】、（上）/（下））时不误报重复章
      if (partTags.every(Boolean) && new Set(partTags).size === partTags.length) {
        return false;
      }
      return true;
    });
    for (const n of new Set(dup)) {
      totalDuplicates++;
      duplicateSamples.push('第' + n + '章×' + frequencies.get(n));
      const dupEntries = byNumber.get(n) || [];
      for (let idx = 0; idx < dupEntries.length; idx++) {
        const entry = dupEntries[idx];
        issues.push({
          kind: 'duplicate',
          label: '重复第' + n + '章（' + (idx + 1) + '/' + dupEntries.length + '）',
          detail: entry.title.slice(0, 40) + '（第 ' + (entry.line + 1) + ' 行）',
          line: entry.line,
        });
      }
    }
    let missing = [];
    let min = 0;
    let max = 0;
    if (numbers.length) {
      min = numbers[0];
      max = numbers[0];
      for (let k = 1; k < numbers.length; k++) {
        if (numbers[k] < min) min = numbers[k];
        if (numbers[k] > max) max = numbers[k];
      }
      const firstList = byNumber.get(min) || [];
      const firstEntry = firstList[0];
      const lastList = byNumber.get(max) || [];
      const lastEntry = lastList[lastList.length - 1];
      if (numberedGroupIdx === 0 && min > 1 && firstEntry) {
        warnings.push('首章从第' + min + '章起（未从第1章开始）');
        warningIssues.push({
          kind: 'start',
          label: '首章从第' + min + '章起',
          detail: firstEntry.title.slice(0, 40) + '（第 ' + (firstEntry.line + 1) + ' 行）',
          line: firstEntry.line,
        });
      } else if (numberedGroupIdx > 0 && prevMax > 0 && min > prevMax + 1 && (min - prevMax - 1) <= 50 && firstEntry && prevLastEntry) {
        const gapStart = prevMax + 1;
        const gapEnd = min - 1;
        const gapLabel = gapStart === gapEnd ? '跨卷衔接缺第' + gapStart + '章' : '跨卷衔接缺第' + gapStart + '–' + gapEnd + '章';
        warnings.push(gapLabel);
        warningIssues.push({
          kind: 'cross-volume-missing',
          label: gapLabel,
          detail: '位于「' + prevLastEntry.title.slice(0, 25) + '」与「' + firstEntry.title.slice(0, 25) + '」之间（第 ' + (firstEntry.line + 1) + ' 行）',
          line: firstEntry.line,
        });
      } else if (numberedGroupIdx > 0 && min > 1 && min <= 20 && min <= prevMax && firstEntry) {
        const volNumLabel = g.volNum !== null ? g.volNum : (numberedGroupIdx + 1);
        const warnLabel = '第' + volNumLabel + '卷从第' + min + '章起';
        warnings.push(warnLabel);
        warningIssues.push({
          kind: 'volume-start',
          label: warnLabel,
          detail: firstEntry.title.slice(0, 40) + '（第 ' + (firstEntry.line + 1) + ' 行）',
          line: firstEntry.line,
        });
      }
      prevMax = max;
      prevLastEntry = lastEntry;
      numberedGroupIdx++;
      const sorted = [...frequencies.keys()].sort((a, b) => a - b);
      for (let index = 1; index < sorted.length; index++) {
        const prevNum = sorted[index - 1];
        const nextNum = sorted[index];
        const first = prevNum + 1;
        const last = nextNum - 1;
        if (last < first) continue;
        if (last - first < 5000 && missing.length + last - first + 1 <= 5000) {
          for (let n = first; n <= last; n++) missing.push(n);
        } else missing.push(first === last ? String(first) : first + '–' + last);
        totalMissing += last - first + 1;
        const prevList = byNumber.get(prevNum) || [];
        const nextList = byNumber.get(nextNum) || [];
        const prevEntry = prevList[prevList.length - 1];
        const nextEntry = nextList[0];
        if (prevEntry && nextEntry) {
          issues.push({
            kind: 'missing',
            label: first === last ? '缺第' + first + '章' : '缺第' + first + '–' + last + '章',
            detail: '位于「' + prevEntry.title.slice(0, 30) + '」与「' + nextEntry.title.slice(0, 30) + '」之间（第 ' + (nextEntry.line + 1) + ' 行）',
            line: nextEntry.line,
          });
        }
      }
    }
    totalChapters += groupEntries.length;

    totalUnparsed += unparsed;
    groups.push({ count: groupEntries.length, numbered: numbers.length, unparsed, min, max, missing, duplicates: [...new Set(dup)], outOfOrder });
  }
  return { totalChapters, totalMissing, totalUnparsed, totalDuplicates, totalOutOfOrder, duplicateSamples, outOfOrderSamples, groups, issues, warnings, warningIssues };
}

module.exports = {
  DEFAULT_CHAPTER_PATTERN,
  buildChapterRegex,
  chapterLines,
  chapterEntries,
  numToCn,
  unifyChapterNumbers,
  chapterNumber,
  chapterGaps,
};
