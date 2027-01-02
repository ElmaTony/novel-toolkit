'use strict';

// PixivCore：编排层 —— 输入解析 → 端点 → 标记还原 → 落盘 → manifest
// ctx: { signal?: AbortSignal, onProgress?(done, total, label), onlyNewAfter?: number }

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Fetcher, PixivError } = require('./fetcher');
const { Api } = require('./api');
const { renderContent } = require('./render');
const { Writer, sanitizeName } = require('./writer');
const { parseInput } = require('./parseInput');
const { cnNumeral, foldFW } = require('../cool18/parse');
const { t2s, MODES: T2S_MODES } = require('../zh-convert');

const pad3 = (n) => String(n).padStart(3, '0');
const novelUrl = (id) => `https://www.pixiv.net/novel/${id}`;
const seriesUrl = (id) => `https://www.pixiv.net/novel/series/${id}`;
const sameFsPath = (a, b) => (process.platform === 'win32'
  ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
  : path.resolve(a) === path.resolve(b));

function archiveFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return false;
  for (let i = 0; i < 5; i++) {
    const bak = filePath + '.' + Date.now() + '-' + crypto.randomBytes(4).toString('hex') + '.bak';
    if (fs.existsSync(bak)) continue;
    try {
      fs.renameSync(filePath, bak);
      return true;
    } catch (_) {
      return false;
    }
  }
  return false;
}

function emptyContentHint(novel) {
  const flags = [];
  const restrict = novel && novel.raw ? novel.raw.restrict : 0;
  const isR18 = !!(novel && novel.xRestrict > 0);
  if (restrict === 1) flags.push('好P友限定作品');
  else if (restrict === 2) flags.push('非公开作品');
  if (novel && novel.raw && novel.raw.isLoginOnly) flags.push('登录限定作品');
  if (isR18) flags.push('R-18 作品');
  const reason = (restrict === 1 || restrict === 2)
    ? '当前账号无权查看该受限作品'
    : isR18
      ? 'Cookie 可能已失效，或账号未开启“浏览R-18作品”显示设置'
      : 'Cookie 可能已失效，或该作品需要登录权限查看';
  return 'Pixiv 返回了空正文' + (flags.length ? '（' + flags.join(' / ') + '）' : '') + ' —— ' + reason;
}

const isR18FailRecord = (f) => !!(f && f.kind === 'empty' && (f.r18Hidden === true || /R-18\s*(?:章节|作品)/.test(f.message || '')));
const isLoginOnlyFailRecord = (f) => !!(f && f.kind === 'empty' && !isR18FailRecord(f) && (f.loginOnly === true || /登录限定作品/.test(f.message || '')));

