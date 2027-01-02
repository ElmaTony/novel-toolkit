'use strict';

// cool18 编排层 —— 从 Python run_scrape 移植:
//   deep 模式: 从首个链接出发 BFS 跟随帖内章节链接, 按 (章节区间, tid) 排序
//   列表模式: 按输入顺序逐帖抓取
// 输出: <输出根>/<书名>/NNN_标题.txt（deep 为 NNNNN-NNNNN_标题.txt），>1 帖加合集.txt
// 铁律: 只新建文件，不删除、不覆盖既有文件

const fs = require('fs');
const path = require('path');
const { BBS4, BBS4_CHILD_LIST, PREQUEL_VOL, EXTRA_VOL, TID_PARAM_RE, LIKE_REWARD_RE, boardBase, boardChildListBase, foldFW, extractThread, extractBookCore, extractExplicitBookTitle, isRelatedBook, filterFollowupChapters, chapterKey, sanitizeName, parseSearchResults } = require('./parse');
const { fetchPage } = require('./fetcher');
const { sleep } = require('../async');
const chapters = require('../chapters');

// 可中断的等待: 中断返回 false
async function waitNext(ms, signal) {
  if (signal && signal.aborted) return false;
  if (ms <= 0) return true;
  try { await sleep(ms, signal); return true; }
  catch (e) { return false; }
}

function threadHead(t, url) {
  return t.title + '\n作者/送交: ' + t.author + '　　时间: ' + t.date +
    '\n来源: ' + url + '\n' + '='.repeat(40) + '\n';
}

const toCRLF = (text) => String(text).replace(/\r?\n/g, '\r\n');
const PAYWALL_META_ONLY_LINE_RE = /^(?:(?:作[\s\u3000]*者|作[\s\u3000]*家|译[\s\u3000]*者|譯[\s\u3000]*者|翻[\s\u3000]*译|翻[\s\u3000]*譯|原[\s\u3000]*著|字[\s\u3000]*数|字[\s\u3000]*數|发[\s\u3000]*布|首[\s\u3000]*发|首[\s\u3000]*發|时[\s\u3000]*间|時[\s\u3000]*間|日[\s\u3000]*期|简[\s\u3000]*介|标[\s\u3000]*题|標[\s\u3000]*題|书[\s\u3000]*名|書[\s\u3000]*名|来[\s\u3000]*源|來[\s\u3000]*源|类[\s\u3000]*型|類[\s\u3000]*型|是[\s\u3000]*否[^\n:：]{1,12})[:：]\s*[^\n]{0,60}|[【《][^】》\n]{1,60}[】》](?:[（(][^）)\n]{1,24}[）)])?|\d{4}[/\-.年]\d{1,2}[/\-.月]\d{1,2}日?[^\n]{0,20})$/;

function isPaywallLockedOnly(body) {
  const nonEmpty = String(body || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!nonEmpty.length) return true;
  if (nonEmpty.length > 4) return false;
  const totalLen = nonEmpty.reduce((s, l) => s + l.length, 0);
  if (totalLen > 80) return false;
  return nonEmpty.every((l) => !/[。！？!?]/.test(l) && PAYWALL_META_ONLY_LINE_RE.test(l));
}

