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

module.exports = { isDocEditor, leadingWhitespaceLength };
