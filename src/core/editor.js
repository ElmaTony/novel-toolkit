'use strict';

// 编辑器共享工具：文档行读取、EOL、整篇替换、问题行跳转
// 命令模块只依赖这里，不直接重复实现这些底层操作。

const vscode = require('vscode');
const { isDocEditor, leadingWhitespaceLength } = require('./doc');
const { firstSpaceIssueRange } = require('../engine/transforms');
const chapters = require('../engine/chapters');

function docLines(doc) {
  const out = new Array(doc.lineCount);
  for (let i = 0; i < doc.lineCount; i++) {
    out[i] = doc.lineAt(i).text;
  }
  return out;
}

function docText(doc) {
  return typeof doc.getText === 'function' ? doc.getText() : docLines(doc).join('\n');
}

const eolOf = (doc) => (doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n');

async function applyLines(editor, newLines, successMsg, actions = []) {
  const doc = editor && editor.document;
  if (!doc || doc.isClosed) {
    return Array.isArray(actions) && actions.length > 0 ? { ok: false, picked: undefined } : false;
  }
  const safeLines = Array.isArray(newLines) && newLines.length ? newLines : [''];
  const edit = new vscode.WorkspaceEdit();
  let usedSparse = false;
  let noChanges = false;
  if (doc.lineCount === safeLines.length) {
    const changed = [];
    const limit = safeLines.length >= 200 ? Math.min(200, Math.floor(safeLines.length * 0.2)) : 0;
    for (let i = 0; i < safeLines.length; i++) {
      if (doc.lineAt(i).text !== safeLines[i]) {
        changed.push(i);
        if (changed.length > limit) break;
      }
    }
    if (changed.length === 0) {
      usedSparse = true;
      noChanges = true;
    } else if (safeLines.length >= 200 && changed.length <= limit) {
      for (const idx of changed) {
        edit.replace(doc.uri, new vscode.Range(idx, 0, idx, doc.lineAt(idx).text.length), safeLines[idx]);
      }
      usedSparse = true;
    }
  }
  if (!usedSparse) {
    const lastLine = doc.lineCount > 0 ? doc.lineCount - 1 : 0;
    const lastCol = doc.lineCount > 0 ? doc.lineAt(lastLine).text.length : 0;
    edit.replace(
      doc.uri,
      new vscode.Range(0, 0, lastLine, lastCol),
      safeLines.join(eolOf(doc))
    );
  }
  const ok = noChanges ? true : await vscode.workspace.applyEdit(edit);
  if (Array.isArray(actions) && actions.length > 0) {
    if (!ok) {
      vscode.window.showErrorMessage('修改失败，请重试');
      return { ok: false, picked: undefined };
    }
    const picked = await vscode.window.showInformationMessage(successMsg, ...actions);
    return { ok: true, picked };
  }
  if (ok) {
    vscode.window.showInformationMessage(successMsg);
  } else {
    vscode.window.showErrorMessage('修改失败，请重试');
  }
  return ok;
}

function isTargetChapterLine(doc, target) {
  const slice = [];
  let localIndex = 0;
  if (target > 0) {
    slice.push(doc.lineAt(target - 1).text);
    localIndex = 1;
  }
  slice.push(doc.lineAt(target).text);
  if (target + 1 < doc.lineCount) {
    slice.push(doc.lineAt(target + 1).text);
  }
  let pattern;
  try {
    if (vscode.workspace && typeof vscode.workspace.getConfiguration === 'function') {
      pattern = vscode.workspace.getConfiguration('novelToolkit').get('chapterPattern');
    }
  } catch (_) { /* ignore */ }
  return chapters.chapterLines(slice, pattern).includes(localIndex);
}

function findTabViewColumn(uri) {
  if (!uri || !vscode.window || !vscode.window.tabGroups || !Array.isArray(vscode.window.tabGroups.all)) {
    return undefined;
  }
  const keyOf = (u) => {
    if (!u) return '';
    if (typeof u.toString === 'function') {
      const s = u.toString();
      if (s && s !== '[object Object]') return s;
    }
    return typeof u.fsPath === 'string' ? u.fsPath : '';
  };
  const target = keyOf(uri);
  if (!target) return undefined;
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of (group && group.tabs) || []) {
      const inp = tab && tab.input;
      if (!inp) continue;
      if (keyOf(inp.uri) === target || keyOf(inp.original) === target || keyOf(inp.modified) === target) {
        return group.viewColumn;
      }
    }
  }
  return undefined;
}

async function ensureVisibleEditor(editor, panel, preserveFocus = true) {
  if (!editor || !editor.document || editor.document.isClosed) {
    return null;
  }
  const visible = vscode.window && Array.isArray(vscode.window.visibleTextEditors)
    ? vscode.window.visibleTextEditors
    : null;
  if (!visible || visible.includes(editor)) {
    return editor;
  }
  const sameDoc = visible.find((ve) => ve && ve.document === editor.document && !ve.document.isClosed);
  if (sameDoc) {
    if (panel && isDocEditor(sameDoc)) {
      panel.lastEditor = sameDoc;
    }
    return sameDoc;
  }
  if (typeof vscode.window.showTextDocument === 'function') {
    const tabColumn = findTabViewColumn(editor.document.uri);
    const viewColumn = tabColumn !== undefined ? tabColumn : editor.viewColumn;
    try {
      const shown = await vscode.window.showTextDocument(editor.document, {
        viewColumn,
        preserveFocus,
      });
      if (shown && shown.document && !shown.document.isClosed) {
        if (panel && isDocEditor(shown)) {
          panel.lastEditor = shown;
        }
        return shown;
      }
    } catch (_) { /* 回退原编辑器引用 */ }
  }
  return editor;
}

function jumpToRange(editor, range, index, total, label) {
  const start = new vscode.Position(range.line, range.startCol);
  const end = new vscode.Position(range.line, range.endCol);
  editor.revealRange(new vscode.Range(start, end), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  editor.selection = new vscode.Selection(start, end);
  vscode.window.setStatusBarMessage(
    (label || '空白') + '：第 ' + (range.line + 1) + ' 行，第 ' + (index + 1) + ' / ' + total + ' 处',
    5000
  );
}

function jumpToLine(editor, lines, target, label) {
  const lineObj = editor.document.lineAt(target);
  const firstNonWs = leadingWhitespaceLength(lineObj);
  let startCol = 0;
  let endCol = firstNonWs;
  if (typeof lineObj.text === 'string') {
    if (label === '残留短行' || label === '引号配对') {
      startCol = firstNonWs;
      endCol = lineObj.text.trimEnd().length;
    } else if ((label === '空白' || !label) && firstNonWs === 0) {
      const hit = firstSpaceIssueRange(lineObj.text, isTargetChapterLine(editor.document, target));
      if (hit) {
        startCol = hit.startCol;
        endCol = hit.endCol;
      }
    }
  }
  const defaultLabel = firstNonWs > 0 ? '行首空白' : '空白';
  const start = new vscode.Position(target, startCol);
  const end = new vscode.Position(target, endCol);
  editor.revealRange(new vscode.Range(start, end), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  editor.selection = new vscode.Selection(start, end);
  vscode.window.setStatusBarMessage(
    (label || defaultLabel) + '：第 ' + (target + 1) + ' 行，第 ' + (lines.indexOf(target) + 1) + ' / ' + lines.length + ' 处',
    5000
  );
}

const noDoc = () => vscode.window.showInformationMessage('当前没有打开的文件');

module.exports = { isDocEditor, docLines, docText, eolOf, leadingWhitespaceLength, applyLines, jumpToLine, jumpToRange, ensureVisibleEditor, noDoc };
