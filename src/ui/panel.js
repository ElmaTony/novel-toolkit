'use strict';

const vscode = require('vscode');
const chapters = require('../engine/chapters');
const { buildPanelHtml } = require('./panel-html');
const { parseEntries: parseCool18Entries } = require('../engine/cool18/parse');
const { parseInput: parsePixivInput } = require('../engine/pixiv/parseInput');
const { RUNNABLE, HOST_COMMANDS } = require('./messages');
const { AnalysisWorker, isLargeDocument, documentCharLength } = require('../engine/analysis-worker');
const { isDocEditor, leadingWhitespaceLength, isUriOpenInTabs, findTabViewColumn, readDocLines } = require('../core/doc');

// RUNNABLE / HOST_COMMANDS 集中定义在 ./messages

// 工具面板（Webview）: 整理标签（按钮+章节列表）+ 抓取标签（cool18/Pixiv）
class PanelManager {
  constructor(context, checker, scrape) {
    this.context = context;
    this.checker = checker;
    this.scrape = scrape;
    this.panel = null;
    this.lastEditor = null;
    this.updateTimer = null;
    this.cursorTimer = null;
    this.cursorLine = -1;
    this.lastRenderedDirty = null;
    this.scrapeStateSeq = 0;
    this.updateSeq = 0;
    this.disposed = false;
    this.chapterCache = new WeakMap();
    this.analysis = new AnalysisWorker();
    context.subscriptions.push({ dispose: () => { this.disposed = true; clearTimeout(this.updateTimer); clearTimeout(this.cursorTimer); this.analysis.dispose(); if (this.panel) this.panel.dispose(); } });
    scrape.onTask = (running, text) => this.postTask(running, text);
    scrape.onStateChange = () => this.postScrapeState();

    const btn = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 99);
    btn.name = '小说工具箱面板';
    btn.text = '$(book) 小说工具箱';
    btn.tooltip = '打开小说工具箱面板（整理 + 抓取 + 章节列表）';
    btn.command = 'novelToolkit.panel';
    btn.show();
    context.subscriptions.push(btn);

