'use strict';

// 批量处理服务: 对文件夹内全部 txt 执行整理流水线
// —— 递归扫描 .txt（跳过 .bak）；解码用 engine/encoding（GB2312/GBK/GB18030/Big5/UTF-16 自动识别）
// —— 整理流水线 = 合并段落内换行 → 去缩进 → 添加首行缩进（对已规范文件幂等）
// —— 可选 .bak 备份（novelToolkit.batchBackup，默认开）；输出统一 UTF-8

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const transforms = require('../engine/transforms');
const { decodeToUtf8 } = require('../engine/encoding');
const { AnalysisWorker } = require('../engine/analysis-worker');

const TXT_RE = /\.txt$/i;
const BAK_RE = /\.bak$/i;

// 同时接受 AbortSignal 和 VS Code CancellationToken。
const isCancelled = (signal) => !!(signal && (signal.aborted || signal.isCancellationRequested));
// 文件之间让出事件循环，宿主才能接收取消事件并更新进度。
const yieldToHost = () => new Promise((resolve) => setImmediate(resolve));
const normBatchPath = (p) => {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
};

function walkTxt(dir, out, errors, isRoot = true) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (e) {
    if (!isRoot && errors) {
      errors.push(dir + ' (' + e.message + ')');
      return out;
    }
    throw e;
  }
  for (const name of names) {
    const p = path.join(dir, name);
    let st;
    try {
      st = fs.lstatSync(p);
    } catch (e) {
      continue;
    }
    if (st.isSymbolicLink()) {
      continue; // 不跟随符号链接/junction：指向祖先目录时会无限递归
    }
    if (st.isDirectory()) {
      walkTxt(p, out, errors, false);
    } else if (TXT_RE.test(name) && !BAK_RE.test(name)) {
      out.push(p);
    }
  }
  return out;
}

