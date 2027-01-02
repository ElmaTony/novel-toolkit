'use strict';

// 抓取命令：cool18 / Pixiv 的输入、执行、日志、历史与取消
const vscode = require('vscode');
const { BBS4, boardBase } = require('../engine/cool18/parse');
const { parseCool18Entries, isCool18ish, parsePixivInput } = require('../service/scrape');

async function collectScrapeInput(isCool18, panel) {
  const ed = (panel && typeof panel.editor === 'function' ? panel.editor() : null) || vscode.window.activeTextEditor;
  let input = ed && ed.selection && !ed.selection.isEmpty && ed.document && !ed.document.isClosed
    ? ed.document.getText(ed.selection).trim()
    : '';
  if (!input) {
    try { input = ((await vscode.env.clipboard.readText()) || '').trim(); } catch (e) { input = ''; }
  }
  if (!input) return '';
  const okish = isCool18
    ? (typeof parseCool18Entries === 'function' ? parseCool18Entries(input).length > 0 : isCool18ish(input))
    : (typeof parsePixivInput === 'function' && parsePixivInput(input).length > 0);
  return okish ? input : '';
}

async function runCool18(scrape, entries, deep, title, panel) {
  if (!entries.length) {
    vscode.window.showInformationMessage('没有识别到 cool18 帖子链接或 ID（每行一个）');
    return;
  }
  let msg = null;
  let result = null;
  await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: title || 'cool18 抓取', cancellable: true },
    async (progress, token) => {
      const r = await scrape.cool18(entries, {
        deep,
        token,
        reporter: {
          report: (t) => progress.report({ message: t.slice(0, 90) }),
          finish: (res, m) => { result = res; msg = m; },
        },
      });
      msg = r.msg;
      result = r.result;
    }
  );
  if (panel && typeof panel.postScrapeState === 'function') panel.postScrapeState();
  const items = [];
  if (result && !result.error) items.push('打开输出目录');
  items.push('查看日志');
  const pick = await vscode.window.showInformationMessage(msg, ...items);
  if (pick === '打开输出目录') {
    if (result && result.outDir) scrape.openOutputDir(result.outDir);
    else scrape.openOutput('cool18');
  }
  if (pick === '查看日志') scrape.showLog();
}

async function offerSetCookie() {
  const pick = await vscode.window.showWarningMessage(
    'Cookie 缺失或已失效：抓取需登录或 R-18 作品需要有效登录 Cookie（账号还需开启“浏览R-18作品”显示设置）。',
    '设置 Cookie', '取消'
  );
  if (pick === '设置 Cookie') vscode.commands.executeCommand('novelToolkit.pixivSetCookie');
}

async function runPixiv(scrape, targets, title, opts = {}, panel) {
  if (!targets.length) {
    vscode.window.showInformationMessage('没有识别到 Pixiv 小说/系列/作者链接或 ID');
    return;
  }
  let msg = null;
  let result = null;
  await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: title || 'Pixiv 抓取', cancellable: true },
    async (progress, token) => {
      const r = await scrape.executePixiv(targets, {
        report: (t) => progress.report({ message: t }),
        finish: (res, m) => { result = res; msg = m; },
      }, token, { force: !!opts.force });
      if (r && typeof r.msg === 'string') {
        msg = r.msg;
      } else if (r) {
        result = r;
        msg = scrape.summarizePixiv(r);
      }
    }
  );
  if (panel && typeof panel.postScrapeState === 'function') panel.postScrapeState();
  if (!msg) return;
  if (result && result.authError) return offerSetCookie();
  const pick = await vscode.window.showInformationMessage(msg, '打开输出目录', '查看日志');
  if (pick === '打开输出目录') {
    if (result && result.outDir) scrape.openOutputDir(result.outDir);
    else scrape.openOutput('pixiv');
  }
  if (pick === '查看日志') scrape.showLog();
}

