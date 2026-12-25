'use strict';

// 零 vscode 依赖的编辑器文档判定，供扩展入口、editor 工具与 Webview 面板宿主共用。
function isDocEditor(editor) {
  if (!editor || !editor.document || editor.document.isClosed) {
    return false;
  }
  const scheme = editor.document.uri && editor.document.uri.scheme;
  return !scheme || scheme === 'file' || scheme === 'untitled';
}

function leadingWhitespaceLength(lineObj) {
  if (lineObj && typeof lineObj.text === 'string') {
    return (lineObj.text.match(/^\s*/) || [''])[0].length;
  }
  return (lineObj && lineObj.firstNonWhitespaceCharacterIndex) || 0;
}

function uriKey(uri) {
  if (!uri) return '';
  if (typeof uri === 'string') return uri;
  if (typeof uri.toString === 'function') {
    const str = uri.toString();
    if (str && str !== '[object Object]') return str;
  }
  return typeof uri.fsPath === 'string' ? uri.fsPath : '';
}

function isUriOpenInTabs(uri, tabGroups, visibleEditors) {
  if (!uri) return false;
  if (!tabGroups || !Array.isArray(tabGroups.all)) return true;
  const target = uriKey(uri);
  if (!target) return true;
  if (Array.isArray(visibleEditors)) {
    for (const ed of visibleEditors) {
      if (ed && ed.document && !ed.document.isClosed && uriKey(ed.document.uri) === target) {
        return true;
      }
    }
  }
  for (const group of tabGroups.all) {
    for (const tab of (group && group.tabs) || []) {
      const inp = tab && tab.input;
      if (!inp) continue;
      if (
        uriKey(inp.uri) === target ||
        uriKey(inp.original) === target ||
        uriKey(inp.modified) === target
      ) {
        return true;
      }
    }
  }
  return false;
}

function findTabViewColumn(uri, tabGroups) {
  if (!uri || !tabGroups || !Array.isArray(tabGroups.all)) {
    return undefined;
  }
  const target = uriKey(uri);
  if (!target) return undefined;
  for (const group of tabGroups.all) {
    for (const tab of (group && group.tabs) || []) {
      const inp = tab && tab.input;
      if (!inp) continue;
      if (
        uriKey(inp.uri) === target ||
        uriKey(inp.original) === target ||
        uriKey(inp.modified) === target
      ) {
        return group.viewColumn;
      }
    }
  }
  return undefined;
}

function readDocLines(doc) {
  if (!doc || doc.lineCount <= 0) return [];
  if (typeof doc.getText === 'function') {
    return doc.getText().split(/\r\n|\n|\r/);
  }
  const out = new Array(doc.lineCount);
  for (let i = 0; i < doc.lineCount; i++) {
    out[i] = doc.lineAt(i).text;
  }
  return out;
}

module.exports = { isDocEditor, leadingWhitespaceLength, uriKey, isUriOpenInTabs, findTabViewColumn, readDocLines };
