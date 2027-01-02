'use strict';

const vsapi = acquireVsCodeApi();
const $ = (id) => document.getElementById(id);
const initial = vsapi.getState ? vsapi.getState() || {} : {};
const preferences = {
  theme: ['auto', 'light', 'dark'].includes(initial.theme) ? initial.theme : 'auto',
  tab: initial.tab === 'scrape' ? 'scrape' : 'organize',
  source: initial.source === 'cool18' ? 'cool18' : 'pixiv',
  search: typeof initial.search === 'string' ? initial.search : '',
  searchDocKey: typeof initial.searchDocKey === 'string' ? initial.searchDocKey : '',
  toolsOpen: initial.toolsOpen !== false,
};
let data = { fileName: '正在读取文件…', chapters: [], hasDocument: false, canCheck: true, wsCount: -1, midCount: -1, shortCount: -1, quoteCount: -1, silenced: false };
let scrape = { busy: false, taskText: '' };
let lastScrapeState = null;
let seriesFilter = '';
let cursorLine = -1;
let lastScrollChapterLine = -1;
let renderedChaptersSig = '';
let renderedHasDoc = null;
let lastDocIdentity = '';
let activeRowEl = null;
let taskConfirmed = false;
let canceling = false;
const previewTimers = {};
const previewSeq = { pixiv: 0, cool18: 0 };
let hintTimer = null;
let lastPixivUpdateAt = 0;

function post(message) { vsapi.postMessage(message); }
function run(name) {
  if (name === 'pixivUpdate') {
    if (scrape.busy) return;
    const now = Date.now();
    if (now - lastPixivUpdateAt < 600) return;
    lastPixivUpdateAt = now;
  }
  const msg = { command: 'run', name };
  if (name === 'pixivGrabUser') msg.force = forceGrabOn();
  post(msg);
}
function savePreferences() { if (vsapi.setState) vsapi.setState(Object.assign({}, preferences)); }

function detectHostThemeLabel() {
  const rawCls = String((document.body && document.body.className) || '');
  const has = (name) => {
    if (rawCls.split(/\s+/).includes(name)) return true;
    return !!(document.body && document.body.classList && typeof document.body.classList.contains === 'function' && document.body.classList.contains(name));
  };
  if (has('vscode-high-contrast-light')) return '高对比度浅色';
  if (has('vscode-high-contrast')) return '高对比度深色';
  if (has('vscode-light')) return '宣纸';
  return '夜墨';
}

function applyTheme(announce) {
  if (preferences.theme === 'auto') delete document.body.dataset.theme;
  else document.body.dataset.theme = preferences.theme;
  const label = preferences.theme === 'auto'
    ? '跟随 VS Code（' + detectHostThemeLabel() + '）'
    : { light: '宣纸（浅色）', dark: '夜墨（深色）' }[preferences.theme];
  $('themeButton').title = '主题：' + label + '（点击切换）';
  $('themeButton').setAttribute('aria-label', '面板主题：' + label + '，点击切换');
  if ($('themeButton').classList && typeof $('themeButton').classList.toggle === 'function') {
    $('themeButton').classList.toggle('locked', preferences.theme !== 'auto');
  }
  if (announce) {
    $('themeHint').textContent = '主题：' + label;
    if (hintTimer) clearTimeout(hintTimer);
    hintTimer = setTimeout(() => { $('themeHint').textContent = ''; hintTimer = null; }, 1600);
  }
}

function showTab(name) {
  preferences.tab = name === 'scrape' ? 'scrape' : 'organize';
  document.querySelectorAll('[data-tab]').forEach((el) => {
    const selected = el.dataset.tab === preferences.tab;
    el.setAttribute('aria-selected', String(selected));
    el.setAttribute('tabindex', selected ? '0' : '-1');
  });
  $('tab-organize').hidden = preferences.tab !== 'organize';
  $('tab-scrape').hidden = preferences.tab !== 'scrape';
  if (preferences.tab === 'organize') highlightCurrent(true);
  savePreferences();
}

function showSource(source) {
  preferences.source = source === 'cool18' ? 'cool18' : 'pixiv';
  document.querySelectorAll('[data-source]').forEach((el) => {
    const selected = el.dataset.source === preferences.source;
    el.setAttribute('aria-selected', String(selected));
    el.setAttribute('tabindex', selected ? '0' : '-1');
  });
  $('source-pixiv').hidden = preferences.source !== 'pixiv';
  $('source-cool18').hidden = preferences.source !== 'cool18';
  savePreferences();
}

function updateDisabled() {
  document.querySelectorAll('[data-doc]').forEach((el) => { el.disabled = !data.hasDocument; });
  const checkDisallowed = data.canCheck === false;
  $('checkBtn').disabled = !data.hasDocument || checkDisallowed;
  const issueCounts = { Ws: Math.max(0, data.wsCount) + Math.max(0, data.midCount || 0), Short: data.shortCount, Quote: data.quoteCount };
  const ruleEnabled = { Ws: true, Short: data.shortEnabled !== false, Quote: data.quoteEnabled !== false };
  Object.keys(issueCounts).forEach((key) => {
    $('row' + key).querySelectorAll('[data-run]').forEach((el) => {
      el.disabled = !data.hasDocument || checkDisallowed || !ruleEnabled[key] || !!data.pending || (!data.silenced && data.wsCount >= 0 && issueCounts[key] === 0);
    });
  });
  document.querySelectorAll('[data-task-start]').forEach((el) => { el.disabled = scrape.busy || (el.hasAttribute('data-doc') && !data.hasDocument); });
  $('forceGrab').disabled = scrape.busy;
}

