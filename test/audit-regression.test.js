'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { createRequire } = require('module');
const { EventEmitter, getEventListeners } = require('events');
const { makeTemp } = require('./temp');
const { PixivCore } = require('../src/engine/pixiv');
const { Writer } = require('../src/engine/pixiv/writer');
const { Cool18Core } = require('../src/engine/cool18/core');
const { decodeToUtf8 } = require('../src/engine/encoding');
const { BatchProcessor } = require('../src/service/batch');
const transforms = require('../src/engine/transforms');
const chapters = require('../src/engine/chapters');
const { t2s } = require('../src/engine/zh-convert');
const { CHARS } = require('../src/engine/zh-convert-data');
const { sleep } = require('../src/engine/async');
const { AnalysisWorker, isLargeDocument } = require('../src/engine/analysis-worker');
let pass = 0;
let completed = false;
process.on('beforeExit', () => {
  if (!completed && !process.exitCode) {
    console.error('FATAL: audit-regression.test.js 未执行完毕即提前退出（存在未决 Promise）');
    process.exit(1);
  }
});
const eq = (actual, expected, label) => { assert.deepStrictEqual(actual, expected, label); pass++; };
function load(file, overrides = {}) {
  const filename = path.resolve(__dirname, '..', file);
  const local = createRequire(filename), module = { exports: {} };
  vm.runInThisContext('(function(require,module,exports,__filename,__dirname){' + fs.readFileSync(filename, 'utf8') + '\n})', { filename })((id) => Object.prototype.hasOwnProperty.call(overrides, id) ? overrides[id] : local(id), module, module.exports, filename, path.dirname(filename));
  return module.exports;
}
const pageUrl = id => 'https://www.cool18.com/bbs4/index.php?app=forum&act=threadview&tid=' + id;
const page = (title, text, links = []) => '<h1 class="main-title">' + title + '</h1><pre>　　' + text + links.map(id => '<a href="' + pageUrl(id) + '">章节链接</a>').join('') + '</pre>';
async function main() {
  const root = makeTemp('novel-audit-');
  const folder = name => { const dir = path.join(root, name); fs.mkdirSync(dir); return dir; };
  const core = new PixivCore({ outputRoot: folder('pixiv'), saveUrlNote: false });
  core.api.novel = async id => ({ id, title: '同名', userId: '99', userName: '作者', content: '正文 ' + id, tags: [] });
  const first = await core.downloadNovel('1'), second = await core.downloadNovel('2');
  eq(first.file === second.file, false, '同名作品按 ID 隔离');
  eq(second.skipped, false, '同名第二篇正常保存');
  eq(path.isAbsolute(core.writer.manifest.novels['1'].file), false, '新记录使用相对路径');
  core.clearNovel('2');
  eq(fs.existsSync(first.file), true, '标记强制重抓不会删除其他作品');
  eq(fs.existsSync(second.file), true, '先保留目标旧文件');
  const old = fs.readFileSync(second.file, 'utf8');
  core.api.novel = async () => { throw new Error('断网'); };
  await assert.rejects(core.downloadNovel('2'), /断网/); pass++;
  eq(fs.readFileSync(second.file, 'utf8'), old, '下载失败保留旧文件');
  core.api.novel = async id => ({ id, title: '同名', userId: '99', userName: '作者', content: '新正文', tags: [] });
  await core.downloadNovel('2');
  eq(fs.readdirSync(path.dirname(second.file)).some(f => f.endsWith('.bak')), true, '替换前生成备份');
  eq(fs.readFileSync(first.file, 'utf8').includes('正文 1'), true, '重抓后其他作品仍完整');
  const outside = path.join(folder('outside'), 'original.txt'); fs.writeFileSync(outside, '原文');
  core.writer.manifest.novels['9'] = { file: outside };
  assert.throws(() => core.clearNovel('9'), /超出输出目录/); pass++;
  eq(fs.readFileSync(outside, 'utf8'), '原文', '越界原文不变');
  assert.throws(() => core.writer.saveText(outside, '破坏'), /超出输出目录/); pass++;
  const sCore = new PixivCore({ outputRoot: folder('series'), saveUrlNote: false });
  sCore.api.seriesAll = async id => ({ meta: { id, title: '合集', userName: '作者', userId: '99', publishedContentCount: 1 }, chapters: [{ id: id + '1', order: 1 }] });
  sCore.api.novel = async id => ({ id, title: '番外', userName: '作者', userId: '99', content: '远程正文内容。', tags: [] });
  await sCore.downloadSeries('20'); await sCore.downloadSeries('21');
  const rec = sCore.writer.manifest.series['20'].files[0];
  const short = sCore.writer.safePath(rec.file); fs.writeFileSync(short, '番外\r\n\r\n自写。\r\n');
  eq((await sCore.downloadSeries('20')).skipped, 1, '合法短正文保留');
  eq(fs.readFileSync(short, 'utf8').includes('自写。'), true, '短正文未覆盖');
  eq(sCore.writer.manifest.series['20'].dir === sCore.writer.manifest.series['21'].dir, false, '同名系列目录隔离');
  const missingFile = sCore.writer.safePath(sCore.writer.manifest.series['21'].files[0].file);
  fs.unlinkSync(missingFile);
  eq((await sCore.downloadSeries('21')).saved, 1, '缺失章节补抓成功');
  eq(sCore.writer.manifest.series['21'].files.length, 1, '补抓章节回填内存记录');
  eq(new Writer({ outputRoot: sCore.writer.outputRoot }).manifest.series['21'].files.length, 1, '补抓记录实际持久化');
  const legacyRoot = folder('legacy');
  const legacyFile = path.join(legacyRoot, '旧作者', '旧合集', '001 第一章.txt');
  fs.mkdirSync(path.dirname(legacyFile), { recursive: true });
  fs.writeFileSync(legacyFile, '第一章\r\n\r\n原有短文。\r\n');
  fs.writeFileSync(path.join(legacyRoot, 'pixiv-manifest.json'), JSON.stringify({ novels: {}, series: { 30: { title: '旧合集', author: '旧作者', userId: '99', files: [{ id: '301', title: '第一章', order: 1 }] } } }));
  const legacy = new PixivCore({ outputRoot: legacyRoot, saveUrlNote: false });
  legacy.api.seriesAll = async () => ({ meta: { id: '30', title: '新合集名', userName: '作者新名', userId: '99', publishedContentCount: 1 }, chapters: [{ id: '301', order: 1 }] });
  legacy.api.novel = async () => { throw new Error('不应重新抓取已存在正文'); };
  eq((await legacy.downloadSeries('30')).skipped, 1, '改名后旧记录仍按原路径读取');
  eq(fs.readFileSync(legacyFile, 'utf8').includes('原有短文'), true, '旧版章节原文保留');
  const reloaded = new PixivCore({ outputRoot: legacyRoot });
  eq(reloaded.writer.safePath(reloaded.writer.manifest.series['30'].files[0].file), legacyFile, '旧路径迁移为安全相对记录');
  const checkpointRoot = folder('checkpoint');
  const checkpoint = new Writer({ outputRoot: checkpointRoot });
  for (let n = 0; n < 3; n++) checkpoint.saveManifest({ checkpoint: true });
  eq(fs.existsSync(checkpoint.manifestPath), false, '未达批次不重复写完整 manifest');
  checkpoint.saveManifest();
  eq(fs.existsSync(checkpoint.manifestPath), true, '任务结束强制保存检查点');
  const failureCore = new PixivCore({ outputRoot: folder('updates') });
  failureCore.writer.manifest.series['1'] = { title: '测试', count: 1, files: [] };
  failureCore.api.seriesMeta = async () => { throw new Error('断网'); };
  eq((await failureCore.checkUpdates()).failures.length, 1, '更新错误返回上层');
  for (const text of ['Résumé été à São Paulo', 'Привет мир', 'ASCII plain', '小说内容']) {
    eq(decodeToUtf8(Buffer.from(text)).text, text, '合法 UTF-8 保留：' + text);
  }
  for (const text of ['English UTF16\n'.repeat(10), '小说内容'.repeat(40)]) {
    eq(decodeToUtf8(Buffer.from(text, 'utf16le')).text, text, '无 BOM UTF-16 解码');
  }
  const foreign = path.join(folder('batch'), 'foreign.txt'); fs.writeFileSync(foreign, 'Résumé été à São Paulo');
  new BatchProcessor().processOne(foreign);
  eq(fs.readFileSync(foreign, 'utf8').includes('Résumé été à São Paulo'), true, '批量整理不会写成乱码');
  const broken = path.join(path.dirname(foreign), 'broken.txt'); fs.writeFileSync(broken, Buffer.from([0x81]));
  const reviewed = new BatchProcessor().processOne(broken);
  eq(reviewed.needsReview, true, '异常解码要求复核');
  eq(fs.readFileSync(broken), Buffer.from([0x81]), '异常解码不改写原文件');
  const merged = transforms.mergeLines(['第一章 开始', '　　正文。', '第二章 继续', '　　后文。']);
  eq(chapters.chapterLines(merged.lines).length, 2, '合并保留章节边界');
  eq(transforms.mergeLines(['　　上一段', '　　续行'], { indentStartsParagraph: false, smartParagraphs: false }).lines.length, 1, '关闭缩进分段生效');
  const commands = {}, writes = [];
  load('src/commands/organize.js', { vscode: { window: { showInformationMessage() {} } }, '../core/editor': { docLines: () => ['　　甲。　　乙。'], applyLines: async (_editor, lines) => writes.push(lines) } }).registerOrganizeCommands({ reg: (n, f) => { commands[n] = f; }, panel: { editor: () => ({ document: {} }) }, checker: {}, cfg: () => ({ get: (_key, d) => d }) });
  await commands.merge(); eq(writes[0], ['　　甲。', '　　乙。'], '仅拆段也写回文档');
  const sampleLines = [
    ...CHARS.slice(0, 50).map(p => p[0]),
    '大乾王朝的乾帝林乾喝乾了杯中酒，扭轉乾坤',
    '沈思遠和沈默看著她，陷入沈默，在房間裏沈思良久',
    '謝徵發現徵兆與特徵，宮商角徵羽，文徵明',
    '眾神祇與地祇降臨祇園，這祇是一場夢',
    '她瞭如指掌，完全瞭解，登高遠瞭，瞭望塔',
    '找了藉口憑藉實力，狼藉與慰藉，回覆與覆滅',
    '樊於期姓於，生於長安，於是離開',
    '曹雪芹著《紅樓夢》，看著書，大著膽子，執著長劍',
  ];
  for (const input of sampleLines) eq(t2s(t2s(input)), t2s(input), '繁简转换重复执行稳定：' + input.slice(0, 12));
  eq(chapters.chapterNumber('第一零一章'), 101, '逐位中文编号');
  eq(chapters.chapterGaps(['Chapter 1 A', 'Chapter 3 B']).totalMissing, 1, '英文缺章检查');
  eq(chapters.chapterGaps(['第一章 A', '第6000章 B']).totalMissing, 5998, '大跨度缺章不会误报连续');
  eq(chapters.chapterGaps(['第一章 A', '第999999999章 B']).groups[0].missing.length, 1, '大跨度用范围表达避免长循环');
  const cancel = new AbortController(); let fetched = 0;
  const cancelledCore = new Cool18Core({ outputRoot: folder('cancel'), delayMs: 0, fetchPage: async () => { if (++fetched === 2) { cancel.abort(); throw new Error('已取消'); } return page('第一章', '已抓正文', [2]); } });
  const cancelled = await cancelledCore.scrape([pageUrl(1)], { deep: true, signal: cancel.signal });
  eq(cancelled.aborted, true, '网络中取消返回中断状态');
  eq(cancelled.count, 1, '网络中取消保留已抓帖子');
  eq(fs.existsSync(path.join(cancelled.outDir, cancelled.files[0])), true, '取消后实际落盘');
  const pages = { 1: page('第一章', '短文', [2]), 2: page('第一章', '更完整正文', [3]), 3: page('第二章', '后续正文') };
  const duplicate = new Cool18Core({ outputRoot: folder('duplicate'), delayMs: 0, fetchPage: async u => pages[u.match(/tid=(\d+)/)[1]] });
  eq((await duplicate.scrape([pageUrl(1)], { deep: true })).count, 2, '重复帖后续链接继续遍历');
  const volumes = { 1: page('目录', '索引', [2,3]), 2: page('第一卷 第一章', '一卷一章', [4]), 3: page('第二卷 第一章', '二卷一章', [5]), 4: page('第二章', '一卷二章'), 5: page('第二章', '二卷二章') };
  const volumeCore = new Cool18Core({ outputRoot: folder('volumes'), delayMs: 0, fetchPage: async u => volumes[u.match(/tid=(\d+)/)[1]] });
  eq((await volumeCore.scrape([pageUrl(1)], { deep: true })).count, 5, '分支卷号独立继承');
  let requests = 0;
  const bounded = new Cool18Core({ outputRoot: folder('bounded'), maxPages: 2, delayMs: 0, fetchPage: async u => { requests++; return pages[u.match(/tid=(\d+)/)[1]]; } });
  await bounded.scrape([pageUrl(1)], { deep: true }); eq(requests, 2, '访问上限包含重复帖');
  let httpCalls = 0;
  const fakeHttps = { request: (_options, callback) => {
    httpCalls++; const req = new EventEmitter(); req.destroy = error => req.emit('error', error);
    req.end = () => queueMicrotask(() => { const res = new EventEmitter(); res.statusCode = 503; res.resume = () => {}; callback(res); });
    return req;
  } };
  const fetcher = load('src/engine/cool18/fetcher.js', { https: fakeHttps, '../async': { sleep: async () => {} } });
  await assert.rejects(fetcher.fetchPage('https://example.invalid', { retries: 3 }), /HTTP 503/); pass++;
  eq(httpCalls, 3, '非成功状态进入重试');
  const signal = new AbortController().signal;
  for (let i = 0; i < 15; i++) await sleep(0, signal);
  eq(getEventListeners(signal, 'abort').length, 0, '等待结束移除取消监听');
  const abort = new AbortController(); const pendingSleep = sleep(10000, abort.signal); abort.abort();
  await assert.rejects(pendingSleep, /已取消/); pass++;
  eq(getEventListeners(abort.signal, 'abort').length, 0, '取消后移除监听');
  const subscriptions = [], tasks = [];
  const vscode = { window: { createOutputChannel: () => ({ appendLine() {}, dispose() {} }), showInformationMessage() {} }, workspace: { getConfiguration: () => ({ get: (_key, d) => d }) } };
  const { ScrapeManager } = load('src/service/scrape.js', { vscode });
  const manager = new ScrapeManager({ subscriptions, globalState: { get: (_key, d) => d, update() {} } });
  manager.onTask = (running, text) => tasks.push({ running, text });
  let finishSearch;
  manager.buildCool18 = () => ({ search: () => new Promise(resolve => { finishSearch = resolve; }) });
  const search = manager.searchCool18('关键词');
  eq(manager.busy, true, '搜索占用任务锁');
  eq(await manager.searchCool18('第二次'), [], '第二个搜索被阻止');
  eq(manager.cancel(), true, '搜索可被统一取消'); finishSearch([]); await search;
  eq(manager.busy, false, '搜索完成释放锁');
  eq(manager.summarizePixiv({ saved: [{ type: 'series', saved: 0, skipped: 0 }], failures: ['失败'], aborted: false }).includes('新增 0'), true, '失败系列不计新增');
  eq(manager.summarizePixiv({ saved: [{ type: 'series', saved: 2, skipped: 8 }], failures: [], aborted: false }).includes('新增 2'), true, '混合跳过系列按章统计');
  manager.pixivCookie = async () => ''; manager.buildPixivCore = () => ({ writer: failureCore.writer, checkUpdates: () => failureCore.checkUpdates() });
  const updated = await manager.pixivUpdate({ report() {}, finish() {} });
  eq(updated.msg.includes('失败'), true, '断网不显示无更新');
  const worker = new AnalysisWorker();
  try {
    const text = '第一章 开始\n　　正文。\n第二章 继续';
    eq(await worker.run('chapters', { text }), chapters.chapterEntries(text.split('\n')), '后台目录与同步结果一致');
    eq(await worker.run('scan', { text }), transforms.scanLines(text.split('\n')), '后台诊断一致');
    eq(isLargeDocument({ lineCount: 1, getText: () => '字'.repeat(300001) }), true, '超长单行进入后台');
    const batchText = '　　第一段。\n　　第二段。\n';
    const result = await worker.run('batch', { text: batchText, options: {} });
    eq(result.indented.lines.length, 2, '后台批量处理');
  } finally { worker.dispose(); }
  const largeFile = path.join(path.dirname(foreign), 'large.txt'); fs.writeFileSync(largeFile, '　　正文。\n'.repeat(30000));
  const batchResult = await new BatchProcessor().processFolder(path.dirname(foreign), { backup: true, signal: new AbortController().signal, onProgress() {} });
  eq(batchResult.errors, [], '真实大文件批量后台处理完成');
  eq(fs.existsSync(largeFile + '.bak'), true, '后台处理保留原始备份');
  const renameCommands = {}, renameCalls = [];
  const renameVs = { Uri: { file: fsPath => ({ fsPath }) }, window: { showInputBox: async () => '..' + path.sep + 'move.txt', showErrorMessage: text => text }, workspace: { fs: { rename: async () => renameCalls.push(true) } } };
  load('src/commands/files.js', { vscode: renameVs, '../core/editor': {} }).registerFileCommands({ reg: (n,f) => { renameCommands[n] = f; }, panel: { editor: () => ({ document: { uri: { scheme: 'file', fsPath: path.join(root, 'a.txt') } } }) }, checker: {} });
  await renameCommands.renameFile(); eq(renameCalls.length, 0, '重命名拒绝目录穿越');
  if (process.platform === 'win32') {
    const cliCalls = [];
    const fakeCp = { spawnSync: (command, argv, options) => {
      cliCalls.push({ command, argv, options });
      if (command === 'where.exe') return { status: 0, stdout: argv[0] === 'code.cmd' ? 'C:\\My Apps\\VS Code\\bin\\code.cmd' : 'C:\\My Apps\\node\\npx.cmd' };
      return { status: 0, stdout: 'ok' };
    } };
    const update = load('scripts/update.js', { child_process: fakeCp, fs: { readFileSync: () => '"%~dp0..\\versioned\\resources\\app\\out\\cli.js"' } });
    const packagePath = path.join(root, 'folder with spaces', 'extension.vsix');
    update.runCli('code', ['--install-extension', packagePath, '--force']);
    eq(cliCalls[1].argv.includes(packagePath), true, '含空格包路径作为独立参数传递');
    eq(cliCalls[1].options.shell, undefined, '安装不拼接 shell 字符串');
    eq(cliCalls[1].argv[0].includes('versioned'), true, '支持 VS Code 版本目录布局');
    update.runCli('npx', ['--yes', '@vscode/vsce', 'package']);
    eq(cliCalls[3].argv[0].endsWith('npx-cli.js'), true, 'Windows npx 通过 Node 参数调用');
  }
  const dataBefore = fs.readFileSync(path.join(__dirname, '../src/engine/zh-convert-data.js'));
  const cp = require('child_process');
  const gen = cp.spawnSync(process.execPath, [path.join(__dirname, '../scripts/gen-zh-data.js'), folder('missing-dictionary')], { encoding: 'utf8' });
  eq(gen.status !== 0, true, '缺源字典时生成器失败');
  eq(fs.readFileSync(path.join(__dirname, '../src/engine/zh-convert-data.js')), dataBefore, '生成失败不修改正式字表');
  // 对审计器注入未声明配置，确保检测不是只数声明项。
  const auditFs = { ...fs, readFileSync: (file, encoding) => {
    const content = fs.readFileSync(file, encoding);
    return String(file).replace(/\\/g,'/').endsWith('src/service/checker.js') ? content + "\nthis.cfg().get('undeclaredRegressionSetting');" : content;
  } };
  let auditExit;
  // wiring-audit 是独立脚本，下面通过 VM 注入 process 避免结束当前测试。
  const auditSource = fs.readFileSync(path.join(__dirname, 'wiring-audit.js'), 'utf8');
  vm.runInNewContext(auditSource, { require: id => id === 'fs' ? auditFs : id === '../package.json' ? require('../package.json') : createRequire(path.join(__dirname, 'wiring-audit.js'))(id), console: { log() {} }, process: { exit: code => { auditExit = code; } } });
  eq(auditExit, 1, '审计能拦截未声明设置');

  // --- v0.18.2 深度审查新增回归 ---
  // 1) writeFileAtomic 在不支持硬链接的环境下安全降级为独占新建
  const fallbackDir = folder('link-fallback');
  const fallbackFile = path.join(fallbackDir, 'novel.txt');
  const fakeLinkFs = { ...fs, linkSync() { const err = new Error('operation not permitted'); err.code = 'EPERM'; throw err; } };
  const fallbackWriterMod = load('src/engine/pixiv/writer.js', { fs: fakeLinkFs });
  fallbackWriterMod.writeFileAtomic(fallbackFile, '初次写入\n', { overwrite: false });
  eq(fs.readFileSync(fallbackFile, 'utf8'), '初次写入\r\n', '硬链接 EPERM 时降级独占写入成功');
  assert.throws(() => fallbackWriterMod.writeFileAtomic(fallbackFile, '二次写入\n', { overwrite: false }), (e) => e.code === 'EEXIST'); pass++;
  eq(fs.readFileSync(fallbackFile, 'utf8'), '初次写入\r\n', '降级写入不覆盖已有文件');
  eq(fs.readdirSync(fallbackDir).filter(f => f.endsWith('.tmp')).length, 0, '降级写入后无残留临时文件');

  // 2) safePath / ensureDir 拦截断链符号链接（existsSync 为 false 但 lstatSync 为 symlink）
  const dangleDir = folder('dangling-link');
  const dangleSub = path.join(dangleDir, 'link-dir');
  const dangleFs = {
    ...fs,
    existsSync: (p) => path.resolve(p) === path.resolve(dangleSub) ? false : fs.existsSync(p),
    lstatSync: (p) => path.resolve(p) === path.resolve(dangleSub) ? { isSymbolicLink: () => true } : fs.lstatSync(p),
  };
  const { Writer: DangleWriter } = load('src/engine/pixiv/writer.js', { fs: dangleFs });
  const dw = new DangleWriter({ outputRoot: dangleDir });
  assert.throws(() => dw.safePath(path.join(dangleSub, 'a.txt')), /符号链接/); pass++;
  assert.throws(() => dw.ensureDir(dangleSub), /符号链接/); pass++;

  // 3) 无 manifest 记录但磁盘已有文件时，强制重抓仍能备份替换
  const orphanRoot = folder('orphan-force');
  const orphanCore = new PixivCore({ outputRoot: orphanRoot, saveUrlNote: false });
  orphanCore.api.novel = async id => ({ id, title: '旧篇', userId: '7', userName: '作者', content: '旧内容', tags: [] });
  const orphanSaved = await orphanCore.downloadNovel('701');
  fs.unlinkSync(path.join(orphanRoot, 'pixiv-manifest.json'));
  const orphanReloaded = new PixivCore({ outputRoot: orphanRoot, saveUrlNote: false });
  eq(orphanReloaded.clearNovel('701'), false, '无 manifest 记录时 clearNovel 仍返回 false');
  orphanReloaded.api.novel = async id => ({ id, title: '旧篇', userId: '7', userName: '作者', content: '新内容', tags: [] });
  const orphanUpdated = await orphanReloaded.downloadNovel('701');
  eq(orphanUpdated.skipped, false, '无 manifest 记录时强制重抓仍替换目标文件');
  eq(fs.readFileSync(orphanSaved.file, 'utf8').includes('新内容'), true, '无 manifest 强制重抓写入新正文');
  eq(fs.readdirSync(path.dirname(orphanSaved.file)).some(f => f.endsWith('.bak')), true, '无 manifest 强制重抓先生成备份');

  // 4) Pixiv 取消时不把取消记作失败章；writeMerged 兼容数字型章节 ID
  const cancelPixivRoot = folder('pixiv-cancel');
  const cancelPixiv = new PixivCore({ outputRoot: cancelPixivRoot, saveUrlNote: false });
  const pixivAbort = new AbortController();
  cancelPixiv.api.seriesAll = async () => ({ meta: { id: '80', title: '取消测试', userName: '作者', userId: '8', publishedContentCount: 2 }, chapters: [{ id: '801', order: 1 }, { id: '802', order: 2 }] });
  cancelPixiv.api.novel = async (id) => {
    if (id === '802') { pixivAbort.abort(); throw new Error('已取消'); }
    return { id, title: '第一章', userName: '作者', userId: '8', content: '第一章正文', tags: [] };
  };
  const cancelRes = await cancelPixiv.downloadSeries('80', { signal: pixivAbort.signal });
  eq(cancelRes.saved, 1, '取消前已完成章节计入新增');
  eq(cancelRes.failures.length, 0, '取消异常不记为失败章节');
  const numEntry = cancelPixiv.writer.manifest.series['80'];
  numEntry.files[0].id = 801;
  cancelPixiv.writeMerged({ id: '80', title: '取消测试', userName: '作者', userId: '8' }, [{ id: '801', order: 1 }], cancelPixiv.writer.safePath(numEntry.dir), numEntry);
  eq(fs.readFileSync(path.join(cancelPixiv.writer.safePath(numEntry.dir), '_合并.txt'), 'utf8').includes('第一章正文'), true, 'writeMerged 兼容数字型章节 ID');

  // 5) Pixiv Api.userWorks 支持对象字典型 profile/all 降级与系列去重；seriesAll 防死翻页
  const { Api } = require('../src/engine/pixiv/api');
  const api = new Api({
    async getJson(url) {
      if (url.includes('/novels/all')) throw new Error('404');
      if (url.includes('/profile/all')) return { novelSeries: [{ id: '10' }, { id: '10' }], novels: { '101': null, '102': null } };
      if (url.includes('/ajax/novel/series/90')) return { id: '90', title: '重复页', userId: '1', userName: '甲', publishedContentCount: 60 };
      if (url.includes('/series_content/90')) return { page: { seriesContents: Array.from({ length: 30 }, (_, i) => ({ id: String(1000 + i), series: { contentOrder: 60 - i } })) } };
      throw new Error('unexpected ' + url);
    },
  });
  const works = await api.userWorks('1');
  eq(works.seriesIds, ['10'], 'userWorks 系列 ID 去重');
  eq(works.novelIds, ['101', '102'], 'userWorks 降级支持对象字典型 novels');
  let pageCalls = 0;
  const origSeriesPage = api.seriesContentPage.bind(api);
  api.seriesContentPage = async (...args) => { pageCalls++; return origSeriesPage(...args); };
  await api.seriesAll('90');
  eq(pageCalls, 2, 'seriesAll 遇不前进的 minOrder 立即终止翻页');

  // 6) AnalysisWorker 空闲退出后自动重建不挂起，且 batch 空文本切行安全
  const recoveryWorker = new AnalysisWorker();
  try {
    eq(await recoveryWorker.run('batch', { text: '', options: {} }).then(r => r.indented.lines), [''], '后台 batch 兼容空文本');
    const exited = new Promise(resolve => recoveryWorker.worker.once('exit', resolve));
    await recoveryWorker.worker.terminate();
    await exited;
    eq(recoveryWorker.worker, null, 'worker 空闲退出后重置引用');
    eq((await recoveryWorker.run('chapters', { text: '第一章 恢复' })).length, 1, '空闲退出后下次调用自动重建 worker');
  } finally { recoveryWorker.dispose(); }

  // 7) BatchProcessor 空文件不改写不建备份
  const emptyDir = folder('empty-batch');
  const emptyFile = path.join(emptyDir, 'empty.txt');
  fs.writeFileSync(emptyFile, '');
  const emptyRes = await new BatchProcessor().processFolder(emptyDir, { backup: true });
  eq(emptyRes.changed, 0, '0 字节空文件不改写');
  eq(fs.readFileSync(emptyFile).length, 0, '空文件保持 0 字节');
  eq(fs.existsSync(emptyFile + '.bak'), false, '空文件不生成备份');

  // 8) Checker 静音/重命名清理防抖计时器；navigation.check 大文件过期扫描不误报已排除
  const navMessages = [];
  const navCommands = {};
  load('src/commands/navigation.js', {
    vscode: { window: { showInformationMessage: m => navMessages.push(m), setStatusBarMessage() {} }, Position: function () {}, Range: function () {}, Selection: function () {}, TextEditorRevealType: {} },
    '../core/editor': { jumpToLine() {}, noDoc() {} },
  }).registerNavigationCommands({
    reg: (n, f) => { navCommands[n] = f; },
    panel: { editor: () => ({ document: { uri: 'file:///demo.txt' } }), chapterEntries: async () => [] },
    checker: { appliesTo: () => true, fullScan: async () => undefined },
  });
  await navCommands.check();
  eq(navMessages.length, 0, '大文件扫描过期返回空时不误提示文件类型已排除');

  // 9) renameFile 拒绝仅含扩展名（无主干名）的输入
  const stemErrors = [];
  const stemCommands = {};
  load('src/commands/files.js', {
    vscode: { Uri: { file: fsPath => ({ fsPath }) }, window: { showInputBox: async () => '.txt', showErrorMessage: text => stemErrors.push(text) }, workspace: { fs: { rename: async () => { throw new Error('不应重命名'); } } } },
    '../core/editor': {},
  }).registerFileCommands({ reg: (n, f) => { stemCommands[n] = f; }, panel: { editor: () => ({ document: { uri: { scheme: 'file', fsPath: path.join(root, 'a.txt') } } }) }, checker: {} });
  await stemCommands.renameFile();
  eq(stemErrors.length, 1, '重命名拒绝仅含扩展名的无主干名输入');

  // 10) chapters 跨空组零、超界保护、带括号/空格卷号与带空格章号统一；cool18 sanitizeName 尾点与控制字符；UTF-8 BOM 解码
  eq(chapters.numToCn(100001000), '一亿零一千', 'numToCn 跨整组零补零');
  eq(chapters.numToCn(1e12), '', 'numToCn 超出亿组返回空串');
  const volEntries = chapters.chapterEntries(['【第一卷 序】', '第 1 卷 续', '第 12 章 标题']);
  eq(volEntries.map(e => e.kind), ['volume', 'volume', 'chapter'], '卷号支持括号包裹及第后空格');
  eq(chapters.unifyChapterNumbers(['第 12 章 标题']).lines[0], '第十二章 标题', '章节号统一支持第后空格并收拢单位前空格');
  const { sanitizeName: c18Sanitize } = require('../src/engine/cool18/parse');
  eq(c18Sanitize('书名\x01测试...'), '书名测试', 'cool18 sanitizeName 剔除控制字符与尾随点号');
  eq(c18Sanitize('a'.repeat(79) + '.bc').endsWith('.'), false, 'cool18 sanitizeName 截断后不留尾点');
  eq(decodeToUtf8(Buffer.from('\ufeff你好世界', 'utf8')).text, '你好世界', 'decodeToUtf8 正确解码并剥离 UTF-8 BOM');

  // 11) ScrapeManager snapshot Pixiv 代理默认回退与 buildPixivCore 一致，历史记录按实际新增篇/章统计
  const snapHistory = [];
  const snapVs = {
    window: { createOutputChannel: () => ({ appendLine() {}, dispose() {} }), showInformationMessage() {} },
    workspace: { getConfiguration: () => ({ get: (_key, fallback) => fallback }) },
  };
  const { ScrapeManager: SnapManager } = load('src/service/scrape.js', { vscode: snapVs });
  const snapMgr = new SnapManager({ subscriptions: [], globalState: { get: () => [], update: (_k, v) => snapHistory.push(v) } });
  eq(snapMgr.snapshot().pixivProxy, 'http://127.0.0.1:7897', 'snapshot 的 Pixiv 默认代理与抓取引擎一致');
  snapMgr.pixivCookie = async () => '';
  snapMgr.buildPixivCore = () => ({
    writer: { manifest: { novels: {}, series: {} } },
    downloadSeries: async () => ({ type: 'series', saved: 0, skipped: 5, failures: [] }),
    downloadNovel: async () => ({ type: 'novel', title: '单篇', skipped: false }),
  });
  await snapMgr.executePixiv([{ type: 'series', id: '1' }, { type: 'novel', id: '2' }], { report() {}, finish() {} });
  eq(snapHistory[0][0].label, '新增 1 篇/章', 'Pixiv 抓取历史按实际新增篇/章数记录');

  // --- v0.19.1 全量代码审查新增回归 ---
  // 1) 章节标题分隔空格零误报，标题内脏空格与扩展 A 区汉字空格照常检出，BOM 行首提示清晰
  eq(transforms.scanLines(['第一章 初入江湖', '第1话 初遇', '第一卷 山雨欲来', '序章 觉醒', '第廿五章 破阵']).mid, [], '标准章节标题分隔空格不误报');
  eq(transforms.scanLines(['第一章 初 入江湖', '第一章 初入江湖  ', '㐀 㐁']).mid.length, 3, '标题内汉字空格、行尾空格与扩展区汉字空格仍检出');
  eq(transforms.scanLines(['\ufeff第一章']).ws[0].desc.includes('BOM字符×1'), true, '行首 BOM 字符明确标记');

  // 2) 引号顺序配对与英文撇号豁免；mergeLines 保留行首半角/混排缩进
  eq(transforms.quoteIssues('”你好，“他说。'), ['” 缺开引号 ×1', '“ 未闭合 ×1'], '检出闭前开后的错序引号');
  eq(transforms.quoteIssues('他说：“I don’t know, it’s John’s.”'), [], '豁免英文缩写撇号不误报');
  eq(transforms.quoteIssues('他说：Hello.’'), ['’ 缺开引号 ×1'], '非词内孤立右单引号仍检出');
  eq(transforms.mergeLines(['  第一段。', '  第二段。'], { smartParagraphs: false }).lines, ['  第一段。', '  第二段。'], '合并换行不吞行首半角缩进');

  // 3) 自定义 chapterPattern 不叠加内置松散兜底；括号卷号转汉字；廿/卅/卌与略位中文数字
  eq(chapters.chapterEntries(['## 第一回', '', '楔子 独立行'], '^##\\s+').map(e => e.line), [0], '自定义正则严格匹配不叠加内置松散兜底');
  eq(chapters.unifyChapterNumbers(['【卷1】 山雨欲来', '（卷2） 风起']).lines, ['【卷一】 山雨欲来', '（卷二） 风起'], '括号包裹卷号转汉字');
  const c18Parse = require('../src/engine/cool18/parse');
  eq([c18Parse.cnNumeral('一百一二'), c18Parse.cnNumeral('一百二'), c18Parse.cnNumeral('一万二'), c18Parse.cnNumeral('廿三'), chapters.chapterNumber('第卅五章')],
    [112, 120, 12000, 23, 35], '支持略位中文数字与廿/卅章节号');

  // 4) cool18 chapterKey 卷+区间/章区间/章前卷后、unwrapWrap 连续英文、a标签多属性与实体解码、长版替换同步 key
  eq(c18Parse.chapterKey('【江山】第二卷 (1-5)', 101), [2, 1, 0, 101, 5], '卷号与括号区间共存不丢章号');
  eq(c18Parse.chapterKey('【江山】第10章-第15章', 103), [0, 10, 0, 103, 15], '显式第X章-第Y章保留结束章号');
  eq(c18Parse.chapterKey('第5章 初遇（第二卷）', 104), [2, 5, 0, 104, 5], '章前卷后仍提取卷号');
  eq(c18Parse.bodyToText('　　Hello\nworld\nagain'), '　　Hello world again', '连续英文硬换行保留全部单词空格');
  const parsedThread = c18Parse.extractThread('<h1 class="main-title">书名</h1>送交者: <a>Tom &amp; Jerry</a><pre>　　正文<a target="_blank" href=\'index.php?tid=654321\'>下一章</a></pre>');
  eq(parsedThread.author, 'Tom & Jerry', '作者名解码 HTML 实体');
  eq(parsedThread.links, [{ tid: 654321, text: '下一章' }], '支持非首属性及单引号 href 提取章节链');
  eq(parsedThread.body, '　　正文', '非首属性 tid 链接文字从正文剥离');
  const replacePages = {
    1: page('【书】(1-3)', '短索引', [2, 3]),
    2: page('【书】第一章', '第一章完整长正文内容超过短索引', []),
    3: page('【书】第三章', '第三章正文', []),
  };
  const replaceCore = new Cool18Core({ outputRoot: folder('c18-replace-key'), delayMs: 0, fetchPage: async u => replacePages[u.match(/tid=(\d+)/)[1]] });
  const replaceRes = await replaceCore.scrape([pageUrl(1)], { deep: true });
  eq(replaceRes.missing.some(m => m.includes('2')), true, '索引帖被单章长帖替换后更新覆盖范围，不掩盖缺第2章');

  // 5) 批量整理：已规范非 UTF-8 文件转码为无 BOM UTF-8，无 BOM 文件不注入 BOM，原 BOM 文件保留 BOM
  const transcodeDir = folder('batch-transcode');
  const gbkClean = path.join(transcodeDir, 'gbk.txt');
  // "　　测试。\r\n" 的 GB18030 编码字节
  const gbkBytes = Buffer.from([0xA1, 0xA1, 0xA1, 0xA1, 0xB2, 0xE2, 0xCA, 0xD4, 0xA1, 0xA3, 0x0D, 0x0A]);
  fs.writeFileSync(gbkClean, gbkBytes);
  const gbkOne = new BatchProcessor().processOne(gbkClean, { backup: true });
  eq(gbkOne.changed, true, '排版已规范的 GBK 文件仍触发转码写入');
  const gbkAfter = fs.readFileSync(gbkClean);
  eq(gbkAfter.slice(0, 3).equals(Buffer.from([0xEF, 0xBB, 0xBF])), false, '批量整理默认不注入 UTF-8 BOM');
  eq(gbkAfter.toString('utf8'), '　　测试。\r\n', '转码后内容准确');
  eq(new BatchProcessor().processOne(gbkClean, { backup: true }).changed, false, '转码后再次运行幂等');
  const bomFile = path.join(transcodeDir, 'bom.txt');
  fs.writeFileSync(bomFile, '\ufeff测试\n', 'utf8');
  new BatchProcessor().processOne(bomFile, { backup: false });
  eq(fs.readFileSync(bomFile).slice(0, 3).equals(Buffer.from([0xEF, 0xBB, 0xBF])), true, '原带 UTF-8 BOM 的文件保留 BOM');

  // 6) Pixiv 未完成系列增量补抓、downloadUser 去重与强制重抓、章节改名归档、5xx 不翻转代理、代理简写与鉴权、cool18 重定向
  const resumeRoot = folder('pixiv-resume');
  const resumeCore = new PixivCore({ outputRoot: resumeRoot, saveUrlNote: false });
  const resumeAbort = new AbortController();
  resumeCore.api.seriesAll = async () => ({ meta: { id: '50', title: '未完系列', userName: '作者', userId: '5', publishedContentCount: 2 }, chapters: [{ id: '501', order: 1 }, { id: '502', order: 2 }] });
  resumeCore.api.seriesMeta = async () => ({ id: '50', title: '未完系列', userName: '作者', userId: '5', publishedContentCount: 2 });
  let blockSecond = true;
  resumeCore.api.novel = async (id) => {
    if (id === '502' && blockSecond) { resumeAbort.abort(); throw new Error('已取消'); }
    return { id, title: '第' + (id === '501' ? '一' : '二') + '章', userName: '作者', userId: '5', content: '正文' + id, tags: [] };
  };
  await resumeCore.downloadSeries('50', { signal: resumeAbort.signal });
  blockSecond = false;
  const resumedUpdate = await resumeCore.checkUpdates({});
  eq(resumedUpdate.updates.length, 1, '中途取消的未完成系列在 checkUpdates 时自动续传');
  eq(resumedUpdate.updates[0].saved, 1, '自动续传补齐剩余 1 章');

  const userRoot = folder('pixiv-user');
  const userCore = new PixivCore({ outputRoot: userRoot, saveUrlNote: false });
  userCore.api.userBrief = async () => ({ id: '9', name: '作者九' });
  userCore.api.userWorks = async () => ({ seriesIds: ['60'], novelIds: ['601', '602', '699'] });
  userCore.api.seriesAll = async () => ({ meta: { id: '60', title: '系列六十', userName: '作者九', userId: '9', publishedContentCount: 2 }, chapters: [{ id: '601', order: 1 }, { id: '602', order: 2 }] });
  let novelTitle601 = '初版标题';
  let fail602 = true;
  const standaloneCalls = [];
  const origDownloadNovel = userCore.downloadNovel.bind(userCore);
  userCore.downloadNovel = async (id, ctx) => { standaloneCalls.push(String(id)); return origDownloadNovel(id, ctx); };
  userCore.api.novel = async (id) => {
    if (id === '602' && fail602) throw new Error('网络抖动');
    return { id, title: id === '601' ? novelTitle601 : '作品' + id, userName: '作者九', userId: '9', content: '内容' + id + '-' + novelTitle601, tags: [] };
  };
  await userCore.downloadUser('9');
  eq(standaloneCalls, ['699'], '系列内失败章节不会被当成独立散篇下载');
  fail602 = false;
  novelTitle601 = '修订标题';
  userCore.clearUser('9');
  const forcedUser = await userCore.downloadUser('9');
  eq(forcedUser.saved, 3, 'clearUser 使作者全量支持强制重抓全部系列与散篇');
  const s60Dir = userCore.writer.seriesDir('作者九', '9', '系列六十', '60');
  eq(fs.readdirSync(s60Dir).filter(f => f.startsWith('001 ') && f.endsWith('.txt')).length, 1, '章节改名重抓后旧名 txt 已归档为 .bak 不重复残留');

  const { parseProxy, connectHeaders } = require('../src/engine/proxy');
  const pInfo = parseProxy('alice:secret@127.0.0.1:7897');
  eq([pInfo.host, pInfo.port, connectHeaders('pixiv.net:443', pInfo)['Proxy-Authorization']],
    ['127.0.0.1', 7897, 'Basic ' + Buffer.from('alice:secret').toString('base64')], '支持省略协议头的代理地址与 Basic 鉴权');
  const { Fetcher } = require('../src/engine/pixiv/fetcher');
  const pixivFetcher = new Fetcher({ proxy: '127.0.0.1:7897', maxRetries: 1, intervalMs: 200 });
  pixivFetcher._pace = async () => {};
  pixivFetcher._request = async () => ({ status: 502, headers: {}, text: '', json: null });
  await assert.rejects(pixivFetcher.getJson('https://www.pixiv.net/ajax/novel/1'), /HTTP 502/); pass++;
  eq(pixivFetcher._useProxy, true, 'Pixiv 收到 HTTP 5xx 时不将代理通道翻转为直连');

  let redirectHops = 0;
  const redirectHttps = { request: (opts, cb) => {
    redirectHops++;
    const req = new EventEmitter(); req.destroy = err => req.emit('error', err);
    req.end = () => queueMicrotask(() => {
      const res = new EventEmitter(); res.resume = () => {};
      if (redirectHops === 1) { res.statusCode = 302; res.headers = { location: '/final' }; cb(res); }
      else { res.statusCode = 200; res.headers = {}; cb(res); res.emit('data', Buffer.from('ok')); res.emit('end'); }
    });
    return req;
  } };
  const redirectFetcher = load('src/engine/cool18/fetcher.js', { https: redirectHttps, '../async': { sleep: async () => {} } });
  eq(await redirectFetcher.fetchPage('https://example.invalid/start', { retries: 1 }), 'ok', 'cool18 请求支持自动跟随 302 重定向');

  // 7) Panel 忽略 output 非文稿编辑器；状态栏反映 enabled=false 与引号计数；offsetAt 零拷贝；后台 t2s；空文档消空行不写回
  const docEd = { selection: { active: { line: 0 } }, document: { uri: { scheme: 'file' }, isClosed: false, lineCount: 1, lineAt: () => ({ text: '正文' }), fileName: 'novel.txt' } };
  const outEd = { selection: { active: { line: 0 } }, document: { uri: { scheme: 'output' }, isClosed: false, lineCount: 1, lineAt: () => ({ text: '日志' }), fileName: 'extension-output' } };
  const panelVs = {
    window: { activeTextEditor: outEd, createStatusBarItem: () => ({ show() {}, hide() {} }) },
    workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
    StatusBarAlignment: { Right: 1 },
  };
  const { PanelManager: FilteredPanel } = load('src/ui/panel.js', { vscode: panelVs });
  const fp = new FilteredPanel({ subscriptions: [] }, { appliesTo: () => true, counts: () => ({ ws: 0, mid: 0, short: 0, quote: 0, silenced: false }) }, {});
  fp.lastEditor = docEd;
  eq(fp.editor(), docEd, '活动编辑器为 output 通道时回退到最近文稿编辑器');

  let sbVisible = false;
  const sbItem = { text: '', tooltip: '', show() { sbVisible = true; }, hide() { sbVisible = false; } };
  let cfgEnabled = false;
  const checkerVs = {
    window: { activeTextEditor: docEd, createStatusBarItem: () => sbItem },
    languages: { createDiagnosticCollection: () => ({ set() {}, delete() {}, clear() {}, get: () => [{ code: 'quote-pair' }], dispose() {} }) },
    workspace: { getConfiguration: () => ({ get: (k, d) => k === 'enabled' ? cfgEnabled : d }) },
    StatusBarAlignment: { Right: 1 },
  };
  const { Checker } = load('src/service/checker.js', { vscode: checkerVs });
  const ck = new Checker({ subscriptions: [] });
  ck.refreshStatusBar();
  eq(sbItem.text, '贴左:关', 'enabled=false 时状态栏显示已关闭而非 ✓');
  cfgEnabled = true;
  ck.refreshStatusBar();
  eq(sbItem.text, '贴左:0 引号:1', '状态栏纳入引号配对问题计数');
  checkerVs.window.activeTextEditor = outEd;
  ck.refreshStatusBar();
  eq(sbVisible, false, '焦点在 output 通道时隐藏贴左状态栏');

  let getTextCalled = false;
  eq(isLargeDocument({
    lineCount: 10,
    lineAt: () => ({ text: 'x' }),
    offsetAt: () => 400000,
    getText: () => { getTextCalled = true; return ''; },
  }), true, 'offsetAt 可用时判定超长文档');
  eq(getTextCalled, false, 'isLargeDocument 通过 offsetAt 零拷贝计算，不调用 getText');

  const t2sWorker = new AnalysisWorker();
  try {
    const t2sRes = await t2sWorker.run('t2s', { text: '看著書\n乾坤' });
    eq(t2sRes.lines, ['看着书', '乾坤'], '后台线程 t2s 转换结果准确');
    eq([t2sRes.summary.totalChanges, t2sRes.summary.protectedTotal], [2, 1], '后台线程 t2s 汇总计数准确');
  } finally { t2sWorker.dispose(); }

  const emptyOrgCmds = {}, emptyOrgWrites = [], emptyOrgMsgs = [];
  load('src/commands/organize.js', {
    vscode: { window: { showInformationMessage: m => emptyOrgMsgs.push(m) } },
    '../core/editor': { docLines: () => [''], applyLines: async (_e, l) => emptyOrgWrites.push(l), noDoc() {} },
  }).registerOrganizeCommands({ reg: (n, f) => { emptyOrgCmds[n] = f; }, panel: { editor: () => ({ document: {} }) }, checker: {}, cfg: () => ({ get: (_k, d) => d }) });
  await emptyOrgCmds.removeBlankLines();
  eq(emptyOrgWrites.length, 0, '空文档执行消除空白行不触发无意义写回');
  eq(emptyOrgMsgs[0], '没有空白行可消除', '空文档执行消除空白行提示无空行可消');

  // --- v0.19.2 深度审查与修复回归 ---
  // 1) AnalysisWorker 旧 worker 异常后异步触发 exit 不误杀新 worker 请求；不可克隆参数不泄漏请求
  const raceWorker = new AnalysisWorker();
  try {
    await raceWorker.run('chapters', { text: '第一章 初始' });
    const oldW = raceWorker.worker;
    oldW.emit('error', new Error('旧线程故障'));
    eq(raceWorker.worker, null, '旧 worker 报错后立即清空引用');
    const newTask = raceWorker.run('chapters', { text: '第一章 新建' });
    oldW.emit('exit', 1);
    eq((await newTask).length, 1, '旧 worker 异步退出不误杀新 worker 正在运行的请求');
    await assert.rejects(raceWorker.run('chapters', { text: 'a', bad: () => {} }), /could not be cloned|clone/i); pass++;
    eq(raceWorker.requests.size, 0, 'postMessage 同步抛错后清理 requests 防止内存/ref泄漏');
  } finally { raceWorker.dispose(); }

  // 2) Pixiv Fetcher 非法 maxRetries 不死循环；parseProxy 拦截非 HTTP 代理并标记配置错误；extractCookie 过滤换行；响应截断检测
  const { Fetcher: PixivFetcher, extractCookie } = require('../src/engine/pixiv/fetcher');
  const { parseProxy: parseHttpProxy } = require('../src/engine/proxy');
  const nanRetryFetcher = new PixivFetcher({ maxRetries: 'invalid', intervalMs: 200 });
  eq(nanRetryFetcher.maxRetries, 3, 'Pixiv Fetcher 非法 maxRetries 回退默认 3（不陷入死循环）');
  let socksErr = null;
  try { parseHttpProxy('socks5://127.0.0.1:1080'); } catch (e) { socksErr = e; }
  eq(!!(socksErr && socksErr.isConfigError), true, 'parseProxy 拒绝非 HTTP 代理协议并标记配置错误');
  let cfgCallCount = 0;
  const cfgFetcher = new PixivFetcher({ proxy: 'http://127.0.0.1:7897', maxRetries: 3, intervalMs: 200 });
  cfgFetcher._pace = async () => {};
  cfgFetcher._request = async () => { cfgCallCount++; throw Object.assign(new Error('仅支持 HTTP 代理协议'), { isConfigError: true }); };
  await assert.rejects(cfgFetcher.getJson('https://www.pixiv.net/ajax/novel/1'), /仅支持 HTTP 代理协议/); pass++;
  eq(cfgCallCount, 1, '代理配置错误立即终止不重试');
  eq(cfgFetcher._useProxy, true, '代理配置错误不静默翻转直连');
  eq(extractCookie('other=1;\r\nphpsessid=AbCdEf_123456; x=2'), 'PHPSESSID=AbCdEf_123456', 'extractCookie 剔除换行并支持小写 phpsessid');

  const truncHttps = { request: (_opts, cb) => {
    const req = new EventEmitter(); req.destroy = err => req.emit('error', err);
    req.end = () => queueMicrotask(() => {
      const res = new EventEmitter(); res.statusCode = 200; res.headers = {}; res.complete = false; res.resume = () => {};
      cb(res); res.emit('data', Buffer.from('partial')); res.emit('end');
    });
    return req;
  } };
  const truncC18 = load('src/engine/cool18/fetcher.js', { https: truncHttps, '../async': { sleep: async () => {} } });
  await assert.rejects(truncC18.fetchPage('https://example.invalid/trunc', { retries: 1 }), /未完整传输/); pass++;

  // 3) 面板 cool18Grab 尊重 deep=false；onTask 存在时不重复推送；pixivGrab 空输入提示
  const panelCalls = [], panelPosts = [], panelTasks = [];
  const pVs = {
    window: { createStatusBarItem: () => ({ show() {}, hide() {} }), activeTextEditor: undefined },
    workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
    commands: { executeCommand() {} },
    StatusBarAlignment: { Right: 1 },
  };
  const { PanelManager: TestPanel } = load('src/ui/panel.js', { vscode: pVs });
  const mockScrape = {
    busy: false, taskText: '',
    onTask: (r, t) => panelTasks.push({ r, t }),
    snapshot: () => ({ busy: false, taskText: '', cool18Out: '', cool18Proxy: '', pixivOut: '', pixivProxy: '', series: [], novelCount: 0 }),
    pixivCookie: async () => '',
    async cool18(entries, opts) { panelCalls.push({ entries, deep: opts.deep }); opts.reporter.report('1/1 进度'); opts.reporter.finish({ count: 1 }, '完成'); },
    async executePixiv() {},
  };
  const tp = new TestPanel({ subscriptions: [], extension: { id: 'localtools.novel-toolkit' } }, { appliesTo: () => false }, mockScrape);
  tp.panel = { webview: { postMessage: (m) => panelPosts.push(m) } };
  await tp.handle({ command: 'cool18Grab', deep: false, text: '123456' });
  eq(panelCalls[0].deep, false, '单链接点按列表批量时尊重 deep=false');
  eq(panelPosts.filter(m => m.type === 'task').length, 0, 'scrape.onTask 挂载时面板 reporter 不重复推送 task');
  await tp.handle({ command: 'pixivGrab', text: '无链接文本' });
  eq(panelPosts.some(m => m.type === 'task' && /没有识别到 Pixiv/.test(m.text)), true, 'pixivGrab 空输入明确提示');

  // 4) cool18 buildMergedName 取 key[4]；decodePage Big5 解码；bodyToText 不误切 <pre>
  const { buildMergedName: c18MergedName } = require('../src/engine/cool18/core');
  eq(c18MergedName([
    { key: [0, 1, 0, 1, 10], cover: { vol: 0, a: 1, b: 1, part: 0 }, t: { title: '【测试书】(1-10)', author: '甲' } },
    { key: [0, 11, 0, 2, 20], cover: { vol: 0, a: 11, b: 11, part: 0 }, t: { title: '【测试书】(11-20)', author: '甲' } },
  ]), '测试书【1-20】作者：甲.txt', 'cool18 合并文件名使用区间终点 key[4]');
  const big5Sample = Buffer.from([0xB3,0x6F,0xBB,0xA1,0xB7,0x7C,0xAD,0xCC,0xB9,0xEF,0xAE,0xC9,0xA8,0xD3,0xB5,0x6F,0xB6,0x7D,0xB0,0xDD,0xC3,0x44]);
  eq(c18Parse.decodePage(big5Sample), '這說會們對時來發開問題', 'cool18 decodePage 准确解码无 meta 的 Big5 页面');
  eq(c18Parse.decodePage(Buffer.concat([Buffer.from('<meta charset="big5">'), big5Sample])).includes('這說會們'), true, 'cool18 decodePage 尊重 meta charset=big5');
  eq(c18Parse.bodyToText('<pre>　　第一段。</pre>'), '　　第一段。', 'cool18 bodyToText 不把 <pre> 误匹配为 <p>');

  // 5) renameFile 省略扩展名但主干同名时静默跳过；ScrapeManager 显式空串代理直连
  let renameAttempted = false, renameErrs = [];
  const sameStemCmds = {};
  load('src/commands/files.js', {
    vscode: { Uri: { file: p => ({ fsPath: p }) }, window: { showInputBox: async () => 'a', showErrorMessage: e => renameErrs.push(e) }, workspace: { fs: { rename: async () => { renameAttempted = true; } } } },
    '../core/editor': {},
  }).registerFileCommands({ reg: (n, f) => { sameStemCmds[n] = f; }, panel: { editor: () => ({ document: { uri: { scheme: 'file', fsPath: path.join(root, 'a.txt') } } }) }, checker: {} });
  await sameStemCmds.renameFile();
  eq([renameAttempted, renameErrs.length], [false, 0], 'renameFile 省略扩展名且主干未变时静默跳过不报错');

  const directProxyVs = {
    window: { createOutputChannel: () => ({ appendLine() {}, dispose() {} }), showInformationMessage() {} },
    workspace: { getConfiguration: (ns) => ns === 'novelToolkit'
      ? ({ inspect: (k) => (k === 'cool18Proxy' ? { globalValue: '' } : undefined), get: (k, d) => (k === 'cool18Proxy' ? '' : d) })
      : ({ get: (_k, d) => d }) },
  };
  const { ScrapeManager: DirectMgr } = load('src/service/scrape.js', { vscode: directProxyVs });
  const dm = new DirectMgr({ subscriptions: [], globalState: { get: () => [], update() {} } });
  eq(dm.buildCool18().proxy, '', '新配置显式清空 cool18Proxy 时直接直连');
  eq(dm.snapshot().cool18Proxy, '直连', 'snapshot 同步展示直连');
  eq(dm.snapshot().pixivProxy, 'http://127.0.0.1:7897', '未显式设置的代理仍回退默认');

  // 6) Pixiv 旧版无 dir manifest 中途取消续传保留旧路径定位；Writer.safePath 大小写容错；render [jumpuri:标题 > URL]
  const legResumeRoot = folder('pixiv-legacy-resume');
  const legDir = path.join(legResumeRoot, '旧作者', '旧系列');
  const legF1 = path.join(legDir, '001 第一章.txt');
  const legF2 = path.join(legDir, '002 第二章.txt');
  fs.mkdirSync(legDir, { recursive: true });
  fs.writeFileSync(legF1, '第一章\r\n\r\n旧正文一。\r\n');
  fs.writeFileSync(legF2, '第二章\r\n\r\n旧正文二。\r\n');
  fs.writeFileSync(path.join(legResumeRoot, 'pixiv-manifest.json'), JSON.stringify({
    novels: {},
    series: { '88': { title: '旧系列', author: '旧作者', userId: '8', files: [{ id: '881', title: '第一章', order: 1 }, { id: '882', title: '第二章', order: 2 }] } },
  }));
  const legAbort = new AbortController();
  const legCore = new PixivCore({ outputRoot: legResumeRoot, saveUrlNote: false });
  legCore.api.seriesAll = async () => ({ meta: { id: '88', title: '新系列', userName: '新作者', userId: '8', publishedContentCount: 2 }, chapters: [{ id: '881', order: 1 }, { id: '882', order: 2 }] });
  legCore.api.novel = async () => { throw new Error('已有旧文件不应重抓'); };
  legAbort.abort();
  await legCore.downloadSeries('88', { signal: legAbort.signal });
  const legReloaded = new PixivCore({ outputRoot: legResumeRoot, saveUrlNote: false });
  legReloaded.api.seriesAll = legCore.api.seriesAll;
  legReloaded.api.novel = legCore.api.novel;
  const legAfter = await legReloaded.downloadSeries('88');
  eq(legAfter.skipped, 2, '旧版 manifest 中途取消后再续传不丢失剩余旧章路径');

  if (process.platform === 'win32') {
    const winRoot = folder('win-case');
    const swappedRoot = /^[A-Z]:/.test(winRoot) ? winRoot[0].toLowerCase() + winRoot.slice(1) : winRoot[0].toUpperCase() + winRoot.slice(1);
    const winWriter = new Writer({ outputRoot: swappedRoot });
    eq(path.basename(winWriter.safePath(path.join(winRoot, 'sub.txt'))), 'sub.txt', 'Windows safePath 兼容盘符大小写');
  }
  const { renderContent: pixivRender } = require('../src/engine/pixiv/render');
  eq(pixivRender('点[jumpuri:外部链接 > https://example.com]查看').text, '点外部链接（https://example.com）查看', 'Pixiv render 支持 > 分隔符 jumpuri');

  // 7) chapters 部编号、括号紧贴标题、卷+章空格豁免、t2s 写回失败不输出清单、walkTxt 权限错误容错、jumpToLine 精确列
  eq(chapters.chapterNumber('第二部 远行'), 2, 'chapterNumber 支持“第X部”');
  eq(chapters.buildChapterRegex().test('【第一章一二三四五六】'), true, '严格正则允许 6 字紧贴右括号标题');
  eq(transforms.scanLines(['第一卷 第一章 起风了']).mid, [], '带卷前缀的章节行不误报正文空格');

  let t2sChannelUsed = false;
  const failT2sCmds = {};
  load('src/commands/organize.js', {
    vscode: { window: { showInformationMessage() {}, createOutputChannel: () => { t2sChannelUsed = true; return { clear() {}, appendLine() {}, show() {} }; } } },
    '../core/editor': { docLines: () => ['繁體字'], applyLines: async () => false, noDoc() {} },
  }).registerOrganizeCommands({ reg: (n, f) => { failT2sCmds[n] = f; }, panel: { editor: () => ({ document: {} }) }, checker: {}, cfg: () => ({ get: (_k, d) => d }) });
  await failT2sCmds.t2sFile();
  eq(t2sChannelUsed, false, 't2sFile applyLines 写回失败时不输出假转换清单');

  const permRoot = folder('batch-perm');
  const permOk = path.join(permRoot, 'ok.txt');
  const permDeniedDir = path.join(permRoot, 'denied');
  fs.writeFileSync(permOk, '　　正常。\r\n');
  fs.mkdirSync(permDeniedDir);
  const permFs = { ...fs, readdirSync: (p) => { if (path.resolve(p) === path.resolve(permDeniedDir)) throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); return fs.readdirSync(p); } };
  const { BatchProcessor: PermBatch } = load('src/service/batch.js', { fs: permFs });
  const permRes = await new PermBatch().processFolder(permRoot);
  eq([permRes.total, permRes.errors.length], [1, 1], 'walkTxt 子目录无权限时记录错误并继续处理其余文件');

  let jumpedSel = null;
  const { jumpToLine } = load('src/core/editor.js', {
    vscode: {
      EndOfLine: { CRLF: 2, LF: 1 },
      Position: function (l, c) { this.line = l; this.character = c; },
      Range: function (a, b) { this.start = a; this.end = b; },
      Selection: function (a, b) { this.anchor = a; this.active = b; },
      TextEditorRevealType: { InCenterIfOutsideViewport: 2 },
      window: { setStatusBarMessage() {} },
    },
  });
  const fakeEd = {
    document: { lineAt: () => ({ text: '你好 世界', firstNonWhitespaceCharacterIndex: 0 }) },
    revealRange() {},
    set selection(s) { jumpedSel = s; },
  };
  jumpToLine(fakeEd, [0], 0, '空白');
  eq([jumpedSel.anchor.character, jumpedSel.active.character], [2, 3], 'jumpToLine 精确选中正文汉字间空格列范围');

  // --- v0.19.3 全量审查修复回归 ---
  // 1) Checker 大文件扫描中与失败时 ready=false，状态栏与面板不误报 ✓；完成后 ready=true
  {
    let resolveScan, rejectScan;
    const bigUri = { scheme: 'file', toString: () => 'file:///big-pending.txt' };
    const bigPendingDoc = { uri: bigUri, version: 1, lineCount: 9000, isClosed: false, languageId: 'plaintext', fileName: 'big.txt', lineAt: () => ({ text: '正文' }) };
    const statusObj = { text: '', tooltip: '', show() {}, hide() {} };
    const diagStore = new Map();
    const pendingVs = {
      window: { activeTextEditor: { document: bigPendingDoc }, createStatusBarItem: () => statusObj },
      languages: { createDiagnosticCollection: () => ({
        set(u, l) { diagStore.set(u.toString(), l); },
        get(u) { return diagStore.get(u.toString()); },
        has(u) { return diagStore.has(u.toString()); },
        delete(u) { diagStore.delete(u.toString()); },
        clear() { diagStore.clear(); },
        dispose() {},
      }) },
      workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
      Diagnostic: function (r, m, s) { this.range = r; this.message = m; this.severity = s; },
      DiagnosticSeverity: { Warning: 1 },
      Range: function (a, b, c, d) { this.start = { line: a, character: b }; this.end = { line: c, character: d }; },
      StatusBarAlignment: { Right: 1 },
    };
    const { Checker: PendingChecker } = load('src/service/checker.js', { vscode: pendingVs });
    const pck = new PendingChecker({ subscriptions: [] });
    pck.analysis = { run: () => new Promise((res, rej) => { resolveScan = res; rejectScan = rej; }), dispose() {} };
    eq(pck.counts(bigUri).ready, false, '未扫描文档 counts.ready 为 false');
    const scan1 = pck.fullScan(bigPendingDoc);
    eq(pck.counts(bigUri).pending, true, '大文件后台扫描期间标记 pending');
    eq(statusObj.text, '贴左:扫描中…', '大文件后台扫描期间状态栏不误报 ✓');
    const { PanelManager: PendingPanel } = load('src/ui/panel.js', { vscode: pendingVs });
    const pp = new PendingPanel({ subscriptions: [] }, pck, {});
    pp.analysis = { run: async () => [], dispose() {} };
    const pMsgs = [];
    const bigEd = { document: bigPendingDoc, selection: { active: { line: 0 } } };
    pp.panel = { webview: { postMessage: m => pMsgs.push(m) } };
    pp.editor = () => bigEd;
    await pp.update();
    eq(pMsgs.find(m => m.type === 'update').wsCount, -1, '扫描未完成时面板保持未检查状态');
    rejectScan(new Error('worker crash'));
    await assert.rejects(scan1, /worker crash/); pass++;
    eq([pck.counts(bigUri).failed, pck.counts(bigUri).ready, statusObj.text], [true, false, '贴左:失败'], '后台扫描失败时不误报 ✓');
    const scan2 = pck.fullScan(bigPendingDoc);
    resolveScan({ ws: [], mid: [], short: [], quote: [] });
    await scan2;
    eq([pck.counts(bigUri).ready, statusObj.text], [true, '贴左:✓'], '扫描完成确认无问题后显示 ✓');
  }

  // 2) 章节行跳脏空格不选合法分隔空格；同行多处空格通过 ranges.blank 逐处前后跳转
  {
    let chapSel = null;
    const chapEd = {
      document: {
        lineCount: 2,
        lineAt: (i) => ({ text: i === 0 ? '第一章 初 入江湖' : '第一章 初入江湖  ', firstNonWhitespaceCharacterIndex: 0 }),
      },
      revealRange() {},
      set selection(s) { chapSel = s; },
    };
    jumpToLine(chapEd, [0, 1], 0, '空白');
    eq([chapSel.anchor.character, chapSel.active.character], [5, 6], 'jumpToLine 跳过章节分隔空格并精准选中脏空格');
    jumpToLine(chapEd, [0, 1], 1, '空白');
    eq([chapSel.anchor.character, chapSel.active.character], [8, 10], 'jumpToLine 跳过章节分隔空格并精准选中行尾空格');

    const navSels = [];
    const navMsgs = [];
    const navCmds = {};
    const { Checker: NavChecker } = load('src/service/checker.js', {
      vscode: {
        window: { activeTextEditor: null, createStatusBarItem: () => ({ show() {}, hide() {} }), setStatusBarMessage: m => navMsgs.push(m) },
        languages: { createDiagnosticCollection: () => ({ set() {}, get() { return []; }, has() { return false; }, delete() {}, clear() {}, dispose() {} }) },
        workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
        Diagnostic: function (r, m, s) { this.range = r; this.message = m; this.severity = s; },
        DiagnosticSeverity: { Warning: 1 },
        Range: function (a, b, c, d) { this.start = { line: a, character: b }; this.end = { line: c, character: d }; },
        StatusBarAlignment: { Right: 1 },
      },
    });
    const navChecker = new NavChecker({ subscriptions: [] });
    const navDoc = { uri: { scheme: 'file', toString: () => 'file:///multi.txt' }, version: 1, lineCount: 1, isClosed: false, languageId: 'plaintext', lineAt: () => ({ text: '他 说 她 来' }) };
    let curNavSel = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 }, active: { line: 0, character: 0 } };
    const navEd = {
      document: navDoc,
      get selection() { return curNavSel; },
      revealRange() {},
      set selection(s) {
        curNavSel = { start: s.anchor, end: s.active, active: s.active };
        navSels.push([s.anchor.character, s.active.character]);
      },
    };
    const navCore = load('src/core/editor.js', {
      vscode: {
        EndOfLine: { CRLF: 2, LF: 1 },
        Position: function (l, c) { this.line = l; this.character = c; },
        Range: function (a, b) { this.start = a; this.end = b; },
        Selection: function (a, b) { this.anchor = a; this.active = b; },
        TextEditorRevealType: { InCenterIfOutsideViewport: 2 },
        window: { setStatusBarMessage: m => navMsgs.push(m) },
        workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
      },
    });
    load('src/commands/navigation.js', {
      vscode: { window: { showInformationMessage() {}, setStatusBarMessage: m => navMsgs.push(m) } },
      '../core/editor': navCore,
    }).registerNavigationCommands({ reg: (n, f) => { navCmds[n] = f; }, panel: { editor: () => navEd, chapterEntries: async () => [] }, checker: navChecker });
    await navCmds.nextProblem();
    await navCmds.nextProblem();
    await navCmds.prevProblem();
    eq(navSels, [[1, 2], [3, 4], [1, 2]], 'nextProblem/prevProblem 按诊断精确区间在同行多处间前后跳转');
    eq(navMsgs[0].includes('第 1 / 3 处'), true, '空白跳转总处数与面板计数口径一致');
  }

  // 3) zh-convert 不把纯简体词记入词组保护，仍保护宫商角徵羽
  {
    const { t2sDetail, createChangeSummary } = require('../src/engine/zh-convert');
    const sum = createChangeSummary();
    sum.add(t2sDetail('後來什麼頭髮，宮商角徵羽').changes, 1);
    const res = sum.result();
    eq(res.protected.some(e => e.from === '什么' || e.from === '后来' || e.from === '头发'), false, '普通纯简体输出词不污染词组保护清单');
    eq(t2s(t2s('宮商角徵羽')), '宫商角徵羽', '需二次保护的专名仍保持幂等');
  }

  // 4) sanitizeName 先截断剥尾再校验 Windows 保留设备名
  {
    const { sanitizeName: pSan } = require('../src/engine/pixiv/writer');
    const { sanitizeName: cSan } = require('../src/engine/cool18/parse');
    eq(cSan('CON' + '_'.repeat(78) + 'x'), '_CON', 'cool18 sanitizeName 截断剥尾后仍拦住 CON 保留名');
    eq(pSan('CON' + ' .'.repeat(30) + 'x', 48), '_CON', 'Pixiv sanitizeName 截断剥尾后仍拦住 CON 保留名');
  }

  // 5) Pixiv 取消后续传仍补写 _合并.txt；CHAPTER_MARK_RE 对齐章节格式；pixivGrabUser 透传 force；seriesNav 弹窗不锁死 active
  {
    const abortedMergeRoot = folder('pixiv-aborted-merge');
    const amCore = new PixivCore({ outputRoot: abortedMergeRoot, saveUrlNote: false });
    amCore.api.seriesAll = async () => ({ meta: { id: '91', title: '续合集', userName: '作者', userId: '9', publishedContentCount: 2 }, chapters: [{ id: '911', order: 1 }, { id: '912', order: 2 }] });
    amCore.api.novel = async (id) => ({ id, title: id === '911' ? '【第一章】 序幕' : '終章', userName: '作者', userId: '9', content: '正文' + id, tags: [] });
    await amCore.downloadSeries('91');
    const amDir = amCore.writer.seriesDir('作者', '9', '续合集', '91');
    const mergedFile = path.join(amDir, '_合并.txt');
    fs.writeFileSync(mergedFile, '旧合并内容');
    amCore.writer.manifest.series['91'].aborted = true;
    amCore.writer.manifest.series['91'].count = 2;
    await amCore.downloadSeries('91');
    eq(fs.readFileSync(mergedFile, 'utf8').includes('正文912'), true, '上次中止后续传即使全部单章跳过也补更新 _合并.txt');
    eq(fs.readFileSync(amCore.writer.safePath(amCore.writer.manifest.series['91'].files[0].file), 'utf8').split(/\r?\n/)[0], '【第一章】 序幕', 'CHAPTER_MARK_RE 识别括号包裹章节名不加重复前缀');
    eq(fs.readFileSync(amCore.writer.safePath(amCore.writer.manifest.series['91'].files[1].file), 'utf8').split(/\r?\n/)[0], '終章', 'CHAPTER_MARK_RE 识别繁体終章不加重复前缀');

    const executedCmds = [];
    const { PanelManager: ForceUserPanel } = load('src/ui/panel.js', {
      vscode: {
        window: { createStatusBarItem: () => ({ show() {}, hide() {} }), activeTextEditor: undefined },
        workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
        commands: { executeCommand: (...args) => executedCmds.push(args) },
        StatusBarAlignment: { Right: 1 },
      },
    });
    const fpUser = new ForceUserPanel({ subscriptions: [] }, { appliesTo: () => false }, {});
    await fpUser.handle({ command: 'run', name: 'pixivGrabUser', force: true });
    eq(executedCmds.pop(), ['novelToolkit.pixivGrabUser', { force: true }], '面板 pixivGrabUser 透传 forceGrab 复选框');

    let resolvePrompt;
    let activeDuringPrompt = null;
    const promptVs = {
      window: {
        createOutputChannel: () => ({ appendLine() {}, dispose() {} }),
        showInformationMessage: () => {
          activeDuringPrompt = promptMgr.busy;
          return new Promise(res => { resolvePrompt = res; });
        },
      },
      workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
    };
    const { ScrapeManager: PromptMgr } = load('src/service/scrape.js', { vscode: promptVs });
    const promptMgr = new PromptMgr({ subscriptions: [], globalState: { get: () => [], update() {} } });
    promptMgr.pixivCookie = async () => '';
    promptMgr.buildPixivCore = () => ({
      writer: { manifest: { novels: {}, series: {} } },
      downloadNovel: async () => ({ type: 'novel', id: '1', title: '单篇', skipped: false, seriesNav: { seriesId: '88', seriesTitle: '系列', order: 1 } }),
    });
    const execOut = await promptMgr.executePixiv([{ type: 'novel', id: '1' }], { report() {}, finish() {} });
    eq([execOut.saved.length, promptMgr.busy], [1, false], '带 seriesNav 的单篇完成后立即释放任务锁不阻塞返回');
    await Promise.resolve();
    eq(activeDuringPrompt, false, '弹出顺手抓全系列询问时不占死全局任务锁');
    if (resolvePrompt) resolvePrompt('不用');
  }

  // 6) unifyChapterNumbers 卷+章双前缀、empty merge 幂等、normalizeEllipsis 英文/数字间隔号
  {
    eq(chapters.unifyChapterNumbers(['第1卷 第12章 第3次相遇', '【卷2】 第5章 启程']).lines,
      ['第一卷 第十二章 第3次相遇', '【卷二】 第五章 启程'], 'unifyChapterNumbers 一次转换同行卷号与章号且不动正文数字');
    const mWrites = [];
    const mCmds = {};
    load('src/commands/organize.js', {
      vscode: { window: { showInformationMessage() {} } },
      '../core/editor': { docLines: () => [''], applyLines: async (_e, l) => mWrites.push(l), noDoc() {} },
    }).registerOrganizeCommands({ reg: (n, f) => { mCmds[n] = f; }, panel: { editor: () => ({ document: {} }) }, checker: {}, cfg: (k) => ({ get: (key, d) => key === 'keepBlankLines' ? false : d }) });
    await mCmds.merge();
    eq(mWrites.length, 0, 'keepBlankLines=false 对空文档执行合并保持幂等不写回');
    eq(transforms.normalizeEllipsis(['蒙奇·D·路飞与3·15晚会']).singles, [], 'normalizeEllipsis 放行含字母数字的正常间隔号');
  }

  // 7) cool18 剥除 script/comment、未闭合 a 不吞后续 tid、findGaps 目录索引帖不掩盖缺章、直连拒绝回环重定向
  {
    const c18p = require('../src/engine/cool18/parse');
    const noisy = c18p.extractThread('<h1 class="main-title">书名</h1><pre><!-- hidden > --><script>var x=1;</script><a href="other.html">广告未闭合<a href="index.php?tid=123456">第一章</a>　　正文内容。</pre>');
    eq(noisy.links, [{ tid: 123456, text: '第一章' }], '未闭合 <a> 不吞掉后续有效章节链接');
    eq(noisy.body, '广告未闭合\n　　正文内容。', 'bodyToText 剔除 HTML 注释与 script 噪声');
    const { findGaps: c18FindGaps } = require('../src/engine/cool18/core');
    eq(c18FindGaps([
      { key: [0, 1, 0, 1, 3], cover: { vol: 0, a: 1, b: 1, part: 0 }, t: { links: [{ tid: 2 }, { tid: 3 }] } },
      { key: [0, 3, 0, 3, 3], cover: { vol: 0, a: 3, b: 3, part: 0 }, t: { links: [] } },
    ]), ['第 0 卷缺 2 章'], 'cool18 findGaps 目录索引帖不掩盖子章缺口');

    const ssrfHttps = { request: (_opts, cb) => {
      const req = new EventEmitter(); req.destroy = err => req.emit('error', err);
      req.end = () => queueMicrotask(() => {
        const res = new EventEmitter(); res.statusCode = 302; res.headers = { location: 'http://127.0.0.1:8080/secret' }; res.resume = () => {};
        cb(res);
      });
      return req;
    } };
    const ssrfFetcher = load('src/engine/cool18/fetcher.js', { https: ssrfHttps, '../async': { sleep: async () => {} } });
    await assert.rejects(ssrfFetcher.fetchPage('https://example.invalid/start', { retries: 1 }), /拒绝重定向到本机/); pass++;
  }

  // 8) v0.20.0 t2sFile 模式选择（smart/strict）、Diff 对比预览、放弃不写回、确认应用与预览期间版本冲突拦截
  {
    let pickMode = 'smart';
    let pickPreview = false;
    let promptChoice = '确认应用转换';
    let providerFn = null;
    let providerDisposed = false;
    let tabClosed = 0;
    const diffCalls = [];
    const writes = [];
    const warns = [];
    const chLines = [];
    const doc = {
      fileName: 'C:\\novels\\demo.txt',
      uri: { scheme: 'file', toString: () => 'file:///C:/novels/demo.txt' },
      eol: 1,
      version: 1,
      isClosed: false,
      lineCount: 1,
      lineAt: () => ({ text: '看著書，大乾王朝' }),
    };
    const vscodeMock = {
      EndOfLine: { CRLF: 2, LF: 1 },
      Uri: { parse: (s) => ({ toString: () => s }) },
      workspace: {
        registerTextDocumentContentProvider: (_scheme, provider) => {
          providerFn = provider;
          return { dispose: () => { providerDisposed = true; } };
        },
      },
      commands: {
        executeCommand: async (...args) => { diffCalls.push(args); },
      },
      window: {
        tabGroups: {
          all: [{ tabs: [{ input: { modified: { toString: () => '' } } }] }],
          close: async () => { tabClosed++; },
        },
        showQuickPick: async (items) => items.find((it) => it.mode === pickMode && it.preview === pickPreview),
        showInformationMessage: async (msg, ...btns) => {
          if (btns.includes('确认应用转换')) {
            if (doc._bumpDuringPreview) doc.version++;
            return promptChoice;
          }
          return undefined;
        },
        showWarningMessage: async (m) => { warns.push(m); },
        createOutputChannel: () => ({
          clear: () => { chLines.length = 0; },
          appendLine: (l) => { chLines.push(l); },
          show: () => {},
          dispose: () => {},
        }),
      },
    };
    const orgMod = load('src/commands/organize.js', {
      vscode: vscodeMock,
      '../core/editor': {
        docLines: () => ['看著書，大乾王朝'],
        docText: () => '看著書，大乾王朝',
        eolOf: () => '\n',
        applyLines: async (_ed, lines) => { writes.push(lines); return true; },
        noDoc() {},
      },
    });
    const cmds = {};
    orgMod.registerOrganizeCommands({ reg: (n, f) => { cmds[n] = f; }, panel: { editor: () => ({ document: doc }) }, checker: {}, cfg: () => ({ get: (_k, d) => d }) });

    // a. strict 直接应用
    pickMode = 'strict'; pickPreview = false;
    await cmds.t2sFile();
    eq(writes.pop(), ['看著书，大乾王朝'], 't2sFile 严格纯繁模式只转纯繁体，不动著与乾');

    // b. smart + preview，点击放弃
    pickMode = 'smart'; pickPreview = true; promptChoice = '放弃';
    const writesBeforeCancel = writes.length;
    await cmds.t2sFile();
    eq(writes.length, writesBeforeCancel, 't2sFile 预览后点击放弃不写回原文档');
    eq(diffCalls.length, 1, 't2sFile 预览调用 vscode.diff 左右对比');
    eq(diffCalls[0][0], 'vscode.diff', 't2sFile 使用 vscode.diff 命令');
    eq(chLines.some(l => l.includes('已放弃本次转换')), true, 't2sFile 放弃后在清单中标注未修改');
    const previewUriObj = diffCalls[0][2];
    eq(providerFn.provideTextDocumentContent(previewUriObj), '', 't2sFile 预览结束后清理内存中的虚拟文档内容');

    // c. smart + preview，点击确认应用
    vscodeMock.window.tabGroups.all[0].tabs[0].input.modified = { toString: () => 'novel-toolkit-preview:/t2s/2/demo.txt' };
    promptChoice = '确认应用转换';
    await cmds.t2sFile();
    eq(writes.pop(), ['看着书，大乾王朝'], 't2sFile 预览确认后正确应用转换');
    eq(tabClosed >= 1, true, 't2sFile 预览确认后关闭预览标签页');

    // d. 预览期间文档版本变化时拦截覆盖
    doc._bumpDuringPreview = true;
    const writesBeforeBump = writes.length;
    await cmds.t2sFile();
    eq(writes.length, writesBeforeBump, 't2sFile 预览期间文档变更时拒绝覆盖写回');
    eq(warns.length, 1, 't2sFile 预览期间文档变更时弹出警告提示');

    // e. 预览通知未点击挂起时，不阻塞后续转换且能自动清理旧预览
    doc._bumpDuringPreview = false;
    let holdConfirmResolve;
    const origShowInfo = vscodeMock.window.showInformationMessage;
    vscodeMock.window.showInformationMessage = async (_msg, ...btns) => {
      if (btns.includes('确认应用转换')) {
        return new Promise((res) => { holdConfirmResolve = res; });
      }
      return undefined;
    };
    pickMode = 'smart'; pickPreview = true;
    const hungPreviewTask = cmds.t2sFile();
    await Promise.resolve();
    await Promise.resolve();
    const writesBeforeSecond = writes.length;
    await cmds.t2sFile({ mode: 'smart', preview: false });
    eq(writes.length, writesBeforeSecond + 1, '预览确认挂起时不死锁状态锁，后续转换正常执行写回');
    holdConfirmResolve('确认应用转换');
    await hungPreviewTask;
    eq(writes.length, writesBeforeSecond + 1, '被取代的旧预览随后点击确认不会重复写回覆盖');
    vscodeMock.window.showInformationMessage = origShowInfo;

    orgMod.disposeOrganize();
    eq(providerDisposed, true, 'disposeOrganize 释放预览 ContentProvider');
  }

  // 9) v0.20.3 全量审查 BUG 修复与功能补全回归
  {
    const zlib = require('zlib');
    const proxyMod = require('../src/engine/proxy');
    const c18Parse = require('../src/engine/cool18/parse');

    // 9.1 同行「卷+章」分类、默认正则、双前缀汉字化、scanLines 豁免、分卷检查与问题章节跳转列表
    const comboLines = [
      '第一卷 第一章 起风了',
      '第一卷 第12章 风继续吹',
      '第一卷 第14章 跳章后',
      '第二卷 第1章 新卷开始',
      '第二卷 第一章 新卷开始',
    ];
    const comboEntries = chapters.chapterEntries(comboLines);
    eq(comboEntries.every((e) => e.kind === 'chapter'), true, '同行「卷+章」不再被误判为 volume');
    eq(chapters.buildChapterRegex().test('【卷2】 第5章 启程'), true, '默认正则识别括号卷+章组合');
    eq(chapters.buildChapterRegex().test('【第1卷】第12章 这是一个超长标题'), true, '默认正则识别紧贴括号卷+章长标题');
    eq(chapters.buildChapterRegex().test('Chapter 1我看完了。'), false, '默认正则拒绝含句号的 Chapter 正文长句');
    eq(chapters.unifyChapterNumbers(['第一卷 第12章 标题', '【卷1】第12章 标题', '【第1卷】【第12章】']).lines,
      ['第一卷 第十二章 标题', '【卷一】第十二章 标题', '【第一卷】【第十二章】'], 'unifyChapterNumbers 转换汉字卷+阿拉伯章及紧贴括号双前缀');
    eq(transforms.scanLines(['【第一卷】第一章 起风了', '【第一卷】【第一章】 起风了']).mid, [], 'scanLines 豁免紧贴括号卷+章后的分隔空格');
    const comboGaps = chapters.chapterGaps(comboLines);
    eq(comboGaps.totalChapters, 5, 'chapterGaps 统计全部同行卷+章章节');
    eq(comboGaps.groups.length, 2, 'chapterGaps 自动按行首卷切换分组不误判跨卷重置');
    eq(comboGaps.totalMissing, 11, 'chapterGaps 正确检出卷1缺2~11及13共11章');
    eq(comboGaps.totalDuplicates, 1, 'chapterGaps 检出卷2第1章重复');
    eq(comboGaps.issues.some((it) => it.kind === 'missing' && it.line === 1), true, 'chapterGaps 输出可跳转缺章位置');
    eq(comboGaps.issues.filter((it) => it.kind === 'duplicate').length, 2, 'chapterGaps 输出重复章节全部位置');

    // 9.2 WORDISH_RE 假名与全角英数；normalizeEllipsis singles 带列号；UTF-16 奇字节/孤立代理项损坏识别
    eq(transforms.isShortPunctLine('え？', 2), false, '假名短行不被误判为标点短行');
    eq(transforms.isShortPunctLine('Ａ。', 2), false, '全角字母加标点不被误判为标点短行');
    eq(transforms.isSeparatorLine('あああ'), false, '假名行不被误判为分隔线');
    const nelCol = transforms.normalizeEllipsis(['前缀・']);
    eq(nelCol.singles[0], { line: 0, char: '・', col: 2 }, 'normalizeEllipsis singles 附带列号以便精确定位');
    const { decodeToUtf8 } = require('../src/engine/encoding');
    const oddUtf16 = Buffer.from([0xFF, 0xFE, 0x4E, 0x2D, 0x65]);
    eq(decodeToUtf8(oddUtf16).text.includes('\uFFFD'), true, 'decodeToUtf8 拦截奇数截断字节的 UTF-16');
    const loneSurrogate = Buffer.from([0xFF, 0xFE, 0x00, 0xD8, 0x2D, 0x4E]);
    eq(decodeToUtf8(loneSurrogate).text.includes('\uFFFD'), true, 'decodeToUtf8 拦截孤立代理项 UTF-16');

    // 9.3 Checker midCount 精准处数、大文件防抖保持 pending、snapshotState/restoreState 保留静音
    const { Checker: RegChecker } = load('src/service/checker.js', {
      vscode: {
        window: { activeTextEditor: null, createStatusBarItem: () => ({ show() {}, hide() {} }), setStatusBarMessage() {} },
        languages: { createDiagnosticCollection: () => {
          const store = new Map();
          return {
            set(u, l) { store.set(u.toString(), l); },
            get(u) { return store.get(u.toString()); },
            has(u) { return store.has(u.toString()); },
            delete(u) { store.delete(u.toString()); },
            clear() { store.clear(); },
            dispose() {},
          };
        } },
        workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
        Diagnostic: function (r, m, s) { this.range = r; this.message = m; this.severity = s; },
        DiagnosticSeverity: { Warning: 1 },
        Range: function (a, b, c, d) { this.start = { line: a, character: b }; this.end = { line: c, character: d }; },
        StatusBarAlignment: { Right: 1 },
      },
    });
    const rck = new RegChecker({ subscriptions: [] });
    const multiDoc = {
      uri: { scheme: 'file', toString: () => 'file:///midcount.txt' },
      version: 1, lineCount: 1, isClosed: false, languageId: 'plaintext',
      lineAt: () => ({ text: '他 说 她 来' }),
    };
    const scanRes = rck.fullScan(multiDoc);
    eq(scanRes.midCount, 3, 'Checker 返回精确正文空格处数 midCount');
    rck.schedule(multiDoc, 5000);
    eq(rck.counts(multiDoc.uri).pending, true, '已扫描文档进入防抖等待期间置为 pending 防闪烁');
    rck.silence(multiDoc);
    const snap = rck.snapshotState(multiDoc.uri);
    rck.forget(multiDoc);
    const renamedUri = { scheme: 'file', toString: () => 'file:///renamed.txt' };
    rck.restoreState(multiDoc.uri, renamedUri, snap);
    eq(rck.counts(renamedUri).silenced, true, '文件重命名经 forget 后仍可由 snapshotState/restoreState 保留静音');
    rck.reset();

    // 9.4 t2sFile Preview 确认先写回再关闭预览标签并恢复显示；checkChapters/normalizeEllipsis 一键跳转
    let tabClosedBeforeWrite = -1;
    let previewTabCount = 0;
    const shownDocs = [];
    const previewDoc = {
      fileName: 'C:\\novels\\p.txt',
      uri: { scheme: 'file', toString: () => 'file:///C:/novels/p.txt' },
      eol: 1, version: 1, isClosed: false, lineCount: 4,
      lineAt: (i) => ({ text: ['繁體書', '第一章 始', '第三章 跳', '・'][i] || '' }),
    };
    const prevVs = {
      EndOfLine: { CRLF: 2, LF: 1 },
      Uri: { parse: (s) => ({ toString: () => s }) },
      Position: function (l, c) { this.line = l; this.character = c; },
      Range: function (a, b) { this.start = a; this.end = b; },
      Selection: function (a, b) { this.anchor = a; this.active = b; },
      TextEditorRevealType: { InCenterIfOutsideViewport: 2 },
      workspace: { registerTextDocumentContentProvider: () => ({ dispose() {} }) },
      commands: { executeCommand: async () => {} },
      window: {
        visibleTextEditors: [],
        showTextDocument: async (d, opts) => { shownDocs.push({ d, opts }); },
        tabGroups: {
          all: [{ tabs: [{ input: { modified: { toString: () => 'novel-toolkit-preview:/t2s/1/p.txt' } } }] }],
          close: async () => { previewTabCount++; },
        },
        showInformationMessage: async (_m, ...btns) => btns[0],
        createOutputChannel: () => ({ clear() {}, appendLine() {}, show() {}, dispose() {} }),
      },
    };
    const prevCmds = {};
    const jumpedLines = [];
    const prevEditor = { document: previewDoc, viewColumn: 1, revealRange() {}, selection: null };
    load('src/commands/organize.js', {
      vscode: prevVs,
      '../core/editor': {
        docLines: () => ['繁體書', '第一章 始', '第三章 跳', '・'],
        docText: () => '繁體書',
        eolOf: () => '\n',
        applyLines: async (_ed, _lines, _m, actions) => {
          tabClosedBeforeWrite = previewTabCount;
          if (Array.isArray(actions) && actions.length) return { ok: true, picked: actions[0] };
          return true;
        },
        noDoc() {},
      },
    }).registerOrganizeCommands({
      reg: (n, f) => { prevCmds[n] = f; },
      panel: { editor: () => prevEditor, jump: (ln) => jumpedLines.push(ln) },
      checker: {},
      cfg: () => ({ get: (_k, d) => d }),
    });
    await prevCmds.t2sFile({ mode: 'smart', preview: true });
    eq(tabClosedBeforeWrite, 0, 't2sFile Preview 确认时先写回文档再关闭对比标签页');
    eq(previewTabCount >= 1, true, 't2sFile Preview 写回后正常关闭对比标签页');
    eq(shownDocs.some((x) => x.d === previewDoc && x.opts && x.opts.preview === false), true, '关闭对比标签页后确保原文档以非 Preview 状态可见');
    await prevCmds.checkChapters();
    eq(jumpedLines.pop(), 2, 'checkChapters 点击定位按钮直接跳转到缺章位置');
    await prevCmds.normalizeEllipsis();
    eq(prevEditor.selection && prevEditor.selection.anchor.line === 3 && prevEditor.selection.anchor.character === 0, true, 'normalizeEllipsis 定位孤立点号精准选中行列');

    // 9.5 代理 IPv6/私网校验、HTTP 压缩响应流式解压与私网重定向拦截
    eq(proxyMod.parseProxy('http://[::1]:7897').host, '::1', 'parseProxy 规范化 IPv6 host 去方括号');
    eq(proxyMod.formatHostPort('::1', 7897), '[::1]:7897', 'formatHostPort 为 IPv6 补回方括号');
    eq(proxyMod.isPrivateOrLocalHost('10.0.0.1'), true, 'isPrivateOrLocalHost 拦截 10/8 内网');
    eq(proxyMod.isPrivateOrLocalHost('192.168.1.10'), true, 'isPrivateOrLocalHost 拦截 192.168/16 内网');
    eq(proxyMod.isPrivateOrLocalHost('172.16.5.4'), true, 'isPrivateOrLocalHost 拦截 172.16/12 内网');
    eq(proxyMod.isPrivateOrLocalHost('[::ffff:7f00:1]'), true, 'isPrivateOrLocalHost 拦截 IPv4-mapped IPv6 回环');
    eq(proxyMod.isPrivateOrLocalHost('8.8.8.8'), false, 'isPrivateOrLocalHost 放行公网 IP');

    for (const [enc, payload] of [
      ['gzip', zlib.gzipSync(Buffer.from('{"error":false,"body":{"ok":"gz"}}'))],
      ['deflate', zlib.deflateSync(Buffer.from('{"error":false,"body":{"ok":"df"}}'))],
      ['deflate', zlib.deflateRawSync(Buffer.from('{"error":false,"body":{"ok":"raw"}}'))],
      ['br', zlib.brotliCompressSync(Buffer.from('{"error":false,"body":{"ok":"br"}}'))],
    ]) {
      const fakeRes = new EventEmitter();
      fakeRes.headers = { 'content-encoding': enc };
      fakeRes.complete = true;
      queueMicrotask(() => {
        fakeRes.emit('data', payload.subarray(0, 4));
        fakeRes.emit('data', payload.subarray(4));
        fakeRes.emit('end');
      });
      const outBuf = await proxyMod.consumeResponseBuffer(fakeRes);
      eq(outBuf.toString('utf8').includes('"error":false'), true, 'consumeResponseBuffer 流式解压 ' + enc);
    }

    // 9.6 cool18 实体扩展、多层无编号子帖分数键防溢出、补抓合集另存不覆盖、batch excludeFiles
    eq(c18Parse.unescapeEntities('&emsp;&ensp;&NBSP;&AMP;&#xD800;&#55296;'), '\u2003\u2002 &', 'cool18 实体还原 emsp/大写命名实体并拦截孤立代理码点');
    const { Cool18Core } = require('../src/engine/cool18/core');
    const c18Tmp = folder('c18-span-merged');
    const c18Pages = {
      '100': '<h1 class="main-title">【多章】第一章 (完) 作者：甲</h1><pre>　　第一章。<a href="index.php?tid=101">番外一</a><a href="index.php?tid=102">番外二</a><a href="index.php?tid=104">第二章</a></pre>',
      '101': '<h1 class="main-title">番外一</h1><pre>　　番外一内容。</pre>',
      '102': '<h1 class="main-title">番外二</h1><pre>　　番外二内容。<a href="index.php?tid=103">番外附</a></pre>',
      '103': '<h1 class="main-title">番外附</h1><pre>　　番外附内容。</pre>',
      '104': '<h1 class="main-title">第二章 终</h1><pre>　　第二章内容。</pre>',
    };
    const c18Core = new Cool18Core({
      outputRoot: c18Tmp,
      fetchPage: async (u) => c18Pages[u.match(/tid=(\d+)/)[1]],
      delayMs: 0,
      log: () => {},
    });
    const r18 = await c18Core.scrape(['https://www.cool18.com/bbs4/index.php?app=forum&act=threadview&tid=100'], { deep: true });
    eq(r18.files.map((f) => f.replace(/^\d+_/, '')), ['【多章】第一章_(完)_作者：甲.txt', '番外一.txt', '番外二.txt', '番外附.txt', '第二章_终.txt'], 'cool18 深层无编号子帖严格落在父章与下章之间不溢出');
    // 模拟之前已有不完整合集（同名【完】），补抓新章后应另存为 (2).txt 而不覆盖既有文件
    c18Pages['105'] = '<h1 class="main-title">第三章 补</h1><pre>　　第三章补内容。</pre>';
    c18Pages['104'] = '<h1 class="main-title">第二章 终</h1><pre>　　第二章内容。<a href="index.php?tid=105">第三章</a></pre>';
    await c18Core.scrape(['https://www.cool18.com/bbs4/index.php?app=forum&act=threadview&tid=100'], { deep: true });
    const outFiles = fs.readdirSync(r18.outDir);
    eq(outFiles.some((f) => f.includes(' (2).txt')), true, 'cool18 补抓新章后不覆盖同名旧合集而另存为 (2).txt');

    const { BatchProcessor: DirtyBatch } = require('../src/service/batch');
    const dirtyDir = folder('batch-exclude');
    const dirtyF1 = path.join(dirtyDir, 'keep.txt');
    const dirtyF2 = path.join(dirtyDir, 'edit.txt');
    fs.writeFileSync(dirtyF1, '　　第一段\n续写。\n');
    fs.writeFileSync(dirtyF2, '未保存原盘内容\n');
    const dirtyRes = await new DirtyBatch().processFolder(dirtyDir, { excludeFiles: new Set([dirtyF1]), backup: false });
    eq([dirtyRes.total, dirtyRes.skippedDirty.length, dirtyRes.changed], [2, 1, 1], 'BatchProcessor excludeFiles 正确跳过未保存文件');
    eq(fs.readFileSync(dirtyF1, 'utf8'), '　　第一段\n续写。\n', 'BatchProcessor 被跳过文件磁盘内容保持原样');

    // 9.7 openSeriesOutput 安全目录打开与越界拦截
    const openRoot = folder('series-open');
    const safeSeriesDir = path.join(openRoot, '作者A [1]', '系列B [77]');
    fs.mkdirSync(safeSeriesDir, { recursive: true });
    fs.writeFileSync(path.join(openRoot, 'pixiv-manifest.json'), JSON.stringify({
      novels: {},
      series: {
        '77': { title: '系列B', dir: path.join('作者A [1]', '系列B [77]'), files: [] },
        '99': { title: '恶意', dir: '../../outside', files: [] },
      },
    }));
    const openedDirs = [];
    const warnsSeries = [];
    const { ScrapeManager: SeriesMgr } = load('src/service/scrape.js', {
      vscode: {
        window: {
          createOutputChannel: () => ({ appendLine() {}, dispose() {} }),
          showWarningMessage: (m) => warnsSeries.push(m),
          setStatusBarMessage() {},
        },
        workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
      },
    });
    const sm = new SeriesMgr({ subscriptions: [], globalState: { get: () => [], update() {} } });
    sm.pixivOutputRoot = () => openRoot;
    sm.openOutputDir = (d) => openedDirs.push(d);
    sm.openSeriesOutput('77');
    eq(path.resolve(openedDirs[0]), path.resolve(safeSeriesDir), 'openSeriesOutput 打开精确的系列子目录');
    eq(sm.openSeriesOutput('99'), null, 'openSeriesOutput 拦截越界路径');
    eq(warnsSeries.length, 1, 'openSeriesOutput 对越界路径发出警告提示');
  }

  // 10) v0.20.4 全代码审计修复回归
  {
    const { EventEmitter } = require('events');
    const proxyMod = require('../src/engine/proxy');
    const c18Parse = require('../src/engine/cool18/parse');
    const { Cool18Core, buildMergedName } = require('../src/engine/cool18/core');
    const { renderContent } = require('../src/engine/pixiv/render');
    const { parseInput } = require('../src/engine/pixiv/parseInput');
    const { PixivCore } = require('../src/engine/pixiv/index');
    const { MODES, t2s } = require('../src/engine/zh-convert');
    const { AnalysisWorker } = require('../src/engine/analysis-worker');

    // 10.1 enabled=false 下仍可手动检查与跳转，excludedLanguages 仍拦截，silence 忽略非文稿文档，chapterList 数字编号检索
    const manualStatusBar = { text: '', tooltip: '', show() {}, hide() {} };
    let manualEnabled = false;
    let manualExcluded = [];
    const manualDoc = {
      uri: { scheme: 'file', toString: () => 'file:///manual.txt' },
      version: 1, lineCount: 1, isClosed: false, languageId: 'plaintext',
      lineAt: () => ({ text: '  缩进行' }),
    };
    const manualSettingDoc = {
      uri: { scheme: 'vscode-userdata', toString: () => 'vscode-userdata:/settings.json' },
      version: 1, lineCount: 1, isClosed: false, languageId: 'jsonc',
      lineAt: () => ({ text: '{}' }),
    };
    const manualDiags = new Map();
    const manualVs = {
      Diagnostic: class { constructor(range, message, severity) { this.range = range; this.message = message; this.severity = severity; } },
      DiagnosticSeverity: { Warning: 1 },
      Range: class { constructor(a, b, c, d) { this.start = { line: a, character: b }; this.end = { line: c, character: d }; } },
      Position: class { constructor(line, character) { this.line = line; this.character = character; } },
      Selection: class { constructor(anchor, active) { this.anchor = anchor; this.active = active; this.start = anchor; this.end = active; } },
      TextEditorRevealType: { InCenterIfOutsideViewport: 2 },
      StatusBarAlignment: { Right: 1 },
      window: {
        activeTextEditor: { document: manualDoc, selection: { active: { line: 0, character: 0 } } },
        createStatusBarItem: () => manualStatusBar,
        setStatusBarMessage() {},
        showInformationMessage() {},
      },
      languages: {
        createDiagnosticCollection: () => ({
          get: (u) => manualDiags.get(u.toString()),
          set: (u, v) => manualDiags.set(u.toString(), v),
          delete: (u) => manualDiags.delete(u.toString()),
          clear: () => manualDiags.clear(),
          dispose() {},
        }),
      },
      workspace: {
        getConfiguration: () => ({
          get: (k, d) => k === 'enabled' ? manualEnabled : k === 'excludedLanguages' ? manualExcluded : d,
        }),
      },
    };
    const { Checker: ManualChecker } = load('src/service/checker.js', { vscode: manualVs });
    const mck = new ManualChecker({ subscriptions: [] });
    mck.silence(manualSettingDoc);
    eq(mck.silenced.has(manualSettingDoc.uri.toString()), false, 'silence 忽略 vscode-userdata 非文稿虚拟文档');
    mck.refreshStatusBar();
    eq(manualStatusBar.text, '贴左:关', 'enabled=false 且未手动扫描时状态栏显示 贴左:关');
    const manRes = mck.manualScan(manualDoc);
    eq(manRes.ws, [0], 'enabled=false 时 manualScan 正常扫出行首空白');
    eq(manualStatusBar.text, '贴左:1', 'enabled=false 手动扫描后状态栏刷新问题计数');

    const navJumped = [];
    const navQuickPicks = [];
    const navCmds2 = {};
    const manEditor = {
      document: manualDoc,
      selection: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 }, active: { line: 0, character: 0 } },
      revealRange() {},
    };
    const navEditorMod = load('src/core/editor.js', {
      vscode: {
        Position: manualVs.Position,
        Range: manualVs.Range,
        Selection: manualVs.Selection,
        TextEditorRevealType: manualVs.TextEditorRevealType,
        window: { setStatusBarMessage(m) { navJumped.push(m); }, showInformationMessage(m) { navJumped.push(m); } },
      },
    });
    load('src/commands/navigation.js', {
      vscode: {
        Position: manualVs.Position, Range: manualVs.Range, Selection: manualVs.Selection, TextEditorRevealType: manualVs.TextEditorRevealType,
        window: {
          setStatusBarMessage(m) { navJumped.push(m); },
          showInformationMessage(m) { navJumped.push(m); },
          showQuickPick(items, opts) { navQuickPicks.push({ items, opts }); return Promise.resolve(items[0]); },
        },
      },
      '../core/editor': navEditorMod,
    }).registerNavigationCommands({
      reg: (n, f) => { navCmds2[n] = f; },
      panel: {
        editor: () => manEditor,
        chapterEntries: async () => [{ line: 0, title: '第一百零五章 归来', kind: 'chapter' }],
        jump: (ln, opts) => navJumped.push({ ln, opts }),
      },
      checker: mck,
    });
    await navCmds2.nextProblem();
    eq(manEditor.selection.end.character, 2, 'enabled=false 时 Alt+F8 跳转命令可正常工作');
    await navCmds2.chapterList();
    eq(navQuickPicks[0].opts.matchOnDescription, true, 'chapterList 开启 description 匹配以支持数字查汉字章节');
    eq(navQuickPicks[0].items[0].description.includes('#105'), true, 'chapterList description 附带解析章号');
    eq(navJumped.pop(), { ln: 0, opts: { preserveFocus: false } }, 'chapterList 选中后跳转并聚焦文档');
    manualExcluded = ['plaintext'];
    eq(mck.canCheck(manualDoc), false, 'excludedLanguages 仍阻止检查');

    // 10.2 繁体章节单位/数字、chapterNumber 防副标题污染、chapterGaps 开头/跨卷警告与后台 worker
    eq(chapters.chapterEntries(['第一話 相遇', '第12節 再會', '第兩百章 終局']).map(e => e.line), [0, 1, 2], '内置章节识别支持繁体 話/節 与 兩');
    eq(chapters.unifyChapterNumbers(['第12話 相遇', '第3節 啟程']).lines, ['第十二話 相遇', '第三節 啟程'], 'unifyChapterNumbers 转换繁体章节单位');
    eq(transforms.scanLines(['第一話 相遇', '第12節 啟程']).mid, [], 'scanLines 豁免繁体章节标题分隔空格');
    eq(chapters.chapterNumber('序章 他在第三节车厢醒来'), null, 'chapterNumber 不被序章副标题数字误导');
    eq(chapters.chapterNumber('第一卷 番外 第1章 相遇'), null, 'chapterNumber 不被卷内番外副标题数字误导');
    const warnGaps = chapters.chapterGaps(['第一卷 开篇', '第三章 起', '第二卷 续', '第六章 跳']);
    eq(warnGaps.warnings.length, 2, 'chapterGaps 检出首章未从第1章起与跨卷衔接缺章');
    eq(warnGaps.warningIssues.length, 2, 'chapterGaps 生成可跳转警告项');
    const gapWorker = new AnalysisWorker();
    try {
      const wgRes = await gapWorker.run('chapterGaps', { text: '第一章\n第三章' });
      eq(wgRes.totalMissing, 1, 'AnalysisWorker 支持后台 chapterGaps');
    } finally {
      gapWorker.dispose();
    }

    // 10.3 zh-convert 新增链条词与 strict 模式纯繁一繁多简分流
    eq(t2s('供應鍊與食物鍊還有證據鍊都鍊斷了'), '供应链与食物链还有证据链都链断了', 'smart 模式准确转换现代链条词');
    eq(t2s('項鍊、計畫與修鍊，看著大乾王朝', { mode: MODES.STRICT }), '项链、计划与修炼，看著大乾王朝', 'strict 模式修正 鍊/畫 错字且不动歧义字');

    // 10.4 大小写重命名第二步失败自动回滚不留孤儿文件
    const renDir = folder('case-rename-rollback');
    const renOld = path.join(renDir, 'story.txt');
    fs.writeFileSync(renOld, '正文');
    let renStep = 0;
    const renErrors = [];
    const renCmds = {};
    load('src/commands/files.js', {
      vscode: {
        Uri: { file: (p) => ({ fsPath: p, toString: () => p }) },
        window: {
          showInputBox: async () => 'Story.txt',
          showErrorMessage: (m) => renErrors.push(m),
        },
        workspace: {
          fs: {
            rename: async (src, dst) => {
              renStep++;
              if (renStep === 1) throw new Error('EEXIST');
              if (renStep === 2) { fs.renameSync(src.fsPath, dst.fsPath); return; }
              if (renStep === 3) throw new Error('模拟第二步失败');
              if (renStep === 4) { fs.renameSync(src.fsPath, dst.fsPath); return; }
            },
          },
        },
      },
      '../core/editor': { noDoc() {} },
    }).registerFileCommands({
      reg: (n, f) => { renCmds[n] = f; },
      panel: { editor: () => ({ viewColumn: 1, document: { uri: { scheme: 'file', fsPath: renOld, toString: () => renOld }, isDirty: false } }), scheduleUpdate() {} },
      checker: {},
    });
    await renCmds.renameFile();
    eq(fs.existsSync(renOld), true, '大小写重命名第二步失败自动回滚保留原文件');
    eq(fs.readdirSync(renDir), ['story.txt'], '大小写重命名失败回滚后无残留临时文件');
    eq(renErrors.length, 1, '大小写重命名失败向用户提示错误');

    // 10.5 Pixiv parseInput / render / 繁体章节前缀 / 插章重排 / checkUpdates 缺失自愈
    eq(parseInput('https://www.pixiv.net/novel/111\nhttps://www.pixiv.net/novel/series/222\nhttps://www.pixiv.net/member.php?id=333\n444\n555'),
      [
        { type: 'novel', id: '111' },
        { type: 'series', id: '222' },
        { type: 'user', id: '333' },
        { type: 'novel', id: '444' },
        { type: 'novel', id: '555' },
      ], 'parseInput 保留混合链接顺序、支持 member.php 与多行裸数字');
    eq(renderContent('[[jumpuri:官网 > https://example.com]] [[rb:漢字 > かんじ]] [chapter:第一話 [前編]]').text,
      '官网（https://example.com） 漢字 第一話 [前編]', 'render 支持双方括号 jumpuri、修剪注音空格与含内括号 chapter');

    const pxReRoot = folder('pixiv-reorder');
    const pxCore = new PixivCore({ outputRoot: pxReRoot, saveUrlNote: false });
    let chOrderSwap = false;
    pxCore.api = {
      async seriesAll() {
        return {
          meta: { id: '88', title: '测试重排', userId: '7', userName: '作者七', publishedContentCount: chOrderSwap ? 3 : 2 },
          chapters: chOrderSwap
            ? [{ id: '1', order: 1 }, { id: '3', order: 2 }, { id: '2', order: 3 }]
            : [{ id: '1', order: 1 }, { id: '2', order: 2 }],
        };
      },
      async novel(id) {
        const map = {
          '1': { id: '1', title: '第一話 相遇', userId: '7', userName: '作者七', content: '正文一', tags: [], createDate: '', uploadDate: '', wordCount: 3, xRestrict: 0, seriesNav: null },
          '2': { id: '2', title: '后续发展', userId: '7', userName: '作者七', content: '正文二', tags: [], createDate: '', uploadDate: '', wordCount: 3, xRestrict: 0, seriesNav: null },
          '3': { id: '3', title: '插章', userId: '7', userName: '作者七', content: '正文三', tags: [], createDate: '', uploadDate: '', wordCount: 3, xRestrict: 0, seriesNav: null },
        };
        return map[id];
      },
      async seriesMeta() { return { id: '88', title: '测试重排', userId: '7', userName: '作者七', publishedContentCount: 3 }; },
    };
    await pxCore.downloadSeries('88');
    const ch1File = pxCore.writer.safePath(pxCore.writer.manifest.series['88'].files[0].file);
    eq(fs.readFileSync(ch1File, 'utf8').split(/\r?\n/)[0], '第一話 相遇', 'Pixiv 繁体 第一話 不再重复加 第1话 前缀');
    chOrderSwap = true;
    const reRes = await pxCore.downloadSeries('88');
    eq([reRes.saved, reRes.skipped], [1, 2], '插章改序只新抓插章而不重抓旧章');
    const movedFile2 = pxCore.writer.chapterPath('作者七', '7', '测试重排', 3, '后续发展', '88');
    eq(fs.existsSync(movedFile2), true, '旧章已按新序号无损重排到新文件名');
    eq(fs.readFileSync(movedFile2, 'utf8').split(/\r?\n/)[0], '第3话 后续发展', '重排章节同步更新首行话数');
    fs.unlinkSync(movedFile2);
    const healUpd = await pxCore.checkUpdates();
    eq(healUpd.updates.length, 1, 'checkUpdates 检测到本地缺失文件后触发自愈补齐');
    eq(fs.existsSync(movedFile2), true, 'checkUpdates 自愈补回被删章节文件');

    // 10.6 cool18 bodyToText 保留半角缩进与元信息行、buildMergedName、符号链接隔离、proxy 内嵌私网拦截
    eq(c18Parse.bodyToText('作者：甲  日期：2026\n　　正文。'), '作者：甲  日期：2026\n　　正文。', 'cool18 元信息行双半角空格不被误拆行');
    eq(c18Parse.bodyToText('    第一段第一行\n第一段第二行。\n    第二段第一行'), '    第一段第一行\n第一段第二行。\n    第二段第一行', 'cool18 无全角缩进帖保留段首半角缩进');
    eq(buildMergedName([{ key: [0, 1, 0, 1, 5], t: { title: '【完】【测试长书名】第01-05章完', author: '甲' }, url: '' }]),
      '测试长书名【完】作者：甲.txt', 'buildMergedName 忽略【完】状态标签并保留书名');
    eq(proxyMod.isPrivateOrLocalHost('printer.local'), true, 'isPrivateOrLocalHost 拦截 .local 主机');
    eq(proxyMod.isPrivateOrLocalHost('[64:ff9b::127.0.0.1]'), true, 'isPrivateOrLocalHost 拦截 NAT64 内嵌私网');
    eq(proxyMod.isPrivateOrLocalHost('[2002:0a00:0001::1]'), true, 'isPrivateOrLocalHost 拦截 6to4 内嵌私网');

    const symRoot = folder('c18-symlink-guard');
    const symOutside = folder('c18-outside');
    const symLink = path.join(symRoot, '书名');
    let symlinkCreated = false;
    try {
      fs.symlinkSync(symOutside, symLink, process.platform === 'win32' ? 'junction' : 'dir');
      symlinkCreated = true;
    } catch (_) { /* 权限受限时跳过 symlink 物理创建 */ }
    if (symlinkCreated) {
      const guardCore = new Cool18Core({
        outputRoot: symRoot,
        fetchPage: async () => '<h1 class="main-title">书名</h1><pre>　　正文。</pre>',
        delayMs: 0,
      });
      await assert.rejects(guardCore.scrape(['https://www.cool18.com/bbs4/index.php?app=forum&act=threadview&tid=1']), /符号链接|目录联接/);
      pass++;
    }

    // 10.7 panel postScrapeState 防乱序覆盖、jump 折叠光标、showHistory 本地时区格式化
    const { PanelManager: SeqPanel } = load('src/ui/panel.js', { vscode: {
      window: { createStatusBarItem: () => ({ show() {}, hide() {} }), showTextDocument: async (_d, opts) => ({
        document: { isClosed: false, lineCount: 1, lineAt: () => ({ firstNonWhitespaceCharacterIndex: 2 }) },
        revealRange() {},
        set selection(v) { seqSels.push({ v, opts }); },
      }) },
      workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
      Position: manualVs.Position, Range: manualVs.Range, Selection: manualVs.Selection, TextEditorRevealType: manualVs.TextEditorRevealType,
      StatusBarAlignment: { Right: 1 },
    } });
    const seqSels = [];
    const seqMsgs = [];
    let res1, res2;
    const seqScrape = {
      busy: false, taskText: '', snapshot: () => ({ busy: false, taskText: '' }),
      pixivCookie: (() => { let call = 0; return () => ++call === 1 ? new Promise(r => { res1 = r; }) : new Promise(r => { res2 = r; }); })(),
    };
    const sp = new SeqPanel({ subscriptions: [] }, { canCheck: () => false, appliesTo: () => false }, seqScrape);
    sp.panel = { webview: { postMessage: (m) => seqMsgs.push(m) } };
    sp.postScrapeState();
    sp.postScrapeState();
    res2('second_cookie_token');
    await Promise.resolve();
    res1('');
    await Promise.resolve();
    eq(seqMsgs.length, 1, 'postScrapeState 丢弃过期异步响应');
    eq(seqMsgs[0].state.cookieSet, true, 'postScrapeState 保留最新异步 Cookie 状态');
    sp.lastEditor = { document: { isClosed: false, lineCount: 1 }, viewColumn: 1 };
    sp.jump(0);
    await Promise.resolve();
    eq([seqSels[0].v.anchor.character, seqSels[0].v.active.character], [2, 2], 'panel.jump 光标折叠至首个非空白字符不反白选区');

    const histPicked = [];
    const histCmds2 = {};
    load('src/commands/scrape.js', {
      vscode: {
        window: {
          showQuickPick: async (items) => { histPicked.push(...items); return undefined; },
          showInformationMessage() {},
        },
      },
      '../service/scrape': { parseCool18Entries: () => [], isCool18ish: () => false, parsePixivInput: parseInput },
    }).registerScrapeCommands({
      reg: (n, f) => { histCmds2[n] = f; },
      panel: {},
      scrape: { getHistory: () => [{ date: '2026-01-01T00:00:00.000Z', label: '本地时间测试', kind: 'pixiv', outDir: 'x' }] },
    });
    await histCmds2.showHistory();
    const dLocal = new Date('2026-01-01T00:00:00.000Z');
    const pad2 = (n) => String(n).padStart(2, '0');
    const expectedStamp = dLocal.getFullYear() + '-' + pad2(dLocal.getMonth() + 1) + '-' + pad2(dLocal.getDate()) + ' ' +
      pad2(dLocal.getHours()) + ':' + pad2(dLocal.getMinutes());
    eq(histPicked[0].label.startsWith(expectedStamp), true, 'showHistory 按本地时区格式化历史时间戳');
  }

  // 11) v0.20.5 全代码审计修复与协议校验回归
  {
    const { EventEmitter } = require('events');
    const proxyMod = require('../src/engine/proxy');
    const { Fetcher, extractCookie } = require('../src/engine/pixiv/fetcher');
    const { Cool18Core, buildMergedName } = require('../src/engine/cool18/core');
    const { fetchPage } = require('../src/engine/cool18/fetcher');
    const { parseInput } = require('../src/engine/pixiv/parseInput');
    const { decodeToUtf8 } = require('../src/engine/encoding');
    const { BatchProcessor } = require('../src/service/batch');
    const { AnalysisWorker } = require('../src/engine/analysis-worker');

    // 11.1 CC BY-NC 4.0 协议校验
    const licenseTxt = fs.readFileSync(path.join(__dirname, '..', 'LICENSE'), 'utf8');
    const pkgJson = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
    eq(licenseTxt.includes('Attribution-NonCommercial 4.0 International'), true, 'LICENSE 包含官方 CC BY-NC 4.0 全文');
    eq(pkgJson.license, 'CC-BY-NC-4.0', 'package.json license 字段为 CC-BY-NC-4.0');

    // 11.2 editor.js leadingWhitespaceLength / applyLines 空变更跳过 / navigation.js 章节跳过全角缩进与关闭分项提示
    const edStubs = [];
    let applyEditCalls = 0;
    const editorMod = load('src/core/editor.js', {
      vscode: {
        EndOfLine: { CRLF: 2, LF: 1 },
        Position: class { constructor(l, c) { this.line = l; this.character = c; } },
        Range: class { constructor(a, b, c, d) { this.start = typeof a === 'object' ? a : { line: a, character: b }; this.end = typeof c === 'object' ? c : { line: c, character: d }; } },
        Selection: class { constructor(a, b) { this.anchor = a; this.active = b; } },
        TextEditorRevealType: { InCenterIfOutsideViewport: 2 },
        WorkspaceEdit: class { replace() {} },
        workspace: { applyEdit: async () => { applyEditCalls++; return true; } },
        window: {
          setStatusBarMessage(m) { edStubs.push(m); },
          showInformationMessage(m) { edStubs.push(m); },
          showErrorMessage(m) { edStubs.push(m); },
        },
      },
    });
    eq(editorMod.leadingWhitespaceLength({ text: '\uFEFF　　第一章', firstNonWhitespaceCharacterIndex: 0 }), 3, 'leadingWhitespaceLength 识别 BOM 与全角空格');
    eq(editorMod.leadingWhitespaceLength({ firstNonWhitespaceCharacterIndex: 2 }), 2, 'leadingWhitespaceLength 兼容无 text 的测试桩');
    const same200 = Array.from({ length: 205 }, (_, idx) => '第' + (idx + 1) + '行');
    const noopEditor = {
      document: {
        uri: { toString: () => 'file:///noop.txt' },
        eol: 1,
        lineCount: same200.length,
        lineAt: (i) => ({ text: same200[i] }),
      },
    };
    const noopOk = await editorMod.applyLines(noopEditor, same200, '无改动测试');
    eq([noopOk, applyEditCalls], [true, 0], 'applyLines 对大文档零变更时不触发多余 WorkspaceEdit');

    const navMsgs = [];
    const navCmds = {};
    const chapDoc = {
      uri: { scheme: 'file', toString: () => 'file:///chap.txt' },
      isClosed: false,
      languageId: 'plaintext',
      lineCount: 2,
      lineAt: (idx) => ({ text: idx === 0 ? '　　第一章 开端' : '　　第二章 续篇', firstNonWhitespaceCharacterIndex: 0 }),
    };
    const chapEd = { document: chapDoc, selection: { active: { line: 0, character: 0 } }, revealRange() {} };
    let navShortOn = false;
    let navQuoteOn = false;
    const navVs = {
      Position: class { constructor(l, c) { this.line = l; this.character = c; } },
      Range: class { constructor(a, b) { this.start = a; this.end = b; } },
      Selection: class { constructor(a, b) { this.anchor = a; this.active = b; } },
      TextEditorRevealType: { InCenterIfOutsideViewport: 2 },
      workspace: {
        getConfiguration: () => ({
          get: (k, d) => k === 'shortLineCheck' ? navShortOn : k === 'quotePairCheck' ? navQuoteOn : d,
        }),
      },
      window: {
        setStatusBarMessage(m) { navMsgs.push(m); },
        showInformationMessage(m) { navMsgs.push(m); },
      },
    };
    load('src/commands/navigation.js', {
      vscode: navVs,
      '../core/editor': editorMod,
    }).registerNavigationCommands({
      reg: (n, f) => { navCmds[n] = f; },
      panel: {
        editor: () => chapEd,
        chapterEntries: async () => [{ line: 0, title: '第一章 开端', kind: 'chapter' }, { line: 1, title: '第二章 续篇', kind: 'chapter' }],
      },
      checker: {
        canCheck: () => true,
        manualScan: async () => ({ ws: [], mid: [], midCount: 0, short: [], quote: [], ranges: { blank: [], short: [], quote: [] } }),
      },
    });
    await navCmds.nextChapter();
    eq([chapEd.selection.active.line, chapEd.selection.active.character], [1, 2], 'nextChapter 光标落在首个非空白字符（跳过全角缩进）');
    navMsgs.length = 0;
    await navCmds.nextShort();
    eq(navMsgs.pop().includes('已在设置中关闭'), true, 'shortLineCheck=false 时 nextShort 提示已关闭而非误报 ✓');
    await navCmds.nextQuote();
    eq(navMsgs.pop().includes('已在设置中关闭'), true, 'quotePairCheck=false 时 nextQuote 提示已关闭而非误报 ✓');
    await navCmds.check();
    eq(navMsgs.pop().includes('标点短行已关闭、引号配对已关闭'), true, 'check 全文 0 问题提示准确说明已关闭分项');

    // 11.3 Checker: enabled=false 不入 silenced、restoreState 不迁移 pending、旧版本异步拒绝不污染 failedUris
    let ckEnabled = false;
    const ckDiags = new Map();
    const ckBar = { text: '', tooltip: '', show() {}, hide() {} };
    const ckVs = {
      Diagnostic: class { constructor(r, m, s) { this.range = r; this.message = m; this.severity = s; } },
      DiagnosticSeverity: { Warning: 1 },
      Range: class { constructor(a, b, c, d) { this.start = { line: a, character: b }; this.end = { line: c, character: d }; } },
      StatusBarAlignment: { Right: 1 },
      window: { activeTextEditor: null, createStatusBarItem: () => ckBar, setStatusBarMessage() {} },
      languages: {
        createDiagnosticCollection: () => ({
          get: (u) => ckDiags.get(u.toString()),
          set: (u, v) => ckDiags.set(u.toString(), v),
          delete: (u) => ckDiags.delete(u.toString()),
          clear: () => ckDiags.clear(),
          dispose() {},
        }),
      },
      workspace: { getConfiguration: () => ({ get: (k, d) => k === 'enabled' ? ckEnabled : d }) },
    };
    const { Checker: Ck11 } = load('src/service/checker.js', { vscode: ckVs });
    const ck11 = new Ck11({ subscriptions: [] });
    const ckDoc = { uri: { scheme: 'file', toString: () => 'file:///s.txt' }, version: 1, lineCount: 1, languageId: 'plaintext', isClosed: false, lineAt: () => ({ text: '　　正文' }) };
    ck11.silence(ckDoc);
    eq(ck11.silenced.has(ckDoc.uri.toString()), false, 'enabled=false 时 silence 不加入 silenced 集合');
    ckEnabled = true;
    let rejOld;
    ck11.analysis = { run: () => new Promise((_r, rej) => { rejOld = rej; }), dispose() {} };
    const bigFailDoc = {
      uri: { scheme: 'file', toString: () => 'file:///bigfail.txt' },
      version: 1, lineCount: 9000, languageId: 'plaintext', isClosed: false,
      lineAt: () => ({ text: '正文' }),
    };
    const pFail = ck11.fullScan(bigFailDoc);
    bigFailDoc.version = 2;
    rejOld(new Error('旧版本任务超时'));
    await assert.rejects(pFail, /旧版本任务超时/); pass++;
    eq(ck11.failedUris.has(bigFailDoc.uri.toString()), false, '旧版本后台扫描失败不污染新版本 failedUris');
    ck11.pendingUris.add('file:///old.txt');
    const snap11 = ck11.snapshotState({ toString: () => 'file:///old.txt' });
    ck11.restoreState({ toString: () => 'file:///old.txt' }, { toString: () => 'file:///new.txt' }, snap11);
    eq(ck11.pendingUris.has('file:///new.txt'), false, 'restoreState 不将瞬时 pending 状态迁移到新 URI');
    ck11.reset();

    // 11.4 files.js 大小写重命名相同 URI 不误关新标签 + panel.js 清理定时器与下发关闭/失败/扫描状态
    const closedTabs = [];
    const sameUriDir = folder('same-uri-rename');
    const sameUriFile = path.join(sameUriDir, 'case.txt');
    fs.writeFileSync(sameUriFile, '正文');
    const sameUriDoc = { uri: { scheme: 'file', fsPath: sameUriFile, toString: () => 'file:///same-uri/case.txt' }, isDirty: false };
    const sameUriCmds = {};
    load('src/commands/files.js', {
      vscode: {
        Uri: { file: (p) => ({ fsPath: p, toString: () => 'file:///same-uri/case.txt' }) },
        window: {
          showInputBox: async () => 'Case.txt',
          showInformationMessage() {},
          showTextDocument: async (d) => ({ document: d, viewColumn: 1 }),
          tabGroups: {
            all: [{ tabs: [{ input: { uri: { toString: () => 'file:///same-uri/case.txt' } }, isDirty: false }] }],
            close: async (tab) => { closedTabs.push(tab); },
          },
        },
        workspace: {
          fs: { rename: async () => {} },
          openTextDocument: async () => ({ uri: { toString: () => 'file:///same-uri/case.txt' } }),
        },
      },
      '../core/editor': { noDoc() {} },
    }).registerFileCommands({
      reg: (n, f) => { sameUriCmds[n] = f; },
      panel: { editor: () => ({ document: sameUriDoc, viewColumn: 1 }), scheduleUpdate() {} },
      checker: {},
    });
    await sameUriCmds.renameFile();
    eq(closedTabs.length, 0, 'files.js 大小写重命名复用同一规范化 URI 时不误关新标签');

    const panelMsgs = [];
    const panelEd = {
      selection: { active: { line: 0 } },
      document: {
        uri: { scheme: 'file', toString: () => 'file:///p11.txt' },
        version: 1, lineCount: 1, lineAt: () => ({ text: '第一章' }),
        fileName: 'p11.txt', isDirty: false, isClosed: false,
      },
    };
    const { PanelManager: Pm11 } = load('src/ui/panel.js', {
      vscode: {
        window: {
          activeTextEditor: panelEd,
          createStatusBarItem: () => ({ show() {}, hide() {} }),
          createWebviewPanel: () => ({ webview: { html: '', postMessage() {}, onDidReceiveMessage() {} }, onDidDispose(fn) { this._onDispose = fn; }, reveal() {}, dispose() {} }),
        },
        workspace: { getConfiguration: () => ({ get: (k, d) => k === 'shortLineCheck' ? false : d }) },
        StatusBarAlignment: { Right: 1 },
      },
    });
    const pm11 = new Pm11({ subscriptions: [] }, {
      canCheck: () => true,
      appliesTo: () => true,
      counts: () => ({ ws: 0, mid: 0, short: 0, quote: 0, silenced: false, pending: true, failed: false }),
    }, { onTask: null, onStateChange: null });
    pm11.panel = { webview: { postMessage: (m) => panelMsgs.push(m) } };
    await pm11.update();
    const upd11 = panelMsgs.find((m) => m.type === 'update');
    eq([upd11.shortEnabled, upd11.quoteEnabled, upd11.pending, upd11.failed], [false, true, true, false], 'panel.update 下发分项开关与 pending/failed 状态');

    // 11.5 transforms.js: James’ 所有格、番外一分隔空格、行尾全角空格、汉字间 NBSP、冒号分段、indentString=""
    eq(transforms.quoteIssues('James’ book and teachers’ room'), [], 'quoteIssues 豁免 s 结尾英文所有格撇号');
    eq(transforms.quoteIssues('‘Yes’ and ’orphan').length > 0, true, 'quoteIssues 仍检出非所有格孤立单引号');
    eq(transforms.scanLines(['番外一 归来', '序章2 觉醒']).mid, [], 'scanLines 豁免带编号序章/番外分隔空格');
    eq(transforms.scanLines(['行尾全角　', '你\u00A0好']).mid.length, 2, 'scanLines 检出行尾全角空格与汉字间 NBSP');
    eq(transforms.mergeLines(['　　他说：', '　　“你好。”'], { smartParagraphs: true }).paragraphs, 2, 'mergeLines 冒号后接缩进正确分段');
    eq(transforms.indentLines(['甲', '乙'], { indentString: '' }), { lines: ['甲', '乙'], added: 0, skipped: 2, normalized: 0 }, 'indentLines 空缩进前缀计入 skipped 不虚报 added');

    // 11.6 chapters.js: 括号前缀加空格、冒/括号正文中位误报过滤、卷+分部括号归类、第0章与第零章一致
    const strictRe = chapters.buildChapterRegex();
    eq(strictRe.test('【第一章】 风起'), true, '严格章节正则支持【第一章】后接空格标题');
    eq(strictRe.test('（第一卷） 序幕'), true, '严格章节正则支持（第一卷）后接空格标题');
    eq(chapters.chapterEntries(['【第二节】课开始了大家都很安静']).length, 0, 'looseChapterTail 过滤带括号【第二节】课开始了正文');
    eq(chapters.chapterEntries(['第一卷（上） 第一章 开端'])[0].kind, 'chapter', '同行 卷（上）+ 章 归类为 chapter');
    eq(chapters.chapterNumber('第0章 序幕'), null, 'chapterNumber 对 第0章 返回 null 与 第零章 一致');

    // 11.7 zh-convert.js: U+FAB7 兼容区覆字、衣物/自然干燥词组
    eq(t2s('反\uFAB7無常'), '反复无常', 'zh-convert 兼容区 U+FAB7 正确进入 覆→复 语境分支');
    eq(t2s('衣服乾了嗎？頭髮乾了，眼淚乾了'), '衣服干了吗？头发干了，眼泪干了', 'zh-convert 精准转换衣服/头发/眼泪干燥词槽');
    eq(t2s('衣服没干，地面很干爽'), '衣服没干，地面很干爽', 'zh-convert 简体干燥表达保持零误伤');

    // 11.8 encoding / batch / AnalysisWorker
    const truncBuf = Buffer.concat([Buffer.from('测试文本测试文本'), Buffer.from([0xB0])]);
    eq(decodeToUtf8(truncBuf).text.includes('\uFFFD'), true, 'scoreDoubleByte 非截断样本末尾半个坏字节不遗漏 U+FFFD');
    const badBatchDir = folder('batch-needs-review');
    fs.writeFileSync(path.join(badBatchDir, 'broken.txt'), Buffer.concat([Buffer.from('测试正文'), Buffer.from([0xB0])]));
    const badBatchRes = await new BatchProcessor().processFolder(badBatchDir, { backup: false });
    eq([badBatchRes.needsReview.length, badBatchRes.changed, badBatchRes.unchanged], [1, 0, 0], 'BatchProcessor needsReview 文件不重复计入 unchanged');
    const aw11 = new AnalysisWorker();
    try {
      const bOut = await aw11.run('batch', { text: '　　第一行\n续行。', options: { indentString: '　　' } });
      eq(bOut.indented.lines, ['　　第一行续行。'], 'AnalysisWorker batch 任务正常完成');
    } finally {
      aw11.dispose();
    }

    // 11.9 proxy.js / cool18 / pixiv 修复回归
    eq(proxyMod.isPrivateOrLocalHost('localhost.'), true, 'isPrivateOrLocalHost 拦截带尾随点 localhost.');
    eq(proxyMod.isPrivateOrLocalHost('printer.local.'), true, 'isPrivateOrLocalHost 拦截带尾随点 .local.');
    eq(proxyMod.isPrivateOrLocalHost('ff02::1'), true, 'isPrivateOrLocalHost 拦截 IPv6 组播地址');
    eq(proxyMod.isPrivateOrLocalHost('fec0::1'), true, 'isPrivateOrLocalHost 拦截 IPv6 废弃站点本地地址');

    let c18Http404Calls = 0;
    const origHttpsReq = require('https').request;
    require('https').request = (_opts, cb) => {
      c18Http404Calls++;
      const req = new EventEmitter();
      req.destroy = (err) => req.emit('error', err);
      req.end = () => queueMicrotask(() => {
        const res = new EventEmitter();
        res.statusCode = 404;
        res.headers = {};
        res.resume = () => {};
        cb(res);
      });
      return req;
    };
    try {
      await assert.rejects(fetchPage('https://www.cool18.com/bbs4/index.php?tid=404', { retries: 4 }), /HTTP 404/); pass++;
      eq(c18Http404Calls, 1, 'cool18 fetcher 遇到 HTTP 404 直接失败不重试');
    } finally {
      require('https').request = origHttpsReq;
    }

    eq(buildMergedName([
      { key: [1, 0, 0, 1, 0], t: { title: '第一卷 楔子', author: '甲' }, url: '' },
      { key: [1, 1, 0, 2, 1], t: { title: '【测试书名】第一章 作者：乙', author: '甲' }, url: '' },
    ]), '测试书名【1-1】作者：乙.txt', 'buildMergedName 顺查其余帖显式书名与作者');

    const volOrderDir = folder('c18-vol-prologue');
    const volOrderCore = new Cool18Core({
      outputRoot: volOrderDir,
      fetchPage: async (u) => u.includes('tid=1')
        ? '<h1 class="main-title">第一卷 第一章</h1><pre>　　第一章。<a href="index.php?tid=2">楔子</a></pre>'
        : '<h1 class="main-title">第一卷 楔子</h1><pre>　　楔子。</pre>',
      delayMs: 0,
      log: () => {},
    });
    const volOrderRes = await volOrderCore.scrape([pageUrl(1)], { deep: true });
    eq(volOrderRes.files[0].includes('楔子'), true, 'cool18 仅含卷号无章号帖排在对应卷首');

    const spaceProxyFetcher = new Fetcher({ proxy: '   ', maxRetries: 0 });
    eq([spaceProxyFetcher.proxy, spaceProxyFetcher._useProxy], ['', false], 'Pixiv Fetcher 全空格 proxy 规范化为空字符串不崩溃');
    eq(extractCookie('MY_PHPSESSID=fake; PHPSESSID=real123'), 'PHPSESSID=real123', 'extractCookie 按键名边界匹配 PHPSESSID');
    eq(parseInput('https://example.com/myusers/999\nhttps://www.pixiv.net/NOVEL/SERIES/888'), [{ type: 'series', id: '888' }], 'parseInput 拒绝 myusers/999 并兼容大写路径');

    const pxStableRoot = folder('pixiv-stable-dir');
    const pxStable = new PixivCore({ outputRoot: pxStableRoot, saveUrlNote: false, saveMeta: true });
    let renameSeriesPhase = false;
    let swapConflictPhase = false;
    pxStable.api = {
      async seriesAll() {
        return {
          meta: {
            id: '501',
            title: renameSeriesPhase ? '改名后的系列' : '原始系列名',
            userId: '10',
            userName: renameSeriesPhase ? '作者新名' : '作者旧名',
            publishedContentCount: swapConflictPhase ? 2 : 1,
          },
          chapters: swapConflictPhase ? [{ id: '11', order: 2 }, { id: '12', order: 1 }] : [{ id: '11', order: 1 }],
        };
      },
      async novel(id) {
        return { id, title: '章节' + id, userId: '10', userName: renameSeriesPhase ? '作者新名' : '作者旧名', content: '正文' + id, tags: [], createDate: '', uploadDate: '', wordCount: 4, xRestrict: 0, seriesNav: null };
      },
    };
    await pxStable.downloadSeries('501');
    const origSeriesDir = pxStable.writer.safePath(pxStable.writer.manifest.series['501'].dir);
    renameSeriesPhase = true;
    await pxStable.downloadSeries('501');
    eq(pxStable.writer.safePath(pxStable.writer.manifest.series['501'].dir), origSeriesDir, 'Pixiv 作者或系列改名后仍沿用原目录不分裂');

    swapConflictPhase = true;
    const conflictTarget = pxStable.writer.chapterPathInDir(origSeriesDir, 2, '章节11');
    fs.writeFileSync(conflictTarget, '外部已有文件');
    await pxStable.downloadSeries('501');
    eq(fs.readFileSync(conflictTarget, 'utf8'), '外部已有文件', 'Pixiv 重排前置校验检测到外部冲突时保持零写入不破坏文件');
    fs.unlinkSync(conflictTarget);

    // 正常插章重排同时更新 .meta.json series.order
    await pxStable.downloadSeries('501');
    const reorderedMeta = JSON.parse(fs.readFileSync(pxStable.writer.chapterPathInDir(origSeriesDir, 2, '章节11').replace(/\.txt$/i, '') + '.meta.json', 'utf8'));
    eq(reorderedMeta.series.order, 2, 'Pixiv 章节重排同步更新 .meta.json 中的 series.order');

    pxStable.clearNovel('999');
    pxStable.api.novel = async () => { throw new Error('下载失败'); };
    await assert.rejects(pxStable.downloadNovel('999'), /下载失败/); pass++;
    eq(pxStable.forceNovels.has('999'), true, '网络请求失败时保留 forceNovels 以便重试');
    pxStable.writer.saveText = () => { throw new Error('写盘失败'); };
    pxStable.api.novel = async (id) => ({ id, title: '标题', userId: '1', userName: '作者', content: '正文', tags: [] });
    await assert.rejects(pxStable.downloadNovel('999'), /写盘失败/); pass++;
    eq(pxStable.forceNovels.has('999'), false, '进入写盘阶段后清理 forceNovels 标记避免泄漏');
  }

  // 12) v0.20.6 全代码审查缺陷修复回归
  {
    const zlib = require('zlib');
    const { EventEmitter } = require('events');
    const proxyMod = require('../src/engine/proxy');
    const cool18Parse = require('../src/engine/cool18/parse');
    const { buildMergedName } = require('../src/engine/cool18/core');
    const { Api: PixivApi } = require('../src/engine/pixiv/api');
    const { extractCookie } = require('../src/engine/pixiv/fetcher');
    const { renderContent } = require('../src/engine/pixiv/render');
    const { detectEncoding } = require('../src/engine/encoding');
    const { BatchProcessor } = require('../src/service/batch');

    // 12.1 zh-convert: 行首分化字不受 .includes('') 污染，朝乾夕惕/乾乾翼翼支持行中位置
    eq(t2s('沈默。\n沈默\n沈黙'), '沉默。\n沉默\n沉默', 'zh-convert 行首 沈默/沈黙 正常转换为 沉默');
    eq(t2s('沈思遠來了。'), '沈思远来了。', 'zh-convert 继续保护 沈思遠 三字姓名');
    eq(t2s('著《史記》\n這本書很好'), '著《史记》\n这本书很好', 'zh-convert 行首 著《书名》 保持作者署名 著');
    eq(t2s('他乾乾翼翼，朝乾夕惕'), '他乾乾翼翼，朝乾夕惕', 'zh-convert 行中 乾乾翼翼 与 朝乾夕惕 完整保留');
    eq(t2s('吃乾乾翼翼'), '吃乾乾翼翼', 'zh-convert 非行首 吃乾乾翼翼 保留 乾');

    // 12.2 chapters & transforms: 乱序检测、带分部括号 卷+章 转汉字与分隔空格豁免
    const orderRes = chapters.chapterGaps(['第一章 开始', '第三章 跳了', '第二章 倒了']);
    eq(orderRes.totalOutOfOrder, 1, 'chapterGaps 检出章节编号乱序');
    eq(orderRes.outOfOrderSamples, ['第3章→第2章'], 'chapterGaps 输出乱序示例');
    eq(orderRes.groups[0].outOfOrder.length, 1, 'chapterGaps 分卷组内记录乱序明细');
    eq(orderRes.issues.some((it) => it.kind === 'order' && it.line === 2), true, 'chapterGaps issues 输出可跳转乱序条目');

    const partUnify = chapters.unifyChapterNumbers(['第一卷(上) 第3章 标题', '【第一卷】（下） 第12章 终']);
    eq(partUnify.lines, ['第一卷(上) 第三章 标题', '【第一卷】（下） 第十二章 终'], 'unifyChapterNumbers 支持卷后带分部括号的同行卷+章');

    const spaceScan = transforms.scanLines(['第一卷（上） 第一章 初入江湖', '第一章 标题 内有空格']);
    eq(spaceScan.mid.map((m) => [m.line, m.col]), [[1, 6]], 'scanLines 豁免带分部括号卷+章分隔空格且仍检出标题内部空格');

    // 12.3 encoding & proxy: 含 NUL 合法 UTF-8 不错判 GB18030、IPv4-compatible IPv6 拦截、断连与 maxBytes
    const utf8WithNul = Buffer.from('第一章 开始\n这是一段比较长的中文小说正文内容测试。\0结尾', 'utf8');
    eq(detectEncoding(utf8WithNul), 'utf8', 'detectEncoding 含少量 NUL 的合法 UTF-8 仍识别为 utf8');
    eq(proxyMod.isPrivateOrLocalHost('::127.0.0.1'), true, 'isPrivateOrLocalHost 拦截 ::127.0.0.1');
    eq(proxyMod.isPrivateOrLocalHost('::10.0.0.1'), true, 'isPrivateOrLocalHost 拦截 ::10.0.0.1');
    eq(proxyMod.isPrivateOrLocalHost('::192.168.1.1'), true, 'isPrivateOrLocalHost 拦截 ::192.168.1.1');
    eq(proxyMod.isPrivateOrLocalHost('::8.8.8.8'), false, 'isPrivateOrLocalHost 放行公网 ::8.8.8.8');

    const rawCloseRes = new EventEmitter();
    rawCloseRes.headers = {};
    rawCloseRes.complete = false;
    rawCloseRes.destroy = () => {};
    const rawClosePromise = proxyMod.consumeResponseBuffer(rawCloseRes);
    rawCloseRes.emit('data', Buffer.from('partial'));
    rawCloseRes.emit('close');
    await assert.rejects(rawClosePromise, /响应连接中断/); pass++;

    const gzCloseRes = new EventEmitter();
    gzCloseRes.headers = { 'content-encoding': 'gzip' };
    gzCloseRes.complete = false;
    gzCloseRes.destroy = () => {};
    const gzClosePromise = proxyMod.consumeResponseBuffer(gzCloseRes);
    gzCloseRes.emit('data', zlib.gzipSync(Buffer.from('ok')).subarray(0, 6));
    gzCloseRes.emit('close');
    await assert.rejects(gzClosePromise, /响应连接中断/); pass++;

    const gzOkRes = new EventEmitter();
    gzOkRes.headers = { 'content-encoding': 'gzip' };
    gzOkRes.destroy = () => {};
    const gzOkPromise = proxyMod.consumeResponseBuffer(gzOkRes);
    gzOkRes.emit('data', zlib.gzipSync(Buffer.from('normal-gz')));
    gzOkRes.complete = true;
    gzOkRes.emit('end');
    gzOkRes.emit('close');
    eq((await gzOkPromise).toString('utf8'), 'normal-gz', 'consumeResponseBuffer 压缩流正常结束不被 close 误中断');

    const smallLimitRes = new EventEmitter();
    smallLimitRes.headers = {};
    smallLimitRes.destroy = () => {};
    const smallLimitPromise = proxyMod.consumeResponseBuffer(smallLimitRes, 100);
    smallLimitRes.emit('data', Buffer.alloc(101, 65));
    await assert.rejects(smallLimitPromise, /100 字节/); pass++;

    // 12.4 cool18: 过滤注释与 script 假链接、同帖去重、一行多链接、大写 TID、半单位区间、无【】合并命名
    const noisyHtml = '<h1 class="main-title">测试</h1><pre><!-- <a href="index.php?tid=999999">注释</a> --><script>var s="<a href=index.php?tid=888888>脚本</a>";</script><a href="index.php?TID=123456"></a><a href="index.php?tid=123456">第一章</a><p>　　正文。</p></pre>';
    const parsedThread = cool18Parse.extractThread(noisyHtml);
    eq(parsedThread.links, [{ tid: 123456, text: '第一章' }], 'cool18 extractThread 过滤注释/script 假链并合并去重同帖 tid');
    eq(cool18Parse.parseEntries('https://www.cool18.com/bbs4/index.php?tid=111111 https://www.cool18.com/bbs4/index.php?TID=222222').length, 2, 'cool18 parseEntries 支持同行多链接与大写 TID');
    eq(cool18Parse.isCool18ish('https://www.cool18.com/bbs4/index.php?TID=222222'), true, 'isCool18ish 支持大写 TID=');
    eq(cool18Parse.chapterKey('【书名】第10章-15', 1), [0, 10, 0, 1, 15], 'cool18 chapterKey 支持半单位区间 第10章-15');
    eq(buildMergedName([{ key: [0, 1, 0, 1, 1], t: { title: '风起云涌（完）作者：张三', author: 'up' }, url: '' }]), '风起云涌【完】作者：张三.txt', 'buildMergedName 无【】标题剥除重复（完）');
    eq(buildMergedName([{ key: [0, 1, 0, 1, 70], t: { title: '风起云涌(1-70完)兴趣使然', author: 'up' }, url: '' }]), '风起云涌【完】作者：兴趣使然.txt', 'buildMergedName 无【】标题剥除裸尾作者');
    eq(buildMergedName([
      { key: [0, 1, 0, 1, 1], t: { title: '风起云涌 第1章 作者：张三', author: 'up' }, url: '' },
      { key: [0, 2, 0, 2, 2], t: { title: '风起云涌 第2章 作者：张三', author: 'up' }, url: '' },
    ]), '风起云涌【1-2】作者：张三.txt', 'buildMergedName 无【】多帖合集剥除末尾单章标记');

    // 12.5 Pixiv: seriesAll 遇 order=0 与跨页重叠不提前截断、extractCookie 空值、uploadedimage-page、重排回滚、writeMeta、forceUsers 清理、pixivSetCookie
    const pxApi = new PixivApi({
      async getJson(u) {
        if (u.includes('/ajax/novel/series/700')) return { id: '700', title: '测试系列', userId: '1', userName: '作者', publishedContentCount: 31 };
        if (!u.includes('last_order=')) {
          const arr = Array.from({ length: 29 }, (_, idx) => ({ id: String(100 + idx), series: { contentOrder: 31 - idx } }));
          arr.push({ id: '999', series: { contentOrder: 0 } });
          return { page: { seriesContents: arr } };
        }
        return {
          page: {
            seriesContents: [
              { id: '128', series: { contentOrder: 3 } },
              { id: '129', series: { contentOrder: 2 } },
              { id: '130', series: { contentOrder: 1 } },
            ],
          },
        };
      },
    });
    const seriesAllRes = await pxApi.seriesAll('700');
    eq(seriesAllRes.chapters.length, 32, 'Pixiv seriesAll 遇 order=0 与跨页重叠不提前中止翻页');

    eq(extractCookie('PHPSESSID='), '', 'extractCookie 空值 PHPSESSID= 返回空串');
    eq(extractCookie('a=1; PHPSESSID=; b=2'), '', 'extractCookie 整段内空 PHPSESSID= 返回空串');
    eq(renderContent('前[uploadedimage:12345-1]后'), { text: '前［内嵌插图］后', unknown: [] }, 'renderContent 还原带页码后缀的 uploadedimage');

    const rollbackRoot = folder('px-rollback');
    const rbCore = new PixivCore({ outputRoot: rollbackRoot, saveUrlNote: false, saveMeta: true });
    let rbStep = 0;
    rbCore.api = {
      async seriesAll() {
        return {
          meta: { id: '800', title: '回滚系列', userId: '2', userName: '作者', publishedContentCount: rbStep ? 2 : 1 },
          chapters: rbStep ? [{ id: '1', order: 2 }, { id: '2', order: 1 }] : [{ id: '1', order: 1 }],
        };
      },
      async novel(id) {
        return { id, title: '章' + id, userId: '2', userName: '作者', content: '正文' + id, tags: [], createDate: '', uploadDate: '', wordCount: 3, xRestrict: 0, seriesNav: null };
      },
    };
    await rbCore.downloadSeries('800');
    const rbDir = rbCore.writer.safePath(rbCore.writer.manifest.series['800'].dir);
    const oldTxtPath = rbCore.writer.chapterPathInDir(rbDir, 1, '章1');
    const oldMetaPath = oldTxtPath.replace(/\.txt$/i, '') + '.meta.json';
    const origSaveText = rbCore.writer.saveText.bind(rbCore.writer);
    rbCore.writer.saveText = (file, text, opts) => {
      if (String(file).endsWith('.meta.json') && opts && opts.overwrite) throw new Error('模拟元数据写盘异常');
      return origSaveText(file, text, opts);
    };
    rbStep = 1;
    await rbCore.downloadSeries('800');
    rbCore.writer.saveText = origSaveText;
    eq(fs.existsSync(oldTxtPath), true, 'Pixiv 重排异常时回滚恢复当前章原文件名');
    eq(fs.existsSync(oldMetaPath), true, 'Pixiv 重排异常时回滚恢复当前章原 .meta.json');
    eq(fs.readFileSync(oldTxtPath, 'utf8').split(/\r?\n/)[0], '第1话 章1', 'Pixiv 重排异常时恢复原首行话数');
    eq(fs.readdirSync(rbDir).some((n) => n.includes('.reorder-')), false, 'Pixiv 重排回滚后不留 .reorder-*.tmp 临时文件');
    eq(rbCore.writer.manifest.series['800'].files.find((f) => f.id === '1').order, 1, 'Pixiv 重排回滚恢复 manifest 原 order');

    // downloadSeries 跳过已有章节且 .meta.json 存在时不覆写；.meta.json 缺失时补写
    const skipMetaRoot = folder('px-skip-meta');
    const smCore = new PixivCore({ outputRoot: skipMetaRoot, saveUrlNote: false, saveMeta: true });
    let writeMetaCount = 0;
    const origWriteMeta = smCore.writer.writeMeta.bind(smCore.writer);
    smCore.writer.writeMeta = (...args) => { writeMetaCount++; return origWriteMeta(...args); };
    smCore.api = {
      async seriesAll() { return { meta: { id: '801', title: 'S', userId: '3', userName: 'A', publishedContentCount: 1 }, chapters: [{ id: '51', order: 1 }] }; },
      async novel() { return { id: '51', title: 'T', userId: '3', userName: 'A', content: '正文', tags: [] }; },
    };
    await smCore.downloadSeries('801');
    eq(writeMetaCount, 1, '首次下载写入 .meta.json');
    smCore.writer.manifest.series['801'].files = [];
    await smCore.downloadSeries('801');
    eq(writeMetaCount, 1, '磁盘文件跳过且 .meta.json 存在时不重复覆写');
    const chap51Path = smCore.writer.safePath(smCore.writer.manifest.series['801'].files[0].file);
    const chap51Meta = chap51Path.replace(/\.txt$/i, '') + '.meta.json';
    fs.unlinkSync(chap51Meta);
    smCore.writer.manifest.series['801'].files = [];
    await smCore.downloadSeries('801');
    eq([writeMetaCount, fs.existsSync(chap51Meta)], [2, true], '仅 .meta.json 缺失时补写元数据');

    // ScrapeManager.openSeriesOutput 复用 Writer 校验与读取
    const osRoot = folder('scrape-open-series');
    const osSeriesDir = path.join(osRoot, '作者 [1]', '系列 [77]');
    fs.mkdirSync(osSeriesDir, { recursive: true });
    fs.writeFileSync(path.join(osRoot, 'pixiv-manifest.json'), JSON.stringify({
      version: 2,
      novels: {},
      series: { 77: { title: '系列', author: '作者', dir: '作者 [1]/系列 [77]', files: [] } },
    }));
    const { ScrapeManager: Sm12 } = load('src/service/scrape.js', {
      vscode: {
        window: { createOutputChannel: () => ({ appendLine() {}, show() {}, dispose() {} }), showWarningMessage() {}, setStatusBarMessage() {} },
        workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
        env: { openExternal: async () => {} },
        Uri: { file: (p) => ({ fsPath: p }) },
      },
    });
    const sm12 = new Sm12({ subscriptions: [] });
    sm12.pixivOutputRoot = () => osRoot;
    sm12.openOutputDir = () => {};
    eq(sm12.openSeriesOutput('77'), osSeriesDir, 'openSeriesOutput 正确定位有效系列目录');
    fs.writeFileSync(path.join(osRoot, 'pixiv-manifest.json'), '{坏json');
    eq(sm12.openSeriesOutput('77'), null, 'openSeriesOutput 对损坏 manifest 拦截返回 null');

    const fuCore = new PixivCore({ outputRoot: folder('px-force-user') });
    fuCore.clearUser('42');
    fuCore.api.userBrief = async () => { throw new Error('用户查询失败'); };
    await assert.rejects(fuCore.downloadUser('42'), /用户查询失败/); pass++;
    eq(fuCore.forceUsers.has('42'), false, 'downloadUser 异常后清理 forceUsers 避免泄漏');

    // pixivSetCookie 放行含追踪前缀但有 PHPSESSID 的整段 Cookie，拒绝空 PHPSESSID=
    const cookieSecrets = [];
    const cookieCmds = {};
    const cookieErrors = [];
    load('src/commands/scrape.js', {
      vscode: {
        window: {
          showInputBox: async () => nextCookieInput,
          showInformationMessage() {},
          showWarningMessage() {},
          showErrorMessage(m) { cookieErrors.push(m); },
        },
      },
      '../service/scrape': { parseCool18Entries: () => [], isCool18ish: () => false, parsePixivInput: () => [] },
    }).registerScrapeCommands({
      reg: (n, f) => { cookieCmds[n] = f; },
      panel: { postScrapeState() {} },
      scrape: { setCookie: async (v) => { cookieSecrets.push(v); }, log() {} },
    });
    let nextCookieInput = 'uids=track_abc; PHPSESSID=12345678_validSessionToken; other=1';
    await cookieCmds.pixivSetCookie();
    eq(cookieSecrets.length, 1, 'pixivSetCookie 放行带 uids 前缀但包含有效 PHPSESSID 的整段 Cookie');
    nextCookieInput = 'PHPSESSID=';
    await cookieCmds.pixivSetCookie();
    eq(cookieSecrets.length, 1, 'pixivSetCookie 拦截空值 PHPSESSID=');
    eq(cookieErrors.length, 1, 'pixivSetCookie 对空值 PHPSESSID= 给出明确错误提示');

    // 12.6 Checker / editor / organize / navigation / files / batch / panel
    const ck12Diags = new Map();
    const { Checker: Ck12 } = load('src/service/checker.js', {
      vscode: {
        Diagnostic: class { constructor(r, m, s) { this.range = r; this.message = m; this.severity = s; } },
        DiagnosticSeverity: { Warning: 1 },
        Range: class { constructor(a, b, c, d) { this.start = { line: a, character: b }; this.end = { line: c, character: d }; } },
        StatusBarAlignment: { Right: 1 },
        window: { activeTextEditor: null, createStatusBarItem: () => ({ show() {}, hide() {} }), setStatusBarMessage() {} },
        languages: {
          createDiagnosticCollection: () => ({
            get: (u) => ck12Diags.get(u.toString()),
            set: (u, v) => ck12Diags.set(u.toString(), v),
            delete: (u) => ck12Diags.delete(u.toString()),
            clear: () => ck12Diags.clear(),
            dispose() {},
          }),
        },
        workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
      },
    });
    const ck12 = new Ck12({ subscriptions: [] });
    const cacheDoc = { uri: { scheme: 'file', toString: () => 'file:///cache12.txt' }, version: 1, lineCount: 1, languageId: 'plaintext', isClosed: false, lineAt: () => ({ text: '正文' }) };
    ck12.fullScan(cacheDoc);
    ck12.schedule(cacheDoc, 5000);
    eq(ck12.counts(cacheDoc.uri).pending, true, 'schedule 进入防抖等待置为 pending');
    ck12.manualScan(cacheDoc);
    eq(ck12.counts(cacheDoc.uri).pending, false, '缓存命中时仍清除 pendingUris 不永久卡在扫描中');
    eq(ck12.timers.has(cacheDoc.uri.toString()), false, '缓存命中发布结果时清理挂起定时器');

    let rejJob1;
    let resJob2;
    let jobSeq = 0;
    ck12.analysis = {
      run: () => (++jobSeq === 1 ? new Promise((_r, rej) => { rejJob1 = rej; }) : new Promise((res) => { resJob2 = res; })),
      dispose() {},
    };
    const raceDoc = { uri: { scheme: 'file', toString: () => 'file:///race12.txt' }, version: 1, lineCount: 9000, languageId: 'plaintext', isClosed: false, lineAt: () => ({ text: '正文' }) };
    const raceP1 = ck12.fullScan(raceDoc);
    ck12.scanJobs.delete(raceDoc);
    const raceP2 = ck12.fullScan(raceDoc);
    rejJob1(new Error('旧任务失败'));
    await assert.rejects(raceP1, /旧任务失败/); pass++;
    eq(ck12.counts(raceDoc.uri).pending, true, '过期扫描任务失败不清除新任务 pending 状态');
    eq(ck12.counts(raceDoc.uri).failed, false, '过期扫描任务失败不污染 failed 状态');
    resJob2({ ws: [], mid: [], short: [], quote: [] });
    await raceP2;
    eq(ck12.counts(raceDoc.uri).ready, true, '新扫描任务正常完成并进入 ready');
    ck12.reset();

    // applyLines 小文件零改动跳过 applyEdit
    let smallEditCalls = 0;
    const smallEditorMod = load('src/core/editor.js', {
      vscode: {
        EndOfLine: { CRLF: 2, LF: 1 },
        WorkspaceEdit: class { replace() {} },
        workspace: { applyEdit: async () => { smallEditCalls++; return true; } },
        window: { showInformationMessage() {}, showErrorMessage() {} },
      },
    });
    const smallNoopOk = await smallEditorMod.applyLines({
      document: { uri: { toString: () => 'file:///s.txt' }, eol: 1, lineCount: 2, lineAt: (i) => ({ text: ['a', 'b'][i] }) },
    }, ['a', 'b'], '无改动');
    eq([smallNoopOk, smallEditCalls], [true, 0], 'applyLines 小文件零改动也不触发多余 WorkspaceEdit');

    // organize: merge 纯拆行文案、checkChapters 乱序报告、jumpToEllipsisSingle 使用 activeEd
    const org12Msgs = [];
    const org12Cmds = {};
    const focusedEd = {
      document: { uri: { scheme: 'file' }, isClosed: false, lineCount: 2, lineAt: () => ({ text: '前缀・' }) },
      revealRangeCalls: 0,
      revealRange() { this.revealRangeCalls++; },
      selection: null,
    };
    const origEd12 = {
      document: { fileName: 'm.txt', uri: { scheme: 'file' }, eol: 1, version: 1, isClosed: false, lineCount: 3, lineAt: (i) => ({ text: ['　　甲。　　乙。', '第一章', '第三章\n第二章'][i] || '' }) },
      viewColumn: 1,
      selection: null,
    };
    let docLinesMode = 'split';
    load('src/commands/organize.js', {
      vscode: {
        EndOfLine: { CRLF: 2, LF: 1 },
        Position: class { constructor(l, c) { this.line = l; this.character = c; } },
        Range: class { constructor(a, b) { this.start = a; this.end = b; } },
        Selection: class { constructor(a, b) { this.anchor = a; this.active = b; } },
        TextEditorRevealType: { InCenterIfOutsideViewport: 2 },
        window: {
          showInformationMessage: async (m, ...btns) => { org12Msgs.push(m); return btns[0]; },
          showErrorMessage: async (m) => { org12Msgs.push(m); },
          showTextDocument: async () => focusedEd,
        },
      },
      '../core/editor': {
        docLines: () => docLinesMode === 'split'
          ? ['　　甲。　　乙。']
          : docLinesMode === 'order'
            ? ['第一章 起', '第三章 跳', '第二章 倒']
            : ['前缀・'],
        docText: () => '',
        eolOf: () => '\n',
        applyLines: async (_ed, _lines, msg, actions) => {
          org12Msgs.push(msg);
          return Array.isArray(actions) && actions.length ? { ok: true, picked: actions[0] } : true;
        },
        noDoc() {},
      },
    }).registerOrganizeCommands({
      reg: (n, f) => { org12Cmds[n] = f; },
      panel: { editor: () => origEd12, jump() {} },
      checker: {},
      cfg: () => ({ get: (_k, d) => d }),
    });
    await org12Cmds.merge();
    eq(org12Msgs[org12Msgs.length - 1].includes('无段内换行需合并'), true, 'merge 仅行内拆段无换行合并时不显示已合并 0 处');
    docLinesMode = 'order';
    await org12Cmds.checkChapters();
    eq(org12Msgs.some((m) => m.includes('乱序 1 处')), true, 'checkChapters 汇报章节乱序');
    docLinesMode = 'ellipsis';
    await org12Cmds.normalizeEllipsis();
    eq([focusedEd.revealRangeCalls > 0, !!(focusedEd.selection && focusedEd.selection.anchor.character === 2)], [true, true], 'jumpToEllipsisSingle 对 showTextDocument 返回的活跃编辑器聚焦选区');

    // navigation: 关闭分项检查时汇总信息注明已关闭
    const nav12Msgs = [];
    const nav12Cmds = {};
    const nav12Vs = {
      Position: class { constructor(l, c) { this.line = l; this.character = c; } },
      Range: class { constructor(a, b) { this.start = a; this.end = b; } },
      Selection: class { constructor(a, b) { this.anchor = a; this.active = b; } },
      TextEditorRevealType: { InCenterIfOutsideViewport: 2 },
      workspace: { getConfiguration: () => ({ get: (k, d) => (k === 'shortLineCheck' || k === 'quotePairCheck') ? false : d }) },
      window: {
        setStatusBarMessage() {},
        showInformationMessage(m) { nav12Msgs.push(m); },
      },
    };
    const nav12EditorMod = load('src/core/editor.js', { vscode: nav12Vs });
    load('src/commands/navigation.js', {
      vscode: nav12Vs,
      '../core/editor': nav12EditorMod,
    }).registerNavigationCommands({
      reg: (n, f) => { nav12Cmds[n] = f; },
      panel: { editor: () => ({ document: { uri: { scheme: 'file' }, isClosed: false, lineCount: 1, lineAt: () => ({ text: '  a' }) }, revealRange() {}, selection: null }) },
      checker: { canCheck: () => true, manualScan: async () => ({ ws: [0], mid: [], midCount: 0, short: [], quote: [], ranges: { blank: [{ line: 0, startCol: 0, endCol: 2 }], short: [], quote: [] } }) },
    });
    await nav12Cmds.check();
    eq(nav12Msgs.pop().includes('标点短行（已关闭）、引号配对（已关闭）'), true, 'navigation check 汇总信息注明已关闭的检查项');

    // files: 拦截 ..txt 与 CON .txt
    const file12Errors = [];
    const file12Cmds = {};
    let nextRenameInput = '..txt';
    const rnDir = folder('rn12');
    const rnSrc = path.join(rnDir, 'src.txt');
    fs.writeFileSync(rnSrc, 'a');
    load('src/commands/files.js', {
      vscode: {
        window: {
          showInputBox: async () => nextRenameInput,
          showErrorMessage(m) { file12Errors.push(m); },
          showInformationMessage() {},
        },
      },
      '../core/editor': { noDoc() {} },
    }).registerFileCommands({
      reg: (n, f) => { file12Cmds[n] = f; },
      panel: { editor: () => ({ document: { uri: { scheme: 'file', fsPath: rnSrc }, isDirty: false } }) },
      checker: {},
    });
    await file12Cmds.renameFile();
    nextRenameInput = 'CON .txt';
    await file12Cmds.renameFile();
    eq(file12Errors.length, 2, 'renameFile 拦截纯点主干 ..txt 与尾随空格保留名 CON .txt');

    // BatchProcessor: 大文件后台分析取消时不误记入 errors
    const cancelBigDir = folder('batch-big-cancel');
    fs.writeFileSync(path.join(cancelBigDir, 'big.txt'), '正文'.repeat(200000), 'utf8');
    const ac12 = new AbortController();
    const bp12 = new BatchProcessor();
    const bp12Res = await bp12.processFolder(cancelBigDir, {
      signal: ac12.signal,
      backup: false,
      onProgress: undefined,
    });
    eq(bp12Res.errors.length, 0, 'BatchProcessor 大文件常规执行无报错');
    // 模拟 worker 期间信号触发取消
    const { BatchProcessor: MockBatch } = load('src/service/batch.js', {
      '../engine/analysis-worker': {
        AnalysisWorker: class {
          run() { ac12.abort(); return Promise.reject(new Error('已取消')); }
          dispose() {}
        },
      },
    });
    const bp12Cancel = await new MockBatch().processFolder(cancelBigDir, { signal: ac12.signal, backup: false });
    eq([bp12Cancel.cancelled, bp12Cancel.errors.length], [true, 0], 'BatchProcessor 大文件后台取消置为 cancelled 不误记 error');

    // PanelManager.update(): 大文件章节分析失败仍推送文件状态与校对计数
    const pm12Msgs = [];
    const pm12Logs = [];
    const { PanelManager: Pm12 } = load('src/ui/panel.js', {
      vscode: {
        window: {
          activeTextEditor: {
            selection: { active: { line: 0 } },
            document: { uri: { scheme: 'file', toString: () => 'file:///bigfail12.txt' }, version: 1, lineCount: 9000, lineAt: () => ({ text: '正文' }), fileName: 'bigfail12.txt', isDirty: false, isClosed: false },
          },
          createStatusBarItem: () => ({ show() {}, hide() {} }),
        },
        workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
        StatusBarAlignment: { Right: 1 },
      },
    });
    const pm12 = new Pm12({ subscriptions: [] }, {
      canCheck: () => true,
      appliesTo: () => true,
      counts: () => ({ ws: 2, mid: 1, short: 0, quote: 0, silenced: false, pending: false, failed: false }),
    }, { log: (m) => pm12Logs.push(m) });
    pm12.panel = { webview: { postMessage: (m) => pm12Msgs.push(m) } };
    pm12.analysis = { run: () => Promise.reject(new Error('Worker 崩溃')), dispose() {} };
    await pm12.update();
    const upd12 = pm12Msgs.find((m) => m.type === 'update');
    eq([upd12.hasDocument, upd12.fileName, upd12.wsCount, upd12.chapters.length], [true, 'bigfail12.txt', 2, 0], 'PanelManager 章节后台失败降级空目录并仍刷新文档状态');
    eq(pm12Logs.some((m) => m.includes('Worker 崩溃')), true, 'PanelManager 章节后台失败写入抓取日志');
  }

  // 13) v0.20.7 全页面交互链路与边界缺陷修复回归
  {
    const { EventEmitter } = require('events');
    const { Cool18Core } = require('../src/engine/cool18/core');
    const { PixivCore } = require('../src/engine/pixiv/index');

    // 13.1 Checker: enabled=false 下切标签不清空手动检查结果，编辑后 schedule 清理过时诊断；silence 拦截 excludedLanguages
    let ck13Enabled = false;
    let ck13Excluded = [];
    const ck13Diags = new Map();
    const ck13Bar = { text: '', tooltip: '', show() {}, hide() {} };
    const ck13Vs = {
      Diagnostic: class { constructor(r, m, s) { this.range = r; this.message = m; this.severity = s; } },
      DiagnosticSeverity: { Warning: 1 },
      Range: class { constructor(a, b, c, d) { this.start = { line: a, character: b }; this.end = { line: c, character: d }; } },
      StatusBarAlignment: { Right: 1 },
      window: { activeTextEditor: null, createStatusBarItem: () => ck13Bar, setStatusBarMessage() {} },
      languages: {
        createDiagnosticCollection: () => ({
          get: (u) => ck13Diags.get(u.toString()),
          set: (u, v) => ck13Diags.set(u.toString(), v),
          delete: (u) => ck13Diags.delete(u.toString()),
          clear: () => ck13Diags.clear(),
          dispose() {},
        }),
      },
      workspace: { getConfiguration: () => ({ get: (k, d) => k === 'enabled' ? ck13Enabled : k === 'excludedLanguages' ? ck13Excluded : d }) },
    };
    const { Checker: Ck13 } = load('src/service/checker.js', { vscode: ck13Vs });
    const ck13 = new Ck13({ subscriptions: [] });
    const ck13Doc = {
      uri: { scheme: 'file', toString: () => 'file:///manual13.txt' },
      version: 1, lineCount: 1, languageId: 'plaintext', isClosed: false,
      lineAt: () => ({ text: '  缩进行' }),
    };
    ck13Vs.window.activeTextEditor = { document: ck13Doc };
    ck13.manualScan(ck13Doc);
    eq([ck13.counts(ck13Doc.uri).ws, ck13Bar.text], [1, '贴左:1'], 'enabled=false 手动检查后展示诊断与计数');
    ck13.checkDocument(ck13Doc);
    eq([ck13.counts(ck13Doc.uri).ws, ck13Bar.text], [1, '贴左:1'], '切回标签触发自动 checkDocument 不清空已有手动结果');
    ck13.schedule(ck13Doc, 5);
    await new Promise((r) => setTimeout(r, 30));
    eq([ck13.counts(ck13Doc.uri).ready, ck13Bar.text], [false, '贴左:关'], 'enabled=false 下文档编辑防抖后自动清理过时手动诊断');
    ck13Enabled = true;
    ck13Excluded = ['plaintext'];
    ck13.silence(ck13Doc);
    eq(ck13.silenced.has(ck13Doc.uri.toString()), false, 'silence 拦截 excludedLanguages 排除语言');
    ck13.reset();

    // 13.2 navigation.js 被遮挡编辑器经 ensureVisibleEditor 唤出并同步目录游标
    const nav13Doc = {
      uri: { scheme: 'file', toString: () => 'file:///hidden13.txt' },
      isClosed: false, languageId: 'plaintext', lineCount: 2,
      lineAt: (i) => ({ text: i === 0 ? '第一章 始' : '  问题行', firstNonWhitespaceCharacterIndex: 0 }),
    };
    const hiddenEd = { document: nav13Doc, viewColumn: 2, selection: { active: { line: 0, character: 0 } }, revealRange() {} };
    const shownEd = { document: nav13Doc, viewColumn: 2, selection: { active: { line: 0, character: 0 } }, revealRange() {} };
    let shownCalls = 0;
    const nav13Cursors = [];
    const nav13Vs = {
      Position: class { constructor(l, c) { this.line = l; this.character = c; } },
      Range: class { constructor(a, b) { this.start = a; this.end = b; } },
      Selection: class { constructor(a, b) { this.anchor = a; this.active = b; this.start = a; this.end = b; } },
      TextEditorRevealType: { InCenterIfOutsideViewport: 2 },
      workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
      window: {
        visibleTextEditors: [],
        showTextDocument: async () => { shownCalls++; return shownEd; },
        setStatusBarMessage() {},
        showInformationMessage() {},
      },
    };
    const nav13EditorMod = load('src/core/editor.js', { vscode: nav13Vs });
    const nav13Cmds = {};
    const nav13Panel = {
      lastEditor: hiddenEd,
      editor: () => hiddenEd,
      chapterEntries: async () => [{ line: 0, title: '第一章 始', kind: 'chapter' }],
      onCursor: (ln) => nav13Cursors.push(ln),
    };
    load('src/commands/navigation.js', {
      vscode: nav13Vs,
      '../core/editor': nav13EditorMod,
    }).registerNavigationCommands({
      reg: (n, f) => { nav13Cmds[n] = f; },
      panel: nav13Panel,
      checker: {
        canCheck: () => true,
        manualScan: async () => ({ ws: [1], mid: [], midCount: 0, short: [], quote: [], ranges: { blank: [{ line: 1, startCol: 0, endCol: 2 }], short: [], quote: [] } }),
      },
    });
    await nav13Cmds.nextProblem();
    eq([shownCalls, nav13Panel.lastEditor === shownEd, shownEd.selection.active.line, nav13Cursors[0]], [1, true, 1, 1], '被遮挡编辑器跳转前自动唤出并同步面板光标与 lastEditor');

    // 13.3 files.js renameFile 在输入框等待期间变脏或关闭时拒绝重命名
    const rn13Dir = folder('rn13');
    const rn13Path = path.join(rn13Dir, 'a.txt');
    fs.writeFileSync(rn13Path, 'a');
    const rn13Doc = { uri: { scheme: 'file', fsPath: rn13Path }, isDirty: false, isClosed: false };
    let rn13Step = 0;
    let rn13Renames = 0;
    const rn13Warns = [];
    let rn13NoDoc = 0;
    const rn13Cmds = {};
    load('src/commands/files.js', {
      vscode: {
        Uri: { file: (p) => ({ fsPath: p }) },
        window: {
          showInputBox: async () => {
            rn13Step++;
            if (rn13Step === 1) rn13Doc.isDirty = true;
            else { rn13Doc.isDirty = false; rn13Doc.isClosed = true; }
            return 'b.txt';
          },
          showWarningMessage: (m) => rn13Warns.push(m),
          showErrorMessage() {},
          showInformationMessage() {},
        },
        workspace: { fs: { rename: async () => { rn13Renames++; } } },
      },
      '../core/editor': { noDoc: () => { rn13NoDoc++; } },
    }).registerFileCommands({
      reg: (n, f) => { rn13Cmds[n] = f; },
      panel: { editor: () => ({ document: rn13Doc }) },
      checker: {},
    });
    await rn13Cmds.renameFile();
    rn13Doc.isDirty = false;
    await rn13Cmds.renameFile();
    eq([rn13Renames, rn13Warns.length, rn13NoDoc], [0, 1, 1], 'renameFile 在输入框等待期间文档变脏或关闭时拒绝改名');

    // 13.4 organize.js: t2sFile 预览透传原栏位 viewColumn；enabled=false 时 indent 不误报暂停贴左
    const org13DiffOpts = [];
    const org13Writes = [];
    const org13Msgs = [];
    const org13Doc = {
      fileName: 'c.txt',
      uri: { scheme: 'file', toString: () => 'file:///c.txt' },
      eol: 1, version: 1, isClosed: false, lineCount: 1, lineAt: () => ({ text: '繁體' }),
    };
    const org13Cmds = {};
    load('src/commands/organize.js', {
      vscode: {
        EndOfLine: { CRLF: 2, LF: 1 },
        Uri: { parse: (s) => ({ toString: () => s }) },
        workspace: { registerTextDocumentContentProvider: () => ({ dispose() {} }) },
        commands: { executeCommand: async (_c, _a, _b, _t, opts) => { org13DiffOpts.push(opts); } },
        window: {
          showInformationMessage: async () => '放弃',
          createOutputChannel: () => ({ clear() {}, appendLine() {}, show() {}, dispose() {} }),
          tabGroups: { all: [], close: async () => {} },
        },
      },
      '../core/editor': {
        docLines: () => ['繁體'],
        docText: () => '繁體',
        eolOf: () => '\n',
        applyLines: async (_e, _l, msg) => { org13Writes.push(msg); return true; },
        noDoc() {},
      },
    }).registerOrganizeCommands({
      reg: (n, f) => { org13Cmds[n] = f; },
      panel: { editor: () => ({ document: org13Doc, viewColumn: 2 }) },
      checker: { canCheck: () => true, silence() {} },
      cfg: () => ({ get: (k, d) => k === 'enabled' ? false : d }),
    });
    await org13Cmds.t2sFile({ mode: 'smart', preview: true });
    eq(org13DiffOpts[0], { preview: true, viewColumn: 2 }, 't2sFile Diff 预览保持打开在原文档栏位不覆盖工作台面板');
    await org13Cmds.indent();
    eq(org13Msgs.length + (org13Writes[0].includes('贴左检查已暂停') ? 1 : 0), 0, 'enabled=false 时 indent 不提示贴左检查已暂停');

    // 13.5 Pixiv checkUpdates 进度汇报与 ScrapeManager 旧版无 dir 系列兜底定位
    const updProgress = [];
    const px13 = new PixivCore({ outputRoot: folder('px13'), saveUrlNote: false });
    px13.writer.manifest.series = {
      '1': { title: '甲系列', count: 1, files: [{ id: '11', file: '' }] },
      '2': { title: '乙系列', count: 1, files: [{ id: '21', file: '' }] },
    };
    const px13File1 = px13.writer.chapterPath('作者', '9', '甲系列', 1, '第1话', '1');
    const px13File2 = px13.writer.chapterPath('作者', '9', '乙系列', 1, '第1话', '2');
    fs.writeFileSync(px13File1, 'x');
    fs.writeFileSync(px13File2, 'x');
    px13.writer.manifest.series['1'].files[0].file = px13.writer.relative(px13File1);
    px13.writer.manifest.series['2'].files[0].file = px13.writer.relative(px13File2);
    px13.api.seriesMeta = async (id) => ({ id, title: id === '1' ? '甲系列' : '乙系列', publishedContentCount: 1 });
    await px13.checkUpdates({ onProgress: (d, t, l) => updProgress.push([d, t, l]) });
    eq(updProgress.slice(0, 2).map((x) => [x[0], x[1]]), [[0, 2], [1, 2]], 'checkUpdates 遍历系列时实时汇报检查进度');

    const legDirRoot = folder('leg-open-dir');
    const legOpenDir = path.join(legDirRoot, '旧作者', '旧系列名');
    fs.mkdirSync(legOpenDir, { recursive: true });
    fs.writeFileSync(path.join(legDirRoot, 'pixiv-manifest.json'), JSON.stringify({
      version: 2, novels: {},
      series: { '66': { title: '旧系列名', author: '旧作者', userId: '6', files: [] } },
    }));
    const openedLegDirs = [];
    const { ScrapeManager: Sm13 } = load('src/service/scrape.js', {
      vscode: {
        window: { createOutputChannel: () => ({ appendLine() {}, dispose() {} }), setStatusBarMessage() {}, showWarningMessage() {} },
        workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
      },
    });
    const sm13 = new Sm13({ subscriptions: [] });
    sm13.pixivOutputRoot = () => legDirRoot;
    sm13.openOutputDir = (d) => openedLegDirs.push(d);
    eq(sm13.openSeriesOutput('66'), legOpenDir, 'openSeriesOutput 旧版无 dir 与文件列表时兜底打开旧系列目录');

    // 13.6 cool18 多输入 deep=true 提示日志 & 合集符号链接拦截；BatchProcessor lstat 符号链接与错误后进度推进
    const c18Logs = [];
    const c18Core13 = new Cool18Core({
      outputRoot: folder('c13-deep'),
      delayMs: 0,
      log: (m) => c18Logs.push(m),
      fetchPage: async () => '<h1 class="main-title">书名</h1><pre>　　正文。</pre>',
    });
    await c18Core13.scrape([pageUrl(1), pageUrl(2)], { deep: true });
    eq(c18Logs.some((m) => m.includes('仅从第 1 个链接出发')), true, 'cool18 多链接选择爬全本时日志明确提示仅从第 1 条出发');

    const c18SymRoot = folder('c13-merged-sym');
    const c18SymMock = load('src/engine/cool18/core.js', {
      fs: {
        ...fs,
        lstatSync: (p) => String(p).endsWith('【1-2】作者：未知.txt') ? { isSymbolicLink: () => true } : fs.lstatSync(p),
      },
    });
    const c18SymCore = new c18SymMock.Cool18Core({
      outputRoot: c18SymRoot,
      delayMs: 0,
      log: () => {},
      fetchPage: async (u) => u.includes('tid=1')
        ? '<h1 class="main-title">【测试】第一章</h1><pre>　　一。<a href="index.php?tid=2">二</a></pre>'
        : '<h1 class="main-title">【测试】第二章</h1><pre>　　二。</pre>',
    });
    await assert.rejects(c18SymCore.scrape([pageUrl(1)], { deep: true }), /符号链接|目录联接/); pass++;

    const batch13Dir = folder('batch13');
    const b13Sym = path.join(batch13Dir, '1.txt');
    const b13Ok = path.join(batch13Dir, '2.txt');
    fs.writeFileSync(b13Sym, '　　一。\r\n');
    fs.writeFileSync(b13Ok, '　　二。\r\n');
    const { BatchProcessor: Bp13 } = load('src/service/batch.js', {
      fs: {
        ...fs,
        promises: {
          ...fs.promises,
          lstat: async (p) => path.resolve(p) === path.resolve(b13Sym)
            ? { isSymbolicLink: () => true, size: 10, mtimeMs: 0 }
            : fs.promises.lstat(p),
        },
      },
    });
    const b13Prog = [];
    const b13Res = await new Bp13().processFolder(batch13Dir, {
      backup: false,
      onProgress: (_f, r, done, total) => b13Prog.push({ err: !!r.error, done, total }),
    });
    eq([b13Res.errors.length, b13Prog.length, b13Prog[1]], [1, 2, { err: false, done: 2, total: 2 }], 'BatchProcessor 拦截符号链接且在出错后仍推进完成总数进度');
  }

  // 14) v0.20.8 全页面交互链路与引擎边界缺陷修复回归
  {
    const { parseSearchResults } = require('../src/engine/cool18/parse');
    const { PixivCore } = require('../src/engine/pixiv/index');

    // 14.1 Checker.getFallbackEditor：焦点在面板时保持状态栏，焦点在 output 时仍隐藏
    const fbBar = { text: '', tooltip: '', shown: false, show() { this.shown = true; }, hide() { this.shown = false; } };
    const fbDoc = {
      uri: { scheme: 'file', toString: () => 'file:///fb.txt' },
      version: 1, lineCount: 1, languageId: 'plaintext', isClosed: false,
      lineAt: () => ({ text: '  缩进' }),
    };
    const fbVs = {
      Diagnostic: class { constructor(r, m, s) { this.range = r; this.message = m; this.severity = s; } },
      DiagnosticSeverity: { Warning: 1 },
      Range: class { constructor(a, b, c, d) { this.start = { line: a, character: b }; this.end = { line: c, character: d }; } },
      StatusBarAlignment: { Right: 1 },
      window: { activeTextEditor: undefined, createStatusBarItem: () => fbBar, setStatusBarMessage() {} },
      languages: {
        createDiagnosticCollection: () => ({
          get: () => [], set() {}, delete() {}, clear() {}, dispose() {},
        }),
      },
      workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
    };
    const { Checker: Ck14 } = load('src/service/checker.js', { vscode: fbVs });
    const ck14 = new Ck14({ subscriptions: [] });
    ck14.getFallbackEditor = () => ({ document: fbDoc });
    ck14.refreshStatusBar();
    eq(fbBar.shown, true, '焦点在面板（activeTextEditor 为空）时通过 getFallbackEditor 保持状态栏显示');
    fbVs.window.activeTextEditor = { document: { uri: { scheme: 'output' }, isClosed: false } };
    ck14.refreshStatusBar();
    eq(fbBar.shown, false, 'activeTextEditor 为 output 面板时状态栏保持隐藏');
    ck14.reset();

    // 14.2 editor.js ensureVisibleEditor 复用同文档可见编辑器；被遮挡时采用 tabGroups 栏位
    const evDoc = { uri: { scheme: 'file', toString: () => 'file:///ev.txt' }, isClosed: false };
    const evOld = { document: evDoc, viewColumn: 1 };
    const evNew = { document: evDoc, viewColumn: 2 };
    let evShowCalls = 0;
    let evUsedCol = -1;
    const evVs = {
      window: {
        visibleTextEditors: [evNew],
        tabGroups: { all: [{ viewColumn: 3, tabs: [{ input: { uri: evDoc.uri } }] }] },
        showTextDocument: async (_d, opts) => { evShowCalls++; evUsedCol = opts.viewColumn; return evNew; },
      },
    };
    const evMod = load('src/core/editor.js', { vscode: evVs });
    const evPanel = { lastEditor: evOld };
    const evGot = await evMod.ensureVisibleEditor(evOld, evPanel, true);
    eq([evGot === evNew, evPanel.lastEditor === evNew, evShowCalls], [true, true, 0], 'ensureVisibleEditor 复用同文档可见编辑器不重复打开');
    evVs.window.visibleTextEditors = [];
    await evMod.ensureVisibleEditor(evOld, evPanel, true);
    eq(evUsedCol, 3, 'ensureVisibleEditor 文档被遮挡时采用 tabGroups 中实际 viewColumn');

    // 14.3 navigation.js 无打开文档提示；陈旧编辑器存在同文档可见编辑器时采用最新选区
    const nav14Msgs = [];
    const nav14Doc = {
      uri: { scheme: 'file', toString: () => 'file:///n14.txt' },
      isClosed: false, languageId: 'plaintext', lineCount: 3,
      lineAt: (i) => ({ text: i === 0 ? '第一章' : '  行' + i, firstNonWhitespaceCharacterIndex: 0 }),
    };
    const staleSelEd = { document: nav14Doc, selection: { active: { line: 0, character: 0 }, start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, revealRange() {} };
    const liveSelEd = { document: nav14Doc, selection: { active: { line: 1, character: 2 }, start: { line: 1, character: 0 }, end: { line: 1, character: 2 } }, revealRange() {} };
    let nav14Ed = null;
    const nav14Vs = {
      Position: class { constructor(l, c) { this.line = l; this.character = c; } },
      Range: class { constructor(a, b) { this.start = a; this.end = b; } },
      Selection: class { constructor(a, b) { this.anchor = a; this.active = b; this.start = a; this.end = b; } },
      TextEditorRevealType: { InCenterIfOutsideViewport: 2 },
      workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
      window: {
        visibleTextEditors: [liveSelEd],
        setStatusBarMessage(m) { nav14Msgs.push(m); },
        showInformationMessage() {},
      },
    };
    const nav14EditorMod = load('src/core/editor.js', { vscode: nav14Vs });
    const nav14Cmds = {};
    const nav14Panel = {
      lastEditor: staleSelEd,
      editor: () => nav14Ed,
      chapterEntries: async () => [{ line: 0, title: '第一章', kind: 'chapter' }, { line: 2, title: '第二章', kind: 'chapter' }],
    };
    load('src/commands/navigation.js', {
      vscode: nav14Vs,
      '../core/editor': nav14EditorMod,
    }).registerNavigationCommands({
      reg: (n, f) => { nav14Cmds[n] = f; },
      panel: nav14Panel,
      checker: {
        canCheck: () => true,
        manualScan: async () => ({ ws: [1, 2], mid: [], midCount: 0, short: [], quote: [], ranges: { blank: [{ line: 1, startCol: 0, endCol: 2 }, { line: 2, startCol: 0, endCol: 2 }], short: [], quote: [] } }),
      },
    });
    await nav14Cmds.nextProblem();
    await nav14Cmds.nextChapter();
    eq(nav14Msgs.filter((m) => m === '当前没有打开的文件').length, 2, '无打开文档执行跳转命令时给出状态栏提示');
    nav14Ed = staleSelEd;
    await nav14Cmds.nextProblem();
    eq([nav14Panel.lastEditor === liveSelEd, liveSelEd.selection.active.line], [true, 2], '陈旧编辑器跳转前自动切换同文档可见编辑器读取最新选区');

    // 14.4 organize.js：t2sFile 代数防旧预览误覆盖、大文件 checkChapters 版本变动拦截、jumpToEllipsisSingle 同步 onCursor
    let infoPromptCount = 0;
    let resolveFirstPreview;
    let org14Writes = 0;
    const org14Warns = [];
    const org14Cursors = [];
    let org14Mode = 't2s';
    const org14Doc = {
      fileName: 't14.txt',
      uri: { scheme: 'file', toString: () => 'file:///t14.txt' },
      eol: 1, version: 1, isClosed: false, lineCount: 1,
      lineAt: () => ({ text: org14Mode === 'ellipsis' ? '结尾•' : '繁體' }),
    };
    const org14Cmds = {};
    let tabListenerCb = null;
    load('src/commands/organize.js', {
      vscode: {
        EndOfLine: { CRLF: 2, LF: 1 },
        Position: class { constructor(l, c) { this.line = l; this.character = c; } },
        Range: class { constructor(a, b) { this.start = a; this.end = b; } },
        Selection: class { constructor(a, b) { this.anchor = a; this.active = b; } },
        TextEditorRevealType: { InCenterIfOutsideViewport: 2 },
        Uri: { parse: (s) => ({ toString: () => s }) },
        ProgressLocation: { Notification: 1 },
        workspace: { registerTextDocumentContentProvider: () => ({ dispose() {} }) },
        commands: { executeCommand: async () => {} },
        window: {
          visibleTextEditors: [{ document: org14Doc, viewColumn: 1 }],
          showTextDocument: async () => ({ document: org14Doc, viewColumn: 1, revealRange() {}, selection: null }),
          showInformationMessage: (...args) => {
            if (org14Mode === 'ellipsis') return Promise.resolve('定位孤立点号…');
            infoPromptCount++;
            if (infoPromptCount === 1) return new Promise((r) => { resolveFirstPreview = r; });
            return Promise.resolve('放弃');
          },
          showWarningMessage: (m) => org14Warns.push(m),
          showErrorMessage() {},
          createOutputChannel: () => ({ clear() {}, appendLine() {}, show() {}, dispose() {} }),
          withProgress: async (_o, fn) => fn(),
          tabGroups: {
            all: [],
            onDidChangeTabs: (cb) => { tabListenerCb = cb; return { dispose() {} }; },
            close: async () => {},
          },
        },
      },
      '../core/editor': {
        isDocEditor: () => true,
        docLines: () => [org14Mode === 'ellipsis' ? '结尾•' : '繁體'],
        docText: () => '繁體',
        eolOf: () => '\n',
        applyLines: async () => { org14Writes++; return true; },
        noDoc() {},
      },
      '../engine/analysis-worker': {
        isLargeDocument: () => org14Mode === 'big-chapters',
        AnalysisWorker: class {
          async run() { org14Doc.version = 2; return { totalChapters: 1, totalMissing: 0, totalUnparsed: 0, totalDuplicates: 0, totalOutOfOrder: 0, groups: [], issues: [], warnings: [], warningIssues: [] }; }
          dispose() {}
        },
      },
    }).registerOrganizeCommands({
      reg: (n, f) => { org14Cmds[n] = f; },
      panel: { editor: () => ({ document: org14Doc, viewColumn: 1 }), onCursor: (ln) => org14Cursors.push(ln) },
      checker: { canCheck: () => true, silence() {} },
      cfg: () => ({ get: (_k, d) => d }),
    });
    const pFirst = org14Cmds.t2sFile({ mode: 'smart', preview: true });
    await new Promise((r) => setImmediate(r));
    if (tabListenerCb) tabListenerCb(); // 模拟用户直接关闭第一个预览标签
    await org14Cmds.t2sFile({ mode: 'smart', preview: true }); // 启动第二次转换并放弃
    resolveFirstPreview('确认应用转换'); // 迟到点击第一次残留通知
    await pFirst;
    eq(org14Writes, 0, 't2sFile 关闭旧预览后再起新转换时迟到确认被代数拦截不写回');
    org14Mode = 'big-chapters';
    org14Doc.version = 1;
    await org14Cmds.checkChapters();
    eq(org14Warns.some((m) => m.includes('文档内容已变化')), true, '大文件 checkChapters 期间文档版本变更时警告拦截');
    org14Mode = 'ellipsis';
    await org14Cmds.normalizeEllipsis();
    eq(org14Cursors, [0], 'jumpToEllipsisSingle 定位孤立点号后同步 panel.onCursor');

    // 14.5 chapters.js 带卷分部括号同行卷+章长标题与番外副标题数字过滤
    eq(chapters.buildChapterRegex('').test('第一卷（上） 第一章 少年初入江湖遇见神秘老者传授绝世神功'), true, 'DEFAULT_CHAPTER_PATTERN 原生匹配带卷分部括号长标题');
    eq(chapters.chapterNumber('第一卷（上） 番外 他在第三节车厢醒来'), null, 'chapterNumber 过滤带卷分部括号的番外副标题数字');

    // 14.6 transforms.js 所有格后接省略号放行、mergeLines 英文标点后换行补空格
    eq(transforms.quoteIssues('“那是James’……”'), [], 'quoteIssues 豁免 s’ 所有格后紧跟中文省略号');
    eq(transforms.mergeLines(['Hello,', 'world']).lines, ['Hello, world'], 'mergeLines 英文逗号后硬换行补空格');

    // 14.7 zh-convert.js 书名号前放置动词不误当署名
    eq(t2s('桌上放著《紅樓夢》，懷裡藏著《秘笈》，曹雪芹著《紅樓夢》'), '桌上放着《红楼梦》，怀里藏着《秘笈》，曹雪芹著《红楼梦》', '书名号前动词放著/藏著转着，署名曹雪芹著保留著');

    // 14.8 cool18 parseSearchResults 剥离 script 与注释中的假 tid=
    const fakeSearchHtml = '<!-- <a href="index.php?tid=111">假注释</a> --><script>var s="<a href=\\"index.php?tid=222\\">假脚本</a>";</script><a href="index.php?tid=333">真结果</a>';
    eq(parseSearchResults(fakeSearchHtml), [{ tid: 333, title: '真结果' }], 'parseSearchResults 忽略 script 与 HTML 注释中的假 tid=');

    // 14.9 Pixiv checkUpdates 检测旧版无 f.file 记录对应的本地文件缺失并自愈补齐
    const legHealRoot = folder('px14-legacy-heal');
    const legHealCore = new PixivCore({ outputRoot: legHealRoot, saveUrlNote: false });
    legHealCore.writer.manifest.series = {
      '55': { title: '旧系列', author: '旧作者', userId: '5', count: 1, files: [{ id: '501', order: 1, title: '第一章' }] },
    };
    legHealCore.api = {
      async seriesMeta() { return { id: '55', title: '旧系列', userId: '5', userName: '旧作者', publishedContentCount: 1 }; },
      async seriesAll() { return { meta: { id: '55', title: '旧系列', userId: '5', userName: '旧作者', publishedContentCount: 1 }, chapters: [{ id: '501', order: 1 }] }; },
      async novel() { return { id: '501', title: '第一章', userId: '5', userName: '旧作者', content: '补回的正文内容', tags: [], createDate: '', uploadDate: '', wordCount: 7, xRestrict: 0, seriesNav: null }; },
    };
    const legHealRes = await legHealCore.checkUpdates();
    eq(legHealRes.updates.length, 1, 'checkUpdates 检出旧版无 f.file 记录缺失并触发自愈');
    eq(fs.existsSync(legHealCore.writer.safePath(legHealCore.writer.manifest.series['55'].files[0].file)), true, 'checkUpdates 旧版缺失章节自愈落盘');

    // 14.10 ScrapeManager._promptSeriesFollowUps 完成后点「打开输出目录」直达系列目录
    const openedFollowDirs = [];
    const { ScrapeManager: Sm14 } = load('src/service/scrape.js', {
      vscode: {
        ProgressLocation: { Notification: 1 },
        window: {
          createOutputChannel: () => ({ appendLine() {}, dispose() {} }),
          showInformationMessage: async (_m, btn1) => btn1 === '抓全系列' ? '抓全系列' : '打开输出目录',
          withProgress: async (_o, fn) => fn({ report() {} }, undefined),
        },
        workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
      },
    });
    const sm14 = new Sm14({ subscriptions: [] });
    sm14.executePixiv = async () => ({ saved: [{ type: 'series', saved: 1 }], failures: [], aborted: false, authError: false });
    sm14.openSeriesOutput = (sid) => openedFollowDirs.push(sid);
    sm14._promptSeriesFollowUps([{ title: '单篇', seriesId: '987', seriesTitle: '目标系列', order: 1 }], false);
    await new Promise((r) => setTimeout(r, 20));
    eq(openedFollowDirs, ['987'], '单篇顺手抓全系列完成后点打开输出目录调用 openSeriesOutput');
  }

  // 15) v0.20.9 cool18/Pixiv 线上实测缺陷修复与核心引擎边界回归
  {
    const { parseSearchResults, bodyToText, chapterKey, filterFollowupChapters, extractBookCore } = require('../src/engine/cool18/parse');
    const { buildMergedName } = require('../src/engine/cool18/core');
    const { Api: PixivApi } = require('../src/engine/pixiv/api');
    const { renderContent: renderPx } = require('../src/engine/pixiv/render');
    const { parseInput: parsePxInput } = require('../src/engine/pixiv/parseInput');
    const { Fetcher: PxFetcher } = require('../src/engine/pixiv/fetcher');
    const { PixivCore: PxCore } = require('../src/engine/pixiv/index');

    // 15.1 cool18 parseSearchResults 排除页头精华热帖，搜索为空返回 []
    const realSearchHtml = '<ul class="post-list"><li><a href="index.php?tid=111">精华热帖</a></li></ul>' +
      '<ul class="post-list thread-list"><li><a href="index.php?tid=222">真正命中</a></li></ul>';
    eq(parseSearchResults(realSearchHtml), [{ tid: 222, title: '真正命中' }], 'cool18 搜索仅提取 thread-list 内结果');
    const emptySearchHtml = '<ul class="post-list"><li><a href="index.php?tid=111">精华热帖</a></li></ul>' +
      '<ul class="post-list thread-list"></ul>';
    eq(parseSearchResults(emptySearchHtml), [], 'cool18 空搜索结果不再混入精华热帖');

    // 15.2 cool18 贴主编辑尾注独立切分与清理
    const removed15 = [];
    const cleanedEnd = bodyToText('　　最后一句。贴主:作者甲于2026_12_19 22:49:50编辑', { cleanAds: true, onRemove: (l) => removed15.push(l) });
    eq(cleanedEnd, '　　最后一句。', 'cool18 bodyToText 清理紧贴末尾正文的贴主编辑尾注');
    eq(removed15.length, 1, 'cool18 贴主编辑尾注记录到 onRemove');
    const keptEnd = bodyToText('　　最后一句。\n<br>贴主:作者甲于2026_12_19 22:49:50编辑', { cleanAds: false });
    eq(keptEnd.includes('\n贴主:作者甲于2026_12_19 22:49:50编辑'), true, 'cool18 cleanAds=false 时尾注独立成行保留');

    // 15.3 cool18 chapterKey 支持 《书名》卷一:第第八十章 与小数点卷章区间 (1.1-1.10)/(2.1-2.11)
    eq(chapterKey('《娇妻清禾》卷一:第第八十章', 100)[0], 1, 'chapterKey 解析紧贴书名号后的卷一');
    const dotK1 = chapterKey('【失踪的飞机杯BE线续写】（1.1-1.10）作者：土御门', 14651995);
    const dotK2 = chapterKey('【失踪的飞机杯BE线续写】（2.1-2.11）', 14655507);
    eq([dotK1[0], dotK1[1], dotK1[4]], [1, 1, 10], 'chapterKey 解析 1.1-1.10 为卷 1 章 1-10');
    eq([dotK2[0], dotK2[1], dotK2[4]], [2, 1, 11], 'chapterKey 解析 2.1-2.11 为卷 2 章 1-11');
    eq(dotK1[0] !== dotK2[0], true, '小数点卷章区间跨卷不再去重互删');
    eq(extractBookCore('*辞旧*【西门采莲】(完)作者:可乐瓶子[原创]'), '西门采莲', 'extractBookCore 提取主书名');
    eq(filterFollowupChapters('not-json', { tid: '1' }), { links: [], filteredCount: 0 }, 'filterFollowupChapters 非法 JSON 容错');

    // 15.4 cool18 buildMergedName 覆盖线上常见标题样式
    const mk15 = (title, key, author = 'up') => ({ key, cover: key[0] < 1e8 && key[1] > 0 ? { vol: key[0], a: key[1], b: key[1], part: key[2] } : null, t: { title, author }, url: '' });
    eq(buildMergedName([mk15('*辞旧*【西门采莲】(完)作者:可乐瓶子[原创]', chapterKey('*辞旧*【西门采莲】(完)作者:可乐瓶子[原创]', 1))]), '西门采莲【完】作者：可乐瓶子.txt', 'buildMergedName 处理作者冒号加[原创]标签');
    eq(buildMergedName([mk15('*辞旧*【美少女一家之主】(完)作:齐人[原创]', chapterKey('*辞旧*【美少女一家之主】(完)作:齐人[原创]', 2))]), '美少女一家之主【完】作者：齐人.txt', 'buildMergedName 处理缩写作:作者');
    eq(buildMergedName([mk15('*辞旧*【老师师姐学弟】完 AlexY.Grey[原创]', chapterKey('*辞旧*【老师师姐学弟】完 AlexY.Grey[原创]', 3))]), '老师师姐学弟【完】作者：AlexY.Grey.txt', 'buildMergedName 处理】完后英文作者名');
    eq(buildMergedName([mk15('【我的极品教师母亲】(1-60完)lippedforname', chapterKey('【我的极品教师母亲】(1-60完)lippedforname', 4))]), '我的极品教师母亲【完】作者：lippedforname.txt', 'buildMergedName 完整保留长英文作者名');
    eq(buildMergedName([mk15('【公务员妈妈居然出现在情色网】1-19完 果子', chapterKey('【公务员妈妈居然出现在情色网】1-19完 果子', 5))]), '公务员妈妈居然出现在情色网【完】作者：果子.txt', 'buildMergedName 识别无括号 1-19完');
    eq(buildMergedName([mk15('《娇妻清禾》卷一:第八十章', chapterKey('《娇妻清禾》卷一:第八十章', 6), 'jay325')]), '娇妻清禾【80-80】作者：jay325.txt', 'buildMergedName 提取书名号书名');

    // 15.5 Pixiv Api.novel seriesNavData & userWorks 优先 profile/all
    const pxApi = new PixivApi({
      async getJson(url) {
        if (url.endsWith('/ajax/novel/42')) {
          return {
            id: '42', title: '第3話', userId: '7', userName: '作者', content: '正文',
            seriesNavData: { seriesId: 99, title: '新字段系列名', order: 3 },
          };
        }
        if (url.endsWith('/ajax/novel/series/88')) {
          return { id: '88', title: '缺主计数', userId: '7', userName: '作者', displaySeriesContentCount: 12 };
        }
        if (url.includes('/series_content/88')) {
          return { page: { seriesContents: [{ id: '1', title: '序章', series: { contentOrder: 1 } }] } };
        }
        throw new Error('unexpected');
      },
    });
    const n42 = await pxApi.novel('42');
    eq(n42.seriesNav, { seriesId: '99', seriesTitle: '新字段系列名', order: 3 }, 'Pixiv Api.novel 正确解析 seriesNavData');
    eq((await pxApi.seriesMeta('88')).publishedContentCount, 12, 'Pixiv seriesMeta 回退 displaySeriesContentCount');
    eq((await pxApi.seriesContentPage('88', 0, 30))[0].title, '序章', 'Pixiv seriesContentPage 保留章节标题');

    const workCalls = [];
    const worksApi = new PixivApi({
      async getJson(url) {
        workCalls.push(url);
        if (url.includes('/profile/all')) return { novelSeries: [{ id: '10' }], novels: { '101': null } };
        throw new Error('novels/all 不应被调用');
      },
    });
    const wRes = await worksApi.userWorks('7');
    eq([workCalls.length, workCalls[0].includes('/profile/all'), wRes.novelIds, wRes.seriesIds], [1, true, ['101'], ['10']], 'Pixiv userWorks 优先请求 profile/all 消除 404');

    const fbWorkCalls = [];
    const fbWorksApi = new PixivApi({
      async getJson(url) {
        fbWorkCalls.push(url);
        if (url.includes('/profile/all')) return { novelSeries: [], novels: {} };
        if (url.includes('/novels/all')) return { ids: ['202'] };
        throw new Error('unexpected');
      },
    });
    const fbRes = await fbWorksApi.userWorks('8');
    eq([fbWorkCalls.length, fbRes.novelIds], [2, ['202']], 'Pixiv userWorks profile/all 为空时降级 novels/all');

    // 15.6 Pixiv renderContent 傍点、jumpuri 尾空格与 embeddedImages URL；parseInput 非贪婪 query
    eq(renderPx('[[emphasismark:如何にも > ﹅]]与[emphasismark:重点 > ・]'), { text: '如何にも与重点', unknown: [] }, 'Pixiv renderContent 还原官方傍点标记且无未知告警');
    eq(renderPx('点[[jumpuri:站外 > https://example.com ]]看').text, '点站外（https://example.com）看', 'Pixiv renderContent 容忍 jumpuri 尾部空格');
    eq(renderPx('图[uploadedimage:555-1]', { embeddedImages: { '555': { urls: { original: 'https://i.pximg.net/555.jpg' } } } }).text, '图［内嵌插图］https://i.pximg.net/555.jpg', 'Pixiv renderContent 附带内嵌图原图 URL');
    eq(parsePxInput('https://www.pixiv.net/novel/show.php?foo=1&id=111，https://www.pixiv.net/novel/show.php?bar=2&id=222'), [{ type: 'novel', id: '111' }, { type: 'novel', id: '222' }], 'Pixiv parseInput 同行多 show.php 链接不吞并');

    // 15.7 Pixiv Fetcher Retry-After 头与 writeMerged 剥除 BOM
    const retryWaits = [];
    const rtFetcher = new PxFetcher({ intervalMs: 200, maxRetries: 1 });
    let rtAttempt = 0;
    rtFetcher._pace = async () => {};
    rtFetcher._request = async () => {
      if (rtAttempt++ === 0) return { status: 429, headers: { 'retry-after': '7' }, text: '', json: null };
      return { status: 200, headers: {}, text: '{"error":false,"body":{"ok":true}}', json: { error: false, body: { ok: true } } };
    };
    const origSetTimeout = global.setTimeout;
    global.setTimeout = (fn, ms, ...args) => { retryWaits.push(ms); return origSetTimeout(fn, 0, ...args); };
    try {
      const okBody = await rtFetcher.getJson('https://www.pixiv.net/ajax/novel/1');
      eq([okBody.ok, retryWaits[0]], [true, 7000], 'Pixiv Fetcher 429 遵循 Retry-After 响应头');
    } finally {
      global.setTimeout = origSetTimeout;
    }

    const bomMergeRoot = folder('px15-bom-merge');
    const bomCore = new PxCore({ outputRoot: bomMergeRoot, saveUrlNote: false });
    const bomDir = bomCore.writer.seriesDir('作者', '1', 'BOM系列', '15');
    const bomChPath = bomCore.writer.chapterPathInDir(bomDir, 1, '第一章');
    fs.writeFileSync(bomChPath, '\uFEFF第一章\r\n\r\n正文内容。\r\n', 'utf8');
    const bomEntry = { dir: bomCore.writer.relative(bomDir), files: [{ id: '100', order: 1, title: '第一章', file: bomCore.writer.relative(bomChPath) }] };
    bomCore.writeMerged({ id: '15', title: 'BOM系列', userName: '作者', userId: '1' }, [{ id: '100', order: 1 }], bomDir, bomEntry);
    eq(fs.readFileSync(path.join(bomDir, '_合并.txt'), 'utf8').includes('\uFEFF'), false, 'Pixiv writeMerged 剥除章节文件首行 BOM');

    // 15.8 zh-convert 半繁半简文本“沈闷/沈沦”转沉且保留“沈郁清”
    eq(t2s('這屋子好沈闷，他已沈沦，沈郁清看着窗外'), '这屋子好沉闷，他已沉沦，沈郁清看着窗外', 'zh-convert 混合基调下沈闷/沈沦转沉且保护三字人名沈郁清');

    // 15.9 ScrapeManager._promptSeriesFollowUps order=0 不显示（第 0 话）
    const followMsgs15 = [];
    const { ScrapeManager: Sm15 } = load('src/service/scrape.js', {
      vscode: {
        window: {
          createOutputChannel: () => ({ appendLine() {}, dispose() {} }),
          showInformationMessage: async (m) => { followMsgs15.push(m); return '不用'; },
        },
        workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
      },
    });
    const sm15 = new Sm15({ subscriptions: [] });
    sm15._promptSeriesFollowUps([{ title: '番外', seriesId: '555', seriesTitle: '系列A', order: 0 }], false);
    await new Promise((r) => setTimeout(r, 20));
    eq(followMsgs15[0].includes('第 0 话'), false, '_promptSeriesFollowUps order=0 时不显示第 0 话');
  }

  // 16) v0.20.10 全面代码审查、双站线上抓取与核心引擎边界回归
  {
    const { parseSearchResults, chapterKey, filterFollowupChapters, extractBookCore, parseEntries, boardBase } = require('../src/engine/cool18/parse');
    const { buildMergedName } = require('../src/engine/cool18/core');
    const { renderContent: renderPx } = require('../src/engine/pixiv/render');
    const { parseInput: parsePxInput } = require('../src/engine/pixiv/parseInput');
    const { PixivCore: PxCore } = require('../src/engine/pixiv/index');

    // 16.1 cool18 buildMergedName 完结/未完结判定、繁体完结、双星前缀与干净作者提取
    const mk16 = (title, key, author = 'up') => ({ key, cover: key[0] < 1e8 && key[1] > 0 ? { vol: key[0], a: key[1], b: key[1], part: key[2] } : null, t: { title, author }, url: '' });
    eq(buildMergedName([mk16('【寻秦记原稿】第3-4卷 作者：黄易/OPUS ［未完结］', chapterKey('【寻秦记原稿】第3-4卷 作者：黄易/OPUS ［未完结］', 1))]), '寻秦记原稿【1-1】作者：黄易_OPUS.txt', 'buildMergedName 未完结不误判为完结且卷区间不落章号');
    eq(buildMergedName([mk16('这同人完结了?', chapterKey('这同人完结了?', 2), 'zxc')]), '这同人完结了_【1-1】作者：zxc.txt', 'buildMergedName 疑问句完结了?不误判为完结');
    eq(buildMergedName([mk16('**辭舊迎新**《綠疑》 （完結）', chapterKey('**辭舊迎新**《綠疑》 （完結）', 3), 'hung829')]), '綠疑【完】作者：hung829.txt', 'buildMergedName 识别繁体（完結）并剥离双星前缀');
    eq(buildMergedName([mk16('【与姐共母】（1-64作者：wise55第65-124作者：MUSE）［完本］', chapterKey('【与姐共母】（1-64作者：wise55第65-124作者：MUSE）［完本］', 4))]), '与姐共母【完】作者：wise55.txt', 'buildMergedName 识别［完本］并剥除首位作者名后缀章区间');
    eq(buildMergedName([mk16('【与姐共母】（1-64作者：俄狄浦斯哲65-124作者：MUSE）［完本］', [0, 1, 0, 4, 64])]), '与姐共母【完】作者：俄狄浦斯哲.txt', 'buildMergedName 多作者区间截断到首位作者名');
    eq(buildMergedName([mk16('【单作者测试】（1-10）作者：夜半『伦理』', chapterKey('【单作者测试】（1-10）作者：夜半『伦理』', 5))]), '单作者测试【1-10】作者：夜半.txt', 'buildMergedName 剥离作者后『分类』标签');
    eq(extractBookCore('**辭舊迎新**《綠疑》（完結）『伦理』'), '綠疑', 'extractBookCore 支持双星前缀与『标签』');

    // 16.2 cool18 chapterKey 卷区间与章区间部序
    eq(chapterKey('【寻秦记原稿】第3-4卷', 10), [3, 0, 0, 10, 0], 'chapterKey 第3-4卷 解析为卷3章0不落章号');
    eq(chapterKey('【书】（同人续 59-60上）作者：夜半', 11)[2], 0, 'chapterKey 59-60上 不把尾章部序错套起始章');
    eq(chapterKey('【书】（同人续 60下-61）作者：夜半', 12)[2], 3, 'chapterKey 60下-61 保留起始章部序下');

    // 16.3 cool18 parseSearchResults 元数据提取与 _PageData 兜底
    const richSearch = '<ul class="post-list thread-list">' +
      '<li class="l-m1"><a href="index.php?app=forum&act=threadview&tid=14656996"><b>【测试书】</b></a>- <font color="black">a_yong_cn</font><i> 12/24/26 </i></li>' +
      '<li><a href="index.php?tid=222">无元数据项</a></li></ul>';
    const richRes = parseSearchResults(richSearch);
    eq(richRes[0], { tid: 14656996, title: '【测试书】', isBold: true, author: 'a_yong_cn', date: '12/24/26' }, 'parseSearchResults 提取主帖/作者/日期元数据');
    eq(richRes[1], { tid: 222, title: '无元数据项' }, 'parseSearchResults 无元数据时严格仅含 tid 与 title');
    const homeHtml = '<ul class="thread-list"></ul><script>const _PageData = [{"tid":"14657005","rootid":"0","username":"u1","subject":"【首页新帖】<span>『热』</span>","dateline":"12/24/26","size":"7441"}];</script>';
    eq(parseSearchResults(homeHtml), [{ tid: 14657005, title: '【首页新帖】『热』', isBold: true, author: 'u1', date: '12/24/26', size: 7441 }], 'parseSearchResults 支持首页 _PageData 兜底');

    // 16.4 cool18 多板块保留、玫瑰花打赏过滤与 429 Retry-After 退避
    const multiBoard = parseEntries('https://www.cool18.com/bbs6/index.php?app=forum&act=threadview&tid=111111\n222222');
    eq(multiBoard, [boardBase('bbs6') + '111111', boardBase('bbs4') + '222222'], 'parseEntries 保留 bbs6 板块并默认 bbs4');
    const roseFilt = filterFollowupChapters(JSON.stringify([
      { tid: '10', uid: '1', username: '甲', size: '71', subject: '(^-^) 甲 给 乙 献上一支玫瑰花！' },
      { tid: '11', uid: '2', username: '作者', size: '6000', subject: '【书】第二章' },
    ]), { tid: '1', uid: '2', author: '作者', title: '【书】第一章' });
    eq(roseFilt.links.map((x) => x.tid), [11], 'filterFollowupChapters 过滤玫瑰花打赏系统跟帖');

    const c18Waits = [];
    let c18Calls = 0;
    const fakeC18Https = {
      request: (_opts, cb) => {
        c18Calls++;
        const req = new EventEmitter();
        req.destroy = (err) => req.emit('error', err);
        req.end = () => queueMicrotask(() => {
          const res = new EventEmitter();
          if (c18Calls === 1) {
            res.statusCode = 429;
            res.headers = { 'retry-after': '3' };
            res.resume = () => {};
            cb(res);
          } else {
            res.statusCode = 200;
            res.headers = {};
            cb(res);
            res.emit('data', Buffer.from('ok', 'utf8'));
            res.complete = true;
            res.emit('end');
          }
        });
        return req;
      },
    };
    const c18Fetcher = load('src/engine/cool18/fetcher.js', {
      https: fakeC18Https,
      '../async': { sleep: async (ms) => { c18Waits.push(ms); } },
    });
    eq(await c18Fetcher.fetchPage('https://example.invalid', { retries: 2 }), 'ok', 'cool18 fetcher 429 重试成功');
    eq(c18Waits, [3000], 'cool18 fetcher 429 遵循 Retry-After 响应头');

    // 16.5 Pixiv renderContent 粗体/斜体/嵌套、插图页码、内嵌图多尺寸回退、页内跳转与未知标记精度
    eq(renderPx('[b:粗体]与[i:斜体]及[chapter:[b:序章]]'), { text: '粗体与斜体及序章', unknown: [] }, 'Pixiv renderContent 还原 [b:]/[i:] 与嵌套章节');
    eq(renderPx('[pixivimage:12345-2]').text, '［插图］https://www.pixiv.net/artworks/12345（P2）', 'Pixiv renderContent 保留插图页码');
    eq(renderPx('[uploadedimage:777]', { embeddedImages: { '777': { urls: { '1200x1200': 'https://i.pximg.net/1200.jpg' } } } }).text, '［内嵌插图］https://i.pximg.net/1200.jpg', 'Pixiv renderContent 内嵌图回退 1200x1200');
    eq(renderPx('跳至[jump:3]').text, '跳至[→第3页]', 'Pixiv renderContent [jump:3] 还原为页内跳转');
    eq(renderPx('参考[https://example.com]和[x:自定义]').unknown, ['[x:自定义]'], 'Pixiv renderContent 豁免 URL 协议并捕获单字母未知标记');

    // 16.6 Pixiv parseInput 屏蔽非 pixiv.net 完整域名 URL
    eq(parsePxInput('https://github.com/users/12345\nhttps://example.com/novel/999\nhttps://www.pixiv.net/novel/666\nusers/777'), [{ type: 'novel', id: '666' }, { type: 'user', id: '777' }], 'Pixiv parseInput 忽略非 pixiv.net 完整 URL 且保留相对路径');

    // 16.7 Pixiv checkUpdates 同章数替换检测、孤儿记录清理与 BOM 重排、downloadNovel 改名归档
    const syncRoot = folder('px16-sync');
    const syncCore = new PxCore({ outputRoot: syncRoot, saveUrlNote: false });
    let remoteChs = [{ id: '1', order: 1 }, { id: '2', order: 2 }];
    let remoteMeta = { id: '16', title: '同步系列', userId: '1', userName: '作者', publishedContentCount: 2, latestNovelId: '2', lastPublishedTimestamp: 100 };
    syncCore.api = {
      async seriesMeta() { return { ...remoteMeta }; },
      async seriesAll() { return { meta: { ...remoteMeta }, chapters: remoteChs.slice() }; },
      async novel(id) { return { id, title: '第' + id + '章', userId: '1', userName: '作者', content: '正文' + id, tags: [] }; },
    };
    await syncCore.downloadSeries('16');
    const ch2Path = syncCore.writer.safePath(syncCore.writer.manifest.series['16'].files[1].file);
    // 远端删除第 2 章并新增第 3 章（总数仍为 2，但 latestNovelId 与时间戳变化）
    remoteChs = [{ id: '1', order: 1 }, { id: '3', order: 2 }];
    remoteMeta = { ...remoteMeta, latestNovelId: '3', lastPublishedTimestamp: 200 };
    const upd16 = await syncCore.checkUpdates();
    eq(upd16.updates.length, 1, 'checkUpdates 通过 latestNovelId/时间戳检出同章数替换更新');
    eq(syncCore.writer.manifest.series['16'].files.map((f) => f.id), ['1', '3'], 'downloadSeries 移除远端已删章节的孤儿记录');
    eq(fs.existsSync(ch2Path), true, '清理孤儿记录绝不删除本地已下载章节文件');

    const bomReordRoot = folder('px16-bom-reorder');
    const bomReordCore = new PxCore({ outputRoot: bomReordRoot, saveUrlNote: false });
    const bomReordDir = bomReordCore.writer.seriesDir('作者', '1', '重排系列', '17');
    const oldChPath = bomReordCore.writer.chapterPathInDir(bomReordDir, 1, '旧标题');
    fs.writeFileSync(oldChPath, '\uFEFF第1话 旧标题\r\n\r\n正文。\r\n', 'utf8');
    bomReordCore.writer.manifest.series['17'] = {
      title: '重排系列', author: '作者', userId: '1', dir: bomReordCore.writer.relative(bomReordDir), count: 1,
      files: [{ id: '10', order: 1, title: '旧标题', file: bomReordCore.writer.relative(oldChPath) }],
    };
    bomReordCore.api = {
      async seriesAll() { return { meta: { id: '17', title: '重排系列', userId: '1', userName: '作者', publishedContentCount: 2, latestNovelId: '10', lastPublishedTimestamp: 1 }, chapters: [{ id: '9', order: 1 }, { id: '10', order: 2 }] }; },
      async novel(id) { return { id, title: id === '9' ? '序幕' : '旧标题', userId: '1', userName: '作者', content: '新正文', tags: [] }; },
    };
    await bomReordCore.downloadSeries('17');
    const movedPath = bomReordCore.writer.safePath(bomReordCore.writer.manifest.series['17'].files.find((f) => f.id === '10').file);
    eq(fs.readFileSync(movedPath, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)[0], '第2话 旧标题', 'downloadSeries 重排兼容 UTF-8 BOM 首行更新');

    const renNovelRoot = folder('px16-novel-rename');
    const renNovelCore = new PxCore({ outputRoot: renNovelRoot, saveUrlNote: false });
    let novelTitle16 = '旧单篇名';
    renNovelCore.api = {
      async novel() { return { id: '88', title: novelTitle16, userId: '1', userName: '作者', content: '内容', tags: [] }; },
    };
    const oldNovelRes = await renNovelCore.downloadNovel('88');
    novelTitle16 = '新单篇名';
    renNovelCore.clearNovel('88');
    const newNovelRes = await renNovelCore.downloadNovel('88');
    eq([fs.existsSync(oldNovelRes.file), fs.existsSync(newNovelRes.file)], [false, true], 'downloadNovel 强制重抓改名后归档旧文件');
    eq(fs.readdirSync(path.dirname(newNovelRes.file)).some((f) => f.endsWith('.bak')), true, 'downloadNovel 改名归档生成 .bak');

    // 16.8 核心引擎边界：chapters.js、transforms.js、zh-convert.js
    const looseChs = chapters.chapterEntries(['', '第一章惊变！！', '', '第二章归来……', '', '第三章真的吗？！', '']);
    eq(looseChs.length, 3, 'looseChapterTail 支持结尾连续 ！！/……/？！ 标题');
    const volWarn = chapters.chapterGaps(['第一卷', '第一章 A', '第二章 B', '第三章 C', '第二卷', '第二章 D']);
    eq(volWarn.warnings.some((w) => w.includes('第2卷从第2章起')), true, 'chapterGaps 提示独立编号次卷非第1章起');
    eq(transforms.quoteIssues('He lived in the ’90s ’cause ’em loved it.'), [], 'quoteIssues 豁免英文词首省略撇号');
    eq(transforms.quoteIssues('孤立的右引号’在这里'), ['’ 缺开引号 ×1'], 'quoteIssues 不放过中文孤立右单引号');
    eq(t2s('晾乾的衣服放在烘乾机旁，他怀揣著《秘笈》，李白著《蜀道难》'), '晾干的衣服放在烘干机旁，他怀揣着《秘笈》，李白著《蜀道难》', 'zh-convert 晾乾的/烘乾机/怀揣著转正确且保留李白著');
  }

  // ── 17. v0.20.11 公共 HTTP 层、抓取缺陷修复、引擎边界与性能优化回归 ──
  {
    const { parseRetryAfter } = require('../src/engine/proxy');
    const { requestHttpBuffer } = require('../src/engine/http');
    const { Fetcher: PxFetcher } = require('../src/engine/pixiv/fetcher');
    const { extractThread: extC18, filterFollowupChapters: filterC18, parseEntries: parseC18 } = require('../src/engine/cool18/parse');
    const { Cool18Core: C18Core } = require('../src/engine/cool18/core');
    const { PixivCore: PxCore17 } = require('../src/engine/pixiv/index');
    const { readDocLines, findTabViewColumn } = require('../src/core/doc');
    const { MODES, t2s: t2s17, convertLines: conv17 } = require('../src/engine/zh-convert');
    const { BatchProcessor: Batch17 } = require('../src/service/batch');

    // 17.1 parseRetryAfter 支持纯数字秒与 RFC HTTP-date，并正确夹紧边界与拒绝非法值
    eq(parseRetryAfter('10', { minMs: 2000, maxMs: 60000 }), 10000, 'parseRetryAfter 整数秒解析');
    eq(parseRetryAfter('1', { minMs: 5000, maxMs: 60000 }), 5000, 'parseRetryAfter 低于 minMs 自动抬升');
    eq(parseRetryAfter('999', { minMs: 2000, maxMs: 60000 }), 60000, 'parseRetryAfter 超出 maxMs 自动截断');
    eq(parseRetryAfter('0'), null, 'parseRetryAfter 0 秒返回 null');
    eq(parseRetryAfter('invalid-date'), null, 'parseRetryAfter 非法文本返回 null');
    const futureDate = new Date(Date.now() + 12000).toUTCString();
    const parsedFuture = parseRetryAfter(futureDate, { minMs: 2000, maxMs: 60000 });
    eq(parsedFuture >= 8000 && parsedFuture <= 13000, true, 'parseRetryAfter 支持 RFC HTTP-date 格式');
    eq(parseRetryAfter(new Date(Date.now() - 5000).toUTCString()), null, 'parseRetryAfter 过期 HTTP-date 返回 null');

    // 17.2 requestHttpBuffer 直连与 302 透传
    const httpMod = require('http');
    const srv17 = httpMod.createServer((req, res) => {
      if (req.url === '/redir') {
        res.writeHead(302, { Location: '/ok' });
        res.end('redirect body');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('hello-http');
    });
    await new Promise((r) => srv17.listen(0, '127.0.0.1', r));
    const port17 = srv17.address().port;
    try {
      const redirRes = await requestHttpBuffer('http://127.0.0.1:' + port17 + '/redir', { acceptRedirects: true });
      eq([redirRes.status, redirRes.location, redirRes.buffer.length], [302, '/ok', 0], 'requestHttpBuffer acceptRedirects 立即返回跳转且不读正文');
      const okRes = await requestHttpBuffer('http://127.0.0.1:' + port17 + '/ok', {});
      eq([okRes.status, okRes.buffer.toString('utf8')], [200, 'hello-http'], 'requestHttpBuffer 正常直连读取正文');
    } finally {
      await new Promise((r) => srv17.close(r));
    }

    // 17.3 Pixiv Fetcher: 并发排队响应取消 + HTTP 200 非 JSON HTML 分类提示
    const qf = new PxFetcher({ concurrency: 1, intervalMs: 200 });
    const ac17 = new AbortController();
    qf._active = 1;
    qf.signal = ac17.signal;
    const waitAcq = qf._acquire();
    eq(qf._queue.length, 1, 'Pixiv Fetcher 满并发时进入等待队列');
    ac17.abort();
    await assert.rejects(waitAcq, /已取消/); pass++;
    eq(qf._queue.length, 0, 'Pixiv Fetcher 取消后从等待队列移出句柄');

    const hf = new PxFetcher({ maxRetries: 0 });
    hf._request = async () => ({ status: 200, headers: { 'content-type': 'text/html' }, text: '<html><body>Challenge</body></html>', json: null });
    await assert.rejects(() => hf.getJson('https://www.pixiv.net/ajax/novel/1'), (e) => e.kind === 'blocked' && /非 JSON 页面/.test(e.message)); pass++;
    hf._request = async () => ({ status: 200, headers: { 'content-type': 'text/html' }, text: '<html><body>Please login</body></html>', json: null });
    await assert.rejects(() => hf.getJson('https://www.pixiv.net/ajax/novel/1'), (e) => e.kind === 'api' && /非 JSON 页面/.test(e.message)); pass++;

    // 17.4 cool18: uid='0' 匿名回复不误判同楼主 + 跨站 URL 过滤 + 非主帖反查主帖插队与跟帖树去重筛选
    const anonThread = extC18('<html><h1 class="main-title">【匿名书】第1章</h1><div class="sender">送交者: <a>路人甲</a></div><pre>　　正文。</pre><script>var info={"uid":"0"};</script></html>');
    eq(anonThread.uid, '', 'cool18 extractThread 过滤无效 uid=0');
    const validThread = extC18('<html><h1 class="main-title">【实名书】第1章</h1><div class="sender">送交者: <a href="?uid=8899">作者乙</a></div><pre>　　正文。</pre></html>');
    eq(validThread.uid, '8899', 'cool18 extractThread 提取有效非零发帖者 uid');
    const filteredAnon = filterC18([
      { tid: 2, uid: '0', username: '匿名网友', subject: '水贴回复', size: 800 },
      { tid: 3, uid: '0', username: '另一匿名', subject: '【匿名书】第2章', size: 2000 },
    ], { tid: 1, uid: '0', author: '路人甲', title: '【匿名书】第1章' });
    eq(filteredAnon.links.map((x) => x.tid), [3], 'cool18 filterFollowupChapters 不把 uid=0 互判为同楼主');

    const ignoredLogs = [];
    const c18Entries = parseC18([
      'https://example.com/forum?tid=123456',
      'https://www.cool18.com/bbs4/index.php?app=forum&act=threadview&tid=222222',
      'https://www.6park.com/news/index.php?tid=333333',
      'tid=444444',
    ].join('\n'), (m) => ignoredLogs.push(m));
    eq(c18Entries.map((u) => u.match(/tid=(\d+)/)[1]), ['222222', '333333', '444444'], 'cool18 parseEntries 屏蔽外部站点 tid 并保留 cool18/6park/裸 tid');
    eq(ignoredLogs.some((l) => l.includes('[忽略]')), true, 'cool18 parseEntries 记录被忽略的外部链接');

    const c18Order = [];
    const c18Log = [];
    const c18RootHtml = '<html><h1 class="main-title">【主帖书】(1-1)</h1><div>送交者: <a>楼主X</a></div><div id="content-section"><pre>　　第一章正文。</pre></div><ul class="thread-list"></ul></html>';
    const c18Sub1Html = '<html><h1 class="main-title">续篇一</h1><div>送交者: <a>热心人A</a></div><div id="content-section"><pre>　　子帖一。</pre></div><input name="rootid" value="500"><ul class="thread-list"></ul></html>';
    const c18Sub2Html = '<html><h1 class="main-title">续篇二</h1><div>送交者: <a>热心人B</a></div><div id="content-section"><pre>　　子帖二。</pre></div><input name="rootid" value="500"><ul class="thread-list"></ul></html>';
    const c18Sub3Html = '<html><h1 class="main-title">【主帖书】第2章</h1><div>送交者: <a>楼主X</a></div><div id="content-section"><pre>　　第二章正文。</pre></div><input name="rootid" value="500"><ul class="thread-list"></ul></html>';
    const c18Tree = JSON.stringify([
      { tid: 501, uid: '11', username: '热心人A', subject: '续篇一', size: 1600 },
      { tid: 502, uid: '12', username: '热心人B', subject: '续篇二', size: 1600 },
      { tid: 503, uid: '99', username: '楼主X', subject: '【主帖书】第2章', size: 1600 },
    ]);
    const c18Core17 = new C18Core({
      outputRoot: folder('c18-v17'),
      delayMs: 0,
      log: (m) => c18Log.push(m),
      fetchPage: async (url) => {
        if (url.includes('act=achildlist&tid=500')) return c18Tree;
        const tid = url.match(/tid=(\d+)/)[1];
        c18Order.push(tid);
        if (tid === '500') return c18RootHtml;
        if (tid === '501') return c18Sub1Html;
        if (tid === '502') return c18Sub2Html;
        return c18Sub3Html;
      },
    });
    const c18Res17 = await c18Core17.scrape(['https://www.cool18.com/bbs4/index.php?app=forum&act=threadview&tid=501'], { deep: true });
    eq(c18Order[0] + ',' + c18Order[1], '501,500', 'cool18 非主帖发现 rootTid 后立即插队优先抓取主帖');
    eq(c18Res17.count >= 2, true, 'cool18 非主帖反查主帖正常抓回后续章节');
    eq(c18Log.filter((m) => m.includes('发现 ')).length <= 1, true, 'cool18 跟帖树对非主帖仅筛选一次不刷屏');

    // 17.5 PixivCore: 强制标记 API 异常保留供重试、归档防撞名 + 重排失败回滚保留 BOM + >4KB 跳过空壳读盘
    const pxForceRoot = folder('px17-force');
    const pxForceCore = new PxCore17({ outputRoot: pxForceRoot, saveUrlNote: false });
    pxForceCore.api = {
      async novel() { throw new Error('网络中断'); },
      async seriesAll() { throw new Error('接口失败'); },
    };
    pxForceCore.clearNovel('101');
    pxForceCore.clearSeries('202');
    await assert.rejects(() => pxForceCore.downloadNovel('101'), /网络中断/); pass++;
    await assert.rejects(() => pxForceCore.downloadSeries('202'), /接口失败/); pass++;
    eq([pxForceCore.forceNovels.has('101'), pxForceCore.forceSeries.has('202')], [true, true], 'PixivCore API 断网时保留强制重抓标记以便重试生效');
    pxForceCore.api = {
      async novel() { return { id: '101', title: '单篇', userId: '1', userName: '作者', content: '新内容', tags: [] }; },
      async seriesAll() { return { meta: { id: '202', title: '系列', userId: '1', userName: '作者', publishedContentCount: 0 }, chapters: [] }; },
    };
    await pxForceCore.downloadNovel('101');
    await pxForceCore.downloadSeries('202');
    eq([pxForceCore.forceNovels.has('101'), pxForceCore.forceSeries.has('202')], [false, false], 'PixivCore 进入写盘阶段后清理强制重抓标记');

    const pxBomRoot = folder('px17-bom-rollback');
    const pxBomCore = new PxCore17({ outputRoot: pxBomRoot, saveUrlNote: false });
    const pxBomDir = pxBomCore.writer.seriesDir('作者', '1', '回滚系列', '303');
    const ch1Bom = pxBomCore.writer.chapterPathInDir(pxBomDir, 1, '甲');
    fs.writeFileSync(ch1Bom, '\uFEFF第1话 甲\r\n\r\n正文甲。\r\n', 'utf8');
    fs.writeFileSync(ch1Bom.replace(/\.txt$/i, '.meta.json'), '{"series":{"order":1}}', 'utf8');
    pxBomCore.writer.manifest.series['303'] = {
      title: '回滚系列', author: '作者', userId: '1', dir: pxBomCore.writer.relative(pxBomDir), count: 1,
      files: [{ id: '1', order: 1, title: '甲', file: pxBomCore.writer.relative(ch1Bom) }],
    };
    pxBomCore.api = {
      async seriesAll() { return { meta: { id: '303', title: '回滚系列', userId: '1', userName: '作者', publishedContentCount: 2 }, chapters: [{ id: '9', order: 1 }, { id: '1', order: 2 }] }; },
      async novel() { return { id: '9', title: '序', userId: '1', userName: '作者', content: '新内容', tags: [] }; },
    };
    // 注入 saveText 第二次（写 .meta.json）抛错，触发回滚
    const origSaveText = pxBomCore.writer.saveText.bind(pxBomCore.writer);
    let saveCalls = 0;
    pxBomCore.writer.saveText = (f, t, opts) => {
      if (String(f).endsWith('.meta.json')) {
        saveCalls++;
        if (saveCalls === 1) throw new Error('模拟 meta 写入失败');
      }
      return origSaveText(f, t, opts);
    };
    await pxBomCore.downloadSeries('303');
    const restoredContent = fs.readFileSync(ch1Bom, 'utf8');
    eq(restoredContent.charCodeAt(0) === 0xFEFF && restoredContent.includes('第1话 甲'), true, 'downloadSeries 重排失败回滚保留 UTF-8 BOM');

    // >4KB 已存章节跳过 readFileSync 空壳检测
    const pxBigRoot = folder('px17-skip-read');
    const pxBigCore = new PxCore17({ outputRoot: pxBigRoot, saveUrlNote: false });
    const pxBigDir = pxBigCore.writer.seriesDir('作者', '1', '长系列', '404');
    const bigChPath = pxBigCore.writer.chapterPathInDir(pxBigDir, 1, '长章');
    const bigMergedPath = path.join(pxBigDir, '_合并.txt');
    fs.writeFileSync(bigChPath, '第1话 长章\r\n\r\n' + '正文'.repeat(2500), 'utf8');
    fs.writeFileSync(bigMergedPath, '已合并\r\n', 'utf8');
    pxBigCore.writer.manifest.series['404'] = {
      title: '长系列', author: '作者', userId: '1', dir: pxBigCore.writer.relative(pxBigDir), count: 1,
      mergedFile: pxBigCore.writer.relative(bigMergedPath),
      files: [{ id: '1', order: 1, title: '长章', file: pxBigCore.writer.relative(bigChPath) }],
    };
    pxBigCore.api = {
      async seriesAll() { return { meta: { id: '404', title: '长系列', userId: '1', userName: '作者', publishedContentCount: 1 }, chapters: [{ id: '1', order: 1 }] }; },
      async novel() { throw new Error('不应重下已有长章'); },
    };
    const origReadFileSync = fs.readFileSync;
    let bigChReads = 0;
    fs.readFileSync = function (p, ...rest) {
      if (String(p) === bigChPath) bigChReads++;
      return origReadFileSync.call(this, p, ...rest);
    };
    try {
      const bigRes = await pxBigCore.downloadSeries('404');
      eq([bigRes.skipped, bigChReads], [1, 0], 'downloadSeries >4KB 已存章节跳过空壳 readFileSync');
    } finally {
      fs.readFileSync = origReadFileSync;
    }

    // 17.6 ScrapeManager.snapshot 0/N 显示 + pixivSetCookie 拦截换行与过短 PHPSESSID
    const snapRoot = folder('px17-snap');
    fs.writeFileSync(path.join(snapRoot, 'pixiv-manifest.json'), JSON.stringify({
      novels: {},
      series: { '1': { title: '失败系列', author: 'A', count: 10, files: [] } },
    }), 'utf8');
    const { ScrapeManager: SM17 } = load('src/service/scrape.js', {
      vscode: {
        workspace: { getConfiguration: () => ({ get: (_k, d) => d, inspect: () => undefined }) },
        window: { createOutputChannel: () => ({ appendLine() {}, show() {}, dispose() {} }) },
      },
    });
    const sm17 = new SM17({ subscriptions: [], globalState: { get: () => [], update: async () => {} } });
    sm17.pixivOutputRoot = () => snapRoot;
    sm17.cool18OutputRoot = () => snapRoot;
    eq(sm17.snapshot().series[0].count, '0/10', 'ScrapeManager.snapshot 对 0/N 未抓完系列保留进度格式');

    const ckErrors = [];
    let ckInput = 'PHPSESSID=1234567890abcdef\r\nevil=1';
    const ckCmds = {};
    load('src/commands/scrape.js', {
      vscode: {
        window: { showInputBox: async () => ckInput, showErrorMessage: async (m) => ckErrors.push(m), showWarningMessage: async () => {}, showInformationMessage: async () => {} },
      },
      '../service/scrape': {},
    }).registerScrapeCommands({ reg: (n, fn) => { ckCmds[n] = fn; }, panel: { postScrapeState() {} }, scrape: { setCookie: async () => { throw new Error('不应保存非法 Cookie'); } } });
    await ckCmds.pixivSetCookie();
    eq(ckErrors.some((m) => /换行或控制字符/.test(m)), true, 'pixivSetCookie 拦截换行注入');
    ckErrors.length = 0;
    ckInput = 'PHPSESSID=short123';
    await ckCmds.pixivSetCookie();
    eq(ckErrors.some((m) => /不像 PHPSESSID/.test(m)), true, 'pixivSetCookie 拦截过短 PHPSESSID 值');

    // 17.7 chapters.js 真实卷号警告 + transforms.js ’00s/’n’ 豁免 + zh-convert 乾瘦/乾爽/乾躁/乾飯
    const realVolWarn = chapters.chapterGaps(['序卷', '第一章', '第二章', '第一卷', '第一章', '第二章', '第三章', '第三卷', '第二章']);
    eq(realVolWarn.warnings.some((w) => w.includes('第3卷从第2章起')), true, 'chapterGaps 无编号卷后的次卷警告使用真实卷号');
    eq(transforms.quoteIssues('In the ’00s and ’10s, Rock ’n’ roll thrived.'), [], 'quoteIssues 豁免 ’00s/’10s 与 Rock ’n’ roll');
    eq(t2s17('他显得乾瘦，天气乾爽，皮肤乾躁，桌上有一碗乾飯。'), '他显得干瘦，天气干爽，皮肤干躁，桌上有一碗干饭。', 'zh-convert 正确转换 乾瘦/乾爽/乾躁/乾飯');
    eq(conv17(['著書乾坤'], { mode: MODES.STRICT }).lines[0], '著书乾坤', 'zh-convert strict 模式跳过全文基调预扫描后仍精确转换');

    // 17.8 readDocLines / findTabViewColumn / 大文件 merge 后台 + 版本变动拦截 / Batch 即时取消 / Panel refresh scope
    eq(readDocLines({ lineCount: 0, getText: () => { throw new Error('不应读取'); } }), [], 'readDocLines 空文档直接返回 []');
    eq(readDocLines({ lineCount: 3, getText: () => 'a\r\nb\rc' }), ['a', 'b', 'c'], 'readDocLines 优先 getText 单次切分兼容 CRLF/CR');
    eq(findTabViewColumn({ toString: () => 'file:///t.txt' }, { all: [{ viewColumn: 2, tabs: [{ input: { uri: { toString: () => 'file:///t.txt' } } }] }] }), 2, 'doc.findTabViewColumn 精准返回标签所在栏位');

    const orgCmds17 = {};
    const orgWarns17 = [];
    const bigMergeDoc = {
      uri: { scheme: 'file', toString: () => 'file:///bigmerge.txt' },
      eol: 1, version: 1, isClosed: false, lineCount: 9000,
      getText: () => Array(9000).fill('  正文').join('\n'),
      lineAt: () => ({ text: '  正文' }),
    };
    const orgLoaded17 = load('src/commands/organize.js', {
      vscode: {
        EndOfLine: { CRLF: 2, LF: 1 },
        ProgressLocation: { Notification: 1 },
        window: {
          withProgress: async (_o, fn) => fn(),
          showWarningMessage: async (m) => orgWarns17.push(m),
          showErrorMessage: async (m) => orgWarns17.push(m),
          showInformationMessage: async () => {},
        },
        workspace: { applyEdit: async () => true },
        WorkspaceEdit: function () { this.replace = () => {}; },
        Range: function () {},
      },
      '../core/editor': {
        isDocEditor: () => true,
        docLines: (d) => d.getText().split(/\r\n|\n|\r/),
        docText: (d) => d.getText(),
        eolOf: () => '\n',
        applyLines: async () => true,
        noDoc: () => {},
      },
      '../engine/analysis-worker': {
        isLargeDocument: () => true,
        AnalysisWorker: function () {
          this.run = async (kind) => {
            eq(kind, 'merge', '大文件 merge 走后台 AnalysisWorker');
            bigMergeDoc.version = 2; // 模拟后台执行期间文档被编辑
            return { lines: ['  正文'], merged: 1, paragraphs: 1, indentParagraphs: 1 };
          };
          this.dispose = () => {};
        },
      },
    });
    orgLoaded17.registerOrganizeCommands({
      reg: (n, fn) => { orgCmds17[n] = fn; },
      panel: { editor: () => ({ document: bigMergeDoc }) },
      checker: {},
      cfg: () => ({ get: (_k, d) => d }),
    });
    await orgCmds17.merge();
    eq(orgWarns17.some((m) => /文档内容已变化/.test(m)), true, '大文件 merge 后台期间版本变动中止写回');
    orgLoaded17.disposeOrganize();

    // BatchProcessor 大文件取消立即 dispose worker
    const bDir17 = folder('batch17-cancel');
    fs.writeFileSync(path.join(bDir17, 'huge.txt'), 'a'.repeat(520000), 'utf8');
    let workerDisposed = false;
    const { BatchProcessor: MockBatch17 } = load('src/service/batch.js', {
      '../engine/analysis-worker': {
        AnalysisWorker: function () {
          let rejPending;
          this.run = () => new Promise((_res, rej) => { rejPending = rej; });
          this.dispose = () => {
            workerDisposed = true;
            if (rejPending) rejPending(new Error('分析器已关闭'));
          };
        },
      },
    });
    const bAc17 = new AbortController();
    const bp17 = new MockBatch17();
    const bPromise = bp17.processFolder(bDir17, { signal: bAc17.signal });
    setTimeout(() => bAc17.abort(), 30);
    const bRes17 = await bPromise;
    eq([workerDisposed, !!bRes17.cancelled, bRes17.errors.length], [true, true, 0], 'BatchProcessor 取消大文件任务时立即 dispose worker 且不计入错误');

    // PanelManager: refresh({ scope: 'scrape' }) 不重扫目录，且 update 复用缓存 enriched num
    let updateCalls17 = 0;
    let scrapeCalls17 = 0;
    const pDoc17 = { version: 1, lineCount: 2, isClosed: false, fileName: 'a.txt', isDirty: false, uri: { toString: () => 'file:///a.txt' }, getText: () => '第一章 始\n正文' };
    const pEd17 = { document: pDoc17, selection: { active: { line: 0 } } };
    const pMsgs17 = [];
    const { PanelManager: PM17 } = load('src/ui/panel.js', {
      vscode: {
        window: {
          activeTextEditor: pEd17,
          createStatusBarItem: () => ({ show() {}, hide() {} }),
          createOutputChannel: () => ({ appendLine() {}, show() {} }),
        },
        workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
        commands: { executeCommand: async () => {} },
        StatusBarAlignment: { Right: 1 },
      },
      '../service/scrape': { parseCool18Entries: () => [], parsePixivInput: () => [] },
    });
    const pm17 = new PM17({ subscriptions: [] }, { appliesTo: () => true, counts: () => ({ ws: 0, mid: 0, short: 0, quote: 0, ready: true }) }, { log() {} });
    pm17.panel = { webview: { postMessage: (m) => pMsgs17.push(m) } };
    pm17.postScrapeState = () => { scrapeCalls17++; };
    await pm17.update();
    const cached17 = pm17.chapterCache.get(pDoc17);
    eq(Array.isArray(cached17 && cached17.enriched) && cached17.enriched[0].num === 1, true, 'PanelManager update 缓存预计算章节编号 num');
    const origUpdate17 = pm17.update.bind(pm17);
    pm17.update = async () => { updateCalls17++; return origUpdate17(); };
    await pm17.handle({ command: 'refresh', scope: 'scrape' });
    eq([updateCalls17, scrapeCalls17], [0, 1], 'PanelManager refresh(scope=scrape) 仅刷新抓取状态不重扫目录');
    await pm17.handle({ command: 'refresh' });
    eq([updateCalls17, scrapeCalls17], [1, 2], 'PanelManager 无 scope refresh 仍全量刷新');
  }

  // ── 18. v0.20.12 全面审查、线上抓取缺陷、核心边界与主题宿主回归 ──
  {
    const c18P = require('../src/engine/cool18/parse');
    const { buildMergedName: buildM18 } = require('../src/engine/cool18/core');
    const { Fetcher: PxF18 } = require('../src/engine/pixiv/fetcher');
    const { Api: PxApi18 } = require('../src/engine/pixiv/api');
    const { renderContent: render18 } = require('../src/engine/pixiv/render');
    const { PixivCore: PxCore18 } = require('../src/engine/pixiv/index');
    const { requestHttpBuffer: reqBuf18 } = require('../src/engine/http');
    const { t2s: t2s18 } = require('../src/engine/zh-convert');

    // 18.1 cool18 parse: tid 词界、外部/管理链接过滤、跨板块 board、多章顿号与圆括号纯中文序号、礼物/无内容过滤
    eq(c18P.parseEntries('https://www.cool18.com/bbs4/index.php?uptid=111111&rootid=222222&postid=333333'), [], 'parseEntries 不误配 uptid/rootid/postid');
    eq(c18P.isCool18ish('foo?uptid=123'), false, 'isCool18ish 不误配 uptid=');
    const noisyThread18 = c18P.extractThread(
      '<html><h1 class="main-title">【测试】</h1><pre>　　正文。' +
      '<a href="https://evil.example/a?tid=999999">外部假链</a>' +
      '<a href="index.php?app=sys&act=threadmanage&tid=888888">[版主管理]</a>' +
      '<a href="https://www.cool18.com/bbs6/index.php?app=forum&act=threadview&tid=777777">跨板下一章</a>' +
      '<a href="index.php?app=forum&act=threadview&tid=666666">同板章</a>' +
      '</pre></html>'
    );
    eq(noisyThread18.links, [{ tid: 777777, text: '跨板下一章', board: 'bbs6' }, { tid: 666666, text: '同板章' }], 'extractThread 过滤外部与管理链接并仅对非默认板块附加 board');
    eq(noisyThread18.body.includes('外部假链'), true, 'bodyToText 保留外部普通链接文字不误删');
    eq(
      c18P.bodyToText('第1章 开始\n　　第一段\n硬换行。\n\n第2章 续\n　　第二段。'),
      '第1章 开始\n　　第一段硬换行。\n第2章 续\n　　第二段。',
      'bodyToText 将全角缩进帖中的空行识别为段落边界，避免无缩进章节标题粘连且保留单换行合并'
    );

    eq(c18P.chapterKey('我妈说这次是我故意报复（第六、七章）[原创]', 1), [0, 6, 0, 1, 7], 'chapterKey 解析顿号双章（第六、七章）');
    eq(c18P.chapterKey('【测试】第1、2、3章', 2), [0, 1, 0, 2, 3], 'chapterKey 解析多章列举第1、2、3章');
    eq(c18P.chapterKey('【某书】（一）', 3), [0, 1, 0, 3, 1], 'chapterKey 解析圆括号中文单章（一）');
    eq(c18P.chapterKey('【某书】（三下）', 4), [0, 3, 3, 4, 3], 'chapterKey 解析圆括号中文带部序（三下）');
    eq(c18P.chapterKey('【某书】（一-三）', 5), [0, 1, 0, 5, 3], 'chapterKey 解析圆括号中文区间（一-三）');
    eq(c18P.chapterKey('【一念永恒】', 6)[0], 1e9, 'chapterKey 不误把【】书名中文数字当章号');

    const giftFilt = c18P.filterFollowupChapters([
      { tid: '1', uid: '10', username: '读者A', size: '71', subject: '(^-^) 安全地带 给 楼主 赠送一双高跟鞋！' },
      { tid: '2', uid: '20', username: '楼主', size: '0', subject: '圣诞快乐！ (无内容)' },
      { tid: '3', uid: '20', username: '楼主', size: '5000', subject: '【正书】第2章' },
    ], { tid: '100', uid: '20', author: '楼主', title: '【正书】第1章' });
    eq(giftFilt.links.map((x) => x.tid), [3], 'filterFollowupChapters 过滤赠送礼物与无内容跟帖');

    // 18.2 cool18 core: buildMergedName 保留含空格英文作者名、剥除孤立 [ 与无括号区间
    eq(buildM18([{ key: [0, 1, 0, 1, 3], t: { title: '【青春猪头少年】（1-3）作者：none wn『独爱』', author: 'up' }, url: '' }]), '青春猪头少年【1-3】作者：none_wn.txt', 'buildMergedName 保留含空格英文作者名 none wn');
    eq(buildM18([{ key: [0, 1, 0, 1, 6], t: { title: '**辞旧迎新**[暗黑高校 番外篇（6完）', author: 'pig' }, url: '' }]), '暗黑高校_番外篇【完】作者：pig.txt', 'buildMergedName 剥除双星活动前缀后的孤立半边 [');
    eq(buildM18([{ key: [0, 56, 0, 1, 95], t: { title: '妻瞒洛城风云 56-95章 作者：MUSE ［完本］', author: 'up' }, url: '' }]), '妻瞒洛城风云【完】作者：MUSE.txt', 'buildMergedName 剥除无括号范围 56-95章');

    // 18.3 Pixiv fetcher: 代理第 1 次连接错误保持代理重试，连续失败才翻转通道
    {
      const f18 = new PxF18({ proxy: 'http://127.0.0.1:7897', maxRetries: 2, intervalMs: 200 });
      const usedFlags = [];
      f18._request = async () => {
        usedFlags.push(f18._useProxy);
        throw new Error('ECONNRESET');
      };
      const origSleep = require('../src/engine/async').sleep;
      const fastFetcher = load('src/engine/pixiv/fetcher.js', {
        '../async': { sleep: async () => {} },
      });
      const ff = new fastFetcher.Fetcher({ proxy: 'http://127.0.0.1:7897', maxRetries: 2, intervalMs: 200 });
      ff._request = async () => {
        usedFlags.push(ff._useProxy);
        throw new Error('ECONNRESET');
      };
      await assert.rejects(() => ff.getJson('https://www.pixiv.net/ajax/novel/1'), /网络失败/); pass++;
      eq(usedFlags, [true, true, false], 'Pixiv Fetcher 代理首轮抖动不立刻切直连，连续失败才翻转');
      void f18; void origSleep;
    }

    // 18.4 Pixiv api: restricted 标记与 seriesAll 以 minOrder <= 1 收敛不因 publishedContentCount 偏小漏章
    {
      const fakeApiF = {
        async getJson(url) {
          if (url.includes('/ajax/novel/series/555')) {
            return { id: '555', title: '受限测试', userId: '1', userName: '作者', publishedContentCount: 30 };
          }
          if (url.includes('last_order=2')) {
            return { page: { seriesContents: [
              { id: '1', series: { id: 555, viewableType: 3, contentOrder: 1 }, title: '公开第1话', textLength: 500 },
            ] } };
          }
          return { page: { seriesContents: Array.from({ length: 30 }, (_, idx) => {
            const ord = 31 - idx;
            if (ord === 30) return { id: String(100 + ord), series: { id: 555, viewableType: 2, contentOrder: ord } };
            return { id: String(100 + ord), series: { id: 555, viewableType: 3, contentOrder: ord }, title: '话' + ord, textLength: 100 };
          }) } };
        },
      };
      const api18 = new PxApi18(fakeApiF);
      const pageRes = await api18.seriesContentPage('555', 0, 30);
      eq(pageRes[1].restricted, 'mypixiv', 'seriesContentPage 标记缺 title/textLength 的 viewableType=2 为 mypixiv');
      eq(pageRes[2].restricted, undefined, 'seriesContentPage 不误标 viewableType=3 (R-18)');
      const allRes = await api18.seriesAll('555');
      eq(allRes.chapters.length, 31, 'seriesAll 在 publishedContentCount 滞后时仍翻至 minOrder=1 不漏章');
    }

    // 18.5 Pixiv render: 大小写不敏感、双向嵌套、[uploadedimage] 兜底 URL
    eq(render18('[B:[I:粗斜]] [[RB:[b:漢字]>かんじ]] [b:[[rb:本字>读音]]] [JUMP:2]', { rubyKeep: true }).text, '粗斜 漢字（かんじ） 本字（读音） [→第2页]', 'Pixiv render 支持大小写不敏感与 [b:]/[[rb:]] 双向嵌套');
    eq(render18('[uploadedimage:42]', { embeddedImages: { '42': { urls: { customSize: 'https://i.pximg.net/custom.jpg' } } } }).text, '［内嵌插图］https://i.pximg.net/custom.jpg', 'Pixiv render 内嵌图片兜底取 urls 中首个 https URL');

    // 18.6 Pixiv index: 预跳过 restricted 不触发熔断 + 占位文案 + 旧版无 latestNovelId 检出替换
    {
      const rRoot = folder('px18-restricted');
      const rCore = new PxCore18({ outputRoot: rRoot, saveUrlNote: false });
      const fetchedNovels = [];
      rCore.api = {
        async seriesAll() {
          return {
            meta: { id: '777', title: '混合受限', userId: '1', userName: '作者', publishedContentCount: 4 },
            chapters: [
              { id: '1', order: 1, restricted: 'mypixiv' },
              { id: '2', order: 2, restricted: 'private' },
              { id: '3', order: 3, restricted: 'mypixiv' },
              { id: '4', order: 4 },
            ],
          };
        },
        async novel(id) {
          fetchedNovels.push(id);
          return { id, title: '公开第四话', userId: '1', userName: '作者', content: '公开正文。', tags: [] };
        },
      };
      const rRes = await rCore.downloadSeries('777');
      eq([fetchedNovels, rRes.saved, rRes.failures.length], [['4'], 1, 3], 'downloadSeries 预跳过 restricted 章节不请求接口且不触发熔断');
      const mergedTxt = fs.readFileSync(rRes.mergedFile, 'utf8');
      eq(mergedTxt.includes('好P友限定或非公开章节'), true, 'writeMerged 对 restricted 章节写入准确占位文案');

      // 旧版无 latestNovelId 通过 entry.files 尾章 ID 检出同章数替换
      const legUpdRoot = folder('px18-legupd');
      const luCore = new PxCore18({ outputRoot: legUpdRoot, saveUrlNote: false });
      const luDir = luCore.writer.seriesDir('作者', '1', '旧清单', '888');
      const luF1 = luCore.writer.chapterPathInDir(luDir, 1, '旧1');
      fs.writeFileSync(luF1, '第1话 旧1\r\n\r\n正文1\r\n', 'utf8');
      luCore.writer.manifest.series['888'] = {
        title: '旧清单', author: '作者', userId: '1', dir: luCore.writer.relative(luDir), count: 1,
        files: [{ id: '10', order: 1, title: '旧1', file: luCore.writer.relative(luF1) }],
      };
      luCore.api = {
        async seriesMeta() { return { id: '888', title: '旧清单', userId: '1', userName: '作者', publishedContentCount: 1, latestNovelId: '11' }; },
        async seriesAll() { return { meta: { id: '888', title: '旧清单', userId: '1', userName: '作者', publishedContentCount: 1, latestNovelId: '11' }, chapters: [{ id: '11', order: 1 }] }; },
        async novel(id) { return { id, title: '新1', userId: '1', userName: '作者', content: '新正文', tags: [] }; },
      };
      const luUpd = await luCore.checkUpdates();
      eq(luUpd.updates.length, 1, 'checkUpdates 旧版无 latestNovelId 时借尾章 ID 检出同章数替换');
    }

    // 18.7 ScrapeManager.snapshot 按 fetchedAt 倒序排列
    {
      const snapRoot18 = folder('px18-snap-order');
      fs.writeFileSync(path.join(snapRoot18, 'pixiv-manifest.json'), JSON.stringify({
        novels: {},
        series: {
          old: { title: '老系列', author: 'A', count: 1, files: [{ id: '1' }], fetchedAt: '2026-01-01T00:00:00Z' },
          none: { title: '无时间', author: 'B', count: 1, files: [{ id: '2' }] },
          newer: { title: '新系列', author: 'C', count: 1, files: [{ id: '3' }], fetchedAt: '2026-12-01T00:00:00Z' },
        },
      }), 'utf8');
      const { ScrapeManager: SM18 } = load('src/service/scrape.js', {
        vscode: {
          workspace: { getConfiguration: () => ({ get: (_k, d) => d, inspect: () => undefined }) },
          window: { createOutputChannel: () => ({ appendLine() {}, show() {}, dispose() {} }) },
        },
      });
      const sm18 = new SM18({ subscriptions: [], globalState: { get: () => [], update: async () => {} } });
      sm18.pixivOutputRoot = () => snapRoot18;
      sm18.cool18OutputRoot = () => snapRoot18;
      eq(sm18.snapshot().series.map((s) => s.id), ['newer', 'old', 'none'], 'ScrapeManager.snapshot 已抓系列按 fetchedAt 倒序排列');
    }

    // 18.8 http.js 非默认端口保留 Host；transforms.js ’n’；chapters.js 双括号与第零卷；zh-convert 动词与食物干
    {
      const seenHosts = [];
      const http18 = require('http');
      const srv18 = http18.createServer((req, res) => {
        seenHosts.push(req.headers.host);
        res.writeHead(200);
        res.end('ok');
      });
      await new Promise((r) => srv18.listen(0, '127.0.0.1', r));
      const p18 = srv18.address().port;
      try {
        await reqBuf18('http://127.0.0.1:' + p18 + '/t', {});
        eq(seenHosts[0], '127.0.0.1:' + p18, 'requestHttpBuffer 非默认端口保留 Host:port');
      } finally {
        await new Promise((r) => srv18.close(r));
      }
      eq(transforms.quoteIssues('’n’ 流行于 ’90s，中文“测试”正常。'), [], 'quoteIssues 句首与中文旁的 ’n’ 不误报孤立引号');
      eq(chapters.unifyChapterNumbers(['【第1卷（上）】 第2章 启程']).lines[0], '【第一卷（上）】 第二章 启程', 'unifyChapterNumbers 一次转完【第1卷（上）】 第2章');
      const zVolWarn = chapters.chapterGaps(['第零卷', '第一章', '第二章', '第一卷', '第二章']);
      eq(zVolWarn.warnings.some((w) => w.includes('第1卷从第2章起')), true, 'chapterGaps 前卷仅 2 章时次卷从第 2 章起仍报警告');
      const zVolWarn2 = chapters.chapterGaps(['第一卷', '第一章', '第二章', '第三章', '第零卷', '第二章']);
      eq(zVolWarn2.warnings.some((w) => w.includes('第0卷从第2章起')), true, 'chapterGaps 正确使用第零卷真实卷号 0');
      eq(t2s18('他對著《秘笈》研究，她望著《家書》流淚，曹雪芹著《紅樓夢》'), '他对着《秘笈》研究，她望着《家书》流泪，曹雪芹著《红楼梦》', 'zh-convert 扩充书名号前动词并保护曹雪芹著');
      eq(t2s18('豆腐乾、葡萄乾、蘿蔔乾，把衣服弄乾、耗乾體力，大乾坤'), '豆腐干、葡萄干、萝卜干，把衣服弄干、耗干体力，大乾坤', 'zh-convert 转换豆腐乾/葡萄乾/蘿蔔乾/弄乾/耗乾并保留大乾坤');
    }

    // 18.9 commands/files.js & organize.js 优先使用 tabGroups 真实栏位；panel.js updateSeq 防乱序与跨来源预览
    {
      let renameShownOpts = null;
      const rDoc = { uri: { scheme: 'file', fsPath: path.join(root, 'ren18.txt'), toString: () => 'file:///ren18.txt' }, isDirty: false, isClosed: false };
      fs.writeFileSync(rDoc.uri.fsPath, 'hi');
      const rCmds = {};
      load('src/commands/files.js', {
        vscode: {
          Uri: { file: (p) => ({ fsPath: p, toString: () => 'file:///' + p }) },
          window: {
            tabGroups: { all: [{ viewColumn: 2, tabs: [{ input: { uri: rDoc.uri } }] }] },
            showInputBox: async () => 'ren18-new.txt',
            showInformationMessage: async () => {},
            showErrorMessage: async (m) => { throw new Error(m); },
            showWarningMessage: async () => {},
            showTextDocument: async (_d, o) => { renameShownOpts = o; return { document: _d }; },
          },
          workspace: {
            fs: { rename: async () => {} },
            openTextDocument: async (u) => ({ uri: u }),
          },
        },
        '../core/editor': { noDoc() {} },
      }).registerFileCommands({ reg: (n, fn) => { rCmds[n] = fn; }, panel: { editor: () => ({ document: rDoc, viewColumn: 1 }), scheduleUpdate() {} }, checker: {} });
      await rCmds.renameFile();
      eq(renameShownOpts && renameShownOpts.viewColumn, 2, 'renameFile 优先使用 tabGroups 真实栏位而非陈旧 viewColumn');

      let resolveFirst;
      const seqDoc1 = { version: 1, lineCount: 9000, isClosed: false, fileName: 'slow.txt', isDirty: false, uri: { toString: () => 'file:///slow.txt' }, lineAt: () => ({ text: '正文' }) };
      const seqDoc2 = { version: 1, lineCount: 1, isClosed: false, fileName: 'fast.txt', isDirty: false, uri: { toString: () => 'file:///fast.txt' }, getText: () => '第一章 快', lineAt: () => ({ text: '第一章 快' }) };
      let activeSeqEd = { document: seqDoc1, selection: { active: { line: 0 } } };
      const seqMsgs = [];
      const { PanelManager: Pm18 } = load('src/ui/panel.js', {
        vscode: {
          window: {
            get activeTextEditor() { return activeSeqEd; },
            createStatusBarItem: () => ({ show() {}, hide() {} }),
          },
          workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
          commands: { executeCommand: async () => {} },
          StatusBarAlignment: { Right: 1 },
        },
        '../service/scrape': { parseCool18Entries: c18P.parseEntries, parsePixivInput: require('../src/engine/pixiv/parseInput').parseInput },
      });
      const pm18 = new Pm18({ subscriptions: [] }, { canCheck: () => true, appliesTo: () => true, counts: () => ({ ws: 0, mid: 0, short: 0, quote: 0, ready: true }) }, { log() {} });
      pm18.panel = { webview: { postMessage: (m) => seqMsgs.push(m) } };
      pm18.analysis = { run: () => new Promise((res) => { resolveFirst = res; }), dispose() {} };
      const pSlow = pm18.update();
      activeSeqEd = { document: seqDoc2, selection: { active: { line: 0 } } };
      await pm18.update();
      resolveFirst([{ line: 0, title: '旧慢章', kind: 'chapter' }]);
      await pSlow;
      const updNames = seqMsgs.filter((m) => m.type === 'update').map((m) => m.fileName);
      eq(updNames, ['fast.txt'], 'PanelManager.update 使用 updateSeq 拦截过期慢任务覆盖');

      seqMsgs.length = 0;
      await pm18.handle({ command: 'scrapePreview', kind: 'cool18', text: 'https://www.pixiv.net/novel/123456' });
      eq(seqMsgs[0].state, 'warn', 'scrapePreview 在 cool18 粘贴 Pixiv 链接时提示切换来源');
      seqMsgs.length = 0;
      await pm18.handle({ command: 'scrapePreview', kind: 'pixiv', text: 'https://www.cool18.com/bbs4/index.php?tid=123456' });
      eq(seqMsgs[0].state, 'warn', 'scrapePreview 在 Pixiv 粘贴 cool18 链接时提示切换来源');
    }
  }

  // ── 19. v0.20.13 线上抓取修复、核心引擎边界与宿主精修回归 ──
  {
    const c19P = require('../src/engine/cool18/parse');
    const { Cool18Core: C19Core, buildMergedName: buildM19 } = require('../src/engine/cool18/core');
    const { parseInput: parseIn19 } = require('../src/engine/pixiv/parseInput');
    const { renderContent: render19 } = require('../src/engine/pixiv/render');
    const { Api: PxApi19 } = require('../src/engine/pixiv/api');
    const { PixivCore: PxCore19 } = require('../src/engine/pixiv/index');
    const { t2s: t2s19 } = require('../src/engine/zh-convert');

    // 19.1 cool18 bodyToText 无缩进+无 <p> 帖遇编辑尾注不泄 \x00 且正常清理
    const noIndentBody = c19P.bodyToText('第一段正文。\n第二段正文。贴主:abc于2026_12_25 7:43:45编辑', { cleanAds: true });
    eq(noIndentBody.includes('\x00'), false, 'bodyToText 无缩进帖遇贴主编辑尾注不泄露 NUL 字符');
    eq(noIndentBody, '第一段正文。\n第二段正文。', 'bodyToText 无缩进帖正常清除贴主编辑尾注');

    // 19.2 cool18 chapterKey 跨副标题范围、小数点完结尾缀、作者名与方括号标签数字防污染
    eq(c19P.chapterKey('【末日—母子传说】第二百三十三章 与母女同床~第二百四十三章 老爸驾到(1)', 1), [0, 233, 0, 1, 243], 'chapterKey 解析跨副标题中文范围');
    eq(c19P.chapterKey('【失踪的飞机杯BE线续写】（9.8-完结）作者：土御门', 2), [9, 8, 0, 2, 8], 'chapterKey 解析小数点卷节带完结尾巴');
    eq(c19P.chapterKey('【某短篇】（2.3上）', 3), [2, 3, 1, 3, 3], 'chapterKey 解析小数点卷节带部序尾巴');
    eq(c19P.chapterKey('【某短篇】作者：寒冰9999', 4)[0], 1e9, 'chapterKey 裸数字兜底不误取作者名数字');
    eq(c19P.chapterKey('【某短篇】第1卷 作者：寒冰9999', 5), [1, 0, 0, 5, 0], 'chapterKey 带卷号时不被作者名数字污染章号');
    eq(c19P.chapterKey('真爱,我的真爱[19P]', 6)[0], 1e9, 'chapterKey 裸数字兜底不误取方括号非数字标签 [19P]');

    // 19.3 cool18 buildMergedName 译者/作家/原著、〖〗剥离、书名完结篇不误判、全本与没有完结
    eq(buildM19([{ key: [0, 4, 0, 1, 6], t: { title: '【糙汉×小白花短篇合集】（4-6）作家：久夏未央', author: 'up' }, url: '' }]), '糙汉×小白花短篇合集【4-6】作者：久夏未央.txt', 'buildMergedName 正确识别作家：前缀不重复拼接');
    eq(buildM19([{ key: [0, 4, 0, 1, 4], t: { title: '【为母而育】p4 译者：sunson', author: 'up' }, url: '' }]), '为母而育【4-4】作者：sunson.txt', 'buildMergedName 正确识别译者：前缀');
    eq(buildM19([{ key: [0, 4, 0, 1, 5], t: { title: '【妈妈的另一面：完结篇（纯爱版）】（4-5）作者：FDT', author: 'up' }, url: '' }]), '妈妈的另一面：完结篇（纯爱版）【4-5】作者：FDT.txt', 'buildMergedName 不把书名内完结篇误判为已完结');
    eq(buildM19([{ key: [0, 1, 0, 1, 4], t: { title: '【红玫瑰发廊】1-4 全本 作者：MUSE 〖都市〗', author: 'up' }, url: '' }]), '红玫瑰发廊【完】作者：MUSE.txt', 'buildMergedName 识别全本并剥离〖标签〗');
    eq(buildM19([{ key: [0, 97, 0, 1, 97], t: { title: '【某书】（97-完结）作者：夜半', author: 'up' }, url: '' }]), '某书【完】作者：夜半.txt', 'buildMergedName 识别（97-完结）');
    eq(buildM19([{ key: [1e9, 0, 0, 1, 0], t: { title: '作品就没有完结的', author: 'up' }, url: '' }]), '作品就没有完结的【1-1】作者：up.txt', 'buildMergedName 排除没有完结的误判');

    // 19.4 cool18 Cool18Core 队列去重不误报达到 maxPages 上限
    {
      const qLogs = [];
      const qRoot = folder('c19-queue-dedup');
      const pages = {
        '10': '<h1 class="main-title">【互链】第1章</h1><pre>　　第一章。<a href="index.php?tid=20">第2章</a><a href="index.php?tid=20">重复2</a></pre>',
        '20': '<h1 class="main-title">【互链】第2章</h1><pre>　　第二章。<a href="index.php?tid=10">回1</a></pre>',
      };
      const qc = new C19Core({
        outputRoot: qRoot,
        maxPages: 2,
        delayMs: 0,
        log: (m) => qLogs.push(m),
        fetchPage: async (u) => pages[u.match(c19P.TID_PARAM_RE)[1]],
      });
      const qr = await qc.scrape(['https://www.cool18.com/bbs4/index.php?app=forum&act=threadview&tid=10'], { deep: true });
      eq(qr.count, 2, 'Cool18Core 互链去重正常抓取 2 帖');
      eq(qLogs.some((m) => m.includes('已达到帖子访问上限')), false, 'Cool18Core 队列去重后不因重复项误报达到上限');
    }

    // 19.5 cool18Search 主帖优先排序与回复标注 + pixivGrabUser 识别 /u/ 短链
    {
      let qpItems = [];
      let userInputVal = null;
      const scCmds = {};
      const clipText = 'https://www.pixiv.net/u/14197420';
      load('src/commands/scrape.js', {
        vscode: {
          env: { clipboard: { readText: async () => clipText } },
          ProgressLocation: { Notification: 1 },
          window: {
            activeTextEditor: undefined,
            withProgress: async (_o, fn) => fn({ report() {} }, undefined),
            showInputBox: async (opts) => { userInputVal = opts && opts.value; return opts && opts.prompt && opts.prompt.includes('作者主页链接') ? undefined : '测试词'; },
            showQuickPick: async (items) => { qpItems = items; return undefined; },
            showInformationMessage: async () => {},
            showErrorMessage: async () => {},
          },
        },
        '../service/scrape': {
          parseCool18Entries: c19P.parseEntries,
          isCool18ish: c19P.isCool18ish,
          parsePixivInput: parseIn19,
        },
      }).registerScrapeCommands({
        reg: (n, fn) => { scCmds[n] = fn; },
        panel: { editor: () => null, postScrapeState() {} },
        scrape: {
          lastSearchStatus: 'ok',
          searchCool18: async () => [
            { tid: 1, title: '回复A', isBold: false },
            { tid: 2, title: '主帖B', isBold: true },
            { tid: 3, title: '回复C', isBold: false },
          ],
          log() {},
        },
      });
      await scCmds.cool18Search();
      eq(qpItems.map((i) => i.tid), [2, 1, 3], 'cool18Search 主帖稳定排在回复前');
      eq(qpItems[0].description.includes('主帖') && qpItems[1].description.includes('回复'), true, 'cool18Search description 区分主帖与回复');
      await scCmds.pixivGrabUser();
      eq(userInputVal, clipText, 'pixivGrabUser 自动识别剪贴板 /u/ 作者短链');
    }

    // 19.6 Pixiv parseInput 短链 /n/ /u/、全角数字与防误配
    eq(parseIn19('https://www.pixiv.net/n/29965010\nhttps://pixiv.net/en/u/14197420\nhttps://evil.example/n/12345\nhttps://www.pixiv.net/open/999\n１２３４５６'), [
      { type: 'novel', id: '29965010' },
      { type: 'user', id: '14197420' },
      { type: 'novel', id: '123456' },
    ], 'parseInput 支持 /n/ /u/ 短链与全角裸数字，拒绝非 pixiv 域与 open/ 误配');

    // 19.7 Pixiv renderContent 安全跨行 [b:]/[i:] 还原，不跨 [newpage] 误吞
    eq(render19('[b:第一行\n第二行] [i:斜\n体]').text, '第一行\n第二行 斜\n体', 'Pixiv render 支持安全跨行 [b:]/[i:]');
    eq(render19('[b:前段\n[newpage]\n后段]').text.includes('[b:前段'), true, 'Pixiv render 跨 [newpage] 不误吞未闭合 [b:');

    // 19.8 Pixiv Fetcher noRetry 快速失败与 _acquire 取消转为 PixivError
    {
      const fastF19 = load('src/engine/pixiv/fetcher.js', { '../async': { sleep: async () => { throw new Error('不应进入退避重试'); } } });
      const ff19 = new fastF19.Fetcher({ maxRetries: 3, intervalMs: 200 });
      let tries = 0;
      ff19._request = async () => {
        tries++;
        const err = new Error('不支持的协议');
        err.noRetry = true;
        throw err;
      };
      let caught = null;
      try { await ff19.getJson('ftp://bad'); } catch (e) { caught = e; }
      eq([tries, caught instanceof fastF19.PixivError, caught && caught.kind], [1, true, 'network'], 'Pixiv Fetcher 对 noRetry 错误快速失败不退避');
      const ac19 = new AbortController();
      ff19.signal = ac19.signal;
      ff19._acquire = async () => { throw new Error('已取消'); };
      let acCaught = null;
      try { await ff19.getJson('https://www.pixiv.net/ajax/novel/1'); } catch (e) { acCaught = e; }
      eq([acCaught instanceof fastF19.PixivError, acCaught && acCaught.kind, acCaught && acCaught.message], [true, 'network', '已取消'], 'Pixiv Fetcher _acquire 取消转为 PixivError');
    }

    // 19.9 Pixiv api seriesAll 回填偏小 publishedContentCount、CHAPTER_MARK_RE 幕/篇/Episode、纯受限章免空跑与 snapshot restrictedOnly
    {
      const api19 = new PxApi19({
        async getJson(u) {
          if (u.includes('/series/10')) return { id: '10', title: 'S', userId: '1', userName: 'U', publishedContentCount: 1 };
          return { page: { seriesContents: [{ id: '1', series: { contentOrder: 1 } }, { id: '2', series: { contentOrder: 2 } }] } };
        },
      });
      const all19 = await api19.seriesAll('10');
      eq(all19.meta.publishedContentCount, 2, 'seriesAll 将偏小的 publishedContentCount 回填为实际章数');

      const r19Root = folder('px19-restricted-only');
      const r19Logs = [];
      let seriesAllCalls = 0;
      const r19Core = new PxCore19({ outputRoot: r19Root, saveUrlNote: false, log: (m) => r19Logs.push(m) });
      r19Core.api = {
        async seriesMeta() { return { id: '90', title: '受限稳定', userId: '1', userName: '作者', publishedContentCount: 3, latestNovelId: '3' }; },
        async seriesAll() {
          seriesAllCalls++;
          return {
            meta: { id: '90', title: '受限稳定', userId: '1', userName: '作者', publishedContentCount: 3, latestNovelId: '3' },
            chapters: [
              { id: '1', order: 1, restricted: 'mypixiv' },
              { id: '2', order: 2, restricted: 'private' },
              { id: '3', order: 3 },
            ],
          };
        },
        async novel(id) { return { id, title: '第一幕 启程', userId: '1', userName: '作者', content: '正文', tags: [] }; },
      };
      await r19Core.downloadSeries('90');
      const f0 = r19Core.writer.safePath(r19Core.writer.manifest.series['90'].files[0].file);
      eq(fs.readFileSync(f0, 'utf8').split(/\r?\n/)[0], '第一幕 启程', 'CHAPTER_MARK_RE 识别 第一幕 不再重复加 第3话');
      r19Core.writer.saveManifest();
      const beforeCalls = seriesAllCalls;
      const upd19 = await r19Core.checkUpdates();
      eq([upd19.updates.length, seriesAllCalls], [0, beforeCalls], 'checkUpdates 对纯受限章且无更新系列不再重复翻页重扫');
      eq(r19Logs.some((m) => m.includes('另有 2 章受限')), true, 'checkUpdates 日志清晰标明受限章数');

      const { ScrapeManager: SM19 } = load('src/service/scrape.js', {
        vscode: {
          workspace: { getConfiguration: () => ({ get: (_k, d) => d, inspect: () => undefined }) },
          window: { createOutputChannel: () => ({ appendLine() {}, show() {}, dispose() {} }) },
        },
      });
      const sm19 = new SM19({ subscriptions: [], globalState: { get: () => [], update: async () => {} } });
      sm19.pixivOutputRoot = () => r19Root;
      sm19.cool18OutputRoot = () => r19Root;
      const snapS = sm19.snapshot().series[0];
      eq([snapS.count, snapS.restrictedOnly, snapS.restrictedCount], ['1/3', true, 2], 'snapshot 正确标记 restrictedOnly 系列');
    }

    // 19.10 zh-convert 著 联动、乾濕/乾冷/乾著急 与 大乾 保护；transforms doin’/nothin’
    eq(t2s19('他乾著急也沒用，把衣服晾乾著，大乾著名'), '他干着急也没用，把衣服晾干着，大乾著名', 'zh-convert 转换乾著急/晾乾著并保护大乾著名');
    eq(t2s19('廁所乾濕分離，天氣乾冷乾熱，大乾冷宮'), '厕所干湿分离，天气干冷干热，大乾冷宫', 'zh-convert 转换乾濕/乾冷/乾熱并保护大乾冷宫');
    eq(t2s19('他陰沈著臉走出門，沈默著不語，沈思著問題，沈思遠微笑，氣溫上昇著，他明瞭著'), '他阴沉着脸走出门，沉默着不语，沉思着问题，沈思远微笑，气温上升着，他明了着', 'zh-convert 修復著联动导致 沈/昇/瞭 漏转并保护沈思远');
    eq(transforms.quoteIssues('Just doin’ and nothin’, waitin’ for you.'), [], 'quoteIssues 豁免英文 doin’/nothin’/waitin’');
    eq(transforms.quoteIssues('中文’孤立').length > 0, true, 'quoteIssues 仍拦截中文孤立右单引号');

    // 19.11 panel.js reveal() 清理挂起 updateTimer & 跨来源检测 Pixiv 短链
    {
      const pm19Msgs = [];
      let updateRan = 0;
      const { PanelManager: Pm19 } = load('src/ui/panel.js', {
        vscode: {
          window: { createStatusBarItem: () => ({ show() {}, hide() {} }) },
          workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
          commands: { executeCommand: async () => {} },
          StatusBarAlignment: { Right: 1 },
        },
        '../service/scrape': { parseCool18Entries: c19P.parseEntries, parsePixivInput: parseIn19 },
      });
      const pm19 = new Pm19({ subscriptions: [] }, { canCheck: () => false, appliesTo: () => false }, { log() {} });
      pm19.panel = { reveal() {}, webview: { postMessage: (m) => pm19Msgs.push(m) } };
      pm19.update = async () => { updateRan++; };
      pm19.postScrapeState = () => {};
      pm19.updateTimer = setTimeout(() => { updateRan += 100; }, 50);
      pm19.reveal();
      await new Promise((r) => setTimeout(r, 80));
      eq([pm19.updateTimer, updateRan], [null, 1], 'panel.reveal 清理挂起 updateTimer 避免重复刷新');
      await pm19.handle({ command: 'scrapePreview', kind: 'cool18', text: 'https://www.pixiv.net/n/29965010' });
      eq(pm19Msgs[0].state, 'warn', 'scrapePreview 在 cool18 粘贴 Pixiv 短链 /n/ 时警示切换来源');
      pm19Msgs.length = 0;
      await pm19.handle({ command: 'scrapePreview', kind: 'cool18', text: 'https://www.pixiv.net/u/14197420' });
      eq(pm19Msgs[0].state, 'warn', 'scrapePreview 在 cool18 粘贴 Pixiv 短链 /u/ 时警示切换来源');
    }
  }

  // ── 20. v0.20.14 线上抓取实测修复与核心引擎对齐回归 ──
  {
    const c20P = require('../src/engine/cool18/parse');
    const { Cool18Core: C20Core, buildMergedName: buildM20 } = require('../src/engine/cool18/core');
    const { Api: PxApi20 } = require('../src/engine/pixiv/api');
    const { PixivCore: PxCore20, PixivError: PxErr20 } = require('../src/engine/pixiv/index');
    const { renderContent: render20 } = require('../src/engine/pixiv/render');
    const { t2s: t2s20 } = require('../src/engine/zh-convert');
    const { parseInput: parseIn20 } = require('../src/engine/pixiv/parseInput');

    // 20.1 cool18 跨书判定、块级 div 分行、非章号单位去毒、rootTid 过滤、大小写 </LI> 与跨板块搜索保留
    eq(c20P.extractExplicitBookTitle('**辞旧迎新**【老师、师姐、学弟】短篇完结🧧'), '老师、师姐、学弟', 'extractExplicitBookTitle 提取明确书名');
    eq(c20P.extractExplicitBookTitle('【完】【番外】第1章'), '', 'extractExplicitBookTitle 忽略状态与番外括号');
    eq(c20P.isRelatedBook('老师、师姐、学弟', '在伊万那边'), false, 'isRelatedBook 识别无关旧文');
    eq(c20P.isRelatedBook('風月無邊', '风月无边番外篇'), true, 'isRelatedBook 兼容繁简切换与番外后缀');
    eq(c20P.bodyToText('<div>第一段</div><div>第二段</div>'), '第一段\n第二段', 'bodyToText 块级 </div> 闭合不粘连正文');
    eq(c20P.chapterKey('【测试短篇】全文3500字完', 1)[0], 1e9, 'chapterKey 裸数字兜底不误把 3500字 当章号');
    eq(c20P.chapterKey('【测试短篇】18+完整版 10万字', 2)[0], 1e9, 'chapterKey 裸数字兜底不误把 18+/10万字 当章号');
    const filtRoot = c20P.filterFollowupChapters([
      { tid: '100', uid: '10', username: '楼主', size: '9000', subject: '【测试书】第1章' },
      { tid: '101', uid: '10', username: '楼主', size: '9000', subject: '【测试书】第2章' },
    ], { tid: '101', rootTid: 100, uid: '10', author: '楼主', title: '【测试书】第2章' });
    eq(filtRoot.links.length, 0, 'filterFollowupChapters 同时排除 rootTid 与当前 tid');

    const upperSearchHtml = '<ul class="thread-list"><li><a href="https://www.cool18.com/bbs6/index.php?app=forum&act=threadview&tid=8888"><b>【跨板帖】</b></a>- <font>作者甲</font><i> 12/25/26 </i></LI>' +
      '<li><a href="https://evil.example/a?tid=9999">外站假链</a></LI>' +
      '<li><a href="index.php?app=forum&act=threadmanage&tid=7777">管理</a></LI></ul>';
    const parsedSearch20 = c20P.parseSearchResults(upperSearchHtml);
    eq(parsedSearch20, [{ tid: 8888, title: '【跨板帖】', board: 'bbs6', isBold: true, author: '作者甲', date: '12/25/26' }], 'parseSearchResults 兼容大写 </LI>、过滤外站管理链并保留非默认 board');

    // 20.2 Cool18Core 两级跨书串链拦截（入队前旧文上下文 + 抓取后目标帖明确不同书名）
    {
      const xLogs = [];
      const xFetched = [];
      const xRoot = folder('c20-cross-book');
      const xPages = {
        '10': '<h1 class="main-title">【本篇小说】短篇完结🧧</h1><pre>' +
          '旧文【无关旧作A】<a href="https://www.cool18.com/bbs4/index.php?app=forum&act=threadview&tid=11">https://www.cool18.com/bbs4/index.php?app=forum&act=threadview&tid=11</a>\n' +
          '<a href="https://www.cool18.com/bbs4/index.php?app=forum&act=threadview&tid=12">点此查看</a>\n' +
          '　　本篇正文。</pre>',
        '11': '<h1 class="main-title">【无关旧作A】(1-20完)</h1><pre>　　不应被请求。</pre>',
        '12': '<h1 class="main-title">【无关推荐B】(1-30完)</h1><pre>　　推荐书正文。<a href="index.php?tid=13">【无关推荐B】续</a></pre>',
        '13': '<h1 class="main-title">【无关推荐B】续</h1><pre>　　不应被扩散抓取。</pre>',
      };
      const xc = new C20Core({
        outputRoot: xRoot,
        delayMs: 0,
        log: (m) => xLogs.push(m),
        fetchPage: async (u) => {
          const tid = u.match(c20P.TID_PARAM_RE)[1];
          xFetched.push(tid);
          return xPages[tid];
        },
      });
      const xr = await xc.scrape([c20P.BBS4 + '10'], { deep: true });
      eq([xr.count, xFetched.includes('11'), xFetched.includes('13')], [1, false, false], 'Cool18Core 两级拦截跨书旧文链接与推荐帖，杜绝扩散污染');
      eq(xLogs.some((m) => m.includes('[跳过跨书链接]')) && xLogs.some((m) => m.includes('[跳过跨书帖]')), true, 'Cool18Core 记录跨书拦截日志');
    }

    // 20.3 Cool18Core 跟帖树无编号番外排至末尾、序章排至卷首（不腰斩正文）
    {
      const eRoot = folder('c20-child-extra-order');
      const wrap20 = (title, body, tid) =>
        '<html><h1 class="main-title">' + title + '</h1>' +
        '送交者: <a href="#">作者</a> 于 2026-12-25 10:00' +
        '<div id="content-section"><pre>' + body + '</pre></div>' +
        '<ul class="thread-list"></ul><input name="rootid" value="100"/>' +
        '<script>const x={"tid":' + tid + ',"uid":"777"};</script></html>';
      const tree20 = [
        { tid: '101', uid: '777', username: '作者', size: '5000', subject: '【连载书】（序章）作者：甲' },
        { tid: '102', uid: '777', username: '作者', size: '8000', subject: '【连载书】（15-28完结）作者：甲' },
        { tid: '103', uid: '777', username: '作者', size: '4000', subject: '【连载书】（番外篇）作者：甲' },
      ];
      const pages20 = {
        '100': wrap20('【连载书】（1-14）作者：甲', '　　第一至十四章正文。', 100),
        '101': wrap20('【连载书】（序章）作者：甲', '　　序章正文。', 101),
        '102': wrap20('【连载书】（15-28完结）作者：甲', '　　第十五至二十八章正文。', 102),
        '103': wrap20('【连载书】（番外篇）作者：甲', '　　番外篇正文。', 103),
      };
      const ec = new C20Core({
        outputRoot: eRoot,
        delayMs: 0,
        log: () => {},
        fetchPage: async (u) => u.includes('act=achildlist') ? JSON.stringify(tree20) : pages20[u.match(c20P.TID_PARAM_RE)[1]],
      });
      const er = await ec.scrape([c20P.BBS4 + '100'], { deep: true });
      eq(er.files.map((f) => f.replace(/^\d+_/, '')), [
        '【连载书】（序章）作者：甲.txt',
        '【连载书】（1-14）作者：甲.txt',
        '【连载书】（15-28完结）作者：甲.txt',
        '【连载书】（番外篇）作者：甲.txt',
      ], 'Cool18Core 跟帖树序章置顶、番外置尾，不再腰斩正文');
    }

    // 20.4 buildMergedName 清理 -续写: 尾巴与 emoji
    eq(buildM20([{ key: [0, 1, 0, 1, 26], t: { title: '《母女丼》-全本26章-原著：孙伟-续写：HKTK2000', author: 'HKTK2000' } }]), '母女丼【完】作者：孙伟.txt', 'buildMergedName 干净截断原著后的 -续写 标签');
    eq(buildM20([{ key: [1e9, 0, 0, 1, 0], t: { title: '**辞旧迎新**测试故事短篇完结🧧', author: '作者丙' } }]), '测试故事【完】作者：作者丙.txt', 'buildMergedName 无括号标题剥离短篇完结与末尾 emoji');

    // 20.5 cool18Search 保留非默认板块 board 路径
    {
      let grabbedEntries = null;
      const sCmds20 = {};
      load('src/commands/scrape.js', {
        vscode: {
          ProgressLocation: { Notification: 1 },
          window: {
            withProgress: async (_o, fn) => fn({ report() {} }, undefined),
            showInputBox: async () => '跨板词',
            showQuickPick: async (items) => [items[0]],
            showInformationMessage: async () => undefined,
            showErrorMessage: async () => undefined,
          },
        },
        '../service/scrape': { parseCool18Entries: c20P.parseEntries, isCool18ish: c20P.isCool18ish, parsePixivInput: parseIn20 },
      }).registerScrapeCommands({
        reg: (n, fn) => { sCmds20[n] = fn; },
        panel: { postScrapeState() {} },
        scrape: {
          lastSearchStatus: 'ok',
          searchCool18: async () => [{ tid: 7777, title: '跨板小说', board: 'bbs6', isBold: true }],
          cool18: async (entries) => { grabbedEntries = entries; return { msg: '完成', result: { count: 1, outDir: 'x' } }; },
          log() {},
        },
      });
      await sCmds20.cool18Search();
      eq(grabbedEntries, ['https://www.cool18.com/bbs6/index.php?app=forum&act=threadview&tid=7777'], 'cool18Search 选中跨板块结果时保留 bbs6 路径');
    }

    // 20.6 Pixiv 混合全年龄 + R-18 系列不因连续 3 章 R-18 熔断丢弃后续公开章 + CHAPTER_MARK_RE 书名括号前缀 + 无 Cookie 404 提示
    {
      const api20 = new PxApi20({
        async getJson() {
          return {
            page: {
              seriesContents: [
                { id: '1', series: { contentOrder: 1, viewableType: 3 }, title: null, textLength: null },
                { id: '2', series: { contentOrder: 2, viewableType: 2 }, title: null, textLength: null },
              ],
            },
          };
        },
      });
      const sc20 = await api20.seriesContentPage('1', 0, 30);
      eq([sc20[0].maybeR18Hidden, sc20[0].restricted, sc20[1].restricted], [true, undefined, 'mypixiv'], 'seriesContentPage 兼容 null 字段并对不可见 viewableType=3 标记 maybeR18Hidden 不误标 restricted');

      const mixRoot = folder('px20-mixed-r18');
      const mixCore = new PxCore20({ outputRoot: mixRoot, cookie: '', saveUrlNote: false });
      const requestedChaps = [];
      mixCore.api = {
        async seriesAll() {
          return {
            meta: { id: '500', title: '混合系列', userId: '1', userName: '作者', publishedContentCount: 6 },
            chapters: [
              { id: '1', order: 1, title: '【光之战姬】第一章 序幕' },
              { id: '2', order: 2, maybeR18Hidden: true },
              { id: '3', order: 3, maybeR18Hidden: true },
              { id: '4', order: 4, maybeR18Hidden: true },
              { id: '5', order: 5, maybeR18Hidden: true },
              { id: '6', order: 6, title: '【光之战姬】前篇：终结' },
            ],
          };
        },
        async novel(id) {
          requestedChaps.push(id);
          if (id === '1') return { id, title: '【光之战姬】第一章 序幕', userId: '1', userName: '作者', content: '正文1', tags: [] };
          if (id === '6') return { id, title: '【光之战姬】前篇：终结', userId: '1', userName: '作者', content: '正文6', tags: [] };
          return { id, title: 'R18章' + id, userId: '1', userName: '作者', content: '', xRestrict: 1, tags: [] };
        },
      };
      const mixRes = await mixCore.downloadSeries('500');
      eq([mixRes.saved, mixRes.failures.length, requestedChaps.includes('5'), requestedChaps.includes('6')], [2, 4, false, true], 'downloadSeries 混合系列遇连续 3 章 R-18 空正文不中断后续可见章并跳过后续不可见 R-18');
      const mixMerged = fs.readFileSync(mixRes.mergedFile, 'utf8');
      eq(mixMerged.includes('第1话 【光之战姬】'), false, 'CHAPTER_MARK_RE 识别【书名】第一章前缀不重复套娃第1话');
      eq(mixMerged.includes('第6话 【光之战姬】'), false, 'CHAPTER_MARK_RE 识别【书名】前篇前缀不重复套娃第6话');
      eq(mixMerged.includes('本章为 R-18 章节'), true, 'writeMerged 对 R-18 缺章写入准确提示占位');

      // 无 Cookie 404 附加提示
      const nfCore = new PxCore20({ outputRoot: folder('px20-nf-nocookie'), cookie: '' });
      nfCore.api = {
        async seriesAll() { throw new PxErr20('notfound', '系列不存在', { status: 404 }); },
        async novel() { throw new PxErr20('notfound', '作品不存在', { status: 404 }); },
      };
      await assert.rejects(() => nfCore.downloadSeries('99'), /当前未配置 Cookie/); pass++;
      await assert.rejects(() => nfCore.downloadNovel('99'), /当前未配置 Cookie/); pass++;
    }

    // 20.7 Pixiv downloadUser 失败系列所属章节不再散落作者根目录
    {
      const uRoot = folder('px20-user-fail-series');
      const uCore = new PxCore20({ outputRoot: uRoot, saveUrlNote: false });
      uCore.api = {
        async userBrief() { return { id: '88', name: '作者八' }; },
        async userWorks() { return { seriesIds: ['900'], novelIds: ['9001', '9002'] }; },
        async seriesAll() { throw new PxErr20('network', '超时'); },
        async novel(id) {
          if (id === '9001') {
            return { id, title: '归属失败系列的章', userId: '88', userName: '作者八', content: '正文', tags: [], seriesNav: { seriesId: '900', seriesTitle: '失败系列', order: 1 } };
          }
          return { id, title: '真正散篇', userId: '88', userName: '作者八', content: '散篇正文', tags: [], seriesNav: null };
        },
      };
      const uRes = await uCore.downloadUser('88');
      eq([uRes.novels, uRes.saved], [1, 1], 'downloadUser 跳过归属失败系列的章节，只保存真正散篇');
      const authorFiles = fs.readdirSync(uCore.writer.authorDir('作者八', '88'));
      eq(authorFiles.some((f) => f.includes('归属失败系列的章')), false, 'downloadUser 作者根目录不残留失败系列散落章节');
    }

    // 20.8 Pixiv renderContent jumpuri 冒号不误拆 > 语法 + [b:] 支持内含普通单层方括号
    eq(render20('[[jumpuri:官网 > https://example.com/a b]]').text.includes('https//'), false, 'renderContent jumpuri 不把含空格 > 语法错拆成冒号语法');
    eq(render20('[b:注释[1]说明]与[i:备注[注]]').text, '注释[1]说明与备注[注]', 'renderContent [b:]/[i:] 支持内部含普通单层方括号');

    // 20.9 chapters / transforms 对齐 幕/篇/Episode/EP. 与正文句防误判；zh-convert 乾拌/乾電池；panel 预览 member.php
    const chLines20 = ['第一幕 序曲', '第2篇 觉醒', 'Episode 3 Final', 'EP.4 Epilogue', '第一篇论文写得非常深刻详细。'];
    eq(chapters.chapterEntries(chLines20).map((e) => e.line), [0, 1, 2, 3], 'chapters 识别 第X幕/第X篇/Episode/EP. 且不误判正文句第一篇论文');
    eq(chapters.unifyChapterNumbers(['第1幕 序曲', '第2篇 觉醒']).lines, ['第一幕 序曲', '第二篇 觉醒'], 'unifyChapterNumbers 支持幕与篇');
    eq(chapters.chapterGaps(['Episode 1 Start', 'Episode 3 End']).totalMissing, 1, 'chapterGaps 检出 Episode 跳号');
    eq(transforms.scanLines(['第一幕 序曲', '第二篇 觉醒']).mid, [], 'scanLines 豁免幕/篇章节分隔空格');
    eq(t2s20('乾拌麵配香菇乾、乾煸四季豆、乾電池，乾坤不動'), '干拌面配香菇干、干煸四季豆、干电池，乾坤不动', 'zh-convert 转换乾拌/乾煸/乾電池/香菇乾并保护乾坤');

    {
      const p20Msgs = [];
      const { PanelManager: Pm20 } = load('src/ui/panel.js', {
        vscode: {
          window: { createStatusBarItem: () => ({ show() {}, hide() {} }) },
          workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
          commands: { executeCommand: async () => {} },
          StatusBarAlignment: { Right: 1 },
        },
        '../service/scrape': { parseCool18Entries: c20P.parseEntries, parsePixivInput: parseIn20 },
      });
      const pm20 = new Pm20({ subscriptions: [] }, { canCheck: () => false, appliesTo: () => false }, { log() {} });
      pm20.panel = { webview: { postMessage: (m) => p20Msgs.push(m) } };
      await pm20.handle({ command: 'scrapePreview', kind: 'cool18', text: 'member.php?id=12345' });
      eq(p20Msgs[0].state, 'warn', 'scrapePreview 在 cool18 粘贴 Pixiv 旧式 member.php 链接时警示切换来源');
      // 第 20 轮 20.14 已验证；下附第 21 轮（v0.20.15）线上实测回归
    }
  }

  // 21) v0.20.15 线上实测回归（cool18/Pixiv 解析、搜索分页、R-18 混排预跳过与核心引擎边界）
  {
    const c21P = require('../src/engine/cool18/parse');
    const { Cool18Core: C21Core, buildMergedName: bmn21 } = require('../src/engine/cool18/core');
    const { PixivCore: PxCore21 } = require('../src/engine/pixiv/index');
    const { parseInput: parseIn21 } = require('../src/engine/pixiv/parseInput');
    const { renderContent: render21 } = require('../src/engine/pixiv/render');
    const { t2s: t2s21 } = require('../src/engine/zh-convert');

    // 21.1 cool18 书名括号含年份 + 圆括号单章、破折号范围、大写数字、第十一集第十三章、重贴标签
    eq(c21P.chapterKey('【重生诡情2022重编全集 (卷一  虬龙出穴)】(1) 作者: 楚生狂歌', 14261177), [1, 1, 0, 14261177, 1], 'chapterKey 不被书名内年份 2022 污染为 [1..2022]');
    eq(c21P.chapterKey('【重生诡情 2022重编全集】(番外 朱蒂大婚 1)  作者: 楚生狂歌', 14261434), [c21P.EXTRA_VOL, 1, 0, 14261434, 1], 'chapterKey 裸数字兜底剥除书名内年份 2022 并隔离番外虚拟卷');
    eq(c21P.chapterKey('妻情如冰（一百——一百零九）', 14654091), [0, 100, 0, 14654091, 109], 'chapterKey 支持圆括号双破折号中文数字区间');
    eq(c21P.chapterKey('妻情如冰（五十叁）', 14585927), [0, 53, 0, 14585927, 53], 'chapterKey 与 cnNumeral 支持财务大写数字 叁');
    eq(c21P.chapterKey('妻心如刀 第叁十六章 艾沫沫', 52517), [0, 36, 0, 52517, 36], 'chapterKey 支持第叁十六章');
    eq(c21P.chapterKey('【江山云罗】第十一集 草露沾衣 第十三章 恩义难全', 14162444), [11, 13, 0, 14162444, 13], 'chapterKey 将 第十一集+第十三章 映射为 卷11 章13');

    eq(c21P.extractExplicitBookTitle('【重贴】《黑丝蕾小说系列合集》'), '黑丝蕾小说系列合集', 'extractExplicitBookTitle 过滤【重贴】取《书名》');
    eq(c21P.extractExplicitBookTitle('【失效重贴】《风流教师第一部》'), '风流教师第一部', 'extractExplicitBookTitle 过滤【失效重贴】取《书名》');
    eq(c21P.extractBookCore('妻情如冰（一百一十-一百一十九）'), '妻情如冰', 'extractBookCore 剥除圆括号中文数字区间');
    eq(c21P.extractBookCore('**辞旧迎新**锦悦里的守门人（5）作者：天涯之默默[原创]'), '锦悦里的守门人', 'extractBookCore 剥除圆括号单章数字');
    eq(bmn21([{ key: [0, 110, 0, 1, 119], t: { title: '妻情如冰（一百一十-一百一十九）', author: '甲' } }]), '妻情如冰【110-119】作者：甲.txt', 'buildMergedName 剥除圆括号中文区间不重复拼接');
    eq(bmn21([{ key: [1e9, 0, 0, 2, 0], t: { title: '女侠生死斗（全）作者：收集者', author: '甲' } }]), '女侠生死斗【完】作者：收集者.txt', 'buildMergedName 识别（全）为完结并剥除');
    eq(bmn21([{ key: [1e9, 0, 0, 3, 0], t: { title: '【ＳＭ赛马娘】（全集）  作者：孑立', author: '甲' } }]), 'ＳＭ赛马娘【完】作者：孑立.txt', 'buildMergedName 识别（全集）为完结');
    eq(bmn21([{ key: [1e9, 0, 0, 4, 0], t: { title: '社區大逃殺：終極淨化（全本完整版）', author: 'Jagf' } }]), '社區大逃殺：終極淨化【完】作者：Jagf.txt', 'buildMergedName 剥除末尾（全本完整版）');

    // 21.2 cool18 bodyToText 清理 <font> 误写残留的 siz> 孤立行，不误删正文
    const cleanedSiz = c21P.bodyToText('　　简介。\n<b><font><a href="https://www.cool18.com/bbs4/index.php?app=forum&act=threadview&tid=2">（2）</a></font>siz&gt;</b>  &nbsp;\n　　第1章<p></p>　　正文内容。');
    eq(cleanedSiz.includes('siz>'), false, 'bodyToText 剥除版主手误残留的孤立 siz> 行');
    eq(cleanedSiz.includes('正文内容。'), true, 'bodyToText 清理 siz> 后正文完整保留');

    // 21.3 cool18 search 支持自动翻页（有 p=2 链接时合并去重，无 p=2 时只发 1 请求）
    {
      const seenSearchUrls = [];
      const sCore = new C21Core({
        outputRoot: folder('c21-search'),
        delayMs: 0,
        fetchPage: async (u) => {
          seenSearchUrls.push(u);
          if (!u.includes('&p=2')) {
            return '<ul class="thread-list"><li><a href="index.php?app=forum&act=threadview&tid=101"><b>第一页主帖</b></a></li></ul><div class="pagination-bar"><a href="index.php?app=forum&act=threadsearch&bbsdr=bbs4&first=1&keywords=x&p=2">2</a></div>';
          }
          return '<ul class="thread-list"><li><a href="index.php?app=forum&act=threadview&tid=101"><b>第一页主帖</b></a></li><li><a href="index.php?app=forum&act=threadview&tid=102"><b>第二页主帖</b></a></li></ul>';
        },
      });
      const res2 = await sCore.search('x', { firstOnly: true });
      eq(res2.map((x) => x.tid), [101, 102], 'cool18 search 自动翻抓第 2 页并去重');
      eq(seenSearchUrls.length, 2, 'cool18 search 检测到 p=2 分页链接时发 2 次请求');
      seenSearchUrls.length = 0;
      sCore.fetchPage = async (u) => {
        seenSearchUrls.push(u);
        return '<ul class="thread-list"><li><a href="index.php?app=forum&act=threadview&tid=201"><b>单页主帖</b></a></li></ul>';
      };
      const res1 = await sCore.search('y', { firstOnly: true });
      eq([res1.length, seenSearchUrls.length], [1, 1], 'cool18 search 无 p=2 链接时只发 1 次请求');
    }

    // 21.4 Pixiv renderContent 兼容作者漏写尾 ] 的单边 [[rb:字>音] / [[emphasismark:字>﹅]
    eq(render21('正文[[rb:また > ・・]继续').text, '正文また继续', 'renderContent 还原漏写闭合括号的 [[rb:また > ・・]');
    eq(render21('正文[[rb:漢字>かんじ]继续', { rubyKeep: true }).text, '正文漢字（かんじ）继续', 'renderContent rubyKeep 兼容单尾括号 [[rb:...]');
    eq(render21('这是[[emphasismark:重点>﹅]测试').text, '这是重点测试', 'renderContent 还原漏写闭合括号的 [[emphasismark:...]');

    // 21.5 Pixiv 无 Cookie 抓取全年龄+R-18 混排系列时预跳过 maybeR18Hidden，不白发 3 次无效请求；checkUpdates 无新章时不反复重扫；番外編不重复拼第N话
    {
      const pRoot = folder('px21-mixed-preskip');
      const pxCore = new PxCore21({ outputRoot: pRoot, cookie: '', saveUrlNote: false });
      const fetchedIds = [];
      pxCore.api = {
        async seriesMeta() { return { id: '555', title: '混排书', userId: '10', userName: '作者', publishedContentCount: 4, latestNovelId: '404', lastPublishedTimestamp: 1000 }; },
        async seriesAll() {
          return {
            meta: { id: '555', title: '混排书', userId: '10', userName: '作者', publishedContentCount: 4, latestNovelId: '404', lastPublishedTimestamp: 1000 },
            chapters: [
              { id: '401', order: 1, title: '第1話' },
              { id: '402', order: 2, maybeR18Hidden: true },
              { id: '403', order: 3, maybeR18Hidden: true },
              { id: '404', order: 4, title: '番外編　掲示板' },
            ],
          };
        },
        async novel(id) {
          fetchedIds.push(id);
          return {
            id,
            title: id === '401' ? '第1話' : '番外編　掲示板',
            userId: '10',
            userName: '作者',
            content: '正文内容' + id,
            tags: [],
            raw: { xRestrict: 0, restrict: 0 },
          };
        },
      };
      const sr = await pxCore.downloadSeries('555');
      eq(fetchedIds, ['401', '404'], '无 Cookie 抓混排系列直接预跳过 maybeR18Hidden 章节，不发无效请求');
      eq([sr.saved, sr.failures.length], [2, 2], '混排系列抓齐公开章并准确记录 R-18 缺章');
      const merged21 = fs.readFileSync(sr.mergedFile, 'utf8');
      eq(merged21.includes('番外編　掲示板') && !merged21.includes('第4话 番外編'), true, '日文「番外編」不再重复拼接第4话');
      eq(merged21.includes('请设置有效 Cookie 并开启“浏览R-18作品”后重跑补齐'), true, '混排预跳过 R-18 章节写入专属占位');
      let reDownloaded = false;
      pxCore.downloadSeries = async () => { reDownloaded = true; return sr; };
      const up = await pxCore.checkUpdates({});
      eq([reDownloaded, up.updates.length], [false, 0], '无 Cookie 下仅剩 R-18 缺章且无新章时 checkUpdates 不反复重扫');

      // ScrapeManager.snapshot 识别 r18HiddenOnly 标记
      const { ScrapeManager: Sm21 } = load('src/service/scrape.js', {
        vscode: {
          window: { createOutputChannel: () => ({ appendLine() {}, show() {}, dispose() {} }) },
          workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
        },
      });
      const sm21 = new Sm21({ subscriptions: [] });
      sm21.pixivOutputRoot = () => pRoot;
      const snap21 = sm21.snapshot();
      eq(snap21.series[0].r18HiddenOnly, true, 'snapshot 对仅余 R-18 隐藏章的系列标记 r18HiddenOnly');
      eq(snap21.series[0].r18HiddenCount, 2, 'snapshot 准确统计 r18HiddenCount');
    }

    // 21.6 pixivGrabUser 折叠全角裸数字作者 ID
    {
      const grabbedTargets = [];
      const cmds21 = {};
      const vs21 = {
        ProgressLocation: { Notification: 1 },
        env: { clipboard: { readText: async () => '' } },
        window: {
          showInputBox: async () => '１２３４５６\n７８９',
          showInformationMessage: async () => {},
          withProgress: async (_o, fn) => fn({ report() {} }, {}),
        },
      };
      const { registerScrapeCommands: regSc21 } = load('src/commands/scrape.js', {
        vscode: vs21,
        '../service/scrape': { parsePixivInput: parseIn21, parseCool18Entries: c21P.parseEntries, isCool18ish: c21P.isCool18ish },
      });
      regSc21({
        reg: (n, fn) => { cmds21[n] = fn; },
        panel: {},
        scrape: {
          async executePixiv(t, rep) { grabbedTargets.push(t); rep.finish({ saved: [], failures: [] }, '完成'); return { saved: [], failures: [] }; },
          summarizePixiv: () => '完成',
        },
      });
      await cmds21.pixivGrabUser();
      eq(grabbedTargets[0], [{ type: 'user', id: '123456' }, { type: 'user', id: '789' }], 'pixivGrabUser 正确折叠全角裸数字作者 ID');
    }

    // 21.7 chapters / transforms 支持大写数字章节，zh-convert 补充乾乾癟癟/乾乾澀澀/不相乾
    eq(chapters.chapterEntries(['第壹章 开端', '第叁章 转折']).map((e) => chapters.chapterNumber(e.title)), [1, 3], 'chapters 识别并解析财务大写数字章节');
    eq(transforms.scanLines(['第叁章 转折']).mid, [], 'transforms scanLines 豁免财务大写数字章节分隔空格');
    eq(t2s21('乾乾癟癟、乾乾澀澀，與他不相乾，卻乾坤難料'), '干干瘪瘪、干干涩涩，与他不相干，却乾坤难料', 'zh-convert 准确转换乾乾癟癟/乾乾澀澀/不相乾并保护乾坤');
  }

  // 22) v0.20.16 全面代码审查与双站线上实测缺陷回归（cool18/Pixiv/chapters/zh-convert/http）
  {
    const c22P = require('../src/engine/cool18/parse');
    const { Cool18Core: C22Core, buildMergedName: bmn22, findGaps: fg22 } = require('../src/engine/cool18/core');
    const { Api: PxApi22 } = require('../src/engine/pixiv/api');
    const { Fetcher: PxFetcher22, extractCookie: exCk22 } = require('../src/engine/pixiv/fetcher');
    const { PixivCore: PxCore22 } = require('../src/engine/pixiv/index');
    const { t2s: t2s22 } = require('../src/engine/zh-convert');
    const { requestHttpBuffer } = require('../src/engine/http');

    // 22.1 cool18 行尾全角空格不再误触发全角缩进模式，防止元信息与半角缩进正文粘连
    const trailingFwHtml = '【《西门采莲》上卷】\n作者：可乐瓶子　　　　　　\n<b><font color="#FF0000">首发独家：</font></b>禁忌书屋\n发布日期：2026-12-23　　　　 \n字数：10207<p></p>    上卷：正文段一。<p></p>    正文段二。';
    const trailingFwText = c22P.bodyToText(trailingFwHtml);
    eq(trailingFwText.includes('首发独家：禁忌书屋\n发布日期：2026-12-23'), true, 'cool18 bodyToText 剥除行尾全角空格，元信息不粘连');
    eq(trailingFwText.includes('　　首发独家'), false, 'cool18 bodyToText 行尾全角空格不再触发全角段首前缀');

    // 22.2 cool18 金豆付费墙识别、清理与告警；含空格用户名/繁体編輯尾注清理；删广告后不留末尾空行
    const paywallHtml = '<h1 class="main-title">【测试付费书】第十三章</h1><pre>第十三章\n\n试读内容。\n<h3>↓↓↓lhfsmg设置本帖为：赠送总价1金豆礼物后刷新页面解锁全部精彩内容！↓↓↓<br><br>》》查看如何免费获得酷18金豆《《 或 点击此处联系社区资深用户转让金豆 </h3></pre>';
    const removed22 = [];
    const pwThread = c22P.extractThread(paywallHtml, { cleanAds: true, onRemove: (l) => removed22.push(l) });
    eq([pwThread.paywalled, removed22.length, pwThread.body.endsWith('试读内容。')], [true, 2, true], 'cool18 识别金豆解锁付费墙并清理两行引导广告且不留尾空行');
    const spEditRemoved = [];
    const spEditBody = c22P.bodyToText('　　正文结尾。\n贴主:Alex Y. Grey于2026_12_25 12:30:00編輯', { cleanAds: true, onRemove: (l) => spEditRemoved.push(l) });
    eq([spEditBody, spEditRemoved.length], ['　　正文结尾。', 1], 'cool18 isAdLine 清理含空格用户名与繁体編輯尾注');
    const pwCore = new C22Core({ outputRoot: folder('c22-paywall'), delayMs: 0, fetchPage: async () => paywallHtml });
    const pwRes = await pwCore.scrape([c22P.BBS4 + '14657619'], { deep: true });
    eq(pwRes.paywalled.length, 1, 'Cool18Core.scrape 汇总返回 paywalled 列表');

    // 22.3 cool18 同楼主跟帖跨书拦截 + 搬运工繁简书名匹配
    const crossChildRes = c22P.filterFollowupChapters(JSON.stringify([
      { tid: '14656106', uid: '51554611', username: '齊人', size: '45178', subject: '【美少女綺思妙想】（完）（非色文）作者：齊人' },
      { tid: '14656107', uid: '99999', username: '搬运工', size: '12000', subject: '【美少女一家之主】（2）续' },
    ]), { tid: '14656105', rootTid: 14656105, uid: '51554611', author: '齊人', title: '**辞旧迎新**【美少女一家之主】（完）作者：齊人' });
    eq(crossChildRes.links.map((x) => x.tid), [14656107], 'filterFollowupChapters 拦截同楼主明确异书跟帖并保留同书续更');
    const tradSimpChild = c22P.filterFollowupChapters(JSON.stringify([
      { tid: '2001', uid: '888', username: '热心人', size: '8000', subject: '【欲望都市】（5-6）' },
    ]), { tid: '2000', rootTid: 2000, uid: '111', author: '楼主', title: '【慾望都市】（1-4）' });
    eq(tradSimpChild.links.map((x) => x.tid), [2001], 'filterFollowupChapters 非同发帖人续更兼容繁简书名匹配');

    // 22.4 cool18 《仙母种情录》多卷紧贴编号、.0 小数点区间、番外/前传虚拟卷隔离、上中下卷、重写版与防年份拼区间
    eq(c22P.chapterKey('【仙母种情录】(１.０－２.５７)作者:欢莫平', 14212342), [1, 0, 0, 14212342, 57], 'chapterKey 支持 1.0-2.57 小数点卷首 .0 与全角点');
    eq(c22P.chapterKey('【仙母种情录】２（１０－１５）', 14490069), [2, 10, 0, 14490069, 15], 'chapterKey 识别书名括号后紧贴卷号 2（10-15）防止跨卷互吞');
    eq(c22P.chapterKey('【仙母种情录】（番外3 太素金针）', 14551675), [c22P.EXTRA_VOL, 3, 0, 14551675, 3], 'chapterKey 隔离带编号番外至虚拟卷避免吞正文第3章');
    eq(c22P.chapterKey('【仙母种情录】（前传-仙子藏香１）', 14376038), [c22P.PREQUEL_VOL, 1, 0, 14376038, 1], 'chapterKey 隔离带编号前传至卷首虚拟卷避免吞正文第1章');
    eq(c22P.chapterKey('【仙母种情录】（番外情镌于天　上）', 14490107)[2], 1, 'chapterKey 无数字番外保留上/中/下部序');
    eq(c22P.chapterKey('【仙母种情录】（番外情镌于天　下）', 14490109)[2], 3, 'chapterKey 无数字番外下部序排在上/中之后');
    eq(c22P.chapterKey('**辞旧迎新**《西门采莲》上卷', 14656637), [1, 0, 0, 14656637, 0], 'chapterKey 支持 上卷/中卷/下卷 卷序解析');
    eq(c22P.chapterKey('【小欢喜之重生方一凡】（35重写版）作者：北斗星司', 14654901), [0, 35, 0, 14654901, 35], 'chapterKey 支持（35重写版）括号尾缀');
    eq(c22P.chapterKey('测试作品（2024）', 1), [1e9, 0, 0, 1, 0], 'chapterKey 不把无单位纯年份括号（2024）当成第 2024 章');
    eq(c22P.chapterKey('【测试书】（2024）（1）', 3), [0, 1, 0, 3, 1], 'chapterKey 跳过纯年份括号（2024）命中后续圆括号单章（1）');
    eq(c22P.chapterKey('重生2023之我的女友 1', 2), [0, 1, 0, 2, 1], 'chapterKey 裸数字兜底不把不相连年份 2023 与 1 错拼成 1-2023 区间');

    // 端到端验证：同一本书同时含正文 1-14、第二卷 2(10-15)、前传1、番外3、番外上/下，全部保留不互吞且按前传→卷一→卷二→番外排序，缺章检测不被虚拟卷干扰
    {
      const xmRoot = folder('c22-xianmu-order');
      const xmPages = {
        1: '<h1 class="main-title">【测试仙录】（1-5）作者：欢莫平</h1><pre>　　卷一开头。<a href="index.php?tid=2">【测试仙录】2（1-5）</a><a href="index.php?tid=3">【测试仙录】（前传1）</a><a href="index.php?tid=4">【测试仙录】（番外3）</a><a href="index.php?tid=5">【测试仙录】（番外 下）</a><a href="index.php?tid=6">【测试仙录】（番外 上）</a></pre>',
        2: '<h1 class="main-title">【测试仙录】2（1-5）</h1><pre>　　卷二开头。</pre>',
        3: '<h1 class="main-title">【测试仙录】（前传1）</h1><pre>　　前传内容。</pre>',
        4: '<h1 class="main-title">【测试仙录】（番外3）</h1><pre>　　番外三内容。</pre>',
        5: '<h1 class="main-title">【测试仙录】（番外 下）</h1><pre>　　番外下内容。</pre>',
        6: '<h1 class="main-title">【测试仙录】（番外 上）</h1><pre>　　番外上内容。</pre>',
      };
      const xmCore = new C22Core({ outputRoot: xmRoot, delayMs: 0, fetchPage: async (u) => xmPages[u.match(/tid=(\d+)/)[1]] });
      const xmRes = await xmCore.scrape([c22P.BBS4 + '1'], { deep: true });
      eq(xmRes.count, 6, '前传/卷一/卷二/番外全部保留零互吞');
      eq(xmRes.files.map((f) => f.replace(/^\d+_/, '')), [
        '【测试仙录】（前传1）.txt',
        '【测试仙录】（1-5）作者：欢莫平.txt',
        '【测试仙录】2（1-5）.txt',
        '【测试仙录】（番外3）.txt',
        '【测试仙录】（番外_上）.txt',
        '【测试仙录】（番外_下）.txt',
      ], '排序严格满足 前传→卷一→卷二→番外编号→番外上/下');
      eq(fg22([{ cover: { vol: c22P.EXTRA_VOL, a: 3, b: 3 }, key: [c22P.EXTRA_VOL, 3, 0, 4, 3] }]), [], 'findGaps 忽略虚拟番外卷');
    }

    // 22.5 cool18 buildMergedName 修复冒号副标题当作者、无括号区间裸作者与小数点卷章命名
    eq(c22P.extractBookCore('阴蒂茎茎（11）：門關上後，她把手指插進自己的後面[原创]『都市』'), '阴蒂茎茎', 'extractBookCore 剥除括号章号后的冒号章节副标题');
    eq(bmn22([{ key: [0, 11, 0, 1, 11], t: { title: '阴蒂茎茎（11）：門關上後，她把手指插進自己的後面[原创]『都市』', author: 'pointkick' } }]), '阴蒂茎茎【11-11】作者：pointkick.txt', 'buildMergedName 不把冒号章节副标题误当成作者名');
    eq(bmn22([{ key: [0, 1, 0, 2, 12], t: { title: '【TS的师尊】1-12zhyjd', author: 'up' } }]), 'TS的师尊【1-12】作者：zhyjd.txt', 'buildMergedName 提取无括号区间后紧贴裸作者');
    eq(bmn22([{ key: [0, 1, 0, 3, 10], t: { title: '【开局秒杀】1-10 绿色系', author: 'up' } }]), '开局秒杀【1-10】作者：绿色系.txt', 'buildMergedName 提取无括号区间后空格分隔裸作者');
    eq(bmn22([{ key: [66, 3, 0, 4, 7], t: { title: '【赘婿的荣耀】（66.3-66.7） 作者：棺材里的笑声『伦理』', author: 'up' } }]), '赘婿的荣耀【66.3-66.7】作者：棺材里的笑声.txt', 'buildMergedName 小数点卷章保留完整卷点区间');
    eq(bmn22([{ key: [1, 1, 0, 5, 11], t: { title: '【失踪的飞机杯BE线续写】1.1-2.11作:土御门', author: 'up' } }]), '失踪的飞机杯BE线续写【1.1-2.11】作者：土御门.txt', 'buildMergedName 跨卷小数点区间保留 1.1-2.11');

    // 22.6 Pixiv emptyContentHint 不误标普通空正文为 R-18；正文首行自带相同标题不重复双写；302 登录跳转归类 auth；带引号 Cookie；无小说作者不打误导日志
    {
      const p22Root = folder('px22-empty-and-duphead');
      const px22 = new PxCore22({ outputRoot: p22Root, cookie: '', saveUrlNote: false });
      px22.api = {
        async seriesMeta() { return { id: '220', title: '测试系列', userId: '1', userName: '作者', publishedContentCount: 2, latestNovelId: '2202', lastPublishedTimestamp: 100 }; },
        async seriesAll() {
          return {
            meta: { id: '220', title: '测试系列', userId: '1', userName: '作者', publishedContentCount: 2, latestNovelId: '2202', lastPublishedTimestamp: 100 },
            chapters: [
              { id: '2201', order: 1, title: '第二十六章 值班室' },
              { id: '2202', order: 2, title: '普通登录限定章' },
            ],
          };
        },
        async novel(id) {
          if (id === '2201') {
            return { id, title: '第二十六章 值班室', userId: '1', userName: '作者', content: '[chapter:第二十六章 值班室]\n\n值班室正文。', tags: [], xRestrict: 0, raw: { restrict: 0 } };
          }
          return { id, title: '普通登录限定章', userId: '1', userName: '作者', content: '', tags: [], xRestrict: 0, raw: { restrict: 0, isLoginOnly: true } };
        },
      };
      const sr22 = await px22.downloadSeries('220');
      const ch1Txt = fs.readFileSync(px22.writer.safePath(px22.writer.manifest.series['220'].files[0].file), 'utf8');
      eq((ch1Txt.match(/第二十六章 值班室/g) || []).length, 1, 'Pixiv 系列章节正文首行与标题相同时不再重复双写章节名');
      eq(sr22.failures[0].r18Hidden, undefined, '非 R-18 登录限定空正文不打 r18Hidden 标记');
      eq(/R-18/.test(sr22.failures[0].message), false, '非 R-18 空正文提示不混入 R-18 文案');
      const merged22 = fs.readFileSync(sr22.mergedFile, 'utf8');
      eq(merged22.includes('本章为 R-18 章节'), false, 'writeMerged 不把非 R-18 登录限定空正文误标为 R-18 占位');
      const { ScrapeManager: Sm22 } = load('src/service/scrape.js', {
        vscode: {
          window: { createOutputChannel: () => ({ appendLine() {}, dispose() {} }) },
          workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
        },
      });
      const sm22 = new Sm22({ subscriptions: [] });
      sm22.pixivOutputRoot = () => p22Root;
      eq(sm22.snapshot().series[0].r18HiddenOnly, undefined, 'snapshot 不把非 R-18 空正文失败系列误判为 r18HiddenOnly');
    }
    {
      const f22 = new PxFetcher22({ intervalMs: 200, maxRetries: 0 });
      f22._pace = async () => {};
      f22._request = async () => ({ status: 302, headers: { location: 'https://accounts.pixiv.net/login' }, text: '', json: null });
      let authErr22 = null;
      try { await f22.getJson('https://www.pixiv.net/ajax/novel/1'); } catch (e) { authErr22 = e; }
      eq(authErr22 && authErr22.kind, 'auth', 'Pixiv Fetcher 302 重定向到 accounts.pixiv.net/login 归类为 auth');
      eq(exCk22('PHPSESSID="123456_abcdef12345678"'), 'PHPSESSID=123456_abcdef12345678', 'extractCookie 兼容剥除 PHPSESSID 两侧引号');
      const silentLogs = [];
      const noNovelApi = new PxApi22({
        async getJson(u) {
          if (u.includes('/profile/all')) return { novels: [], novelSeries: [] };
          const err = new Error('404');
          err.kind = 'notfound';
          throw err;
        },
      }, { log: (m) => silentLogs.push(m) });
      const nnw = await noNovelApi.userWorks('21848');
      eq([nnw.novelIds.length, silentLogs.length], [0, 0], 'Api.userWorks 对 profile/all 正常返回空列表的作者不输出 novels/all 404 误导日志');
    }

    // 22.7 chapters / transforms 与 Pixiv 书名括号前缀及前篇/间章/外传/Ch./Part/日文序终章对齐；【第1卷】不被误吃
    const pxChLines = [
      '【枯荣双鱼】第一章：窭贫终日，莫知我艰',
      '【枯荣双鱼】 第2章：浣纱血污，寄人篱下',
      '前篇 初遇',
      '间章 阴影',
      '外传 往事',
      'Ch.12 序幕',
      'Part 3 终结',
      'プロローグ',
      '前篇已经提到过这件事，不再赘述。',
    ];
    eq(chapters.chapterEntries(pxChLines).map((e) => e.line), [0, 1, 2, 3, 4, 5, 6, 7], 'chapters 识别书名括号前缀与前篇/间章/外传/Ch./Part/プロローグ且不误判正文');
    eq(chapters.chapterNumber('【枯荣双鱼】第一章：窭贫终日'), 1, 'chapterNumber 解析书名括号前缀后的章号');
    eq(chapters.chapterNumber('Ch.12 序幕'), 12, 'chapterNumber 解析 Ch.12');
    eq(chapters.unifyChapterNumbers(['【枯荣双鱼】第2章 标题', '【第1卷】【第2章】']).lines, ['【枯荣双鱼】第二章 标题', '【第一卷】【第二章】'], 'unifyChapterNumbers 同时支持【书名】第N章与【第1卷】【第2章】');
    eq(transforms.scanLines(['【枯荣双鱼】 第一卷 第一章 标题', '前篇 初遇']).mid, [], 'scanLines 豁免书名括号前缀与前篇标题内的正常分隔空格');

    // 22.8 zh-convert 实战繁体高频漏转回归（喘息著说/迎合著/乾物女/吹乾之后/快乾/擅於，同时保护合著与包覆）
    eq(
      t2s22('她喘息著說：「別鬧」，一邊迎合著他，而那本兩人合著《史記》的乾物女妹妹把頭髮吹乾之後，浴巾沒那麼快乾，她一向擅於整理與包覆。'),
      '她喘息着说：「别闹」，一边迎合着他，而那本两人合著《史记》的干物女妹妹把头发吹干之后，浴巾没那么快干，她一向擅于整理与包覆。',
      'zh-convert 精准转换喘息著说/迎合著/乾物女/吹乾之后/快乾/擅於并持续保护合著与包覆'
    );

    // 22.9 http.js 请求总耗时超时后同时销毁正在读取的响应流
    {
      let resDestroyed = false;
      const fakeHttp22 = {
        request: (_opts, cb) => {
          const req = new EventEmitter();
          req.destroy = () => {};
          req.end = () => {
            const res = new EventEmitter();
            res.statusCode = 200;
            res.headers = {};
            res.destroy = () => { resDestroyed = true; };
            cb(res);
          };
          return req;
        },
      };
      const keep22 = setTimeout(() => {}, 250);
      try {
        await assert.rejects(() => requestHttpBuffer('http://example.com/hang', { timeoutMs: 25, httpModule: fakeHttp22 }), /请求总耗时超时/);
      } finally {
        clearTimeout(keep22);
      }
      pass++;
      eq(resDestroyed, true, 'http.js 总耗时超时时同步销毁阻塞响应流');
    }
  }

  // ── 23. v0.20.18 线上抓取实测与全模块深度审查回归 ──
  {
    const c23P = require('../src/engine/cool18/parse');
    const { Cool18Core: C23Core, buildMergedName: buildM23 } = require('../src/engine/cool18/core');
    const { PixivCore: PxCore23 } = require('../src/engine/pixiv/index');
    const { renderContent: render23 } = require('../src/engine/pixiv/render');
    const { t2s: t2s23 } = require('../src/engine/zh-convert');

    // 23.1 cool18 复合部卷章不被“第一部”抢号互吞；15+番外、前传/番外中文号、十六大结局、大结局上、第一卷外传下、前传1-3 虚拟卷
    eq(c23P.chapterKey('【乳胶女神们的生活】（第一部第4卷113-119）作者：cxz32426', 1), [4, 113, 0, 1, 119], 'chapterKey 复合第一部第4卷113-119不被第一部抢号');
    eq(c23P.chapterKey('【乳胶女神们的生活】（第一部第4卷120-123）作者：cxz32426', 2), [4, 120, 0, 2, 123], 'chapterKey 复合第一部第4卷120-123保留真实区间');
    eq(c23P.chapterKey('【测试书】第二部（11-20）', 3), [2, 11, 0, 3, 20], 'chapterKey 无卷号时第X部升格卷号并保留括号章区间');
    eq(c23P.chapterKey('【我和青梅竹马的绿帽人生】（15+番外）作者：绿色系', 4), [0, 15, 0, 4, 15], 'chapterKey （15+番外）不被18+去毒误删且不误归番外虚拟卷');
    eq(c23P.chapterKey('【尚风舞蹈团的美妇们】（前传一 ） 作者：zhong2sima', 5), [c23P.PREQUEL_VOL, 1, 0, 5, 1], 'chapterKey （前传一）识别为前传虚拟卷第1章');
    eq(c23P.chapterKey('【尚风舞蹈团的美妇们】（前传二） 作者：zhong2sima', 6), [c23P.PREQUEL_VOL, 2, 0, 6, 2], 'chapterKey （前传二）识别为前传虚拟卷第2章');
    eq(c23P.chapterKey('【妻子与学生的秘密】（番外二：种驴）作者：醉玉', 7), [c23P.EXTRA_VOL, 2, 0, 7, 2], 'chapterKey （番外二：副标题）识别为番外虚拟卷第2章');
    eq(c23P.chapterKey('【巧遇之后】（十六 大结局）作者：夜临落', 8), [0, 16, 0, 8, 16], 'chapterKey （十六 大结局）保留第16章正文号');
    eq(c23P.chapterKey('【我的大学教授妻子】（大结局上）作者：xiyan', 9), [c23P.EXTRA_VOL, 0, 1, 9, 0], 'chapterKey （大结局上）归入尾部虚拟卷并保留部序1');
    eq(c23P.chapterKey('【东洲西艳录】第一卷（外传 下） 作者：Storial Enigma', 10), [1, 1e8, 3, 10, 0], 'chapterKey 第一卷（外传 下）保留卷1并置卷尾带部序3');
    eq(c23P.chapterKey('【沉渊慕月】（前传1-3） 作者：风言疯语', 11), [c23P.PREQUEL_VOL, 1, 0, 11, 3], 'chapterKey （前传1-3）不被数字区间截断保持前传虚拟卷');
    eq(c23P.chapterKey('【测试书】（1-50 含番外）', 12), [0, 1, 0, 12, 50], 'chapterKey （1-50 含番外）保留正文卷0不误归番外虚拟卷');

    // 23.2 cool18 0起始区间主帖 (0-20完结) 排序首位不甩到末尾；BE结局上/下从子帖反查按上→下排列且混排括号判完结
    {
      const r0Dir = folder('c23-zero-start');
      const zeroPages = {
        10: '<h1 class="main-title">【退役勇者】（0-20完结）作者：kai</h1><pre>　　序章\n　　第1章 开端\n　　第2章 旅途\n　　第3章 转折\n<a href="' + pageUrl(11) + '">【退役勇者】（4-10）</a><a href="' + pageUrl(12) + '">【退役勇者】（11-20完结）</a></pre>',
        11: '<h1 class="main-title">【退役勇者】（4-10）</h1><pre>　　第四至十章正文。</pre>',
        12: '<h1 class="main-title">【退役勇者】（11-20完结）</h1><pre>　　第十一至二十章正文。</pre>',
      };
      const zeroCore = new C23Core({ outputRoot: r0Dir, delayMs: 0, fetchPage: async (u) => zeroPages[u.match(/tid=(\d+)/)[1]], log: () => {} });
      const zeroRes = await zeroCore.scrape([pageUrl(10)], { deep: true });
      eq(zeroRes.files, ['001_【退役勇者】（0-20完结）作者：kai.txt', '002_【退役勇者】（4-10）.txt', '003_【退役勇者】（11-20完结）.txt'], '0起始区间主帖(0-20)排在首位不被甩到末尾');
      eq(zeroRes.missing, [], '0起始多章主帖+子帖不误报缺章');
    }
    {
      const beDir = folder('c23-be-order');
      const wrapBe = (title, body, rootid = 200) =>
        '<h1 class="main-title">' + title + '</h1>送交者: <a>楼主</a> 于 2026-12-26 01:00' +
        '<div id="content-section"><pre>' + body + '</pre></div><ul class="thread-list"></ul><input type="hidden" name="rootid" value="' + rootid + '"/>';
      const bePages = {
        200: wrapBe('【结局测试书】（11 上)作者：甲', '　　十一章上。'),
        201: wrapBe('【结局测试书】（11 下)作者：甲', '　　十一章下。'),
        202: wrapBe('【结局测试书】（be结局 上)作者：甲', '　　结局上。'),
        203: wrapBe('【结局测试书】（be结局 下)作者：甲', '　　结局下。'),
      };
      const beTree = [
        { tid: '201', uid: '1', username: '楼主', size: '5000', subject: '【结局测试书】（11 下)作者：甲' },
        { tid: '202', uid: '1', username: '楼主', size: '5000', subject: '【结局测试书】（be结局 上)作者：甲' },
        { tid: '203', uid: '1', username: '楼主', size: '5000', subject: '【结局测试书】（be结局 下)作者：甲' },
      ];
      const beCore = new C23Core({
        outputRoot: beDir,
        delayMs: 0,
        fetchPage: async (u) => (u.includes('achildlist') ? JSON.stringify(beTree) : bePages[u.match(/tid=(\d+)/)[1]]),
        log: () => {},
      });
      const beRes = await beCore.scrape([pageUrl(202)], { deep: true });
      eq(beRes.files.map((f) => f.replace(/^00\d_【结局测试书】/, '')), ['（11_上)作者：甲.txt', '（11_下)作者：甲.txt', '（be结局_上)作者：甲.txt', '（be结局_下)作者：甲.txt'], '从（be结局 上)反查全本按 11上→11下→be结局上→be结局下 排序');
      eq(fs.readdirSync(beRes.outDir).some((n) => n === '结局测试书【完】作者：甲.txt'), true, '混排括号（be结局 下)正确识别为【完】合集名');
    }

    // 23.3 buildMergedName 虚拟卷范围回退、前传不覆盖主书名、残破署名清理、不误吞普通句、大结局上不误标完结
    eq(buildM23([{ key: [c23P.PREQUEL_VOL, 1, 0, 1, 3], t: { title: '【沉渊慕月】（前传1-3） 作者：风言疯语', author: '送交者' } }]), '沉渊慕月【1-3】作者：风言疯语.txt', '纯前传合集保留前传章号范围【1-3】');
    eq(buildM23([
      { key: [c23P.PREQUEL_VOL, 1, 0, 1, 1], t: { title: '前传（1）', author: '搬运工' } },
      { key: [0, 1, 0, 2, 10], t: { title: '玄幻正篇（1-10完）大神', author: '搬运工' } },
    ]), '玄幻正篇【完】作者：大神.txt', '含前传帖时优先采用正文主帖书名与作者');
    eq(buildM23([{ key: [c23P.EXTRA_VOL, 1, 0, 1, 2], t: { title: '蜜母乱情（番外 1-2）作者：GStar（原）改编者：pighei（本书作者）', author: '送交者' } }]), '蜜母乱情【1-2】作者：GStar.txt', '无括号标题带前缀括号区间与复合署名不残留孤立括号');
    eq(buildM23([{ key: [1e9, 0, 0, 1, 0], t: { title: '你以为作者做不到吗？哈哈，做不到就硬来', author: '发帖人' } }]), '你以为作者做不到吗？哈哈，做不到就硬来【1-1】作者：发帖人.txt', '普通句含“作者”不误抽半句话当作者名');
    eq(buildM23([{ key: [c23P.EXTRA_VOL, 0, 1, 1, 0], t: { title: '【测试妻】（大结局上）作者：xiyan', author: '送交者' } }]), '测试妻【1-1】作者：xiyan.txt', '（大结局上）不误判为已完结');

    // 23.4 bodyToText 居中多全角标题不误触 inProse 防元信息粘连；extractThread 收紧日期且支持跨行旧文 refBook
    eq(
      c23P.bodyToText('　　　　　　【妖尘录】（1-12）<p></p>作者：九落\n字数：46094<p></p>　　简介：正文开始。'),
      '　　　　　　【妖尘录】（1-12）\n\n作者：九落\n字数：46094\n　　简介：正文开始。',
      'bodyToText 居中多全角书名行不误触发 inProse，作者与字数保持分行'
    );
    const th23 = c23P.extractThread(
      '<h1 class="main-title">【主书】</h1>送交者: <a>甲</a> 于 2026-12-26 10:00 浏览<div id="content-section"><pre>' +
      '旧文：【无关旧书】\n<a href="' + pageUrl(999) + '">' + pageUrl(999) + '</a>\n　　故事发生于 2020-01-01 的那个夜晚。</pre></div>'
    );
    eq(th23.date, '2026-12-26 10:00', 'extractThread 仅提取规范发帖日期不吞尾随文本或正文日期');
    eq(th23.links[0] && th23.links[0].refBook, '无关旧书', 'extractThread 支持跨行回看裸URL前一行旧文书名');

    // 23.5 Pixiv renderContent 双向嵌套 [b:[chapter:]] 与 [chapter:[b:]]；首行空白归一去重；writeMerged 失败章保留列表标题；日语/前言标题不重复拼第N话
    const rBiChap = render23('[b:[chapter:第一章 序幕]]\n[chapter:[i:第二章 尾声]]\n正文');
    eq(rBiChap.text, '第一章 序幕\n第二章 尾声\n正文', 'renderContent 双向嵌套 [b:[chapter:]] 与 [chapter:[i:]] 均干净还原');
    eq(rBiChap.unknown, [], 'renderContent 双向嵌套零未知标记残留');
    {
      const px23Root = folder('px23-series');
      const px23 = new PxCore23({ outputRoot: px23Root, saveUrlNote: false });
      px23.api.seriesAll = async () => ({
        meta: { id: '230', title: '混合系列', userId: '23', userName: '作者', publishedContentCount: 4 },
        chapters: [
          { id: '2301', order: 1, title: '前言' },
          { id: '2302', order: 2, title: '第一巻 始動' },
          { id: '2303', order: 3, title: '前編 旅立ち' },
          { id: '2304', order: 4, title: '第四章 失落之城' },
        ],
      });
      px23.api.novel = async (id) => {
        if (id === '2304') throw new Error('超时');
        if (id === '2301') return { id, title: '前言', userId: '23', userName: '作者', content: '[chapter:前言]\n正文一', tags: [] };
        if (id === '2302') return { id, title: '第一巻 始動', userId: '23', userName: '作者', content: '第一巻　始動\n正文二', tags: [] };
        return { id, title: '前編 旅立ち', userId: '23', userName: '作者', content: '正文三', tags: [] };
      };
      const px23Res = await px23.downloadSeries('230');
      const merged23 = fs.readFileSync(px23Res.mergedFile, 'utf8');
      eq(merged23.includes('第1话 前言'), false, 'Pixiv 前言标题不重复拼接第1话');
      eq(merged23.includes('第2话 第一巻'), false, 'Pixiv 日文第一巻不重复拼接第2话');
      eq(merged23.includes('第3话 前編'), false, 'Pixiv 日文前編不重复拼接第3话');
      eq(merged23.split('第一巻　始動').length - 1, 1, 'Pixiv 首行标题去重忽略全半角空格差异防双写');
      eq(merged23.includes('第四章 失落之城\r\n\r\n（本章下载失败'), true, 'Pixiv writeMerged 失败章保留列表真实标题');
    }

    // 23.6 chapters / transforms 增强：破折号紧贴含感叹号标题、行尾单句号标题、第一部《卷名》第N章防抢号、第一卷之一归章、日文巻/前言/前編/外伝
    const ch23Lines = [
      '前言',
      '第一部《命運女神》第一章 序幕',
      '第一部《命運女神》第二章〈跟隨者〉',
      '《沙羅雙樹》第二部：《命運執行者》 第一章',
      '第七回——闖入！猛鬼廢校！上！',
      '第三回——初次的合作直播。',
      '第一卷之一',
      '第一卷之二',
      '第一巻 序幕',
      '前編 旅立ち',
      '外伝 往事',
      'Prologue: Dawn',
      '第一节 老师讲完了课。',
    ];
    const ch23Entries = chapters.chapterEntries(ch23Lines);
    eq(ch23Entries.map((e) => e.line), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 'chapters 精准识别全部新形态章节并继续拦截正文句');
    eq(ch23Entries.find((e) => e.line === 6).kind, 'chapter', '第一卷之一 识别为 chapter 而非 volume');
    eq([chapters.chapterNumber(ch23Lines[1]), chapters.chapterNumber(ch23Lines[2]), chapters.chapterNumber(ch23Lines[3]), chapters.chapterNumber(ch23Lines[6]), chapters.chapterNumber(ch23Lines[7])],
      [1, 2, 1, 1, 2], 'chapterNumber 正确解析第一部第N章与第一卷之N');
    eq(chapters.chapterGaps([ch23Lines[1], ch23Lines[2], ch23Lines[3]]).totalDuplicates, 0, 'chapterGaps 按第一部/第二部分卷不误报重复第1章');
    eq(transforms.scanLines(['前言 说明', '第一巻 序幕', '外伝 往事']).mid, [], 'transforms.scanLines 豁免前言/第一巻/外伝分隔空格');

    // 23.7 zh-convert 实战繁体 Pixiv 剩余乾漏转收敛并保护大乾/人名
    eq(
      t2s23('她嗓子一定很乾，他們榨乾人民血汗錢，高局長和他乾了杯茶；大乾王朝的林乾扭轉乾坤。'),
      '她嗓子一定很干，他们榨干人民血汗钱，高局长和他干了杯茶；大乾王朝的林乾扭转乾坤。',
      'zh-convert 精准转换很乾/榨乾+宾语/乾了杯茶并继续保护大乾/林乾/乾坤'
    );
  }

  // ── 24. v0.20.19 双站线上抓取深度审查与核心引擎回归 ──
  {
    const c24P = require('../src/engine/cool18/parse');
    const { Cool18Core: C24Core, buildMergedName: buildM24, findGaps: fg24 } = require('../src/engine/cool18/core');
    const { PixivCore: PxCore24 } = require('../src/engine/pixiv/index');
    const { renderContent: render24 } = require('../src/engine/pixiv/render');
    const { t2s: t2s24 } = require('../src/engine/zh-convert');

    // 24.1 cool18 纯（上）/（下）主帖+跟帖不倒置、无编号主帖不被无编号跟帖反超
    eq(c24P.chapterKey('【突然觉醒读心】（上）作者：月伶', 1), [0, 0, 1, 1, 0], 'chapterKey 识别独立圆括号（上）为卷0部序1');
    eq(c24P.chapterKey('【突然觉醒读心】（下）作者：月伶', 2), [0, 0, 3, 2, 0], 'chapterKey 识别独立圆括号（下）为卷0部序3');
    eq(c24P.chapterKey('【厕所隔间的电话号码】（下，完结）', 3), [0, 0, 3, 3, 0], 'chapterKey 识别（下，完结）部序3');
    eq(c24P.chapterKey('【对账】上 短篇 完结 作者：红粉佳人', 4), [0, 0, 1, 4, 0], 'chapterKey 识别】上 短篇 完结 为部序1');
    eq(c24P.chapterKey('【隐黑】（同人前传：契约 上）作者：Forccw', 5), [c24P.PREQUEL_VOL, 0, 1, 5, 0], 'chapterKey 识别（同人前传：契约 上）为前传虚拟卷部序1');
    eq(c24P.chapterKey('【毒·爱】（前传）作者：陈水心', 6), [c24P.PREQUEL_VOL, 0, 0, 6, 0], 'chapterKey 无编号独立（前传）归入前传虚拟卷');
    eq(c24P.chapterKey('【金诱色诱之小风传】（完结篇）作者：fbcc', 7), [c24P.EXTRA_VOL, 0, 0, 7, 0], 'chapterKey 独立（完结篇）归入尾部虚拟卷');
    eq(c24P.chapterKey('【出现在色情网站上的教师妈妈】（15-）', 8), [0, 15, 0, 8, 15], 'chapterKey 识别开放起始区间（15-）');
    eq(c24P.chapterKey('【婚姻裂痕：妻子的秘密】(第一、二、三卷完结) 作者：da訪客', 9), [1, 0, 0, 9, 0], 'chapterKey 识别顿号列举多卷（第一、二、三卷）');
    eq(c24P.chapterKey('【淫女前传】：革命往事·偷走一个女王（引子）', 10), [0, 0, 0, 10, 0], 'chapterKey 识别独立（引子）排在（上）之前');
    {
      const udDir = folder('c24-updown');
      const wrapUd = (title, body, rootid = 300) =>
        '<h1 class="main-title">' + title + '</h1>送交者: <a>月伶</a> 于 2026-12-26 02:00' +
        '<div id="content-section"><pre>' + body + '</pre></div><ul class="thread-list"></ul><input type="hidden" name="rootid" value="' + rootid + '"/>';
      const udPages = {
        300: wrapUd('【测试读心】（上）作者：月伶', '　　上篇正文。'),
        301: wrapUd('【测试读心】（下）作者：月伶', '　　下篇正文。'),
      };
      const udTree = [{ tid: '301', uid: '1', username: '月伶', size: '19000', subject: '【测试读心】（下）作者：月伶' }];
      const udCore = new C24Core({
        outputRoot: udDir,
        delayMs: 0,
        fetchPage: async (u) => (u.includes('achildlist') ? JSON.stringify(udTree) : udPages[u.match(/tid=(\d+)/)[1]]),
        log: () => {},
      });
      const udRes = await udCore.scrape([pageUrl(300)], { deep: true });
      eq(udRes.files, ['001_【测试读心】（上）作者：月伶.txt', '002_【测试读心】（下）作者：月伶.txt'], '纯（上）/（下）跟帖树按上→下排序且主帖不倒置');
      eq(path.basename(udRes.outDir).includes('（上）'), true, '纯（上）/（下）输出目录名采用主帖（上）');
    }
    {
      const nrDir = folder('c24-unnumbered-root');
      const wrapNr = (title, body, rootid = 400) =>
        '<h1 class="main-title">' + title + '</h1>送交者: <a>楼主</a> 于 2026-12-26 02:00' +
        '<div id="content-section"><pre>' + body + '</pre></div><ul class="thread-list"></ul><input type="hidden" name="rootid" value="' + rootid + '"/>';
      const nrPages = {
        400: wrapNr('【无编号短篇】作者：甲', '　　主帖正文。'),
        401: wrapNr('【无编号短篇】后续补充', '　　跟帖续写。'),
      };
      const nrTree = [{ tid: '401', uid: '1', username: '楼主', size: '6000', subject: '【无编号短篇】后续补充' }];
      const nrCore = new C24Core({
        outputRoot: nrDir,
        delayMs: 0,
        fetchPage: async (u) => (u.includes('achildlist') ? JSON.stringify(nrTree) : nrPages[u.match(/tid=(\d+)/)[1]]),
        log: () => {},
      });
      const nrRes = await nrCore.scrape([pageUrl(400)], { deep: true });
      eq(nrRes.files, ['001_【无编号短篇】作者：甲.txt', '002_【无编号短篇】后续补充.txt'], '无编号主帖稳排无编号跟帖之前，不被 childTree 反超');
    }

    // 24.2 cool18 findGaps 识别搬运主帖内的同书段头与独立数字/冒号分节，消除误报并保留真缺章检出
    {
      const pad = '这是一段足够长的正文内容。'.repeat(25);
      const multiBodyPost = {
        cover: { vol: 0, a: 1, b: 1 },
        key: [0, 1, 0, 1, 14],
        childCount: 4,
        t: {
          title: '【绿帽人生】1-14 作者：绿色系',
          links: [{ tid: 2 }, { tid: 3 }, { tid: 4 }],
          body: '【绿帽人生】（1-2）\n01:第一章标题\n' + pad + '\n02：第二章标题\n' + pad + '\n04\n' + pad,
        },
      };
      const gapsMulti = fg24([
        multiBodyPost,
        { cover: { vol: 0, a: 5, b: 5 }, key: [0, 5, 0, 2, 10], t: { title: '【绿帽人生】（5-10）', links: [] } },
        { cover: { vol: 0, a: 11, b: 11 }, key: [0, 11, 0, 3, 14], t: { title: '【绿帽人生】（11-14）', links: [] } },
      ]);
      eq(gapsMulti, [], 'findGaps 识别搬运主帖正文内（1-2）与独立数字分节 04，不误报缺 2、3、4 章');
      const gapsRealMissing = fg24([
        { cover: { vol: 0, a: 1, b: 1 }, key: [0, 1, 0, 1, 10], childCount: 3, t: { title: '【真缺章书】（1-10）', links: [{ tid: 2 }, { tid: 3 }], body: '　　第一章正文内容。' } },
        { cover: { vol: 0, a: 3, b: 3 }, key: [0, 3, 0, 2, 10], t: { title: '【真缺章书】（3-10）', links: [] } },
      ]);
      eq(gapsRealMissing, ['第 0 卷缺 2 章'], 'findGaps 对确实缺第 2 章的主帖仍准确报告缺章');
    }

    // 24.3 cool18 buildMergedName 过滤完結合集、支持 by 作者、空格作者与纯卷主帖修正起始章；bodyToText <hr> 分段与首行居中检测
    eq(buildM24([{ key: [0, 1, 0, 1, 50], t: { title: '《雙性小雪：束縛日記》（1-50）完結合集', author: '搬运工' } }]), '雙性小雪：束縛日記【完】作者：搬运工.txt', 'buildMergedName 不把「完結合集」误当成作者名');
    eq(buildM24([{ key: [c24P.PREQUEL_VOL, 0, 0, 2, 0], t: { title: '斗破苍穹之千年变前传(完） by 路人甲乙丙丁戊', author: 'up' } }]), '斗破苍穹之千年变前传【完】作者：路人甲乙丙丁戊.txt', 'buildMergedName 支持 by 作者提取并从无括号书名剥除');
    eq(buildM24([{ key: [1e9, 0, 0, 3, 0], t: { title: '禁欲天堂 作者 堕落之翼', author: 'up' } }]), '禁欲天堂【1-1】作者：堕落之翼.txt', 'buildMergedName 无括号标题干净剥除空格分隔的「作者 署名」');
    eq(buildM24([{ key: [1e9, 0, 0, 4, 0], t: { title: '【站住，那位夫君】完 追忆似水.[原创]', author: 'up' } }]), '站住，那位夫君【完】作者：追忆似水.txt', 'buildMergedName 清理裸尾作者末尾孤立点号');
    eq(buildM24([
      { key: [1, 0, 0, 10, 0], t: { title: '【寻秦记原稿】第1-2卷 作者：黄易/OPUS ［未完结］', author: 'up', body: '第一卷 第一章 时空机器\n　　正文。' } },
      { key: [1, 4, 0, 11, 23], cover: { vol: 1, a: 4, b: 4 }, t: { title: '【寻秦记原稿】4-23', author: 'up', body: '第四章' } },
    ]), '寻秦记原稿【1-23】作者：黄易_OPUS.txt', 'buildMergedName 纯卷主帖正文含第1章时修正合集起始章为【1-23】');
    eq(
      c24P.bodyToText('　　　　【妖尘录】\n这是一段超过四十个字且带有句号的完整简介说明，绝对不能和居中书名合并到同一行里面。<p></p>　　正文开始。'),
      '　　　　【妖尘录】\n这是一段超过四十个字且带有句号的完整简介说明，绝对不能和居中书名合并到同一行里面。\n　　正文开始。',
      'bodyToText 仅按首行判定居中书名，避免居中书名与紧随的长简介粘连'
    );
    eq(c24P.bodyToText('　　上一段。<hr>　　下一段。'), '　　上一段。\n　　下一段。', 'bodyToText 将 <hr> 视为强段落边界不粘连');

    // 24.4 Pixiv writeMerged 改名系列遇失败章不凭空建空目录；pruned 删章触发重写 _合并.txt；Act.11.5 不拼第N话；uploadedimage 复合键优先
    {
      const px24Root = folder('px24-rename-prune');
      const px24 = new PxCore24({ outputRoot: px24Root, saveUrlNote: false });
      px24.api.seriesAll = async () => ({
        meta: { id: '240', title: '原系列名', userId: '24', userName: '作者', publishedContentCount: 2 },
        chapters: [{ id: '2401', order: 1, title: 'Act.1' }, { id: '2402', order: 2, title: 'Act.11.5' }],
      });
      px24.api.novel = async (id) => ({ id, title: id === '2401' ? 'Act.1' : 'Act.11.5', userId: '24', userName: '作者', content: '正文' + id, tags: [] });
      const first24 = await px24.downloadSeries('240');
      const merged24a = fs.readFileSync(first24.mergedFile, 'utf8');
      eq(merged24a.includes('第1话 Act.1') || merged24a.includes('第2话 Act.11.5'), false, 'Pixiv Act.1 / Act.11.5 标题不重复拼接第N话');
      const authorDir = path.dirname(path.dirname(first24.mergedFile));
      const dirsBefore = fs.readdirSync(authorDir);
      // 模拟系列改名 + 删掉第2章 + 新增失败第3章
      px24.api.seriesAll = async () => ({
        meta: { id: '240', title: '改名后系列', userId: '24', userName: '作者', publishedContentCount: 2 },
        chapters: [{ id: '2401', order: 1, title: 'Act.1' }, { id: '2403', order: 2, title: 'Act.2' }],
      });
      px24.api.novel = async (id) => {
        if (id === '2403') throw new Error('网络超时');
        return { id, title: 'Act.1', userId: '24', userName: '作者', content: '正文2401', tags: [] };
      };
      await px24.downloadSeries('240');
      eq(fs.readdirSync(authorDir), dirsBefore, 'Pixiv writeMerged 在系列改名且遇失败章时绝不凭空创建新的空目录');
      // 模拟远端把失败章也移除（只剩 2401 且 publishedContentCount 仍设相同模拟滞后），pruned/失败清零仍触发重写 _合并.txt
      px24.writer.manifest.series['240'].count = 1;
      px24.api.seriesAll = async () => ({
        meta: { id: '240', title: '改名后系列', userId: '24', userName: '作者', publishedContentCount: 1 },
        chapters: [{ id: '2401', order: 1, title: 'Act.1' }],
      });
      await px24.downloadSeries('240');
      const merged24b = fs.readFileSync(first24.mergedFile, 'utf8');
      eq(merged24b.includes('Act.2'), false, 'Pixiv 远端移除失败章节且无新增时仍及时重写 _合并.txt');
      eq(
        render24('[uploadedimage:99-2]', { embeddedImages: { '99-2': { urls: { original: 'https://i.pximg.net/p2.png' } }, '99': { urls: { original: 'https://i.pximg.net/p1.png' } } } }).text,
        '［内嵌插图］https://i.pximg.net/p2.png',
        'renderContent [uploadedimage:id-page] 优先匹配复合键'
      );
    }

    // 24.5 chapters / transforms：同行卷副标题+章归 chapter、整行括号完结落款过滤、独立第X部升级分卷、Act.N 含小数识别
    const sjLines = [
      '楔子',
      '第一卷·石角一期　第一章 白沙渡口',
      '第一卷·石角一期　第二章 同窗',
      '【第一章 白沙渡口 全章完】',
      '（第二章 同窗 完）',
      '第二卷·山河一统　第一章 破阵',
      '【第一部 《命運女神》 完結】',
      '《沙羅雙樹》第二部：《命運執行者》',
      '第一章：〈完璧〉',
      '（第三部《海因斯坦城的微笑》 全劇終）',
      '第28章（完结）',
    ];
    const sjEnts = chapters.chapterEntries(sjLines);
    eq(sjEnts.map((e) => [e.line, e.kind]), [[0, 'chapter'], [1, 'chapter'], [2, 'chapter'], [5, 'chapter'], [7, 'volume'], [8, 'chapter'], [10, 'chapter']], 'chapters 正确归类同行卷副标题+章、过滤整行括号收尾落款、升级独立第X部为分卷并保留第28章（完结）');
    eq(chapters.unifyChapterNumbers(['第1卷·石角一期 第18章 破阵']).lines[0], '第一卷·石角一期 第十八章 破阵', 'unifyChapterNumbers 一次转换同行卷副标题+章的两个数字');
    eq(transforms.scanLines(['第一卷·石角一期 第一章 白沙渡口']).mid, [], 'transforms.scanLines 豁免卷副标题与章号间的正常空格');
    eq(chapters.chapterEntries(['Act.1 序', 'Act.2 承', 'Act.2.5 幕间', 'Act.3 转']).map((e) => chapters.chapterNumber(e.title)), [1, 2, null, 3], 'chapters 识别 Act.N 并将小数 Act.2.5 视为无主章号不撞车');
    eq(chapters.chapterEntries(['第一部 崛起', '第二部 巅峰', '第三部 落幕']).map((e) => e.kind), ['chapter', 'chapter', 'chapter'], '纯第X部结构（无细粒度章）保持 kind=chapter 不退化为 0 章');

    // 24.6 zh-convert 实测繁体 Pixiv 剩余 於 / 著 漏转收敛并严格保护於姓/神祇/覆盖/狼藉/著作
    eq(
      t2s24('燈火正於夜色中靜靜燃燒，流星消失於天際，他監視著史昂並確認著文宣，身旁神祇與覆蓋其上的花海一片狼藉，於先生與樊於期相較於眾人更勝於此，著史著文。'),
      '灯火正于夜色中静静燃烧，流星消失于天际，他监视着史昂并确认着文宣，身旁神祇与覆盖其上的花海一片狼藉，於先生与樊於期相较于众人更胜于此，著史著文。',
      'zh-convert 精准收敛正於/消失於/相较於/胜於/监视著史/确认著文并保护於先生/樊於期/著史/著文/神祇/覆盖/狼藉'
    );
  }

  // ── 25. v0.20.20 双站线上抓取与核心引擎深度审查回归 ──
  {
    const c25P = require('../src/engine/cool18/parse');
    const { Cool18Core: C25Core, buildMergedName: buildM25 } = require('../src/engine/cool18/core');
    const { PixivCore: PxCore25 } = require('../src/engine/pixiv/index');
    const { renderContent: render25 } = require('../src/engine/pixiv/render');
    const { t2s: t2s25 } = require('../src/engine/zh-convert');

    // 25.1 cool18 跟帖树过滤楼主提问/闲聊短回复，且 EXTRA_VOL 主帖下无编号跟帖不反超抢占目录名与合并名
    const chatFilt25 = c25P.filterFollowupChapters(JSON.stringify([
      { tid: '14657106', uid: '52646662', username: 'pig', size: '742', subject: '有什么平台可以安全的发无限制的付费内容？' },
      { tid: '14657107', uid: '52646662', username: 'pig', size: '900', subject: '感谢大家支持，下周继续更新' },
      { tid: '14657108', uid: '52646662', username: 'pig', size: '500', subject: '番外补充说明' },
      { tid: '14657109', uid: '52646662', username: 'pig', size: '3200', subject: '继续后续剧情' },
    ]), { tid: '14657102', rootTid: 14657102, uid: '52646662', author: 'pig', title: '**辞旧迎新**[暗黑高校 番外篇：狂野圣诞节（6完）' });
    eq(chatFilt25.links.map((x) => x.tid), [14657108, 14657109], 'filterFollowupChapters 拦截楼主低字数提问与闲聊回复，保留真实番外与长续更');

    {
      const exDir = folder('c25-extra-root-order');
      const wrapEx = (title, body, rootid = 600) =>
        '<h1 class="main-title">' + title + '</h1>送交者: <a>作者甲</a> 于 2026-12-26 02:00' +
        '<div id="content-section"><pre>' + body + '</pre></div><ul class="thread-list"></ul><input type="hidden" name="rootid" value="' + rootid + '"/>';
      const exPages = {
        600: wrapEx('【暗黑高校】番外篇（6完）作者：作者甲', '　　番外正文。'),
        601: wrapEx('补充长续篇', '　　长篇续更正文。'),
      };
      const exTree = [{ tid: '601', uid: '1', username: '作者甲', size: '4000', subject: '补充长续篇' }];
      const exCore = new C25Core({
        outputRoot: exDir,
        delayMs: 0,
        fetchPage: async (u) => (u.includes('achildlist') ? JSON.stringify(exTree) : exPages[u.match(/tid=(\d+)/)[1]]),
        log: () => {},
      });
      const exRes = await exCore.scrape([pageUrl(600)], { deep: true });
      eq(exRes.files, ['001_【暗黑高校】番外篇（6完）作者：作者甲.txt', '002_补充长续篇.txt'], 'EXTRA_VOL 主帖稳排无编号跟帖之前，不被反超抢占目录与合并名');
      eq(path.basename(exRes.outDir).includes('暗黑高校'), true, 'EXTRA_VOL 主帖保留原书输出目录名');
    }

    // 25.2 cool18 清理 <center><b>楼主设置：谢绝布衣用户参与回复交流</b></center> 及紧贴的 贴主:...编辑 尾注
    const removed25 = [];
    const cleanedSetting = c25P.bodyToText(
      '　　有点反胃。\n<br>贴主:G406023127于2026_12_18 7:19:18编辑<center><b>楼主设置：谢绝布衣用户参与回复交流</b></center>',
      { cleanAds: true, onRemove: (l) => removed25.push(l) }
    );
    eq([cleanedSetting, removed25.length], ['　　有点反胃。', 2], 'cool18 bodyToText 切分 <center> 并同时清理贴主编辑与楼主设置回复提示');

    // 25.3 cool18 三段小数点区间、翻译：作者、无括号含副标题括号章名、searchCool18 主帖无结果自动回退
    eq(c25P.chapterKey('【乳胶女神们的生活】1.1.1-1.4.108cxz32426', 1), [101, 1, 0, 1, 108], 'chapterKey 识别三段部卷章区间 1.1.1-1.4.108');
    eq(buildM25([{ key: [101, 1, 0, 1, 108], t: { title: '【乳胶女神们的生活】1.1.1-1.4.108cxz32426', author: 'up' } }]), '乳胶女神们的生活【1.1.1-1.4.108】作者：cxz32426.txt', 'buildMergedName 保留三段小数点区间并提取紧贴裸作者');
    eq(buildM25([{ key: [0, 1, 0, 2, 1], t: { title: '【老师，您愿意与学生（结婚实习）吗？】（序-1）翻译：路人Q『校园』', author: 'u71oz' } }]), '老师，您愿意与学生（结婚实习）吗？【1-1】作者：路人Q.txt', 'buildMergedName 识别「翻译：」署名不回退搬运工');
    eq(buildM25([{ key: [0, 8, 0, 3, 8], t: { title: '我妈说这次是我故意报复（第八章 妈妈的檀香皂）[原创]『红绿』', author: '爱补玉' } }]), '我妈说这次是我故意报复【8-8】作者：爱补玉.txt', 'buildMergedName 剥除无括号标题中含副标题的括号章节名');
    eq(c25P.extractBookCore('**辞旧迎新**[暗黑高校 - 清纯人妻（6完）'), '暗黑高校 - 清纯人妻', 'extractBookCore 剥除活动前缀后的孤立左方括号');

    {
      const searchCalls25 = [];
      const { ScrapeManager: Sm25 } = load('src/service/scrape.js', {
        vscode: {
          window: { createOutputChannel: () => ({ appendLine() {}, show() {}, dispose() {} }), showInformationMessage() {} },
          workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
        },
      });
      const sm25 = new Sm25({ subscriptions: [] });
      sm25.buildCool18 = () => ({
        async search(kw, opts) {
          searchCalls25.push({ kw, firstOnly: !!opts.firstOnly });
          return opts.firstOnly ? [] : [{ tid: 999, title: '续更回复命中' }];
        },
      });
      const sr25 = await sm25.searchCool18('特定续更');
      eq([sr25.length, searchCalls25.length, searchCalls25[0].firstOnly, searchCalls25[1].firstOnly], [1, 2, true, false], 'searchCool18 主帖搜空后自动回退全帖范围重搜');
    }

    // 25.4 Pixiv 长跨行 [i:...] 剥离、连续内嵌插图分行、去卷前缀重复章节头消重、双书名号防叠写、最終話防重拼、空列表保护本地记录
    const longItalic = '[i:' + '昔铁围长夜未旦，血曜临渊。\n\n'.repeat(60) + '是为二界相续之法。]';
    const rLong25 = render25(longItalic);
    eq([rLong25.text.includes('[i:'), rLong25.text.endsWith('是为二界相续之法。'), rLong25.unknown.length], [false, true, 0], 'renderContent 干净剥离超过 500 字的长跨行 [i:...]');
    const rImgs25 = render25('[uploadedimage:1][uploadedimage:2]《天坠圣客章》曰：', {
      embeddedImages: {
        '1': { urls: { original: 'https://i.pximg.net/a.png' } },
        '2': { urls: { original: 'https://i.pximg.net/b.png' } },
      },
    });
    eq(rImgs25.text, '［内嵌插图］https://i.pximg.net/a.png\n［内嵌插图］https://i.pximg.net/b.png\n《天坠圣客章》曰：', 'renderContent 连续内嵌插图紧贴正文时自动分行不粘连 URL');

    {
      const px25Root = folder('px25-series');
      const px25 = new PxCore25({ outputRoot: px25Root, saveUrlNote: false });
      px25.api.seriesAll = async () => ({
        meta: { id: '250', title: '《霧冠紀》阿爾比昂未竟之書', userId: '25', userName: '作者', publishedContentCount: 3 },
        chapters: [
          { id: '2501', order: 1, title: '第一卷 如此生活三十年  第三章 南林一日' },
          { id: '2502', order: 2, title: '第一卷 如此生活三十年  第十二章 好邻居坏邻居' },
          { id: '2503', order: 3, title: '最終話　いってきます' },
        ],
      });
      px25.api.novel = async (id) => {
        if (id === '2501') return { id, title: '第一卷 如此生活三十年  第三章 南林一日', userId: '25', userName: '作者', content: '第三章 南林一日\n\n南林正文。', tags: [] };
        if (id === '2502') return { id, title: '第一卷 如此生活三十年  第十二章 好邻居坏邻居', userId: '25', userName: '作者', content: '第十二章 好邻居，坏邻居\n\n邻居正文。', tags: [] };
        return { id, title: '最終話　いってきます', userId: '25', userName: '作者', content: '终话正文。', tags: [] };
      };
      const res25 = await px25.downloadSeries('250');
      const merged25 = fs.readFileSync(res25.mergedFile, 'utf8');
      eq(merged25.startsWith('《霧冠紀》阿爾比昂未竟之書\r\n'), true, 'writeMerged 书名已带《开头时不再叠写双书名号《《');
      eq((merged25.match(/第三章 南林一日/g) || []).length, 1, 'downloadSeries 消除正文首行去卷前缀重复章节头（保留完整卷+章头）');
      eq((merged25.match(/第十二章 好邻居/g) || []).length, 1, 'downloadSeries 消除含标点差异的去卷前缀重复章节头');
      eq(merged25.includes('第3话 最終話'), false, 'Pixiv 最終話 不重复拼接第3话');

      // 模拟远端异常返回空章节列表（chapters=[]）时，必须保护既有本地记录与 _合并.txt 不被清空覆写
      px25.api.seriesAll = async () => ({
        meta: { id: '250', title: '《霧冠紀》阿爾比昂未竟之書', userId: '25', userName: '作者', publishedContentCount: 0 },
        chapters: [],
      });
      await px25.downloadSeries('250');
      eq(px25.writer.manifest.series['250'].files.length, 3, 'downloadSeries 远端异常返回空章节列表时不清空既有 manifest 记录');
      eq(fs.readFileSync(res25.mergedFile, 'utf8'), merged25, 'downloadSeries 远端异常返回空章节列表时不覆写破坏既有 _合并.txt');
    }

    // 25.5 chapters / transforms：四大高频带卷章节格式归 chapter、编号与转汉字同步、装饰分隔符短行豁免
    const volChapLines25 = [
      '第一卷・第001章　帝星殞落',
      '【第一卷・第 2 章：東京灣的遺言】',
      '第一卷·缘起·第3章·裂缝里掉下来的人',
      '第一卷《霧都撿到一條龍》｜    第四章　吃故事長大的幼龍',
      '最終話　旅立ち',
      '第一卷 風起雲湧',
    ];
    const vcEnts25 = chapters.chapterEntries(volChapLines25);
    eq(vcEnts25.map((e) => [e.line, e.kind]), [[0, 'chapter'], [1, 'chapter'], [2, 'chapter'], [3, 'chapter'], [4, 'chapter'], [5, 'volume']], 'chapters 精准区分日文中点・/双中点副标题/书名号｜带卷章节与独立卷行');
    eq([0, 1, 2, 3].map((i) => chapters.chapterNumber(volChapLines25[i])), [1, 2, 3, 4], 'chapterNumber 准确解析四类带卷章节编号');
    eq(chapters.chapterGaps(volChapLines25.slice(0, 4)).totalMissing, 0, 'chapterGaps 对四类带卷章节连续识别 0 缺章');
    eq(
      chapters.unifyChapterNumbers(['第1卷・第001章 标题', '【第1卷・第 2 章：标题】', '第1卷·缘起·第3章·标题', '第1卷《卷名》｜第4章 标题']).lines,
      ['第一卷・第一章 标题', '【第一卷・第二章：标题】', '第一卷·缘起·第三章·标题', '第一卷《卷名》｜第四章 标题'],
      'unifyChapterNumbers 同步支持四类带卷章节号转汉字'
    );
    eq(transforms.isShortPunctLine('＊', 2), false, 'isShortPunctLine 豁免独立场景分隔星号 ＊');
    eq(transforms.isShortPunctLine('※', 2), false, 'isShortPunctLine 豁免独立场景分隔符号 ※');
    eq(transforms.isShortPunctLine('。', 2), true, 'isShortPunctLine 继续严格拦截残留句号短行');

    // 25.6 zh-convert 13 万字真实繁体 Pixiv 体检收敛：乾硬/乾掉/乾布/乾地上/舔乾、将於/请於/须於，保护覆纸/大乾/於先生
    eq(
      t2s25('表面乾硬的乾地上放著乾布，幼龍被舔乾後，那口乾掉的井將於四點前封閉，請於此處覆紙修補，大乾王朝的於先生說。'),
      '表面干硬的干地上放着干布，幼龙被舔干后，那口干掉的井将于四点前封闭，请于此处覆纸修补，大乾王朝的於先生说。',
      'zh-convert 精准收敛乾硬/乾地上/乾布/舔乾/乾掉/将於/请於并保护覆纸/大乾/於先生'
    );
  }

  // ── 26. v0.20.21 双站线上深度审查与核心引擎回归 ──
  {
    const c26P = require('../src/engine/cool18/parse');
    const { Cool18Core: C26Core, buildMergedName: buildM26, findGaps: fg26 } = require('../src/engine/cool18/core');
    const { PixivCore: PxCore26 } = require('../src/engine/pixiv/index');
    const { t2s: t2s26 } = require('../src/engine/zh-convert');

    // 26.1 cool18 半角缩进硬折行合并 + 保留元信息/章节/分隔线 + 短诗歌防误伤
    const asciiWrappedHtml = [
      '【新婚妻子同人-员工福利】（31）',
      '作者：秋明老司机',
      '',
      '    他低头看着窗外逐渐暗下来的天色，心里忽然涌起一阵难以言说的情绪，于是轻声说道：“今天',
      '晚上你早点回去休息吧。”',
      '    她站在门廊下微微一愣，随后抬起眼帘露出一抹浅淡的微笑，伸手整理了一下被夜风吹乱的长',
      '发，轻声回应着刚才的话语。',
      '第一章 深夜归来',
      '------',
      '    夜色深沉，街灯把两个人的影子拉得很长。',
    ].join('\n');
    const asciiMerged = c26P.bodyToText(asciiWrappedHtml, { cleanAds: false });
    eq(
      asciiMerged,
      [
        '【新婚妻子同人-员工福利】（31）',
        '作者：秋明老司机',
        '    他低头看着窗外逐渐暗下来的天色，心里忽然涌起一阵难以言说的情绪，于是轻声说道：“今天晚上你早点回去休息吧。”',
        '    她站在门廊下微微一愣，随后抬起眼帘露出一抹浅淡的微笑，伸手整理了一下被夜风吹乱的长发，轻声回应着刚才的话语。',
        '第一章 深夜归来',
        '------',
        '    夜色深沉，街灯把两个人的影子拉得很长。',
      ].join('\n'),
      'cool18 bodyToText 合并半角缩进硬折行并保留元信息、章节头与分隔线'
    );
    eq(
      c26P.bodyToText('    窗前明月光\n疑是地上霜\n    举头望明月\n低头思故乡', { cleanAds: false }),
      '    窗前明月光\n疑是地上霜\n    举头望明月\n低头思故乡',
      'cool18 bodyToText 对短行诗歌不误触发半角硬折行合并'
    );

    // 26.2 cool18 含空格作者标签、笔名含「作家」保护、主标题区【】优先、无括号紧贴区间/尾标签清理、跨卷番外防误报缺卷与错拼范围
    eq(buildM26([{ key: c26P.chapterKey('【天香世家】（1-10）作 者：修道', 1), t: { title: '【天香世家】（1-10）作 者：修道', author: '搬运工' } }]), '天香世家【1-10】作者：修道.txt', 'buildMergedName 识别带空格「作 者：」不回退搬运工');
    eq(buildM26([{ key: c26P.chapterKey('【小伙闯女校】（1）作者：小作家', 2), t: { title: '【小伙闯女校】（1）作者：小作家', author: '搬运工' } }]), '小伙闯女校【1-1】作者：小作家.txt', 'buildMergedName 保护笔名「小作家」不被协作者规则误截断');
    eq(buildM26([{ key: c26P.chapterKey('【测试书】（1）作者：张三 续写：李四', 3), t: { title: '【测试书】（1）作者：张三 续写：李四', author: '搬运工' } }]), '测试书【1-1】作者：张三.txt', 'buildMergedName 仍截断以空格分隔的协作者尾部');
    eq(c26P.extractExplicitBookTitle('【顽石录】第二十八章 波谲云诡探琉璃 - 【神秘书生】'), '顽石录', 'extractExplicitBookTitle 优先选取章节/破折号前主标题区【】');
    eq(buildM26([{ key: c26P.chapterKey('【顽石录】第二十八章 波谲云诡探琉璃 - 【神秘书生】', 4), t: { title: '【顽石录】第二十八章 波谲云诡探琉璃 - 【神秘书生】', author: '搬运工' } }]), '顽石录【28-28】作者：搬运工.txt', 'buildMergedName 不被后半段更长作者【】覆盖书名');
    eq(buildM26([{ key: c26P.chapterKey('别墅里隐藏的秘密1-10（轻微NTR，偏纯爱）', 5), t: { title: '别墅里隐藏的秘密1-10（轻微NTR，偏纯爱）', author: 'up' } }]), '别墅里隐藏的秘密（轻微NTR，偏纯爱）【1-10】作者：up.txt', 'buildMergedName 剥除紧贴区间且不在括号前残留多余下划线');
    eq(buildM26([{ key: c26P.chapterKey('糾結的背德之吻 5-8章 「 NTL」「NTR」', 6), t: { title: '糾結的背德之吻 5-8章 「 NTL」「NTR」', author: 'up' } }]), '糾結的背德之吻【5-8】作者：up.txt', 'buildMergedName 剥除末尾短英文「NTL」「NTR」标签');
    {
      const mixedVolItems = [
        { key: [0, 102, 0, 10, 102], cover: { vol: 0, a: 102, b: 102 }, t: { title: '【师尊，你的剑拿稳点！】（102） 作者：怪医', author: '怪医' } },
        { key: [2, 14, 0, 11, 15], cover: { vol: 2, a: 14, b: 15 }, t: { title: '【师尊，你的剑拿稳点！】第二卷 番外：师徒禁忌（14-15） 作者：怪医', author: '怪医' } },
      ];
      eq(fg26(mixedVolItems), [], 'findGaps 存在 vol=0 正文时不误报第 1 卷整卷缺失');
      eq(buildM26(mixedVolItems), '师尊，你的剑拿稳点！【102-102】作者：怪医.txt', 'buildMergedName 跨卷混排显式番外卷时按主卷算章号不拼成【14-102】');
    }

    // 26.3 cool18 （30终 上/下）、】下完、IF 篇、上、中部序、结局排无编号番外前、红包通知与用户名数字防误吞、6park 路径
    eq(c26P.chapterKey('【被染绿的幸福】（30终 上）', 1), [0, 30, 1, 1, 30], 'chapterKey 识别（30终 上）为第 30 章部序 1');
    eq(c26P.chapterKey('【被染绿的幸福】（30终 下）', 2), [0, 30, 3, 2, 30], 'chapterKey 识别（30终 下）为第 30 章部序 3');
    eq(buildM26([{ key: [0, 30, 1, 1, 30], t: { title: '【被染绿的幸福】（30终 上）作者：甲', author: '甲' } }]), '被染绿的幸福【30-30】作者：甲.txt', 'buildMergedName 不把（30终 上）误判为完结');
    eq(buildM26([
      { key: [0, 30, 1, 1, 30], t: { title: '【被染绿的幸福】（30终 上）作者：甲', author: '甲' } },
      { key: [0, 30, 3, 2, 30], t: { title: '【被染绿的幸福】（30终 下）作者：甲', author: '甲' } },
    ]), '被染绿的幸福【完】作者：甲.txt', 'buildMergedName 识别（30终 下）为完结');
    eq(c26P.chapterKey('【返妻计划】下完', 3), [0, 0, 3, 3, 0], 'chapterKey 识别】下完部序 3');
    eq(buildM26([{ key: [0, 0, 3, 3, 0], t: { title: '【返妻计划】下完', author: '甲' } }]), '返妻计划【完】作者：甲.txt', 'buildMergedName 识别】下完为完结');
    eq(c26P.chapterKey('【某书】（IF篇 1-2）', 4), [c26P.EXTRA_VOL, 1, 0, 4, 2], 'chapterKey 将 IF 篇隔离至 EXTRA_VOL');
    eq(c26P.chapterKey('【某书】（番外：入园仪式 上、中）', 5), [c26P.EXTRA_VOL, 0, 1, 5, 0], 'chapterKey 识别上、中多部序连写并保留起始部序 1');
    eq(c26P.chapterKey('(^-^) flz3721 领取了4.79金豆的幸运红包！', 6), [1e9, 0, 0, 6, 0], 'chapterKey 对系统红包通知帖不提取用户名数字 3721');
    eq(c26P.chapterKey('【测试书】u71oz', 7), [1e9, 0, 0, 7, 0], 'chapterKey 裸数字兜底不提取字母粘连数字 u71oz');
    eq(c26P.parseEntries('https://www.6park.com/bbs4/index.php?app=forum&act=threadview&tid=123456'), ['https://www.cool18.com/bbs4/index.php?app=forum&act=threadview&tid=123456'], 'parseEntries 兼容 6park.com/bbsX 板块路径');
    {
      const ordDir = folder('c26-ending-before-extra');
      const wrap26 = (title, body, rootid = 700) =>
        '<h1 class="main-title">' + title + '</h1>送交者: <a>作者</a> 于 2026-12-28 10:00' +
        '<div id="content-section"><pre>' + body + '</pre></div><ul class="thread-list"></ul><input type="hidden" name="rootid" value="' + rootid + '"/>';
      const pages26 = {
        700: wrap26('【测试结局】（1）', '　　第一章正文。'),
        701: wrap26('【测试结局】（番外）', '　　番外正文。'),
        702: wrap26('【测试结局】（大结局）', '　　大结局正文。'),
      };
      const tree26 = [
        { tid: '701', uid: '1', username: '作者', size: '5000', subject: '【测试结局】（番外）' },
        { tid: '702', uid: '1', username: '作者', size: '6000', subject: '【测试结局】（大结局）' },
        { tid: '703', uid: '2', username: 'flz3721', size: '0', subject: '(^-^) flz3721 领取了4.79金豆的幸运红包！' },
        { tid: '704', uid: '3', username: 'user3', size: '0', subject: '给 作者 赠送一对小黄人！' },
      ];
      const core26 = new C26Core({
        outputRoot: ordDir,
        delayMs: 0,
        fetchPage: async (u) => (u.includes('achildlist') ? JSON.stringify(tree26) : pages26[u.match(/tid=(\d+)/)[1]]),
        log: () => {},
      });
      const res26 = await core26.scrape([pageUrl(700)], { deep: true });
      eq(res26.files, ['001_【测试结局】（1）.txt', '002_【测试结局】（大结局）.txt', '003_【测试结局】（番外）.txt'], 'EXTRA_VOL 中独立大结局排在无编号番外之前且过滤红包与小黄人通知');

      // 从红包子帖反查主帖时，剔除空正文系统红包通知帖
      const redDir = folder('c26-redpacket-seed');
      const redPages = {
        800: wrap26('【金陵往事】（100章）作者：方鸿渐', '　　试读正文。', 800),
        801: wrap26('(^-^) flz3721 领取了4.79金豆的幸运红包！', '', 800),
      };
      const redCore = new C26Core({
        outputRoot: redDir,
        delayMs: 0,
        fetchPage: async (u) => (u.includes('achildlist') ? '[]' : redPages[u.match(/tid=(\d+)/)[1]]),
        log: () => {},
      });
      const redRes = await redCore.scrape([pageUrl(801)], { deep: true });
      eq(redRes.files, ['001_【金陵往事】（100章）作者：方鸿渐.txt'], '从红包通知子帖反查主帖后自动剔除空正文系统通知帖');
    }

    // 26.4 Pixiv 范围章、多维首行消重、首次空章节不建脏目录、writeMerged 单条坏路径隔离、pixivUpdate 0 新增同步提示
    {
      const px26Root = folder('px26-series');
      const px26Logs = [];
      const px26 = new PxCore26({ outputRoot: px26Root, saveUrlNote: false, log: (m) => px26Logs.push(m) });
      // 首次抓取空章节系列不创建目录和 0 章 manifest
      px26.api.seriesAll = async () => ({
        meta: { id: '260', title: '空系列', userId: '26', userName: '作者26', publishedContentCount: 5 },
        chapters: [],
      });
      const emptyRes26 = await px26.downloadSeries('260');
      eq([emptyRes26.total, !!px26.writer.manifest.series['260'], fs.readdirSync(px26Root).length], [0, false, 0], 'Pixiv 首次抓取空章节系列不创建空目录与 0 章脏记录');
      eq(px26Logs.some((l) => l.includes('可能为 R-18 或登录限定')), true, 'Pixiv 首次空章节系列且 publishedContentCount>0 输出清晰提示');

      // 范围章、简繁/数字格式差异、纯书名前缀、无章号首行消重
      px26.api.seriesAll = async () => ({
        meta: { id: '261', title: '建文测试', userId: '26', userName: '作者26', publishedContentCount: 5 },
        chapters: [
          { id: '2611', order: 1, title: '前言… 楔子' },
          { id: '2612', order: 2, title: '第2章 焚殿' },
          { id: '2613', order: 3, title: '【红楼同人】第3章 惊变' },
          { id: '2614', order: 4, title: '雨夜邂逅' },
          { id: '2615', order: 5, title: '第1~5章 启程合集' },
        ],
      });
      px26.api.novel = async (id) => {
        const map = {
          '2611': { id, title: '前言… 楔子', userId: '26', userName: '作者26', content: '前言正文。', tags: [] },
          '2612': { id, title: '第2章 焚殿', userId: '26', userName: '作者26', content: '第二章　焚殿\n\n焚殿正文。', tags: [] },
          '2613': { id, title: '【红楼同人】第3章 惊变', userId: '26', userName: '作者26', content: '第三章 惊变\n\n惊变正文。', tags: [] },
          '2614': { id, title: '雨夜邂逅', userId: '26', userName: '作者26', content: '雨夜邂逅\n\n雨夜正文。', tags: [] },
          '2615': { id, title: '第1~5章 启程合集', userId: '26', userName: '作者26', content: '第一～五章 启程合集\n\n第一章 起\n正文。', tags: [] },
        };
        return map[id];
      };
      const res261 = await px26.downloadSeries('261');
      const merged261 = fs.readFileSync(res261.mergedFile, 'utf8');
      eq(merged261.includes('第1话 前言') || merged261.includes('第5话 第1~5章'), false, 'Pixiv 前言… 与第1~5章范围章不重复拼接第N话');
      eq((merged261.match(/焚殿/g) || []).length, 2, 'Pixiv 跨阿拉伯/中文数字（第2章 vs 第二章）精准消重不双写标题');
      eq((merged261.match(/惊变/g) || []).length, 2, 'Pixiv 纯书名前缀【红楼同人】第3章与正文第三章精准消重');
      eq((merged261.match(/雨夜邂逅/g) || []).length, 1, 'Pixiv 无章号标题与正文首行重复标题精准消重');
      eq((merged261.match(/启程合集/g) || []).length, 1, 'Pixiv 范围章第1~5章与正文首行第一～五章精准消重');

      // writeMerged 单条损坏越界路径不炸毁整本合并
      const entry261 = px26.writer.manifest.series['261'];
      entry261.files[0].file = '../../escape.txt';
      const dir261 = px26.writer.safePath(entry261.dir);
      px26.writeMerged(
        { id: '261', title: '建文测试', userId: '26', userName: '作者26' },
        [
          { id: '2611', order: 1, title: '前言… 楔子' },
          { id: '2612', order: 2, title: '第2章 焚殿' },
        ],
        dir261,
        entry261
      );
      const rebuiltTxt261 = fs.readFileSync(path.join(dir261, '_合并.txt'), 'utf8');
      eq(rebuiltTxt261.includes('焚殿正文。') && rebuiltTxt261.includes('下载失败'), true, 'writeMerged 单条损坏路径被 try/catch 隔离，其余章节正常合并');
    }
    {
      const { ScrapeManager: Sm26 } = load('src/service/scrape.js', {
        vscode: {
          window: { createOutputChannel: () => ({ appendLine() {}, show() {}, dispose() {} }), showInformationMessage() {} },
          workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
        },
      });
      const sm26 = new Sm26({ subscriptions: [], globalState: { get: (_k, d) => d, update() {} } });
      sm26.pixivCookie = async () => '';
      sm26.buildPixivCore = () => ({
        writer: { manifest: { novels: {}, series: { '1': { title: '同步系列', count: 1, files: [] } } } },
        async checkUpdates() {
          return { updates: [{ id: '1', title: '同步系列', saved: 0 }], failures: [] };
        },
      });
      const upd26 = await sm26.pixivUpdate({ report() {}, finish() {} });
      eq(upd26.msg.includes('《同步系列》已同步') && !upd26.msg.includes('新增 0 章'), true, 'ScrapeManager.pixivUpdate 在 saved=0 时提示已同步而非新增 0 章');
    }

    // 26.5 chapters / transforms / zh-convert：无括号章尾落款过滤、范围章升级 volume、前言…、—— 豁免、说著)/类似於/囚於
    const rangeAndCloseLines = [
      '前言…  英靈: 鷹山千翼',
      '第一章 始',
      '第一章 全章完',
      '第二章 续',
      '第二章　完',
      '第1~5章 合集',
      '第一章 重开',
      '第二章 再续',
      '第28章 完',
    ];
    const rcEnts = chapters.chapterEntries(rangeAndCloseLines);
    eq(rcEnts.map((e) => [e.line, e.kind]), [[0, 'chapter'], [1, 'chapter'], [3, 'chapter'], [5, 'volume'], [6, 'chapter'], [7, 'chapter'], [8, 'chapter']], 'chapters 过滤无括号同号章尾落款与全章完、升级范围章为 volume、保留独立第28章 完与前言…');
    eq(chapters.chapterNumber('第6~10章 征途'), null, 'chapterNumber 对范围章返回 null 不污染编号序列');
    eq(chapters.chapterGaps(['第一章 起', '第二章 承', '第3~4章 合集', '第三章 转', '第四章 合']).totalDuplicates, 0, 'chapterGaps 含范围章合集头零重复零乱序');
    eq(transforms.scanLines(['第6~10章 合集说明']).mid, [], 'transforms.scanLines 豁免范围章号分隔空格');
    eq(transforms.isShortPunctLine('——', 2), false, 'transforms.isShortPunctLine 豁免双破折号 —— 场景分隔符');
    eq(transforms.isShortPunctLine('—', 2), true, 'transforms.isShortPunctLine 继续拦截单个破折号 — 残留');
    eq(
      t2s26('他帶著情緒似的說著)，這情況類似於被囚於高塔、陷於絕境、蒙於鼓裡；於先生與樊於期著書立說，白雪覆蓋一片狼藉。'),
      '他带着情绪似的说着)，这情况类似于被囚于高塔、陷于绝境、蒙于鼓里；於先生与樊於期著书立说，白雪覆盖一片狼藉。',
      'zh-convert 精准收敛说著)/类似於/囚於/陷於/蒙於并保护於先生/樊於期/著书/覆盖/狼藉'
    );
  }

  completed = true;
  console.log('===== 审查回归：通过 ' + pass + '，失败 0 =====');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
