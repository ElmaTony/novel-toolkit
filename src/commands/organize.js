'use strict';

// 文本整理命令：合并、缩进、空行、章节号、省略号、引号、全角半角、繁简
const vscode = require('vscode');
const transforms = require('../engine/transforms');
const chapters = require('../engine/chapters');
const { MODES, convertLines } = require('../engine/zh-convert');
const { isDocEditor, docLines, docText, eolOf, applyLines, noDoc } = require('../core/editor');
const { findTabViewColumn } = require('../core/doc');
const { AnalysisWorker, isLargeDocument } = require('../engine/analysis-worker');

const PREVIEW_SCHEME = 'novel-toolkit-preview';
const _previewStore = new Map();
let _previewProviderSub = null;
let _previewSeq = 0;
let _activePreview = null;

// 繁简转换清单输出面板与后台分析线程（懒创建, 复用）
let _t2sChannel = null;
let _organizeWorker = null;
let _t2sRunning = false;
let _t2sPicking = false;
let _t2sGeneration = 0;
let _mergeRunning = false;
let _checkChaptersRunning = false;
let _fullwidthPicking = false;
function t2sChannel() {
  if (!_t2sChannel) {
    _t2sChannel = vscode.window.createOutputChannel('小说工具箱 · 繁简转换清单');
  }
  return _t2sChannel;
}
function organizeWorker() {
  if (!_organizeWorker) {
    _organizeWorker = new AnalysisWorker();
  }
  return _organizeWorker;
}
function ensurePreviewProvider() {
  if (_previewProviderSub) return true;
  if (!vscode.workspace || typeof vscode.workspace.registerTextDocumentContentProvider !== 'function') {
    return false;
  }
  _previewProviderSub = vscode.workspace.registerTextDocumentContentProvider(PREVIEW_SCHEME, {
    provideTextDocumentContent: (uri) => _previewStore.get(uri.toString()) || '',
  });
  return true;
}
async function closePreviewTab(previewUriStr) {
  try {
    const groups = vscode.window && vscode.window.tabGroups && vscode.window.tabGroups.all;
    if (!Array.isArray(groups)) return;
    for (const group of groups) {
      for (const tab of group.tabs || []) {
        const mod = tab && tab.input && tab.input.modified;
        if (mod && typeof mod.toString === 'function' && mod.toString() === previewUriStr) {
          await vscode.window.tabGroups.close(tab, true);
        }
      }
    }
  } catch (_) { /* 忽略关闭预览标签的非关键异常 */ }
}
function renderT2sReport(ch, fileName, mode, r, isPreview) {
  const byCount = (a, b) =>
    (b.count - a.count) || (b.from.length - a.from.length) || (a.from < b.from ? -1 : a.from > b.from ? 1 : 0);
  const baseName = (fileName || '').split(/[\\/]/).pop() || '未命名文稿';
  const modeLabel = mode === MODES.STRICT ? '严格纯繁模式' : '语境智能模式';
  const formatLines = (e) => {
    const shown = e.lines.slice(0, 12).join(', ');
    const more = e.lines.length > 12 ? ' …共' + e.lines.length + '行' : '';
    return '×' + e.count + '　行 ' + shown + more;
  };
  ch.clear();
  ch.appendLine('繁→简 转换清单（' + modeLabel + (isPreview ? ' · 预览待确认' : '') + '） —— ' + baseName);
  ch.appendLine(
    '共 ' + r.totalChanges + ' 处替换 · ' + r.changedLines + ' 行变化' +
    '（纯繁字形 ' + r.strictChanges + ' 处，语境智能判定 ' + r.contextualChanges + ' 处）'
  );
  const contextual = r.real.filter((e) => e.kind === 'contextual').sort(byCount);
  const strict = r.real.filter((e) => e.kind !== 'contextual').sort(byCount);
  if (contextual.length > 0) {
    ch.appendLine('─'.repeat(56));
    ch.appendLine('【语境智能转换】（分词与句法判定，建议优先核对）×' + r.contextualChanges + ' 处：');
    for (const e of contextual) {
      ch.appendLine(e.from + ' → ' + e.to + '（语境） ' + formatLines(e));
    }
  }
  if (strict.length > 0) {
    ch.appendLine('─'.repeat(56));
    ch.appendLine('【纯繁字形转换】（确定性一对一）×' + r.strictChanges + ' 处：');
    for (const e of strict) {
      ch.appendLine(e.from + ' → ' + e.to + ' ' + formatLines(e));
    }
  }
  if (r.protectedTotal > 0) {
    ch.appendLine('─'.repeat(56));
    ch.appendLine('【简繁共用字保留】（未转换，共 ' + r.protectedTotal + ' 处）：');
    for (const e of [...r.protected].sort(byCount)) {
      ch.appendLine(e.from + '（保留） ' + formatLines(e));
    }
  }
}