// 原子写盘：先写同目录唯一临时文件，再同盘 rename——崩溃/断电不会留下半个文件
function assertNotSymlink(file) {
  try {
    if (fs.lstatSync(file).isSymbolicLink()) {
      throw new Error('拒绝写入符号链接文件: ' + file);
    }
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
}

function writeFileAtomic(file, data) {
  assertNotSymlink(file);
  const tmp = file + '.' + crypto.randomBytes(8).toString('hex') + '.tmp';
  try {
    fs.writeFileSync(tmp, data, { flag: 'wx' });
    try {
      fs.renameSync(tmp, file);
    } catch (e) {
      if (process.platform !== 'win32' || (e.code !== 'EPERM' && e.code !== 'EACCES')) throw e;
      fs.copyFileSync(tmp, file);
    }
  } finally {
    try { fs.unlinkSync(tmp); } catch (e2) { /* 尽力清理 */ }
  }
}

// 备份铁律：.bak 只在不存在时新建（保留最早原文）；已有备份绝不覆盖
function writeBackupOnce(file, buf) {
  const bak = file + '.bak';
  try {
    fs.lstatSync(bak);
    return false; // 包括悬空符号链接在内，只要路径存在就绝不写入
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  try { fs.writeFileSync(bak, buf, { flag: 'wx' }); } catch (e) { if (e.code === 'EEXIST') return false; throw e; }
  return true;
}

class BatchProcessor {
  constructor() {
    this.cancelled = false;
  }

  cancel() {
    this.cancelled = true;
  }

  list(folder, errors) {
    this.cancelled = false;
    return walkTxt(folder, [], errors, true);
  }

  // 整理流水线: 合并换行 → 去缩进 → 加缩进（可选 .bak 备份）
  processOne(file, opts, prepared) {
    const o = Object.assign(
      {
        indentStartsParagraph: true,
        smartParagraphs: true,
        keepBlankLines: true,
        indentString: '　　',
        skipChapterTitles: false,
        normalizeExisting: true,
        chapterPattern: undefined,
        backup: true,
        eol: '\r\n',
      },
      opts
    );
    const buf = prepared ? prepared.buf : fs.readFileSync(file);
    const det = prepared ? prepared.det : decodeToUtf8(buf);
    const sourceEncoding = det.encoding;
    const original = det.text;
    if (original.includes('\uFFFD') || original.includes('\u0000')) return { file, sourceEncoding, changed: false, skipped: true, needsReview: true, merged: 0, paragraphs: 0 };
    if (original === '') return { file, sourceEncoding, changed: false, merged: 0, paragraphs: 0, needsReview: false };

    let r;
    let id;
    if (prepared && prepared.result) {
      r = prepared.result.merged;
      id = prepared.result.indented;
    } else {
      const lines = original.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
      r = transforms.mergeLines(lines, {
        indentStartsParagraph: o.indentStartsParagraph,
        smartParagraphs: o.smartParagraphs,
        keepBlankLines: o.keepBlankLines,
        chapterPattern: o.chapterPattern,
      });
      id = transforms.indentLines(transforms.dedentLines(r.lines).lines, {
        indentString: o.indentString,
        skipChapterTitles: o.skipChapterTitles,
        chapterPattern: o.chapterPattern,
        normalizeExisting: o.normalizeExisting,
      });
    }
    const outText = id.lines.join(o.eol) + o.eol;
    const needsTranscode = sourceEncoding !== 'utf8' && sourceEncoding !== 'utf8bom';
    const changed = outText !== original || needsTranscode;

    if (changed) {
      if (o.backup) {
        writeBackupOnce(file, buf);
      }
      const prefix = sourceEncoding === 'utf8bom' ? '\ufeff' : '';
      writeFileAtomic(file, prefix + outText);
    }
    return {
      file,
      sourceEncoding,
      changed,
      merged: r.merged,
      paragraphs: r.paragraphs,
      needsReview: false,
    };
  }

  // 批量整理: 返回 { total, changed, unchanged, errors, needsReview[], skippedDirty[] }
  async processFolder(folder, opts = {}) {
    const errors = [];
    const files = this.list(folder, errors);
    const results = { total: files.length, changed: 0, unchanged: 0, errors, needsReview: [], skippedDirty: [], files: [] };
    if (this.cancelled || isCancelled(opts.signal)) {
      results.cancelled = true;
      return results;
    }
    const excludeSet = opts.excludeFiles ? new Set(Array.from(opts.excludeFiles, normBatchPath)) : null;
    const runnableFiles = excludeSet
      ? files.filter((file) => {
          if (excludeSet.has(normBatchPath(file))) {
            results.skippedDirty.push(file);
            return false;
          }
          return true;
        })
      : files;
    const analysis = new AnalysisWorker();
    const signal = opts.signal;
    const onCancel = () => {
      this.cancelled = true;
      analysis.dispose();
    };
    let cancelLink = null;
    if (signal) {
      if (typeof signal.onCancellationRequested === 'function') {
        cancelLink = signal.onCancellationRequested(onCancel);
      } else if (typeof signal.addEventListener === 'function') {
        signal.addEventListener('abort', onCancel, { once: true });
      }
    }
    let processed = 0;
    try {
    for (const file of runnableFiles) {
      await yieldToHost();
      if (this.cancelled || isCancelled(signal)) {
        results.cancelled = true;
        break;
      }
      try {
        let prepared;
        const statBefore = await fs.promises.lstat(file);
        if (statBefore.isSymbolicLink()) {
          throw new Error('拒绝读取符号链接文件: ' + file);
        }
        if (statBefore.size > 512000) {
          const buf = await fs.promises.readFile(file);
          const det = decodeToUtf8(buf);
          if (det.text.includes('\uFFFD') || det.text.includes('\u0000')) {
            prepared = { buf, det };
          } else {
            const workerOptions = {};
            for (const key of ['indentStartsParagraph', 'smartParagraphs', 'keepBlankLines', 'indentString', 'skipChapterTitles', 'normalizeExisting', 'chapterPattern']) { if (opts[key] !== undefined) workerOptions[key] = opts[key]; }
            const result = await analysis.run('batch', { text: det.text, options: workerOptions });
            if (this.cancelled || isCancelled(signal)) { results.cancelled = true; break; }
            const statAfter = await fs.promises.lstat(file);
            if (statAfter.isSymbolicLink()) throw new Error('处理期间文件变为符号链接，跳过写入');
            if (statAfter.size !== statBefore.size || statAfter.mtimeMs !== statBefore.mtimeMs) throw new Error('处理期间文件已修改，跳过写入');
            prepared = { buf, det, result };
          }
        }
        const r = this.processOne(file, opts, prepared);
        results.files.push(r);
        if (r.needsReview) results.needsReview.push(file);
        else if (r.changed) results.changed++;
        else results.unchanged++;
        processed++;
        if (opts.onProgress) opts.onProgress(file, r, processed, runnableFiles.length);
      } catch (e) {
        if (this.cancelled || isCancelled(signal)) {
          results.cancelled = true;
          break;
        }
        processed++;
        results.errors.push(file + ' (' + e.message + ')');
        if (opts.onProgress) opts.onProgress(file, { file, changed: false, error: e.message }, processed, runnableFiles.length);
      }
    }
    } finally {
      if (cancelLink && typeof cancelLink.dispose === 'function') {
        cancelLink.dispose();
      } else if (signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onCancel);
      }
      analysis.dispose();
    }
    return results;
  }

}

module.exports = { BatchProcessor, walkTxt };