function renderIssues() {
  const available = data.hasDocument && data.canCheck !== false && data.wsCount >= 0;
  const wsLead = Math.max(0, data.wsCount || 0);
  const wsMid = Math.max(0, data.midCount || 0);
  const counts = { Ws: wsLead + wsMid, Short: data.shortCount, Quote: data.quoteCount };
  const ruleEnabled = { Ws: true, Short: data.shortEnabled !== false, Quote: data.quoteEnabled !== false };
  const names = { Ws: '空白', Short: '标点短行', Quote: '引号配对' };
  Object.keys(counts).forEach((key) => {
    const enabled = ruleEnabled[key];
    const count = counts[key] || 0;
    const row = $('row' + key);
    let state = '';
    let summary;
    let text;
    let subText;
    if (!data.hasDocument) {
      summary = '未检查';
      text = '—';
      subText = '未打开文稿';
    } else if (data.canCheck === false) {
      state = 'inactive';
      summary = '已排除检查';
      text = '—';
      subText = '已排除';
    } else if (!enabled) {
      state = 'inactive';
      summary = '已在设置中关闭';
      text = '关';
      subText = '已关闭';
    } else if (data.silenced) {
      state = 'paused';
      summary = '已暂停';
      text = '—';
      subText = '点击恢复';
    } else if (data.failed) {
      state = 'warn';
      summary = '上次检查失败（点检查全文重试）';
      text = '!';
      subText = '检查失败';
    } else if (data.pending) {
      state = 'pending';
      summary = '后台扫描中…';
      text = '…';
      subText = '扫描中';
    } else if (!available) {
      summary = data.autoEnabled === false ? '自动检查已关闭（点击检查）' : '未检查';
      text = '—';
      subText = data.autoEnabled === false ? '手动检查' : '待检查';
    } else {
      state = count > 0 ? 'warn' : 'ok';
      summary = count > 0 ? count + ' 处' : '已通过';
      text = String(count);
      if (count === 0) {
        subText = '无异常';
      } else if (key === 'Ws') {
        subText = '行首 ' + wsLead + ' · 空格 ' + wsMid;
      } else {
        subText = '点击定位';
      }
    }
    const canClickJump = data.hasDocument && data.canCheck !== false && enabled && !data.pending && (data.silenced || data.failed || !available || count > 0);
    row.className = 'check card' + (state ? ' ' + state : '') + (canClickJump ? ' clickable' : '');
    if (row.dataset) row.dataset.jumpEnabled = canClickJump ? '1' : '';
    if (canClickJump) {
      row.setAttribute('role', 'button');
      row.setAttribute('tabindex', '0');
    } else {
      row.removeAttribute('role');
      row.removeAttribute('tabindex');
    }
    row.title = names[key] + '：' + summary;
    $('count' + key).textContent = text;
    const subEl = $('sub' + key);
    if (subEl) subEl.textContent = subText;
  });
  const paused = data.hasDocument && data.canCheck !== false && data.silenced;
  $('silenceNote').hidden = !paused;
  $('checkBtn').className = 'ghost check-btn' + (paused ? ' emph' : '');
  const summaryEl = $('checkSummary');
  if (summaryEl) {
    if (!data.hasDocument || data.canCheck === false) {
      summaryEl.hidden = true;
      summaryEl.textContent = '';
      summaryEl.className = 'check-summary';
    } else if (paused) {
      summaryEl.hidden = false;
      summaryEl.textContent = '已暂停';
      summaryEl.className = 'check-summary is-paused';
    } else if (data.failed) {
      summaryEl.hidden = false;
      summaryEl.textContent = '检查失败';
      summaryEl.className = 'check-summary is-warn';
    } else if (data.pending) {
      summaryEl.hidden = false;
      summaryEl.textContent = '扫描中…';
      summaryEl.className = 'check-summary is-paused';
    } else if (available) {
      const totalIssues = (counts.Ws || 0) + (ruleEnabled.Short ? (counts.Short || 0) : 0) + (ruleEnabled.Quote ? (counts.Quote || 0) : 0);
      summaryEl.hidden = false;
      if (totalIssues === 0) {
        summaryEl.textContent = '全部通过 ✓';
        summaryEl.className = 'check-summary is-ok';
      } else {
        summaryEl.textContent = '共 ' + totalIssues + ' 处待查';
        summaryEl.className = 'check-summary is-warn';
      }
    } else {
      summaryEl.hidden = true;
      summaryEl.textContent = '';
      summaryEl.className = 'check-summary';
    }
  }
}

function currentChapterIndex() {
  let index = -1;
  for (let i = 0; i < data.chapters.length; i++) {
    if (data.chapters[i].line > cursorLine) break;
    index = i;
  }
  return index;
}

function emptyRow(text) {
  const el = document.createElement('div');
  el.className = 'empty';
  el.textContent = text;
  return el;
}

