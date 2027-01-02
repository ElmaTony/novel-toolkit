'use strict';

// 隔离 VS Code API，执行实际注册的命令，验证输入到抓取目标的完整接线。
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { createRequire } = require('module');
const { parseInput } = require('../src/engine/pixiv/parseInput');

let pass = 0;
function eq(actual, expected, name) {
  assert.deepStrictEqual(actual, expected, name);
  pass++;
}

function loadWithVscode(relPath, vscode, overrides = {}) {
  const filename = path.join(__dirname, '..', 'src', relPath);
  const localRequire = createRequire(filename);
  const module = { exports: {} };
  const wrapper = vm.runInThisContext('(function (require, module, exports) {\n' +
    fs.readFileSync(filename, 'utf8') + '\n})', { filename });
  wrapper((id) => {
    if (id === 'vscode') return vscode;
    if (Object.prototype.hasOwnProperty.call(overrides, id)) return overrides[id];
    if (id === '../core/editor') return loadWithVscode(path.join('core', 'editor.js'), vscode);
    return localRequire(id);
  }, module, module.exports);
  return module.exports;
}

function loadCommands(file, vscode, overrides = {}) {
  return loadWithVscode(path.join('commands', file), vscode, overrides);
}

async function main() {
  let input;
  const commands = {};
  const calls = [];
  const messages = [];
  const vscode = {
    ProgressLocation: { Notification: 1 },
    window: {
      showInputBox: async () => input,
      showInformationMessage: async (message) => { messages.push(message); },
      withProgress: async (_options, action) => action({ report() {} }, {}),
    },
  };
  const scrape = {
    async executePixiv(targets, reporter) {
      calls.push(targets);
      const result = { saved: [], failures: [], aborted: false };
      reporter.finish(result, '完成');
      return result;
    },
    summarizePixiv: () => '完成',
  };
  loadCommands('scrape.js', vscode, {
    '../service/scrape': { parsePixivInput: parseInput },
  }).registerScrapeCommands({ reg: (name, fn) => { commands[name] = fn; }, panel: {}, scrape });

  input = ' 123456 ';
  await commands.pixivGrabUser();
  eq(calls.pop(), [{ type: 'user', id: '123456' }], '作者全量: 裸 ID 作为作者');
  input = 'https://www.pixiv.net/users/789/novels';
  await commands.pixivGrabUser();
  eq(calls.pop(), [{ type: 'user', id: '789' }], '作者全量: 作者链接仍可用');
  input = 'https://www.pixiv.net/novel/123456';
  await commands.pixivGrabUser();
  eq(calls.length, 0, '作者全量: 不把单篇链接下载成作者');
  eq(messages.pop(), '没有识别到 Pixiv 作者主页链接或作者 ID', '作者全量: 提示输入无效');
  input = undefined;
  await commands.pixivGrabUser();
  eq(calls.length, 0, '取消输入不触发任务');
  input = '123456';
  vscode.env = { clipboard: { readText: async () => '' } };
  await commands.pixivGrab();
  eq(calls.pop(), [{ type: 'novel', id: '123456' }], '普通抓取: 裸 ID 仍作为单篇');

  // cool18Search 在 busy / aborted / error / 空结果 四种状态下的提示分支
  const errors = [];
  vscode.window.showErrorMessage = async (m) => { errors.push(m); };
  let searchStatus = 'ok';
  let searchError = '';
  scrape.searchCool18 = async () => {
    scrape.lastSearchStatus = searchStatus;
    scrape.lastSearchError = searchError;
    return [];
  };
  input = '测试关键词';
  messages.length = 0;
  searchStatus = 'busy';
  await commands.cool18Search();
  eq(messages.length, 0, '搜索忙碌时不重复误报未搜到');
  searchStatus = 'aborted';
  await commands.cool18Search();
  eq(messages.pop(), 'cool18 搜索已取消', '搜索取消时明确提示已取消');
  searchStatus = 'error';
  searchError = '连接超时';
  await commands.cool18Search();
  eq(errors.pop(), 'cool18 搜索失败：连接超时', '搜索出错时提示真实错误而非未搜到');
  searchStatus = 'ok';
  await commands.cool18Search();
  eq(messages.pop(), '没有搜到含「测试关键词」的帖子', '正常无结果时提示未搜到');

  // 异步批量操作期间，第二个命令不得同时改写同一批文件。
  let finishBatch;
  let starts = 0;
  let folderSelections = 0;
  let cancelFolder = false;
  let failBatch = false;
  class FakeBatchProcessor {
    processFolder() {
      starts++;
      if (failBatch) return Promise.reject(new Error('测试失败'));
      return new Promise((resolve) => { finishBatch = resolve; });
    }
  }
  vscode.Uri = { file: (fsPath) => ({ fsPath }) };
  vscode.window.showOpenDialog = async () => {
    folderSelections++;
    return cancelFolder ? undefined : [{ fsPath: 'unused' }];
  };
  loadCommands('batch.js', vscode, {
    '../service/batch': { BatchProcessor: FakeBatchProcessor },
  }).registerBatchCommands({
    reg: (name, fn) => { commands[name] = fn; },
    scrape: { cool18OutputRoot: () => 'unused', log() {} },
    cfg: () => ({ get: (_key, fallback) => fallback }),
  });
  const pending = commands.batchProcess();
  await Promise.resolve();
  eq(starts, 1, '批量任务已启动');
  await commands.batchProcess();
  eq(folderSelections, 1, '并行命令在选择文件前被拦截');
  eq(messages.pop(), '已有批量任务进行中，请等它完成或先取消', '并行命令提示当前任务进行中');
  let finishNotice;
  let summaryShown;
  const atSummary = new Promise((resolve) => { summaryShown = resolve; });
  vscode.window.showInformationMessage = (message) => {
    messages.push(message);
    if (message.startsWith('批量整理完成')) {
      summaryShown();
      return new Promise((resolve) => { finishNotice = resolve; });
    }
    return Promise.resolve();
  };
  finishBatch({ total: 0, changed: 0, unchanged: 0, errors: [] });
  await atSummary;
  cancelFolder = true;
  await commands.batchProcess();
  eq(folderSelections, 2, '任务完成后无需关闭通知即可开始下一次任务');
  finishNotice();
  await pending;
  cancelFolder = false;
  failBatch = true;
  await assert.rejects(commands.batchProcess(), /测试失败/);
  pass++;
  cancelFolder = true;
  await commands.batchProcess();
  eq(folderSelections, 4, '任务异常后仍释放闸门');

  // collectScrapeInput 不误吸普通含5位数字正文；showHistory 支持清空抓取历史
  input = undefined;
  let shownPromptValue = 'INIT';
  const prevInputBox = vscode.window.showInputBox;
  vscode.window.showInputBox = async (opts) => { shownPromptValue = opts && opts.value; return undefined; };
  vscode.window.activeTextEditor = { selection: { isEmpty: true } };
  vscode.env = { clipboard: { readText: async () => '错误码 12345 连接超时' } };
  await commands.pixivGrab();
  eq(shownPromptValue, '', '普通含数字日志文本不预填进 Pixiv 抓取框');
  vscode.window.showInputBox = prevInputBox;

  let historyCleared = false;
  const histCmds = {};
  const histVs = {
    window: {
      showInformationMessage: async (m) => { messages.push(m); },
      showWarningMessage: async (_m, ...btns) => btns[0],
      showQuickPick: async (items) => items.find((it) => it.clearAction),
    },
  };
  loadCommands('scrape.js', histVs, {
    '../service/scrape': { parseCool18Entries: () => [], isCool18ish: () => false, parsePixivInput: parseInput },
  }).registerScrapeCommands({
    reg: (n, fn) => { histCmds[n] = fn; },
    panel: {},
    scrape: {
      getHistory: () => [{ date: '2026-11-29T10:00:00Z', label: '测试', kind: 'pixiv', outDir: 'x' }],
      clearHistory: async () => { historyCleared = true; return true; },
      openOutputDir() {},
    },
  });
  await histCmds.showHistory();
  eq(historyCleared, true, 'showHistory 清空按钮正确触发 clearHistory');

  // pixivSetCookie 与 extractCookie 对齐：兼容引号包裹与尾随分号的裸 PHPSESSID；CLEAR 且存在明文兜底时弹窗警告
  const savedCookies = [];
  let cookieInput = '';
  const cookieErrors = [];
  const cookieWarnings = [];
  const cookieInfos = [];
  let clearReturnsLegacy = false;
  const ckCmds = {};
  const ckVs = {
    window: {
      showInputBox: async () => cookieInput,
      showInformationMessage: async (m) => { cookieInfos.push(m); },
      showWarningMessage: async (m) => { cookieWarnings.push(m); },
      showErrorMessage: async (m) => { cookieErrors.push(m); },
    },
  };
  loadCommands('scrape.js', ckVs, {
    '../service/scrape': { parseCool18Entries: () => [], isCool18ish: () => false, parsePixivInput: parseInput },
  }).registerScrapeCommands({
    reg: (n, fn) => { ckCmds[n] = fn; },
    panel: { postScrapeState() {} },
    scrape: {
      setCookie: async (v) => {
        savedCookies.push(v);
        return v ? { cleared: false, hasLegacyPlaintext: false } : { cleared: true, hasLegacyPlaintext: clearReturnsLegacy };
      },
    },
  });
  cookieInput = '"1234567_AbcdEfgh1234567"';
  await ckCmds.pixivSetCookie();
  cookieInput = '1234567_AbcdEfgh1234567;';
  await ckCmds.pixivSetCookie();
  eq([savedCookies.length, cookieErrors.length], [2, 0], 'pixivSetCookie 接受引号包裹与尾随分号的裸 PHPSESSID，与 extractCookie 保持一致');
  cookieInput = 'CLEAR';
  clearReturnsLegacy = true;
  await ckCmds.pixivSetCookie();
  eq(cookieWarnings.some((m) => m.includes('仍有明文 Cookie 兜底生效')), true, 'pixivSetCookie 清除私密 Cookie 但仍有明文兜底时发出明确警告');

  // v0.20.27 交互回归：showHistory 打开历史目录传 createIfMissing=false、renameFile 恢复光标、t2sFile 重开按 Esc 不毁旧预览、navigation 异步版本变更防漂移
  {
    const openCalls = [];
    const histCmds2 = {};
    const histVs2 = {
      window: {
        showInformationMessage: async () => {},
        showQuickPick: async (items) => items[0],
      },
    };
    loadCommands('scrape.js', histVs2, {
      '../service/scrape': { parseCool18Entries: () => [], isCool18ish: () => false, parsePixivInput: parseInput },
    }).registerScrapeCommands({
      reg: (n, fn) => { histCmds2[n] = fn; },
      panel: {},
      scrape: {
        getHistory: () => [{ date: '2027-01-01T10:00:00Z', label: '已删除书', kind: 'cool18', outDir: 'D:/nonexistent-book-dir' }],
        openOutputDir: (dir, opts) => openCalls.push({ dir, opts }),
      },
    });
    await histCmds2.showHistory();
    eq(openCalls, [{ dir: 'D:/nonexistent-book-dir', opts: { createIfMissing: false } }], 'showHistory 打开历史记录传 createIfMissing=false 避免重建已删除目录');

    // renameFile 重命名后恢复原光标选区位置
    const renameCmds = {};
    const { makeTemp } = require('./temp');
    const renameDir = makeTemp('cmd-rename-');
    const oldFile = path.join(renameDir, 'old.txt');
    const newFile = path.join(renameDir, 'renamed.txt');
    fs.writeFileSync(oldFile, '第一行\n第二行测试光标\n第三行\n', 'utf8');
    let restoredSel = null;
    let revealed = false;
    const oldDoc = {
      uri: { scheme: 'file', fsPath: oldFile, toString: () => 'file:///' + oldFile },
      isClosed: false,
      isDirty: false,
      lineCount: 3,
      lineAt: (i) => ({ text: ['第一行', '第二行测试光标', '第三行'][i] }),
    };
    const newDoc = {
      uri: { scheme: 'file', fsPath: newFile, toString: () => 'file:///' + newFile },
      isClosed: false,
      isDirty: false,
      lineCount: 3,
      lineAt: (i) => ({ text: ['第一行', '第二行测试光标', '第三行'][i] }),
    };
    const newShownEditor = {
      document: newDoc,
      get selection() { return restoredSel; },
      set selection(v) { restoredSel = v; },
      revealRange() { revealed = true; },
    };
    const renameVs = {
      Uri: { file: (p) => ({ scheme: 'file', fsPath: p, toString: () => 'file:///' + p }) },
      Position: function (l, c) { this.line = l; this.character = c; },
      Range: function (a, b) { this.start = a; this.end = b; },
      Selection: function (a, b) { this.anchor = a; this.active = b; },
      TextEditorRevealType: { InCenterIfOutsideViewport: 2 },
      window: {
        showInputBox: async () => 'renamed',
        showInformationMessage: async () => {},
        showWarningMessage: async () => {},
        showErrorMessage: async () => {},
        showTextDocument: async () => newShownEditor,
      },
      workspace: {
        fs: { rename: async (u1, u2) => fs.renameSync(u1.fsPath, u2.fsPath) },
        openTextDocument: async () => newDoc,
      },
    };
    loadCommands('files.js', renameVs).registerFileCommands({
      reg: (n, fn) => { renameCmds[n] = fn; },
      panel: {
        editor: () => ({
          document: oldDoc,
          viewColumn: 1,
          selection: { anchor: { line: 1, character: 2 }, active: { line: 1, character: 5 } },
        }),
        scheduleUpdate() {},
      },
      checker: { snapshotState: () => null, moveState() {}, refreshStatusBar() {} },
    });
    await renameCmds.renameFile();
    eq([restoredSel && restoredSel.active.line, restoredSel && restoredSel.active.character, revealed], [1, 5, true], 'renameFile 重命名后恢复原光标行列并滚入视口');

    // t2sFile 已有 Diff 预览时误点重开按 Esc 取消不破坏原预览；确认原预览仍可应用
    const orgCmds = {};
    let resolveConfirm;
    let quickPickCalls = 0;
    let appliedLines = null;
    const t2sDoc = {
      uri: { scheme: 'file', fsPath: path.join(renameDir, 't2s.txt'), toString: () => 'file:///t2s.txt' },
      fileName: 't2s.txt',
      version: 1,
      isClosed: false,
      eol: 1,
      lineCount: 1,
      lineAt: () => ({ text: '這是一個測試' }),
      getText: () => '這是一個測試',
    };
    const orgVs = {
      EndOfLine: { LF: 1, CRLF: 2 },
      Uri: { parse: (s) => ({ toString: () => s }) },
      Range: function (a, b, c, d) { this.a = a; this.b = b; this.c = c; this.d = d; },
      WorkspaceEdit: function () { this.replace = (_u, _r, text) => { appliedLines = text; }; },
      commands: { executeCommand: async () => {} },
      window: {
        createOutputChannel: () => ({ clear() {}, appendLine() {}, show() {}, dispose() {} }),
        showQuickPick: async (items) => (++quickPickCalls === 1 ? items[0] : undefined),
        showInformationMessage: (m) => {
          if (m.includes('繁→简预览')) return new Promise((res) => { resolveConfirm = res; });
          return Promise.resolve();
        },
        showWarningMessage: async () => {},
        showErrorMessage: async () => {},
      },
      workspace: {
        registerTextDocumentContentProvider: () => ({ dispose() {} }),
        applyEdit: async () => true,
      },
    };
    const orgMod = loadCommands('organize.js', orgVs);
    orgMod.registerOrganizeCommands({
      reg: (n, fn) => { orgCmds[n] = fn; },
      panel: { editor: () => ({ document: t2sDoc, viewColumn: 1 }), scheduleUpdate() {} },
      checker: {},
      cfg: () => ({ get: (_k, d) => d }),
    });
    const firstRun = orgCmds.t2sFile();
    for (let k = 0; k < 10 && !resolveConfirm; k++) await Promise.resolve();
    await orgCmds.t2sFile(); // 第二次误点按 Esc（返回 undefined）
    resolveConfirm('确认应用转换');
    await firstRun;
    orgMod.disposeOrganize();
    eq(appliedLines, '这是一个测试', 't2sFile 已有 Diff 预览期间误点重开按 Esc 取消，不破坏原预览并仍可确认应用');

    // navigation 异步扫描期间文档版本变化时中止跳转防错位
    const navCmds = {};
    let navJumped = false;
    const navStatus = [];
    const navDoc = {
      uri: { scheme: 'file', toString: () => 'file:///nav.txt' },
      version: 1,
      isClosed: false,
      lineCount: 2,
      lineAt: () => ({ text: '  正文' }),
    };
    const navEd = {
      document: navDoc,
      selection: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 }, active: { line: 0, character: 0 } },
      revealRange() { navJumped = true; },
    };
    const navVs = {
      window: {
        visibleTextEditors: [navEd],
        setStatusBarMessage: (m) => navStatus.push(m),
      },
      workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
    };
    loadCommands('navigation.js', navVs).registerNavigationCommands({
      reg: (n, fn) => { navCmds[n] = fn; },
      panel: { editor: () => navEd, onCursor() {} },
      checker: {
        canCheck: () => true,
        manualScan: async () => {
          navDoc.version = 2; // 模拟异步扫描期间文档被修改
          return { ws: [0], mid: [], short: [], quote: [], ranges: { blank: [{ line: 0, startCol: 0, endCol: 2 }], short: [], quote: [] } };
        },
      },
    });
    await navCmds.nextProblem();
    eq([navJumped, navStatus.some((m) => m.includes('文档已变化'))], [false, true], 'navigation 异步扫描期间文档版本变化时拦截过期跳转');

    // v0.20.28 pixivGrabUser 支持同行空格/逗号/顿号分隔多裸作者 ID
    const userGrabTargets = [];
    const userCmds = {};
    const userVs = {
      ProgressLocation: { Notification: 1 },
      env: { clipboard: { readText: async () => '' } },
      window: {
        activeTextEditor: undefined,
        showInputBox: async () => '1001, 1002、1003 1001\nhttps://www.pixiv.net/users/1004',
        showInformationMessage: async () => {},
        withProgress: async (_o, fn) => fn({ report() {} }, {}),
      },
    };
    loadCommands('scrape.js', userVs, {
      '../service/scrape': { parsePixivInput: parseInput },
    }).registerScrapeCommands({
      reg: (n, fn) => { userCmds[n] = fn; },
      panel: { editor: () => null, postScrapeState() {} },
      scrape: {
        log() {},
        executePixiv: async (targets) => { userGrabTargets.push(...targets); return { msg: 'ok' }; },
      },
    });
    await userCmds.pixivGrabUser();
    eq(userGrabTargets, [
      { type: 'user', id: '1001' },
      { type: 'user', id: '1002' },
      { type: 'user', id: '1003' },
      { type: 'user', id: '1004' },
    ], 'pixivGrabUser 支持同行空格/逗号/顿号分隔多裸作者 ID 并去重');

    // v0.20.28 t2sFile 已有 Diff 预览期间再次打开 QuickPick 未选择时，确认原预览不被 QuickPick 锁误杀
    const org28Cmds = {};
    let resolveConfirm28;
    let resolveSecondPick;
    let qpCount28 = 0;
    let applied28 = null;
    const t2sDoc28 = {
      uri: { scheme: 'file', fsPath: path.join(renameDir, 't2s28.txt'), toString: () => 'file:///t2s28.txt' },
      fileName: 't2s28.txt',
      version: 1,
      isClosed: false,
      eol: 1,
      lineCount: 1,
      lineAt: () => ({ text: '這是一個測試' }),
      getText: () => '這是一個測試',
    };
    const org28Vs = {
      EndOfLine: { LF: 1, CRLF: 2 },
      Uri: { parse: (s) => ({ toString: () => s }) },
      Range: function (a, b, c, d) { this.a = a; this.b = b; this.c = c; this.d = d; },
      WorkspaceEdit: function () { this.replace = (_u, _r, text) => { applied28 = text; }; },
      commands: { executeCommand: async () => {} },
      window: {
        createOutputChannel: () => ({ clear() {}, appendLine() {}, show() {}, dispose() {} }),
        showQuickPick: (items) => (++qpCount28 === 1 ? Promise.resolve(items[0]) : new Promise((res) => { resolveSecondPick = res; })),
        showInformationMessage: (m) => {
          if (m.includes('繁→简预览')) return new Promise((res) => { resolveConfirm28 = res; });
          return Promise.resolve();
        },
        showWarningMessage: async () => {},
        showErrorMessage: async () => {},
      },
      workspace: {
        registerTextDocumentContentProvider: () => ({ dispose() {} }),
        applyEdit: async () => true,
      },
    };
    const org28Mod = loadCommands('organize.js', org28Vs);
    org28Mod.registerOrganizeCommands({
      reg: (n, fn) => { org28Cmds[n] = fn; },
      panel: { editor: () => ({ document: t2sDoc28, viewColumn: 1 }), scheduleUpdate() {} },
      checker: {},
      cfg: () => ({ get: (_k, d) => d }),
    });
    const runFirst28 = org28Cmds.t2sFile();
    for (let k = 0; k < 10 && !resolveConfirm28; k++) await Promise.resolve();
    const runSecondPick = org28Cmds.t2sFile(); // 打开第二个 QuickPick 且尚未关闭
    for (let k = 0; k < 5 && !resolveSecondPick; k++) await Promise.resolve();
    resolveConfirm28('确认应用转换'); // 在 QuickPick 打开期间直接点原预览确认
    await runFirst28;
    resolveSecondPick(undefined); // 随后关闭 QuickPick
    await runSecondPick;
    org28Mod.disposeOrganize();
    eq(applied28, '这是一个测试', 't2sFile 重开 QuickPick 期间确认原预览不被锁误杀，顺利写回');

    // v0.20.28 batchProcess 当默认目录均不存在时不向 showOpenDialog 传无效 defaultUri
    let capturedDialogOpts = null;
    const batch28Cmds = {};
    const batch28Vs = {
      Uri: { file: (p) => ({ fsPath: p }) },
      window: {
        showOpenDialog: async (opts) => { capturedDialogOpts = opts; return undefined; },
        showInformationMessage: async () => {},
      },
    };
    loadCommands('batch.js', batch28Vs).registerBatchCommands({
      reg: (n, fn) => { batch28Cmds[n] = fn; },
      scrape: {
        cool18OutputRoot: () => path.join(renameDir, 'missing-c18-dir'),
        pixivOutputRoot: () => path.join(renameDir, 'missing-px-dir'),
        log() {},
      },
      cfg: () => ({ get: (_k, d) => d }),
    });
    await batch28Cmds.batchProcess();
    eq(capturedDialogOpts && capturedDialogOpts.defaultUri, undefined, 'batchProcess 默认输出目录均不存在时不传入无效 defaultUri');

    // v0.20.29 交互与可靠性回归：pixivSetCookie 无空格 Cookie: 头、check 异步版本变化防护、fullwidthToHalfwidth 与 renameFile 防重入
    const ck29Saved = [];
    const ck29Errs = [];
    const ck29Cmds = {};
    const ck29Vs = {
      window: {
        showInputBox: async () => 'Cookie:PHPSESSID=889900_TokenAbcd123456',
        showInformationMessage: async () => {},
        showWarningMessage: async () => {},
        showErrorMessage: async (m) => ck29Errs.push(m),
      },
    };
    loadCommands('scrape.js', ck29Vs, {
      '../service/scrape': { parseCool18Entries: () => [], isCool18ish: () => false, parsePixivInput: parseInput },
    }).registerScrapeCommands({
      reg: (n, fn) => { ck29Cmds[n] = fn; },
      panel: { postScrapeState() {} },
      scrape: { setCookie: async (v) => { ck29Saved.push(v); return { cleared: false }; } },
    });
    await ck29Cmds.pixivSetCookie();
    eq([ck29Saved, ck29Errs.length], [['PHPSESSID=889900_TokenAbcd123456'], 0], 'pixivSetCookie 接受冒号后无空格的 Cookie:PHPSESSID=... 并规范存储');

    // navigation.check 在 await ensureVisibleEditor 后复核文档版本变化
    const chk29Cmds = {};
    const chk29Status = [];
    let chk29Jumped = false;
    const chk29Doc = {
      uri: { scheme: 'file', toString: () => 'file:///chk29.txt' },
      version: 1, isClosed: false, lineCount: 2,
      lineAt: () => ({ text: '  正文' }),
    };
    const chk29Ed = {
      document: chk29Doc,
      selection: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 }, active: { line: 0, character: 0 } },
      revealRange() { chk29Jumped = true; },
    };
    const chk29Vs = {
      window: {
        visibleTextEditors: [],
        showTextDocument: async () => { chk29Doc.version = 2; return chk29Ed; },
        setStatusBarMessage: (m) => chk29Status.push(m),
        showInformationMessage: async () => {},
      },
      workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
    };
    loadCommands('navigation.js', chk29Vs).registerNavigationCommands({
      reg: (n, fn) => { chk29Cmds[n] = fn; },
      panel: { editor: () => chk29Ed, onCursor() {} },
      checker: {
        canCheck: () => true,
        manualScan: async () => ({ ws: [0], mid: [], short: [], quote: [], ranges: { blank: [{ line: 0, startCol: 0, endCol: 2 }], short: [], quote: [] } }),
      },
    });
    await chk29Cmds.check();
    eq([chk29Jumped, chk29Status.some((m) => m.includes('内容已变化'))], [false, true], 'navigation.check 在切回可见编辑器期间文档版本变更时中止过期跳转');

    // fullwidthToHalfwidth 与 renameFile 并发防重入
    let resolveFwPick;
    let fwPickCount = 0;
    const fwInfos = [];
    const fwCmds = {};
    const fwDoc = { isClosed: false, lineCount: 1, lineAt: () => ({ text: 'Ｓｏｒｒｙ' }), getText: () => 'Ｓｏｒｒｙ' };
    const fwVs = {
      window: {
        showQuickPick: () => { fwPickCount++; return new Promise((res) => { resolveFwPick = res; }); },
        showInformationMessage: async (m) => fwInfos.push(m),
      },
    };
    const fwMod = loadCommands('organize.js', fwVs);
    fwMod.registerOrganizeCommands({
      reg: (n, fn) => { fwCmds[n] = fn; },
      panel: { editor: () => ({ document: fwDoc }) },
      checker: {},
      cfg: () => ({ get: (_k, d) => d }),
    });
    const fwP1 = fwCmds.fullwidthToHalfwidth();
    await Promise.resolve();
    await fwCmds.fullwidthToHalfwidth();
    resolveFwPick(undefined);
    await fwP1;
    fwMod.disposeOrganize();
    eq([fwPickCount, fwInfos.some((m) => m.includes('已打开'))], [1, true], 'fullwidthToHalfwidth 防重入锁拦截双击重复弹出 QuickPick');

    let resolveRnBox;
    let rnBoxCount = 0;
    const rnInfos = [];
    const rnCmds = {};
    const rnDoc = { uri: { scheme: 'file', fsPath: path.join(renameDir, 'rn29.txt') }, isClosed: false, isDirty: false };
    const rnVs = {
      window: {
        showInputBox: () => { rnBoxCount++; return new Promise((res) => { resolveRnBox = res; }); },
        showInformationMessage: async (m) => rnInfos.push(m),
      },
    };
    loadCommands('files.js', rnVs).registerFileCommands({
      reg: (n, fn) => { rnCmds[n] = fn; },
      panel: { editor: () => ({ document: rnDoc }) },
      checker: {},
    });
    const rnP1 = rnCmds.renameFile();
    await Promise.resolve();
    await rnCmds.renameFile();
    resolveRnBox(undefined);
    await rnP1;
    eq([rnBoxCount, rnInfos.some((m) => m.includes('正在进行中'))], [1, true], 'renameFile 防重入锁拦截双击重复弹出重命名输入框');
  }

  console.log('===== 命令测试：通过 ' + pass + '，失败 0 =====');
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
