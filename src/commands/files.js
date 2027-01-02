'use strict';

// 文件命令：重命名当前文件
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { noDoc } = require('../core/editor');
const { findTabViewColumn } = require('../core/doc');

function registerFileCommands({ reg, panel, checker }) {
  let renaming = false;
  reg('renameFile', async () => {
    const editor = panel.editor();
    if (!editor) {
      return noDoc();
    }
    if (renaming) {
      return vscode.window.showInformationMessage('文件重命名正在进行中，请先完成当前操作');
    }
    renaming = true;
    try {
    const doc = editor.document;
    if (doc.uri.scheme !== 'file') {
      return vscode.window.showInformationMessage(
        '当前是未保存的新文件：先 Ctrl+S 保存为本地文件，再点文件名重命名');
    }
    if (doc.isDirty) {
      return vscode.window.showWarningMessage('文件有未保存的修改，请先 Ctrl+S 保存，再重命名');
    }
    const oldPath = doc.uri.fsPath;
    const dir = path.dirname(oldPath);
    const oldName = path.basename(oldPath);
    const ext = path.extname(oldName);
    const newName = await vscode.window.showInputBox({
      prompt: '输入新的文件名（同名文件会被拒绝；漏写扩展名会自动补上）',
      value: oldName,
      ignoreFocusOut: true,
    });
    if (newName === undefined || !newName.trim() || newName.trim() === oldName) {
      return;
    }
    if (doc.isClosed) {
      return noDoc();
    }
    if (doc.isDirty) {
      return vscode.window.showWarningMessage('文件有未保存的修改，请先 Ctrl+S 保存，再重命名');
    }
    let clean = newName.trim();
    if (!clean.toLowerCase().endsWith(ext.toLowerCase())) {
      clean += ext;
    }
    if (clean === oldName) {
      return;
    }
    const stem = clean.slice(0, clean.length - ext.length);
    const trimmedStem = stem.trim();
    if (!trimmedStem || /^\.+$/.test(trimmedStem)) {
      return vscode.window.showErrorMessage('请输入有效的文件名（不能只包含扩展名或纯点号）');
    }
    if (/[\x00-\x1f]/.test(clean) || /[. ]$/.test(clean) || /[. ]$/.test(stem) ||
        /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i.test(trimmedStem)) {
      return vscode.window.showErrorMessage('文件名含非法字符/Windows 保留名（CON、NUL 等），或以点/空格结尾');
    }
    if (/[\\/:*?"<>|]/.test(clean) || path.basename(clean) !== clean || path.dirname(path.resolve(dir, clean)) !== path.resolve(dir)) {
      return vscode.window.showErrorMessage('请输入文件名，不能包含目录或路径分隔符');
    }
    const newPath = path.join(dir, clean);
    const newUri = vscode.Uri.file(newPath);
    const tabColumn = findTabViewColumn(doc.uri, vscode.window && vscode.window.tabGroups);
    const viewColumn = tabColumn !== undefined ? tabColumn : editor.viewColumn;
    const oldUriStr = doc.uri && typeof doc.uri.toString === 'function' ? doc.uri.toString() : '';
    const savedSel = editor.selection && editor.selection.active
      ? {
          anchorLine: editor.selection.anchor ? editor.selection.anchor.line : editor.selection.active.line,
          anchorChar: editor.selection.anchor ? editor.selection.anchor.character : editor.selection.active.character,
          activeLine: editor.selection.active.line,
          activeChar: editor.selection.active.character,
        }
      : null;
    const stateSnap = checker && typeof checker.snapshotState === 'function' ? checker.snapshotState(doc.uri) : null;
    try {
      await vscode.workspace.fs.rename(doc.uri, newUri, { overwrite: false });
    } catch (e) {
      let caseRenamed = false;
      if (clean.toLowerCase() === oldName.toLowerCase() && (process.platform === 'win32' || process.platform === 'darwin')) {
        try {
          const stOld = fs.statSync(oldPath);
          const stNew = fs.statSync(newPath);
          if (stOld.dev === stNew.dev && stOld.ino === stNew.ino) {
            const tmpUri = vscode.Uri.file(path.join(dir, '.rename-' + crypto.randomBytes(6).toString('hex') + '-' + clean));
            await vscode.workspace.fs.rename(doc.uri, tmpUri, { overwrite: false });
            try {
              await vscode.workspace.fs.rename(tmpUri, newUri, { overwrite: false });
            } catch (renameBackErr) {
              try { await vscode.workspace.fs.rename(tmpUri, doc.uri, { overwrite: false }); } catch (_) { /* ignore */ }
              throw renameBackErr;
            }
            caseRenamed = true;
          }
        } catch (_) { /* 落入下方统一报错 */ }
      }
      if (!caseRenamed) {
        return vscode.window.showErrorMessage('重命名失败：' + (e.message || e) + '（同名文件已存在？）');
      }
    }
    if (checker) {
      if (stateSnap && typeof checker.restoreState === 'function') {
        checker.restoreState(doc.uri, newUri, stateSnap);
      } else if (typeof checker.moveState === 'function') {
        checker.moveState(doc.uri, newUri);
      }
    }
    let newDoc;
    let shown;
    try {
      newDoc = await vscode.workspace.openTextDocument(newUri);
      shown = await vscode.window.showTextDocument(newDoc, { viewColumn, preserveFocus: true });
    } catch (openErr) {
      panel.scheduleUpdate(40);
      if (checker && typeof checker.refreshStatusBar === 'function') {
        checker.refreshStatusBar();
      }
      return vscode.window.showWarningMessage('已重命名为：' + clean + '，但重新打开新文件失败：' + ((openErr && openErr.message) || openErr));
    }
    if (
      savedSel && shown && shown.document && !shown.document.isClosed && shown.document.lineCount > 0 &&
      typeof vscode.Position === 'function' && typeof vscode.Selection === 'function'
    ) {
      try {
        const clampPos = (line, ch) => {
          const l = Math.max(0, Math.min(shown.document.lineCount - 1, Number(line) || 0));
          const maxCol = typeof shown.document.lineAt === 'function' ? shown.document.lineAt(l).text.length : Math.max(0, Number(ch) || 0);
          return new vscode.Position(l, Math.max(0, Math.min(maxCol, Number(ch) || 0)));
        };
        const anchor = clampPos(savedSel.anchorLine, savedSel.anchorChar);
        const active = clampPos(savedSel.activeLine, savedSel.activeChar);
        shown.selection = new vscode.Selection(anchor, active);
        if (typeof shown.revealRange === 'function' && typeof vscode.Range === 'function') {
          shown.revealRange(new vscode.Range(active, active), vscode.TextEditorRevealType && vscode.TextEditorRevealType.InCenterIfOutsideViewport);
        }
      } catch (_) { /* 忽略恢复光标的非关键异常 */ }
    }
    const newUriStr = (newDoc && newDoc.uri && typeof newDoc.uri.toString === 'function')
      ? newDoc.uri.toString()
      : (typeof newUri.toString === 'function' ? newUri.toString() : '');
    if (oldUriStr && oldUriStr !== newUriStr && vscode.window && vscode.window.tabGroups && Array.isArray(vscode.window.tabGroups.all)) {
      try {
        for (const group of vscode.window.tabGroups.all) {
          for (const tab of group.tabs || []) {
            const tabUri = tab && tab.input && tab.input.uri;
            if (tabUri && typeof tabUri.toString === 'function' && tabUri.toString() === oldUriStr && !tab.isDirty) {
              await vscode.window.tabGroups.close(tab, true);
            }
          }
        }
      } catch (_) { /* 忽略非关键旧标签清理 */ }
    }
    panel.lastEditor = shown;
    panel.scheduleUpdate(40);
    if (checker && typeof checker.refreshStatusBar === 'function') {
      checker.refreshStatusBar();
    }
    vscode.window.showInformationMessage('已重命名为：' + clean);
    } finally {
      renaming = false;
    }
  });
}

module.exports = { registerFileCommands };
