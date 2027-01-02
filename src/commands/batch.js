'use strict';

// 批量命令：文件夹批量整理
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { BatchProcessor } = require('../service/batch');

function pickFolder(defaultPath) {
  return vscode.window.showOpenDialog({
    canSelectFolders: true,
    canSelectFiles: false,
    canSelectMany: false,
    openLabel: '选择文件夹',
    defaultUri: defaultPath ? vscode.Uri.file(defaultPath) : undefined,
  });
}

function resolveDefaultBatchFolder(scrape) {
  const candidates = [];
  if (scrape && typeof scrape.cool18OutputRoot === 'function') candidates.push(scrape.cool18OutputRoot());
  if (scrape && typeof scrape.pixivOutputRoot === 'function') candidates.push(scrape.pixivOutputRoot());
  for (const dir of candidates) {
    if (!dir) continue;
    try {
      if (fs.existsSync(dir)) return dir;
    } catch (_) { /* ignore */ }
  }
  return undefined;
}

function summarizeBatch(r) {
  const lines = ['批量整理完成：共 ' + r.total + ' 个 txt'];
  lines.push('有改动 ' + r.changed + ' 个、已规范 ' + r.unchanged + ' 个');
  if (r.skippedDirty && r.skippedDirty.length) lines.push('跳过未保存 ' + r.skippedDirty.length + ' 个');
  if (r.errors.length) lines.push('出错 ' + r.errors.length + ' 个');
  if (r.needsReview && r.needsReview.length) lines.push('解码存疑已跳过 ' + r.needsReview.length + ' 个');
  if (r.cancelled) lines.push('（已取消）');
  return lines.join('，');
}

function normFolderPath(p) {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function registerBatchCommands({ reg, scrape, cfg }) {
  const batch = new BatchProcessor();
  let running = false;
  const runBatch = async (action) => {
    if (running) {
      vscode.window.showInformationMessage('已有批量任务进行中，请等它完成或先取消');
      return;
    }
    running = true;
    try {
      return await action();
    } finally {
      running = false;
    }
  };

  reg('batchProcess', async () => {
    const result = await runBatch(async () => {
      const picks = await pickFolder(resolveDefaultBatchFolder(scrape));
      if (!picks || !picks.length) return;
      const folder = picks[0].fsPath;
      const folderResolved = normFolderPath(folder);
      const folderPrefix = folderResolved.endsWith(path.sep) ? folderResolved : folderResolved + path.sep;
      const dirtyDocs = (vscode.workspace && Array.isArray(vscode.workspace.textDocuments))
        ? vscode.workspace.textDocuments.filter((d) => {
            if (!d || !d.isDirty || !d.uri || d.uri.scheme !== 'file' || !d.uri.fsPath) return false;
            if (!/\.txt$/i.test(d.uri.fsPath) || /\.bak$/i.test(d.uri.fsPath)) return false;
            return normFolderPath(d.uri.fsPath).startsWith(folderPrefix);
          })
        : [];
      let excludeFiles;
      if (dirtyDocs.length > 0 && typeof vscode.window.showWarningMessage === 'function') {
        const names = dirtyDocs.slice(0, 3).map((d) => path.basename(d.uri.fsPath)).join('、');
        const choice = await vscode.window.showWarningMessage(
          '选定文件夹中有 ' + dirtyDocs.length + ' 个文件在编辑器内有未保存修改（' + names + (dirtyDocs.length > 3 ? ' 等' : '') + '），直接写盘可能与当前编辑冲突。',
          '先保存并继续',
          '跳过未保存文件',
          '取消'
        );
        if (choice === '先保存并继续') {
          for (const d of dirtyDocs) {
            const ok = await d.save();
            if (!ok) {
              vscode.window.showErrorMessage('保存 ' + path.basename(d.uri.fsPath) + ' 失败，已中止批量整理');
              return;
            }
          }
        } else if (choice === '跳过未保存文件') {
          excludeFiles = new Set(dirtyDocs.map((d) => d.uri.fsPath));
        } else {
          return;
        }
      }
      const backup = cfg().get('batchBackup', true);
      const r = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: '批量整理（合并换行→贴左→缩进）', cancellable: true },
        (progress, token) => batch.processFolder(folder, {
          backup,
          excludeFiles,
          signal: token,
          indentStartsParagraph: cfg().get('indentStartsParagraph', true),
          smartParagraphs: cfg().get('smartParagraphs', true),
          keepBlankLines: cfg().get('keepBlankLines', true),
          indentString: cfg().get('indentString', '　　'),
          skipChapterTitles: cfg().get('indentSkipChapterTitles', false),
          normalizeExisting: cfg().get('indentNormalizeExisting', true),
          chapterPattern: cfg().get('chapterPattern'),
          onProgress: (file, res, done, total) => {
            const tag = res && res.error ? '出错跳过' : (res && res.needsReview ? '解码存疑跳过' : (res && res.changed ? '已整理' : '无改动'));
            const prefix = total ? '[' + done + '/' + total + '] ' : '';
            progress.report({
              increment: total ? (100 / total) : undefined,
              message: prefix + path.basename(file) + ' → ' + tag,
            });
          },
        })
      );
      return { folder, r };
    });
    if (!result) return;
    const { folder, r } = result;
    scrape.log(summarizeBatch(r) + ' → ' + folder);
    for (const error of r.errors) scrape.log(error);
    for (const file of r.needsReview || []) scrape.log('解码存疑，原文保留：' + file);
    for (const file of r.skippedDirty || []) scrape.log('已有未保存编辑，跳过：' + file);
    const pick = await vscode.window.showInformationMessage(
      summarizeBatch(r), '打开文件夹', '查看日志');
    if (pick === '打开文件夹') scrape.openOutputDir(folder);
    if (pick === '查看日志') scrape.showLog();
  });

}

module.exports = { registerBatchCommands };
