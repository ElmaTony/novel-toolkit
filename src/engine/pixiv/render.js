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
  const formatJumpUri = (label, url) => {
    const l = String(label || '').trim();
    const u = String(url || '').trim();
    if (!u) return l;
    if (!l || l === u || l.endsWith(u)) return l || u;
    return `${l}（${u}）`;
  };
  text = text.replace(/\[\[jumpuri:([^\[\]>＞]+?)\s*[>＞]\s*([^\[\]\s]+)\s*\]\]/gi, (m, label, url) => formatJumpUri(label, url));
  text = text.replace(/\[\[jumpuri:([^\n>＞]+?)\s*[>＞]\s*(https?:\/\/[^\[\]\s]+)\s*\]\]/gi, (m, label, url) => formatJumpUri(label.replace(/\]+$/, ''), url));
  text = text.replace(/\[\[jumpuri:([^\[\]>＞\n]+?)\s*[>＞]\s*(https?:\/\/[^\[\]\s]+)\s*\]/gi, (m, label, url) => formatJumpUri(label, url));
  text = text.replace(/\[\[jumpuri:([^\[\]:>＞]+):([^\[\]>＞]+)\]\]/gi, (m, label, url) => formatJumpUri(label, url));
  text = text.replace(/\[jumpuri:([^\[\]>＞]+?)\s*[>＞]\s*([^\[\]\s]+)\s*\]/gi, (m, label, url) => formatJumpUri(label, url));
  text = text.replace(/\[jumpuri:([^\n>＞]+?)\s*[>＞]\s*(https?:\/\/[^\[\]\s]+)\s*\]/gi, (m, label, url) => formatJumpUri(label.replace(/\]+$/, ''), url));
  text = text.replace(/\[jumpuri:([^\[\]:>＞]+):([^\[\]>＞]+)\]/gi, (m, label, url) => formatJumpUri(label, url));
  text = text.replace(/\[pixivimage:\s*(\d+)(?:-(\d+))?\](?:[ \t]+(?=\[(?:pixivimage|uploadedimage):))?(?=([^\r\n\s]?))/gi, (m, id, page, after) => `［插图］https://www.pixiv.net/artworks/${id}${page ? '（P' + page + '）' : ''}${after ? '\n' : ''}`);
  text = text.replace(/\[uploadedimage:\s*(\d+(?:-\d+)?)\](?:[ \t]+(?=\[(?:pixivimage|uploadedimage):))?(?=([^\r\n\s]?))/gi, (m, rawId, after) => {
    const baseId = rawId.split('-')[0];
    const entry = embeddedImages && (embeddedImages[rawId] || embeddedImages[baseId]);
    const urls = entry && entry.urls && typeof entry.urls === 'object' ? entry.urls : null;
    const url = urls && (
      urls.original ||
      urls['1200x1200'] ||
      urls['480mw'] ||
      urls.medium ||
      urls['240mw'] ||
      Object.values(urls).find((u) => typeof u === 'string' && /^https?:\/\//i.test(u))
    );
    return url ? `［内嵌插图］${url}${after ? '\n' : ''}` : '［内嵌插图］';
  });
  // 循环剥离 [b:]/[i:] 与 [chapter:]，兼容双向嵌套（[chapter:[b:标题]] 与 [b:[chapter:标题]]）、空标签及单层普通方括号
  const INLINE_BI_RE = /\[(?:b|i):((?:[^\[\]\n]|\[(?![a-zA-Z][a-zA-Z0-9_]*:)[^\[\]\n]*\])*)\]/gi;
  const CHAPTER_TAG_RE = /\[chapter:((?:[^\[\]\n]|\[(?![a-zA-Z][a-zA-Z0-9_]*:)[^\[\]\n]*\])*)\]/gi;
  text = text.replace(INLINE_BI_RE, '$1').replace(CHAPTER_TAG_RE, '$1');
  const formatRuby = (base, ruby) => {
    const b = String(base || '').trim();
    const r = String(ruby || '').trim();
    return rubyKeep && r ? `${b}（${r}）` : b;
  };
  const applyRubyAndEmphasis = (s) => s
    .replace(/\[\[rb:([^>＞\[\]]+)[>＞]([^\[\]]*)\]\]/gi, (m, base, ruby) => formatRuby(base, ruby))
    .replace(/\[\[rb:([^>＞\[\]\n]+?)[>＞]([^\[\]\n]+?)\]/gi, (m, base, ruby) => formatRuby(base, ruby))
    .replace(/\[rb:([^>＞\[\]]+)[>＞]([^\[\]]*)\]/gi, (m, base, ruby) => formatRuby(base, ruby))
    .replace(/\[\[emphasismark:([^>＞\[\]\n]+?)[>＞]([^\[\]\n]+?)\]\]/gi, (m, base) => base.trim())
    .replace(/\[\[emphasismark:([^>＞\[\]\n]+?)[>＞]([^\[\]\n]+?)\]/gi, (m, base) => base.trim())
    .replace(/\[emphasismark:([^>＞\[\]\n]+?)[>＞]([^\[\]\n]+?)\]/gi, (m, base) => base.trim())
    // 兼容作者将 emphasismark 跨多行包裹（或内嵌跨行 [b:]/[i:]）的写法，限制不跨 [newpage] 且长度 ≤ 2000
    .replace(/\[\[emphasismark:((?:(?!\[newpage\])[^>＞\[\]]){1,2000}?)[>＞]([^\[\]\n]{1,40}?)\]\]/gi, (m, base) => base.trim())
    .replace(/\[\[emphasismark:((?:(?!\[newpage\])[^>＞\[\]]){1,2000}?)[>＞]([^\[\]\n]{1,40}?)\]/gi, (m, base) => base.trim())
    .replace(/\[emphasismark:((?:(?!\[newpage\])[^>＞\[\]]){1,2000}?)[>＞]([^\[\]\n]{1,40}?)\]/gi, (m, base) => base.trim());
  text = applyRubyAndEmphasis(text);
  for (let pass = 0; pass < 6; pass++) {
    let next = text
      .replace(INLINE_BI_RE, '$1')
      .replace(CHAPTER_TAG_RE, '$1')
      .replace(/\[chapter:((?:(?!\[newpage\])(?:[^\[\]]|\[(?![a-zA-Z][a-zA-Z0-9_]*:)[^\[\]\n]*\])){1,500})\]/gi, '$1')
      .replace(/\[(?:b|i):((?:(?!\[newpage\])(?:[^\[\]]|\[(?![a-zA-Z][a-zA-Z0-9_]*:)[^\[\]\n]*\])){1,5000})\]/gi, '$1');
    next = applyRubyAndEmphasis(next);
    if (next === text) break;
    text = next;
  }
  text = text.replace(/\[chapter:((?:[^\[\]\n]|\[[^\[\]\n]*\])*)\]/gi, (m, t) => t);
  text = text.replace(/\[jump:\s*(\d+)\]/gi, (m, page) => `[→第${page}页]`);
  text = text.replace(/^\n*[ \t]*\[newpage\][ \t]*\n*/i, () => (pageSeparator ? `${pageSeparator}\n\n` : ''));
  text = text.replace(/\n*[ \t]*\[newpage\][ \t]*\n*/gi, () => (pageSeparator ? `\n\n${pageSeparator}\n\n` : '\n\n'));
  // 独立成行的纯零宽不可见字符（如 U+200B）归一化为空行，避免落盘后残留不可见字符触发标点短行误报
  text = text.replace(/^[ \t\u00a0\u3000\u2003\u200B-\u200D\u2060\uFEFF]*[\u200B-\u200D\u2060\uFEFF][ \t\u00a0\u3000\u2003\u200B-\u200D\u2060\uFEFF]*$/gm, '');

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