// 合并成品命名:
//   完结书   → 书名【完】作者：XXX.txt
//   未完结   → 书名【1-XX】作者：XXX.txt（XX = 最新章号）
// 书名: 优先取标题中最长的【】内文; 无【】则剥掉范围标记与作者段
// 作者: 1) 标题里显式"作者：X/作者_X"  2) 范围标记后的裸签名(如"(1-70完)兴趣使然")  3) 送交者
function buildMergedName(items) {
  const mainItems = items.filter((it) => it && it.key && it.key[0] >= 0 && it.key[0] < EXTRA_VOL);
  const primaryItem = mainItems[0] || items[0];
  const first = primaryItem.t;
  const title = String(first.title || '');

  let author = '';
  let bareTailAuthor = '';
  const TRAILING_TAG_RE = /(?:\s*(?:\[[^\]]{1,12}\]|［[^］]{1,12}］|『[^』]{1,12}』|〖[^〗]{1,16}〗))+\s*$/;
  const AUTHOR_LABEL_SRC = '(?:作[\\s\\u3000]*者|作[\\s\\u3000]*家|译[\\s\\u3000]*者|譯[\\s\\u3000]*者|翻[\\s\\u3000]*译|翻[\\s\\u3000]*譯|原[\\s\\u3000]*著)';
  const AUTHOR_EXPLICIT_RE = new RegExp('(?:' + AUTHOR_LABEL_SRC + '[:：_\\s]+|作[:：]\\s*)([^\\n（(【】）)\\[\\]［］『』「」《》〖〗]+)');
  const AUTHOR_TIGHT_RE = new RegExp(AUTHOR_LABEL_SRC + '([^\\n（(【】）)\\[\\]［］『』「」《》〖〗]+)');
  const AUTHOR_COLLAB_TAIL_RE = new RegExp('(?:\\s*[-—–/／]\\s*(?:第?\\s*\\d+\\s*[-~～]\\s*\\d+|第\\s*\\d+\\s*[章节回]|(?:' + AUTHOR_LABEL_SRC + '|续写|續寫|润色|潤色|改编者?|改編者?|整理|校对|校對)(?:[:：_\\s]|$)|[作翻译譯校][:：]|完结|完結|完本|全文完)|\\s+(?:第?\\s*\\d+\\s*[-~～]\\s*\\d+|第\\s*\\d+\\s*[章节回]|(?:' + AUTHOR_LABEL_SRC + '|续写|續寫|润色|潤色|改编者?|改編者?|整理|校对|校對)(?:[:：_\\s]|$)|[作翻译譯校][:：]|完结|完結|完本|全文完)|(?:' + AUTHOR_LABEL_SRC + '|续写|續寫|润色|潤色|改编者?|改編者?|整理|校对|校對)[:：_]|第?\\s*\\d+\\s*[-~～]\\s*\\d+|第\\s*\\d+\\s*[章节回]|[作翻译譯校][:：]|完结|完結|完本|全文完).*$');
  const cleanAuthor = (raw) => {
    let a = String(raw || '')
      .replace(AUTHOR_COLLAB_TAIL_RE, '')
      .replace(/[（(【】）)\[\]［］『』「」《》〖〗:：？?！!，,。；;].*$/, '')
      .replace(/\s+完\s*$/, '')
      .replace(/[-—–.\s]+$/, '')
      .trim();
    if (/\s/.test(a)) {
      const restAfterSpace = a.slice(a.search(/\s+/)).trim();
      if (a.length > 24 || /[\u4e00-\u9fa5]/.test(restAfterSpace)) {
        a = a.split(/\s+/)[0];
      }
    }
    return a.trim();
  };
  const BARE_AUTHOR_NOISE_RE = /^(?:做不到|各种|怎麼|怎么|为什|為什|什么|什麼|更新|太监|太監|加油|写得|寫得|写书|寫書|大大|本人|自己|好像|应该|應該|应该|没有|沒有|已经|已經|还是|還是|是不是|能不能)/;
  const authorScanOrder = primaryItem === items[0] ? items : [primaryItem, ...items.filter((it) => it !== primaryItem)];
  for (const it of authorScanOrder) {
    const tRaw = String((it && it.t && it.t.title) || '');
    const tClean = tRaw.replace(TRAILING_TAG_RE, '').trim();
    const explicitAm = tClean.match(AUTHOR_EXPLICIT_RE);
    if (explicitAm) {
      const cleanedAuthor = cleanAuthor(explicitAm[1]);
      if (cleanedAuthor) {
        author = cleanedAuthor;
        break;
      }
    }
    const byAm = tClean.match(/(?:^|[\s）)】》])by\s*[:：]?\s+([^\n（(【】）)\[\]［］『』「」《》〖〗]+)/i);
    if (byAm) {
      const cleanedAuthor = cleanAuthor(byAm[1]);
      if (cleanedAuthor) {
        author = cleanedAuthor;
        break;
      }
    }
    const tightAm = tClean.replace(/【[^】]*】|《[^》]*》/g, ' ').match(AUTHOR_TIGHT_RE);
    if (tightAm && !/[？?！!，,。；;]/.test(tightAm[1])) {
      const cleanedAuthor = cleanAuthor(tightAm[1]);
      if (cleanedAuthor && cleanedAuthor.length <= 16 && !BARE_AUTHOR_NOISE_RE.test(cleanedAuthor)) {
        author = cleanedAuthor;
        break;
      }
    }
  }
  const strippedTitle = title.replace(TRAILING_TAG_RE, '').trim();
  const NON_AUTHOR_TAIL_RE = /^(?:[章节節回部集话話卷完]|完结|完結|完结篇|完結篇|完结合集|完結合集|全本完结|全本完結|全本合集|完本|全文完|未完结|未完結|未完待续|未完待續|全本|全集|合集|更新|持续更新|持續更新|不定时更新|不定時更新|连载中?|連載中?|原创|原創|精校版?|精校全本|未删减版?|未刪減版?|完整版|重写版|重寫版|修改版|修订版|修訂版|重制版|重製版|番外篇?|外传|外傳|序章|后记|後記|尾声|尾聲|短篇完结|短篇完結|短篇|中篇|长篇|長篇|AI辅助|AI輔助|本章无绿|本章無綠|本章有绿|本章有綠|无绿|無綠|纯爱|純愛|无雷|無雷|防雷|高能|慎入|微绿|微綠|无毒|無毒|双洁|雙潔|多女主|单女主|單女主|请假|請假|公告|\d+)$/i;
  const isPlausibleBareAuthor = (cand) => {
    const c = String(cand || '').replace(/\.+$/, '').trim();
    if (c.length < 2 || c.length > 24) return false;
    if (/^[:：\-—–、，。！？；]/.test(c) || /[，。！？；：、]/.test(c)) return false;
    if (NON_AUTHOR_TAIL_RE.test(c)) return false;
    return true;
  };
  if (!author) {
    for (const it of authorScanOrder) {
      const candTitle = String((it && it.t && it.t.title) || '').replace(TRAILING_TAG_RE, '').trim();
      const tm = candTitle.match(/(?:完[）)]|[）)]|\d+\s*完|】\s*完)\s*([A-Za-z][A-Za-z0-9._-]{1,14}\s+[A-Za-z][A-Za-z0-9._-]{1,14}|[^\s（(【】）)\[\]［］『』「」《》〖〗:：\-—–、，。！？；]{2,24})\s*$/)
        || candTitle.match(/(?:^|[\s】》）)])\d+(?:\.\d+){0,2}\s*[-－—–~～]+\s*\d+(?:\.\d+){0,2}(?:\s*[章节節回部集话話])?\s*([A-Za-z][A-Za-z0-9._-]{1,14}\s+[A-Za-z][A-Za-z0-9._-]{1,14}|[^\s（(【】）)\[\]［］『』「」《》〖〗:：\-—–、，。！？；]{2,24})\s*$/);
      if (tm && isPlausibleBareAuthor(tm[1])) {
        const cleanedBare = tm[1].replace(/\.+$/, '').trim();
        author = cleanedBare;
        if (it === primaryItem) bareTailAuthor = tm[1];
        break;
      }
    }
  }
  if (!author) {
    author = first.author || '未知';
  }

  const STATUS_BRACKET_RE = /^(?:全文完|完结|完結|完本|未完结|未完結|连载中?|連載中?|精校版?|未删减|未刪減|全本|全集|合集|补完|補完|首发|首發|原创|原創|转载|轉載|重贴|重貼|失效重贴|失效重貼|补档|補檔|第?\s*[0-9０-９〇零一二三四五六七八九十百千万萬两兩廿卅卌]{1,8}(?:\.\d{1,4})?\s*[-－—–~～至到]+\s*第?\s*[0-9０-９〇零一二三四五六七八九十百千万萬两兩廿卅卌]{1,8}(?:\.\d{1,4})?\s*[章节節卷巻回部集话話幕篇]?\s*(?:全文完|完[结結]|完本|全本|全集|合集|未完[结結]?|连[载載]中?|完)?)$/;
  const INCOMPLETE_RE = /(?:未完结|未完結|未完|没完结|沒完結|没有完结|沒有完結|尚未完结|尚未完結|未曾完结|未曾完結|连载中|連載中|完结了\s*[？?]|完結了\s*[？?]|完本了吗|完本了嗎|非全本|不全本|半本|求全本|(?:第\s*[0-9０-９一二三四五六七八九十百两兩壹贰貳叁參肆伍陆陸柒捌玖拾]{1,6}\s*[卷巻部集篇册冊]|卷\s*[0-9０-９一二三四五六七八九十]{1,4}|[上中前][卷巻部篇册冊])[^）)\]】\n]{0,8}\s*完(?:[结結])?(?=\s*[）)\]】]|$|\s|第)|(?:(?:BE|HE|GE|TE|NE|真|假|双|完美|隐藏|隱藏|大)?[结結]局|完[结結]|[终終]章|\d+\s*[终終])\s*[（(\[]?\s*[上中前](?=\s*[）)\]】]|$))/i;
  const COMPLETE_RE = /(\d+\s*完[）)])|[（(]\s*(?:\d{1,4}\s*[终終](?:\s*[下后後])?|完|全|全集|完结|完結|完本|(?:BE|HE|GE|TE|NE|真|完美|隐藏|隱藏)?[结結]局(?:\s*[下后後])?)\s*[）)]|【\s*(?:完|全|全集|完结|完結|完本)\s*】|［\s*(?:完|全|全集|完结|完結|完本)\s*］|\[\s*(?:完|全|全集|完结|完結|完本)\s*\]|】\s*(?:[下后後]\s*)?完(?![美成全整善备])|\d+\s*[-~～]\s*\d+\s*完(?![美成全整善备])|(?:\d+\s*[-~～]\s*\d+\s*|\d+\s*)完(?:\s|$|[）)\]】［]|(?=(?:作[\s\u3000]*[者家]|作[:：]|译[\s\u3000]*者|譯[\s\u3000]*者|翻[\s\u3000]*译|翻[\s\u3000]*譯|原[\s\u3000]*著|by\b)))|[-~～至到]\s*(?:完结|完結|完本|完)(?=[）)\]】]|$|\s)|完[）)]|[章节節回部集话話]\s*完\s*$|(?<![未没沒不非])(?:全文完|大结局|大結局|完结|完結|完本|全一帖)(?![了吗嗎么嘛？?])|(?<![非不求无無没沒未])全本(?![了吗嗎么嘛？?])/i;
  const complete = items.some((it) => {
    const tStr = foldFW(String((it && it.t && it.t.title) || ''));
    if (INCOMPLETE_RE.test(tStr)) return false;
    const tStatus = tStr
      .replace(/【([^】]+)】/g, (full, inner) => ((inner.trim() === '完' || STATUS_BRACKET_RE.test(inner.trim())) ? full : '【】'))
      .replace(/《[^》]+》/g, '《》');
    return COMPLETE_RE.test(tStatus);
  });
  // 全书均为前传/番外虚拟卷（无正文主卷）时，回退使用全部项的章号范围，避免把“（前传1-3）”错写成【1-1】
  // 若多卷中混有显式“第N卷 番外/外传”子帖与非番外正文主卷，则仅按主卷算章号区间，防止跨卷错拼成【14-102】
  let rangeItems = mainItems.length ? mainItems : items;
  if (rangeItems.length > 1) {
    const volSet = new Set(rangeItems.map((it) => it && it.key && it.key[0]));
    if (volSet.size > 1) {
      const nonExtraVolItems = rangeItems.filter((it) => {
        const outside = String((it && it.t && it.t.title) || '').replace(/【[^】\n]{1,60}】/g, ' ').replace(/《[^》\n]{1,60}》/g, ' ');
        return !/(?:番外篇?|外传|外傳|后传|後傳|IF[篇线線]?)/i.test(outside);
      });
      if (nonExtraVolItems.length > 0 && nonExtraVolItems.length < rangeItems.length) {
        rangeItems = nonExtraVolItems;
      }
    }
  }
  const starts = rangeItems
    .filter((it) => it && it.key && (it.cover || it.key[1] > 0 || (it.key[1] === 0 && it.key[4] > 0)))
    .map((it) => (it.cover ? it.cover.a : it.key[1]))
    .filter((n) => Number.isInteger(n) && n >= 0 && n < 1e8);
  const ends = rangeItems
    .map((it) => (it.key[4] || (it.cover ? it.cover.b : it.key[1])))
    .filter((n) => Number.isInteger(n) && n > 0 && n < 1e8);
  // 若全部编号帖使用小数点卷章写法（如 66.3-66.7、1.1-2.11 或三段 1.1.1-1.4.108），保留完整小数点范围避免丢卷号
  const dotPoints = [];
  for (const it of rangeItems) {
    const tFold = foldFW((it.t && it.t.title) || '').replace(/(\d)．(\d)/g, '$1.$2');
    const dm3 = tFold.match(/(?:^|[^\d.])(\d{1,2})\.(\d{1,3})\.(\d{1,4})\s*[-~～]+\s*(\d{1,2})\.(\d{1,3})\.(\d{1,4})(?![\d.])/);
    if (dm3) {
      const p1 = Number(dm3[1]);
      const v1 = Number(dm3[2]);
      const c1 = Number(dm3[3]);
      const p2 = Number(dm3[4]);
      const v2 = Number(dm3[5]);
      const c2 = Number(dm3[6]);
      dotPoints.push(
        { p: p1, v: v1, c: c1, raw: p1 + '.' + v1 + '.' + c1 },
        { p: p2, v: v2, c: c2, raw: p2 + '.' + v2 + '.' + c2 }
      );
      continue;
    }
    const dm = tFold.match(/(?:^|[^\d.])(\d{1,3})\.(\d{1,4})\s*[-~～]+\s*(\d{1,3})\.(\d{1,4})(?![\d.])/);
    if (dm) {
      const v1 = Number(dm[1]);
      const c1 = Number(dm[2]);
      const v2 = Number(dm[3]);
      const c2 = Number(dm[4]);
      dotPoints.push(
        { p: 0, v: v1, c: c1, raw: v1 + '.' + c1 },
        { p: 0, v: v2, c: c2, raw: v2 + '.' + c2 }
      );
    } else {
      const ds = tFold.match(/\(\s*(\d{1,3})\.(\d{1,4})(?:\s*[上中下前后後])?(?:\s*[-~～至到]?\s*(?:完结|完結|完本|完))?\s*\)/);
      if (ds) {
        const v1 = Number(ds[1]);
        const c1 = Number(ds[2]);
        dotPoints.push({ p: 0, v: v1, c: c1, raw: v1 + '.' + c1 });
      }
    }
  }
  const allDotItems = rangeItems.length > 0 && dotPoints.length > 0 && rangeItems.every((it) => {
    const tFold = foldFW((it.t && it.t.title) || '').replace(/(\d)．(\d)/g, '$1.$2');
    return /(?:^|[^\d.])\d{1,2}\.\d{1,3}\.\d{1,4}\s*[-~～]+\s*\d{1,2}\.\d{1,3}\.\d{1,4}(?![\d.])|(?:^|[^\d.])\d{1,3}\.\d{1,4}\s*[-~～]+\s*\d{1,3}\.\d{1,4}(?![\d.])|\(\s*\d{1,3}\.\d{1,4}(?:\s*[上中下前后後])?(?:\s*[-~～至到]?\s*(?:完结|完結|完本|完))?\s*\)/.test(tFold);
  });
  let tag;
  if (complete) {
    tag = '【完】';
  } else if (allDotItems) {
    dotPoints.sort((a, b) => (a.p - b.p) || (a.v - b.v) || (a.c - b.c));
    const firstPt = dotPoints[0];
    const lastPt = dotPoints[dotPoints.length - 1];
    tag = '【' + firstPt.raw + '-' + lastPt.raw + '】';
  } else if (starts.length && ends.length) {
    // 若包含多个显式正卷（vol >= 1）且后卷从较小编号重新起编（如卷1:1-59 + 卷2:1-22），标为【1.1-2.22】避免漏标后续卷
    const volRangeMap = new Map();
    for (const it of rangeItems) {
      if (!it || !it.key) continue;
      const v = it.key[0];
      const st = it.cover ? it.cover.a : it.key[1];
      const ed = it.key[4] || (it.cover ? it.cover.b : it.key[1]);
      if (!Number.isInteger(v) || v < 1 || v >= EXTRA_VOL) continue;
      if (!Number.isInteger(st) || st < 0 || st >= 1e8 || !Number.isInteger(ed) || ed <= 0 || ed >= 1e8) continue;
      const rec = volRangeMap.get(v) || { min: Infinity, max: -Infinity };
      if (st < rec.min) rec.min = st;
      if (ed > rec.max) rec.max = ed;
      volRangeMap.set(v, rec);
    }
    const sortedVols = [...volRangeMap.keys()].sort((a, b) => a - b);
    let restartedMultiVol = false;
    if (sortedVols.length >= 2) {
      for (let vi = 1; vi < sortedVols.length; vi++) {
        const prevVol = volRangeMap.get(sortedVols[vi - 1]);
        const curVol = volRangeMap.get(sortedVols[vi]);
        if (curVol.min <= prevVol.max) {
          restartedMultiVol = true;
          break;
        }
      }
    }
    if (restartedMultiVol) {
      const firstV = sortedVols[0];
      const lastV = sortedVols[sortedVols.length - 1];
      tag = '【' + firstV + '.' + volRangeMap.get(firstV).min + '-' + lastV + '.' + volRangeMap.get(lastV).max + '】';
    } else {
    let minStart = starts[0];
    for (let i = 1; i < starts.length; i++) if (starts[i] < minStart) minStart = starts[i];
    // 若首个正卷帖为纯卷主帖（如“第1-2卷”不含章号）且正文实含更早章号（如第1章），向下修正 minStart 避免合集名错标【4-23】
    if (minStart > 1 && rangeItems[0] && rangeItems[0].key && rangeItems[0].key[1] === 0 && !rangeItems[0].key[4] && rangeItems[0].t && typeof rangeItems[0].t.body === 'string' && rangeItems[0].t.body) {
      const headEntries = chapters.chapterEntries(rangeItems[0].t.body.split(/\r?\n/));
      for (const entry of headEntries) {
        const n = chapters.chapterNumber(entry.title);
        if (n !== null && Number.isInteger(n) && n >= 1 && n < minStart) {
          minStart = n;
          if (minStart === 1) break;
        }
      }
    }
    let maxEnd = ends[0];
    for (let i = 1; i < ends.length; i++) if (ends[i] > maxEnd) maxEnd = ends[i];
    tag = '【' + minStart + '-' + maxEnd + '】';
    }
  } else {
    tag = '【1-' + items.length + '】';
  }

  let book = '';
  const cutoffM = title.match(/(?:第\s*[〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟0-9０-９]{1,8}\s*[章节節卷回部集话話]|[（(]\s*\d{1,4}\s*[-－—–~～]+\s*\d{1,4}|\s+[-—–]\s+)/);
  const cutoffIdx = cutoffM ? cutoffM.index : title.length;
  let bookBefore = '';
  for (const bm of title.matchAll(/【([^】]{2,})】/g)) {
    const inner = bm[1].trim();
    if (!inner || STATUS_BRACKET_RE.test(inner)) continue;
    if (bm.index <= cutoffIdx && inner.length > bookBefore.length) bookBefore = inner;
    if (inner.length > book.length) book = inner;
  }
  if (bookBefore) book = bookBefore;
  if (!book) {
    let angleBefore = '';
    for (const bm of title.matchAll(/《([^》]{2,})》/g)) {
      const inner = bm[1].trim();
      if (!inner) continue;
      if (bm.index <= cutoffIdx && inner.length > angleBefore.length) angleBefore = inner;
      if (inner.length > book.length) book = inner;
    }
    if (angleBefore) book = angleBefore;
  }
  if (!book && items.length > 1) {
    const counts = new Map();
    for (let idx = 1; idx < items.length; idx++) {
      const cand = extractExplicitBookTitle(items[idx] && items[idx].t && items[idx].t.title);
      if (cand) counts.set(cand, (counts.get(cand) || 0) + 1);
    }
    let bestCand = '';
    let bestCnt = 0;
    for (const [cand, cnt] of counts.entries()) {
      if (cnt > bestCnt || (cnt === bestCnt && cand.length > bestCand.length)) {
        bestCand = cand;
        bestCnt = cnt;
      }
    }
    if (bestCand) book = bestCand;
  }
  if (!book) {
    const baseBook = strippedTitle
      .replace(/^\s*(?:\.\s*)?\*+[^*]{1,16}\*+\s*/, '')
      .replace(/\*+\s*$/, '')
      .replace(/^\s*\[\s*(?=[^\]\n]+$)/, '')
      .replace(/[（(]\s*(?:(?:前传|前傳|番外篇?|外传|外傳|后传|後傳|后记|後記|尾声|尾聲|续|續|补|補)\s*[-—–:：]?\s*)?第?\s*(?:[0-9０-９.]+|[〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟]{1,8})(?:\s*(?:[-－—–~～至到]+|[、,，])\s*(?:[0-9０-９.]+|[〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟]{1,8}))?\s*[章节節回部集话話]?\s*[上中下前后後]?(?:\s*(?:重写版|重寫版|修改版|修订版|修訂版|精校版|重制版|重製版|加长版|加長版|完整版|未删减版|未刪減版|补|補|续|續))?\s*(?:完[结結]最[终終]章|最[终終]章|完[结結]篇|大?[结結]局|完结|完結|完本|全文完|全集|全|完|终|終)?(?:\s+[^）)]{1,24})?\s*[）)](?:\s*[:：\-—–].*)?$/g, '')
      .replace(/[（(]\s*(?:(?:前传|前傳|番外篇?|外传|外傳|后传|後傳|后记|後記|尾声|尾聲|续|續|补|補)\s*[-—–:：]?\s*)?第?\s*(?:[0-9０-９.]+|[〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟]{1,8})(?:\s*(?:[-－—–~～至到]+|[、,，])\s*(?:[0-9０-９.]+|[〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟]{1,8}))?\s*[章节節回部集话話]?\s*[上中下前后後]?\s*(?:完[结結]最[终終]章|最[终終]章|完[结結]篇|大?[结結]局|完结|完結|完本|全文完|全集|全|完|终|終)?\s*[）)]/g, '')
      .replace(/[（(]\s*\d+\s*-\s*\d+\s*完?\s*[）)]/g, '')
      .replace(/(?:^|\s|(?<=[^\d.]))[0-9０-９.]+\s*[-－—–~～]+\s*[0-9０-９.]+\s*(?:[章节節回部集话話]|完)?/g, ' ')
      .replace(/([\u4e00-\u9fff])\s+([（(])/g, '$1$2')
      .replace(/\s{2,}/g, ' ')
      .replace(/\s*[-—–]?\s*(?:短篇完结|短篇完結|全本\s*\d+\s*[章节回]?(?:含后记|含後記)?)\s*[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]*$/u, '')
      .replace(new RegExp('\\s*(?:(?:前部|后部|後部|续写|續寫|原著)?(?:' + AUTHOR_LABEL_SRC + '|改编者?|改編者?|续写|續寫|润色|潤色)(?:[:：_]|\\s+)|作[:：_]|by\\s*[:：]?\\s+).*$', 'gi'), '')
      .replace(/(?:\s+(?:短篇|中篇|长篇|長篇|原创|原創))+\s*$/g, '')
      .replace(/(?:\s*「\s*[A-Za-z0-9+/&\s]{1,10}\s*」)+\s*$/g, '')
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]+$/u, '')
      .replace(/\s+$/, '');
    let cleaned = baseBook;
    if (bareTailAuthor) {
      const escapedAuthor = bareTailAuthor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      cleaned = cleaned.replace(new RegExp('\\s*' + escapedAuthor + '\\s*$'), '');
    }
    cleaned = cleaned.replace(/\s*(?:[（(]\s*(?:完|全|全集|全本|完结|完結|全本完整版|完整版)\s*[）)]|【\s*(?:完|全|全集|全本|完结|完結)\s*】)\s*/g, ' ').replace(/\s+$/, '');
    if (items.length > 1) {
      cleaned = cleaned.replace(/\s*(?:[（(]\s*)?第\s*[0-9０-９〇零一二三四五六七八九十百千万萬两兩廿卅卌壹贰貳叁參肆伍陆陸柒捌玖拾佰仟]{1,9}\s*[章节節回部集话話](?:\s*[）)])?\s*$/, '');
    }
    book = cleaned.trim() || baseBook.trim() || extractBookCore(title) || title.trim();
  }
  return sanitizeName(book + tag + '作者：' + author) + '.txt';
}