function chapterRow(entry, number, currentLine) {
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'ch' + (entry.kind === 'volume' ? ' vol' : '') + (entry.line === currentLine ? ' current' : '');
  row.dataset.line = entry.line;
  row.setAttribute('aria-current', String(entry.line === currentLine));
  row.title = entry.title + ' · 第 ' + (entry.line + 1) + ' 行';
  const num = document.createElement('span');
  num.className = 'num';
  num.textContent = number === null ? '卷' : String(number).padStart(3, '0');
  const title = document.createElement('span');
  title.className = 't';
  title.textContent = entry.title;
  const line = document.createElement('span');
  line.className = 'ln';
  line.textContent = String(entry.line + 1);
  row.appendChild(num);
  row.appendChild(title);
  row.appendChild(line);
  return row;
}

function renderList() {
  const box = $('chapters');
  const query = $('search').value.trim().toLocaleLowerCase();
  const chapterCount = data.chapters.filter((entry) => entry.kind !== 'volume').length;
  const volumeCount = data.chapters.length - chapterCount;
  const countEl = $('chCount');
  const defaultCountText = data.chapters.length ? chapterCount + ' 章' + (volumeCount ? ' · ' + volumeCount + ' 卷' : '') : '';
  const sig = query + '\n' + (data.chaptersFailed ? '1' : '0') + '\n' + data.chapters.length + '\n' + data.chapters.map((c) => c.line + ':' + c.kind + ':' + (c.num != null ? c.num : '') + ':' + c.title).join('\n');
  if (sig === renderedChaptersSig && data.hasDocument === renderedHasDoc) {
    highlightCurrent(false);
    return;
  }
  renderedChaptersSig = sig;
  renderedHasDoc = data.hasDocument;
  activeRowEl = null;
  lastScrollChapterLine = -1;
  box.innerHTML = '';
  if (!data.chapters.length) {
    countEl.textContent = '';
    countEl.className = 'count';
    if (data.hasDocument && data.chaptersFailed) {
      const empty = emptyRow('目录分析失败，请重试');
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'ghost empty-action';
      retryBtn.dataset.host = 'refresh';
      retryBtn.textContent = '重试';
      empty.appendChild(document.createElement('br'));
      empty.appendChild(retryBtn);
      box.appendChild(empty);
    } else {
      box.appendChild(emptyRow(data.hasDocument ? '未识别到章节名，可在设置中调整识别规则' : '打开文稿后显示章节目录'));
    }
    return;
  }
  const groups = [{ volume: null, items: [] }];
  let group = groups[0];
  let chapterNumber = 0;
  data.chapters.forEach((entry) => {
    if (entry.kind === 'volume') {
      group = { volume: entry, items: [] };
      groups.push(group);
    } else {
      chapterNumber++;
      group.items.push({ entry, number: chapterNumber });
    }
  });
  const index = currentChapterIndex();
  const currentLine = index >= 0 ? data.chapters[index].line : -1;
  const fragment = document.createDocumentFragment();
  let shown = 0;
  let shownChapters = 0;
  groups.forEach((g) => {
    const volumeMatch = !!g.volume && !!query && g.volume.title.toLocaleLowerCase().includes(query);
    const items = g.items.filter((item) => {
      if (!query || volumeMatch) return true;
      if (item.entry.title.toLocaleLowerCase().includes(query)) return true;
      if (String(item.number).padStart(3, '0').includes(query)) return true;
      const numStr = item.entry.num != null ? String(item.entry.num) : '';
      return !!numStr && (numStr.includes(query) || numStr.padStart(3, '0').includes(query));
    });
    if (!items.length && !(g.volume && (!query || volumeMatch))) return;
    if (g.volume) {
      const volEl = chapterRow(g.volume, null, currentLine);
      if (g.volume.line === currentLine) activeRowEl = volEl;
      fragment.appendChild(volEl);
      shown++;
    }
    items.forEach((item) => {
      const chEl = chapterRow(item.entry, item.number, currentLine);
      if (item.entry.line === currentLine) activeRowEl = chEl;
      fragment.appendChild(chEl);
      shown++;
      shownChapters++;
    });
  });
  if (query) {
    countEl.textContent = shownChapters + '/' + chapterCount + ' 章';
    countEl.className = 'count filtered';
  } else {
    countEl.textContent = defaultCountText;
    countEl.className = 'count';
  }
  if (shown) {
    box.appendChild(fragment);
  } else {
    const empty = emptyRow('没有匹配的章节');
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'ghost empty-action';
    clearBtn.dataset.action = 'clearSearch';
    clearBtn.textContent = '清空筛选';
    empty.appendChild(document.createElement('br'));
    empty.appendChild(clearBtn);
    box.appendChild(empty);
  }
}

// 只滚动目录列表本身，避免 scrollIntoView 连带滚动整个面板
function scrollRowIntoList(row, center) {
  const box = $('chapters');
  if (!row || !box || typeof row.offsetTop !== 'number') return;
  const isVol = String(row.className || '').split(/\s+/).includes('vol');
  const stickyVol = !isVol && box.querySelector ? box.querySelector('.ch.vol') : null;
  const pad = isVol ? 4 : (stickyVol ? Math.max(36, (stickyVol.offsetHeight || 30) + 6) : 6); // 有吸顶卷标题时动态避让，无卷目录贴近留白
  let top = row.offsetTop;
  if (isVol && row.style) {
    const prevPos = row.style.position;
    row.style.position = 'static';
    top = row.offsetTop;
    row.style.position = prevPos;
  }
  const bottom = top + row.offsetHeight;
  if (center) box.scrollTop = Math.max(0, top - (box.clientHeight - row.offsetHeight) / 2);
  else if (top - pad < box.scrollTop) box.scrollTop = Math.max(0, top - pad);
  else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight + 4;
}

