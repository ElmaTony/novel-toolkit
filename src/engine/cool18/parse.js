'use strict';

// cool18（留园书屋）解析层 —— 从 Python 版 cool18_scraper.py 移植为纯 JS
// 页面结构 (2026-10 验证):
//   标题: <h1 class="main-title">…</h1>
//   作者: 送交者: <a …>名字</a> … 于 YYYY-MM-DD HH:MM
//   正文: <div class="content-section" id="content-section"> 内的 <pre>…</pre>
//         （pre 无闭合时回退到 content-section 截断）
//   段落: 正文内 <p></p> 为段落分隔; 源文本含 ~60 字硬换行, 需合并
//   章节链: 正文开头 <B><font size=4> 内一串 <a href="…tid=…">【书名】(NN-MM)</a>

const PARA = '\x00'; // 强段落哨兵: <p></p> 与空行
const WRAP = '\x01'; // 待判定换行哨兵: <br> 与源文本换行（是段落边界还是硬换行由段首缩进判定）
const PREQUEL_VOL = -1; // 前传虚拟卷（排全书最前，不与正文第1章冲突）
const EXTRA_VOL = 1e8; // 番外/外传/后记/尾声虚拟卷（排全书正文后，不与正文冲突）
const BBS4 = 'https://www.cool18.com/bbs4/index.php?app=forum&act=threadview&tid=';
const BBS4_CHILD_LIST = 'https://www.cool18.com/bbs4/index.php?app=forum&act=achildlist&tid=';
const normalizeBoard = (board) => (/^bbs\d+$/i.test(String(board || '').trim()) ? String(board).trim().toLowerCase() : 'bbs4');
const boardBase = (board) => 'https://www.cool18.com/' + normalizeBoard(board) + '/index.php?app=forum&act=threadview&tid=';
const boardChildListBase = (board) => 'https://www.cool18.com/' + normalizeBoard(board) + '/index.php?app=forum&act=achildlist&tid=';
const { splitInlineBreaks } = require('../transforms');
const { decodeToUtf8 } = require('../encoding');
const { t2s, MODES: T2S_MODES } = require('../zh-convert');

const FW_MAP = {
  '０': '0', '１': '1', '２': '2', '３': '3', '４': '4',
  '５': '5', '６': '6', '７': '7', '８': '8', '９': '9',
  '－': '-', '—': '-', '–': '-', '（': '(', '）': ')'
};
const foldFW = (s) => String(s || '').replace(/[０-９－—–（）]/g, (c) => FW_MAP[c]);

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  emsp: '\u2003', ensp: '\u2002', thinsp: '\u2009', zwnj: '\u200C', zwj: '\u200D',
  hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’',
  ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', copy: '©',
  reg: '®', trade: '™', middot: '·', deg: '°', times: '×',
  divide: '÷', plusmn: '±', yen: '¥', cent: '¢', pound: '£',
  sect: '§', para: '¶', bull: '•', prime: '′', Prime: '″',
  frac12: '½', sup2: '²', sup3: '³', micro: 'µ', dagger: '†'
};

function isUnsafeCtrlCode(code) {
  return code === 0 || (code > 0 && code < 32 && code !== 9 && code !== 10 && code !== 13) ||
    (code >= 0xD800 && code <= 0xDFFF) || code > 0x10FFFF;
}

function unescapeEntities(s) {
  return String(s || '')
    .replace(/&#x([0-9a-fA-F]+);/g, (m, h) => {
      const code = parseInt(h, 16);
      if (isUnsafeCtrlCode(code)) return '';
      try { return String.fromCodePoint(code); } catch (e) { return m; }
    })
    .replace(/&#(\d+);/g, (m, d) => {
      const code = parseInt(d, 10);
      if (isUnsafeCtrlCode(code)) return '';
      try { return String.fromCodePoint(code); } catch (e) { return m; }
    })
    .replace(/&([a-zA-Z][a-zA-Z0-9]{1,10});/g, (m, name) => {
      if (Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, name)) return NAMED_ENTITIES[name];
      const lower = name.toLowerCase();
      return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, lower) ? NAMED_ENTITIES[lower] : m;
    });
}