async function jumpToEllipsisSingle(editor, singles, panel) {
  if (!editor || !editor.document || editor.document.isClosed || !singles || !singles.length) {
    return;
  }
  let target = singles[0];
  if (singles.length > 1 && typeof vscode.window.showQuickPick === 'function') {
    const items = singles.map((s) => {
      let preview = '';
      try { preview = editor.document.lineAt(s.line).text.trim().slice(0, 50); } catch (_) { /* ignore */ }
      return {
        label: '第 ' + (s.line + 1) + ' 行第 ' + ((s.col || 0) + 1) + ' 列：「' + s.char + '」',
        description: preview,
        single: s,
      };
    });
    const chosen = await vscode.window.showQuickPick(items, {
      placeHolder: '选择要定位的孤立点号（共 ' + items.length + ' 处）',
    });
    if (!chosen || editor.document.isClosed) return;
    target = chosen.single;
  }
  if (target.line < 0 || target.line >= editor.document.lineCount) {
    if (vscode.window && typeof vscode.window.setStatusBarMessage === 'function') {
      vscode.window.setStatusBarMessage('文档行数已变化，请重新运行省略号整改检查', 4000);
    }
    return;
  }
  if (typeof vscode.Position === 'function' && typeof vscode.Range === 'function' && typeof vscode.Selection === 'function') {
    let activeEd = editor;
    if (vscode.window && typeof vscode.window.showTextDocument === 'function' && editor.document.uri) {
      const tabColumn = findTabViewColumn(editor.document.uri, vscode.window.tabGroups);
      const viewColumn = tabColumn !== undefined ? tabColumn : editor.viewColumn;
      try {
        activeEd = (await vscode.window.showTextDocument(editor.document, { viewColumn, preserveFocus: false })) || editor;
      } catch (_) { /* ignore */ }
    }
    if (!activeEd || !activeEd.document || activeEd.document.isClosed || target.line >= activeEd.document.lineCount) {
      if (vscode.window && typeof vscode.window.setStatusBarMessage === 'function') {
        vscode.window.setStatusBarMessage('原文档已关闭或行数已变化，无法定位该孤立点号', 4000);
      }
      return;
    }
    const hasLineAt = typeof activeEd.document.lineAt === 'function';
    const lineText = hasLineAt ? String(activeEd.document.lineAt(target.line).text || '') : null;
    let col = Math.max(0, lineText !== null ? Math.min(lineText.length, target.col || 0) : (target.col || 0));
    if (lineText !== null && target.char && lineText[col] !== target.char) {
      const fallbackIdx = lineText.indexOf(target.char);
      if (fallbackIdx >= 0) col = fallbackIdx;
      else if (vscode.window && typeof vscode.window.setStatusBarMessage === 'function') {
        vscode.window.setStatusBarMessage('该行内容已变更，已定位至第 ' + (target.line + 1) + ' 行', 4000);
      }
    }
    const endCol = lineText !== null ? Math.min(lineText.length, col + (lineText[col] ? 1 : 0)) : (col + 1);
    const start = new vscode.Position(target.line, col);
    const end = new vscode.Position(target.line, endCol);
    if (typeof activeEd.revealRange === 'function') {
      activeEd.revealRange(new vscode.Range(start, end), vscode.TextEditorRevealType && vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    }
    activeEd.selection = new vscode.Selection(start, end);
    if (panel && (!isDocEditor || isDocEditor(activeEd))) {
      panel.lastEditor = activeEd;
    }
    if (panel && typeof panel.onCursor === 'function') {
      panel.onCursor(target.line);
    }
  }
}

function registerOrganizeCommands({ reg, panel, checker, cfg }) {
  reg('merge', async () => {
    const editor = panel.editor();
    if (!editor) {
      return noDoc();
    }
    if (_mergeRunning) {
      return vscode.window.showInformationMessage('合并段内换行正在运行中，请稍候');
    }
    _mergeRunning = true;
    try {
    const doc = editor.document;
    const options = {
      indentStartsParagraph: cfg().get('indentStartsParagraph', true),
      smartParagraphs: cfg().get('smartParagraphs', true),
      keepBlankLines: cfg().get('keepBlankLines', true),
      chapterPattern: cfg().get('chapterPattern')
    };
    let srcLines;
    let r;
    if (isLargeDocument(doc)) {
      const startVersion = doc.version;
      const text = typeof docText === 'function' ? docText(doc) : docLines(doc).join('\n');
      srcLines = text.replace(/\r\n?/g, '\n').split('\n');
      const runMerge = () => organizeWorker().run('merge', { text, options });
      try {
        r = typeof vscode.window.withProgress === 'function'
          ? await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: '合并段内换行（大文件后台处理中…）' }, runMerge)
          : await runMerge();
      } catch (err) {
        return vscode.window.showErrorMessage('合并段内换行失败：' + ((err && err.message) || err));
      }
      if (doc.isClosed) return noDoc();
      if (startVersion !== undefined && doc.version !== startVersion) {
        return vscode.window.showWarningMessage('合并期间文档内容已变化，请重新运行合并段内换行');
      }
    } else {
      srcLines = docLines(doc);
      r = transforms.mergeLines(srcLines, options);
    }
    const nextLines = r.lines.length ? r.lines : [''];
    if (nextLines.length === srcLines.length && nextLines.every((l, idx) => l === srcLines[idx])) {
      const hint = r.indentParagraphs > 0
        ? '（已识别小说排版：' + r.indentParagraphs + ' 个缩进段落，但没有可合并的段内换行）'
        : '（未识别到小说排版特征：既没有段首缩进，也没有可合并的段内换行）';
      return vscode.window.showInformationMessage('没有需要合并的段内换行 ' + hint);
    }
    const info = r.indentParagraphs > 0 ? '，识别到 ' + r.indentParagraphs + ' 个缩进段落' : '';
    const msg = r.merged > 0
      ? '已合并 ' + r.merged + ' 处段内换行（共 ' + r.paragraphs + ' 段' + info + '）；不满意可 Ctrl+Z 撤销'
      : '已整理段落排版（共 ' + r.paragraphs + ' 段' + info + '，无段内换行需合并）；不满意可 Ctrl+Z 撤销';
    await applyLines(editor, nextLines, msg);
    } finally {
      _mergeRunning = false;
    }
  });

  reg('dedent', async () => {
    const editor = panel.editor();
    if (!editor) {
      return noDoc();
    }
    const r = transforms.dedentLines(docLines(editor.document));
    if (r.count === 0) {
      return vscode.window.showInformationMessage('所有行都已经贴最左侧，没有缩进可去除');
    }
    await applyLines(editor, r.lines, '已去除 ' + r.count + ' 行的行首缩进；不满意可 Ctrl+Z 撤销');
  });

  reg('indent', async () => {
    const editor = panel.editor();
    if (!editor) {
      return noDoc();
    }
    const r = transforms.indentLines(docLines(editor.document), {
      indentString: cfg().get('indentString', '　　'),
      skipChapterTitles: cfg().get('indentSkipChapterTitles', false),
      chapterPattern: cfg().get('chapterPattern'),
      normalizeExisting: cfg().get('indentNormalizeExisting', true)
    });
    if (r.added === 0 && r.normalized === 0) {
      return vscode.window.showInformationMessage('没有添加任何缩进（' + r.skipped + ' 行已有缩进或被跳过）');
    }
    const shouldSilence = cfg().get('enabled', true) !== false &&
      (!checker || typeof checker.canCheck !== 'function' || checker.canCheck(editor.document));
    const ok = await applyLines(
      editor,
      r.lines,
      '已为 ' + r.added + ' 行添加首行缩进' +
        (r.normalized > 0 ? '，并统一 ' + r.normalized + ' 行已有缩进' : '') +
        (r.skipped > 0 ? '（' + r.skipped + ' 行已有缩进或章节名未动）' : '') +
        (shouldSilence ? '；贴左检查已暂停，Alt+F8 可恢复' : '') +
        '；不满意可 Ctrl+Z 撤销'
    );
    if (ok && checker && typeof checker.silence === 'function') {
      checker.silence(editor.document);
    }
  });

  reg('removeBlankLines', async () => {
    const editor = panel.editor();
    if (!editor) {
      return noDoc();
    }
    const srcLines = docLines(editor.document);
    const r = transforms.removeBlankLines(srcLines);
    if (r.removed === 0 || (r.lines.length === 0 && srcLines.length === 1 && srcLines[0] === '')) {
      return vscode.window.showInformationMessage('没有空白行可消除');
    }
    await applyLines(editor, r.lines.length ? r.lines : [''], '已消除 ' + r.removed + ' 个空白行；不满意可 Ctrl+Z 撤销');
  });

  reg('blankBeforeChapters', async () => {
    const editor = panel.editor();
    if (!editor) {
      return noDoc();
    }
    const lines = docLines(editor.document);
    const chs = chapters.chapterLines(lines, cfg().get('chapterPattern'));
    if (chs.length === 0) {
      return vscode.window.showInformationMessage('未识别到章节名（可调整设置里的 novelToolkit.chapterPattern）');
    }
    const r = transforms.insertBlanksBeforeChapters(lines, chs);
    if (r.added === 0 && r.collapsed === 0) {
      return vscode.window.showInformationMessage('每个章节名前都已有且仅有一个空行，无需处理');
    }
    await applyLines(
      editor,
      r.lines,
      '已在 ' + r.added + ' 个章节名前插入空行' +
        (r.collapsed > 0 ? '，并折叠 ' + r.collapsed + ' 个多余空行' : '') +
        '（首个章节除外，共识别 ' + chs.length + ' 章）；不满意可 Ctrl+Z 撤销'
    );
  });

  reg('unifyChapterNumbers', async () => {
    const editor = panel.editor();
    if (!editor) {
      return noDoc();
    }
    const lines = docLines(editor.document);
    const r = chapters.unifyChapterNumbers(lines, cfg().get('chapterPattern'));
    if (!r.changed.length) {
      return vscode.window.showInformationMessage('没有需要统一的阿拉伯数字章节号（已全部是汉字，或未识别到章节名）');
    }
    const sample = r.changed.slice(0, 3).map((c) => c.from + '→' + c.to).join('、');
    await applyLines(
      editor,
      r.lines,
      '已把 ' + r.changed.length + ' 处章节号统一为汉字（' + sample + (r.changed.length > 3 ? ' 等' : '') +
        '）；只改章节名行，正文未动；不满意可 Ctrl+Z 撤销'
    );
  });

  reg('normalizeEllipsis', async () => {
    const editor = panel.editor();
    if (!editor) {
      return noDoc();
    }
    const lines = docLines(editor.document);
    const r = transforms.normalizeEllipsis(lines);
    let msg = '已整改 ' + r.changed + ' 行省略号（≥4 点→……，2~3 点→…）';
    if (r.singles.length) {
      const lns = r.singles.slice(0, 6).map((s) => (s.line + 1) + '行').join('、');
      msg += '；另有 ' + r.singles.length + ' 处孤立点号未处理（' + lns + (r.singles.length > 6 ? ' 等' : '') + '），请自行确认';
    }
    if (r.changed === 0) {
      if (r.singles.length) {
        const pick = await vscode.window.showInformationMessage(msg, '定位孤立点号…');
        if (pick === '定位孤立点号…') {
          await jumpToEllipsisSingle(editor, r.singles, panel);
        }
        return;
      }
      return vscode.window.showInformationMessage('没有发现需要整改的省略号');
    }
    if (r.singles.length) {
      const res = await applyLines(editor, r.lines, msg + '；不满意可 Ctrl+Z 撤销', ['定位孤立点号…']);
      if (res && res.picked === '定位孤立点号…') {
        await jumpToEllipsisSingle(editor, r.singles, panel);
      }
      return;
    }
    await applyLines(editor, r.lines, msg + '；不满意可 Ctrl+Z 撤销');
  });

  reg('replaceCornerQuotes', async () => {
    const editor = panel.editor();
    if (!editor) {
      return noDoc();
    }
    const r = transforms.replaceCornerQuotes(docLines(editor.document));
    if (r.count === 0) {
      return vscode.window.showInformationMessage('没有找到直角引号「」或『』');
    }
    let msg = '已替换 ' + r.count + ' 个直角引号（「」→“”，『』→‘’，涉及 ' + r.linesChanged + ' 行）';
    if (r.innerCount) {
      msg += '；其中嵌套引号 ' + r.innerCount + ' 个';
    }
    await applyLines(editor, r.lines, msg + '；不满意可 Ctrl+Z 撤销');
  });

  reg('fullwidthToHalfwidth', async () => {
    const editor = panel.editor();
    if (!editor) {
      return noDoc();
    }
    if (_fullwidthPicking) {
      return vscode.window.showInformationMessage('全角转半角选择窗口已打开，请先完成选择');
    }
    _fullwidthPicking = true;
    let pick;
    try {
      pick = await vscode.window.showQuickPick([
        {
          label: '仅全角英数 → 半角（中文正文安全）',
          description: 'Ｓｏｒｒｙ→Sorry、１２３→123、＄５０＠→$50@；中文标点 ，。！？：；（）～ 保留不动',
          mode: 'alnum',
        },
        {
          label: '全部全角字符 → 半角（整段全角英文用）',
          description: '在上一档基础上全角标点也转：，→ , ！→ ! ？→ ?（适合整段被全角输入法打出的英文）',
          mode: 'all',
        },
      ], { placeHolder: '选择转换范围（汉字与全角空格　不会被动）' });
    } finally {
      _fullwidthPicking = false;
    }
    if (!pick) {
      return;
    }
    if (editor.document.isClosed) {
      return noDoc();
    }
    const r = transforms.fullwidthToHalf(docLines(editor.document), pick.mode);
    const spaceNote = r.spaces ? '；' + r.spaces + ' 个全角空格按惯例未动' : '';
    if (r.count === 0) {
      return vscode.window.showInformationMessage(
        '没有可转换的全角字符' +
        (r.kept ? '（有 ' + r.kept + ' 个全角标点按所选范围保留）' : '') + spaceNote);
    }
    const keepNote = r.kept ? '，按所选范围保留 ' + r.kept + ' 个全角标点' : '';
    await applyLines(
      editor,
      r.lines,
      '已把 ' + r.count + ' 个全角字符转为半角（涉及 ' + r.linesChanged + ' 行' + keepNote + '）' +
        spaceNote + '；不满意可 Ctrl+Z 撤销'
    );
  });

  reg('checkChapters', async () => {
    const editor = panel.editor();
    if (!editor) {
      return noDoc();
    }
    if (_checkChaptersRunning) {
      return vscode.window.showInformationMessage('章节缺失检查正在运行中，请稍候');
    }
    const doc = editor.document;
    const pattern = cfg().get('chapterPattern');
    let r;
    _checkChaptersRunning = true;
    try {
      if (isLargeDocument(doc)) {
        const startVersion = doc.version;
        const text = typeof docText === 'function' ? docText(doc) : docLines(doc).join('\n');
        const runCheck = () => organizeWorker().run('chapterGaps', { text, pattern });
        try {
          r = typeof vscode.window.withProgress === 'function'
            ? await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: '章节缺失检查（大文件后台处理中…）' }, runCheck)
            : await runCheck();
        } catch (err) {
          return vscode.window.showErrorMessage('章节缺失检查失败：' + ((err && err.message) || err));
        }
        if (doc.isClosed) return noDoc();
        if (startVersion !== undefined && doc.version !== startVersion) {
          return vscode.window.showWarningMessage('检查期间文档内容已变化，请重新运行章节缺失检查');
        }
      } else {
        r = chapters.chapterGaps(docLines(doc), pattern);
      }
    } finally {
      _checkChaptersRunning = false;
    }
    if (!r.totalChapters) {
      return vscode.window.showInformationMessage('未识别到章节名（可调整设置里的 novelToolkit.chapterPattern）');
    }
    let msg = '共识别 ' + r.totalChapters + ' 章';
    if (r.totalUnparsed) {
      msg += '（' + r.totalUnparsed + ' 章无编号，如序章/番外，不参与检查）';
    }
    if (!r.totalMissing) {
      msg += r.totalOutOfOrder > 0 ? '：无缺章，但存在章节乱序' : '：编号连续，无缺失';
    } else {
      const parts = r.groups
        .filter((g) => g.missing.length)
        .map((g) => '缺第' + g.missing.slice(0, 6).join('、第') + '章' + (g.missing.length > 6 ? ' 等 ' + g.missing.length + ' 章' : ''));
      msg += '：' + parts.join('；');
    }
    if (r.totalDuplicates) {
      msg += '；重复编号 ' + r.totalDuplicates + ' 个（' + r.duplicateSamples.slice(0, 3).join('、') + '）';
    }
    if (r.totalOutOfOrder) {
      msg += '；乱序 ' + r.totalOutOfOrder + ' 处（' + (r.outOfOrderSamples || []).slice(0, 3).join('、') + '）';
    }
    if (Array.isArray(r.warnings) && r.warnings.length) {
      msg += '（提示：' + r.warnings.join('；') + '，若为截取片段或跨卷续号属正常）';
    }
    const allIssues = [
      ...(Array.isArray(r.issues) ? r.issues : []),
      ...(Array.isArray(r.warningIssues) ? r.warningIssues : []),
    ];
    if (allIssues.length > 0) {
      const pick = await vscode.window.showInformationMessage(msg, '定位问题章节…');
      if (pick === '定位问题章节…') {
        const jumpOrWarn = (line) => {
          if (typeof panel.jump !== 'function') return;
          const ok = panel.jump(line, { preserveFocus: false, doc });
          if (ok === false && vscode.window && typeof vscode.window.setStatusBarMessage === 'function') {
            vscode.window.setStatusBarMessage('原文档已关闭或行数已变化，请重新运行章节缺失检查', 4000);
          }
        };
        if (allIssues.length === 1) {
          jumpOrWarn(allIssues[0].line);
        } else if (typeof vscode.window.showQuickPick === 'function') {
          const chosen = await vscode.window.showQuickPick(
            allIssues.map((it) => ({ label: it.label, description: it.detail, line: it.line })),
            { placeHolder: '共发现 ' + allIssues.length + ' 处章节问题/提示，选择后跳转' }
          );
          if (chosen) {
            jumpOrWarn(chosen.line);
          }
        }
      }
      return;
    }
    vscode.window.showInformationMessage(msg);
  });

  reg('t2sFile', async (arg) => {
    const editor = panel.editor();
    if (!editor) {
      return noDoc();
    }
    if (_t2sRunning || _t2sPicking) {
      return vscode.window.showInformationMessage('繁体转简体正在运行中，请稍候');
    }

    const tabColumn = findTabViewColumn(editor.document && editor.document.uri, vscode.window && vscode.window.tabGroups);
    const targetColumn = tabColumn !== undefined ? tabColumn : editor.viewColumn;
    let doc;
    let startVersion;
    let myGen;
    let mode = MODES.SMART;
    let preview = false;
    let out;
    let r;

    // 阶段 1a: 模式选择期间仅持 _t2sPicking 防重复弹窗，不占 _t2sRunning，避免阻塞用户确认已有 Diff 预览
    if (arg && typeof arg === 'object' && (arg.mode || arg.preview !== undefined)) {
      mode = arg.mode === MODES.STRICT ? MODES.STRICT : MODES.SMART;
      preview = !!arg.preview;
    } else if (typeof vscode.window.showQuickPick === 'function') {
      _t2sPicking = true;
      let pick;
      try {
        pick = await vscode.window.showQuickPick([
          {
            label: '语境智能转换 · 先预览对比再应用（推荐）',
            description: '纯繁字形 + 分词与语法上下文（保护人名/专名），打开左右对比确认后再写入',
            mode: MODES.SMART,
            preview: true,
          },
          {
            label: '严格纯繁转换 · 先预览对比再应用（零触碰歧义字）',
            description: '仅转纯繁体专用字，著/乾/沈/瞭/祇/徵/於/藉/覆等共用字一律不动，对比后写入',
            mode: MODES.STRICT,
            preview: true,
          },
          {
            label: '语境智能转换 · 直接应用',
            description: '纯繁字形 + 分词与语法上下文，立即转换并输出分类清单（可 Ctrl+Z 撤销）',
            mode: MODES.SMART,
            preview: false,
          },
          {
            label: '严格纯繁转换 · 直接应用（零触碰歧义字）',
            description: '仅转纯繁体专用字，简繁共用字一律不动，立即转换（可 Ctrl+Z 撤销）',
            mode: MODES.STRICT,
            preview: false,
          },
        ], { placeHolder: '选择繁简转换模式（语境智能保护人名专名；严格纯繁零触碰共用字）' });
      } finally {
        _t2sPicking = false;
      }
      if (!pick) {
        return;
      }
      if (editor.document.isClosed) {
        return noDoc();
      }
      mode = pick.mode;
      preview = !!pick.preview;
    }

    if (_t2sRunning) {
      return vscode.window.showInformationMessage('繁体转简体正在运行中，请稍候');
    }

    // 阶段 1b: 转换计算期间加锁（防止重入）；仅在用户确认模式后才清理旧预览，避免误点重开按 Esc 破坏当前预览
    _t2sRunning = true;
    try {

      if (_activePreview) {
        _activePreview.cleanup(true);
      }
      myGen = ++_t2sGeneration;

      doc = editor.document;
      startVersion = doc.version;
      if (isLargeDocument(doc)) {
        const text = typeof docText === 'function' ? docText(doc) : docLines(doc).join('\n');
        const runT2s = () => organizeWorker().run('t2s', { text, mode });
        let res;
        try {
          res = typeof vscode.window.withProgress === 'function'
            ? await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: '繁体转简体（大文件后台处理中…）' }, runT2s)
            : await runT2s();
        } catch (err) {
          return vscode.window.showErrorMessage('繁体转简体失败：' + ((err && err.message) || err));
        }
        if (doc.isClosed) return noDoc();
        if (startVersion !== undefined && doc.version !== startVersion) {
          return vscode.window.showWarningMessage('转换期间文档内容已变化，请重新运行繁体转简体');
        }
        out = res.lines;
        r = res.summary;
      } else {
        const lines = docLines(doc);
        const res = convertLines(lines, { mode });
        out = res.lines;
        r = res.summary;
      }
      if (r.totalChanges === 0) {
        if (mode === MODES.STRICT && r.protectedTotal > 0) {
          return vscode.window.showInformationMessage(
            '严格纯繁模式下没有可转换的纯繁体字（文中 ' + r.protectedTotal + ' 处简繁共用字已按严格模式原样保留）'
          );
        }
        return vscode.window.showInformationMessage('文件中没有可转换的繁体字');
      }
    } finally {
      _t2sRunning = false;
    }

    // 阶段 2: Diff 对比预览等待期间释放计算锁，彻底防止通知未点导致死锁
    const modeLabel = mode === MODES.STRICT ? '严格纯繁' : '语境智能';
    let previewKey = null;
    if (
      preview &&
      doc.uri &&
      vscode.Uri && typeof vscode.Uri.parse === 'function' &&
      vscode.commands && typeof vscode.commands.executeCommand === 'function' &&
      ensurePreviewProvider()
    ) {
      const baseName = (doc.fileName || '').split(/[\\/]/).pop() || 'untitled.txt';
      const token = ++_previewSeq;
      const previewUri = vscode.Uri.parse(
        PREVIEW_SCHEME + ':/t2s/' + token + '/' + encodeURIComponent(baseName)
      );
      previewKey = previewUri.toString();
      const lineEol = typeof eolOf === 'function' ? eolOf(doc) : '\n';
      _previewStore.set(previewKey, out.join(lineEol));

      const session = {
        token,
        key: previewKey,
        superseded: false,
        closedByTab: false,
        tabListener: null,
        cleanup(closeTab) {
          if (session.superseded) return;
          session.superseded = true;
          _previewStore.delete(previewKey);
          if (session.tabListener && typeof session.tabListener.dispose === 'function') {
            session.tabListener.dispose();
            session.tabListener = null;
          }
          if (_activePreview === session) _activePreview = null;
          if (closeTab) closePreviewTab(previewKey);
        },
      };
      _activePreview = session;

      const ch = t2sChannel();
      renderT2sReport(ch, doc.fileName, mode, r, true);
      ch.show(true);
      const diffOpts = targetColumn !== undefined ? { preview: true, viewColumn: targetColumn } : { preview: true };
      try {
        await vscode.commands.executeCommand(
          'vscode.diff',
          doc.uri,
          previewUri,
          baseName + '（繁→简预览 · ' + modeLabel + '）',
          diffOpts
        );
      } catch (err) {
        session.cleanup(true);
        vscode.window.showErrorMessage('打开繁→简对比预览失败：' + ((err && err.message) || err));
        return;
      }

      if (vscode.window && vscode.window.tabGroups && typeof vscode.window.tabGroups.onDidChangeTabs === 'function') {
        session.tabListener = vscode.window.tabGroups.onDidChangeTabs(() => {
          const groups = vscode.window.tabGroups.all || [];
          const stillOpen = groups.some((g) => (g.tabs || []).some((t) => {
            const mod = t && t.input && t.input.modified;
            return mod && typeof mod.toString === 'function' && mod.toString() === previewKey;
          }));
          if (!stillOpen) {
            session.closedByTab = true;
            _previewStore.delete(previewKey);
            if (_activePreview === session) _activePreview = null;
            if (session.tabListener && typeof session.tabListener.dispose === 'function') {
              session.tabListener.dispose();
              session.tabListener = null;
            }
          }
        });
      }

      const choice = await vscode.window.showInformationMessage(
        '繁→简预览（' + modeLabel + '）：共 ' + r.totalChanges + ' 处替换（' + r.changedLines + ' 行，其中语境判定 ' + r.contextualChanges + ' 处）。请核对对比视图与转换清单后确认。',
        '确认应用转换',
        '放弃'
      );
      if (session.superseded || myGen !== _t2sGeneration) {
        return;
      }
      if (choice === '确认应用转换' && _t2sRunning) {
        session.cleanup(true);
        vscode.window.showInformationMessage('已有另一项繁简转换正在运行中，请稍候重试');
        return;
      }
      session.cleanup(false);
      if (choice !== '确认应用转换') {
        const closedByUser = !!session.closedByTab;
        await closePreviewTab(previewKey);
        if (!closedByUser && !doc.isClosed && Array.isArray(vscode.window.visibleTextEditors) &&
            typeof vscode.window.showTextDocument === 'function' &&
            !vscode.window.visibleTextEditors.some((ve) => ve && ve.document === doc)) {
          try {
            const shown = await vscode.window.showTextDocument(doc, { viewColumn: targetColumn, preview: false, preserveFocus: false });
            if (shown && panel && (!isDocEditor || isDocEditor(shown))) {
              panel.lastEditor = shown;
              if (typeof panel.scheduleUpdate === 'function') panel.scheduleUpdate(40);
            }
          } catch (_) { /* ignore */ }
        }
        ch.appendLine('── 已放弃本次转换，原文档未作修改 ──');
        return;
      }
      if (doc.isClosed) {
        await closePreviewTab(previewKey);
        return noDoc();
      }
      if (startVersion !== undefined && doc.version !== startVersion) {
        await closePreviewTab(previewKey);
        return vscode.window.showWarningMessage('预览期间原文档内容已变化，为避免覆盖您的编辑，请重新运行繁体转简体');
      }
    }

    // 阶段 3: 写回文档与输出正式清单（先写回使文档进入 dirty 再关预览标签，避免 Preview Tab 被回收关闭）
    if (_t2sRunning) {
      if (previewKey) await closePreviewTab(previewKey);
      vscode.window.showInformationMessage('已有另一项繁简转换正在运行中，请稍候重试');
      return;
    }
    _t2sRunning = true;
    let ok = false;
    try {
      ok = await applyLines(
        editor,
        out,
        '已转换 ' + r.changedLines + ' 行（共 ' + r.totalChanges + ' 处：纯繁 ' + r.strictChanges + ' 处、语境 ' + r.contextualChanges + ' 处），清单已输出到「繁简转换清单」面板；不满意可 Ctrl+Z 撤销'
      );
      if (ok) {
        const ch = t2sChannel();
        renderT2sReport(ch, doc.fileName, mode, r, false);
        ch.show(true); // true = 保持编辑器焦点
      }
    } finally {
      _t2sRunning = false;
    }
    if (previewKey) {
      await closePreviewTab(previewKey);
      if (ok && !doc.isClosed && Array.isArray(vscode.window.visibleTextEditors) &&
          typeof vscode.window.showTextDocument === 'function' &&
          !vscode.window.visibleTextEditors.some((ve) => ve && ve.document === doc)) {
        try {
          const shown = await vscode.window.showTextDocument(doc, { viewColumn: targetColumn, preview: false, preserveFocus: false });
          if (shown && panel && (!isDocEditor || isDocEditor(shown))) {
            panel.lastEditor = shown;
            if (typeof panel.scheduleUpdate === 'function') panel.scheduleUpdate();
          }
        } catch (_) { /* ignore */ }
      }
    }
  });
}

function disposeOrganize() {
  if (_activePreview) { _activePreview.cleanup(false); }
  if (_t2sChannel) { _t2sChannel.dispose(); _t2sChannel = null; }
  if (_organizeWorker) { _organizeWorker.dispose(); _organizeWorker = null; }
  _previewStore.clear();
  if (_previewProviderSub) { _previewProviderSub.dispose(); _previewProviderSub = null; }
}
module.exports = { registerOrganizeCommands, disposeOrganize };