// 章节名行: 已带章节标记（支持开头带书名括号如【书名】第X章/《书名》（单元一 第一章:...）、第X章/话/卷/巻/幕/篇及范围章如第1~5章…、无「第」字数字话章如207話、序章/前言/楔子/前篇/前編/间章/番外/番外編/外伝/あとがき、繁体終章/最終話/後記/尾聲/節/話、Chapter/Episode/EP./Ch./Part/Act/Scene/Stage/Prologue/Epilogue/Interlude）就用原标题, 否则补成 "第N话 标题"
const PIXIV_NUM_CHARS = '〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟0-9０-９';
const PIXIV_BARE_PREFIX_RE = '(?:[^。！？!?；，,“”‘’「」『』\\n]{1,48}(?:[\\s\\u3000]+|[：:·・—–\\-|｜/／]\\s*)|[^。！？!?；，,“”‘’「」『』\\n]{0,20}(?:[0-9０-９]|[編编篇卷巻部]))';
const PIXIV_EN_HEAD_RE = '(?:(?:chapter|episode|ep|ch|part|act|scene|stage|vol|volume)(?:(?:\\.?\\s*[:：]\\s*|\\.\\s*|\\s+)(?:#?\\d+(?:[.\\-]\\d+)?|(?:prologue|epilogue|interlude|ex)(?=$|[\\s:：\\-—–(（【\\[]))|#?\\d+(?:[.\\-]\\d+)?)|(?:prologue|epilogue|interlude)(?=$|[\\s:：\\-—–…⋯]))';
const CHAPTER_MARK_RE = new RegExp('^\\s*(?:[\\[【《（(][^\\]】》）)\\n]{1,36}[\\]】》）)]\\s*)?(?:[\\[【（(]\\s*)?(?:(?:单元|單元|篇)\\s*[' + PIXIV_NUM_CHARS + ']{1,6}\\s+)?(?:' + PIXIV_BARE_PREFIX_RE + '?第\\s*[' + PIXIV_NUM_CHARS + ']+(?:\\s*[-~～至到]+\\s*第?\\s*[' + PIXIV_NUM_CHARS + ']+)?\\s*[章节節卷巻回部集话話幕篇]|(?:[0-9０-９]{1,4}|[〇零一二三四五六七八九两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖]*[十百千拾佰仟廿卅卌][〇零一二三四五六七八九十百千拾佰仟两兩壹贰貳叁參肆伍陆陸柒捌玖]{0,7})\\s*[章节節回话話幕](?=$|[\\s:：·・—–\\-（(【\\[『「《])|[卷巻][' + PIXIV_NUM_CHARS + ']+|序[ \\t\\u3000]?章|序言|前言|楔子|引子|尾声|后[ \\t\\u3000]?记|终[ \\t\\u3000]?章|最终章|最終章|最终话|最終話|最终回|最終回|终幕|終幕|番外編|番外编|番[ \\t\\u3000]?外|終[ \\t\\u3000]?章|後[ \\t\\u3000]?記|尾聲|前传|前傳|后传|後傳|前篇|中篇|后篇|後篇|上篇|下篇|前編|中編|後編|上編|下編|间章|間章|幕间|幕間|闲话|閑話|外传|外傳|外伝|プロローグ|エピローグ|あとがき|前書き|後書き|' + PIXIV_EN_HEAD_RE + ')', 'i');
const HEAD_VOL_PREFIX_RE = /^\s*(?:[\[【《（(][^\]】》）)\n]{1,36}[\]】》）)]\s*)?(?:[\[【（(]\s*)?(?:第\s*[〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟0-9０-９]{1,9}\s*[卷巻部]|[卷巻][〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟0-9０-９]{1,9})(?:\s*[:：]?\s*[《【（(][^》】）)\n]{1,24}[》】）)]|(?:\s*[·・：:—–\-|｜/／]\s*|\s+)(?!第\s*[〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟0-9０-９]{1,9}\s*[章节節回话話幕篇])[^。！？；\n\s·・｜|/／]{1,20})?(?:\s*[·・：:—–\-|｜/／]\s*|\s*)(?=(?:[\[【（(]\s*)?(?:第\s*[〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟0-9０-９]{1,9}\s*[章节節回话話幕篇]|(?:chapter\.?|episode\.?|ep\.?|ch\.?|part\.?|act\.?)\s*#?\d+))/i;
const HEAD_BOOK_PREFIX_RE = new RegExp('^\\s*[【《](?!\\s*(?:第\\s*[' + PIXIV_NUM_CHARS + ']{1,9}\\s*[章节節卷巻回部集话話幕篇]|[卷巻][' + PIXIV_NUM_CHARS + ']{1,9}))[^】》\\n]{1,36}[】》]\\s*');
const HEAD_BARE_PREFIX_RE = new RegExp('^\\s*' + PIXIV_BARE_PREFIX_RE + '(?=第\\s*[' + PIXIV_NUM_CHARS + ']{1,9}\\s*[章节節回话話幕篇])');
const PROLOGUE_LEAD_RE = /^(?:序[ \t\u3000]?章|序言|前言|楔子|引子|プロローグ|前書き|prologue)$/i;
const UNTITLED_TITLE_RE = /^(?:无题|無題|无标题|無標題|untitled)(?:\s*\d+)?$/i;
const NUMERIC_PREFIX_TITLE_RE = /^\s*0*(\d{1,4})(?:\s*[.．、:：\-—–·・]\s*|\s+)(.+?)\s*$/;
const NORM_CHAP_TOKEN_RE = new RegExp('第\\s*([' + PIXIV_NUM_CHARS + ']{1,9})(?:\\s*[-~～至到]+\\s*第?\\s*([' + PIXIV_NUM_CHARS + ']{1,9}))?\\s*([章节節卷巻回部集话話幕篇])', 'g');
const STRIP_MD_HEAD_RE = /^\s*#{1,6}\s+/;

function cleanWebTitleMarkup(title) {
  let t = String(title || '').trim();
  if (!t || !t.includes('[')) return t;
  for (let pass = 0; pass < 4; pass++) {
    const next = t
      .replace(/\[(?:chapter|b|i):([^\[\]\n]+)\]/gi, '$1')
      .replace(/\[\[rb:([^>＞\[\]\n]+)[>＞][^\[\]\n]*\]\]/gi, '$1');
    if (next === t) break;
    t = next;
  }
  return t.trim();
}

function normalizeChapComparable(s) {
  const simp = t2s(foldFW(String(s || '')), { mode: T2S_MODES.STRICT });
  const toN = (raw) => (/^\d+$/.test(raw) ? Number(raw) : cnNumeral(raw));
  return simp.replace(NORM_CHAP_TOKEN_RE, (full, numRaw, endRaw, unit) => {
    const n = toN(numRaw);
    const normUnit = unit === '節' ? '节' : unit === '話' ? '话' : unit === '巻' ? '卷' : unit;
    if (n <= 0) return full;
    if (endRaw) {
      const m = toN(endRaw);
      return m > 0 ? ('第' + n + '~' + m + normUnit) : full;
    }
    return '第' + n + normUnit;
  });
}

function dedupeChapterPayload(headLine, novelTitle, renderedText, seriesTitle = '') {
  const cleanTitle = cleanWebTitleMarkup(novelTitle);
  const bodyTrimmedStart = renderedText.replace(/^\n+/, '');
  const nlIdx = bodyTrimmedStart.indexOf('\n');
  const firstBodyLine = (nlIdx >= 0 ? bodyTrimmedStart.slice(0, nlIdx) : bodyTrimmedStart).trim();
  const firstCleanLine = firstBodyLine.replace(STRIP_MD_HEAD_RE, '').trim();
  const restBody = nlIdx >= 0 ? bodyTrimmedStart.slice(nlIdx + 1).replace(/^\n+/, '') : '';
  const normHead = (s) => String(s || '').trim().replace(/[\s\u3000]+/g, ' ');
  const looseKey = (s) => normalizeChapComparable(s).replace(/[\s\u3000，,、：:·・—–\-|｜/／【】\[\]（）()《》〈〉「」『』。！？!?…⋯#＃*＊]/g, '').toLowerCase();
  const normFirst = normHead(firstCleanLine);
  if (!normFirst) return headLine + '\n\n' + renderedText;
  if (normFirst === normHead(headLine) || (CHAPTER_MARK_RE.test(firstCleanLine) && normFirst === normHead(cleanTitle))) {
    // 若正文首行本身带行首空白缩进或 Markdown # 标题前缀，剥除前缀避免章节标题行落盘后触发贴左/重复告警；否则保留作者首行原空格格式
    if (/^[ \t\u3000\u00a0]/.test(bodyTrimmedStart) || STRIP_MD_HEAD_RE.test(firstBodyLine)) {
      return restBody ? (firstCleanLine + '\n\n' + restBody) : firstCleanLine;
    }
    return bodyTrimmedStart;
  }
  const strippedVol = headLine.replace(HEAD_VOL_PREFIX_RE, '').replace(/\s*[\]】）)]\s*$/, '').trim();
  const strippedBook = headLine.replace(HEAD_BOOK_PREFIX_RE, '').trim();
  const strippedBare = headLine.replace(HEAD_BARE_PREFIX_RE, '').trim();
  const kHead = looseKey(headLine);
  const kStrippedVol = looseKey(strippedVol);
  const kStrippedBook = looseKey(strippedBook);
  const kStrippedBare = strippedBare !== headLine ? looseKey(strippedBare) : '';
  const isBareChapOnly = (k) => /^第\d+[章节卷回部集话幕篇]$/.test(k);
  const numTitleMatch = !CHAPTER_MARK_RE.test(cleanTitle) ? foldFW(cleanTitle).match(NUMERIC_PREFIX_TITLE_RE) : null;
  const numTitleOrder = numTitleMatch ? Number(numTitleMatch[1]) : 0;
  const numTitleSubKey = numTitleMatch ? looseKey(numTitleMatch[2]) : '';
  const matchesNumericPrefixedTitle = (lineText) => {
    if (!numTitleOrder || !numTitleSubKey || !CHAPTER_MARK_RE.test(lineText)) return false;
    const comp = normalizeChapComparable(lineText);
    const cm = comp.match(/^第(\d+)[章节卷回部集话幕篇]\s*(.*)$/);
    if (!cm || Number(cm[1]) !== numTitleOrder) return false;
    const subKey = looseKey(cm[2]);
    return !!subKey && (subKey === numTitleSubKey || subKey.startsWith(numTitleSubKey) || numTitleSubKey.startsWith(subKey));
  };
  const matchesStrippedChap = (lineText) => {
    const cleanLine = String(lineText || '').replace(STRIP_MD_HEAD_RE, '').trim();
    if (!CHAPTER_MARK_RE.test(cleanLine)) return false;
    const kf = looseKey(cleanLine);
    if (!kf) return false;
    if (kf === kHead || (kStrippedVol && kf === kStrippedVol) || (kStrippedBook && kf === kStrippedBook) || (kStrippedBare && kf === kStrippedBare)) return true;
    // 正文首行是网页标题的精简前缀（如正文首行仅写“第一章”，网页标题为“第一章 序幕”）→ 删简留繁
    if (kStrippedVol && kf.length >= 3 && kStrippedVol.startsWith(kf)) return true;
    if (kStrippedBare && kf.length >= 3 && kStrippedBare.startsWith(kf)) return true;
    if (kHead && kf.length >= 3 && kHead.startsWith(kf)) return true;
    // 正文首行是带副标题网页标题的扩展前缀（如正文附英文副标题），要求网页标题本身已含副标题防误删“第一章正文”
    if (kStrippedVol && kStrippedVol.length >= 4 && !isBareChapOnly(kStrippedVol) && kf.startsWith(kStrippedVol) && cleanLine.length <= 80) return true;
    if (kStrippedBare && kStrippedBare.length >= 4 && !isBareChapOnly(kStrippedBare) && kf.startsWith(kStrippedBare) && cleanLine.length <= 80) return true;
    if (kHead && kHead.length >= 4 && !isBareChapOnly(kHead) && kf.startsWith(kHead) && cleanLine.length <= 80) return true;
    return false;
  };
  const BARE_CHAP_WITH_SUBTITLE_RE = new RegExp('^\\s*(?:[\\[【（(]\\s*)?第\\s*[' + PIXIV_NUM_CHARS + ']{1,9}\\s*[章节節卷巻回部集话話幕篇](?:\\s*[\\]】）)])?(?:\\s*[：:·・—–\\-「『《【（(]|\\s+\\S)');
  const kFirst = looseKey(firstCleanLine);
  // 正文首行写系列书名（兼容 Markdown 标题如「# 《稍後繼續》」）、次行写与 headLine 或序号标题等价的卷/章名（如「### 第一章　常客」）时联合消重，避免双卷/双章头
  const kSeries = seriesTitle ? looseKey(seriesTitle) : '';
  if (restBody && kFirst && kSeries && kFirst === kSeries) {
    const nl2 = restBody.indexOf('\n');
    const secondLine = (nl2 >= 0 ? restBody.slice(0, nl2) : restBody).trim();
    const secondClean = secondLine.replace(STRIP_MD_HEAD_RE, '').trim();
    const restAfterSecond = nl2 >= 0 ? restBody.slice(nl2 + 1).replace(/^\n+/, '') : '';
    if (secondClean && (looseKey(secondClean) === kHead || matchesStrippedChap(secondClean))) {
      return restAfterSecond ? (headLine + '\n\n' + restAfterSecond) : headLine;
    }
    if (secondClean && secondClean.length <= 60 && !/[。；]/.test(secondClean) && matchesNumericPrefixedTitle(secondClean)) {
      return restAfterSecond ? (secondClean + '\n\n' + restAfterSecond) : secondClean;
    }
  }
  // 网页标题是数字前缀型（如「01 常客」被规范为「第1话 01 常客」），正文首行直接是同号同副标题标准章头（如「### 第一章　常客」/「第一章 常客」）→ 采用正文标准章头防双写重复章
  if (restBody && firstCleanLine.length <= 60 && !/[。；]/.test(firstCleanLine) && matchesNumericPrefixedTitle(firstCleanLine)) {
    return firstCleanLine + '\n\n' + restBody;
  }
  // 正文首两行拆分写了「书名+卷/部头」与「章名」（如《沙羅雙樹－前夜》第二部：《命運執刑者》\n\n第一章：〈完璧〉）且拼接与 headLine 吻合时优先联合消重，避免仅消首行卷头而残留次行重复章名
  if (restBody && kStrippedVol && kStrippedVol !== kHead) {
    const volPrefixPart = headLine.slice(0, headLine.length - strippedVol.length).trim();
    const kVolPrefix = looseKey(volPrefixPart);
    if (kFirst && kVolPrefix && (kFirst === kVolPrefix || kHead.startsWith(kFirst))) {
      const nl2 = restBody.indexOf('\n');
      const secondLine = (nl2 >= 0 ? restBody.slice(0, nl2) : restBody).trim();
      const secondClean = secondLine.replace(STRIP_MD_HEAD_RE, '').trim();
      const restAfterSecond = nl2 >= 0 ? restBody.slice(nl2 + 1).replace(/^\n+/, '') : '';
      if (secondClean && matchesStrippedChap(secondClean)) {
        return restAfterSecond ? (headLine + '\n\n' + restAfterSecond) : headLine;
      }
    }
  }
  // 正文首行为独立大章/装饰书名头（如「第一章 特例措置」或「〝WORLDSKIP▶WORLDSTEP〟」），次非空行与本话标题 headLine 重复时，直接保留正文双层结构（贴左去缩进），避免顶部重复硬插 headLine 导致倒置双写
  if (restBody && firstCleanLine.length <= 60 && !/[。；]/.test(firstCleanLine)) {
    const nl2 = restBody.indexOf('\n');
    const secondLine = (nl2 >= 0 ? restBody.slice(0, nl2) : restBody).trim();
    const secondClean = secondLine.replace(STRIP_MD_HEAD_RE, '').trim();
    const restAfterSecond = nl2 >= 0 ? restBody.slice(nl2 + 1).replace(/^\n+/, '') : '';
    const secondMatches = !!(secondClean && (
      normHead(secondClean) === normHead(headLine) ||
      (CHAPTER_MARK_RE.test(secondClean) && normHead(secondClean) === normHead(cleanTitle)) ||
      matchesStrippedChap(secondClean)
    ));
    if (secondMatches) {
      const hadBlankBetween = nlIdx >= 0 && /^\n/.test(bodyTrimmedStart.slice(nlIdx + 1));
      const joinedHeads = firstCleanLine + (hadBlankBetween ? '\n\n' : '\n') + secondClean;
      return restAfterSecond ? (joinedHeads + '\n\n' + restAfterSecond) : joinedHeads;
    }
  }
  // 网页标题是裸章号（如「第一章」），正文首行是带副标题的同号章（如「第一章 命运的开端」）→ 保留更完整的正文首行并贴左
  if (isBareChapOnly(kHead) && restBody && firstCleanLine.length <= 60 && !/[。；]/.test(firstCleanLine) &&
      CHAPTER_MARK_RE.test(firstCleanLine) && kFirst.startsWith(kHead) && kFirst.length > kHead.length &&
      BARE_CHAP_WITH_SUBTITLE_RE.test(firstCleanLine)) {
    return firstCleanLine + '\n\n' + restBody;
  }
  // 网页标题等于纯系列书名或「無題/无题/Untitled」占位名且不含章节号，而正文首行自带标准章节标题（如「第一章：身世之謎」「第三話「四人の休日」」）→ 采用正文首行防与「第N话 無題」撞车
  const isUntitledOrSeriesTitle = UNTITLED_TITLE_RE.test(cleanTitle) || (kSeries && looseKey(cleanTitle) === kSeries);
  if (!CHAPTER_MARK_RE.test(cleanTitle) && isUntitledOrSeriesTitle && restBody &&
      firstCleanLine.length <= 60 && !/[。；]/.test(firstCleanLine) && CHAPTER_MARK_RE.test(firstCleanLine)) {
    return firstCleanLine + '\n\n' + restBody;
  }
  // 反向卷前缀消重：网页标题不带卷前缀（如「第一章 标题」），正文首行反带卷/部前缀（如「第四卷 第一章 标题」）→ 保留更完整的正文首行防双写
  if (restBody && firstCleanLine.length <= 80 && !/[。；]/.test(firstCleanLine) && HEAD_VOL_PREFIX_RE.test(firstCleanLine)) {
    const firstNoVol = firstCleanLine.replace(HEAD_VOL_PREFIX_RE, '').replace(/\s*[\]】）)]\s*$/, '').trim();
    const kFirstNoVol = looseKey(firstNoVol);
    if (kFirstNoVol && (kFirstNoVol === kHead || (kHead && kFirstNoVol.startsWith(kHead) && kHead.length >= 3))) {
      return firstCleanLine + '\n\n' + restBody;
    }
  }
  // 正文以独立序幕（如 プロローグ / 序章）开头，且前 40 行内已完整出现与 headLine 相等的独立章节行时，免在顶部再双写 headLine
  if (restBody && PROLOGUE_LEAD_RE.test(firstCleanLine)) {
    const normTarget = normHead(headLine);
    const previewLines = restBody.split('\n').slice(0, 40);
    if (previewLines.some((ln) => normHead(ln.replace(STRIP_MD_HEAD_RE, '').trim()) === normTarget)) {
      if (/^[ \t\u3000\u00a0]/.test(bodyTrimmedStart) || STRIP_MD_HEAD_RE.test(firstBodyLine)) {
        return firstCleanLine + '\n\n' + restBody;
      }
      return bodyTrimmedStart;
    }
  }
  if (matchesStrippedChap(firstCleanLine)) {
    // 若网页标题带超长裸书名前缀（>=20 字）而正文首行已是干净标准章头，优先保留干净正文首行避免长前缀触发脏空格与识别截断
    const barePrefixLen = strippedBare !== headLine ? (headLine.length - strippedBare.length) : 0;
    if (barePrefixLen >= 20 && kStrippedBare && looseKey(firstCleanLine) === kStrippedBare) {
      return restBody ? (firstCleanLine + '\n\n' + restBody) : firstCleanLine;
    }
    // 保留含卷/书名前缀或规范数字格式的完整 headLine，去掉正文首行重复标题及其紧随空行
    return restBody ? (headLine + '\n\n' + restBody) : headLine;
  }
  if (!CHAPTER_MARK_RE.test(firstCleanLine) && restBody && kFirst && (kFirst.length >= 2 || firstCleanLine === cleanTitle) && kFirst === looseKey(cleanTitle)) {
    // 网页标题不含章节号（如“雨夜邂逅”被规范为“第1话 雨夜邂逅”）且正文首行重复写了相同标题时，去掉重复首行
    return headLine + '\n\n' + restBody;
  }
  return headLine + '\n\n' + renderedText;
}

function enrichNotFoundNoCookie(err, hasCookie, targetLabel) {
  if (!hasCookie && err instanceof PixivError && err.kind === 'notfound' && !/未配置\s*Cookie/.test(err.message)) {
    return new PixivError(
      'notfound',
      err.message + `（当前未配置 Cookie；若该${targetLabel}为 R-18 或登录限定内容，Pixiv 对未登录请求也会返回不存在，请先设置 Cookie 后重试）`,
      { status: err.status, url: err.url }
    );
  }
  return err;
}
function chapterTitleLine(order, title) {
  const t = cleanWebTitleMarkup(title);
  if (t && CHAPTER_MARK_RE.test(t)) {
    return t;
  }
  return `第${Number(order) || 1}话` + (t ? ' ' + t : '');
}

function metaOf(novel, order, seriesMeta) {
  return {
    id: novel.id,
    title: novel.title,
    author: novel.userName,
    userId: novel.userId,
    series: seriesMeta ? { id: seriesMeta.id, title: seriesMeta.title, order } : null,
    tags: novel.tags,
    wordCount: novel.wordCount,
    createDate: novel.createDate,
    url: novelUrl(novel.id),
    savedAt: new Date().toISOString(),
  };
}

class PixivCore {
  constructor(opts = {}) {
    this.opts = opts;
    this.fetcher = new Fetcher(opts);
    this.api = new Api(this.fetcher, opts);
    this.writer = new Writer(opts);
    this.log = opts.log || (() => {});
    this.forceSeries = new Set();
    this.forceNovels = new Set();
    this.forceUsers = new Set();
  }

  parseInput(t) { return parseInput(t); }

  // 每次任务入口统一挂载取消信号（fetcher 请求/退避/重试全程可中断）
  _bindSignal(ctx) {
    this.fetcher.signal = (ctx && ctx.signal) || null;
  }

  // 单篇 → 作者名/标题.txt
  async downloadNovel(novelId, ctx = {}) {
    this._bindSignal(ctx);
    let novel;
    try {
      novel = await this.api.novel(novelId);
    } catch (e) {
      throw enrichNotFoundNoCookie(e, !!(this.fetcher && this.fetcher.cookie), '作品');
    }
    if (ctx && ctx.skipSeriesIds && novel.seriesNav && ctx.skipSeriesIds.has(String(novel.seriesNav.seriesId))) {
      this.log(`单篇 ${novel.id}（《${novel.title}》）属于本次抓取失败的系列 ${novel.seriesNav.seriesId}，已跳过避免散落到作者根目录`);
      return {
        type: 'novel',
        id: novel.id,
        title: novel.title,
        skipped: true,
        skippedFailedSeries: true,
        unknownMarkers: [],
        seriesNav: novel.seriesNav,
      };
    }
    const rendered = renderContent(novel.content, { ...this.opts, embeddedImages: novel.raw && novel.raw.textEmbeddedImages });
    if (!rendered.text.trim()) {
      // 登录限定或 R-18 作品在 Cookie 失效/未登录/未开启 R-18 显示时, pixiv 返回 200+完整元数据但正文为空
      throw new PixivError('empty', emptyContentHint(novel));
    }
    const file = this.writer.novelPath(novel.userName, novel.userId, novel.title, novel.id);
    const overwrite = this.forceNovels.has(String(novelId));
    let r;
    try {
      r = this.writer.saveText(file, rendered.text, { overwrite, backup: true });
    } finally {
      this.forceNovels.delete(String(novelId));
    }
    this.writer.writeUrlNote(path.dirname(file), novelUrl(novel.id), novel.title);
    const prevRecord = this.writer.manifest.novels[novel.id];
    if (overwrite && !r.skipped && prevRecord && prevRecord.file) {
      try {
        const oldFile = this.writer.safePath(prevRecord.file);
        if (!sameFsPath(oldFile, file) && fs.existsSync(oldFile)) {
          archiveFile(oldFile);
          const oldMeta = oldFile.replace(/\.txt$/i, '') + '.meta.json';
          const newMeta = file.replace(/\.txt$/i, '') + '.meta.json';
          if (!sameFsPath(oldMeta, newMeta) && fs.existsSync(oldMeta)) {
            archiveFile(oldMeta);
          }
        }
      } catch (_) { /* ignore invalid legacy path */ }
    }
    if (!r.skipped) {
      this.writer.writeMeta(file, metaOf(novel, 0, null));
    }
    this.writer.manifest.novels[novel.id] = {
      title: novel.title,
      author: novel.userName,
      userId: novel.userId,
      file: this.writer.relative(file),
      seriesNav: novel.seriesNav,
      fetchedAt: (r.skipped && prevRecord && prevRecord.fetchedAt) ? prevRecord.fetchedAt : new Date().toISOString(),
    };
    this.writer.saveManifest();
    if (rendered.unknown.length) this.log(`未识别标记(${novel.id}): ${rendered.unknown.join(' ')}`);
    ctx.onProgress && ctx.onProgress(1, 1, `单篇《${novel.title}》${r.skipped ? '(已存在跳过)' : '已保存'}`);
    return { type: 'novel', id: novel.id, title: novel.title, file, skipped: r.skipped, unknownMarkers: rendered.unknown, seriesNav: novel.seriesNav };
  }

  // 强制重抓只标记意图；成功拿到正文后备份替换，失败时保留旧文件。
  clearSeries(id) {
    const key = String(id);
    const entry = this.writer.manifest.series[key];
    if (entry) {
      if (entry.dir) this.writer.safePath(entry.dir);
      for (const file of entry.files || []) if (file.file) this.writer.safePath(file.file);
    }
    this.forceSeries.add(key);
    return !!entry;
  }
  clearNovel(id) {
    const key = String(id);
    const entry = this.writer.manifest.novels[key];
    if (entry && entry.file) this.writer.safePath(entry.file);
    this.forceNovels.add(key);
    return !!entry;
  }
  clearUser(id) {
    const key = String(id);
    this.forceUsers.add(key);
    return Object.values(this.writer.manifest.series).some((e) => e && String(e.userId) === key) ||
      Object.values(this.writer.manifest.novels).some((e) => e && String(e.userId) === key);
  }

  // 系列 → 作者名/系列名/NNN 标题.txt + _合并.txt + 链接注记
  // 章节列表本身只含 {id, order}（无标题），标题随正文一并抓取；已抓过的章按 manifest 记录跳过
  async downloadSeries(seriesId, ctx = {}) {
    this._bindSignal(ctx);
    const force = this.forceSeries.has(String(seriesId));
    let meta;
    let chapters;
    try {
      ({ meta, chapters } = await this.api.seriesAll(seriesId));
    } catch (e) {
      throw enrichNotFoundNoCookie(e, !!(this.fetcher && this.fetcher.cookie), '系列');
    }
    let seriesEnteredWritePhase = false;
    try {
    seriesEnteredWritePhase = true;
    let entry = this.writer.manifest.series[seriesId];
    if (!chapters.length) {
      if (!entry) {
        const hasCookieNow = !!(this.fetcher && this.fetcher.cookie);
        const hint = meta.publishedContentCount > 0 && !hasCookieNow
          ? `（系列标示共 ${meta.publishedContentCount} 章但未返回可见章节，可能为 R-18 或登录限定，请设置有效 Cookie 后重试）`
          : '';
        this.log(`系列 ${seriesId} 没有可下载的章节${hint}`);
        return {
          type: 'series',
          id: seriesId,
          title: meta.title,
          author: meta.userName,
          total: 0,
          saved: 0,
          skipped: 0,
          failures: [],
          savedChapterIds: [],
          allChapterIds: [],
          mergedFile: '',
        };
      }
      this.log(`系列 ${seriesId} 没有可下载的章节`);
    }
    const legacy = !entry || !entry.dir;
    let dir = null;
    if (entry && entry.dir) {
      try {
        const existingDir = this.writer.safePath(entry.dir);
        if (fs.existsSync(existingDir)) dir = existingDir;
      } catch (_) { dir = null; }
    }
    if (!dir) dir = this.writer.seriesDir(meta.userName, meta.userId, meta.title, seriesId);
    if (!entry) {
      entry = {
        title: meta.title,
        author: meta.userName,
        userId: meta.userId,
        url: seriesUrl(seriesId),
        files: [],
        failed: [],
      };
      this.writer.manifest.series[seriesId] = entry;
    }
    const legacyAuthor = entry.author;
    const legacyTitle = entry.title;
    const ambiguousLegacy = legacy && Object.entries(this.writer.manifest.series).some(([id, other]) => id !== String(seriesId) && other.author === legacyAuthor && other.title === legacyTitle);
    // 在覆盖 entry.dir 前，先把旧版记录缺失的相对路径回填好，防止中途取消续传时丢失旧路径定位
    if (legacy && !ambiguousLegacy) {
      for (const f of entry.files || []) {
        if (f && !f.file) {
          try {
            const ord = f.order || 1;
            const lp = this.writer.legacyChapterPath(legacyAuthor, entry.userId, legacyTitle, ord, f.title || '第' + ord + '话');
            f.file = this.writer.relative(lp);
          } catch (_) { /* ignore invalid legacy path */ }
        }
      }
    }
    entry.dir = this.writer.relative(dir);
    entry.title = meta.title;
    entry.author = meta.userName;

    const knownIds = new Map(entry.files.map(f => [String(f.id), f]));
    let reordered = false;
    if (!legacy && !ambiguousLegacy && !force && entry.files.length) {
      const targetOrderById = new Map(chapters.map((c, idx) => [String(c.id), c.order || idx + 1]));
      const moves = [];
      for (const known of entry.files) {
        if (!known || !known.file) continue;
        const desiredOrder = targetOrderById.get(String(known.id));
        if (!desiredOrder || !known.order || known.order === desiredOrder) continue;
        let oldPath;
        let newPath;
        try {
          oldPath = this.writer.safePath(known.file);
          newPath = this.writer.chapterPathInDir(dir, desiredOrder, known.title);
        } catch (_) {
          continue;
        }
        if (fs.existsSync(oldPath)) {
          moves.push({ known, oldOrder: known.order, newOrder: desiredOrder, oldPath, newPath });
        }
      }
      if (moves.length) {
        const norm = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
        const oldPathSet = new Set(moves.map((mv) => norm(mv.oldPath)));
        const seenTargets = new Set();
        let conflictMsg = '';
        for (const mv of moves) {
          const nk = norm(mv.newPath);
          if (seenTargets.has(nk)) {
            conflictMsg = '目标章节路径重复: ' + path.basename(mv.newPath);
            break;
          }
          seenTargets.add(nk);
          if (fs.existsSync(mv.newPath) && !oldPathSet.has(nk)) {
            conflictMsg = '目标章节文件已存在: ' + path.basename(mv.newPath);
            break;
          }
        }
        if (conflictMsg) {
          this.log(`系列《${meta.title}》本地文件重排跳过: ${conflictMsg}`);
        } else {
          const staged = [];
          const committed = [];
          const stamp = Date.now();
          try {
            for (let mIdx = 0; mIdx < moves.length; mIdx++) {
              const mv = moves[mIdx];
              const tmpPath = mv.oldPath + '.reorder-' + stamp + '-' + mIdx + '.tmp';
              fs.renameSync(mv.oldPath, tmpPath);
              const oldMeta = mv.oldPath.replace(/\.txt$/i, '') + '.meta.json';
              let tmpMeta = null;
              let oldMetaContent = null;
              if (fs.existsSync(oldMeta)) {
                try { oldMetaContent = fs.readFileSync(oldMeta, 'utf8'); } catch (_) { oldMetaContent = null; }
                tmpMeta = oldMeta + '.reorder-' + stamp + '-' + mIdx + '.tmp';
                fs.renameSync(oldMeta, tmpMeta);
              }
              staged.push({ ...mv, oldFile: mv.known.file, tmpPath, tmpMeta, oldMeta, oldMetaContent });
            }
            for (const st of staged) {
              if (fs.existsSync(st.newPath)) {
                throw new Error('目标章节文件已存在: ' + path.basename(st.newPath));
              }
              const oldHead = chapterTitleLine(st.oldOrder, st.known.title);
              const newHead = chapterTitleLine(st.newOrder, st.known.title);
              const rec = { st, newMeta: null, oldHead, hasBom: false, headChanged: false, textCommitted: false, metaCommitted: false };
              committed.push(rec);
              let headChanged = false;
              if (oldHead !== newHead) {
                const rawTxt = fs.readFileSync(st.tmpPath, 'utf8');
                const hasBom = rawTxt.charCodeAt(0) === 0xFEFF;
                rec.hasBom = hasBom;
                const lines = (hasBom ? rawTxt.slice(1) : rawTxt).replace(/\r\n?/g, '\n').split('\n');
                if (lines[0] === oldHead) {
                  lines[0] = newHead;
                  this.writer.saveText(st.newPath, (hasBom ? '\ufeff' : '') + lines.join('\n'), { overwrite: true });
                  fs.unlinkSync(st.tmpPath);
                  headChanged = true;
                } else {
                  fs.renameSync(st.tmpPath, st.newPath);
                }
              } else {
                fs.renameSync(st.tmpPath, st.newPath);
              }
              rec.textCommitted = true;
              rec.headChanged = headChanged;
              let newMeta = null;
              if (st.tmpMeta) {
                newMeta = st.newPath.replace(/\.txt$/i, '') + '.meta.json';
                rec.newMeta = newMeta;
                if (st.oldMetaContent) {
                  let parsed = null;
                  let jsonOk = false;
                  try {
                    parsed = JSON.parse(st.oldMetaContent);
                    jsonOk = true;
                  } catch (_) {
                    jsonOk = false;
                  }
                  if (jsonOk) {
                    if (parsed && parsed.series) parsed.series.order = st.newOrder;
                    this.writer.saveText(newMeta, JSON.stringify(parsed, null, 2), { overwrite: true });
                    fs.unlinkSync(st.tmpMeta);
                  } else {
                    fs.renameSync(st.tmpMeta, newMeta);
                  }
                } else {
                  fs.renameSync(st.tmpMeta, newMeta);
                }
                rec.metaCommitted = true;
              }
              st.known.order = st.newOrder;
              st.known.file = this.writer.relative(st.newPath);
            }
            reordered = true;
            this.log(`系列《${meta.title}》检测到章节顺序变动，已同步重排 ${staged.length} 个本地文件`);
          } catch (err) {
            for (let cIdx = committed.length - 1; cIdx >= 0; cIdx--) {
              const cm = committed[cIdx];
              const st = cm.st;
              st.known.order = st.oldOrder;
              st.known.file = st.oldFile;
              try {
                if (cm.textCommitted && fs.existsSync(st.newPath)) {
                  if (cm.headChanged) {
                    const rawBack = fs.readFileSync(st.newPath, 'utf8');
                    const linesBack = (cm.hasBom ? rawBack.replace(/^\uFEFF/, '') : rawBack).replace(/\r\n?/g, '\n').split('\n');
                    linesBack[0] = cm.oldHead;
                    this.writer.saveText(st.tmpPath, (cm.hasBom ? '\ufeff' : '') + linesBack.join('\n'), { overwrite: true });
                    fs.unlinkSync(st.newPath);
                  } else {
                    fs.renameSync(st.newPath, st.tmpPath);
                  }
                }
              } catch (_) { /* ignore */ }
              try {
                if (cm.metaCommitted && cm.newMeta && fs.existsSync(cm.newMeta) && st.tmpMeta) {
                  if (st.oldMetaContent) {
                    this.writer.saveText(st.tmpMeta, st.oldMetaContent, { overwrite: true });
                    fs.unlinkSync(cm.newMeta);
                  } else {
                    fs.renameSync(cm.newMeta, st.tmpMeta);
                  }
                }
              } catch (_) { /* ignore */ }
            }
            for (const st of staged) {
              try { if (fs.existsSync(st.tmpPath) && !fs.existsSync(st.oldPath)) fs.renameSync(st.tmpPath, st.oldPath); } catch (_) { /* ignore */ }
              try { if (st.tmpMeta && fs.existsSync(st.tmpMeta) && !fs.existsSync(st.oldMeta)) fs.renameSync(st.tmpMeta, st.oldMeta); } catch (_) { /* ignore */ }
            }
            this.log(`系列《${meta.title}》本地文件重排跳过: ${err.message}`);
          }
        }
      }
    }
    const failures = [];
    let saved = 0;
    let skipped = 0;
    let emptyStreak = 0;
    // 仅在系列确实存在后续公开可见章节且当前未配置 Cookie 时，预跳过 series_content 标为 R-18 隐藏的章节
    // （避免混合系列里为了碰 3 次壁白发 3 次必空请求；若已配置 Cookie 或全系列均为 R-18 则照常请求以给出精准排障提示）
    const hasCookie = !!(this.fetcher && this.fetcher.cookie);
    const hasVisibleInSeries = chapters.some((c) => c && c.title && !c.restricted && !c.maybeR18Hidden);
    let skipHiddenR18 = !hasCookie && hasVisibleInSeries;
    const total = chapters.length;
    let savedInLoop = false;
    try {
    for (let i = 0; i < total; i++) {
      if (ctx.signal && ctx.signal.aborted) { this.log('已取消（写完当前章后停止，可再次运行续传）'); break; }
      const ch = chapters[i];
      const order = ch.order || i + 1;
      let forceWrite = force;
      const known = knownIds.get(String(ch.id));
      let oldKnownPath = null;
      if (known && known.file) {
        try { oldKnownPath = this.writer.safePath(known.file); } catch (_) { oldKnownPath = null; }
      }
      if (known && !force && !ambiguousLegacy) {
        // 自愈: manifest 记录已抓, 但文件已不在盘上（被手动清理）或只剩标题行空壳（空正文 bug 的产物）→ 重新下载
        const knownPath = oldKnownPath || (legacy
          ? this.writer.legacyChapterPath(legacyAuthor, entry.userId, legacyTitle, known.order || order, known.title || '第' + order + '话')
          : this.writer.chapterPathInDir(dir, known.order || order, known.title));
        oldKnownPath = knownPath;
        known.file = this.writer.relative(knownPath);
        if (fs.existsSync(knownPath)) {
          let shellOnly = false;
          try {
            const st = fs.statSync(knownPath);
            if (st.size <= 4096) {
              const txt = fs.readFileSync(knownPath, 'utf8');
              if (txt.split(/\r?\n/).slice(1).join('').trim().length === 0) shellOnly = true;
            }
          } catch (e) { /* 读取失败 → 当作正常存在 */ }
          if (shellOnly) {
            this.log(`章节 ${ch.id} 文件只有标题行（空壳），重新下载`);
            forceWrite = true;
          } else {
            ctx.onProgress && ctx.onProgress(i, total, `《${meta.title}》${pad3(order)} ${known.title}（已存在跳过）`);
            skipped++;
            continue;
          }
        } else {
          this.log(`章节 ${ch.id} 在 manifest 有记录但文件缺失，重新下载`);
          forceWrite = true;
        }
      }
      if (!known && ch.restricted) {
        const msg = ch.restricted === 'mypixiv' ? '好P友限定章节，当前账号无权查看' : '非公开章节，当前账号无权查看';
        this.log(`章节 ${ch.id}：${msg}（已跳过，不触发熔断）`);
        failures.push({ id: ch.id, title: ch.title || '', kind: 'restricted', message: msg });
        continue;
      }
      if (!known && skipHiddenR18 && ch.maybeR18Hidden) {
        const msg = 'R-18 章节不可见（请检查有效 Cookie 并开启“浏览R-18作品”显示设置后重跑补齐）';
        this.log(`章节 ${ch.id}：${msg}（已跳过，继续抓取剩余全年龄章节）`);
        failures.push({ id: ch.id, title: ch.title || '', kind: 'empty', r18Hidden: true, message: msg });
        continue;
      }
      ctx.onProgress && ctx.onProgress(i, total, `《${meta.title}》${pad3(order)} ${known ? known.title : (ch.title || '(新章)')}`);
      try {
        const novel = await this.api.novel(ch.id);
        const rendered = renderContent(novel.content, { ...this.opts, embeddedImages: novel.raw && novel.raw.textEmbeddedImages });
        if (!rendered.text.trim()) {
          const isRestricted = !!(novel.raw && (novel.raw.restrict === 1 || novel.raw.restrict === 2));
          const isR18Hidden = !isRestricted && !!(novel.xRestrict > 0 || ch.maybeR18Hidden);
          const isLoginOnly = !isRestricted && !isR18Hidden && !!(novel.raw && novel.raw.isLoginOnly);
          const msg = emptyContentHint(novel);
          this.log(`章节 ${ch.id}（${novel.title}）：${msg}`);
          const failEntry = { id: ch.id, title: novel.title, kind: isRestricted ? 'restricted' : 'empty', message: msg };
          if (isR18Hidden) failEntry.r18Hidden = true;
          if (isLoginOnly) failEntry.loginOnly = true;
          failures.push(failEntry);
          if (isRestricted) continue;
          emptyStreak++;
          if (emptyStreak >= 3) {
            const hasMoreVisible = chapters.slice(i + 1).some((c) => c && c.title && !c.restricted && !c.maybeR18Hidden);
            if (hasMoreVisible) {
              skipHiddenR18 = true;
              this.log('连续 3 章空正文，但系列后续仍有公开可见章节 —— 跳过后续不可见 R-18 章节并继续抓取其余公开章（设置有效 Cookie 并开启 R-18 后重跑可补齐）。');
              continue;
            }
            this.log('连续 3 章空正文 —— 停止本系列剩余章节。请通过“管理 Cookie”检查 Cookie 是否失效、账号是否开启 R-18 显示，处理后重新抓取即可自动补齐。');
            break;
          }
          continue;
        }
        emptyStreak = 0;
        const file = this.writer.chapterPathInDir(dir, order, novel.title);
        // 首行 = 章节名（网页上的”第X章 XXXX”），供章节导航与合并版直接识别；若正文首行已自带相同或去卷前缀的章节标题则去重防双写
        const headLine = chapterTitleLine(order, novel.title);
        const chapterPayload = dedupeChapterPayload(headLine, novel.title, rendered.text, meta.title);
        const r = this.writer.saveText(file, chapterPayload, { overwrite: forceWrite, backup: true });
        if (!r.skipped) {
          saved++;
          // 章节标题改名且重抓成功时，将旧路径文件（及伴随 .meta.json）归档为 .bak，避免目录残留两份同序号章节
          if (oldKnownPath && !sameFsPath(oldKnownPath, file) && fs.existsSync(oldKnownPath)) {
            archiveFile(oldKnownPath);
            const oldMeta = oldKnownPath.replace(/\.txt$/i, '') + '.meta.json';
            const newMeta = file.replace(/\.txt$/i, '') + '.meta.json';
            if (!sameFsPath(oldMeta, newMeta) && fs.existsSync(oldMeta)) {
              archiveFile(oldMeta);
            }
          }
        }
        const record = known || {};
        Object.assign(record, { id: String(ch.id), order, title: novel.title, file: this.writer.relative(file) });
        if (!known) entry.files.push(record);
        knownIds.set(String(ch.id), record);
        const metaFilePath = file.replace(/\.txt$/i, '') + '.meta.json';
        if (!r.skipped || !fs.existsSync(metaFilePath)) {
          this.writer.writeMeta(file, metaOf(novel, order, meta));
        }
        if (rendered.unknown.length) this.log(`未识别标记(${ch.id}): ${rendered.unknown.join(' ')}`);
        this.writer.saveManifest({ checkpoint: true });
      } catch (e) {
        if (e.kind === 'auth' || e.isConfigError) throw e; // finally 会持久化已完成章节
        if (ctx.signal && ctx.signal.aborted) { this.log('已取消（已保存完成章节，可再次运行续传）'); break; }
        failures.push({ id: ch.id, title: ch.title || '', kind: e.kind || 'error', message: e.message });
        this.log(`章节 ${ch.id} 失败(${e.kind}): ${e.message}`);
      }
    }
    savedInLoop = true;
    } finally { if (!savedInLoop) this.writer.saveManifest(); }
    const wasAborted = !!(ctx.signal && ctx.signal.aborted);
    let pruned = 0;
    const emptyRemoteWithLocal = chapters.length === 0 && entry.files.length > 0;
    if (emptyRemoteWithLocal) {
      this.log(`系列《${meta.title}》远端返回空章节列表（可能需登录/权限受限或临时异常），已保留既有本地记录与合并文件`);
    } else if (!wasAborted) {
      const remoteIds = new Set(chapters.map((c) => String(c.id)));
      const beforeLen = entry.files.length;
      if (remoteIds.size > 0) {
        entry.files = entry.files.filter((f) => f && remoteIds.has(String(f.id)));
        pruned = beforeLen - entry.files.length;
        if (pruned > 0) {
          this.log(`系列《${meta.title}》有 ${pruned} 章已从远端系列移除，已移出活跃记录（本地文件保留）`);
        }
      }
      entry.latestNovelId = meta.latestNovelId || (chapters.length ? String(chapters[chapters.length - 1].id) : '');
      entry.lastPublishedTimestamp = Number(meta.lastPublishedTimestamp || 0);
    }
    entry.files.sort((a, b) => (Number(a && a.order) || 0) - (Number(b && b.order) || 0));
    const prevCount = entry.count;
    const prevAborted = !!entry.aborted;
    const prevFailed = Array.isArray(entry.failed) ? entry.failed : [];
    const isUnactionableFail = (f) => !!(f && (f.kind === 'restricted' || (!hasCookie && (isR18FailRecord(f) || isLoginOnlyFailRecord(f)))));
    const failSig = (arr) => arr.map((f) => String(f && f.id) + ':' + (f && f.kind === 'restricted' ? 'r' : (isLoginOnlyFailRecord(f) ? 'l' : 'x'))).sort().join(',');
    const prevUnactionableOnly = prevFailed.length > 0 && prevFailed.every(isUnactionableFail);
    const curUnactionableOnly = failures.length > 0 && failures.every(isUnactionableFail);
    const sameUnactionable = prevUnactionableOnly && curUnactionableOnly && failSig(prevFailed) === failSig(failures);
    if (!emptyRemoteWithLocal) entry.count = meta.publishedContentCount;
    entry.aborted = wasAborted;
    entry.fetchedAt = new Date().toISOString();
    entry.failed = failures;
    this.writer.writeUrlNote(dir, seriesUrl(seriesId), meta.title);
    const mergedTarget = path.join(dir, '_合并.txt');
    const needMerged = !wasAborted && !emptyRemoteWithLocal && (saved > 0 || reordered || pruned > 0 || (prevFailed.length > 0 && failures.length === 0) || (failures.length > 0 && !sameUnactionable) || force || prevAborted || prevCount !== meta.publishedContentCount || !entry.mergedFile || !fs.existsSync(mergedTarget));
    if (needMerged) this.writeMerged(meta, chapters, dir, entry);
    this.writer.saveManifest();
    ctx.onProgress && ctx.onProgress(total, total, `系列《${meta.title}》完成 新${saved}/跳${skipped}/败${failures.length}`);
    return {
      type: 'series',
      id: seriesId,
      title: meta.title,
      author: meta.userName,
      total,
      saved,
      skipped,
      failures,
      savedChapterIds: entry.files.map((f) => String(f.id)),
      allChapterIds: chapters.map((c) => String(c.id)),
      mergedFile: mergedTarget,
    };
    } finally {
      if (seriesEnteredWritePhase) {
        this.forceSeries.delete(String(seriesId));
      }
    }
  }

  writeMerged(meta, chapters, dir, entry) {
    const byId = new Map(entry.files.map((f) => [String(f.id), f]));
    const failedById = new Map((Array.isArray(entry.failed) ? entry.failed : []).map((f) => [String(f && f.id), f]));
    const rawTitle = String(meta.title || '').trim();
    const displayTitle = rawTitle.startsWith('《') ? rawTitle : `《${rawTitle}》`;
    const parts = [displayTitle, `作者：${meta.userName}　来源：${seriesUrl(meta.id)}`];
    let missing = 0;
    chapters.forEach((ch) => {
      const rec = byId.get(String(ch.id));
      const order = (rec && rec.order) || ch.order;
      const title = (rec && rec.title) || `第${order}话`;
      parts.push('');
      try {
        // 仅对已落盘记录定位文件路径（优先 rec.file，其次当前 dir 内路径），移入 try 内防单条损坏路径炸毁整本合并
        const file = rec
          ? (rec.file ? this.writer.safePath(rec.file) : this.writer.safePath(path.join(dir, pad3(Math.max(1, Math.min(999999, Math.floor(Number(order)) || 1))) + ' ' + sanitizeName(title) + '.txt')))
          : '';
        if (!file) throw new Error('chapter missing');
        // 章节文件自带章节名首行，直接拼接即可（剥除可能存在的 UTF-8 BOM）
        const text = fs.readFileSync(file, 'utf8');
        parts.push(text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trimEnd());
      } catch (e) {
        missing++;
        const failRec = failedById.get(String(ch.id));
        const isR18Fail = !!(isR18FailRecord(failRec) || (failRec && failRec.kind === 'empty' && ch.maybeR18Hidden));
        const isLoginOnlyFail = !isR18Fail && isLoginOnlyFailRecord(failRec);
        const placeholder = (ch.restricted || (failRec && failRec.kind === 'restricted'))
          ? '（本章为好P友限定或非公开章节，当前账号无权查看）'
          : isR18Fail
            ? '（本章为 R-18 章节，请设置有效 Cookie 并开启“浏览R-18作品”后重跑补齐）'
            : isLoginOnlyFail
              ? '（本章为登录限定章节，请设置有效 Cookie 后重跑补齐）'
              : '（本章下载失败，重跑抓取可补上）';
        parts.push(chapterTitleLine(order, (rec && rec.title) || ch.title || (failRec && failRec.title)), '', placeholder);
      }
    });
    const merged = path.join(dir, '_合并.txt');
    this.writer.saveText(merged, parts.join('\n'), { overwrite: true });
    entry.mergedFile = this.writer.relative(merged);
    if (missing) this.log(`合并版有 ${missing} 章下载失败，已在对应位置留占位`);
  }

  // 作者全量 → 全部系列 + 剩余散篇（系列已覆盖的 ID 不重复抓）
  async downloadUser(userId, ctx = {}) {
    this._bindSignal(ctx);
    const force = this.forceUsers.has(String(userId));
    try {
      const brief = await this.api.userBrief(userId);
      const works = await this.api.userWorks(userId);
      if (!works.novelIds.length && !works.seriesIds.length && !this.fetcher.cookie) {
        // 实测：未登录时 profile/all 对 R-18 作者返回全空，作品 ID 列表需要登录 Cookie
        throw new PixivError('auth', `作者 ${brief.name || userId} 的作品列表为空且未配置 Cookie：R-18 作者的作品 ID 列表登录后才可见（也可能是该作者确实没有作品）`);
      }
      this.log(`作者 ${brief.name || userId}：${works.seriesIds.length} 个系列 / ${works.novelIds.length} 个作品 ID`);
      const covered = new Set();
      const failedSeriesIds = new Set();
      const seriesResults = [];
      const failures = [];
      for (const sid of works.seriesIds) {
        if (ctx.signal && ctx.signal.aborted) break;
        try {
          if (force) this.clearSeries(sid);
          const r = await this.downloadSeries(sid, ctx);
          seriesResults.push(r);
          failures.push(...r.failures.map(f => '系列 ' + sid + ' / ' + f.id + ': ' + f.message));
          (r.allChapterIds || r.savedChapterIds || []).forEach((id) => covered.add(String(id)));
        } catch (e) {
          failedSeriesIds.add(String(sid));
          const knownSeries = this.writer.manifest.series[sid];
          if (knownSeries && Array.isArray(knownSeries.files)) {
            knownSeries.files.forEach((f) => f && f.id && covered.add(String(f.id)));
          }
          if (e.kind === 'auth' || e.isConfigError) throw e;
          if (ctx.signal && ctx.signal.aborted) break;
          failures.push(`系列 ${sid}: ${e.message}`);
        }
      }
      const rest = works.novelIds.filter((id) => !covered.has(String(id)));
      const novelResults = [];
      const novelCtx = failedSeriesIds.size ? { ...ctx, skipSeriesIds: failedSeriesIds } : ctx;
      for (const nid of rest) {
        if (ctx.signal && ctx.signal.aborted) break;
        try {
          if (force) this.clearNovel(nid);
          const nr = await this.downloadNovel(nid, novelCtx);
          if (!nr.skippedFailedSeries) novelResults.push(nr);
        } catch (e) {
          if (e.kind === 'auth' || e.isConfigError) throw e;
          if (ctx.signal && ctx.signal.aborted) break;
          failures.push(`单篇 ${nid}: ${e.message}`);
        }
      }
      const saved = seriesResults.reduce((n, r) => n + r.saved, 0) + novelResults.filter((r) => !r.skipped).length;
      const skipped = seriesResults.reduce((n, r) => n + r.skipped, 0) + novelResults.filter((r) => r.skipped).length;
      let userDir = '';
      if (saved > 0) {
        userDir = this.writer.authorDir(brief.name, userId);
      } else if (skipped > 0) {
        const candidateDir = path.join(this.writer.outputRoot, sanitizeName(brief.name || '用户', 48) + ' [' + String(userId) + ']');
        try {
          const safeCandidate = this.writer.safePath(candidateDir);
          if (fs.existsSync(safeCandidate)) userDir = safeCandidate;
        } catch (_) { /* ignore */ }
      }
      ctx.onProgress && ctx.onProgress(1, 1, `作者 ${brief.name || userId} 完成 新${saved}/跳${skipped}/败${failures.length}`);
      return { type: 'user', id: String(userId), name: brief.name, dir: userDir, series: seriesResults.length, novels: novelResults.length, saved, skipped, failures };
    } finally {
      this.forceUsers.delete(String(userId));
    }
  }

  // 增量更新：只拉每系列元数据对比总章数，有新增才进入下载流程
  // （旧章按 manifest 记录跳过，正文零重复抓取；倒序列表第一页天然覆盖最新章）
  async checkUpdates(ctx = {}) {
    this._bindSignal(ctx);
    const updates = [];
    const failures = [];
    const entries = Object.entries(this.writer.manifest.series);
    for (let idx = 0; idx < entries.length; idx++) {
      const [sid, entry] = entries[idx];
      if (ctx.signal && ctx.signal.aborted) break;
      ctx.onProgress && ctx.onProgress(idx, entries.length, `检查《${entry.title || sid}》`);
      try {
        const meta = await this.api.seriesMeta(sid);
        const savedCount = (entry.files || []).length;
        const oldCount = entry.count || savedCount;
        let localMissing = false;
        if (entry.mergedFile) {
          try {
            if (!fs.existsSync(this.writer.safePath(entry.mergedFile))) localMissing = true;
          } catch (_) { localMissing = true; }
        }
        if (!localMissing) {
          for (const f of entry.files || []) {
            if (!f) continue;
            try {
              let targetPath;
              if (f.file) {
                targetPath = this.writer.safePath(f.file);
              } else {
                const ord = Math.max(1, Math.min(999999, Math.floor(Number(f.order)) || 1));
                const chTitle = f.title || ('第' + ord + '话');
                targetPath = entry.dir
                  ? this.writer.safePath(path.join(entry.dir, String(ord).padStart(3, '0') + ' ' + sanitizeName(chTitle) + '.txt'))
                  : this.writer.legacyChapterPath(entry.author, entry.userId, entry.title, ord, chTitle);
              }
              if (!fs.existsSync(targetPath)) { localMissing = true; break; }
            } catch (_) { localMissing = true; break; }
          }
        }
        let knownLatestId = entry.latestNovelId ? String(entry.latestNovelId) : '';
        if (!knownLatestId && Array.isArray(entry.files) && entry.files.length > 0 && savedCount >= oldCount) {
          let maxOrderRec = null;
          for (const f of entry.files) {
            if (!f || !f.id) continue;
            if (!maxOrderRec || (Number(f.order) || 0) >= (Number(maxOrderRec.order) || 0)) {
              maxOrderRec = f;
            }
          }
          if (maxOrderRec) knownLatestId = String(maxOrderRec.id);
        }
        const latestChanged = !!(meta.latestNovelId && knownLatestId && String(meta.latestNovelId) !== knownLatestId);
        const tsAdvanced = !!(meta.lastPublishedTimestamp && entry.lastPublishedTimestamp && meta.lastPublishedTimestamp > entry.lastPublishedTimestamp);
        const failList = Array.isArray(entry.failed) ? entry.failed : [];
        const restrictedCount = failList.filter((f) => f && f.kind === 'restricted').length;
        const r18HiddenCount = !this.fetcher.cookie
          ? failList.filter(isR18FailRecord).length
          : 0;
        const loginOnlyCount = !this.fetcher.cookie
          ? failList.filter(isLoginOnlyFailRecord).length
          : 0;
        const unactionableCount = restrictedCount + r18HiddenCount + loginOnlyCount;
        const actionableFailures = failList.length - unactionableCount;
        const incomplete = !!entry.aborted || actionableFailures > 0 ||
          (oldCount > 0 && (savedCount + unactionableCount) < Math.min(oldCount, meta.publishedContentCount)) || localMissing;
        if (meta.publishedContentCount > oldCount || latestChanged || tsAdvanced || incomplete) {
          this.log(meta.publishedContentCount > oldCount
            ? `《${entry.title}》${oldCount} → ${meta.publishedContentCount} 章，补抓新章`
            : (latestChanged || tsAdvanced)
              ? `《${entry.title}》检测到章节更新或替换，正在同步`
              : localMissing
                ? `《${entry.title}》检测到本地章节或合集文件缺失，正在补齐`
                : `《${entry.title}》上次未抓完（已存 ${savedCount}/${meta.publishedContentCount} 章），继续补齐`);
          const result = await this.downloadSeries(sid, ctx);
          failures.push(...result.failures.map(f => '系列 ' + sid + ' / ' + f.id + ': ' + f.message));
          if (result.saved > 0 || meta.publishedContentCount > oldCount || latestChanged || tsAdvanced || localMissing) {
            updates.push({ id: sid, title: entry.title, oldCount: savedCount, newCount: meta.publishedContentCount, saved: result.saved, failures: result.failures.length });
          }
        } else if (unactionableCount > 0) {
          const skipParts = [];
          if (restrictedCount > 0) skipParts.push(restrictedCount + ' 章受限');
          if (r18HiddenCount > 0) skipParts.push(r18HiddenCount + ' 章 R-18 需 Cookie');
          if (loginOnlyCount > 0) skipParts.push(loginOnlyCount + ' 章登录限定需 Cookie');
          this.log(`《${entry.title}》无更新（已存 ${savedCount} 章，另有 ${skipParts.join('、')}）`);
        } else {
          this.log(`《${entry.title}》无更新（${oldCount} 章）`);
        }
      } catch (e) {
        if (e.kind === 'auth' || e.isConfigError) throw e;
        if (ctx.signal && ctx.signal.aborted) break;
        failures.push(`检查《${entry.title}》失败: ${e.message}`);
        this.log(failures[failures.length - 1]);
      }
    }
    return { updates, failures, aborted: !!(ctx.signal && ctx.signal.aborted) };
  }

  async downloadTargets(targets, ctx = {}) {
    const results = [];
    const failures = [];
    for (const t of targets) {
      if (ctx.signal && ctx.signal.aborted) break;
      ctx.onProgress && ctx.onProgress(0, 0, `开始处理 ${t.type} ${t.id}`);
      try {
        if (t.type === 'series') results.push(await this.downloadSeries(t.id, ctx));
        else if (t.type === 'user') results.push(await this.downloadUser(t.id, ctx));
        else results.push(await this.downloadNovel(t.id, ctx));
      } catch (e) {
        if (e.kind === 'auth' || e.isConfigError) throw e;
        if (ctx.signal && ctx.signal.aborted) break;
        failures.push({ target: t, kind: e.kind || 'error', message: e.message });
        this.log(`目标 ${t.type} ${t.id} 失败(${e.kind}): ${e.message}`);
      }
    }
    return { results, failures };
  }
}

module.exports = { PixivCore, PixivError, pad3, novelUrl, seriesUrl, sanitizeName };
