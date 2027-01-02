'use strict';

// 扩展入口：只负责依赖装配、命令模块注册、编辑器事件接线。
// 具体命令按领域拆分到 src/commands/，共享编辑器工具在 src/core/editor.js。
const vscode = require('vscode');
const { Checker } = require('./src/service/checker');
const { PanelManager } = require('./src/ui/panel');
const { ScrapeManager } = require('./src/service/scrape');
const { registerNavigationCommands } = require('./src/commands/navigation');
const { registerOrganizeCommands, disposeOrganize } = require('./src/commands/organize');
const { isLargeDocument } = require('./src/engine/analysis-worker');
const { isDocEditor } = require('./src/core/doc');
const { registerFileCommands } = require('./src/commands/files');
const { registerBatchCommands } = require('./src/commands/batch');
const { registerScrapeCommands } = require('./src/commands/scrape');

function activate(context) {
  const cfg = () => vscode.workspace.getConfiguration('novelToolkit');

  const checker = new Checker(context);
  const scrape = new ScrapeManager(context);
  const panel = new PanelManager(context, checker, scrape);
  checker.onStateChange = () => panel.scheduleUpdate(40);
  checker.getFallbackEditor = () => panel.editor();

  const reg = (name, fn) =>
    context.subscriptions.push(vscode.commands.registerCommand('novelToolkit.' + name, fn));

  registerNavigationCommands({ reg, panel, checker });
  registerOrganizeCommands({ reg, panel, checker, cfg });
  context.subscriptions.push({ dispose: disposeOrganize });
  registerFileCommands({ reg, panel, checker });
  registerBatchCommands({ reg, scrape, cfg });
  registerScrapeCommands({ reg, panel, scrape });

  reg('panel', () => panel.reveal());

  // ── 编辑器事件 ──
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('pixivNovel') || event.affectsConfiguration('cool18Novel')) {
        panel.postScrapeState();
      }
      if (!event.affectsConfiguration('novelToolkit')) return;
      checker.reset();
      const orderedDocs = [];
      const seenDocs = new Set();
      const pushDoc = (d) => {
        if (d && !seenDocs.has(d)) {
          seenDocs.add(d);
          orderedDocs.push(d);
        }
      };
      if (vscode.window.activeTextEditor) pushDoc(vscode.window.activeTextEditor.document);
      const fallbackEd = panel.editor();
      if (fallbackEd) pushDoc(fallbackEd.document);
      if (Array.isArray(vscode.window.visibleTextEditors)) {
        for (const ed of vscode.window.visibleTextEditors) {
          if (ed) pushDoc(ed.document);
        }
      }
      for (const doc of vscode.workspace.textDocuments) pushDoc(doc);
      for (const doc of orderedDocs) checker.checkDocument(doc, true);
      checker.refreshStatusBar();
      panel.chapterCache = new WeakMap();
      panel.scheduleUpdate();
      panel.postScrapeState();
    }),
    vscode.workspace.onDidOpenTextDocument((d) => checker.checkDocument(d)),
    vscode.workspace.onDidCloseTextDocument((d) => {
      if (panel.lastEditor && panel.lastEditor.document === d) {
        panel.lastEditor = isDocEditor(vscode.window.activeTextEditor) ? vscode.window.activeTextEditor : null;
        panel.scheduleUpdate(40);
      }
      checker.forget(d);
    }),
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (!e || !e.document) return;
      const scheme = e.document.uri && e.document.uri.scheme;
      if (scheme && scheme !== 'file' && scheme !== 'untitled') return;
      if (Array.isArray(e.contentChanges) && e.contentChanges.length === 0) {
        const curEd = panel.editor();
        if (curEd && curEd.document === e.document && panel.lastRenderedDirty !== e.document.isDirty) {
          panel.scheduleUpdate(40);
        }
        return;
      }
      // 小文件 100ms 轻量防抖（避开输入法连续组词过程），大文件 250ms 防抖
      checker.schedule(e.document, isLargeDocument(e.document) ? 250 : 100);
      const curEd = panel.editor();
      if (curEd && curEd.document === e.document) {
        panel.scheduleUpdate();
      }
    }),
    vscode.workspace.onDidSaveTextDocument((doc) => {
      const scheme = doc && doc.uri && doc.uri.scheme;
      if (scheme && scheme !== 'file' && scheme !== 'untitled') return;
      if (typeof checker.canCheck === 'function' && !checker.canCheck(doc)) return;
      if (cfg().get('silenceAfterSave', true)) {
        checker.silence(doc);
      } else if (typeof checker.fullScan === 'function') {
        const res = checker.fullScan(doc, true, { clearStale: true });
        if (res && res.catch) res.catch((error) => { if (!checker.disposed) vscode.window.setStatusBarMessage('检查失败：' + error.message, 5000); });
      } else {
        checker.checkDocument(doc, true);
      }
      const curEd = panel.editor();
      if (curEd && curEd.document === doc) {
        panel.scheduleUpdate(40);
      }
    }),
    vscode.window.onDidChangeActiveTextEditor((e) => {
      if (isDocEditor(e)) {
        panel.lastEditor = e;
        checker.checkDocument(e.document);
      }
      checker.refreshStatusBar();
      panel.scheduleUpdate(40);
    }),
    ...(vscode.window && vscode.window.tabGroups && typeof vscode.window.tabGroups.onDidChangeTabs === 'function'
      ? [vscode.window.tabGroups.onDidChangeTabs(() => {
          const prev = panel.lastEditor;
          const cur = panel.editor();
          if (cur !== prev) {
            checker.refreshStatusBar();
            panel.scheduleUpdate(40);
          }
        })]
      : []),
    vscode.window.onDidChangeTextEditorSelection((e) => {
      if (!e || !e.selections || !e.selections.length) return;
      const cur = panel.editor();
      if (e.textEditor === cur || (cur && e.textEditor && e.textEditor.document === cur.document && isDocEditor(e.textEditor))) {
        if (isDocEditor(e.textEditor)) panel.lastEditor = e.textEditor;
        panel.onCursor(e.selections[0].active.line);
      }
    })
  );

  if (isDocEditor(vscode.window.activeTextEditor)) {
    panel.lastEditor = vscode.window.activeTextEditor;
    checker.checkDocument(vscode.window.activeTextEditor.document);
  }
  checker.refreshStatusBar();

}

function deactivate() {}

module.exports = { activate, deactivate };