function formatCharCount(chars) {
  if (!Number.isFinite(chars) || chars < 0) return '';
  if (chars >= 10000) return (chars / 10000).toFixed(chars >= 100000 ? 1 : 2).replace(/\.0+$/, '') + ' 万字';
  return chars.toLocaleString('zh-CN') + ' 字';
}

function updateDocMetaAndTocProgress() {
  const metaEl = $('docMeta');
  const progEl = $('tocProgress');
  const fillEl = $('tocProgressFill');
  const chapterEntriesOnly = data.chapters.filter((entry) => entry.kind !== 'volume');
  const totalChs = chapterEntriesOnly.length;
  const idx = currentChapterIndex();
  const curEntry = idx >= 0 ? data.chapters[idx] : null;
  let curChapOrder = 0;
  if (idx >= 0) {
    for (let i = 0; i <= idx; i++) {
      if (data.chapters[i].kind !== 'volume') curChapOrder++;
    }
  }
  if (metaEl) {
    if (!data.hasDocument) {
      metaEl.textContent = '打开任意文稿即可校对、整理与导航目录';
    } else {
      const parts = [];
      if (Number.isFinite(data.lineCount) && data.lineCount > 0) {
        parts.push(data.lineCount.toLocaleString('zh-CN') + ' 行');
      }
      const charLabel = formatCharCount(data.charCount);
      if (charLabel) parts.push(charLabel);
      if (totalChs > 0) {
        parts.push(curChapOrder > 0 ? ('第 ' + curChapOrder + '/' + totalChs + ' 章') : ('共 ' + totalChs + ' 章'));
      } else if (data.chapters.length > 0) {
        parts.push(data.chapters.length + ' 卷');
      }
      metaEl.textContent = parts.length ? parts.join(' · ') : '已载入文稿';
      if (curEntry && curEntry.title) metaEl.title = '当前位置：' + curEntry.title;
      else metaEl.title = '';
    }
  }
  if (progEl && fillEl) {
    if (data.hasDocument && totalChs > 1 && curChapOrder > 0) {
      const pct = Math.max(4, Math.min(100, Math.round((curChapOrder / totalChs) * 100)));
      progEl.hidden = false;
      fillEl.style.width = pct + '%';
    } else {
      progEl.hidden = true;
      fillEl.style.width = '0%';
    }
  }
}

function highlightCurrent(autoScroll) {
  const index = currentChapterIndex();
  const line = index >= 0 ? data.chapters[index].line : -1;
  if (activeRowEl && Number(activeRowEl.dataset.line) !== line) {
    activeRowEl.classList.remove('current');
    activeRowEl.setAttribute('aria-current', 'false');
    activeRowEl = null;
  }
  const row = line >= 0 ? ($('chapters').querySelector('.ch[data-line="' + line + '"]') || document.querySelector('.ch[data-line="' + line + '"]')) : null;
  if (row) {
    row.classList.add('current');
    row.setAttribute('aria-current', 'true');
    activeRowEl = row;
  }
  updateDocMetaAndTocProgress();
  if (autoScroll && line >= 0 && line !== lastScrollChapterLine && preferences.tab === 'organize') {
    if (row) {
      lastScrollChapterLine = line;
      scrollRowIntoList(row, false);
    }
  }
}

function render() {
  if ($('fileNameText')) $('fileNameText').textContent = data.fileName;
  else $('fileName').textContent = data.fileName;
  $('fileStatus').textContent = !data.hasDocument ? '' : data.dirty ? '未保存' : '已保存';
  $('fileStatus').className = 'file-status' + (!data.hasDocument ? '' : data.dirty ? ' dirty' : ' saved');
  renderIssues();
  renderList();
  updateDocMetaAndTocProgress();
  updateDisabled();
}

function syncSeriesSearchUI(total) {
  const box = $('seriesSearchBox');
  const clearBtn = $('seriesSearchClearBtn');
  const showBox = total >= 6 || !!seriesFilter;
  if (box) {
    box.hidden = !showBox;
    box.className = 'search series-search' + (seriesFilter.trim() ? ' active' : '');
  }
  if (clearBtn) clearBtn.hidden = !seriesFilter;
}

