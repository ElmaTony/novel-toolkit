'use strict';

// 检查与跳转命令：全文检查、空白/短行/引号/章节跳转、章节列表
const vscode = require('vscode');
const { isDocEditor, jumpToLine, jumpToRange, leadingWhitespaceLength, ensureVisibleEditor, noDoc } = require('../core/editor');
const chapters = require('../engine/chapters');

function getCheckSwitches() {
  let shortLineCheck = true;
  let quotePairCheck = true;
  try {
    if (vscode.workspace && typeof vscode.workspace.getConfiguration === 'function') {
      const c = vscode.workspace.getConfiguration('novelToolkit');
      if (c && typeof c.get === 'function') {
        shortLineCheck = c.get('shortLineCheck', true) !== false;
        quotePairCheck = c.get('quotePairCheck', true) !== false;
      }
    }
  } catch (_) { /* ignore */ }
  return { shortLineCheck, quotePairCheck };
}

function registerNavigationCommands({ reg, panel, checker }) {
  reg('check', async () => {
    const editor = panel.editor();
    if (!editor) {
      return noDoc();
    }
    const eligible = typeof checker.canCheck === 'function'
      ? checker.canCheck(editor.document)
      : checker.appliesTo(editor.document);
    if (!eligible) {
      return vscode.window.showInformationMessage('当前文件类型已排除检查');
    }
    const startVersion = editor.document.version;
    let r;
    try {
      r = typeof checker.manualScan === 'function'
        ? await checker.manualScan(editor.document)
        : await checker.fullScan(editor.document);
    } catch (err) {
      vscode.window.setStatusBarMessage('全文检查失败：' + ((err && err.message) || err), 5000);
      return;
    }
    if (!r || editor.document.isClosed) {
      return;
    }
    if (startVersion !== undefined && editor.document.version !== startVersion) {
      vscode.window.setStatusBarMessage('检查期间文档内容已变化，请重新运行检查', 4000);
      return;
    }
    const midTotal = typeof r.midCount === 'number' ? r.midCount : r.mid.length;
    const { shortLineCheck, quotePairCheck } = getCheckSwitches();
    if (r.ws.length === 0 && midTotal === 0 && r.short.length === 0 && r.quote.length === 0) {
      const scope = ['空白'];
      if (shortLineCheck) scope.push('标点短行');
      if (quotePairCheck) scope.push('引号配对');
      const disabledNotes = [];
      if (!shortLineCheck) disabledNotes.push('标点短行已关闭');
      if (!quotePairCheck) disabledNotes.push('引号配对已关闭');
      const suffix = disabledNotes.length ? '（' + disabledNotes.join('、') + '）' : '';
      return vscode.window.showInformationMessage('已扫描全文：没有' + scope.join('、') + '问题 ✓' + suffix);
    }
    let targetLine = null;
    if (r.ws.length > 0 || midTotal > 0) {
      if (r.ranges && Array.isArray(r.ranges.blank) && r.ranges.blank.length > 0) {
        targetLine = r.ranges.blank[0].line;
      } else {
        const blankLines = [...new Set([...r.ws, ...r.mid])].sort((a, b) => a - b);
        targetLine = blankLines[0];
      }
    } else if (r.quote.length > 0) {
      targetLine = (r.ranges && Array.isArray(r.ranges.quote) && r.ranges.quote.length > 0) ? r.ranges.quote[0].line : r.quote[0];
    } else if (r.short.length > 0) {
      targetLine = (r.ranges && Array.isArray(r.ranges.short) && r.ranges.short.length > 0) ? r.ranges.short[0].line : r.short[0];
    }
    const activeEd = typeof ensureVisibleEditor === 'function' ? await ensureVisibleEditor(editor, panel, true) : editor;
    if (!activeEd || !activeEd.document || activeEd.document.isClosed) {
      return;
    }
    if (startVersion !== undefined && activeEd.document.version !== startVersion) {
      vscode.window.setStatusBarMessage('检查期间文档内容已变化，请重新运行检查', 4000);
      return;
    }
    if (targetLine === null || targetLine < 0 || targetLine >= activeEd.document.lineCount) {
      vscode.window.setStatusBarMessage('检查期间文档行数已变化，请重新运行检查', 4000);
      return;
    }
    if (r.ws.length > 0 || midTotal > 0) {
      if (r.ranges && Array.isArray(r.ranges.blank) && r.ranges.blank.length > 0) {
        jumpToRange(activeEd, r.ranges.blank[0], 0, r.ranges.blank.length, '空白');
      } else {
        const blankLines = [...new Set([...r.ws, ...r.mid])].sort((a, b) => a - b);
        jumpToLine(activeEd, blankLines, blankLines[0], '空白');
      }
    } else if (r.quote.length > 0) {
      if (r.ranges && Array.isArray(r.ranges.quote) && r.ranges.quote.length > 0) {
        jumpToRange(activeEd, r.ranges.quote[0], 0, r.ranges.quote.length, '引号配对');
      } else {
        jumpToLine(activeEd, r.quote, r.quote[0], '引号配对');
      }
    } else {
      if (r.ranges && Array.isArray(r.ranges.short) && r.ranges.short.length > 0) {
        jumpToRange(activeEd, r.ranges.short[0], 0, r.ranges.short.length, '残留短行');
      } else {
        jumpToLine(activeEd, r.short, r.short[0], '残留短行');
      }
    }
    if (targetLine !== null && panel && typeof panel.onCursor === 'function') {
      panel.onCursor(targetLine);
    }
    const shortPart = shortLineCheck ? (r.short.length + ' 处疑似标点短行') : '标点短行（已关闭）';
    const quotePart = quotePairCheck ? (r.quote.length + ' 处引号疑似不配对') : '引号配对（已关闭）';
    vscode.window.showInformationMessage(
      '已扫描全文：' + r.ws.length + ' 处行首空白、' + midTotal + ' 处正文空格、' +
      shortPart + '、' + quotePart + '；Alt+F8 / Alt+F7 逐个跳转'
    );
  });

  const resolveLiveEditor = (editor) => {
    if (!editor || !vscode.window || !Array.isArray(vscode.window.visibleTextEditors)) return editor;
    if (vscode.window.visibleTextEditors.includes(editor)) return editor;
    const liveEd = vscode.window.visibleTextEditors.find((ve) => ve && ve.document === editor.document && !ve.document.isClosed);
    if (liveEd) {
      if (panel && (!isDocEditor || isDocEditor(liveEd))) panel.lastEditor = liveEd;
      return liveEd;
    }
    return editor;
  };

  const makeJump = (keys, label, emptyMsg, backwards) => async () => {
    let editor = panel.editor();
    if (!editor) {
      vscode.window.setStatusBarMessage('当前没有打开的文件', 3000);
      return;
    }
    editor = resolveLiveEditor(editor);
    if (typeof checker.canCheck === 'function' && !checker.canCheck(editor.document)) {
      vscode.window.setStatusBarMessage('当前文件类型已排除检查', 4000);
      return;
    }
    const keyList = Array.isArray(keys) ? keys : [keys];
    const { shortLineCheck, quotePairCheck } = getCheckSwitches();
    if (keyList.includes('short') && !shortLineCheck) {
      vscode.window.setStatusBarMessage('标点短行检查已在设置中关闭（novelToolkit.shortLineCheck）', 4000);
      return;
    }
    if (keyList.includes('quote') && !quotePairCheck) {
      vscode.window.setStatusBarMessage('引号配对检查已在设置中关闭（novelToolkit.quotePairCheck）', 4000);
      return;
    }
    const startVersion = editor.document.version;
    let r;
    try {
      r = typeof checker.manualScan === 'function'
        ? await checker.manualScan(editor.document)
        : await checker.fullScan(editor.document);
    } catch (err) {
      vscode.window.setStatusBarMessage(label + '检查失败：' + ((err && err.message) || err), 5000);
      return;
    }
    if (!r || editor.document.isClosed) {
      return;
    }
    if (startVersion !== undefined && editor.document.version !== startVersion) {
      vscode.window.setStatusBarMessage('扫描期间文档已变化，请重试跳转', 3000);
      return;
    }
    const rangeKey = keyList.includes('ws') || keyList.includes('mid') ? 'blank' : keyList[0];
    const rangeList = r.ranges && Array.isArray(r.ranges[rangeKey]) ? r.ranges[rangeKey] : null;
    if (rangeList && rangeList.length === 0) {
      vscode.window.setStatusBarMessage(emptyMsg, 4000);
      return;
    }
    if (rangeList && rangeList.length > 0) {
      const activeEd = typeof ensureVisibleEditor === 'function' ? await ensureVisibleEditor(editor, panel, true) : editor;
      if (!activeEd || !activeEd.document || activeEd.document.isClosed) {
        return;
      }
      if (startVersion !== undefined && activeEd.document.version !== startVersion) {
        vscode.window.setStatusBarMessage('扫描期间文档已变化，请重试跳转', 3000);
        return;
      }
      const sel = activeEd.selection || editor.selection;
      const selStart = sel.start || sel.active;
      const selEnd = sel.end || sel.active;
      const isSameZeroWidth = (item) =>
        item.startCol === item.endCol &&
        selStart.line === item.line && selEnd.line === item.line &&
        selStart.character === item.startCol && selEnd.character === item.endCol;
      let targetIdx;
      if (backwards) {
        for (let i = 0; i < rangeList.length; i++) {
          const item = rangeList[i];
          if (isSameZeroWidth(item)) continue;
          if (item.line < selStart.line || (item.line === selStart.line && item.endCol <= selStart.character)) {
            targetIdx = i;
          }
        }
        if (targetIdx === undefined) targetIdx = rangeList.length - 1;
      } else {
        targetIdx = rangeList.findIndex((item) =>
          !isSameZeroWidth(item) && (item.line > selEnd.line || (item.line === selEnd.line && item.startCol >= selEnd.character)));
        if (targetIdx < 0) targetIdx = 0;
      }
      const range = rangeList[targetIdx];
      if (!range || range.line < 0 || range.line >= activeEd.document.lineCount) {
        return;
      }
      jumpToRange(activeEd, range, targetIdx, rangeList.length, label);
      if (panel && typeof panel.onCursor === 'function') {
        panel.onCursor(range.line);
      }
      return;
    }
    const lines = [...new Set([].concat(...keyList.map((k) => r[k] || [])))].sort((a, b) => a - b);
    if (lines.length === 0) {
      vscode.window.setStatusBarMessage(emptyMsg, 4000);
      return;
    }
    const activeEd = typeof ensureVisibleEditor === 'function' ? await ensureVisibleEditor(editor, panel, true) : editor;
    if (!activeEd || !activeEd.document || activeEd.document.isClosed) {
      return;
    }
    if (startVersion !== undefined && activeEd.document.version !== startVersion) {
      vscode.window.setStatusBarMessage('扫描期间文档已变化，请重试跳转', 3000);
      return;
    }
    const cursor = (activeEd.selection || editor.selection).active.line;
    let target;
    if (backwards) {
      target = undefined;
      for (const i of lines) {
        if (i < cursor) {
          target = i;
        }
      }
      if (target === undefined) {
        target = lines[lines.length - 1];
      }
    } else {
      target = lines.find((i) => i > cursor);
      if (target === undefined) {
        target = lines[0];
      }
    }
    if (target === undefined || target < 0 || target >= activeEd.document.lineCount) {
      return;
    }
    jumpToLine(activeEd, lines, target, label);
    if (panel && typeof panel.onCursor === 'function') {
      panel.onCursor(target);
    }
  };

  reg('nextProblem', makeJump(['ws', 'mid'], '空白', '全文没有空白问题（行首/正文）✓', false));
  reg('prevProblem', makeJump(['ws', 'mid'], '空白', '全文没有空白问题（行首/正文）✓', true));
  reg('nextShort', makeJump('short', '残留短行', '全文没有标点短行 ✓', false));
  reg('prevShort', makeJump('short', '残留短行', '全文没有标点短行 ✓', true));
  reg('nextQuote', makeJump('quote', '引号配对', '全文没有引号配对问题 ✓', false));
  reg('prevQuote', makeJump('quote', '引号配对', '全文没有引号配对问题 ✓', true));

  const chapterJump = (backwards) => async () => {
    let editor = panel.editor();
    if (!editor) {
      vscode.window.setStatusBarMessage('当前没有打开的文件', 3000);
      return;
    }
    editor = resolveLiveEditor(editor);
    const startVersion = editor.document.version;
    let entries;
    try {
      entries = await panel.chapterEntries(editor.document);
    } catch (err) {
      vscode.window.setStatusBarMessage('章节识别失败：' + ((err && err.message) || err), 5000);
      return;
    }
    if (editor.document.isClosed) {
      return;
    }
    if (startVersion !== undefined && editor.document.version !== startVersion) {
      vscode.window.setStatusBarMessage('扫描期间文档已变化，请重试跳转', 3000);
      return;
    }
    const lines = entries.map(entry => entry.line);
    if (lines.length === 0) {
      vscode.window.setStatusBarMessage('未识别到章节名（可调整 novelToolkit.chapterPattern）', 4000);
      return;
    }
    const activeEd = typeof ensureVisibleEditor === 'function' ? await ensureVisibleEditor(editor, panel, true) : editor;
    if (!activeEd || !activeEd.document || activeEd.document.isClosed) {
      return;
    }
    if (startVersion !== undefined && activeEd.document.version !== startVersion) {
      vscode.window.setStatusBarMessage('扫描期间文档已变化，请重试跳转', 3000);
      return;
    }
    const cursor = (activeEd.selection || editor.selection).active.line;
    let target;
    if (backwards) {
      target = undefined;
      for (const i of lines) {
        if (i < cursor) {
          target = i;
        }
      }
      if (target === undefined) {
        target = lines[lines.length - 1];
      }
    } else {
      target = lines.find((i) => i > cursor);
      if (target === undefined) {
        target = lines[0];
      }
    }
    if (target === undefined || target < 0 || target >= activeEd.document.lineCount) {
      return;
    }
    const col = leadingWhitespaceLength(activeEd.document.lineAt(target));
    const start = new vscode.Position(target, col);
    activeEd.revealRange(new vscode.Range(start, start), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    activeEd.selection = new vscode.Selection(start, start);
    if (panel && typeof panel.onCursor === 'function') {
      panel.onCursor(target);
    }
    const title = activeEd.document.lineAt(target).text.trim().slice(0, 30);
    vscode.window.setStatusBarMessage(
      '章节 ' + (lines.indexOf(target) + 1) + ' / ' + lines.length + '：' + title, 5000
    );
  };

  reg('nextChapter', chapterJump(false));
  reg('prevChapter', chapterJump(true));

  reg('chapterList', async () => {
    const editor = panel.editor();
    if (!editor) {
      return noDoc();
    }
    const doc = editor.document;
    let entries;
    try {
      entries = await panel.chapterEntries(doc);
    } catch (err) {
      vscode.window.setStatusBarMessage('章节识别失败：' + ((err && err.message) || err), 5000);
      return;
    }
    if (doc.isClosed) {
      return;
    }
    if (entries.length === 0) {
      return vscode.window.showInformationMessage('未识别到章节名（可调整设置里的 novelToolkit.chapterPattern）');
    }
    const items = entries.map((e) => {
      const num = e.kind === 'volume' ? null : chapters.chapterNumber(e.title);
      return {
        label: (e.kind === 'volume' ? '▍[卷] ' : '') + e.title.slice(0, 60),
        description: (num !== null ? '#' + num + ' · ' : '') + '第 ' + (e.line + 1) + ' 行',
        line: e.line,
      };
    });
    const pick = await vscode.window.showQuickPick(items, {
      placeHolder: '共 ' + items.length + ' 项（含卷），选择后跳转',
      matchOnDescription: true,
    });
    if (pick) {
      const ok = panel.jump(pick.line, { preserveFocus: false }, doc);
      if (ok === false) {
        vscode.window.setStatusBarMessage('原文档已关闭或行数已变化，请重新打开章节列表', 4000);
      }
    }
  });
}

module.exports = { registerNavigationCommands };