function stripHtmlNoise(s) {
  return String(s || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
}

function cleanText(s) {
  return unescapeEntities(stripHtmlNoise(s).replace(/<\/?[a-zA-Z!/][^>]*>/g, '')).trim();
}

// 字节流 → 文本: 严格 UTF-8 → HTML meta charset → 双字节特征字评分（准确区分 Big5 与 GB18030）
function decodePage(buf) {
  if (!buf || !buf.length) return '';
  if (!buf.includes(0)) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch (e) { /* try meta charset / double-byte */ }
  }
  const head = buf.subarray(0, Math.min(buf.length, 4096)).toString('latin1');
  const cm = head.match(/<meta[^>]+charset\s*=\s*["']?\s*([a-zA-Z0-9_-]+)/i);
  if (cm) {
    const cs = cm[1].toLowerCase();
    const mapped = (cs === 'big5' || cs === 'big5-hkscs') ? 'big5'
      : (cs === 'gbk' || cs === 'gb2312' || cs === 'gb18030') ? 'gb18030'
      : '';
    if (mapped) {
      try { return new TextDecoder(mapped).decode(buf); } catch (e) { /* fallback below */ }
    }
  }
  return decodeToUtf8(buf).text;
}

const ANCHOR_RE = /<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>((?:(?!<a\b)[\s\S])*?)<\/a>/gi;

const isValidUid = (v) => /^[1-9]\d*$/.test(String(v || '').trim());

const isCool18HostUrl = (rawUrl) => {
  const s = String(rawUrl || '').trim();
  if (!/^https?:\/\//i.test(s)) return true;
  try {
    const host = new URL(s).hostname.toLowerCase();
    return /(?:^|\.)(?:cool18|6park)\.com$/.test(host);
  } catch (_) {
    return /(?:cool18|6park)\.com/i.test(s);
  }
};

const NON_VIEW_ACT_RE = /(?:^|[?&])act=(?:threadmanage|achildlist|post|reply|del|edit)\b/i;

const TID_PARAM_RE = /(?<![a-zA-Z0-9_])tid=(\d+)/i;

const EXPLICIT_BOOK_IGNORE_RE = /^(?:全文完|完结|完結|连载中?|連載中?|精校版?|未删减|未刪減|全本|合集|补完|補完|首发|首發|原创|原創|AI辅助|AI輔助|完|续|續|后续|後續|番外|番外篇|外传|外傳|后记|後記|尾声|尾聲|大结局|大結局|序章|序言|楔子|引子|前言|目录|目錄|索引|转载|轉載|重贴|重貼|失效重贴|失效重貼|补档|補檔|求文|求书|求書|推荐|推薦|旧文|舊文|前作|新作|短篇|中篇|长篇|長篇|上|中|下|前|后|後|第\s*[〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟0-9０-９]{1,8}\s*[章节節卷回部集话話幕篇]?|[〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟0-9０-９]{1,8}\s*[章节節卷回部集话話幕篇]|第?\s*[〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟0-9０-９]{1,8}(?:\.\d{1,4})?\s*[-－—–~～至到]+\s*第?\s*[〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟0-9０-９]{1,8}(?:\.\d{1,4})?\s*[章节節卷巻回部集话話幕篇]?\s*(?:全文完|完[结結]|完本|全本|全集|合集|未完[结結]?|连[载載]中?|完)?)$/;
const REF_CONTEXT_PREFIX_RE = /(?:旧文|舊文|前作|新作|其他作品|姊妹篇|相关作品|相關作品|推荐|推薦|另作|完结旧文|完結舊文|前篇旧作)\s*[:：]?\s*([【《][^】》\n]{2,40}[】》])\s*[:：\-—–]?\s*$/;
const BOOK_TITLE_CUTOFF_RE = /(?:第\s*[〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟0-9０-９]{1,8}\s*[章节節卷回部集话話]|[（(]\s*\d{1,4}\s*[-－—–~～]+\s*\d{1,4}|\s+[-—–]\s+)/;

function extractExplicitBookTitle(title) {
  const s = String(title || '').trim();
  if (!s) return '';
  const cutoffM = s.match(BOOK_TITLE_CUTOFF_RE);
  const cutoffIdx = cutoffM ? cutoffM.index : s.length;
  const pickFrom = (re, extraFilter) => {
    let bestBefore = '';
    let bestAny = '';
    for (const m of s.matchAll(re)) {
      const inner = m[1].trim();
      if (!inner || EXPLICIT_BOOK_IGNORE_RE.test(inner)) continue;
      if (extraFilter && !extraFilter(inner, m.index)) continue;
      if (m.index <= cutoffIdx && inner.length > bestBefore.length) bestBefore = inner;
      if (inner.length > bestAny.length) bestAny = inner;
    }
    return bestBefore || bestAny;
  };
  return pickFrom(/【([^】\n]{2,60})】/g)
    || pickFrom(/《([^》\n]{2,60})》/g)
    || pickFrom(/\[([^\]\n]{2,48})\]/g, (inner, idx) => idx <= cutoffIdx && /[\u4e00-\u9fff]{2,}/.test(inner) && !/^(?:\d+[pP]|AI[辅輔]助|原[创創]|转[载載]|连[载載]|完[结結]?|精校|未[删刪][减減]|全本|合集|短篇|中篇|长[篇]|長篇|同人|玄幻|都市|校园|古风|伦理|红绿|暴虐|异国|其他)$/i.test(inner));
}

function normalizeBookKey(name) {
  let s = t2s(String(name || ''), { mode: T2S_MODES.STRICT }).toLowerCase();
  s = s
    .replace(/[（(][^）)]{1,16}[）)]/g, '')
    .replace(/(?:同人续|番外篇|完结篇|完整版|精校版|未删减|未删节|全本|合集|番外|外传|后传|续写|前传|续集|续篇|续|上|中|下)+$/g, '')
    .replace(/[\s\p{P}\p{S}]+/gu, '');
  return s;
}

function isRelatedBook(bookA, bookB) {
  const a = normalizeBookKey(bookA);
  const b = normalizeBookKey(bookB);
  if (a.length < 2 || b.length < 2) return true;
  if (a === b || a.includes(b) || b.includes(a)) return true;
  const shorter = a.length <= b.length ? a : b;
  const longerSet = new Set(a.length <= b.length ? b : a);
  let overlap = 0;
  for (const ch of shorter) {
    if (longerSet.has(ch)) overlap++;
  }
  return overlap / shorter.length >= 0.5;
}

function filterCool18Urls(line) {
  return String(line || '').replace(/https?:\/\/[^\s"'<>，。；、)）\]】]+/gi, (rawUrl) => (isCool18HostUrl(rawUrl) ? rawUrl : ' '));
}

function extractThread(page, opts = {}) {
  let m = page.match(/<h1\b[^>]*class\s*=\s*["'][^"']*\bmain-title\b[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i);
  const title = m ? cleanText(m[1]) : '未知标题';

  m = page.match(/送交者[:：]\s*(?:<a\b[^>]*>([\s\S]*?)<\/a>|([^\s<]+))/);
  const author = m ? cleanText(m[1] || m[2] || '') : '';
  const metaSlice = m ? page.slice(m.index, m.index + 400) : page;
  m = metaSlice.match(/于\s*(\d{4}-\d{2}-\d{2}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?)/)
    || page.match(/于\s*(\d{4}-\d{2}-\d{2}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?)/);
  const date = m ? cleanText(m[1]) : '';

  const secM = page.match(/id\s*=\s*["']?content-section["']?[^>]*>([\s\S]*?)(?=<div\b[^>]*class\s*=\s*["']?(?:view_ad_incontent|ai-detection-feedback|reply|comment)|<ul\b[^>]*class\s*=\s*["'][^"']*\bthread-list\b|<form\b|$)/i);
  const preM = (secM && secM[1].match(/<pre\b[^>]*>([\s\S]*?)<\/pre>/i)) || page.match(/<pre\b[^>]*>([\s\S]*?)<\/pre>/i);
  m = preM || secM;
  if (!m) {
    const plainPage = cleanText(page);
    if (/(?:主题不存在|帖子不存在|已被删除|没有找到相关帖子|不存在或已被删除|指定的主题不存在)/.test(plainPage)) {
      const err = new Error('帖子不存在或已被删除');
      err.noRetry = true;
      throw err;
    }
    if (/(?:请先登录|需要登录|无权访问|权限不足|禁止访问)/.test(plainPage)) {
      const err = new Error('该帖子需要登录或权限受限，无法读取正文');
      err.noRetry = true;
      throw err;
    }
    throw new Error('找不到正文 (<pre> / content-section 均未命中)');
  }
  const bodyHtml = m[1];

  const links = [];
  const linkIndexByKey = new Map();
  const cleanBodyHtml = stripHtmlNoise(bodyHtml);
  const GENERIC_LINK_TEXT_RE = /^(?:https?:\/\/|(?:点击(?:这里|查看|进入|阅读)?|点此|链接|这里|查看|阅读|传送门|地址|入口|原文|前文|旧文|舊文|前作|新作|续|續|看这里)$)/i;
  const extractRefBookBefore = (htmlSrc, matchIndex) => {
    const beforeSlice = htmlSrc.slice(Math.max(0, matchIndex - 160), matchIndex);
    const beforeParts = beforeSlice.split(/(?:\r?\n|<br\s*\/?>|<\/?(?:p|div)\b[^>]*>)/i);
    const linePart = beforeParts.pop() || '';
    let ctxLine = cleanText(linePart);
    if (!ctxLine && beforeParts.length) {
      for (let bi = beforeParts.length - 1; bi >= 0; bi--) {
        const cand = cleanText(beforeParts[bi]);
        if (cand) { ctxLine = cand; break; }
      }
    }
    const ctxMatch = ctxLine.match(REF_CONTEXT_PREFIX_RE);
    return ctxMatch ? extractExplicitBookTitle(ctxMatch[1]) : '';
  };
  const anchorRanges = [];
  for (const am of cleanBodyHtml.matchAll(ANCHOR_RE)) {
    anchorRanges.push([am.index, am.index + am[0].length]);
    const href = unescapeEntities(am[1] || am[2] || am[3] || '');
    if (!isCool18HostUrl(href) || NON_VIEW_ACT_RE.test(href)) continue;
    const tm = href.match(TID_PARAM_RE);
    if (tm) {
      const tid = Number(tm[1]);
      const text = cleanText(am[4]);
      const boardM = href.match(/(?:^|\/)(bbs\d+)\//i);
      const board = boardM ? boardM[1].toLowerCase() : '';
      const key = (board || 'bbs4') + ':' + tid;
      const refBook = (!text || GENERIC_LINK_TEXT_RE.test(text)) ? extractRefBookBefore(cleanBodyHtml, am.index) : '';
      if (linkIndexByKey.has(key)) {
        const existing = links[linkIndexByKey.get(key)];
        if (!existing.text && text) existing.text = text;
        if (!existing.board && board && board !== 'bbs4') existing.board = board;
        if (!existing.refBook && refBook) existing.refBook = refBook;
        continue;
      }
      linkIndexByKey.set(key, links.length);
      const entry = { tid, text };
      if (board && board !== 'bbs4') entry.board = board;
      if (refBook) entry.refBook = refBook;
      links.push(entry);
    }
  }
  // 补充提取正文中未被 <a> 标签包裹且不在 HTML 标签属性内部的纯文本 cool18/6park 章节裸 URL（同样识别前文旧文书名避免跨书串链）
  const tagRanges = [];
  for (const tmTag of cleanBodyHtml.matchAll(/<[^>]*>/g)) {
    tagRanges.push([tmTag.index, tmTag.index + tmTag[0].length]);
  }
  const BARE_URL_RE = /https?:\/\/[^\s"'<>，。；、)）\]】]+/gi;
  for (const bm of cleanBodyHtml.matchAll(BARE_URL_RE)) {
    const pos = bm.index;
    if (anchorRanges.some(([st, ed]) => pos >= st && pos < ed)) continue;
    if (tagRanges.some(([st, ed]) => pos >= st && pos < ed)) continue;
    const href = unescapeEntities(bm[0]);
    if (!isCool18HostUrl(href) || NON_VIEW_ACT_RE.test(href)) continue;
    const tm = href.match(TID_PARAM_RE);
    if (!tm) continue;
    const tid = Number(tm[1]);
    const boardM = href.match(/(?:^|\/)(bbs\d+)\//i);
    const board = boardM ? boardM[1].toLowerCase() : '';
    const key = (board || 'bbs4') + ':' + tid;
    if (linkIndexByKey.has(key)) continue;
    const refBook = extractRefBookBefore(cleanBodyHtml, pos);
    linkIndexByKey.set(key, links.length);
    const entry = { tid, text: href };
    if (board && board !== 'bbs4') entry.board = board;
    if (refBook) entry.refBook = refBook;
    links.push(entry);
  }

  const rootInputM = page.match(/<input\b[^>]*name\s*=\s*["']?rootid["']?[^>]*value\s*=\s*["']?(\d+)["']?/i)
    || page.match(/<input\b[^>]*value\s*=\s*["']?(\d+)["']?[^>]*name\s*=\s*["']?rootid["']?/i);
  const rootTid = rootInputM ? Number(rootInputM[1]) : 0;
  let uid = '';
  const senderUidM = page.match(/送交者[:：][\s\S]{0,400}?uid[=:]\s*["']?([1-9]\d*)["']?/i);
  if (senderUidM && isValidUid(senderUidM[1])) {
    uid = senderUidM[1];
  } else {
    for (const um of page.matchAll(/"uid"\s*:\s*"?(\d+)"?/gi)) {
      if (isValidUid(um[1])) {
        uid = um[1];
        break;
      }
    }
  }
  const hasChildList = /<ul\b[^>]*class\s*=\s*["'][^"']*\bthread-list\b/i.test(page)
    || /<input\b[^>]*name\s*=\s*["']?rootid["']?/i.test(page)
    || /act=achildlist/i.test(page);
  const rawBodyText = cleanText(cleanBodyHtml);
  const paywalled = PAYWALL_DETECT_RE.test(rawBodyText);

  const out = { title, author, date, body: bodyToText(bodyHtml, opts), links, rootTid, uid, hasChildList };
  if (paywalled) out.paywalled = true;
  return out;
}

const JOIN_RE_A = /[\w]$/;
const JOIN_RE_B = /^[\w]/;
const joinWrap = (a, b) => (JOIN_RE_A.test(a) && JOIN_RE_B.test(b) ? a + ' ' + b : a + b);

// 把片段内的 WRAP 哨兵（<br>/源换行）按硬换行线性合并掉（O(N) 且不吞连续英文换行空格）
function unwrapWrap(s) {
  return String(s)
    .replace(/\x01+/g, '\x01')
    .replace(/([A-Za-z0-9,.;:!?])\x01(?=[A-Za-z0-9])/g, '$1 ')
    .replace(/\x01/g, '');
}

// 连续空行折叠为一个
function collapseBlankRuns(lines) {
  const out = [];
  for (let p of lines) {
    p = p.replace(/\s+$/, '');
    if (!p) {
      if (out.length && out[out.length - 1] !== '') {
        out.push('');
      }
      continue;
    }
    out.push(p);
  }
  return out.join('\n').replace(/^\n+|\n+$/g, '');
}

// 站点广告/签名行清理 v2：保守策略，只删“明确是站点签名/纯链接”的行。
// 误伤控制：
//   1) 含站点域名的行，若同时含中文句读（。！？；）→ 视为正文，保留；
//   2) “本文由/更多精彩”只认行首，且限制长度；
//   3) “留园网”只认短行且无句读；
//   4) 所有删除都通过 onRemove 回调交给上层写日志，方便人工复核。
const DOMAIN_RE = /(?:cool18|6park)\.com/i;
const SENTENCE_PUNCT_RE = /[。！？；]/;
const POSTER_EDIT_LINE_RE = /^(?:[\[【(（]\s*)?[贴帖]主[:：]\s*[^\n\r\x00\x01]{1,40}?\s*于\s*\d{4}[_/\-]\d{1,2}[_/\-]\d{1,2}\s+\d{1,2}:\d{2}(?::\d{2})?\s*[编編][辑輯](?:\s*[\]】)）])?$/;
const POSTER_EDIT_INLINE_RE = /(?:\x01+|[ \t]*)(?=(?:[\[【(（]\s*)?[贴帖]主[:：]\s*[^\n\r\x00\x01]{1,40}?\s*于\s*\d{4}[_/\-]\d{1,2}[_/\-]\d{1,2}\s+\d{1,2}:\d{2}(?::\d{2})?\s*[编編][辑輯])/g;
const POSTER_SETTING_LINE_RE = /^(?:[\[【(（]\s*)?(?:楼主|樓主|贴主|帖主)设置[:：]\s*(?:谢绝|謝絕|禁止|仅限|僅限)[^\n\r\x00\x01]{0,40}(?:回复|回覆|评论|評論|交流|查看)[^\n\r\x00\x01]{0,20}(?:\s*[\]】)）])?$/;
const PAYWALL_DETECT_RE = /(?:设置本帖为[:：]\s*赠送[^\n]{0,40}金豆[^\n]{0,30}解锁|查看如何免费获得酷18金豆)/;
const PAYWALL_AD_LINE_RE = /^(?:↓+\s*[^\n]{1,40}设置本帖为[:：]\s*赠送[^\n]{0,50}解锁[^\n]{0,20}↓+|》+\s*查看如何免费获得酷18金豆\s*《+(?:\s*或\s*点击此处[^\n]{0,40})?)$/;
const PAYWALL_AD_INLINE_RE = /(?:(?<![\x00↓])(?:\x01+|[ \t\u00a0]*)(?=↓+\s*[^\n\r\x00\x01]{1,40}设置本帖为[:：]\s*赠送[^\n\r\x00\x01]{0,50}解锁)|(?<![\x00》])(?:\x01+|[ \t\u00a0]*)(?=》+\s*查看如何免费获得酷18金豆\s*《+))/g;

function isAdLine(line) {
  const t = String(line || '').trim();
  if (!t || t.length > 160) { return false; }
  if (POSTER_EDIT_LINE_RE.test(t) || POSTER_SETTING_LINE_RE.test(t) || PAYWALL_AD_LINE_RE.test(t)) { return true; }
  if (DOMAIN_RE.test(t)) {
    // 纯域名/链接行：允许删除；一旦像正文句子（含句读）就保留
    return !SENTENCE_PUNCT_RE.test(t) && (t.length <= 120 || /^(?:https?:\/\/|www\.)/i.test(t));
  }
  if (/^[\[【(（]?\s*本帖最后由/.test(t)) { return true; }
  if (/留园网/.test(t) && t.length <= 40 && !SENTENCE_PUNCT_RE.test(t)) { return true; }
  const by = t.match(/^[\[【(（]?\s*本文由([\u4e00-\u9fa5A-Za-z0-9_·]{1,12})(?:整理|发布)/);
  if (by && !/[他她我你们后前的地得]/.test(by[1]) && t.length <= 80) { return true; }
  if (/^[\[【(（]?\s*更多精彩.{0,20}(?:请访问|请关注|请到|请点击|请浏览|尽在)/.test(t) && t.length <= 80) { return true; }
  return false;
}

function stripAdLines(text, onRemove) {
  const kept = String(text || '').split('\n').filter((line) => {
    if (isAdLine(line)) {
      if (typeof onRemove === 'function') { onRemove(line.trim()); }
      return false;
    }
    return true;
  });
  return collapseBlankRuns(kept);
}

// 识别半角空格段首缩进 + 论坛定长硬折行形态（如 4 空格段首 + 约 35 字折行，续行顶格）：
// 严格要求至少存在 2 个明显被长行截断的缩进段落，防止误伤短诗歌、元信息或短示例文本
function hasAsciiIndentHardWraps(text) {
  const blocks = String(text || '').replace(/\x01(?:[ \t\u00a0]*\x01)+/g, PARA).split(PARA);
  let wrappedParaCount = 0;
  for (const blk of blocks) {
    const lines = blk.split(WRAP);
    if (lines.length < 2) continue;
    for (let i = 0; i < lines.length - 1; i++) {
      const cur = lines[i];
      const nxt = lines[i + 1];
      if (!/^[ \u00a0]{2,6}\S/.test(cur)) continue;
      if (!nxt || /^\s/.test(nxt)) continue;
      const trimmed = cur.trim();
      if (trimmed.length >= 24 && (!/[。！？!?…⋯]$/.test(trimmed) || trimmed.length >= 30)) {
        wrappedParaCount++;
        if (wrappedParaCount >= 2) return true;
      }
    }
  }
  return false;
}

const ASCII_CHAP_BREAK_RE = /^(?:[\[【（(]\s*)?(?:第\s*[〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟0-9０-９]{1,8}\s*[章节節卷巻回部集话話幕篇]|序章|序言|楔子|引子|前言|尾声|尾聲|后记|後記|终章|終章|最终章|最終章|最终话|最終話|番外編|番外编|番外|外传|外傳|前传|前傳|间章|間章|(?:chapter|episode|ep\.?|ch\.?|part|act\.?)\s*\d+(?:\.\d+)?|prologue|epilogue)(?:$|[\s:：·・—–\-（(【\[])/i;
const ASCII_DIVIDER_RE = /^[-=_*＊~～—–─━═◆◇■□●○※★☆]{3,}$/;

// 正文归一化 v2 —— cool18 帖子源格式差异极大（2026-10 实测三种形态 + 2026-12 半角缩进硬换行形态）:
//   A. <p> 分段 + 段首"　　"          → 直接按 <p> 分段
//   B. <p>/<br> 混用, 60 字硬换行成行  → <br> 应合并回段内
//   C. 仅分章 <p>, 段落间只有换行符,
//      "　　"以行内形式出现           → 须按行内"　　"拆段
//   D. 2~4 半角空格缩进 + 35 字硬换行 → 按空行/段首半角缩进分段并合并顶格硬换行
// 规则（与"贴左/合并"工具同一信号体系）:
//   段落边界 = <p> / 空行 / 行首或行内的"　　"（2+ 全角空格）
//   其余换行 = 硬换行, 合并回段内
//   首个"　　"段之前的行视为元信息（标题/作者/日期）, 逐行保留
//   完全没有"　　"、无半角硬折行特征且无 <p> 的源 → 退回旧行为（逐行保留）
function bodyToText(bodyHtml, opts = {}) {
  let html = stripHtmlNoise(bodyHtml)
    .replace(/[\x00\x01]/g, '')
    .replace(/<B>\s*<font[^>]*>\s*/gi, '')
    .replace(/<\/font[^>]*>\s*<\/B>/gi, '')
    .replace(ANCHOR_RE, (full, h1, h2, h3) => {
      const href = unescapeEntities(h1 || h2 || h3 || '');
      return isCool18HostUrl(href) && !NON_VIEW_ACT_RE.test(href) && TID_PARAM_RE.test(href) ? '' : full;
    });

  const hasParaTags = /<p(?:\s|>|\/)/i.test(html);

  html = html
    .replace(/<\/?p(?:\s[^>]*)?>/gi, PARA)
    .replace(/<\/?center(?:\s[^>]*)?>/gi, PARA)
    .replace(/<h[1-6](?:\s[^>]*)?>/gi, PARA)
    .replace(/<\/h[1-6]\s*>\r?\n?/gi, PARA)
    .replace(/<hr(?:\s[^>]*)?\/?>/gi, PARA)
    // PHP nl2br 会把单个回车输出为 <br>\n；将紧随 <br> 或块级闭合标签的单一换行合并为单个 WRAP，
    // 防止在无缩进帖中行行凭空插空行，并防止全角/半角缩进硬折行帖误把 <br>\n 当作段落边界导致硬折行合并失效
    .replace(/<br\s*\/?>\r?\n?/gi, WRAP)
    .replace(/<\/(?:div|li|blockquote)\s*>\r?\n?/gi, WRAP);
  let text = unescapeEntities(html.replace(/<\/?[a-zA-Z!/][^>]*>/g, '')).replace(/\uFFFC/g, '').replace(/\r/g, '').replace(/\n/g, WRAP);
  // 独立成行的纯零宽不可见字符归一化为空行，避免落盘后残留幽灵字符触发标点短行误报
  text = text.replace(/(?:^|(?<=[\x00\x01]))[ \t\u00a0\u3000\u2003\u200B-\u200D\u2060\uFEFF]*[\u200B-\u200D\u2060\uFEFF][ \t\u00a0\u3000\u2003\u200B-\u200D\u2060\uFEFF]*(?=$|[\x00\x01])/g, '');
  // 贴主编辑尾注与金豆解锁横幅有时紧跟作者行或末尾正文，前置切为强段落边界避免粘连漏清
  text = text.replace(POSTER_EDIT_INLINE_RE, PARA);
  text = text.replace(PAYWALL_AD_INLINE_RE, PARA);
  // 将行中非缩进位置残留的 UTF-8 不间断空格（\u00a0 及紧邻半角空格）折叠为单个半角空格，防止章节标题（如「第193章\u00a0 标题」）误劈行或误报脏空格
  text = text.replace(/(?<=[^\x00\x01 \t\u00a0\u3000\u2003])[ \u00a0]*\u00a0[ \u00a0]*/g, ' ');
  // 剥除因版主编辑 <font size=...> 拼写出错残留的孤立属性碎片行（如 siz>）
  text = text.replace(/(?:^|[\x00\x01])[ \t\u00a0]*(?:siz|size|font|col|color)>[ \t\u00a0]*(?=$|[\x00\x01])/gi, (m) => (m[0] === PARA || m[0] === WRAP ? m[0] : ''));
  // 先剥除行尾/段尾装饰性空白（含全角填充空格），防止半角缩进帖或元信息行尾全角空格误触发全角缩进模式
  text = text.replace(/[ \t\u00a0\u3000\u2003]+(?=$|[\x00\x01])/g, '');

  // 缩进标记: 仅把成对全角/em-space 视为小说段首与行内段落接缝信号，避免把半角空格当缩进破坏元信息与普通排版
  const hasFullwidthIndent = /[\u3000\u2003]{2,}/.test(text);
  const hasAsciiWrappedIndent = !hasFullwidthIndent && hasAsciiIndentHardWraps(text);

  if (!hasFullwidthIndent && !hasAsciiWrappedIndent && !hasParaTags) {
    const plain = collapseBlankRuns(text.split(/[\x00\x01]/));
    return opts.cleanAds === false ? plain : stripAdLines(plain, opts.onRemove);
  }
  if (hasFullwidthIndent || hasAsciiWrappedIndent) {
    text = text.replace(/\x01(?:[ \t\u00a0]*\x01)+/g, PARA);
  }
  if (hasFullwidthIndent) {
    // 保护无 <p> 全角缩进帖中的顶格独立章节标题行与分隔线，防止被硬换行合并吞入前一段末尾
    const promoted = [];
    for (const rawSeg of text.split(PARA)) {
      const segLines = rawSeg.split(WRAP);
      let chunk = [];
      for (const ln of segLines) {
        const trimmed = ln.trim();
        const isStandaloneHead = trimmed && !/^[\u3000\u2003]/.test(ln) && (
          ASCII_DIVIDER_RE.test(trimmed) ||
          (trimmed.length <= 36 && !/[，,。；]/.test(trimmed) && ASCII_CHAP_BREAK_RE.test(trimmed))
        );
        if (isStandaloneHead) {
          if (chunk.length) { promoted.push(chunk.join(WRAP)); chunk = []; }
          promoted.push(ln);
        } else {
          chunk.push(ln);
        }
      }
      if (chunk.length) promoted.push(chunk.join(WRAP));
    }
    text = promoted.join(PARA);
  }

  if (hasAsciiWrappedIndent) {
    const paras = [];
    let buf = null;
    let inProse = false;
    const flush = () => {
      if (buf !== null) {
        const p = buf.replace(/\s+$/, '');
        if (p) paras.push(p);
        buf = null;
      }
    };
    for (const rawSeg of text.split(PARA)) {
      if (!rawSeg) {
        flush();
        if (!inProse && paras.length && paras[paras.length - 1] !== '') paras.push('');
        continue;
      }
      for (const rawLine of rawSeg.split(WRAP)) {
        const ln = rawLine.replace(/\s+$/, '');
        if (!ln) {
          flush();
          if (!inProse && paras.length && paras[paras.length - 1] !== '') paras.push('');
          continue;
        }
        const startsAsciiIndent = /^[ \u00a0]{2,6}\S/.test(ln);
        if (startsAsciiIndent) {
          if (!inProse) {
            while (paras.length && paras[paras.length - 1] === '') paras.pop();
          }
          inProse = true;
          flush();
          buf = ln;
          continue;
        }
        if (!inProse) {
          flush();
          paras.push(ln);
          continue;
        }
        const trimmed = ln.trim();
        if (ASCII_DIVIDER_RE.test(trimmed) || (trimmed.length <= 36 && ASCII_CHAP_BREAK_RE.test(trimmed))) {
          flush();
          paras.push(ln);
          continue;
        }
        if (buf !== null) {
          buf = joinWrap(buf, ln);
        } else {
          buf = ln;
        }
      }
      flush();
    }
    flush();
    const cleaned = collapseBlankRuns(paras);
    return opts.cleanAds === false ? cleaned : stripAdLines(cleaned, opts.onRemove);
  }

  const paras = [];
  let buf = null;
  let inProse = false;

  const flush = () => {
    if (buf !== null) {
      const p = buf.replace(/\s+$/, '');
      if (p) {
        paras.push(p);
      }
      buf = null;
    }
  };

  const pushMetaLines = (rawSeg) => {
    for (const ln of String(rawSeg).split(WRAP)) {
      const t2 = ln.replace(/\s+$/, '');
      if (!t2) {
        if (paras.length && paras[paras.length - 1] !== '') {
          paras.push('');
        }
      } else {
        paras.push(t2);
      }
    }
  };

  for (const rawSeg of text.split(PARA)) {
    if (!hasFullwidthIndent) {
      if (!rawSeg) continue;
      flush();
      pushMetaLines(rawSeg);
      continue;
    }
    let seg = rawSeg;
    if (!inProse) {
      const firstIndent = seg.search(/[\u3000\u2003]{2}/);
      if (firstIndent < 0) {
        flush();
        pushMetaLines(seg);
        continue;
      }
      if (firstIndent > 0) {
        const before = seg.slice(0, firstIndent);
        const lastWrap = before.lastIndexOf(WRAP);
        if (lastWrap >= 0) {
          flush();
          pushMetaLines(before.slice(0, lastWrap));
          seg = seg.slice(lastWrap + 1);
        }
      }
    }
    // 段中切分（行内"　　"缩进 / 句读+多空格接缝）, 切出的后续片段强制作为新段落
    const pieces = splitInlineBreaks(seg);
    for (let k = 0; k < pieces.length; k++) {
      let piece = pieces[k].replace(/^[ \t]+/, '');
      if (!piece) {
        continue;
      }
      const startsIndent = /^[\u3000\u2003]{2}/.test(piece);
      if (!inProse && /^[\u3000\u2003]{4,}/.test(piece)) {
        const firstWrapIdx = piece.indexOf(WRAP);
        const firstLine = firstWrapIdx >= 0 ? piece.slice(0, firstWrapIdx) : piece;
        const strippedFirst = firstLine.replace(/^[\u3000\u2003\s]+/, '');
        if (strippedFirst.length <= 40 && !/[。！？；]/.test(strippedFirst)) {
          flush();
          pushMetaLines(piece);
          continue;
        }
      }
      if (startsIndent) {
        if (!inProse) {
          // 从元信息区进入正文: 去掉元信息末尾的空行
          while (paras.length && paras[paras.length - 1] === '') {
            paras.pop();
          }
        }
        inProse = true;
      }
      if (!inProse) {
        // 元信息区: 逐行保留, 空行折叠
        flush();
        pushMetaLines(piece);
        continue;
      }
      if (startsIndent || k > 0 || buf === null) {
        flush();
        buf = unwrapWrap(piece);
      } else {
        buf = joinWrap(buf, unwrapWrap(piece));
      }
    }
    flush(); // PARA = 强段落边界
  }
  flush();

  const cleaned = collapseBlankRuns(paras);
  return opts.cleanAds === false ? cleaned : stripAdLines(cleaned, opts.onRemove);
}

// 中文数字 → 阿拉伯数字（支持小写与财务大写 〇零一二三四五六七八九十百千万萬亿億两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟，兼容“一百一二→112”“一百二→120”）
function cnNumeral(str) {
  const digits = {
    零: 0, 〇: 0, 一: 1, 壹: 1, 二: 2, 两: 2, 兩: 2, 贰: 2, 貳: 2,
    三: 3, 叁: 3, 參: 3, 四: 4, 肆: 4, 五: 5, 伍: 5,
    六: 6, 陆: 6, 陸: 6, 七: 7, 柒: 7, 八: 8, 捌: 8, 九: 9, 玖: 9,
  };
  const specials = { 廿: 20, 卅: 30, 卌: 40 };
  const units = { 十: 10, 拾: 10, 百: 100, 佰: 100, 千: 1000, 仟: 1000, 万: 10000, 萬: 10000, 亿: 100000000, 億: 100000000 };
  const raw = String(str || '');
  if (!raw) return 0;
  if (/^[零〇一壹二两兩贰貳三叁參四肆五伍六陆陸七柒八捌九玖]+$/.test(raw)) return Number([...raw].map(ch => digits[ch]).join(''));
  let total = 0;
  let section = 0;
  let num = 0;
  let numDigits = 0;
  let lastUnit = 0;
  let zeroAfterUnit = false;
  for (const ch of raw) {
    if (Object.prototype.hasOwnProperty.call(digits, ch)) {
      const d = digits[ch];
      if (d === 0) {
        if (numDigits > 0) { num = num * 10; numDigits++; }
        else zeroAfterUnit = true;
      } else {
        num = numDigits > 0 ? num * 10 + d : d;
        numDigits++;
      }
    } else if (Object.prototype.hasOwnProperty.call(specials, ch)) {
      section += specials[ch];
      num = 0;
      numDigits = 0;
      lastUnit = 10;
      zeroAfterUnit = false;
    } else if (Object.prototype.hasOwnProperty.call(units, ch)) {
      const u = units[ch];
      if (u >= 10000) {
        if (numDigits === 1 && lastUnit >= 100 && !zeroAfterUnit) {
          section += num * (lastUnit / 10);
        } else {
          section += num;
        }
        total += (section || 1) * u;
        section = 0;
      } else {
        section += (numDigits ? num : 1) * u;
      }
      num = 0;
      numDigits = 0;
      lastUnit = u;
      zeroAfterUnit = false;
    } else {
      return 0;
    }
  }
  if (numDigits === 1 && lastUnit >= 100 && !zeroAfterUnit) {
    num = num * (lastUnit / 10);
  }
  return total + section + num;
}

// 部序: 章号后紧邻的 上/中/下（或 前/中/后/後）分部 —— （5上）（13中）第5章(下) 这类一章分帖连载
// 部序字符后不能再紧跟汉字/数字, 否则视为正文词（"第5章 中间人"的 中、"第5章前的回忆"的 前 都不匹配）
const PART_MAP = { 前: 1, 上: 1, 中: 2, 下: 3, 后: 3, 後: 3 };
const C18_CN_DIGITS = '〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟';
const C18_NUM_CHARS = C18_CN_DIGITS + '0-9０-９';
const C18_NUM_ONE = '(?:[0-9０-９]{1,8}|[' + C18_CN_DIGITS + ']{1,8})';
const VOL_TOKEN_RE = new RegExp('第\\s*(' + C18_NUM_ONE + ')(?:\\s*(?:[-~～至到]+|[、,，])\\s*第?\\s*' + C18_NUM_ONE + ')*\\s*卷(?![章节節话話回集部])|(?:^|[(\\[【\\s》】)）\\]])卷(' + C18_NUM_ONE + ')(?:\\s*(?:[-~～至到]+|[、,，])\\s*' + C18_NUM_ONE + ')*', 'g');
const CHAP_RANGE_RE = new RegExp('第\\s*(' + C18_NUM_ONE + ')\\s*(?:[章节節回部集话話]\\s*[-~～至到]+\\s*第?\\s*(' + C18_NUM_ONE + ')(?:\\s*[章节節回部集话話])?(?![0-9０-９])|[-~～至到]+\\s*第?\\s*(' + C18_NUM_ONE + ')\\s*[章节節回部集话話])');
const CHAP_LIST_RE = new RegExp('第\\s*(' + C18_NUM_ONE + '(?:\\s*[、,，和与及]\\s*第?\\s*' + C18_NUM_ONE + '){1,9})\\s*[章节節回部集话話]');
const CHAP_SUBTITLE_RANGE_RE = new RegExp('第\\s*(' + C18_NUM_ONE + ')\\s*[章节節回部集话話][^\\n~～至到。！？；,，]{1,20}\\s*(?:[~～至到]|-{1,2})\\s*第\\s*(' + C18_NUM_ONE + ')\\s*[章节節回部集话話]');
const CHAP_SINGLE_RE = new RegExp('第\\s*(' + C18_NUM_ONE + ')\\s*[章节節回部集话話]', 'g');
const PAREN_CN_CHAP_RE = new RegExp('[（(]\\s*(?:(?:前传|前傳|番外篇?|外传|外傳|后传|後傳|后记|後記|尾声|尾聲|续|續|补|補)\\s*[-—–:：]?\\s*)?([' + C18_CN_DIGITS + ']{1,8})(?:\\s*(?:[-~～至到]+|[、,，])\\s*([' + C18_CN_DIGITS + ']{1,8}))?(?:\\s*[上中下前后後]|\\s*(?:大?[结結]局|完[结結]|完本|全文完|全集|全)|\\s*[:：][^）)]{1,24})?\\s*[）)]');
const PART_RANGE_START_RE = new RegExp('(?:\\d{1,4}|[' + C18_NUM_CHARS + ']{1,8})(?:\\s*[章节節卷回部集话話])?\\s*[（(\\[【]?\\s*([上中下前后後])\\s*[）)\\]】]?\\s*[-~～至到]+\\s*第?\\s*(?:\\d{1,4}|[' + C18_NUM_CHARS + ']{1,8})');
const PART_RANGE_ONLY_TAIL_RE = new RegExp('(?:\\d{1,4}|[' + C18_NUM_CHARS + ']{1,8})(?:\\s*[章节節卷回部集话話])?\\s*[-~～至到]+\\s*第?\\s*(?:\\d{1,4}|[' + C18_NUM_CHARS + ']{1,8})(?:\\s*[章节節卷回部集话話])?\\s*[（(\\[【]?\\s*([上中下前后後])(?![〇零一二三四五六七八九十百千万萬两兩廿卅卌0-9０-９\\u4e00-\\u9fff])');
const SPECIAL_PART_TAIL_RE = /(?:[\s\u3000（(\[【\-—–]|^|(?:前传|前傳|番外篇?|外传|外傳|后传|後傳|后记|後記|尾声|尾聲|(?:BE|HE|GE|TE|NE|真|假|双|完美|隐藏|隱藏|大)?[结結]局|[终終]章|最[终終]章)\s*)([上中下前后後])(?:\s*[、,，/／\-~～]+\s*[上中下前后後])*(?=\s*(?:[，,、\-—–\s]*(?:全文完|完[结結]|完本|完))?\s*(?:[）)\]】]|$))/i;
const STANDALONE_PAREN_PART_RE = /\(\s*(?:[^()]{0,12}?(?:[\s\u3000:：·\-—–]|(?<=[\u4e00-\u9fff]{2})))?([上中下前后後])(?:\s*[、,，/／\-~～]+\s*[上中下前后後])*(?:\s*[篇部])?(?:\s*[，,、/\-—–\s]?\s*(?:全文完|完[结結]|完本|完))?\s*\)/;
const STANDALONE_AFTER_BRACKET_PART_RE = /[】》]\s*([上中下前后後])(?=\s*(?:全文完|完[结結]|完本|完)(?=$|\s|[\[【(（『])|\s+(?:短篇|中篇|长篇|長篇|作[\s\u3000]*者|作[\s\u3000]*家|译[\s\u3000]*者|譯[\s\u3000]*者|翻[\s\u3000]*译|翻[\s\u3000]*譯|by\b)|$)/i;
const STANDALONE_PAREN_INTRO_RE = /\(\s*(?:序章|序言|楔子|引子|前言)(?:\s*[，,、/\-—–\s]?\s*(?:完[结結]?|完本))?\s*\)/;
const POS_VOL_MAP = { 前: 1, 上: 1, 中: 2, 下: 3, 后: 3, 後: 3 };
const POS_VOL_RE = /(?:^|[(\[【\s》】)）\]\-—–:：])([上中下前后後])卷(?=$|[\s:：\-—–,，。！？、)）\]】第])/g;
const PREQUEL_OUTSIDE_RE = /(?:^|[(\s\-—–：:】》]|同人|衍生|外传|外傳)(?:前传|前傳)(?=$|[\s\d()\-—–：:·上中下前后後〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟\u4e00-\u9fff])/;
const EXTRA_OUTSIDE_RE = /(?:^|[(\s\-—–：:】》])(?:番外篇?|外传|外傳|后传|後傳|IF[篇线線]?|后记|後記|尾声|尾聲|完[结結]篇|(?:(?:BE|HE|GE|TE|NE|真|假|双|完美|隐藏|隱藏|大)?[结結]局|[终終]章|最[终終]章))(?=$|[\s\d()\-—–：:·上中下前后後〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟)）\]】\u4e00-\u9fff])/i;
const PAREN_NUM_SUFFIX_RE = '(?:重写版|重寫版|修改版|修订版|修訂版|精校版|重制版|重製版|加长版|加長版|完整版|未删减版|未刪減版|补|補|续|續)';
const PAREN_PLUS_EXTRA_RE = '(?:\\s*[+＋&＆含附带帶]\\s*(?:番外篇?|外传|外傳|后记|後記|尾声|尾聲|续|續|彩蛋))';

function partIndex(s, allowStandaloneTail = false) {
  const startHit = s.match(PART_RANGE_START_RE);
  if (startHit) {
    return PART_MAP[startHit[1]] || 0;
  }
  if (PART_RANGE_ONLY_TAIL_RE.test(s)) {
    return 0;
  }
  const m = s.match(new RegExp('(?:\\d{1,4}|[' + C18_CN_DIGITS + ']{1,8})(?:\\s*[章节節卷回部集话話])?(?:\\s*[终終])?\\s*[（(\\[【]?\\s*([上中下前后後])(?![' + C18_NUM_CHARS + '\\u4e00-\\u9fff])'));
  if (m) return PART_MAP[m[1]] || 0;
  if (allowStandaloneTail) {
    const sm = s.match(SPECIAL_PART_TAIL_RE);
    if (sm) return PART_MAP[sm[1]] || 0;
  }
  return 0;
}

function parseBoundNumber(raw) {
  const n = /^\d+$/.test(raw) ? Number(raw) : cnNumeral(raw);
  return n > 0 && n <= 100000 ? n : null;
}

const LIKE_REWARD_RE = /(?:^\(\^-\^\)\s*\S[^\n]{0,30}\s+(?:给|领取了)|给\s+.+\s+(?:点[“"']?赞[”"']?支持|献上一支玫瑰花|泡上一杯红茶|端上一碟陈皮梅|打赏|赠送[^\n]{0,20}(?:银元|金豆|玫瑰|鲜花|高跟鞋|跑车|啤酒|咖啡|小黄人|红茶|陈皮梅|礼物|！|!))|领取了\s*\d+(?:\.\d+)?\s*(?:金豆|银元)[^\n]{0,16}红包)/;

// 从帖子标题/链接文字解析排序键 [卷号, 章号, 部序, tid, 章号结束]
// 支持卷号与括号区间共存（如“第二卷 (1-5)”）、显式章区间（“第10章-第15章”/“第1-5章”）与章前卷后（“第5章（第二卷）”）
function chapterKey(text, tid) {
  const s = foldFW(text)
    .replace(/(\d)．(\d)/g, '$1.$2')
    .replace(/20\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}日?/g, ' '); // 日期去毒: 发布日期不是章节号
  if (LIKE_REWARD_RE.test(s.trim())) {
    return [1e9, 0, 0, tid, 0];
  }
  const outsideBook = s.replace(/【[^】\n]{1,60}】/g, ' ').replace(/《[^》\n]{1,60}》/g, ' ');
  // 截断到首个正文章号/区间前，防止“(1-50 含番外)/(15+番外)/第6章（大结局）”误归入前传/番外虚拟卷，同时不截断“（前传1-3）/（番外 1-2）”
  const outsideBeforeChap = outsideBook
    .split(new RegExp('第\\s*[' + C18_NUM_CHARS + ']{1,8}\\s*[章节節回部集话話]|(?<![前外后後][传傳]|番外篇?|番外|[后後][记記]|尾[声聲])(?:^|(?<=\\(|\\s))\\d{1,4}\\s*[-~～]+\\s*\\d{1,4}|\\(\\s*(?:第\\s*)?(?:\\d{1,4}|[' + C18_CN_DIGITS + ']{1,8})(?:\\s*[章节節回部集话話])?(?:\\s*[+＋&＆含附带帶]|\\s+(?:大?[结結]局|完[结結]|完本|完|番外))'))[0] || '';
  let specialVol = null;
  if (PREQUEL_OUTSIDE_RE.test(outsideBeforeChap)) specialVol = PREQUEL_VOL;
  else if (EXTRA_OUTSIDE_RE.test(outsideBeforeChap)) specialVol = EXTRA_VOL;

  let vol = null;
  let sRest = s;
  // 先解析显式卷号（如“第一卷（外传 下）”保留第一卷归属，排在第一卷末尾而非丢卷号）
  sRest = s.replace(VOL_TOKEN_RE, (full, v1, v2) => {
    const n = parseBoundNumber(v1 || v2);
    if (n !== null && vol === null) vol = n;
    return ' ';
  });
  if (vol === null) {
    sRest = sRest.replace(POS_VOL_RE, (full, dir) => {
      const n = POS_VOL_MAP[dir];
      if (n && vol === null) vol = n;
      return full.slice(0, full.length - 2) + ' ';
    });
  }
  if (specialVol === null && vol === null) {
    // 书名括号后紧贴卷号数字 + 圆括号章号/区间（如 【仙母种情录】2（10-15）），识别前置数字为卷号防止跨卷撞车互吞
    sRest = sRest.replace(/([】》])\s*(\d{1,2})\s*(?=\(\s*(?:第\s*)?\d{1,4}(?:\s*[-~～至到]+\s*\d{1,4})?(?:\s*[上中下前后後])?(?:\s*(?:[-~～至到]+\s*)?(?:全文完|完结|完結|完本|完))?\s*\))/, (full, br, vNum) => {
      const n = Number(vNum);
      if (n > 0 && n <= 99 && vol === null) vol = n;
      return br + ' ';
    });
  }
  const hasExplicitVol = vol !== null;
  let part = partIndex(s, specialVol !== null);
  let standalonePartFound = false;
  let standaloneIntroFound = false;
  if (part === 0) {
    const outsideClean = outsideBook.replace(/(?:作[\s\u3000]*者|作[\s\u3000]*家|译[\s\u3000]*者|譯[\s\u3000]*者|翻[\s\u3000]*译|翻[\s\u3000]*譯|原[\s\u3000]*著|续写|續寫|作)[:：_\s]+[^\s()【】\[\]［］『』〖〗]+/g, ' ');
    const spm = outsideClean.match(STANDALONE_PAREN_PART_RE) || s.match(STANDALONE_AFTER_BRACKET_PART_RE);
    if (spm) {
      part = PART_MAP[spm[1]] || 0;
      if (part > 0) standalonePartFound = true;
    } else if (STANDALONE_PAREN_INTRO_RE.test(outsideClean)) {
      standaloneIntroFound = true;
    }
  }

  let chap = null;
  let chapEnd = null;
  const rm = sRest.match(CHAP_RANGE_RE);
  if (rm) {
    const a = parseBoundNumber(rm[1]);
    const b = parseBoundNumber(rm[2] || rm[3]);
    if (a !== null && b !== null) {
      chap = Math.min(a, b);
      chapEnd = Math.max(a, b);
    }
  }
  if (chap === null) {
    const lm = sRest.match(CHAP_LIST_RE);
    if (lm) {
      const nums = lm[1]
        .split(/\s*[、,，和与及]\s*第?\s*/)
        .map((tok) => parseBoundNumber(tok.trim()))
        .filter((n) => n !== null);
      if (nums.length >= 2) {
        chap = Math.min(...nums);
        chapEnd = Math.max(...nums);
      }
    }
  }
  if (chap === null) {
    const sm = sRest.match(CHAP_SUBTITLE_RANGE_RE);
    if (sm) {
      const a = parseBoundNumber(sm[1]);
      const b = parseBoundNumber(sm[2]);
      if (a !== null && b !== null) {
        chap = Math.min(a, b);
        chapEnd = Math.max(a, b);
      }
    }
  }
  if (chap === null) {
    const singleHits = [];
    for (const mm of sRest.matchAll(CHAP_SINGLE_RE)) {
      const n = parseBoundNumber(mm[1]);
      if (n !== null) {
        const unit = mm[0].trim().slice(-1);
        singleHits.push({ n, unit, index: mm.index, raw: mm[0] });
      }
    }
    if (singleHits.length >= 2 && vol === null && (singleHits[0].unit === '集' || singleHits[0].unit === '部') && /[章节節回话話]/.test(singleHits[1].unit)) {
      vol = singleHits[0].n;
      chap = singleHits[1].n;
      chapEnd = singleHits[1].n;
    } else if (singleHits.length >= 1) {
      // 若仅命中“第一部/第X集”，且剥离后仍存在明确章号区间或括号章号（如（第一部第4卷124-127）、第一部（1-10）），
      // 绝不让“第一部”抢占章号导致同部多帖互吞，而是将其作为卷号上下文继续解析真实章号
      const firstHit = singleHits[0];
      let demotedPartUnit = false;
      if (firstHit.unit === '部' || firstHit.unit === '集') {
        const strippedPart = sRest.slice(0, firstHit.index) + ' ' + sRest.slice(firstHit.index + firstHit.raw.length);
        const hasExplicitLaterChap = /(?:^|[^\d.])\d{1,3}\.\d{1,4}\s*[-~～]+\s*\d{1,3}\.\d{1,4}(?![\d.])|(?:^|[^\d])\d{1,4}\s*[-~～]+\s*\d{1,4}(?!\d)|[（(]\s*(?:第\s*)?\d{1,4}(?:\s*[章节節回话話])?(?:\s*[上中下前后後])?(?:\s*(?:[-~～至到]+\s*)?(?:全文完|完结|完結|完本|完))?\s*[）)]/.test(strippedPart);
        if (hasExplicitLaterChap) {
          if (vol === null) vol = firstHit.n;
          sRest = strippedPart;
          demotedPartUnit = true;
        }
      }
      if (!demotedPartUnit) {
        chap = firstHit.n;
        chapEnd = firstHit.n;
      }
    }
  }
  if (chap === null) {
    // 无"第X章"回退解析前先隔离【书名】/《书名》内部数字（如【1999-2000往事】/【重生(1)记忆】），保留纯章节区间括号（如【1-5】）
    const sFallback = sRest
      .replace(/【([^】\n]{1,60})】/g, (full, inner) => {
        const it = inner.trim();
        return (EXPLICIT_BOOK_IGNORE_RE.test(it) || /^\d+(?:\.\d+){0,2}\s*[-~～]+\s*\d+(?:\.\d+){0,2}\s*[章节節卷巻回部集话話幕篇]?\s*(?:全文完|完[结結]|完本|完)?$/.test(it)) ? full : ' ';
      })
      .replace(/《[^》\n]{1,60}》/g, ' ');
    // 优先解析三段部卷章区间（如 1.1.1-1.4.108）与两段 V.C1-V.C2 小数点卷章区间（允许 .0 卷首）与 (V.C) 单节
    const dotTripleRange = sFallback.match(/(?:^|[^\d.])(\d{1,2})\.(\d{1,3})\.(\d{1,4})\s*[-~～]+\s*(\d{1,2})\.(\d{1,3})\.(\d{1,4})(?![\d.])/);
    if (dotTripleRange) {
      const p1 = Number(dotTripleRange[1]);
      const v1 = Number(dotTripleRange[2]);
      const c1 = Number(dotTripleRange[3]);
      const p2 = Number(dotTripleRange[4]);
      const v2 = Number(dotTripleRange[5]);
      const c2 = Number(dotTripleRange[6]);
      if (p1 > 0 && p2 > 0 && v1 >= 0 && v2 >= 0 && c1 >= 0 && c2 >= 0 && (c1 > 0 || c2 > 0) && c1 <= 10000 && c2 <= 10000) {
        if (vol === null) vol = p1 * 100 + v1;
        if (p1 === p2 && v1 === v2) {
          chap = Math.min(c1, c2);
          chapEnd = Math.max(c1, c2);
        } else {
          chap = c1;
          chapEnd = c2;
        }
      }
    }
    const dotRange = chap === null ? sFallback.match(/(?:^|[^\d.])(\d{1,3})\.(\d{1,4})\s*[-~～]+\s*(\d{1,3})\.(\d{1,4})(?![\d.])/) : null;
    if (dotRange) {
      const v1 = Number(dotRange[1]);
      const c1 = Number(dotRange[2]);
      const v2 = Number(dotRange[3]);
      const c2 = Number(dotRange[4]);
      if (v1 > 0 && v2 > 0 && c1 >= 0 && c2 >= 0 && (c1 > 0 || c2 > 0) && v1 <= 1000 && v2 <= 1000 && c1 <= 10000 && c2 <= 10000) {
        if (vol === null) vol = v1;
        if (v1 === v2) {
          chap = Math.min(c1, c2);
          chapEnd = Math.max(c1, c2);
        } else {
          chap = c1;
          chapEnd = c2;
        }
      }
    }
    if (chap === null) {
      const dotSingle = sFallback.match(/[（(]\s*(\d{1,3})\.(\d{1,4})(?:\s*[上中下前后後])?(?:\s*[-~～至到]?\s*(?:完结|完結|完本|完))?\s*[）)]/);
      if (dotSingle) {
        const v1 = Number(dotSingle[1]);
        const c1 = Number(dotSingle[2]);
        if (v1 > 0 && c1 >= 0 && v1 <= 1000 && c1 <= 10000 && vol === null) {
          vol = v1;
          chap = c1;
          chapEnd = c1;
        }
      }
    }
    if (chap === null) {
      // 显式区间(1-5 / 84-85 / 1--5) 或数字兜底
      const m = sFallback.match(/(?:^|[^\d])(\d{1,4})\s*[-~～]+\s*(\d{1,4})(?!\d)/);
      if (m) {
        const a = Number(m[1]);
        const b = Number(m[2]);
        if (a <= 100000 && b <= 100000 && (a > 0 || b > 0)) {
          chap = Math.min(a, b);
          chapEnd = Math.max(a, b);
        }
      }
    }
    if (chap === null) {
      // 圆括号单章数字优先于裸数字兜底，兼容（续写第一卷 41）/（卷二30）/（35重写版）/（15+番外）/（15-）/（30终 上）/（17 完結最終章）等尾缀并跳过纯年份括号（2024）
      const parenRe = new RegExp('[（(]\\s*(?:(?:续写|續寫|续|續|补|補)\\s*)?(第\\s*)?(\\d{1,4})(?:\\s*([章节節回部集话話]))?(?:\\s*[终終])?(?:\\s*[-~～至到]+\\s*)?(?:\\s*[上中下前后後])?(?:\\s*' + PAREN_NUM_SUFFIX_RE + ')?' + PAREN_PLUS_EXTRA_RE + '?(?:\\s*(?:[-~～至到]+\\s*)?(?:全文完|完[结結]最[终終]章|最[终終]章|完[结結]篇|完结|完結|完本|大?[结結]局|完|终|終))?\\s*[）)]', 'g');
      for (const parenNum of sFallback.matchAll(parenRe)) {
        const hasUnit = !!(parenNum[1] || parenNum[3]);
        const n = Number(parenNum[2]);
        if (n > 0 && n <= 10000 && (hasUnit || n < 1900 || n > 2099)) {
          chap = n;
          chapEnd = n;
          break;
        }
      }
    }
    if (chap === null) {
      const sNum = sFallback
        .replace(/(?:作[\s\u3000]*者|作[\s\u3000]*家|译[\s\u3000]*者|譯[\s\u3000]*者|翻[\s\u3000]*译|翻[\s\u3000]*譯|原[\s\u3000]*著|作)[:：_\s]+[^\s（）()【】\[\]［］『』〖〗]+/g, ' ')
        .replace(/(?:续写|續寫)[:：_][^\s（）()【】\[\]［］『』〖〗]+/g, ' ')
        .replace(/【[^】\n]{1,60}】/g, ' ')
        .replace(/《[^》\n]{1,60}》/g, ' ')
        .replace(/\[[^\]]*[^\d\s][^\]]*\]/g, ' ')
        .replace(/［[^］]*[^\d\s][^］]*］/g, ' ')
        .replace(/『[^』]{1,16}』/g, ' ')
        .replace(/〖[^〗]{1,16}〗/g, ' ')
        .replace(/\d+(?:\.\d+)?\s*(?:万字|萬字|千字|字|kb|mb|字节|字節|银元|銀元|金豆|元|岁|歲|年|月|日|点|點|分|秒|倍|%|％|版)/gi, ' ')
        .replace(/\d+\+(?!\s*(?:番外|外传|外傳|后记|後記|尾声|尾聲|续|續|补|補))/gi, ' ');
      const pairHit = sNum.match(/(?:^|[^\d])(\d{1,4})\s*[、,，/／]\s*(\d{1,4})(?!\d)/);
      if (pairHit) {
        const a = Number(pairHit[1]);
        const b = Number(pairHit[2]);
        if (a > 0 && b > 0 && Math.abs(b - a) <= 50) {
          chap = Math.min(a, b);
          chapEnd = Math.max(a, b);
        }
      }
      if (chap === null) {
        const taggedHit = sNum.match(/(?:^|[^a-zA-Z0-9])(?:chapter|episode|ep\.?|ch\.?|part|no\.?|p|#|章节)\s*(\d{1,5})(?!\d)/i);
        if (taggedHit) {
          const n = Number(taggedHit[1]);
          if (n > 0 && n <= 100000) {
            chap = n;
            chapEnd = n;
          }
        }
      }
      if (chap === null) {
        const nonYear = [...sNum.matchAll(/(?<![A-Za-z0-9_]|\d\.)(\d{1,5})(?![A-Za-z0-9_]|\.\d)/g)]
          .map((m) => Number(m[1]))
          .filter((n) => n >= 0 && n <= 100000 && (n < 1900 || n > 2099));
        if (nonYear.length >= 1) {
          chap = nonYear[nonYear.length - 1];
          chapEnd = chap;
        }
      }
    }
    if (chap === null) {
      // 圆括号内纯中文数字序号/区间，兼容（一）（三下）（前传二）（番外二：副标题）（十六 大结局）
      const pm = sFallback.match(PAREN_CN_CHAP_RE);
      if (pm) {
        const a = cnNumeral(pm[1]);
        const b = pm[2] ? cnNumeral(pm[2]) : a;
        if (a > 0 && a <= 10000 && b > 0 && b <= 10000) {
          chap = Math.min(a, b);
          chapEnd = Math.max(a, b);
        }
      }
    }
  }
  // 番外/前传/结局虚拟卷：
  //   - 无显式正卷号时，独立前传（含无编号（前传）/同人前传 上）及带编号/部序/独立尾篇的番外/结局归入对应虚拟卷；
  //   - 若已有显式正卷号且为无章号的卷内外传/番外（如 第一卷（外传 下）），保留正卷号并置该卷末尾（chap = 1e8）保序。
  if (specialVol !== null) {
    if (!hasExplicitVol) {
      if (specialVol === PREQUEL_VOL || chap !== null || part > 0 || /[(（]\s*(?:番外篇?|外传|外傳|后传|後傳|后记|後記|尾声|尾聲|完[结結]篇|大?[结結]局|[终終]章)(?:(?:\s*[:：·\-—–]\s*|\s+)[^()（）]{1,30})?\s*[)）]/.test(outsideBeforeChap)) {
        vol = specialVol;
      }
    } else if (hasExplicitVol && specialVol === EXTRA_VOL && chap === null) {
      chap = 1e8;
      chapEnd = 0;
    }
  }
  if (vol === null && chap === null) {
    // 纯括号/尾标分部（（上）/（中）/（下，完结）/（引子））归入第 0 卷按部序排，避免被当成 1e9 甩到末尾导致上下篇倒置
    if (standalonePartFound || standaloneIntroFound) {
      return [0, 0, part, tid, 0];
    }
    return [1e9, 0, part, tid, 0]; // 解析不出任何编号的排最后
  }
  return [vol === null ? 0 : vol, chap === null ? 0 : chap, part, tid, chap === null ? 0 : chapEnd];
}

function extractBookCore(title) {
  const s = String(title || '').trim();
  if (!s) return '';
  const explicit = extractExplicitBookTitle(s);
  if (explicit) return explicit;
  return s
    .replace(/^\s*(?:\.\s*)?\*+[^*]{1,16}\*+\s*/, '')
    .replace(/^\s*\[\s*(?=[^\]\n]+$)/, '')
    .replace(/(?:\s*(?:\[[^\]]{1,12}\]|［[^］]{1,12}］|『[^』]{1,12}』|〖[^〗]{1,16}〗))+\s*$/, '')
    .replace(new RegExp('[（(]\\s*第?\\s*(?:[0-9０-９.]+|[' + C18_CN_DIGITS + ']{1,8})(?:\\s*(?:[-－—–~～至到]+|[、,，])\\s*(?:[0-9０-９.]+|[' + C18_CN_DIGITS + ']{1,8}))?\\s*[章节節回部集话話]?\\s*[上中下前后後]?(?:\\s*' + PAREN_NUM_SUFFIX_RE + ')?\\s*(?:完[结結]最[终終]章|最[终終]章|完[结結]篇|大?[结結]局|完结|完結|完本|全文完|全集|全|完|终|終)?(?:\\s+[^）)]{1,24})?\\s*[）)](?:\\s*[:：\\-—–].*)?$', 'g'), '')
    .replace(new RegExp('[（(]\\s*第?\\s*(?:[0-9０-９.]+|[' + C18_CN_DIGITS + ']{1,8})(?:\\s*(?:[-－—–~～至到]+|[、,，])\\s*(?:[0-9０-９.]+|[' + C18_CN_DIGITS + ']{1,8}))?\\s*[章节節回部集话話]?\\s*[上中下前后後]?(?:\\s*' + PAREN_NUM_SUFFIX_RE + ')?\\s*(?:完[结結]最[终終]章|最[终終]章|完[结結]篇|大?[结結]局|完结|完結|完本|全文完|全集|全|完|终|終)?\\s*[）)]', 'g'), '')
    .replace(/(?:^|\s|(?<=[^\d.]))[0-9０-９.]+\s*[-－—–~～]+\s*[0-9０-９.]+\s*(?:[章节節回部集话話]|完)?/g, ' ')
    .replace(/(?:作[\s\u3000]*者|作[\s\u3000]*家|译[\s\u3000]*者|譯[\s\u3000]*者|翻[\s\u3000]*译|翻[\s\u3000]*譯|原[\s\u3000]*著|作)[:：_\s][^\s）)】\]]*/g, '')
    .replace(/\s*章节\s*[0-9０-９]+\s*(?:原创|原創)?\s*$/g, '')
    .replace(/\s*(?:[（(]\s*(?:完|全|全集|全本|完结|完結)\s*[）)]|【\s*(?:完|全|全集|全本|完结|完結)\s*】|完)\s*$/g, '')
    .replace(new RegExp('\\s*(?:[（(]\\s*)?第\\s*[' + C18_NUM_CHARS + ']{1,9}\\s*[章节節回部集话話](?:\\s*[）)])?\\s*$', 'g'), '')
    .trim();
}

const FOLLOWUP_HINT_RE = /(?:序章|序言|楔子|引子|番外|外传|外傳|后传|後傳|后记|後記|尾声|尾聲|完[结結]篇|(?:BE|HE|GE|TE|NE|真|假|双|完美|隐藏|隱藏|大)?[结結]局|[终終]章|最[终終]章|IF[篇线線]?|续写|續寫|续更|續更|补档|補檔|前传|前傳)/i;
const NON_CHAPTER_CHAT_RE = /^(?:请问|請問|求助|求问|求問|感谢|感謝|谢谢|謝謝|回复|回覆|抱歉|不好意思|大家|有人|有什么|有什麼|哪里有|哪裡有|怎么|怎麼|为什|為什)/;

// 从 achildlist 跟帖树 JSON 中筛选真正的续更子帖，过滤评论与点赞通知
function filterFollowupChapters(rawList, rootInfo = {}) {
  let list = rawList;
  if (typeof list === 'string') {
    try { list = JSON.parse(list); } catch (_) { return { links: [], filteredCount: 0 }; }
  }
  if (!Array.isArray(list)) return { links: [], filteredCount: 0 };
  const rootTid = String(rootInfo.tid || '');
  const rootRootTid = rootInfo.rootTid && /^\d+$/.test(String(rootInfo.rootTid)) ? String(rootInfo.rootTid) : '';
  const rawRootUid = String(rootInfo.uid || '').trim();
  const rootUid = isValidUid(rawRootUid) ? rawRootUid : '';
  const rootAuthor = rootInfo.author ? cleanText(rootInfo.author) : '';
  const rootExplicit = extractExplicitBookTitle(rootInfo.title);
  const rootBook = extractBookCore(rootInfo.title);
  const rootBookNorm = normalizeBookKey(rootBook);
  const out = [];
  const seen = new Set();
  let filteredCount = 0;

  for (const item of list) {
    if (!item || typeof item !== 'object') { filteredCount++; continue; }
    const tidStr = String(item.tid || '').trim();
    if (!/^\d+$/.test(tidStr) || tidStr === rootTid || (rootRootTid && tidStr === rootRootTid) || seen.has(tidStr)) {
      filteredCount++;
      continue;
    }
    const tid = Number(tidStr);
    const subject = cleanText(item.subject || '');
    if (LIKE_REWARD_RE.test(subject)) {
      filteredCount++;
      continue;
    }
    const size = Number(item.size) || 0;
    if (size === 0 && /[（(]无内容[）)]\s*$/.test(subject)) {
      filteredCount++;
      continue;
    }
    const itemExplicit = extractExplicitBookTitle(subject);
    if (rootExplicit && itemExplicit && !isRelatedBook(rootExplicit, itemExplicit)) {
      // 同楼主在主帖楼下顺手发布的无关独立作品（含明确异书括号）不混入本书续更
      filteredCount++;
      continue;
    }
    const rawItemUid = String(item.uid || '').trim();
    const itemUid = isValidUid(rawItemUid) ? rawItemUid : '';
    const itemUser = item.username ? cleanText(item.username) : '';
    const samePoster = !!((rootUid && itemUid && itemUid === rootUid) || (rootAuthor && itemUser && itemUser === rootAuthor));
    const sameBook = rootBook.length >= 2 && (
      subject.includes(rootBook) ||
      (rootBookNorm.length >= 2 && normalizeBookKey(subject).includes(rootBookNorm))
    );
    const hasChapKey = chapterKey(subject, tid)[0] < 1e8;
    const hasFollowupHint = FOLLOWUP_HINT_RE.test(subject);
    const looksLikeChat = (/[？?]\s*$/.test(subject) || NON_CHAPTER_CHAT_RE.test(subject)) && !hasChapKey && !sameBook;

    const accepted = samePoster
      ? (sameBook || hasChapKey || hasFollowupHint
        ? (size >= 200 && !(looksLikeChat && size < 1500))
        : (looksLikeChat ? size >= 6000 : size >= 2500))
      : (size >= 1500 && sameBook);
    if (!accepted) {
      filteredCount++;
      continue;
    }
    seen.add(tidStr);
    out.push({ tid, text: subject });
  }
  out.sort((a, b) => a.tid - b.tid);
  return { links: out, filteredCount };
}

// 搜索结果页解析: 若存在 thread-list 容器则仅扫该容器（排除页头精华热帖）；否则回退整页
// 仅在实际解析到元数据时附加 author/date/isBold/size，无元数据时保持严格 { tid, title }。
function parsePageDataArray(rawPage) {
  const src = String(rawPage || '');
  const head = src.match(/(?:\b(?:const|let|var)\s+|window\.)_PageData\s*=\s*\[/);
  if (!head) return [];
  const start = head.index + head[0].length - 1;
  let depth = 0;
  let inStr = false;
  let escaped = false;
  let end = -1;
  for (let i = start; i < src.length; i++) {
    const ch = src[i];
    if (inStr) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '[') depth++;
    else if (ch === ']') {
      depth--;
      if (depth === 0) { end = i + 1; break; }
    }
  }
  if (end < 0) return [];
  let arr;
  try { arr = JSON.parse(src.slice(start, end)); } catch (_) { return []; }
  if (!Array.isArray(arr)) return [];
  const out = [];
  const seen = new Set();
  for (const it of arr) {
    if (!it || typeof it !== 'object') continue;
    const tidStr = String(it.tid || '').trim();
    if (!/^\d+$/.test(tidStr) || seen.has(tidStr)) continue;
    const title = cleanText(it.subject || '');
    if (!title) continue;
    seen.add(tidStr);
    const entry = { tid: Number(tidStr), title };
    const author = cleanText(it.username || '');
    const date = cleanText(it.dateline || '');
    const size = Number(it.size);
    if (String(it.rootid || '') === '0') entry.isBold = true;
    if (author) entry.author = author;
    if (date) entry.date = date;
    if (Number.isFinite(size) && size > 0) entry.size = size;
    out.push(entry);
  }
  return out;
}

function parseSearchResults(page) {
  const rawPage = String(page || '');
  const cleaned = stripHtmlNoise(rawPage);
  const threadListMatches = [...cleaned.matchAll(/<ul\b[^>]*class\s*=\s*["'][^"']*\bthread-list\b[^"']*["'][^>]*>([\s\S]*?)<\/ul>/gi)];
  const scope = threadListMatches.length ? threadListMatches.map((m) => m[1]).join('\n') : cleaned;
  const links = [];
  const seen = new Set();
  for (const m of scope.matchAll(ANCHOR_RE)) {
    const innerHtml = m[4];
    const text = cleanText(innerHtml);
    const href = unescapeEntities(m[1] || m[2] || m[3] || '');
    if (!isCool18HostUrl(href) || NON_VIEW_ACT_RE.test(href)) {
      continue;
    }
    const tidM = href.match(TID_PARAM_RE);
    if (!tidM || !text) {
      continue;
    }
    const boardM = href.match(/(?:^|\/)(bbs\d+)\//i);
    const board = boardM ? boardM[1].toLowerCase() : '';
    const seenKey = (board || 'bbs4') + ':' + tidM[1];
    if (seen.has(seenKey)) {
      continue;
    }
    seen.add(seenKey);
    const entry = { tid: Number(tidM[1]), title: text };
    if (board && board !== 'bbs4') {
      entry.board = board;
    }
    if (/<(?:b|strong)\b/i.test(innerHtml)) {
      entry.isBold = true;
    }
    const afterStart = m.index + m[0].length;
    const tailSlice = scope.slice(afterStart, afterStart + 300);
    const liCloseM = tailSlice.match(/<\/li>/i);
    if (liCloseM && liCloseM.index > 0) {
      const tail = tailSlice.slice(0, liCloseM.index);
      const authorM = tail.match(/<font\b[^>]*>([\s\S]*?)<\/font>/i);
      const dateM = tail.match(/<i\b[^>]*>([\s\S]*?)<\/i>/i);
      const author = authorM ? cleanText(authorM[1]) : '';
      const date = dateM ? cleanText(dateM[1]) : '';
      if (author) entry.author = author;
      if (date) entry.date = date;
    }
    links.push(entry);
  }
  if (!links.length && threadListMatches.length) {
    return parsePageDataArray(rawPage);
  }
  return links;
}

function sanitizeName(name) {
  let s = String(name || '')
    .replace(/[\x00-\x1f]/g, '')
    .replace(/[\\/:*?"<>|\s]+/g, '_')
    .replace(/^[_ .]+|[_ .]+$/g, '');
  // 标题来自远端页面不可信：先截断并剥离首尾符号，最后再校验 Windows 保留设备名
  s = s.slice(0, 80);
  if (/[\uD800-\uDBFF]$/.test(s)) s = s.slice(0, -1);
  s = s.replace(/[_ .]+$/g, '');
  if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i.test(s)) s = '_' + s;
  return s || 'untitled';
}

// 粘贴文本 → 按顺序去重的帖子 URL 列表。支持: 完整链接（保留 bbsX 板块）/ 纯tid / 行尾带标题
function parseEntries(text, logFn = () => {}) {
  const entries = [];
  const seen = new Set();
  const boardUrlRe = /(?:cool18|6park)\.com\/(bbs\d+)\/[^\s"'<>]*?(?<![a-zA-Z0-9_])tid=(\d+)/gi;
  const pushTid = (board, tid) => {
    const b = normalizeBoard(board);
    const key = b + ':' + tid;
    if (seen.has(key)) {
      logFn('[跳过] 重复 tid=' + tid);
      return;
    }
    seen.add(key);
    entries.push(boardBase(b) + tid);
  };
  for (const raw of String(text || '').split(/\r?\n/)) {
    const s = raw.trim().replace(/[０-９]/g, (c) => FW_MAP[c]);
    if (!s || s.startsWith('#')) {
      continue;
    }
    const scanLine = filterCool18Urls(s);
    const boardHits = [...scanLine.matchAll(boardUrlRe)];
    if (boardHits.length) {
      const covered = boardHits.map((bh) => [bh.index, bh.index + bh[0].length]);
      for (const bh of boardHits) {
        pushTid(bh[1], bh[2]);
      }
      // 同一行可能还混有不带域名的裸 tid=...
      for (const tm of scanLine.matchAll(/(?<![a-zA-Z0-9_])tid=(\d+)/gi)) {
        const pos = tm.index;
        const inBoardHit = covered.some(([st, ed]) => pos >= st && pos < ed);
        if (!inBoardHit) {
          pushTid('bbs4', tm[1]);
        }
      }
      continue;
    }
    const tidMatches = [...scanLine.matchAll(/(?<![a-zA-Z0-9_])tid=(\d+)/gi)];
    if (tidMatches.length) {
      for (const tm of tidMatches) {
        pushTid('bbs4', tm[1]);
      }
      continue;
    }
    const trimmedLine = scanLine.trim();
    if (/^\d{6,}(?:[\s,，、;；]+\d{6,})*$/.test(trimmedLine)) {
      for (const id of trimmedLine.split(/[\s,，、;；]+/)) {
        if (id) pushTid('bbs4', id);
      }
      continue;
    }
    if (/https?:\/\//i.test(s)) {
      logFn('[忽略] 链接里没有 tid: ' + raw.trim().slice(0, 70));
    }
  }
  return entries;
}

function isCool18ish(text) {
  return /cool18\.com|(?<![a-zA-Z0-9_])tid=\d+|(?:^|\s)\d{6,}(?:\s|$)/im.test(String(text || ''));
}

module.exports = {
  PARA,
  PREQUEL_VOL,
  EXTRA_VOL,
  BBS4,
  BBS4_CHILD_LIST,
  TID_PARAM_RE,
  LIKE_REWARD_RE,
  boardBase,
  boardChildListBase,
  foldFW,
  unescapeEntities,
  cleanText,
  decodePage,
  extractThread,
  extractBookCore,
  extractExplicitBookTitle,
  isRelatedBook,
  filterFollowupChapters,
  bodyToText,
  stripAdLines,
  chapterKey,
  parseSearchResults,
  cnNumeral,
  sanitizeName,
  parseEntries,
  isCool18ish
};