    this.cancelItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 98);
    this.cancelItem.name = '小说工具箱取消任务';
    this.cancelItem.text = '$(sync~spin) 抓取中…';
    this.cancelItem.tooltip = '点击取消当前抓取任务';
    this.cancelItem.command = 'novelToolkit.scrapeCancel';
    this.cancelItem.hide();
    context.subscriptions.push(this.cancelItem);
  }

  // 面板按钮始终作用于最近编辑的文稿文件（忽略 output/debug 等非文稿面板）
  editor() {
    const active = vscode.window.activeTextEditor;
    if (isDocEditor(active)) return active;
    if (isDocEditor(this.lastEditor)) {
      const uri = this.lastEditor.document.uri;
      if (!uri || isUriOpenInTabs(uri, vscode.window.tabGroups, vscode.window.visibleTextEditors)) {
        return this.lastEditor;
      }
      this.lastEditor = null;
    }
    const visible = Array.isArray(vscode.window.visibleTextEditors) ? vscode.window.visibleTextEditors : [];
    for (const ed of visible) {
      if (isDocEditor(ed)) {
        this.lastEditor = ed;
        return ed;
      }
    }
    return null;
  }

  reveal() {
    if (this.panel) {
      this.panel.reveal();
      if (this.updateTimer) {
        clearTimeout(this.updateTimer);
        this.updateTimer = null;
      }
      this.update().catch(error => !this.disposed && this.scrape.log('面板更新失败: ' + error.message));
      this.postScrapeState();
      return;
    }
    this.panel = vscode.window.createWebviewPanel(
      'novelToolkitPanel',
      '小说工具箱',
      vscode.ViewColumn.Beside,
      { enableScripts: true, retainContextWhenHidden: true }
    );
    this.panel.webview.html = buildPanelHtml();
    this.panel.onDidDispose(() => {
      this.panel = null;
      if (this.updateTimer) {
        clearTimeout(this.updateTimer);
        this.updateTimer = null;
      }
      if (this.cursorTimer) {
        clearTimeout(this.cursorTimer);
        this.cursorTimer = null;
      }
    }, null, this.context.subscriptions);
    this.panel.webview.onDidReceiveMessage((msg) => {
      Promise.resolve(this.handle(msg)).catch((error) => {
        const message = (error && error.message) || String(error);
        if (this.scrape && this.scrape.log) this.scrape.log('面板消息处理失败: ' + message);
        this.postNotice('操作失败：' + message);
      });
    });
    this.update().catch(error => this.scrape.log('面板更新失败: ' + error.message));
    this.postScrapeState();
  }

  post(msg) {
    if (this.panel) {
      this.panel.webview.postMessage(msg);
    }
  }

  postTask(running, text) {
    this.post({ type: 'task', running, text: text || '' });
    if (running) {
      const t = text || '抓取中…';
      this.cancelItem.text = '$(sync~spin) 抓取中：' + (t.length > 20 ? t.slice(0, 20) + '…' : t) + '（取消）';
      this.cancelItem.tooltip = '点击取消当前任务：' + t;
      this.cancelItem.show();
    } else {
      this.cancelItem.hide();
    }
  }

  postNotice(text) {
    if (this.scrape.busy) {
      this.postTask(true, this.scrape.taskText || text || '已有抓取任务进行中，请等它完成或先取消');
      return;
    }
    this.scrape.taskText = text || '';
    this.postTask(false, text);
  }

  postScrapeState() {
    if (!this.panel || this.disposed) {
      return;
    }
    const seq = ++this.scrapeStateSeq;
    const st = this.scrape.snapshot();
    this.scrape.pixivCookie().then((c) => {
      if (seq !== this.scrapeStateSeq || !this.panel || this.disposed) return;
      st.busy = this.scrape.busy;
      st.taskText = this.scrape.taskText || '';
      st.cookieSet = !!c;
      st.cookieLen = c.length;
      this.post({ type: 'scrapeState', state: st });
    }, () => {
      if (seq !== this.scrapeStateSeq || !this.panel || this.disposed) return;
      st.busy = this.scrape.busy;
      st.taskText = this.scrape.taskText || '';
      st.cookieSet = false;
      this.post({ type: 'scrapeState', state: st });
    });
  }

  _panelReporter() {
    const syncedByOnTask = this.scrape && typeof this.scrape.onTask === 'function';
    return {
      report: (t) => { if (!syncedByOnTask) this.postTask(true, t); },
      finish: (res, m) => {
        if (!syncedByOnTask || (!res && this.scrape.taskText !== (m || ''))) {
          this.postNotice(m || '');
        }
      },
    };
  }

  async handle(msg) {
    if (!msg || typeof msg.command !== 'string') {
      return;
    }
    if (msg.command !== 'run' && !HOST_COMMANDS.includes(msg.command)) {
      return; // 未定义的消息一律忽略（协议见 ./messages）
    }
    if (msg.command === 'run' && RUNNABLE.includes(msg.name)) {
      if (msg.name === 'pixivGrabUser') {
        await vscode.commands.executeCommand('novelToolkit.pixivGrabUser', { force: !!msg.force });
      } else {
        await vscode.commands.executeCommand('novelToolkit.' + msg.name);
      }
      return;
    }
    if (msg.command === 'refresh') {
      if (msg.scope !== 'scrape') {
        this.update().catch(error => this.scrape.log('面板更新失败: ' + error.message));
      }
      this.postScrapeState();
      return;
    }
    if (msg.command === 'chapter' && Number.isInteger(msg.line) && msg.line >= 0) {
      if (this.jump(msg.line) === false) {
        if (vscode.window && typeof vscode.window.setStatusBarMessage === 'function') {
          vscode.window.setStatusBarMessage('原文档已关闭或行数已变化，正在刷新目录…', 3500);
        }
        this.scheduleUpdate(0);
      }
      return;
    }
    if (msg.command === 'openSettings') {
      const extId = (this.context && this.context.extension && this.context.extension.id) || 'localtools.novel-toolkit';
      await vscode.commands.executeCommand('workbench.action.openSettings', '@ext:' + extId);
      return;
    }
    if (msg.command === 'scrapePreview') {
      const kind = msg.kind;
      const rawText = String(msg.text || '');
      const items = kind === 'cool18'
        ? parseCool18Entries(rawText)
        : parsePixivInput(rawText);
      let detail;
      let state = 'idle';
      if (kind === 'cool18') {
        if (items.length === 1) {
          state = 'match';
          detail = '识别到 1 个帖子（点「爬全本」自动跟随章节链，或「按列表批量」仅抓本帖）';
        } else if (items.length > 1) {
          state = 'match';
          detail = '识别到 ' + items.length + ' 个帖子（点「按列表批量」按顺序抓取；「爬全本」仅从第 1 条出发）';
        } else if (/pixiv\.net|novel\/|users\/|(?:users|member)\.php|(?:^|\/)(?:n|u)\/\d+/i.test(rawText) && parsePixivInput(rawText).length > 0) {
          state = 'warn';
          detail = '检测到 Pixiv 链接，请切换到「Pixiv 小说」来源';
        } else {
          detail = '（粘贴 cool18 链接或帖子 ID，每行一个）';
        }
      } else {
        const c = { novel: 0, series: 0, user: 0 };
        items.forEach((t) => { c[t.type]++; });
        const parts = [];
        if (c.novel) parts.push('单篇 ' + c.novel);
        if (c.series) parts.push('系列 ' + c.series);
        if (c.user) parts.push('作者 ' + c.user);
        if (items.length) {
          state = 'match';
          detail = '识别到：' + parts.join(' · ');
        } else if (/cool18\.com|(?<![a-zA-Z0-9_])tid=\d+/i.test(rawText)) {
          state = 'warn';
          detail = '检测到 cool18 链接，请切换到「cool18 书屋」来源';
        } else {
          detail = '（支持 novel/series/users 链接和裸 ID）';
        }
      }
      this.post({ type: 'scrapePreview', kind, text: detail, state, ...(msg.reqId !== undefined ? { reqId: msg.reqId } : {}) });
      return;
    }
    if (msg.command === 'cool18Grab') {
      const logFn = (m) => this.scrape && this.scrape.log && this.scrape.log(m);
      const entries = parseCool18Entries(String(msg.text || ''), logFn);
      if (this.scrape.busy) {
        this.postNotice('已有抓取任务进行中，请等它完成或先取消');
        return;
      }
      if (!entries.length) {
        this.postNotice('没有识别到 cool18 帖子链接或 ID（每行一个）');
        return;
      }
      await this.scrape.cool18(entries, {
        deep: typeof msg.deep === 'boolean' ? msg.deep : entries.length === 1,
        reporter: this._panelReporter(),
      });
      this.postScrapeState();
      return;
    }
    if (msg.command === 'cool18GrabFile') {
      const ed = this.editor();
      if (!ed) {
        this.postNotice('先打开一个含 cool18 链接的文件再点（每行一个链接或帖子 ID）');
        return;
      }
      const text = !ed.selection.isEmpty ? ed.document.getText(ed.selection) : ed.document.getText();
      const logFn = (m) => this.scrape && this.scrape.log && this.scrape.log(m);
      const entries = parseCool18Entries(text, logFn);
      if (this.scrape.busy) {
        this.postNotice('已有抓取任务进行中，请等它完成或先取消');
        return;
      }
      if (!entries.length) {
        this.postNotice('当前文件里没有识别到 cool18 链接或帖子 ID');
        return;
      }
      await this.scrape.cool18(entries, {
        deep: false,
        reporter: this._panelReporter(),
      });
      this.postScrapeState();
      return;
    }
    if (msg.command === 'pixivGrab') {
      const targets = parsePixivInput(String(msg.text || ''));
      if (this.scrape.busy) {
        this.postNotice('已有抓取任务进行中，请等它完成或先取消');
        return;
      }
      if (!targets.length) {
        this.postNotice('没有识别到 Pixiv 小说/系列/作者链接或 ID');
        return;
      }
      const r = await this.scrape.executePixiv(targets, this._panelReporter(), undefined, { force: !!msg.force });
      if (r && r.authError) {
        this.postNotice('Cookie 缺失或已失效 —— 点「管理 Cookie」设置后重试');
        vscode.commands.executeCommand('novelToolkit.pixivSetCookie');
      }
      this.postScrapeState();
      return;
    }
    if (msg.command === 'pixivGrabFile') {
      const ed = this.editor();
      if (!ed) {
        this.postNotice('先打开一个含 Pixiv 链接的 txt 文件再点');
        return;
      }
      const text = !ed.selection.isEmpty ? ed.document.getText(ed.selection) : ed.document.getText();
      const targets = parsePixivInput(text);
      if (this.scrape.busy) {
        this.postNotice('已有抓取任务进行中，请等它完成或先取消');
        return;
      }
      if (!targets.length) {
        this.postNotice('当前文件里没有识别到 Pixiv 小说/系列/作者链接或 ID');
        return;
      }
      const r = await this.scrape.executePixiv(targets, this._panelReporter(), undefined, { force: !!msg.force });
      if (r && r.authError) {
        this.postNotice('Cookie 缺失或已失效 —— 点「管理 Cookie」设置后重试');
        vscode.commands.executeCommand('novelToolkit.pixivSetCookie');
      }
      this.postScrapeState();
      return;
    }
    if (msg.command === 'pixivCancel') {
      if (!this.scrape.cancel()) {
        this.postNotice('当前没有正在运行的抓取');
      } else {
        this.postTask(true, '正在取消，等待当前步骤结束…');
      }
      return;
    }
    if (msg.command === 'openSeriesDir') {
      if (this.scrape && typeof this.scrape.openSeriesOutput === 'function') {
        this.scrape.openSeriesOutput(String(msg.id || ''));
      }
      return;
    }
    if (msg.command === 'renameFile') {
      await vscode.commands.executeCommand('novelToolkit.renameFile');
      return;
    }
  }

  jump(line, opts = {}, fallbackDoc = null) {
    const requestedDoc = (opts && opts.doc) || fallbackDoc;
    const ed = this.editor();
    const doc = requestedDoc || (ed && ed.document);
    if (!doc || doc.isClosed || line < 0 || line >= doc.lineCount) {
      return false;
    }
    let viewColumn = opts && opts.viewColumn !== undefined ? opts.viewColumn : undefined;
    if (viewColumn === undefined) {
      if (Array.isArray(vscode.window.visibleTextEditors)) {
        const match = vscode.window.visibleTextEditors.find((ve) => ve && ve.document === doc);
        if (match && match.viewColumn !== undefined) viewColumn = match.viewColumn;
      }
      if (viewColumn === undefined && doc.uri && vscode.window.tabGroups) {
        viewColumn = findTabViewColumn(doc.uri, vscode.window.tabGroups);
      }
      if (viewColumn === undefined && ed && ed.document === doc) {
        viewColumn = ed.viewColumn;
      }
    }
    const preserveFocus = opts && opts.preserveFocus !== undefined ? !!opts.preserveFocus : true;
    vscode.window.showTextDocument(doc, {
      viewColumn,
      preserveFocus,
    }).then((shown) => {
      if (!shown || !shown.document || shown.document.isClosed || line < 0 || line >= shown.document.lineCount) {
        return;
      }
      if (isDocEditor(shown)) {
        this.lastEditor = shown;
      }
      const col = leadingWhitespaceLength(shown.document.lineAt(line));
      const pos = new vscode.Position(line, col);
      shown.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
      shown.selection = new vscode.Selection(pos, pos);
      if (this.cursorTimer) {
        clearTimeout(this.cursorTimer);
        this.cursorTimer = null;
      }
      this.cursorLine = line;
      this.postCursor();
    }, () => {});
    return true;
  }

  chapterEntries(doc) {
    const pattern = vscode.workspace.getConfiguration('novelToolkit').get('chapterPattern');
    const version = doc.version;
    const cached = this.chapterCache.get(doc);
    if (version !== undefined && cached && cached.version === version && cached.pattern === pattern) return cached.entries;
    let entries;
    if (isLargeDocument(doc)) {
      const text = typeof doc.getText === 'function'
        ? doc.getText()
        : Array.from({ length: doc.lineCount }, (_, i) => doc.lineAt(i).text).join('\n');
      entries = this.analysis.run('chapters', { text, pattern }).catch((error) => {
        const cur = this.chapterCache.get(doc);
        if (cur && cur.entries === entries) this.chapterCache.delete(doc);
        throw error;
      });
    } else {
      entries = chapters.chapterEntries(readDocLines(doc), pattern);
    }
    if (version !== undefined) this.chapterCache.set(doc, { version, pattern, entries, enriched: null });
    return entries;
  }

  _readCheckPrefs() {
    let shortEnabled = true;
    let quoteEnabled = true;
    let autoEnabled = true;
    try {
      if (vscode.workspace && typeof vscode.workspace.getConfiguration === 'function') {
        const cCfg = vscode.workspace.getConfiguration('novelToolkit');
        if (cCfg && typeof cCfg.get === 'function') {
          shortEnabled = cCfg.get('shortLineCheck', true) !== false;
          quoteEnabled = cCfg.get('quotePairCheck', true) !== false;
          autoEnabled = cCfg.get('enabled', true) !== false;
        }
      }
    } catch (_) { /* ignore */ }
    return { shortEnabled, quoteEnabled, autoEnabled };
  }

  async update() {
    if (!this.panel) {
      return;
    }
    const seq = ++this.updateSeq;
    const ed = this.editor();
    if (!ed) {
      this.lastRenderedDirty = false;
      this.cursorLine = -1;
      const { shortEnabled, quoteEnabled, autoEnabled } = this._readCheckPrefs();
      this.post({
        type: 'update', fileName: '（没有打开的文件）', docKey: '', chapters: [],
        lineCount: 0, charCount: 0,
        wsCount: -1, midCount: -1, shortCount: -1, quoteCount: -1,
        silenced: false, pending: false, failed: false, chaptersFailed: false,
        shortEnabled, quoteEnabled, autoEnabled,
        hasDocument: false, dirty: false, canCheck: false
      });
      return;
    }
    const doc = ed.document;
    this.cursorLine = ed.selection.active.line;
    const version = doc.version;
    let entries;
    let chaptersFailed = false;
    try {
      entries = this.chapterEntries(doc);
      if (entries && entries.then) entries = await entries;
    } catch (err) {
      chaptersFailed = true;
      if (this.scrape && this.scrape.log) {
        this.scrape.log('章节目录分析失败: ' + ((err && err.message) || err));
      }
      entries = [];
    }
    const curEd = this.editor();
    if (seq !== this.updateSeq || doc.isClosed || doc.version !== version || !curEd || curEd.document !== doc) return;
    this.cursorLine = curEd.selection.active.line;
    const pattern = vscode.workspace.getConfiguration('novelToolkit').get('chapterPattern');
    const cached = version !== undefined ? this.chapterCache.get(doc) : null;
    let chs;
    if (cached && cached.version === version && cached.pattern === pattern && Array.isArray(cached.enriched)) {
      chs = cached.enriched;
    } else {
      chs = entries.map(e => ({
        line: e.line,
        title: e.title,
        kind: e.kind,
        num: e.kind === 'volume' ? null : chapters.chapterNumber(e.title),
      }));
      if (version !== undefined) {
        const curCache = this.chapterCache.get(doc);
        if (curCache && curCache.version === version && curCache.pattern === pattern) {
          curCache.enriched = chs;
        }
      }
    }
    let fileName;
    if (doc.isUntitled) {
      fileName = '未保存文件';
    } else {
      fileName = doc.fileName.replace(/^.*[\\/]/, '');
    }
    let wsCount = -1;
    let midCount = -1;
    let shortCount = -1;
    let quoteCount = -1;
    let silencedFlag = false;
    let pendingFlag = false;
    let failedFlag = false;
    const { shortEnabled, quoteEnabled } = this._readCheckPrefs();
    const canCheck = typeof this.checker.canCheck === 'function'
      ? this.checker.canCheck(doc)
      : (typeof this.checker.appliesTo === 'function' ? this.checker.appliesTo(doc) : false);
    const autoEnabled = typeof this.checker.appliesTo === 'function' ? this.checker.appliesTo(doc) : canCheck;
    if (canCheck) {
      const c = this.checker.counts(doc.uri);
      silencedFlag = !!c.silenced;
      pendingFlag = !!c.pending;
      failedFlag = !!c.failed;
      if (c.ready !== false && (autoEnabled || c.ready === true)) {
        wsCount = c.ws;
        midCount = c.mid;
        shortCount = c.short;
        quoteCount = c.quote;
      }
    }
    this.lastRenderedDirty = !!doc.isDirty;
    const docKey = doc.uri && typeof doc.uri.toString === 'function' ? doc.uri.toString() : (doc.fileName || fileName);
    const lineCount = Number.isInteger(doc.lineCount) ? Math.max(0, doc.lineCount) : 0;
    const charCount = (typeof doc.offsetAt === 'function' || !isLargeDocument(doc))
      ? documentCharLength(doc)
      : -1;
    this.post({
      type: 'update',
      fileName: fileName,
      docKey,
      lineCount,
      charCount,
      chapters: chs,
      wsCount: wsCount,
      midCount: midCount,
      shortCount: shortCount,
      quoteCount: quoteCount,
      silenced: silencedFlag,
      pending: pendingFlag,
      failed: failedFlag,
      chaptersFailed,
      shortEnabled,
      quoteEnabled,
      autoEnabled,
      hasDocument: true,
      dirty: doc.isDirty,
      canCheck
    });
    this.postCursor();
  }

  onCursor(line) {
    this.cursorLine = line;
    if (!this.panel) {
      return;
    }
    if (this.cursorTimer) {
      clearTimeout(this.cursorTimer);
    }
    this.cursorTimer = setTimeout(() => {
      this.cursorTimer = null;
      this.postCursor();
    }, 150);
  }

  postCursor() {
    if (this.panel) {
      this.panel.webview.postMessage({ type: 'cursor', line: this.cursorLine });
    }
  }

  scheduleUpdate(delayMs = 280) {
    if (!this.panel) {
      return;
    }
    const wait = Number.isFinite(Number(delayMs)) ? Math.max(0, Number(delayMs)) : 280;
    if (this.updateTimer) {
      clearTimeout(this.updateTimer);
    }
    this.updateTimer = setTimeout(() => {
      this.updateTimer = null;
      this.update().catch(error => this.scrape.log && this.scrape.log('面板更新失败: ' + error.message));
    }, wait);
  }
}

module.exports = { PanelManager };