function formatHistoryDate(iso) {
  const raw = String(iso || '');
  const d = new Date(raw);
  if (!Number.isFinite(d.getTime())) return raw.slice(0, 16).replace('T', ' ');
  const pad = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' +
    pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function registerScrapeCommands({ reg, panel, scrape }) {
  reg('cool18Grab', async () => {
    let input = await collectScrapeInput(true, panel);
    input = await vscode.window.showInputBox({
      prompt: '输入 cool18 帖子链接或帖子 ID。单个链接=自动跟随章节链接爬全本；多个（每行一个）=按顺序抓取',
      value: input,
      ignoreFocusOut: true,
    });
    if (!input) return;
    const entries = parseCool18Entries(input, (m) => scrape.log(m));
    await runCool18(scrape, entries, entries.length === 1, 'cool18 抓取', panel);
  });

  reg('cool18GrabFile', async () => {
    const ed = panel.editor();
    if (!ed) {
      return vscode.window.showInformationMessage('先打开一个含 cool18 链接的文件再运行（每行一个链接或帖子ID）');
    }
    const text = !ed.selection.isEmpty ? ed.document.getText(ed.selection) : ed.document.getText();
    const entries = parseCool18Entries(text, (m) => scrape.log(m));
    await runCool18(scrape, entries, false, 'cool18 抓取（本文件批量·按行顺序）', panel);
  });

  reg('cool18Search', async () => {
    const kw = await vscode.window.showInputBox({
      prompt: '输入书名或作者关键词，搜索 cool18 书屋（结果可多选；选 1 个自动爬全本）',
      ignoreFocusOut: true,
    });
    if (!kw || !kw.trim()) return;
    let results = null;
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: '搜索 cool18：' + kw.trim(), cancellable: true },
      async (progress, token) => {
        results = await scrape.searchCool18(kw.trim(), { token });
      }
    );
    if (!results || !results.length) {
      if (scrape.lastSearchStatus === 'busy') return;
      if (scrape.lastSearchStatus === 'aborted') {
        return vscode.window.showInformationMessage('cool18 搜索已取消');
      }
      if (scrape.lastSearchStatus === 'error') {
        const pick = await vscode.window.showErrorMessage(
          'cool18 搜索失败：' + (scrape.lastSearchError || '未知错误'), '查看日志');
        if (pick === '查看日志') scrape.showLog();
        return;
      }
      return vscode.window.showInformationMessage('没有搜到含「' + kw.trim() + '」的帖子');
    }
    const hasBold = results.some((r) => !!r.isBold);
    const hasNonBold = results.some((r) => !r.isBold);
    const orderedResults = hasBold && hasNonBold
      ? results.map((r, idx) => ({ r, idx })).sort((a, b) => (Number(!!b.r.isBold) - Number(!!a.r.isBold)) || (a.idx - b.idx)).map((x) => x.r)
      : results;
    const items = orderedResults.map((r) => {
      const descParts = [];
      if (r.isBold) descParts.push('主帖');
      else if (hasBold && hasNonBold) descParts.push('回复');
      if (r.author) descParts.push(r.author);
      if (r.date) descParts.push(r.date);
      if (r.size) descParts.push(r.size >= 1024 ? (r.size / 1024).toFixed(1) + 'KB' : r.size + 'B');
      descParts.push('tid ' + r.tid);
      return {
        label: '【tid ' + r.tid + '】' + r.title.slice(0, 60),
        description: descParts.join(' · '),
        tid: r.tid,
        board: r.board || '',
      };
    });
    const picks = await vscode.window.showQuickPick(items, {
      placeHolder: '搜到 ' + items.length + ' 个帖子，可多选后抓取',
      canSelectMany: true,
    });
    if (!picks || !picks.length) return;
    const entries = picks.map((p) => (p.board ? boardBase(p.board) : BBS4) + p.tid);
    await runCool18(scrape, entries, picks.length === 1, 'cool18 抓取（搜索结果）', panel);
  });

  reg('cool18OpenOutput', () => scrape.openOutput('cool18'));

  reg('pixivGrab', async () => {
    let input = await collectScrapeInput(false, panel);
    input = await vscode.window.showInputBox({
      prompt: '输入 Pixiv 小说/系列/作者页链接或作品 ID（可多行多个，兼容 novel/show.php 旧链接）',
      value: input,
      ignoreFocusOut: true,
    });
    if (!input) return;
    await runPixiv(scrape, parsePixivInput(input), 'Pixiv 抓取', {}, panel);
  });

  reg('pixivGrabFile', async () => {
    const ed = panel.editor();
    if (!ed) {
      return vscode.window.showInformationMessage('先打开一个含 Pixiv 链接的 txt 文件再运行');
    }
    const text = !ed.selection.isEmpty ? ed.document.getText(ed.selection) : ed.document.getText();
    await runPixiv(scrape, parsePixivInput(text), 'Pixiv 抓取（本文件批量）', {}, panel);
  });

  reg('pixivGrabUser', async (opts) => {
    const candidate = await collectScrapeInput(false, panel);
    const hasUserUrl = /(?:users\/|(?:users|member)\.php\?(?:[^#\s]*&)?id=|pixiv\.net\/(?:[a-z]{2}\/)?u\/|(?:^|\s)\/u\/)\d+/i.test(candidate);
    const input = await vscode.window.showInputBox({
      prompt: '输入作者主页链接（pixiv.net/users/数字）或作者 ID（可多行）',
      value: hasUserUrl ? candidate : '',
      ignoreFocusOut: true,
    });
    if (!input) return;
    const targets = [];
    const seenIds = new Set();
    for (const rawLine of input.split(/\r?\n/)) {
      const line = rawLine.trim().replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
      if (!line || line.startsWith('#')) continue;
      if (/^\d+(?:[\s,，、;；]+\d+)*$/.test(line)) {
        for (const id of line.split(/[\s,，、;；]+/)) {
          if (id && !seenIds.has(id)) {
            seenIds.add(id);
            targets.push({ type: 'user', id });
          }
        }
      } else {
        for (const target of parsePixivInput(line)) {
          if (target.type === 'user' && !seenIds.has(target.id)) {
            seenIds.add(target.id);
            targets.push(target);
          }
        }
      }
    }
    if (!targets.length) {
      return vscode.window.showInformationMessage('没有识别到 Pixiv 作者主页链接或作者 ID');
    }
    await runPixiv(scrape, targets, 'Pixiv 抓取（作者全量）', opts, panel);
  });

  reg('pixivUpdate', async () => {
    let msg = null;
    let authError = false;
    let updateOutDir = '';
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'Pixiv 增量更新', cancellable: true },
      async (progress, token) => {
        const r = await scrape.pixivUpdate({
          report: (t) => progress.report({ message: t }),
          finish: (_r, m) => { msg = m; },
        }, token);
        if (r && r.authError) authError = true;
        if (r && r.outDir) updateOutDir = r.outDir;
      }
    );
    if (panel && typeof panel.postScrapeState === 'function') panel.postScrapeState();
    if (authError) return offerSetCookie();
    if (!msg) return;
    const pick = await vscode.window.showInformationMessage(msg, '打开输出目录', '查看日志');
    if (pick === '打开输出目录') {
      if (updateOutDir) scrape.openOutputDir(updateOutDir);
      else scrape.openOutput('pixiv');
    }
    if (pick === '查看日志') scrape.showLog();
  });

  reg('pixivSetCookie', async () => {
    const v = await vscode.window.showInputBox({
      prompt: '粘贴 PHPSESSID 值或整段 Cookie（输入 CLEAR 可清除已存私密 Cookie）',
      password: true,
      ignoreFocusOut: true,
    });
    if (v === undefined) return;
    const trimmed = v.trim();
    if (!trimmed) {
      vscode.window.showWarningMessage('未输入内容，Cookie 未更改（若需清除请输入 CLEAR）');
      return;
    }
    if (/[\r\n\x00-\x1f]/.test(trimmed)) {
      return vscode.window.showErrorMessage('Cookie 不能包含换行或控制字符，请只粘贴单行 PHPSESSID 或 Cookie 内容');
    }
    if (trimmed.toUpperCase() === 'CLEAR') {
      const clearRes = await scrape.setCookie('');
      if (clearRes && clearRes.hasLegacyPlaintext && typeof vscode.window.showWarningMessage === 'function') {
        vscode.window.showWarningMessage('已清除私密存储中的 Pixiv Cookie，但设置中仍有明文 Cookie 兜底生效；如需彻底清除，请到设置里删除 novelToolkit.pixivCookie / pixivNovel.cookie');
      } else {
        vscode.window.showInformationMessage('已清除私密存储中的 Pixiv Cookie');
      }
      panel.postScrapeState();
      return;
    }
    const normalizedCookie = trimmed.replace(/^cookie\s*:\s*/i, '').trim();
    if (!normalizedCookie) {
      return vscode.window.showErrorMessage(
        '粘贴的内容不像 PHPSESSID（应为字母数字及 _%.-+~ 组合，长度不少于 16 位）。请确认你复制的是 PHPSESSID 的值');
    }
    const sessionMatch = normalizedCookie.match(/(?:^|[;\s])PHPSESSID=(?:"([^"\s;]+)"|'([^'\s;]+)'|([^;\s]+))/i);
    const sessionVal = sessionMatch ? (sessionMatch[1] || sessionMatch[2] || sessionMatch[3] || '') : '';
    const hasValidSession = !!(sessionVal && /^[0-9A-Za-z_%.\-+~]{16,}$/.test(sessionVal));
    if (!hasValidSession) {
      if (/^uids=/i.test(normalizedCookie) || /^eyJ/.test(normalizedCookie)) {
        return vscode.window.showErrorMessage(
          '你粘贴的是广告追踪 Cookie（uids=...），不是 PHPSESSID。'
          + '请重新操作：F12 → Application → Cookies → pixiv.net → 找到名字为 PHPSESSID 的行 → 复制其 Value 值');
      }
      // 与 pixiv/fetcher.js extractCookie 保持一致：兼容引号包裹或尾随误粘分号的裸 PHPSESSID
      let bareVal = normalizedCookie.replace(/;+$/, '').trim();
      if ((bareVal.startsWith('"') && bareVal.endsWith('"')) || (bareVal.startsWith("'") && bareVal.endsWith("'"))) {
        bareVal = bareVal.slice(1, -1).trim();
      }
      if (/PHPSESSID=/i.test(normalizedCookie) || !/^[0-9A-Za-z_%.\-+~]{16,}$/.test(bareVal)) {
        return vscode.window.showErrorMessage(
          '粘贴的内容不像 PHPSESSID（应为字母数字及 _%.-+~ 组合，长度不少于 16 位）。请确认你复制的是 PHPSESSID 的值');
      }
    }
    await scrape.setCookie(normalizedCookie);
    vscode.window.showInformationMessage('Cookie 已保存（VSCode 私密存储，不写入明文配置）。提示：与旧版独立插件的 Cookie 存储不互通，首次使用需重新粘贴一次');
    panel.postScrapeState();
  });

  reg('pixivOpenOutput', () => scrape.openOutput('pixiv'));
  reg('showScrapeLog', () => scrape.showLog());

  reg('showHistory', async () => {
    const list = scrape.getHistory();
    if (!list.length) {
      return vscode.window.showInformationMessage('还没有抓取记录（抓取成功后会自动记录，保留最近 50 条）');
    }
    const items = list.map((h) => ({
      label: formatHistoryDate(h.date) + '　' + h.label,
      description: h.kind,
      detail: h.outDir,
      outDir: h.outDir,
    }));
    items.push({
      label: '$(trash) 清空抓取历史…',
      description: '清除全部历史记录（不删除已下载文件）',
      clearAction: true,
    });
    const pick = await vscode.window.showQuickPick(items, {
      placeHolder: '最近 ' + list.length + ' 次抓取，选择条目打开其输出目录',
    });
    if (!pick) return;
    if (pick.clearAction) {
      const confirm = typeof vscode.window.showWarningMessage === 'function'
        ? await vscode.window.showWarningMessage(
            '确定清空全部 ' + list.length + ' 条抓取历史记录吗？（不会删除已下载的小说文件）',
            '确认清空',
            '取消'
          )
        : '确认清空';
      if (confirm === '确认清空' && typeof scrape.clearHistory === 'function') {
        await scrape.clearHistory();
        vscode.window.showInformationMessage('已清空抓取历史记录');
      }
      return;
    }
    if (pick.outDir) {
      scrape.openOutputDir(pick.outDir, { createIfMissing: false });
    }
  });

  reg('scrapeCancel', () => {
    if (!scrape.cancel()) {
      vscode.window.showInformationMessage('当前没有正在运行的抓取');
    }
  });
}

module.exports = { registerScrapeCommands };
