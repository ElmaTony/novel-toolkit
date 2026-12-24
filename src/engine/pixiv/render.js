'use strict';

// Pixiv 小说正文标记还原
// 目标：纯 txt 可读、章节行能被小说工具箱的章节正则识别、未知标记不静默丢失

function renderContent(raw, opts = {}) {
  const pageSeparator = opts.pageSeparator || '';
  const rubyKeep = !!opts.rubyKeep;
  const unknown = [];
  let text = String(raw || '').replace(/\r\n?/g, '\n');

  // 顺序：先处理双方括号与带标签内容的，最后处理结构类，避免嵌套干扰（> 分隔符先于 : 分隔符，避免 URL 里的 https: 被当成标签分隔）
  const embeddedImages = (opts && opts.embeddedImages && typeof opts.embeddedImages === 'object') ? opts.embeddedImages : null;
  text = text.replace(/\[\[jumpuri:([^\[\]>]+?)\s*>\s*([^\[\]\s]+)\s*\]\]/g, (m, label, url) => `${label.trim()}（${url.trim()}）`);
  text = text.replace(/\[\[jumpuri:([^\[\]:]+):([^\[\]]+)\]\]/g, (m, label, url) => `${label.trim()}（${url.trim()}）`);
  text = text.replace(/\[jumpuri:([^\[\]>]+?)\s*>\s*([^\[\]\s]+)\s*\]/g, (m, label, url) => `${label.trim()}（${url.trim()}）`);
  text = text.replace(/\[jumpuri:([^\[\]:]+):([^\[\]]+)\]/g, (m, label, url) => `${label.trim()}（${url.trim()}）`);
  text = text.replace(/\[pixivimage:(\d+)(?:-(\d+))?\]/g, (m, id, page) => `［插图］https://www.pixiv.net/artworks/${id}${page ? '（P' + page + '）' : ''}`);
  text = text.replace(/\[uploadedimage:(\d+)(?:-\d+)?\]/g, (m, id) => {
    const entry = embeddedImages && embeddedImages[id];
    const url = entry && entry.urls && (entry.urls.original || entry.urls['1200x1200'] || entry.urls['480mw'] || entry.urls.medium || entry.urls['240mw']);
    return url ? `［内嵌插图］${url}` : '［内嵌插图］';
  });
  text = text.replace(/\[\[rb:([^>\[\]]+)>([^\[\]]+)\]\]/g, (m, base, ruby) => (rubyKeep ? `${base.trim()}（${ruby.trim()}）` : base.trim()));
  text = text.replace(/\[rb:([^>\[\]]+)>([^\[\]]+)\]/g, (m, base, ruby) => (rubyKeep ? `${base.trim()}（${ruby.trim()}）` : base.trim()));
  text = text.replace(/\[\[emphasismark:([^>\[\]\n]+?)>([^\[\]\n]+?)\]\]/g, (m, base) => base.trim());
  text = text.replace(/\[emphasismark:([^>\[\]\n]+?)>([^\[\]\n]+?)\]/g, (m, base) => base.trim());
  for (let pass = 0; pass < 5; pass++) {
    const next = text.replace(/\[(?:b|i):([^\[\]\n]+)\]/gi, '$1');
    if (next === text) break;
    text = next;
  }
  text = text.replace(/\[chapter:((?:[^\[\]\n]|\[[^\[\]\n]*\])*)\]/g, (m, t) => t);
  text = text.replace(/\[jump:(\d+)\]/g, (m, page) => `[→第${page}页]`);
  text = text.replace(/\n*\[newpage\]\n*/gi, () => (pageSeparator ? `\n\n${pageSeparator}\n\n` : '\n\n'));

  // 未知标记：ASCII 词（含单字母）+ 冒号 → 原样保留并上报（豁免常见 URI 协议，防误报链接）
  const seen = new Set();
  const URI_SCHEMES = new Set(['http', 'https', 'ftp', 'mailto']);
  text = text.replace(/\[([a-zA-Z][a-zA-Z0-9_]{0,24}):[^\[\]\n]{0,160}\]/g, (m, tag) => {
    if (URI_SCHEMES.has(String(tag || '').toLowerCase())) return m;
    if (!seen.has(m)) { seen.add(m); unknown.push(m); }
    return m;
  });

  return { text, unknown };
}

module.exports = { renderContent };