function renderSeriesList(state) {
  const allSeries = (state && state.series) || [];
  syncSeriesSearchUI(allSeries.length);
  const q = seriesFilter.trim().toLocaleLowerCase();
  const series = q
    ? allSeries.filter((entry) =>
        String((entry && entry.title) || '').toLocaleLowerCase().includes(q) ||
        String((entry && entry.author) || '').toLocaleLowerCase().includes(q) ||
        String((entry && entry.id) || '').includes(q))
    : allSeries;
  const countEl = $('seriesCount');
  if (q && allSeries.length) {
    countEl.textContent = series.length + '/' + allSeries.length;
    countEl.className = 'count filtered';
  } else {
    countEl.textContent = allSeries.length ? String(allSeries.length) : '';
    countEl.className = 'count';
  }
  const box = $('series');
  box.innerHTML = '';
  if (!allSeries.length) {
    box.appendChild(emptyRow('还没有已抓系列，粘贴系列链接即可开始'));
    return;
  }
  if (!series.length) {
    const empty = emptyRow('没有匹配的已抓系列');
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'ghost empty-action';
    clearBtn.dataset.action = 'clearSeriesSearch';
    clearBtn.textContent = '清空筛选';
    empty.appendChild(document.createElement('br'));
    empty.appendChild(clearBtn);
    box.appendChild(empty);
    return;
  }
  series.forEach((entry) => {
    const row = document.createElement('div');
    row.className = 'srow';
    const book = document.createElement('span');
    book.className = 'spine';
    book.setAttribute('aria-hidden', 'true');
    const firstChar = Array.from(String(entry.title || '').replace(/^[\s\p{P}\p{S}]+/u, ''))[0];
    book.textContent = firstChar || '文';
    const description = document.createElement('div');
    description.className = 'srow-main';
    const title = document.createElement('div');
    title.className = 'st';
    title.textContent = entry.title;
    const meta = document.createElement('div');
    meta.className = 'sm';
    meta.textContent = (entry.author || '未知作者') + ' · ' + entry.count + ' 话';
    let progressRatio = null;
    let restrictedTone = false;
    if (String(entry.count).includes('/')) {
      const ratioParts = String(entry.count).split('/');
      const savedNum = Number(ratioParts[0]);
      const totalNum = Number(ratioParts[1]);
      if (Number.isFinite(savedNum) && Number.isFinite(totalNum) && totalNum > 0) {
        progressRatio = Math.max(0, Math.min(100, Math.round((savedNum / totalNum) * 100)));
      }
      const badge = document.createElement('span');
      if (entry.restrictedOnly) {
        restrictedTone = true;
        badge.className = 'sbadge restricted';
        badge.textContent = '含受限';
        badge.title = '含 ' + (entry.restrictedCount || 0) + ' 话受限章节（好P友/非公开），已抓完当前可看章节';
      } else if (entry.r18HiddenOnly) {
        if (state.cookieSet) {
          badge.className = 'sbadge';
          badge.textContent = '可补 R-18';
          badge.title = '已设置 Cookie，点击右侧续传可补齐 ' + (entry.r18HiddenCount || 0) + ' 话 R-18 章节' +
            (entry.loginOnlyCount ? '、' + entry.loginOnlyCount + ' 话登录限定章节' : '') +
            (entry.restrictedCount ? '（另含 ' + entry.restrictedCount + ' 话受限章节）' : '');
        } else {
          restrictedTone = true;
          badge.className = 'sbadge restricted';
          badge.textContent = '含 R-18';
          badge.title = '含 ' + (entry.r18HiddenCount || 0) + ' 话 R-18 章节（需设置有效 Cookie 并开启 R-18 显示后补齐）' +
            (entry.loginOnlyCount ? '、' + entry.loginOnlyCount + ' 话登录限定章节' : '') +
            (entry.restrictedCount ? '，另含 ' + entry.restrictedCount + ' 话受限章节' : '');
        }
      } else if (entry.loginOnlyOnly) {
        if (state.cookieSet) {
          badge.className = 'sbadge';
          badge.textContent = '可补登录章';
          badge.title = '已设置 Cookie，点击右侧续传可补齐 ' + (entry.loginOnlyCount || 0) + ' 话登录限定章节' +
            (entry.restrictedCount ? '（另含 ' + entry.restrictedCount + ' 话受限章节）' : '');
        } else {
          restrictedTone = true;
          badge.className = 'sbadge restricted';
          badge.textContent = '需登录';
          badge.title = '含 ' + (entry.loginOnlyCount || 0) + ' 话登录限定章节（需设置有效 Cookie 后补齐）' +
            (entry.restrictedCount ? '，另含 ' + entry.restrictedCount + ' 话受限章节' : '');
        }
      } else {
        badge.className = 'sbadge';
        badge.textContent = '待续传';
      }
      meta.appendChild(badge);
    }
    description.appendChild(title);
    description.appendChild(meta);
    if (progressRatio !== null) {
      const bar = document.createElement('div');
      bar.className = 'srow-bar';
      bar.setAttribute('aria-hidden', 'true');
      const fill = document.createElement('div');
      fill.className = 'srow-bar-fill' + (restrictedTone ? ' is-restricted' : '');
      fill.style.width = progressRatio + '%';
      bar.appendChild(fill);
      description.appendChild(bar);
    }
    row.appendChild(book);
    row.appendChild(description);
    if (entry && entry.id) {
      const actions = document.createElement('div');
      actions.className = 'srow-actions';
      const grabBtn = document.createElement('button');
      grabBtn.type = 'button';
      grabBtn.className = 'icon-btn';
      grabBtn.setAttribute('data-task-start', '');
      grabBtn.dataset.seriesGrab = String(entry.id);
      grabBtn.title = '续传/检查此系列更新';
      grabBtn.setAttribute('aria-label', '续传或检查系列 ' + entry.title);
      grabBtn.innerHTML = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M20 4v6h-6M4 20v-6h6M5.5 9a7 7 0 0 1 13-1M18.5 15a7 7 0 0 1-13 1"/></svg>';
      grabBtn.disabled = scrape.busy;
      const dirBtn = document.createElement('button');
      dirBtn.type = 'button';
      dirBtn.className = 'icon-btn';
      dirBtn.dataset.seriesDir = String(entry.id);
      dirBtn.title = '打开此系列所在目录';
      dirBtn.setAttribute('aria-label', '打开系列目录 ' + entry.title);
      dirBtn.innerHTML = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M3 7V4h7l2 3h9v13H3z"/></svg>';
      actions.appendChild(grabBtn);
      actions.appendChild(dirBtn);
      row.appendChild(actions);
    }
    box.appendChild(row);
  });
}

