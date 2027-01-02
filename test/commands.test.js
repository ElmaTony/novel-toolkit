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

function loadCommands(file, vscode, overrides = {}) {
  const filename = path.join(__dirname, '..', 'src', 'commands', file);
  const localRequire = createRequire(filename);
  const module = { exports: {} };
  const wrapper = vm.runInThisContext('(function (require, module, exports) {\n' +
    fs.readFileSync(filename, 'utf8') + '\n})', { filename });
  wrapper((id) => id === 'vscode' ? vscode :
    Object.prototype.hasOwnProperty.call(overrides, id) ? overrides[id] : localRequire(id), module, module.exports);
  return module.exports;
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

  console.log('===== 命令测试：通过 ' + pass + '，失败 0 =====');
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
