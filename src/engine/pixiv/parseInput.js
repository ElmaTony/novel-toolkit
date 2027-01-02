'use strict';

// 把用户输入（单个字符串，可含多行/多链接/混合内容）解析为目标列表
// 目标形态: { type: 'novel' | 'series' | 'user', id: '数字串' }
// 兼容: /novel/{id}、/novel/show.php?id=、/novel/series/{id}、/users/{id}(/novels)、member.php?id=、单行纯数字 ID

const FW_DIGIT_MAP = { '０': '0', '１': '1', '２': '2', '３': '3', '４': '4', '５': '5', '６': '6', '７': '7', '８': '8', '９': '9' };
const foldFwDigits = (s) => String(s || '').replace(/[０-９]/g, (c) => FW_DIGIT_MAP[c]);
const LINK_RE = /(?<![a-zA-Z0-9_-])(?:novel\/series\/(\d+)|novel\/show\.php\?(?:[^?#\s"'<>]*?&)?id=(\d+)|novel\/(\d+)|(?:users|member)\.php\?(?:[^?#\s"'<>]*?&)?id=(\d+)|users\/(\d+))|(?:pixiv\.net\/(?:[a-z]{2}\/)?|(?<=^|\s)\/)n\/(\d+)(?![a-zA-Z0-9_-])|(?:pixiv\.net\/(?:[a-z]{2}\/)?|(?<=^|\s)\/)u\/(\d+)(?![a-zA-Z0-9_-])/gi;
const FULL_URL_RE = /https?:\/\/[^\s"'<>，。；、)）\]】]+/gi;

function filterPixivUrls(line) {
  return line.replace(FULL_URL_RE, (rawUrl) => {
    try {
      const host = new URL(rawUrl).hostname.toLowerCase();
      return /(?:^|\.)pixiv\.net$/.test(host) ? rawUrl : ' ';
    } catch (_) {
      return /pixiv\.net/i.test(rawUrl) ? rawUrl : ' ';
    }
  });
}

function parseInput(text) {
  const s = String(text || '');
  const targets = [];
  const seen = new Set();
  const push = (type, id) => {
    if (!id || !/^\d+$/.test(id)) return;
    const key = type + ':' + id;
    if (seen.has(key)) return;
    seen.add(key);
    targets.push({ type, id });
  };

  for (const rawLine of s.split(/\r?\n/)) {
    const line = foldFwDigits(rawLine.trim());
    if (!line || line.startsWith('#')) continue;
    const scanLine = filterPixivUrls(line);
    let matchedLink = false;
    for (const m of scanLine.matchAll(LINK_RE)) {
      matchedLink = true;
      if (m[1]) push('series', m[1]);
      else if (m[2] || m[3] || m[6]) push('novel', m[2] || m[3] || m[6]);
      else if (m[4] || m[5] || m[7]) push('user', m[4] || m[5] || m[7]);
    }
    if (!matchedLink && /^\d+(?:[\s,，、;；]+\d+)*$/.test(line)) {
      for (const id of line.split(/[\s,，、;；]+/)) {
        if (id) push('novel', id);
      }
    }
  }
  return targets;
}

module.exports = { parseInput };