function renderProxyBadge(id, proxyVal) {
  const el = $(id);
  if (!el) return;
  const val = String(proxyVal || '').trim();
  if (!val) {
    el.hidden = true;
    return;
  }
  const isDirect = val === '直连';
  el.hidden = false;
  el.textContent = isDirect ? '直连' : '代理';
  el.className = 'proxy-badge' + (isDirect ? ' is-direct' : '');
  el.title = isDirect ? '当前网络模式：直连' : ('当前代理：' + val);
}

function renderScrape(state) {
  lastScrapeState = state;
  $('cool18Meta').textContent = '输出：' + state.cool18Out + ' · 代理：' + state.cool18Proxy;
  $('pixivMeta').textContent = '输出：' + state.pixivOut + ' · 代理：' + state.pixivProxy;
  renderProxyBadge('pixivProxyBadge', state.pixivProxy);
  renderProxyBadge('cool18ProxyBadge', state.cool18Proxy);
  $('cookieChip').textContent = state.cookieSet ? 'Cookie 已设置' : 'Cookie 未设置';
  $('cookieChip').className = 'cookie ' + (state.cookieSet ? 'ok' : 'warn');
  const statusLine = $('cookieStatusLine');
  if (statusLine) statusLine.className = 'status-line card ' + (state.cookieSet ? 'is-ok' : 'is-warn');
  renderSeriesList(state);
}

function renderTask() {
  const failed = !scrape.busy && /失败|错误|失效|出错|未识别|没有识别到|拒绝|先打开|已有抓取任务|没有正在运行|还没有已抓系列|需要更新\s*Cookie|无法创建/.test(scrape.taskText);
  const warn = !scrape.busy && !failed && /已取消|已中断|缺章提示|金豆解锁|金豆锁定|试读部分|未获取到公开正文/.test(scrape.taskText);
  const taskbar = $('taskbar');
  if (taskbar) taskbar.className = 'taskbar' + (scrape.busy ? ' is-busy' : '');
  const scrapeDot = $('scrapeTabDot');
  if (scrapeDot) scrapeDot.hidden = !scrape.busy;
  $('taskDot').className = 'dot' + (scrape.busy ? ' busy' : failed ? ' error' : warn ? ' warn' : '');
  $('taskText').className = failed ? 'is-error' : warn ? 'is-warn' : '';
  $('taskText').title = scrape.taskText || '';
  $('taskText').textContent = scrape.taskText || (scrape.busy ? '任务进行中…' : '就绪');
  $('cancelBtn').hidden = !scrape.busy;
  $('cancelBtn').disabled = !taskConfirmed || canceling;
  const progress = $('taskProgress');
  const match = scrape.taskText.match(/^(?:\[)?(\d+)\/(\d+)(?:\])?/);
  const determinate = !!match && Number(match[2]) > 0;
  progress.hidden = !scrape.busy;
  progress.className = 'progress' + (determinate ? '' : ' indeterminate');
  if (determinate) {
    const percent = Math.max(0, Math.min(100, Number(match[1]) / Number(match[2]) * 100));
    $('taskProgressFill').style.width = percent + '%';
    progress.setAttribute('aria-valuemin', '0');
    progress.setAttribute('aria-valuemax', '100');
    progress.setAttribute('aria-valuenow', String(Math.round(percent)));
  } else {
    $('taskProgressFill').style.width = '';
    progress.removeAttribute('aria-valuenow');
  }
  updateDisabled();
}

function start(message) {
  if (scrape.busy) return;
  canceling = false;
  scrape = { busy: true, taskText: '正在准备抓取…' };
  renderTask();
  post(message);
}

function forceGrabOn() { return !!$('forceGrab').checked; }
function syncForceBadge() {
  const badge = $('forceGrabBadge');
  if (badge) badge.hidden = !forceGrabOn();
}
function pixivGrabFile() { start({ command: 'pixivGrabFile', force: forceGrabOn() }); }

function syncInputClear(kind) {
  const inputEl = $(kind === 'cool18' ? 'cool18Input' : 'pixivInput');
  const clearBtn = $(kind === 'cool18' ? 'cool18ClearBtn' : 'pixivClearBtn');
  if (clearBtn && inputEl) clearBtn.hidden = !inputEl.value;
}

function clearScrapeInput(kind) {
  const inputEl = $(kind === 'cool18' ? 'cool18Input' : 'pixivInput');
  const previewEl = $(kind === 'cool18' ? 'cool18Preview' : 'pixivPreview');
  previewSeq[kind] = (previewSeq[kind] || 0) + 1;
  if (previewTimers[kind]) {
    clearTimeout(previewTimers[kind]);
    delete previewTimers[kind];
  }
  if (inputEl) {
    inputEl.value = '';
    if (typeof inputEl.focus === 'function') inputEl.focus();
  }
  syncInputClear(kind);
  if (previewEl) {
    previewEl.textContent = kind === 'cool18' ? '支持帖子链接或 ID，每行一条' : '支持小说、系列和作者链接';
    previewEl.className = 'preview';
  }
}