function assertNoSymlinkPath(target, stopAt) {
  let cur = path.resolve(target);
  const stop = stopAt ? path.resolve(stopAt) : null;
  for (;;) {
    try {
      if (fs.lstatSync(cur).isSymbolicLink()) {
        throw new Error('输出路径包含符号链接或目录联接: ' + cur);
      }
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
    if (stop && (process.platform === 'win32' ? cur.toLowerCase() === stop.toLowerCase() : cur === stop)) break;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
}

function resolveSafeOutDir(outputRoot, title) {
  const root = path.resolve(String(outputRoot || ''));
  assertNoSymlinkPath(root, root);
  const out = path.resolve(root, sanitizeName(title));
  const rel = path.relative(root, out);
  if (!rel || rel.startsWith('..' + path.sep) || rel === '..' || path.isAbsolute(rel)) {
    throw new Error('输出路径超出输出根目录');
  }
  assertNoSymlinkPath(out, root);
  return out;
}

function writeText(filePath, text) {
  assertNoSymlinkPath(filePath, path.dirname(filePath));
  if (fs.existsSync(filePath)) {
    return false; // 绝不覆盖
  }
  try { fs.writeFileSync(filePath, '\ufeff' + toCRLF(text), { encoding: 'utf8', flag: 'wx' }); }
  catch (e) { if (e.code === 'EEXIST') return false; throw e; }
  return true;
}

function writeMergedCool18(outDir, mergedName, mergedText, logFn) {
  const payload = '\ufeff' + toCRLF(mergedText);
  const targetPath = path.join(outDir, mergedName);
  assertNoSymlinkPath(targetPath, outDir);
  if (!fs.existsSync(targetPath)) {
    if (writeText(targetPath, mergedText)) logFn('成品: ' + mergedName);
    return;
  }
  try {
    if (fs.readFileSync(targetPath, 'utf8') === payload) return;
  } catch (_) { /* 不可读时按不覆盖规则另存新文件 */ }
  const ext = path.extname(mergedName);
  const stem = mergedName.slice(0, mergedName.length - ext.length);
  for (let idx = 2; idx <= 999; idx++) {
    const altName = stem + ' (' + idx + ')' + ext;
    const altPath = path.join(outDir, altName);
    assertNoSymlinkPath(altPath, outDir);
    if (!fs.existsSync(altPath)) {
      if (writeText(altPath, mergedText)) {
        logFn('成品（已有合集未覆盖，另存为新版本）: ' + altName);
      }
      return;
    }
    try {
      if (fs.readFileSync(altPath, 'utf8') === payload) return;
    } catch (_) { /* continue */ }
  }
}

class Cool18Core {
  constructor(opts = {}) {
    this.outputRoot = opts.outputRoot;
    this.proxy = opts.proxy || '';
    const rawDelay = opts.delayMs === undefined ? 1000 : Number(opts.delayMs);
    this.delayMs = Number.isFinite(rawDelay) ? Math.max(0, rawDelay) : 1000;
    const rawMaxPages = Number(opts.maxPages);
    this.maxPages = Number.isFinite(rawMaxPages) && rawMaxPages >= 1 ? Math.floor(rawMaxPages) : 300;
    const rawMaxRetries = Number(opts.maxRetries);
    this.maxRetries = Number.isFinite(rawMaxRetries) && rawMaxRetries >= 1 ? Math.floor(rawMaxRetries) : 4;
    this.cleanAds = opts.cleanAds !== false;
    this.log = opts.log || (() => {});
    this.fetchPage = opts.fetchPage || fetchPage; // 可注入（离线测试用）
  }

  _nextDelay() {
    // ±20% 抖动，避免固定节奏触发站点限速
    return Math.max(0, Math.round(this.delayMs * (0.8 + Math.random() * 0.4)));
  }

  // 站内搜索: 返回 [{ tid, title }]（支持翻页抓取，默认最多抓取 2 页合并去重，优先返回主帖）
  async search(keyword, { signal, firstOnly = false, maxPages = 2 } = {}) {
    const pages = Number.isFinite(Number(maxPages)) ? Math.max(1, Math.min(5, Math.floor(Number(maxPages)))) : 2;
    const baseUrl = 'https://www.cool18.com/bbs4/index.php?app=forum&act=threadsearch&bbsdr=bbs4' +
      (firstOnly ? '&first=1' : '') + '&keywords=' + encodeURIComponent(keyword);
    const out = [];
    const seen = new Set();
    for (let p = 1; p <= pages; p++) {
      if (signal && signal.aborted) break;
      const url = p === 1 ? baseUrl : baseUrl + '&p=' + p;
      let page;
      try {
        page = await this.fetchPage(url, { proxy: this.proxy, retries: this.maxRetries, signal, log: this.log });
      } catch (e) {
        if (p === 1 || (signal && signal.aborted) || /已取消/.test(e.message)) throw e;
        break;
      }
      const batch = parseSearchResults(page);
      let added = 0;
      for (const item of batch) {
        const key = (item.board || 'bbs4') + ':' + item.tid;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(item);
        added++;
      }
      if (!batch.length || added === 0) break;
      if (p < pages) {
        const nextRe = new RegExp('href\\s*=\\s*["\'][^"\']*\\bp=' + (p + 1) + '(?:[&"\']|$)', 'i');
        if (!nextRe.test(page)) break;
        if (!(await waitNext(Math.min(400, this._nextDelay()), signal))) break;
      }
    }
    return out;
  }

  // 返回 { count, outDir, files, aborted, missing, failed, paywalled }
  async scrape(entries, { deep = false, signal = null, onProgress = () => {} } = {}) {
    const items = [];
    const failed = [];
    const paywalled = [];
    let missing = [];
    if (deep) {
      if (entries.length > 1) {
        this.log('提示: 爬全本模式仅从第 1 个链接出发自动跟随章节链接（共传入 ' + entries.length + ' 条，其余请用“按列表批量”）');
      }
      const seen = new Set();
      const queued = new Set();
      const fetchedChildTrees = new Map();
      const deferredTrees = new Map(); // 种子自带明确书名时暂缓拉取未校验主帖的跟帖树，待确认同书或主帖抓取失败后再回补
      let visitedPages = 0; // 包含重复与失败页，避免去重绕过访问上限
      let rootBook = '';
      let seedExplicitBook = '';
      const INTRO_TITLE_RE = /^\s*(?:[•·\-]\s*)?(?:[\[【《（(][^\]】》）)\n]{1,40}[\]】》）)]\s*)?(?:[（(\[【]\s*)?(?:序章|序言|楔子|引子|前言|人物介绍|设定|简介)(?![\u4e00-\u9fff]{6,})/;
      const boardOf = (u) => {
        const bm = String(u || '').match(/(?:cool18|6park)\.com\/(bbs\d+)\//i);
        return bm ? bm[1].toLowerCase() : 'bbs4';
      };
      const tidKey = (board, tid) => board + ':' + String(tid);
      const urlTidKey = (u) => {
        const m = String(u || '').match(TID_PARAM_RE);
        return m ? tidKey(boardOf(u), m[1]) : '';
      };
      const enqueue = (entry, front = false) => {
        const key = urlTidKey(entry.url);
        if (key && (seen.has(key) || queued.has(key))) return;
        if (key) queued.add(key);
        if (front) queue.unshift(entry);
        else queue.push(entry);
      };
      const queue = [];
      for (const u of entries.slice(0, 1)) {
        enqueue({ url: u, via: '', base: null, offset: 0, span: 1, vol: 0, isSeed: true, source: 'seed' });
      }
      const collectChildLinks = async (thread, currentTid, currentUrl) => {
        const merged = [];
        const added = new Set();
        const board = boardOf(currentUrl);
        const pushUnique = (lk, source) => {
          const tidStr = String(lk.tid);
          const linkBoard = lk.board || board;
          const key = tidKey(linkBoard, tidStr);
          if (!tidStr || added.has(key) || seen.has(key)) return;
          if (source === 'bodyLink' && rootBook) {
            const candidateBook = lk.refBook || extractExplicitBookTitle(lk.text);
            if (candidateBook && !isRelatedBook(rootBook, candidateBook)) {
              this.log('[跳过跨书链接] tid=' + tidStr + ' 《' + candidateBook + '》（与当前书《' + rootBook + '》无关）');
              return;
            }
          }
          added.add(key);
          merged.push(Object.assign({}, lk, { _source: source }));
        };
        for (const lk of thread.links || []) pushUnique(lk, 'bodyLink');
        const treeTid = thread.rootTid || currentTid;
        const treeKey = treeTid ? tidKey(board, treeTid) : '';
        const isRootPost = !!(treeTid && currentTid && String(currentTid) === String(treeTid));
        const deferUntilRootVerified = !!(seedExplicitBook && thread.rootTid && currentTid && !isRootPost && !seen.has(treeKey));
        if (thread.rootTid && currentTid && !isRootPost && !seen.has(treeKey)) {
          const rootUrl = boardBase(board) + thread.rootTid;
          enqueue({ url: rootUrl, via: '', base: null, offset: 0, span: 1, vol: 0, isRootBacktrack: true, source: 'rootBacktrack' }, true);
        }
        if (deferUntilRootVerified && thread.hasChildList && treeKey) {
          if (!deferredTrees.has(treeKey)) {
            deferredTrees.set(treeKey, { board, treeTid, currentTid, currentUrl, thread });
          }
          return merged;
        }
        if (thread.hasChildList && treeKey) {
          let cached = fetchedChildTrees.get(treeKey);
          if (!cached) {
            try {
              const rawTree = await this.fetchPage(boardChildListBase(board) + treeTid, {
                proxy: this.proxy,
                retries: Math.min(2, this.maxRetries),
                signal,
                log: this.log,
                referer: currentUrl,
              });
              cached = { rawTree, filteredByRoot: false, filteredNonRoot: false };
              fetchedChildTrees.set(treeKey, cached);
            } catch (childErr) {
              if ((signal && signal.aborted) || /已取消/.test(childErr.message)) {
                throw childErr;
              }
              this.log('[跟帖续章] 获取失败(tid=' + treeTid + '): ' + childErr.message);
            }
          }
          const needFilter = cached && (isRootPost ? !cached.filteredByRoot : (!cached.filteredByRoot && !cached.filteredNonRoot));
          if (needFilter) {
            const filtered = filterFollowupChapters(cached.rawTree, {
              tid: currentTid,
              rootTid: thread.rootTid,
              title: thread.title,
              author: thread.author,
              uid: thread.uid,
            });
            if (isRootPost) cached.filteredByRoot = true;
            else cached.filteredNonRoot = true;
            if (filtered.links.length) {
              this.log(isRootPost
                ? '[跟帖续章] 按主帖信息筛选出 ' + filtered.links.length + ' 个续更子帖（已过滤 ' + filtered.filteredCount + ' 条普通回复）'
                : '[跟帖续章] 发现 ' + filtered.links.length + ' 个续更子帖（已过滤 ' + filtered.filteredCount + ' 条普通回复）');
            }
            for (const lk of filtered.links) pushUnique(lk, 'childTree');
          }
        }
        return merged;
      };
      while (queue.length && visitedPages < this.maxPages) {
        if (signal && signal.aborted) {
          this.log('[停止] 用户中断');
          break;
        }
        const item = queue.shift();
        const url = item.url;
        const via = item.via || '';
        const curBoard = boardOf(url);
        const tm = url.match(TID_PARAM_RE);
        const curKey = tm ? tidKey(curBoard, tm[1]) : '';
        if (curKey) queued.delete(curKey);
        if (curKey && seen.has(curKey)) {
          continue;
        }
        if (curKey) {
          seen.add(curKey);
        }
        let t;
        visitedPages++;
        try {
          t = extractThread(await this.fetchPage(url, { proxy: this.proxy, retries: this.maxRetries, signal, log: this.log }), {
            cleanAds: this.cleanAds,
            onRemove: (line) => this.log('[清理广告行] ' + line.slice(0, 80)),
          });
        } catch (e) {
          if ((signal && signal.aborted) || /已取消/.test(e.message)) { this.log('[停止] 保存已抓内容'); break; }
          if (e && e.isConfigError) throw e;
          const retry = (item.retry || 0) + 1;
          if (!e.noRetry && retry <= 2) {
            // 单页 fetch 内部已重试过；失败重排队再试两轮，缓解瞬时抽风造成的缺章
            this.log('[重试排队 ' + retry + '/2] ' + url + ': ' + e.message);
            if (curKey) { seen.delete(curKey); }
            enqueue(Object.assign({}, item, { retry }));
            if (!(await waitNext(this._nextDelay(), signal))) {
              this.log('[停止] 用户中断');
              break;
            }
          } else {
            this.log('[失败] ' + url + ': ' + e.message);
            failed.push({ url, error: e.message });
            // 若反查主帖失败（如主帖已被删），仍可兜底拉取暂缓的跟帖树以抢救同书其他续章
            if (item.isRootBacktrack && curKey && deferredTrees.has(curKey)) {
              const def = deferredTrees.get(curKey);
              deferredTrees.delete(curKey);
              try {
                const rawTree = await this.fetchPage(boardChildListBase(def.board) + def.treeTid, {
                  proxy: this.proxy,
                  retries: Math.min(2, this.maxRetries),
                  signal,
                  log: this.log,
                  referer: def.currentUrl,
                });
                const filtered = filterFollowupChapters(rawTree, {
                  tid: def.currentTid,
                  rootTid: def.thread.rootTid,
                  title: def.thread.title,
                  author: def.thread.author,
                  uid: def.thread.uid,
                });
                if (filtered.links.length) {
                  this.log('[跟帖续章] 主帖不可访问，兜底筛选出 ' + filtered.links.length + ' 个同书续更子帖');
                  for (const lk of filtered.links) {
                    enqueue({ url: boardBase(lk.board || def.board) + lk.tid, via: lk.text, base: null, offset: 0, span: 1, vol: 0, source: 'childTree' });
                  }
                }
              } catch (childErr) {
                if ((signal && signal.aborted) || /已取消/.test(childErr.message)) { this.log('[停止] 保存已抓内容'); break; }
              }
            }
          }
          continue;
        }
        // 确定本书权威书名并拦截通过帖内正文链接、跟帖树或借楼回溯主帖爬到的跨书旧文/推荐帖
        const explicitTitle = extractExplicitBookTitle(t.title);
        const candidateBook = explicitTitle || (extractBookCore(t.title).length >= 3 ? extractBookCore(t.title) : '');
        if (item.isSeed) {
          if (explicitTitle) seedExplicitBook = explicitTitle;
          if (candidateBook && !rootBook) {
            rootBook = candidateBook;
          }
        } else if (item.isRootBacktrack) {
          if (curKey) deferredTrees.delete(curKey);
          // 种子帖自带明确括号书名（如借楼回复的独立小说《红楼一梦》）时，无论主帖是否带括号，只要主帖书名与种子书无关均阻断回溯扩散，绝不覆写 rootBook
          const backtrackBook = explicitTitle || candidateBook;
          if (seedExplicitBook && backtrackBook && !isRelatedBook(seedExplicitBook, backtrackBook)) {
            this.log('[跳过跨书主帖] tid=' + (tm ? tm[1] : '') + ' 《' + backtrackBook + '》（与种子书《' + seedExplicitBook + '》无关，已阻断回溯扩散）');
            if (queue.length && !(await waitNext(this._nextDelay(), signal))) {
              this.log('[停止] 用户中断');
              break;
            }
            continue;
          }
          if (candidateBook) {
            rootBook = candidateBook;
          }
        } else if ((item.source === 'bodyLink' || item.source === 'childTree') && rootBook && explicitTitle && !isRelatedBook(rootBook, explicitTitle)) {
          this.log('[跳过跨书帖] tid=' + (tm ? tm[1] : '') + ' 《' + explicitTitle + '》（与当前书《' + rootBook + '》无关，已阻断继续扩散）');
          if (queue.length && !(await waitNext(this._nextDelay(), signal))) {
            this.log('[停止] 用户中断');
            break;
          }
          continue;
        }
        if (t.paywalled) {
          const lockedEmpty = isPaywallLockedOnly(t.body);
          if (lockedEmpty) {
            const trimmedBody = String(t.body || '').trim();
            t.body = trimmedBody
              ? (trimmedBody + '\n\n（本帖需站内赠送金豆解锁，当前未获取到公开正文）')
              : '（本帖需站内赠送金豆解锁，当前未获取到公开正文）';
          }
          paywalled.push({ tid: tm ? Number(tm[1]) : 0, title: t.title, url, locked: lockedEmpty });
          this.log(lockedEmpty
            ? '⚠ [金豆锁定] ' + t.title + '（本帖需站内赠送金豆解锁，当前未获取到公开正文）'
            : '⚠ [金豆试读] ' + t.title + '（本帖需站内赠送金豆解锁，仅抓取到试读部分）');
        }
        let allLinks;
        try {
          allLinks = await collectChildLinks(t, tm ? Number(tm[1]) : 0, url);
        } catch (e) {
          if ((signal && signal.aborted) || /已取消/.test(e.message)) { this.log('[停止] 保存已抓内容'); break; }
          allLinks = (t.links || []).map((lk) => Object.assign({}, lk, { _source: 'bodyLink' }));
        }
        // 排序键 v5: [卷号, 章号, 部序, tid, 章号结束] —— 卷 > 章 > 部序（上/中/下）三级排序
        let key = chapterKey(t.title, tm ? Number(tm[1]) : 0);
        if (key[0] >= 1e9 && via) {
          const k2 = chapterKey(via, tm ? Number(tm[1]) : 0);
          if (k2[0] < 1e9) {
            key = k2;
          }
        }
        // 卷上下文: 标题带卷号的帖子更新当前卷; 不带卷号的帖子继承当前卷（前传/番外虚拟卷不参与正文去重且不传染子链接）
        let vol = key[0];
        const isSpecialVol = vol === PREQUEL_VOL || vol === EXTRA_VOL;
        if (vol === 0 && item.vol > 0 && item.vol < EXTRA_VOL) vol = item.vol;
        const chapStart = key[1];
        const part = key[2];
        const chapEnd = key[4] || key[1];
        // 允许 0 起始章区间（如 (0-20完结) 或 1.0-1.5），同时排除无章号的纯卷帖（chapStart===0 && chapEnd===0）和卷尾外传（chapStart>=1e8）
        const numbered = !isSpecialVol && vol >= 0 && vol < EXTRA_VOL && Number.isInteger(chapStart) && chapStart < 1e8 && (chapStart > 0 || (chapStart === 0 && chapEnd > 0));
        // 每帖只认领起始章（防止索引帖(1-70完)把后续单章帖当成重复吞掉）; 同章同部序保留更长版本
        // （同章的 上/中/下 分帖部序不同, 是不同内容, 不互斥）
        let cover = null;
        if (numbered) {
          cover = { vol, a: chapStart, b: chapStart, part };
          const prev = items.find((it) => it.cover && it.cover.vol === vol && it.cover.a === chapStart && (it.cover.part || 0) === part);
          if (prev) {
            if (t.body.length > prev.t.body.length) {
              this.log('[替换] 第 ' + vol + ':' + chapStart + ' 章发现更完整版本（' + prev.t.body.length + ' → ' + t.body.length + ' 字），已替换');
              prev.t = t;
              prev.url = url;
              prev.key = [vol, chapStart, part, tm ? Number(tm[1]) : 0, chapEnd];
            } else {
              this.log('[跳过] 第 ' + vol + ':' + chapStart + ' 章的重复帖: ' + t.title.slice(0, 30));
            }
            prev.childCount = Math.max(prev.childCount || 0, allLinks.length);
            const dupSpan = 1 / (allLinks.length + 1);
            allLinks.forEach((link, index) => {
              const linkBoard = link.board || curBoard;
              enqueue({ url: boardBase(linkBoard) + link.tid, via: link.text, base: chapEnd, offset: dupSpan * (index + 1), span: dupSpan, vol, source: link._source || 'bodyLink' });
            });
            onProgress('[' + items.length + '] ' + t.title + '（重复/替换）');
            if (queue.length && !(await waitNext(this._nextDelay(), signal))) break;
            continue;
          }
        }
        // 无编号帖:
        //   - 仅带卷号不带章号（如 第一卷 楔子）或纯分部（如 （上）/（中）/（下）/（引子））排在对应卷首(0)按部序排；
        //   - 显式卷尾外传（如 第一卷（外传 下））保留 chapStart=1e8 排该卷尾；
        //   - 前传（PREQUEL_VOL）排全书最前、番外/外传/后记/结局（EXTRA_VOL）排全书正文之后，不与正文卷章撞车；
        //   - 无编号真正主帖（seed 或 rootBacktrack）归入第 0 卷起始(0)，防止被跟帖树子帖（[0, 1e8]）反超甩到末尾；
        //   - 跟帖树无编号续更（番外篇/后记/序章）按语义排卷首(-1)或卷尾(1e8)，避免腰斩后续续更章节；
        //   - 帖内正文无编号链接仍继承父帖卷号与槽宽分数键
        const curTidNum = tm ? Number(tm[1]) : 0;
        const isTrueRootPost = !!(item.isRootBacktrack || (item.isSeed && (!t.rootTid || String(t.rootTid) === String(curTidNum))));
        const hasStandaloneVolOrder = vol >= 0 && vol < EXTRA_VOL && chapStart === 0 && (vol > 0 || part > 0 || key[0] === 0);
        const isEndingTitle = isSpecialVol && vol === EXTRA_VOL && chapStart === 0 &&
          /(?:(?:BE|HE|GE|TE|NE|真|假|双|完美|隐藏|隱藏|大)?[结結]局|完[结結]篇|[终終]章|最[终終]章)/i.test(String(t.title || '').replace(/【[^】\n]{1,60}】/g, ' ').replace(/《[^》\n]{1,60}》/g, ' ')) &&
          !/(?:番外|外传|外傳|后传|後傳|IF[篇线線]?|后记|後記|尾声|尾聲)/i.test(String(t.title || '').replace(/【[^】\n]{1,60}】/g, ' ').replace(/《[^》\n]{1,60}》/g, ' '));
        let sortChap = numbered
          ? chapStart
          : (isSpecialVol
            ? (chapStart > 0 ? chapStart : (vol === EXTRA_VOL ? (isEndingTitle ? -1 : 1e8) : 0))
            : (vol > 0 && vol < EXTRA_VOL && chapStart === 1e8
              ? 1e8
              : (hasStandaloneVolOrder ? 0 : 1e9)));
        let itemVol = vol;
        if (!numbered && !isSpecialVol && sortChap === 1e9) {
          if (isTrueRootPost) {
            itemVol = 0;
            sortChap = 0;
          } else if (item.source === 'childTree') {
            if (INTRO_TITLE_RE.test(t.title)) {
              itemVol = item.vol >= 0 && item.vol < EXTRA_VOL ? item.vol : 0;
              sortChap = -1;
            } else {
              // 若父主帖位于 EXTRA_VOL（如独立番外主帖），其无编号跟帖保留在 EXTRA_VOL 末尾，避免落回 vol=0 反超主帖抢占目录与书名
              itemVol = item.vol === EXTRA_VOL ? EXTRA_VOL : (item.vol >= 0 && item.vol < EXTRA_VOL ? item.vol : 0);
              sortChap = 1e8;
            }
          } else if (item.base !== null && item.base !== undefined) {
            sortChap = item.base + (item.offset || 0);
            itemVol = item.vol >= 0 && item.vol < EXTRA_VOL ? item.vol : 0;
          }
        }
        items.push({
          key: [itemVol, sortChap, part, curTidNum, chapEnd],
          cover, t, url, childCount: allLinks.length,
        });
        onProgress('[' + items.length + '] ' + t.title + '（正文 ' + t.body.length + ' 字，帖内/跟帖链接 ' + allLinks.length + ' 条）');
        this.log('[' + items.length + '] ' + t.title + '  (正文 ' + t.body.length + ' 字, 帖内/跟帖链接 ' + allLinks.length + ' 条)');
        // 子链接继承位置: 父帖卷号 + 排序位置 + 按当前槽宽均分偏移，保证任意层深恒小于下一章
        const linkCount = allLinks.length;
        const parentSpan = numbered ? 1 : (item.span || 1);
        const childSpan = parentSpan / (linkCount + 1);
        const childBase = numbered ? chapEnd : (!isSpecialVol && item.base !== null && item.base !== undefined ? sortChap : null);
        const childVol = numbered
          ? vol
          : (vol === EXTRA_VOL
            ? EXTRA_VOL
            : (isSpecialVol ? (item.vol >= 0 && item.vol < EXTRA_VOL ? item.vol : 0) : itemVol));
        for (let li = 0; li < linkCount; li++) {
          const lk = allLinks[li];
          const linkBoard = lk.board || curBoard;
          enqueue({
            url: boardBase(linkBoard) + lk.tid,
            via: lk.text,
            base: childBase,
            offset: childSpan * (li + 1),
            span: childSpan,
            vol: childVol,
            source: lk._source || 'bodyLink',
          });
        }
        if (queue.length && !(signal && signal.aborted)) {
          if (!(await waitNext(this._nextDelay(), signal))) {
            this.log('[停止] 用户中断');
            break;
          }
        }
      }
      if (visitedPages >= this.maxPages && queue.some((q) => { const k = urlTidKey(q.url); return !k || !seen.has(k); })) {
        this.log('已达到帖子访问上限 ' + this.maxPages);
      }
      if (items.length > 1) {
        const validItems = items.filter((it) => !(LIKE_REWARD_RE.test(String(it && it.t && it.t.title || '')) && !String(it && it.t && it.t.body || '').trim()));
        if (validItems.length > 0 && validItems.length < items.length) {
          for (const it of items) {
            if (!validItems.includes(it)) this.log('[跳过系统通知帖] ' + String(it.t && it.t.title || ''));
          }
          items.length = 0;
          items.push(...validItems);
        }
      }
      items.sort((a, b) =>
        (a.key[0] - b.key[0]) || (a.key[1] - b.key[1]) || (a.key[2] - b.key[2]) || (a.key[3] - b.key[3]) || (a.key[4] - b.key[4]));
      // 缺章检测: 按卷检查章号覆盖, 卷与章的缺口都大声报告
      missing = findGaps(items);
      if (missing.length) {
        this.log('⚠ 缺章检测: ' + missing.join('；') + ' —— 可能是源帖之间没有互相链接该章、或当时抓取失败。重跑一次抓取可尝试补齐（已抓章节会跳过）。');
      }
    } else {
      const total = entries.length;
      for (let i = 0; i < total; i++) {
        if (signal && signal.aborted) {
          this.log('[停止] 用户中断');
          break;
        }
        const url = entries[i];
        let t;
        try {
          t = extractThread(await this.fetchPage(url, { proxy: this.proxy, retries: this.maxRetries, signal, log: this.log }), {
            cleanAds: this.cleanAds,
            onRemove: (line) => this.log('[清理广告行] ' + line.slice(0, 80)),
          });
        } catch (e) {
          if ((signal && signal.aborted) || /已取消/.test(e.message)) { this.log('[停止] 保存已抓内容'); break; }
          if (e && e.isConfigError) throw e;
          failed.push({ url, error: e.message });
          const tmFail = String(url || '').match(TID_PARAM_RE);
          this.log('[' + (i + 1) + '/' + total + '] 失败跳过: tid=' + (tmFail ? tmFail[1] : url) + ' (' + e.message + ')');
          continue;
        }
        if (t.paywalled) {
          const tmPw = String(url || '').match(TID_PARAM_RE);
          const lockedEmpty = isPaywallLockedOnly(t.body);
          if (lockedEmpty) {
            const trimmedBody = String(t.body || '').trim();
            t.body = trimmedBody
              ? (trimmedBody + '\n\n（本帖需站内赠送金豆解锁，当前未获取到公开正文）')
              : '（本帖需站内赠送金豆解锁，当前未获取到公开正文）';
          }
          paywalled.push({ tid: tmPw ? Number(tmPw[1]) : 0, title: t.title, url, locked: lockedEmpty });
          this.log(lockedEmpty
            ? '⚠ [金豆锁定] ' + t.title + '（本帖需站内赠送金豆解锁，当前未获取到公开正文）'
            : '⚠ [金豆试读] ' + t.title + '（本帖需站内赠送金豆解锁，仅抓取到试读部分）');
        }
        items.push({ key: [0, i + 1, 0, i + 1, i + 1], t, url });
        onProgress('[' + (i + 1) + '/' + total + '] ' + t.title + '（正文 ' + t.body.length + ' 字）');
        this.log('[' + (i + 1) + '/' + total + '] ' + t.title + '  (正文 ' + t.body.length + ' 字)');
        if (i < total - 1 && !(signal && signal.aborted)) {
          if (!(await waitNext(this._nextDelay(), signal))) {
            this.log('[停止] 用户中断');
            break;
          }
        }
      }
    }

    if (!items.length) {
      throw new Error(signal && signal.aborted ? '已取消' : '没有抓到任何帖子');
    }

    const dirSeedItem = items.find((it) => it && it.key && it.key[0] >= 0 && it.key[0] < EXTRA_VOL) || items[0];
    const out = resolveSafeOutDir(this.outputRoot, dirSeedItem.t.title);
    fs.mkdirSync(out, { recursive: true });
    const merged = [];
    const files = [];
    let aborted = !!(signal && signal.aborted);
    items.forEach((it, idx) => {
      it.pos = idx + 1; // 文件名按成品阅读顺序编号
    });
    const padWidth = Math.max(3, String(items.length).length);
    for (const it of items) {
      // 文件名按排序后的位置编号（即成品阅读顺序）
      const fname = String(it.pos).padStart(padWidth, '0') + '_' + sanitizeName(it.t.title) + '.txt';
      const p = path.join(out, fname);
      if (writeText(p, threadHead(it.t, it.url) + it.t.body + '\n')) {
        this.log('  -> ' + fname);
      }
      files.push(fname);
      merged.push('='.repeat(20) + ' ' + it.t.title + (it.t.date ? ' (' + it.t.date + ') ' : ' ') + '='.repeat(20) + '\n\n' + it.t.body);
    }
    if (items.length > 1) {
      const mergedName = buildMergedName(items);
      writeMergedCool18(out, mergedName, merged.join('\n\n') + '\n', (m) => this.log(m));
    }
    this.log('完成: 共 ' + items.length + ' 帖 -> ' + out + (aborted ? '（已中断，仅保存已抓部分）' : ''));
    return { count: items.length, outDir: out, files, aborted, missing, failed, paywalled };
  }
}

// 缺章检测: 所有帖子章号范围 [min..max] 中未被覆盖的编号
// 缺章检测（按卷）: 每卷检查章号覆盖, 卷之间的缺口单独报告
function findGaps(items) {
  const RANGE_LIMIT = 10000; // 章号范围护栏：兼容超长网文（如 2000+ 章），仍拦截“第99999999章”无界循环
  const volStarts = new Map();
  for (const it of items) {
    if (!it.cover || !Number.isInteger(it.key[1]) || it.cover.vol < 0 || it.cover.vol >= EXTRA_VOL) continue;
    const vol = it.cover.vol;
    if (!volStarts.has(vol)) volStarts.set(vol, []);
    volStarts.get(vol).push(it.key[1]);
  }
  const vols = new Map();
  const spannedVols = new Set(); // 跨卷小数点合集帖（如 1.1-3.79）覆盖的中间卷/尾卷，不误报整卷缺失
  let minVol = Infinity;
  let maxVol = -Infinity;
  for (const it of items) {
    if (!it.cover || !Number.isInteger(it.key[1]) || it.cover.vol < 0 || it.cover.vol >= EXTRA_VOL) {
      continue; // 无编号帖（分数键）与前传/番外虚拟卷不参与正文缺章覆盖
    }
    const vol = it.cover.vol;
    if (it.t && it.t.title) {
      const tFold = foldFW(it.t.title).replace(/(\d)．(\d)/g, '$1.$2');
      const dm3 = tFold.match(/(?:^|[^\d.])(\d{1,2})\.(\d{1,3})\.(\d{1,4})\s*[-~～]+\s*(\d{1,2})\.(\d{1,3})\.(\d{1,4})(?![\d.])/);
      const dm2 = !dm3 ? tFold.match(/(?:^|[^\d.])(\d{1,3})\.(\d{1,4})\s*[-~～]+\s*(\d{1,3})\.(\d{1,4})(?![\d.])/) : null;
      let sv = 0;
      let ev = 0;
      if (dm3) {
        sv = Number(dm3[1]) * 100 + Number(dm3[2]);
        ev = Number(dm3[4]) * 100 + Number(dm3[5]);
      } else if (dm2) {
        sv = Number(dm2[1]);
        ev = Number(dm2[3]);
      }
      if (ev > sv && ev - sv <= 50) {
        for (let mv = sv + 1; mv <= ev; mv++) spannedVols.add(mv);
      }
    }
    const a = it.key[1];
    let b = it.key[4] || it.key[1];
    // 跨卷小数点区间（如 1.10-2.5 产生 a=10, b=5）在本卷至少覆盖起始章 a，防止 b < a 导致漏计起始章
    if (b < a) b = a;
    // 若该帖为目录索引帖或含多章的主帖（标题标示区间且含多条帖内/跟帖链接，且同卷存在落在该区间内的分章帖）：
    // 先将 b 收缩为 a 避免纯目录帖掩盖缺章，再补充正文中真实存在的章号（< 首个子帖起始章）避免多章主帖误报缺章
    const branchLinks = Math.max(it.t && Array.isArray(it.t.links) ? it.t.links.length : 0, it.childCount || 0);
    let bodyCovered = null;
    if (b > a && branchLinks >= 2) {
      const starts = volStarts.get(vol) || [];
      const childStarts = starts.filter((s) => s > a && s <= b);
      if (childStarts.length) {
        const firstChildStart = Math.min(...childStarts);
        b = a;
        if (it.t && typeof it.t.body === 'string' && it.t.body) {
          const bodyLines = it.t.body.split(/\r?\n/);
          const found = new Set();
          for (const entry of chapters.chapterEntries(bodyLines)) {
            const n = chapters.chapterNumber(entry.title);
            if (n !== null && Number.isInteger(n) && n > a && n < firstChildStart) {
              found.add(n);
            }
          }
          // 兼容 cool18 搬运主帖常见分节形态：同书显式段头【书名】（1-2）及正文内独立数字/冒号章号行（1 / 2 / 02：标题 / 04）
          const postBook = extractExplicitBookTitle(it.t.title) || extractBookCore(it.t.title);
          let charsSoFar = 0;
          let maxNumericMarker = 0;
          const seenLooseNums = new Set();
          for (let li = 0; li < bodyLines.length; li++) {
            const rawLine = bodyLines[li].trim();
            if (!rawLine) continue;
            if (rawLine.length <= 60) {
              const lineBook = extractExplicitBookTitle(rawLine);
              if (lineBook && postBook && isRelatedBook(postBook, lineBook)) {
                const lk = chapterKey(rawLine, 0);
                if (lk[0] >= 0 && lk[0] < EXTRA_VOL && lk[1] >= a && lk[1] < firstChildStart) {
                  const hi = Math.min(firstChildStart - 1, lk[4] || lk[1]);
                  for (let n = Math.max(a + 1, lk[1]); n <= hi; n++) found.add(n);
                }
              }
              if (charsSoFar >= 200) {
                const pureOrSep = rawLine.match(/^(?:[（(\[【]\s*)?0*(\d{1,3})(?:\s*[）)\]】]|\s*[:：.、]\s*\S[^\n。；]{0,36})?$/);
                if (pureOrSep) {
                  const n = Number(pureOrSep[1]);
                  if (n > a && n < firstChildStart) {
                    found.add(n);
                    if (n > maxNumericMarker) maxNumericMarker = n;
                  } else if (n === a) {
                    seenLooseNums.add(n);
                  }
                } else if (charsSoFar >= 500 && rawLine.length <= 36 && !/[。；]/.test(rawLine)) {
                  const tightNum = rawLine.match(/^0*(\d{1,2})[\u4e00-\u9fff]/);
                  if (tightNum) {
                    const n = Number(tightNum[1]);
                    if (n > a && n < firstChildStart && (seenLooseNums.has(n - 1) || found.has(n - 1))) {
                      found.add(n);
                      if (n > maxNumericMarker) maxNumericMarker = n;
                    }
                  }
                }
              } else {
                const headStartNum = rawLine.match(/^0*(\d{1,2})(?:$|[\s:：.、\u4e00-\u9fff])/);
                if (headStartNum && Number(headStartNum[1]) === a) seenLooseNums.add(a);
              }
            }
            charsSoFar += rawLine.length;
          }
          // 正文里出现连续推进的章号（例如 01 → 02 → 04，第 3 章作者漏写标题行）时，连续覆盖 [a+1 .. maxNumericMarker]
          if (maxNumericMarker > a && maxNumericMarker < firstChildStart) {
            for (let n = a + 1; n <= maxNumericMarker; n++) found.add(n);
          }
          if (found.size) bodyCovered = [...found];
        }
      }
    }
    if (!vols.has(vol)) {
      vols.set(vol, { covered: new Set(), min: Infinity, max: -Infinity, abnormal: false });
    }
    const v = vols.get(vol);
    if (b - a > RANGE_LIMIT || a < 0 || b > 1e6) {
      v.abnormal = true; // 异常范围不参与覆盖统计，报告时跳过该卷
    } else {
      for (let n = a; n <= b; n++) {
        v.covered.add(n);
      }
      if (bodyCovered) {
        for (const n of bodyCovered) {
          v.covered.add(n);
          if (n > v.max) v.max = n;
        }
      }
    }
    v.min = Math.min(v.min, a);
    v.max = Math.max(v.max, b);
    minVol = Math.min(minVol, vol);
    maxVol = Math.max(maxVol, vol);
  }
  if (minVol === Infinity) {
    return [];
  }
  const out = [];
  if (maxVol - minVol > 1000) {
    return ['卷号范围异常（' + minVol + '-' + maxVol + '），跳过缺章检查'];
  }
  for (let v = minVol; v <= maxVol; v++) {
    if (!vols.has(v)) {
      if (v === 1 && vols.has(0)) continue; // vol=0 代表未标卷号的默认第 1 卷正文，不误报第 1 卷缺失
      if (spannedVols.has(v)) continue; // 跨卷小数点合集帖已涵盖该中间卷
      out.push('第 ' + v + ' 卷整卷缺失');
      continue;
    }
    const info = vols.get(v);
    if (info.abnormal || info.max - info.min > RANGE_LIMIT) {
      out.push('第 ' + v + ' 卷章号范围异常（' + info.min + '-' + info.max + '），跳过缺章检查');
      continue;
    }
    const missing = [];
    for (let n = info.min; n <= info.max; n++) {
      if (!info.covered.has(n)) {
        missing.push(n);
      }
    }
    if (missing.length) {
      out.push('第 ' + v + ' 卷缺 ' + missing.join('、') + ' 章');
    }
  }
  return out;
}

module.exports = { Cool18Core, buildMergedName, findGaps };
