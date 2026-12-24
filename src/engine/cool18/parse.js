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
const BBS4 = 'https://www.cool18.com/bbs4/index.php?app=forum&act=threadview&tid=';
const { splitInlineBreaks } = require('../transforms');
const { decodeToUtf8 } = require('../encoding');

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

function extractThread(page, opts = {}) {
  let m = page.match(/<h1\b[^>]*class\s*=\s*["'][^"']*\bmain-title\b[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i);
  const title = m ? cleanText(m[1]) : '未知标题';

  m = page.match(/送交者[:：]\s*(?:<a\b[^>]*>([\s\S]*?)<\/a>|([^\s<]+))/);
  const author = m ? cleanText(m[1] || m[2] || '') : '';
  m = page.match(/于\s*(\d{4}-\d{2}-\d{2}[^\n<]*)/);
  const date = m ? cleanText(m[1]) : '';

  const secM = page.match(/id\s*=\s*["']?content-section["']?[^>]*>([\s\S]*?)(?=<div\b[^>]*class\s*=\s*["']?(?:view_ad_incontent|ai-detection-feedback)|$)/i);
  const preM = (secM && secM[1].match(/<pre\b[^>]*>([\s\S]*?)<\/pre>/i)) || page.match(/<pre\b[^>]*>([\s\S]*?)<\/pre>/i);
  m = preM || secM;
  if (!m) {
    throw new Error('找不到正文 (<pre> / content-section 均未命中)');
  }
  const bodyHtml = m[1];

  const links = [];
  const linkIndexByTid = new Map();
  for (const am of stripHtmlNoise(bodyHtml).matchAll(ANCHOR_RE)) {
    const href = unescapeEntities(am[1] || am[2] || am[3] || '');
    const tm = href.match(/tid=(\d+)/i);
    if (tm) {
      const tid = Number(tm[1]);
      const text = cleanText(am[4]);
      if (linkIndexByTid.has(tid)) {
        const existing = links[linkIndexByTid.get(tid)];
        if (!existing.text && text) existing.text = text;
        continue;
      }
      linkIndexByTid.set(tid, links.length);
      links.push({ tid, text });
    }
  }

  return { title, author, date, body: bodyToText(bodyHtml, opts), links };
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

function isAdLine(line) {
  const t = String(line || '').trim();
  if (!t || t.length > 160) { return false; }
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
  return String(text || '').split('\n').filter((line) => {
    if (isAdLine(line)) {
      if (typeof onRemove === 'function') { onRemove(line.trim()); }
      return false;
    }
    return true;
  }).join('\n');
}

// 正文归一化 v2 —— cool18 帖子源格式差异极大（2026-10 实测三种形态）:
//   A. <p> 分段 + 段首"　　"          → 直接按 <p> 分段
//   B. <p>/<br> 混用, 60 字硬换行成行  → <br> 应合并回段内
//   C. 仅分章 <p>, 段落间只有换行符,
//      "　　"以行内形式出现           → 须按行内"　　"拆段
// 规则（与"贴左/合并"工具同一信号体系）:
//   段落边界 = <p> / 空行 / 行首或行内的"　　"（2+ 全角空格）
//   其余换行 = 硬换行, 合并回段内
//   首个"　　"段之前的行视为元信息（标题/作者/日期）, 逐行保留
//   完全没有"　　"且无 <p> 的源 → 退回旧行为（逐行保留）
function bodyToText(bodyHtml, opts = {}) {
  let html = stripHtmlNoise(bodyHtml)
    .replace(/[\x00\x01]/g, '')
    .replace(/<B>\s*<font[^>]*>\s*/gi, '')
    .replace(/<\/font[^>]*>\s*<\/B>/gi, '')
    .replace(ANCHOR_RE, (full, h1, h2, h3) => (/tid=\d+/i.test(unescapeEntities(h1 || h2 || h3 || '')) ? '' : full));

  const hasParaTags = /<p(?:\s|>|\/)/i.test(html);

  html = html.replace(/<\/?p(?:\s[^>]*)?>/gi, PARA).replace(/<br\s*\/?>/gi, WRAP);
  const text = unescapeEntities(html.replace(/<\/?[a-zA-Z!/][^>]*>/g, '')).replace(/\r/g, '').replace(/\n/g, WRAP);

  // 缩进标记: 仅把成对全角/em-space 视为小说段首与行内段落接缝信号，避免把半角空格当缩进破坏元信息与普通排版
  const hasFullwidthIndent = /[\u3000\u2003]{2,}/.test(text);

  if (!hasFullwidthIndent && !hasParaTags) {
    const plain = collapseBlankRuns(text.split(WRAP));
    return opts.cleanAds === false ? plain : stripAdLines(plain, opts.onRemove);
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

// 中文数字 → 阿拉伯数字（支持 〇零一二三四五六七八九十百千万萬亿億两兩廿卅卌，兼容“一百一二→112”“一百二→120”）
function cnNumeral(str) {
  const digits = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  const specials = { 廿: 20, 卅: 30, 卌: 40 };
  const units = { 十: 10, 百: 100, 千: 1000, 万: 10000, 萬: 10000, 亿: 100000000, 億: 100000000 };
  const raw = String(str || '');
  if (!raw) return 0;
  if (/^[零〇一二两兩三四五六七八九]+$/.test(raw)) return Number([...raw].map(ch => digits[ch]).join(''));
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
const C18_NUM_CHARS = '〇零一二三四五六七八九十百千万萬两兩廿卅卌0-9０-９';
const VOL_TOKEN_RE = new RegExp('第\\s*([' + C18_NUM_CHARS + ']{1,8})\\s*卷(?![章节節话話回集部])|(?:^|[(\\[【\\s])卷([' + C18_NUM_CHARS + ']{1,8})', 'g');
const CHAP_RANGE_RE = new RegExp('第\\s*([' + C18_NUM_CHARS + ']{1,8})\\s*(?:[章节節回部集话話]\\s*[-~～至到]\\s*第?\\s*([' + C18_NUM_CHARS + ']{1,8})(?:\\s*[章节節回部集话話])?(?![0-9０-９])|[-~～至到]\\s*第?\\s*([' + C18_NUM_CHARS + ']{1,8})\\s*[章节節回部集话話])');
const CHAP_SINGLE_RE = new RegExp('第\\s*([' + C18_NUM_CHARS + ']{1,8})\\s*[章节節回部集话話]', 'g');

function partIndex(s) {
  const m = s.match(/(?:\d{1,4}|[〇零一二三四五六七八九十百千万萬两兩廿卅卌]{1,8})(?:\s*[章节節卷回部集话話])?\s*[（(\[【]?\s*([上中下前后後])(?![〇零一二三四五六七八九十百千万萬两兩廿卅卌0-9０-９\u4e00-\u9fff])/);
  return m ? (PART_MAP[m[1]] || 0) : 0;
}

function parseBoundNumber(raw) {
  const n = /^\d+$/.test(raw) ? Number(raw) : cnNumeral(raw);
  return n > 0 && n <= 100000 ? n : null;
}

// 从帖子标题/链接文字解析排序键 [卷号, 章号, 部序, tid, 章号结束]
// 支持卷号与括号区间共存（如“第二卷 (1-5)”）、显式章区间（“第10章-第15章”/“第1-5章”）与章前卷后（“第5章（第二卷）”）
function chapterKey(text, tid) {
  const s = foldFW(text)
    .replace(/20\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}日?/g, ' '); // 日期去毒: 发布日期不是章节号
  const part = partIndex(s);
  let vol = null;
  const sRest = s.replace(VOL_TOKEN_RE, (full, v1, v2) => {
    const n = parseBoundNumber(v1 || v2);
    if (n !== null && vol === null) vol = n;
    return ' ';
  });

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
    for (const mm of sRest.matchAll(CHAP_SINGLE_RE)) {
      const n = parseBoundNumber(mm[1]);
      if (n !== null) {
        chap = n;
        chapEnd = n;
        break;
      }
    }
  }
  if (chap === null) {
    // 无"第X章": 在剥离卷号后的剩余文本里提取显式区间(1-5 / 84-85) 或数字兜底
    const m = sRest.match(/(?:^|[^\d])(\d{1,4})\s*[-~～]\s*(\d{1,4})(?!\d)/);
    if (m) {
      const a = Number(m[1]);
      const b = Number(m[2]);
      if (a <= 100000 && b <= 100000 && (a > 0 || b > 0)) {
        chap = Math.min(a, b);
        chapEnd = Math.max(a, b);
      }
    }
    if (chap === null) {
      const nums = (sRest.match(/\d+/g) || []).map(Number).filter((n) => n >= 0 && n <= 100000);
      if (nums.length >= 2) {
        const a = nums[nums.length - 2];
        const b = nums[nums.length - 1];
        chap = Math.min(a, b);
        chapEnd = Math.max(a, b);
      } else if (nums.length === 1) {
        chap = nums[0];
        chapEnd = nums[0];
      }
    }
  }
  if (vol === null && chap === null) {
    return [1e9, 0, part, tid, 0]; // 解析不出任何编号的排最后
  }
  return [vol === null ? 0 : vol, chap === null ? 0 : chap, part, tid, chap === null ? 0 : chapEnd];
}

// 搜索结果页解析: 抽取含 tid= 的帖子链接（按页面顺序去重）
function parseSearchResults(page) {
  const links = [];
  const seen = new Set();
  for (const m of stripHtmlNoise(String(page || '')).matchAll(ANCHOR_RE)) {
    const text = cleanText(m[4]);
    const href = unescapeEntities(m[1] || m[2] || m[3] || '');
    const tidM = href.match(/tid=(\d+)/i);
    if (!tidM || !text) {
      continue;
    }
    if (seen.has(tidM[1])) {
      continue;
    }
    seen.add(tidM[1]);
    links.push({ tid: Number(tidM[1]), title: text });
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

// 粘贴文本 → 按顺序去重的帖子 URL 列表。支持: 完整链接 / 纯tid / 行尾带标题
function parseEntries(text, logFn = () => {}) {
  const entries = [];
  const seen = new Set();
  for (const raw of String(text || '').split(/\r?\n/)) {
    const s = raw.trim().replace(/[０-９]/g, (c) => FW_MAP[c]);
    if (!s || s.startsWith('#')) {
      continue;
    }
    const tidMatches = [...s.matchAll(/tid=(\d+)/gi)];
    if (tidMatches.length) {
      for (const tm of tidMatches) {
        if (seen.has(tm[1])) {
          logFn('[跳过] 重复 tid=' + tm[1]);
          continue;
        }
        seen.add(tm[1]);
        entries.push(BBS4 + tm[1]);
      }
      continue;
    }
    const m = s.match(/^(\d{6,})$/);
    if (!m) {
      if (/https?:\/\//i.test(s)) {
        logFn('[忽略] 链接里没有 tid: ' + raw.trim().slice(0, 70));
      }
      continue;
    }
    if (seen.has(m[1])) {
      logFn('[跳过] 重复 tid=' + m[1]);
      continue;
    }
    seen.add(m[1]);
    entries.push(BBS4 + m[1]);
  }
  return entries;
}

function isCool18ish(text) {
  return /cool18\.com|tid=\d+|(?:^|\s)\d{6,}(?:\s|$)/im.test(String(text || ''));
}

module.exports = {
  PARA,
  BBS4,
  foldFW,
  unescapeEntities,
  cleanText,
  decodePage,
  extractThread,
  bodyToText,
  stripAdLines,
  chapterKey,
  parseSearchResults,
  cnNumeral,
  sanitizeName,
  parseEntries,
  isCool18ish
};