function bindPreview(id, kind) {
  const el = $(id);
  syncInputClear(kind);
  el.addEventListener('input', function () {
    syncInputClear(kind);
    if (previewTimers[kind]) clearTimeout(previewTimers[kind]);
    const text = this.value;
    const reqId = ++previewSeq[kind];
    previewTimers[kind] = setTimeout(() => { post({ command: 'scrapePreview', kind, text, reqId }); }, 300);
  });
  el.addEventListener('keydown', function (event) {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !scrape.busy) {
      event.preventDefault();
      if (kind === 'cool18') {
        const nonEmptyLines = String(this.value || '').split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.startsWith('#'));
        start({ command: 'cool18Grab', deep: nonEmptyLines.length <= 1, text: this.value });
      } else {
        start({ command: 'pixivGrab', text: this.value, force: forceGrabOn() });
      }
    }
  });
}
bindPreview('pixivInput', 'pixiv');
bindPreview('cool18Input', 'cool18');

function clearSeriesFilter(refocus) {
  seriesFilter = '';
  const input = $('seriesSearch');
  if (input) input.value = '';
  if (lastScrapeState) renderSeriesList(lastScrapeState);
  else syncSeriesSearchUI(0);
  if (refocus && input && typeof input.focus === 'function') input.focus();
}

const seriesSearchInput = $('seriesSearch');
if (seriesSearchInput) {
  seriesSearchInput.addEventListener('input', () => {
    seriesFilter = seriesSearchInput.value;
    if (lastScrapeState) renderSeriesList(lastScrapeState);
    else syncSeriesSearchUI(0);
  });
  seriesSearchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && seriesSearchInput.value) {
      event.preventDefault();
      if (typeof event.stopPropagation === 'function') event.stopPropagation();
      clearSeriesFilter(true);
    }
  });
}

function syncSearchClear() {
  const val = $('search').value;
  const btn = $('searchClearBtn');
  if (btn) btn.hidden = !val;
  const box = $('searchBox');
  if (box) box.className = 'search' + (val.trim() ? ' active' : '');
}
function clearSearchFilter(refocus) {
  $('search').value = '';
  preferences.search = '';
  syncSearchClear();
  savePreferences();
  renderList();
  highlightCurrent(true);
  if (refocus && typeof $('search').focus === 'function') $('search').focus();
}

$('search').value = preferences.search;
syncSearchClear();
$('search').addEventListener('input', () => {
  const hadQuery = !!preferences.search.trim();
  preferences.search = $('search').value;
  if (lastDocIdentity) preferences.searchDocKey = lastDocIdentity;
  syncSearchClear();
  savePreferences();
  renderList();
  if (hadQuery && !preferences.search.trim()) {
    highlightCurrent(true);
  }
});
$('search').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    const row = $('chapters').querySelector('.ch:not(.vol)') || $('chapters').querySelector('.ch');
    if (row) { event.preventDefault(); post({ command: 'chapter', line: Number(row.dataset.line) }); }
  } else if (event.key === 'Escape' && $('search').value) {
    event.preventDefault();
    if (typeof event.stopPropagation === 'function') event.stopPropagation();
    clearSearchFilter(true);
  }
});
$('toolsPanel').open = preferences.toolsOpen;
$('toolsPanel').addEventListener('toggle', () => { preferences.toolsOpen = $('toolsPanel').open; savePreferences(); });
if ($('forceGrab') && typeof $('forceGrab').addEventListener === 'function') {
  $('forceGrab').addEventListener('change', syncForceBadge);
}
syncForceBadge();

document.body.addEventListener('click', (event) => {
  const el = event.target.closest('button');
  if (!el) {
    const card = event.target && typeof event.target.closest === 'function' ? event.target.closest('.check') : null;
    if (card && card.dataset && card.dataset.jumpEnabled === '1' && card.dataset.jumpNext) {
      run(card.dataset.jumpNext);
    }
    return;
  }
  if (el.disabled) return;
  if (el.dataset.tab) { showTab(el.dataset.tab); return; }
  if (el.dataset.source) { showSource(el.dataset.source); return; }
  if (el.dataset.line !== undefined) { post({ command: 'chapter', line: Number(el.dataset.line) }); return; }
  if (el.dataset.run) { run(el.dataset.run); return; }
  if (el.id === 'cancelBtn' || el.dataset.host === 'pixivCancel') {
    canceling = true;
    el.disabled = true;
    if ($('cancelBtn')) $('cancelBtn').disabled = true;
    post({ command: 'pixivCancel' });
    return;
  }
  if (el.dataset.host === 'pixivGrabFile') { pixivGrabFile(); return; }
  if (el.dataset.host === 'cool18GrabFile') { start({ command: 'cool18GrabFile' }); return; }
  if (el.dataset.host) { post({ command: el.dataset.host }); return; }
  if (el.dataset.seriesGrab) { start({ command: 'pixivGrab', text: 'https://www.pixiv.net/novel/series/' + el.dataset.seriesGrab, force: forceGrabOn() }); return; }
  if (el.dataset.seriesDir) { post({ command: 'openSeriesDir', id: el.dataset.seriesDir }); return; }
  if (el.dataset.cool18Deep !== undefined) { start({ command: 'cool18Grab', deep: el.dataset.cool18Deep === 'true', text: $('cool18Input').value }); return; }
  if (el.dataset.pixivGrab !== undefined) { start({ command: 'pixivGrab', text: $('pixivInput').value, force: forceGrabOn() }); return; }
  if (el.dataset.action === 'theme') {
    preferences.theme = { auto: 'light', light: 'dark', dark: 'auto' }[preferences.theme];
    applyTheme(true);
    savePreferences();
  } else if (el.dataset.action === 'clearSearch') {
    clearSearchFilter(true);
  } else if (el.dataset.action === 'clearSeriesSearch') {
    clearSeriesFilter(true);
  } else if (el.dataset.action === 'clearPixivInput') {
    clearScrapeInput('pixiv');
  } else if (el.dataset.action === 'clearCool18Input') {
    clearScrapeInput('cool18');
  } else if (el.dataset.action === 'locate') {
    const idx = currentChapterIndex();
    if (idx < 0) {
      if (data.chapters.length) $('chapters').scrollTop = 0;
      return;
    }
    let row = document.querySelector('.ch.current');
    if (!row && $('search').value.trim()) {
      $('search').value = '';
      preferences.search = '';
      syncSearchClear();
      savePreferences();
      renderList();
      highlightCurrent(false);
      row = document.querySelector('.ch.current');
    }
    if (row) scrollRowIntoList(row, true);
  }
});

