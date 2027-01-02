'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { createRequire } = require('module');
let passed = 0;
const eq = (actual, expected, label) => { assert.deepStrictEqual(actual, expected, label); passed++; };

function load(file, overrides) {
  const filename = path.join(__dirname, '..', file);
  const requireLocal = createRequire(filename);
  const module = { exports: {} };
  const script = vm.runInThisContext('(function(require,module,exports){\n' + fs.readFileSync(filename, 'utf8') + '\n})', { filename });
  script((id) => Object.prototype.hasOwnProperty.call(overrides, id) ? overrides[id] : requireLocal(id), module, module.exports);
  return module.exports;
}

async function main() {
  const executed = [];
  const messages = [];
  const lines = ['第一章 风起', '　　正文。', '第二章 雨停之前'];
  const editor = {
    selection: { active: { line: 2 } },
    document: { lineCount: lines.length, lineAt: (line) => ({ text: lines[line] }), fileName: 'demo.txt', isDirty: true },
  };
  const config = { get: (_key, fallback) => fallback };
  const vscode = {
    window: {
      activeTextEditor: editor,
      createStatusBarItem: () => ({ show() {}, hide() {} }),
      createOutputChannel: () => ({ appendLine() {}, show() {} }),
    },
    workspace: { getConfiguration: () => config },
    commands: { executeCommand: (...args) => executed.push(args) },
    StatusBarAlignment: { Right: 1 },
  };
  const context = { subscriptions: [], globalState: { get: (_key, fallback) => fallback, update() {} } };
  const { parseEntries: parseCool18Entries } = require('../src/engine/cool18/parse');
  const { parseInput: parsePixivInput } = require('../src/engine/pixiv/parseInput');
  const { PanelManager } = load('src/ui/panel.js', {
    vscode,
    '../service/scrape': { parseCool18Entries, parsePixivInput },
  });
  const checker = { appliesTo: () => true, counts: () => ({ ws: 1, mid: 2, short: 0, quote: 0, silenced: false }) };
  const panel = new PanelManager(context, checker, {});
  panel.panel = { webview: { postMessage: (message) => messages.push(message) } };
  panel.update();
  const update = messages.find((message) => message.type === 'update');
  eq(update.midCount, 2, '宿主推送正文空格计数');
  eq(update.wsCount, 1, '宿主保留行首空白计数');
  eq(update.dirty, true, '宿主推送真实保存状态');
  eq(update.hasDocument, true, '宿主推送文稿可用状态');
  eq(messages.find((message) => message.type === 'cursor').line, 2, '首次更新即定位当前章节');
  await panel.handle({ command: 'openSettings' });
  eq(executed.pop(), ['workbench.action.openSettings', '@ext:localtools.novel-toolkit'], '设置按钮打开本插件设置');
  await panel.handle({ command: 'run', name: 'convertToUtf8' });
  eq(executed.length, 0, '已删除的转码命令不能由面板执行');
  let resolveCookie;
  const asynchronousScrape = { busy: false, taskText: '', snapshot: () => ({ busy: false, taskText: '' }), pixivCookie: () => new Promise((resolve) => { resolveCookie = resolve; }) };
  panel.scrape = asynchronousScrape;
  panel.postScrapeState();
  asynchronousScrape.busy = true;
  asynchronousScrape.taskText = '4/8 正在保存';
  resolveCookie('');
  await Promise.resolve();
  eq(messages[messages.length - 1].state.busy, true, '异步 Cookie 读取不会把新任务覆盖为空闲');
  eq(messages[messages.length - 1].state.taskText, '4/8 正在保存', '异步快照使用最新任务文本');
  editor.document.isClosed = true;
  panel.lastEditor = editor;
  panel.update();
  eq(messages[messages.length - 1].hasDocument, false, '关闭的文稿不再作为操作目标');

  // 运行中再点抓取不破坏 running=true 与取消按钮；空闲校验失败后刷新不抹掉提示
  const busyScrape = { busy: true, taskText: '3/9 正在抓取', snapshot: () => ({ busy: true, taskText: '3/9 正在抓取' }), pixivCookie: async () => '' };
  panel.scrape = busyScrape;
  messages.length = 0;
  await panel.handle({ command: 'cool18Grab', text: '123456' });
  eq(messages[messages.length - 1], { type: 'task', running: true, text: '3/9 正在抓取' }, '任务运行中重复触发不隐藏取消状态');
  const idleScrape = { busy: false, taskText: '', snapshot: () => ({ busy: false, taskText: idleScrape.taskText }), pixivCookie: async () => '' };
  panel.scrape = idleScrape;
  await panel.handle({ command: 'cool18Grab', text: '' });
  eq(idleScrape.taskText.includes('没有识别到 cool18'), true, '空闲校验失败同步写入 taskText，避免 refresh 擦除');

  // 大文件后台章节分析失败后不缓存 rejected Promise
  let chapterAttempt = 0;
  panel.analysis = {
    run: () => ++chapterAttempt === 1 ? Promise.reject(new Error('临时故障')) : Promise.resolve([{ line: 0, title: '第一章', kind: 'chapter' }]),
    dispose() {},
  };
  const bigDoc = { version: 1, lineCount: 9000, lineAt: () => ({ text: '正文' }), isClosed: false };
  await assert.rejects(panel.chapterEntries(bigDoc), /临时故障/); passed++;
  eq((await panel.chapterEntries(bigDoc)).length, 1, '章节后台分析失败后清理缓存并可重试成功');

  const { ScrapeManager } = load('src/service/scrape.js', { vscode });
  const manager = new ScrapeManager(context);
  const tasks = [];
  manager.onTask = (running, text) => tasks.push({ running, text });
  manager.cool18OutputRoot = () => 'unused';
  manager.pixivOutputRoot = () => 'unused';
  manager.pixivCookie = async () => '';
  manager.buildCool18 = () => ({ proxy: '', async scrape(_entries, options) {
    options.onProgress('[1/1] 完成');
    return { count: 1, outDir: 'unused', missing: [], failed: [] };
  } });
  const cool = await manager.cool18(['tid=1'], { deep: false });
  eq(tasks[0].running, true, '命令启动 cool18 立即同步运行状态');
  eq(tasks[tasks.length - 1], { running: false, text: cool.msg }, 'cool18 结束后同步结果并关闭取消状态');
  eq(manager.busy, false, 'cool18 任务结束后释放闸门');
  tasks.length = 0;
  const manifest = { novels: {}, series: { 1: { title: '示例系列', count: 1 } } };
  manager.buildPixivCore = () => ({ writer: { manifest }, async downloadNovel(_id, ctx) {
    ctx.onProgress(1, 2, '正在下载');
    return { type: 'novel', title: '示例单篇', skipped: false };
  }, async checkUpdates() { return []; } });
  const reporter = { report() {}, finish() {} };
  const pixiv = await manager.executePixiv([{ type: 'novel', id: '1' }], reporter);
  eq(tasks[0].running, true, '命令启动 Pixiv 立即同步运行状态');
  eq(tasks[tasks.length - 1].running, false, 'Pixiv 完成后同步停止状态');
  eq(tasks[tasks.length - 1].text, manager.summarizePixiv(pixiv), 'Pixiv 结果保持可见');
  eq(manager.snapshot().taskText, tasks[tasks.length - 1].text, '快照保留任务结果，不覆盖成空闲');
  manager.active = { label: 'test' };
  manager.task(true, '4/8 正在保存');
  eq(manager.snapshot().taskText, '4/8 正在保存', '编辑器更新时快照保留真实任务进度');
  manager.active = null;
  tasks.length = 0;
  await manager.pixivUpdate(reporter);
  eq(tasks[0].running, true, '系列更新同步开始状态');
  eq(tasks[tasks.length - 1].running, false, '系列更新同步结束状态');

  // openSeriesDir 宿主转发与系列/历史管理
  const openedSeries = [];
  panel.scrape = { openSeriesOutput: (id) => openedSeries.push(id) };
  await panel.handle({ command: 'openSeriesDir', id: '777' });
  eq(openedSeries, ['777'], '面板 openSeriesDir 转发系列 ID 至 ScrapeManager');

  // pixivUpdate 新增章节写入历史 + emptyManifestMsg 同步状态 + clearHistory
  let historyState = [];
  const histManager = new ScrapeManager({
    subscriptions: [],
    globalState: {
      get: (_k, d) => (historyState.length ? historyState : d),
      update: async (_k, v) => { historyState = v; },
    },
  });
  histManager.pixivOutputRoot = () => 'unused-hist';
  histManager.pixivCookie = async () => '';
  const histTasks = [];
  histManager.onTask = (r, t) => histTasks.push({ r, t });
  histManager.buildPixivCore = () => ({ writer: { manifest: { novels: {}, series: {} } } });
  await histManager.pixivUpdate({ report() {}, finish() {} });
  eq(histTasks[histTasks.length - 1], { r: false, t: 'manifest 里还没有已抓系列记录，先抓一个系列吧' }, 'pixivUpdate 空 manifest 同步更新任务栏提示');
  histManager.buildPixivCore = () => ({
    writer: { manifest: { novels: {}, series: { 10: { title: 'S', count: 2, dir: 'A [1]/S [10]' } } }, safePath: (p) => path.resolve('unused-hist', p) },
    checkUpdates: async () => ({ updates: [{ id: '10', title: 'S', oldCount: 1, newCount: 2, saved: 1, failures: 0 }], failures: [] }),
  });
  await histManager.pixivUpdate({ report() {}, finish() {} });
  eq(historyState.length, 1, 'pixivUpdate 新增章节计入抓取历史');
  eq(historyState[0].outDir, path.resolve('unused-hist', 'A [1]/S [10]'), '单系列增量更新历史精准记录系列目录');
  await histManager.clearHistory();
  eq(historyState.length, 0, 'clearHistory 正确清空历史记录');

  // v0.20.7 幽灵标签清理、jump 指定文档同步光标、无文档状态重置、cool18 预览文案与章节失败下发
  {
    const ghostMsgs = [];
    const ghostDoc1 = {
      uri: { scheme: 'file', toString: () => 'file:///ghost1.txt' },
      version: 1, lineCount: 2, isClosed: false, isDirty: false, fileName: 'ghost1.txt',
      lineAt: (i) => ({ text: i === 0 ? '第一章 始' : '　　正文', firstNonWhitespaceCharacterIndex: 0 }),
    };
    const ghostDoc2 = {
      uri: { scheme: 'file', toString: () => 'file:///ghost2.txt' },
      version: 1, lineCount: 2, isClosed: false, isDirty: false, fileName: 'ghost2.txt',
      lineAt: (i) => ({ text: i === 0 ? '第二章 续' : '　　内容', firstNonWhitespaceCharacterIndex: 0 }),
    };
    const ghostEd1 = { document: ghostDoc1, viewColumn: 1, selection: { active: { line: 0 } }, revealRange() {} };
    const ghostEd2 = { document: ghostDoc2, viewColumn: 1, selection: { active: { line: 0 } }, revealRange() {} };
    const ghostTabs = [{ input: { uri: ghostDoc1.uri } }];
    const ghostVisible = [];
    const ghostVs = {
      window: {
        activeTextEditor: undefined,
        tabGroups: { all: [{ tabs: ghostTabs }] },
        visibleTextEditors: ghostVisible,
        createStatusBarItem: () => ({ show() {}, hide() {} }),
        showTextDocument: async (d) => (d === ghostDoc2 ? ghostEd2 : ghostEd1),
      },
      workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
      Position: function (l, c) { this.line = l; this.character = c; },
      Range: function (a, b) { this.start = a; this.end = b; },
      Selection: function (a, b) { this.anchor = a; this.active = b; },
      TextEditorRevealType: { InCenterIfOutsideViewport: 2 },
      StatusBarAlignment: { Right: 1 },
    };
    const { PanelManager: GhostPanel } = load('src/ui/panel.js', {
      vscode: ghostVs,
      '../service/scrape': { parseCool18Entries, parsePixivInput },
    });
    const gp = new GhostPanel({ subscriptions: [] }, {
      canCheck: () => true,
      appliesTo: () => true,
      counts: () => ({ ws: 0, mid: 0, short: 0, quote: 0, silenced: false, pending: true, failed: true }),
    }, { log() {}, snapshot: () => ({}), pixivCookie: async () => '' });
    gp.panel = { webview: { postMessage: (m) => ghostMsgs.push(m) } };
    gp.lastEditor = ghostEd1;
    eq(gp.editor(), ghostEd1, '标签仍在 tabGroups 中时保留后台 lastEditor');
    ghostTabs.length = 0;
    eq(gp.editor(), null, '标签关闭后释放幽灵 lastEditor 返回 null');
    await gp.update();
    const noDocUpd = ghostMsgs.find((m) => m.type === 'update' && !m.hasDocument);
    eq([noDocUpd.pending, noDocUpd.failed, noDocUpd.chaptersFailed], [false, false, false], '无文档 update 彻底重置 pending/failed/chaptersFailed');
    ghostVisible.push(ghostEd2);
    eq(gp.editor(), ghostEd2, '关闭原标签后自动回退到剩余可见文稿编辑器');

    ghostMsgs.length = 0;
    gp.jump(1, { preserveFocus: true, doc: ghostDoc2 });
    await Promise.resolve();
    eq(ghostMsgs.some((m) => m.type === 'cursor' && m.line === 1), true, 'panel.jump 支持指定 doc 并立即推送 cursor 行');

    ghostMsgs.length = 0;
    await gp.handle({ command: 'scrapePreview', kind: 'cool18', text: '123456' });
    const prev1 = ghostMsgs.pop();
    eq(prev1.text.includes('爬全本') && prev1.text.includes('按列表批量'), true, 'cool18 单条预览准确提示两个按钮区别');
    await gp.handle({ command: 'scrapePreview', kind: 'cool18', text: '123456\n234567' });
    const prev2 = ghostMsgs.pop();
    eq(prev2.text.includes('仅从第 1 条出发'), true, 'cool18 多条预览准确提示爬全本仅从第 1 条出发');

    ghostTabs.push({ input: { uri: ghostDoc2.uri } });
    gp.analysis = { run: () => Promise.reject(new Error('章节崩溃')), dispose() {} };
    const bigFail2 = {
      uri: ghostDoc2.uri, version: 1, lineCount: 9000, isClosed: false, isDirty: false, fileName: 'ghost2.txt',
      lineAt: () => ({ text: '正文' }),
    };
    const bigEd2 = { document: bigFail2, viewColumn: 1, selection: { active: { line: 0 } } };
    gp.lastEditor = bigEd2;
    ghostVisible[0] = bigEd2;
    ghostMsgs.length = 0;
    await gp.update();
    eq(ghostMsgs.find((m) => m.type === 'update').chaptersFailed, true, '章节后台分析失败下发 chaptersFailed 标识');

    // v0.20.8 宿主交互回归：jump 优先可见栏位与清定时器、取消中反馈、不双发报错、无文档重置、run 异常传播
    const jumpOptsLog = [];
    const movedDoc = {
      uri: { scheme: 'file', toString: () => 'file:///moved.txt' },
      version: 1, lineCount: 2, isClosed: false, isDirty: false, fileName: 'moved.txt',
      lineAt: () => ({ text: '第一章', firstNonWhitespaceCharacterIndex: 0 }),
    };
    const movedEdLive = { document: movedDoc, viewColumn: 3, selection: { active: { line: 0 } }, revealRange() {} };
    const staleMovedEd = { document: movedDoc, viewColumn: 1, selection: { active: { line: 0 } }, revealRange() {} };
    const runErr = new Error('命令异步异常');
    const host208Vs = {
      window: {
        activeTextEditor: undefined,
        tabGroups: { all: [{ viewColumn: 3, tabs: [{ input: { uri: movedDoc.uri } }] }] },
        visibleTextEditors: [movedEdLive],
        createStatusBarItem: () => ({ show() {}, hide() {} }),
        showTextDocument: async (_d, opts) => { jumpOptsLog.push(opts); return movedEdLive; },
      },
      workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
      commands: { executeCommand: async (cmd) => { if (cmd === 'novelToolkit.check') throw runErr; } },
      Position: function (l, c) { this.line = l; this.character = c; },
      Range: function (a, b) { this.start = a; this.end = b; },
      Selection: function (a, b) { this.anchor = a; this.active = b; },
      TextEditorRevealType: { InCenterIfOutsideViewport: 2 },
      StatusBarAlignment: { Right: 1 },
    };
    const { PanelManager: Pm208 } = load('src/ui/panel.js', {
      vscode: host208Vs,
      '../service/scrape': { parseCool18Entries, parsePixivInput },
    });
    const msgs208 = [];
    const pm208 = new Pm208({ subscriptions: [] }, { canCheck: () => false, appliesTo: () => false }, {
      busy: true, taskText: '原报错', onTask() {}, cancel: () => true, log() {}, snapshot: () => ({}), pixivCookie: async () => '',
    });
    pm208.panel = { webview: { postMessage: (m) => msgs208.push(m) } };
    pm208.lastEditor = staleMovedEd;
    pm208.cursorTimer = setTimeout(() => {}, 5000);
    pm208.jump(1, { preserveFocus: true, doc: movedDoc });
    await Promise.resolve();
    eq(jumpOptsLog[0].viewColumn, 3, 'panel.jump 优先使用 visibleTextEditors 中实际栏位而非旧 lastEditor.viewColumn');
    eq(pm208.cursorTimer, null, 'panel.jump 立即推送光标前清理挂起的 cursorTimer');

    msgs208.length = 0;
    await pm208.handle({ command: 'pixivCancel' });
    eq(msgs208.some((m) => m.type === 'task' && m.running === true && m.text.includes('正在取消')), true, 'pixivCancel 成功请求取消时立即推送取消中状态');

    msgs208.length = 0;
    pm208.scrape.busy = false;
    pm208._panelReporter().finish(null, '原报错');
    eq(msgs208.length, 0, '_panelReporter 在 onTask 已同步相同 taskText 时不重复发送报错通知');

    host208Vs.window.visibleTextEditors = [];
    host208Vs.window.tabGroups.all = [];
    pm208.lastEditor = null;
    pm208.cursorLine = 10;
    pm208.lastRenderedDirty = true;
    await pm208.update();
    eq([pm208.cursorLine, pm208.lastRenderedDirty], [-1, false], '无打开文档时 panel.update 重置 cursorLine 与 lastRenderedDirty');

    await assert.rejects(() => pm208.handle({ command: 'run', name: 'check' }), /命令异步异常/);
    passed++;

    // v0.20.23 ScrapeManager.snapshot 识别 loginOnlyOnly 及任务结束后失效 snapshotCache
    const { makeTemp } = require('./temp');
    const snapRoot = makeTemp('panel-host-snap-');
    fs.writeFileSync(path.join(snapRoot, 'pixiv-manifest.json'), JSON.stringify({
      version: 2,
      novels: {},
      series: {
        '93003': {
          title: '登录限定测试',
          author: '作者',
          count: 5,
          aborted: false,
          files: [{ id: '1' }, { id: '2' }, { id: '3' }, { id: '4' }],
          failed: [{ id: '5', kind: 'empty', loginOnly: true, message: 'Pixiv 返回了空正文（登录限定作品）' }],
          fetchedAt: '2026-12-30T12:00:00.000Z',
        },
      },
    }), 'utf8');
    const snapMgr = new ScrapeManager(context);
    snapMgr.pixivOutputRoot = () => snapRoot;
    snapMgr.pixivCookie = async () => '';
    const snap1 = snapMgr.snapshot();
    eq([snap1.series[0].count, snap1.series[0].loginOnlyOnly, snap1.series[0].loginOnlyCount], ['4/5', true, 1], 'ScrapeManager.snapshot 精准输出 loginOnlyOnly 与计数');
    snapMgr.buildPixivCore = () => ({ writer: { manifest: { novels: {}, series: {} } }, async downloadNovel() { return { type: 'novel', title: '单篇', skipped: true }; } });
    await snapMgr.executePixiv([{ type: 'novel', id: '1' }], { report() {}, finish() {} });
    eq(snapMgr.snapshotCache, null, 'executePixiv 结束后立即失效 snapshotCache');

    // v0.20.28 panel.update 同文档 TextEditor 引用切换不丢弃更新 + panel.jump 越界返回 false + cool18 中断历史标注与 AbortError 识别
    const sameDoc = {
      uri: { scheme: 'file', toString: () => 'file:///same-doc.txt' },
      version: 1, lineCount: 9000, isClosed: false, isDirty: false, fileName: 'same-doc.txt',
      lineAt: () => ({ text: '第一章 始', firstNonWhitespaceCharacterIndex: 0 }),
    };
    const edOldRef = { document: sameDoc, viewColumn: 1, selection: { active: { line: 0 } }, revealRange() {} };
    const edNewRef = { document: sameDoc, viewColumn: 1, selection: { active: { line: 5 } }, revealRange() {} };
    let resolveAsyncCh;
    const sameDocVs = {
      window: {
        activeTextEditor: edOldRef,
        visibleTextEditors: [edOldRef],
        tabGroups: { all: [{ viewColumn: 1, tabs: [{ input: { uri: sameDoc.uri } }] }] },
        createStatusBarItem: () => ({ show() {}, hide() {} }),
      },
      workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
      Position: function (l, c) { this.line = l; this.character = c; },
      Range: function (a, b) { this.start = a; this.end = b; },
      Selection: function (a, b) { this.anchor = a; this.active = b; },
      TextEditorRevealType: { InCenterIfOutsideViewport: 2 },
      StatusBarAlignment: { Right: 1 },
    };
    const { PanelManager: Pm28 } = load('src/ui/panel.js', {
      vscode: sameDocVs,
      '../service/scrape': { parseCool18Entries, parsePixivInput },
    });
    const msgs28 = [];
    const pm28 = new Pm28({ subscriptions: [] }, {
      canCheck: () => true,
      appliesTo: () => true,
      counts: () => ({ ws: 0, mid: 0, short: 0, quote: 0, silenced: false, pending: false, failed: false }),
    }, { log() {}, snapshot: () => ({}), pixivCookie: async () => '' });
    pm28.panel = { webview: { postMessage: (m) => msgs28.push(m) } };
    pm28.analysis = { run: () => new Promise((res) => { resolveAsyncCh = res; }), dispose() {} };
    const updP = pm28.update();
    // 异步分析期间编辑器换了同文档的新 TextEditor 引用
    sameDocVs.window.activeTextEditor = edNewRef;
    sameDocVs.window.visibleTextEditors = [edNewRef];
    resolveAsyncCh([{ line: 0, title: '第一章 始', kind: 'chapter' }]);
    await updP;
    eq([msgs28.some((m) => m.type === 'update' && m.chapters.length === 1), pm28.cursorLine], [true, 5], 'panel.update 在同文档 TextEditor 引用变更时不丢弃大文件更新并取最新光标');
    eq(pm28.jump(99999), false, 'panel.jump 行号越界时明确返回 false');

    const c18Hist = [];
    const c18Ctx = {
      globalState: { get: () => c18Hist, update: async (_k, v) => { c18Hist.length = 0; c18Hist.push(...v); } },
      secrets: { get: async () => '', store: async () => {}, delete: async () => {} },
      subscriptions: [],
    };
    const c18Mgr = new ScrapeManager(c18Ctx);
    c18Mgr.buildCool18 = () => ({
      proxy: '',
      scrape: async () => ({ count: 2, outDir: path.join(snapRoot, 'c18-book'), aborted: true }),
    });
    await c18Mgr.cool18(['123456'], { deep: true });
    eq(c18Hist[0] && c18Hist[0].label.includes('（已中断）'), true, 'cool18 中断抓取时历史记录标明（已中断）');
    c18Mgr.buildCool18 = () => ({
      proxy: '',
      scrape: async (_e, { signal }) => {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        if (signal) c18Mgr.cancel();
        throw err;
      },
    });
    const abortRes = await c18Mgr.cool18(['123456'], { deep: true });
    eq([abortRes.result.aborted, abortRes.msg], [true, 'cool18 抓取已取消'], 'cool18 捕获 AbortError 时凭 signal.aborted 识别为用户取消');

    // v0.20.29 宿主回归：panel.update 下发行数/字数、scrapePreview 透传 reqId、chapter 越界跳转触发自动刷新
    const msgs29 = [];
    const status29 = [];
    let scheduled29 = 0;
    const doc29 = {
      uri: { scheme: 'file', toString: () => 'file:///doc29.txt' },
      version: 1, lineCount: 2, isClosed: false, isDirty: false, fileName: 'doc29.txt',
      lineAt: (i) => ({ text: i === 0 ? '第一章 初遇' : '正文六字测试' }),
      offsetAt: () => 12,
    };
    const ed29 = { document: doc29, viewColumn: 1, selection: { active: { line: 0 } } };
    const vs29 = {
      window: {
        activeTextEditor: ed29,
        visibleTextEditors: [ed29],
        tabGroups: { all: [{ viewColumn: 1, tabs: [{ input: { uri: doc29.uri } }] }] },
        createStatusBarItem: () => ({ show() {}, hide() {} }),
        setStatusBarMessage: (m) => status29.push(m),
      },
      workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
      StatusBarAlignment: { Right: 1 },
    };
    const { PanelManager: Pm29 } = load('src/ui/panel.js', {
      vscode: vs29,
      '../service/scrape': { parseCool18Entries, parsePixivInput },
    });
    const pm29 = new Pm29({ subscriptions: [] }, {
      canCheck: () => true, appliesTo: () => true,
      counts: () => ({ ws: 0, mid: 0, short: 0, quote: 0, silenced: false, pending: false, failed: false }),
    }, { log() {}, snapshot: () => ({}), pixivCookie: async () => '' });
    pm29.panel = { webview: { postMessage: (m) => msgs29.push(m) } };
    await pm29.update();
    const upd29 = msgs29.find((m) => m.type === 'update');
    eq([upd29.lineCount, upd29.charCount], [2, 12], 'panel.update 下发文档行数与零拷贝字数统计');
    msgs29.length = 0;
    await pm29.handle({ command: 'scrapePreview', kind: 'pixiv', text: '123456', reqId: 7 });
    eq(msgs29[0] && msgs29[0].reqId, 7, 'panel.handle scrapePreview 原样回传 reqId 供前端防过期回包');
    pm29.scheduleUpdate = () => { scheduled29++; };
    await pm29.handle({ command: 'chapter', line: 999 });
    eq([scheduled29, status29.some((m) => m.includes('正在刷新目录'))], [1, true], 'panel.handle chapter 跳转越界时给出状态栏提示并自动刷新目录');
  }

  const pkg = require('../package.json');
  const removed = ['setupEncoding', 'detectEncoding', 'convertToUtf8', 'batchConvert'];
  eq(pkg.contributes.commands.filter((entry) => removed.includes(entry.command.split('.').pop())).length, 0, '命令面板不再声明编码工具');
  eq(fs.existsSync(path.join(__dirname, '..', 'src/commands/encoding.js')), false, '编码命令模块已删除');
  const extension = fs.readFileSync(path.join(__dirname, '..', 'extension.js'), 'utf8');
  eq(/encodingSetupDone|autoGuessEncoding|applyEncodingSettings/.test(extension), false, '激活时不再触发编码引导或修改编码设置');
  console.log('===== 面板宿主测试：通过 ' + passed + '，失败 0 =====');
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