document.body.addEventListener('keydown', (event) => {
  if ((event.key === 'Enter' || event.key === ' ') && event.target && event.target.dataset && event.target.dataset.jumpEnabled === '1' && event.target.dataset.jumpNext) {
    event.preventDefault();
    run(event.target.dataset.jumpNext);
    return;
  }
  const tab = event.target && event.target.closest && event.target.closest('[role="tab"]');
  if (!tab) return;
  const list = tab.closest && tab.closest('[role="tablist"]');
  if (!list) return;
  const tabs = Array.from(list.querySelectorAll('[role="tab"]'));
  const idx = tabs.indexOf(tab);
  if (idx < 0 || !tabs.length) return;
  let next = -1;
  if (event.key === 'ArrowRight') next = (idx + 1) % tabs.length;
  else if (event.key === 'ArrowLeft') next = (idx - 1 + tabs.length) % tabs.length;
  else if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = tabs.length - 1;
  if (next < 0) return;
  event.preventDefault();
  const target = tabs[next];
  if (target.dataset.tab) showTab(target.dataset.tab);
  else if (target.dataset.source) showSource(target.dataset.source);
  if (typeof target.focus === 'function') target.focus();
});

window.addEventListener('message', (event) => {
  const message = event.data;
  if (!message) return;
  if (message.type === 'update') {
    const prevDocIdentity = lastDocIdentity;
    data = Object.assign({}, data, message);
    const nextDocIdentity = data.hasDocument
      ? String(data.docKey || (data.fileName && data.fileName !== '正在读取文件…' && data.fileName !== '（没有打开的文件）' ? data.fileName : ''))
      : '';
    if (nextDocIdentity) {
      const prevSearchDoc = prevDocIdentity || preferences.searchDocKey;
      let prefsChanged = false;
      if (prevSearchDoc && nextDocIdentity !== prevSearchDoc && $('search').value) {
        $('search').value = '';
        preferences.search = '';
        syncSearchClear();
        prefsChanged = true;
      }
      if (preferences.searchDocKey !== nextDocIdentity) {
        preferences.searchDocKey = nextDocIdentity;
        prefsChanged = true;
      }
      if (prefsChanged) savePreferences();
      lastDocIdentity = nextDocIdentity;
    }
    if (!data.hasDocument) cursorLine = -1;
    render();
  } else if (message.type === 'cursor') {
    cursorLine = message.line;
    highlightCurrent(true);
  } else if (message.type === 'scrapeState') {
    if (scrape.busy && !taskConfirmed && !message.state.busy) {
      renderScrape(message.state);
      updateDisabled();
      return;
    }
    scrape = { busy: !!message.state.busy, taskText: message.state.taskText || '' };
    taskConfirmed = scrape.busy;
    if (!scrape.busy) canceling = false;
    renderScrape(message.state);
    renderTask();
  } else if (message.type === 'scrapePreview') {
    const k = message.kind === 'cool18' ? 'cool18' : 'pixiv';
    if (message.reqId !== undefined && message.reqId !== previewSeq[k]) return;
    const el = $(k === 'cool18' ? 'cool18Preview' : 'pixivPreview');
    el.textContent = message.text;
    el.className = 'preview' + (message.state === 'match' ? ' has-match' : message.state === 'warn' ? ' is-warn' : '');
  } else if (message.type === 'task') {
    scrape = { busy: !!message.running, taskText: message.text || '' };
    if (message.running) {
      taskConfirmed = true;
    } else if (taskConfirmed) {
      $('forceGrab').checked = false;
      syncForceBadge();
      taskConfirmed = false;
      canceling = false;
      renderTask();
      post({ command: 'refresh', scope: 'scrape' });
      return;
    } else {
      canceling = false;
    }
    renderTask();
  }
});

applyTheme(false);
if (typeof MutationObserver === 'function' && document.body) {
  try {
    const themeObserver = new MutationObserver(() => {
      if (preferences.theme === 'auto') applyTheme(false);
    });
    themeObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  } catch (_) { /* 兼容测试环境 DOM 桩 */ }
}
showTab(preferences.tab);
showSource(preferences.source);
updateDisabled();
post({ command: 'refresh' });
