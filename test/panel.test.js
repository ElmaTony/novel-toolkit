'use strict';

// 面板三层测试: 语法 / 冒烟 / 消息一致性
// 这套测试的存在意义: v0.6.0 的面板脚本语法错误曾让整个面板静默失效,
// 外层 node --check 查不到模板字符串内部的问题 —— 本文件堵死这个盲区。

const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const webviewScript = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'panel-webview.js'), 'utf8');
const { buildPanelHtml } = require('../src/ui/panel-html');
const MSG = require('../src/ui/messages');

let pass = 0;
let fail = 0;
const ok = (name, cond) => {
  if (cond) { pass++; }
  else { fail++; console.log('FAIL: ' + name); }
};

// 1) 语法: 构建出的完整脚本交给 node --check
const r = cp.spawnSync(process.execPath, ['--check', '-'], { encoding: 'utf8', input: webviewScript });
ok('面板脚本语法正确（node --check）', r.status === 0);
if (r.status !== 0) {
  console.log(r.stderr || r.stdout);
}

// 2) HTML 注入: 模板注入的脚本与模块输出完全一致（单一事实来源）
const html = buildPanelHtml();
const m = html.match(/<script[^>]*>([\s\S]*?)<\/script>/);
ok('HTML 存在唯一的 <script> 块', !!m);
ok('CSP 使用 nonce 而非 unsafe-inline', /script-src 'nonce-[0-9a-f]+'/.test(html));
ok('HTML 注入脚本与 panel-script 模块一致', !!m && m[1].trim() === webviewScript.trim());

// 3) 冒烟: DOM 桩执行脚本, 模拟主机推送的三类消息
(function () {
  const elements = {};
  const listeners = {};
  function makeEl(id) {
    let _innerHTML = '';
    return {
      id, textContent: '', value: '', hidden: false, className: '',
      get innerHTML() { return _innerHTML; },
      set innerHTML(v) { _innerHTML = String(v || ''); if (_innerHTML === '') this.children.length = 0; },
      dataset: {},
      style: {}, attributes: {}, children: [],
      clientHeight: 100, scrollTop: 0, offsetTop: 0, offsetHeight: 30,
      classList: { toggle() {}, add() {}, remove() {} },
      addEventListener(type, fn) { this.listeners = this.listeners || {}; this.listeners[type] = fn; },
      setAttribute(name, value) { this.attributes[name] = value; },
      removeAttribute(name) { delete this.attributes[name]; },
      hasAttribute(name) { return name in this.attributes; },
      appendChild(child) {
        if (child && child.id === 'frag' && Array.isArray(child.children)) {
          for (const item of child.children) this.appendChild(item);
        } else if (child) {
          if (this.id === 'chapters' && child.offsetTop === 0) {
            child.offsetTop = this.children.length * 80;
          }
          this.children.push(child);
        }
      },
      scrollIntoView() {},
      querySelectorAll(sel) {
        if (sel === '[data-run]' && this._runBtns) return this._runBtns;
        return [];
      },
      querySelector(sel) {
        const m = sel.match(/\.ch\[data-line="(\d+)"\]/);
        if (m) return this.children.find((ch) => String(ch.dataset && ch.dataset.line) === m[1]) || null;
        return null;
      },
    };
  }
  const document = {
    body: makeEl('body'),
    getElementById(id) { return elements[id] || (elements[id] = makeEl(id)); },
    createElement(t) { return makeEl(t); },
    createDocumentFragment() { return makeEl('frag'); },
    querySelectorAll() { return []; },
    querySelector(sel) {
      if (sel === '.ch.current') {
        return elements.chapters && elements.chapters.children.find((ch) => String(ch.className || '').split(/\s+/).includes('current')) || null;
      }
      return null;
    },
  };
  const wsArrowBtn = makeEl('wsArrow');
  elements.rowWs = makeEl('rowWs');
  elements.rowWs._runBtns = [wsArrowBtn];
  const window = { addEventListener(t, fn) { listeners[t] = fn; } };
  const api = { posts: [], state: null, postMessage(d) { this.posts.push(d); }, setState(state) { this.state = state; } };
  try {
    const fn = new Function('document', 'window', 'acquireVsCodeApi', 'navigator', webviewScript);
    fn(document, window, function () { return api; }, { language: 'zh-CN' });
    listeners.message({ data: { type: 'update', fileName: 't.txt', chapters: [
      { line: 0, title: '第一卷 开端', kind: 'volume' },
      { line: 1, title: '第一章 开始', kind: 'chapter' },
    ], wsCount: 1, midCount: 2, shortCount: 0, quoteCount: 0, silenced: false, hasDocument: true } });
    ok('检查: 空白计数包含行首和正文', elements.countWs.textContent === '3' && elements.rowWs.className.includes('warn') && elements.rowWs.title === '空白：3 处');
    ok('检查: 通过项标记为 ok', elements.countShort.textContent === '0' && elements.rowShort.className.includes('ok'));
    ok('检查: 未暂停时隐藏恢复提示', elements.silenceNote.hidden === true);
    listeners.message({ data: { type: 'update', silenced: true, wsCount: -1 } });
    ok('检查: 暂停时显示恢复提示并强调检查按钮', elements.silenceNote.hidden === false && elements.checkBtn.className.includes('emph') && elements.countWs.textContent === '—');
    ok('检查: 静音状态下空白跳转箭头保持可用', wsArrowBtn.disabled === false);
    listeners.message({ data: { type: 'update', silenced: false, wsCount: 1 } });
    // 清空搜索框后应重置 lastScrollChapterLine 并重新滚动定位当前章
    elements.chapters.children.forEach((ch, idx) => { ch.offsetTop = idx * 80; });
    listeners.message({ data: { type: 'cursor', line: 1 } });
    elements.search.value = '没有';
    elements.search.listeners.input();
    elements.search.value = '';
    elements.chapters.scrollTop = 0;
    elements.search.listeners.input();
    elements.chapters.children.forEach((ch, idx) => { ch.offsetTop = idx * 140; });
    elements.search.value = '没有';
    elements.search.listeners.input();
    elements.search.value = '';
    elements.chapters.scrollTop = 0;
    elements.search.listeners.input();
    ok('目录: 清空搜索框后重新滚动定位到当前章节', elements.chapters.scrollTop > 0);
    elements.toolsPanel.open = false;
    elements.toolsPanel.listeners.toggle();
    ok('整理: 工具区折叠状态写入偏好', api.state && api.state.toolsOpen === false);
    listeners.message({ data: { type: 'cursor', line: 1 } });
    listeners.message({ data: { type: 'scrapeState', state: {
      busy: false, taskText: '', cool18Out: 'x', cool18Proxy: '', pixivOut: 'y',
      pixivProxy: '', series: [{ id: '888', title: '测试系列', author: '作者', count: 5 }], novelCount: 0, cookieSet: false,
    } } });
    ok('抓取: 已抓系列渲染续传与打开目录快捷按钮', elements.series.children.length === 1 && elements.series.children[0].children.length === 3);
    listeners.message({ data: { type: 'task', running: false, text: '' } });
    ok('冒烟: update/cursor/scrapeState/task 全部处理无异常', true);
    ok('冒烟: 初始 refresh 已上报主机', api.posts.some((p) => p.command === 'refresh'));
    const click = (dataset) => {
      const button = makeEl('click');
      button.dataset = dataset;
      document.body.listeners.click({ target: { closest() { return button; } } });
    };
    click({ seriesGrab: '888' });
    ok('抓取: 点击已抓系列续传发送 pixivGrab 系列链接', api.posts.some((p) => p.command === 'pixivGrab' && p.text === 'https://www.pixiv.net/novel/series/888'));
    listeners.message({ data: { type: 'task', running: false, text: '完成' } });
    click({ seriesDir: '888' });
    ok('抓取: 点击已抓系列目录发送 openSeriesDir', api.posts.some((p) => p.command === 'openSeriesDir' && p.id === '888'));
    click({ action: 'theme' });
    ok('主题: 切换为浅色并保存偏好', document.body.dataset.theme === 'light' && api.state.theme === 'light');
    click({ action: 'theme' });
    ok('主题: 可切换为深色', document.body.dataset.theme === 'dark');
    click({ action: 'theme' });
    ok('主题: 可恢复跟随 VS Code', !document.body.dataset.theme && api.state.theme === 'auto');
    click({ tab: 'scrape' });
    click({ source: 'cool18' });
    ok('来源: 整理/抓取和来源独立切换', elements['tab-organize'].hidden && !elements['source-cool18'].hidden && elements['source-pixiv'].hidden);
    elements.forceGrab.checked = true;
    // 校验失败仅返回 task(running:false)（未真实启动任务），不应误清 forceGrab 复选框
    listeners.message({ data: { type: 'task', running: false, text: '没有识别到 Pixiv 小说/系列/作者链接或 ID' } });
    ok('校验失败: 未启动的任务不会误清强制重抓复选框', elements.forceGrab.checked === true);
    click({ host: 'pixivGrabFile' });
    ok('强制重抓: 当前文件链接也传递复选框', api.posts.some((p) => p.command === 'pixivGrabFile' && p.force === true));
    listeners.message({ data: { type: 'task', running: true, text: '4/8 正在保存' } });
    ok('进度: 仅按真实计数显示百分比', elements.taskProgressFill.style.width === '50%');
    listeners.message({ data: { type: 'task', running: false, text: '抓取失败：示例错误' } });
    ok('结果: 完成/错误消息保留显示', elements.taskText.textContent === '抓取失败：示例错误' && elements.cancelBtn.hidden);
    ok('结果: 失败时状态点标红', elements.taskDot.className === 'dot error');
    ok('结果: 任务结束后清除强制重抓', elements.forceGrab.checked === false);
    click({ line: '42' });
    ok('章节: 点击时发送行号', api.posts.some((p) => p.command === 'chapter' && p.line === 42));
    listeners.message({ data: { type: 'update', fileName: 'c.txt', chapters: [
      { line: 5, title: '第一百零五章 终局', kind: 'chapter', num: 105 },
    ], wsCount: -1, midCount: -1, shortCount: -1, quoteCount: -1, silenced: false, hasDocument: true, canCheck: true } });
    ok('检查: 未就绪但允许检查时跳转箭头保持可用', wsArrowBtn.disabled === false && elements.checkBtn.disabled === false);
    elements.chapters.children.length = 0;
    elements.search.value = '105';
    elements.search.listeners.input();
    ok('目录: 搜索阿拉伯数字可匹配汉字章节真实章号', elements.chapters.children.length === 1 && elements.chapters.children[0].dataset.line === 5);
    listeners.message({ data: { type: 'update', canCheck: false, hasDocument: true } });
    ok('检查: 语言排除时禁用检查按钮与跳转箭头', elements.checkBtn.disabled === true && wsArrowBtn.disabled === true && elements.rowWs.title.includes('已排除检查'));
    // v0.20.5 面板状态卡、前置校验提示点与过滤态定位当前章
    const shortArrowBtn = makeEl('shortArrow');
    elements.rowShort._runBtns = [shortArrowBtn];
    listeners.message({ data: { type: 'update', canCheck: true, hasDocument: true, wsCount: -1, midCount: -1, shortCount: -1, quoteCount: -1, shortEnabled: false, quoteEnabled: true, pending: true, failed: false, autoEnabled: false } });
    ok('检查: 分项关闭显示关且禁用跳转箭头', elements.countShort.textContent === '关' && shortArrowBtn.disabled === true);
    ok('检查: 后台扫描中显示省略号', elements.countWs.textContent === '…' && elements.rowWs.title.includes('后台扫描中'));
    listeners.message({ data: { type: 'update', pending: false, failed: true, shortEnabled: true } });
    ok('检查: 检查失败显示朱色感叹号', elements.countWs.textContent === '!' && elements.rowWs.className.includes('warn'));
    listeners.message({ data: { type: 'task', running: false, text: '没有识别到 Pixiv 小说/系列/作者链接或 ID' } });
    ok('校验失败: 未识别提示状态点也标红', elements.taskDot.className === 'dot error');
    listeners.message({ data: { type: 'update', fileName: 'd.txt', chapters: [
      { line: 1, title: '第一章 开端', kind: 'chapter', num: 1 },
      { line: 20, title: '第二章 转折', kind: 'chapter', num: 2 },
    ], hasDocument: true, canCheck: true, failed: false, wsCount: 0, midCount: 0, shortCount: 0, quoteCount: 0 } });
    listeners.message({ data: { type: 'cursor', line: 2 } });
    elements.search.value = '第二章';
    elements.search.listeners.input();
    elements.chapters.children.forEach((ch, idx) => { ch.offsetTop = idx * 120; });
    elements.chapters.scrollTop = 0;
    click({ action: 'locate' });
    ok('目录: 搜索过滤态点定位当前章自动清空搜索并保留当前高亮', elements.search.value === '' && elements.chapters.children.some((ch) => ch.dataset && ch.dataset.line === 1 && ch.className.includes('current')));

    // v0.20.6 切回整理页自动滚动至当前章、前置提示点标红
    click({ tab: 'scrape' });
    elements.chapters.children.forEach((ch, idx) => { ch.offsetTop = (idx + 1) * 180; });
    elements.chapters.scrollTop = 0;
    listeners.message({ data: { type: 'cursor', line: 20 } });
    click({ tab: 'organize' });
    ok('目录: 从抓取页切回整理页时自动滚动到当前章节', elements.chapters.scrollTop > 0);
    listeners.message({ data: { type: 'task', running: false, text: '先打开一个含 cool18 链接的文件再点（每行一个链接或帖子 ID）' } });
    ok('校验失败: 先打开提示状态点标红', elements.taskDot.className === 'dot error');
    listeners.message({ data: { type: 'task', running: false, text: '已有抓取任务进行中，请等它完成或先取消' } });
    ok('校验失败: 任务冲突提示状态点标红', elements.taskDot.className === 'dot error');

    // v0.20.7 乐观启动取消禁用、过期空闲快照拦截、Cookie失败标红、无文档标题、失败重试、搜索清空、吸顶卷偏移读取
    elements.cool18Input.value = '123456';
    click({ cool18Deep: 'true' });
    ok('任务: 乐观准备期暂禁取消按钮防止误触', !elements.cancelBtn.hidden && elements.cancelBtn.disabled === true);
    listeners.message({ data: { type: 'scrapeState', state: {
      busy: false, taskText: '', cool18Out: 'x', cool18Proxy: '', pixivOut: 'y',
      pixivProxy: '', series: [], novelCount: 0, cookieSet: false,
    } } });
    ok('任务: 乐观启动等待期间不被过期空闲快照覆盖', !elements.cancelBtn.hidden && elements.cancelBtn.disabled === true && elements.taskText.textContent === '正在准备抓取…');
    listeners.message({ data: { type: 'task', running: true, text: '正在连接 cool18…' } });
    ok('任务: 主机确认运行后启用取消按钮', elements.cancelBtn.disabled === false);
    listeners.message({ data: { type: 'task', running: false, text: 'Pixiv 需要更新 Cookie：新增 0 篇/章' } });
    ok('任务: 需要更新 Cookie 提示状态点标红', elements.taskDot.className === 'dot error');

    listeners.message({ data: { type: 'update', hasDocument: false, canCheck: false } });
    ok('检查: 无文档时不误报为已排除检查', elements.rowWs.title === '空白：未检查' && elements.rowShort.title === '标点短行：未检查');

    elements.chapters.children.length = 0;
    listeners.message({ data: { type: 'update', hasDocument: true, canCheck: true, chapters: [], chaptersFailed: true } });
    const failEmpty = elements.chapters.children[0];
    ok('目录: 章节分析失败时渲染重试提示与按钮', failEmpty && failEmpty.textContent === '目录分析失败，请重试' && failEmpty.children.some((c) => c.dataset && c.dataset.host === 'refresh'));
    const postsBeforeRetry = api.posts.length;
    click({ host: 'refresh' });
    ok('目录: 点击失败重试按钮向主机发送 refresh', api.posts.slice(postsBeforeRetry).some((p) => p.command === 'refresh'));

    elements.chapters.children.length = 0;
    listeners.message({ data: { type: 'update', hasDocument: true, canCheck: true, chaptersFailed: false, chapters: [
      { line: 0, title: '第一卷 卷名', kind: 'volume' },
      { line: 1, title: '第一章 开篇', kind: 'chapter', num: 1 },
    ] } });
    const volRow = elements.chapters.children[0];
    volRow.style.position = 'sticky';
    let posDuringOffsetRead = '';
    Object.defineProperty(volRow, 'offsetTop', {
      configurable: true,
      get() { posDuringOffsetRead = this.style.position; return 200; },
    });
    elements.chapters.scrollTop = 0;
    listeners.message({ data: { type: 'cursor', line: 0 } });
    ok('目录: 吸顶卷标题滚动计算时临时切为 static 并还原', posDuringOffsetRead === 'static' && volRow.style.position === 'sticky' && elements.chapters.scrollTop > 0);

    elements.chapters.children.length = 0;
    elements.search.value = '不存在的章节';
    elements.search.listeners.input();
    const searchEmpty = elements.chapters.children[0];
    ok('目录: 搜索无匹配时渲染清空筛选按钮', searchEmpty && searchEmpty.textContent === '没有匹配的章节' && searchEmpty.children.some((c) => c.dataset && c.dataset.action === 'clearSearch'));
    elements.chapters.children.length = 0;
    click({ action: 'clearSearch' });
    ok('目录: 点击清空筛选恢复全部章节显示', elements.search.value === '' && elements.chapters.children.length === 2);

    // v0.20.8 主题与前端交互回归
    ok('主题: 高对比度浅色拥有独立 color-scheme:light 声明', /body\.vscode-high-contrast-light:not\(\[data-theme\]\)\{[^}]*color-scheme:light/.test(html));
    let escapeStopped = false;
    elements.search.value = '第二章';
    elements.search.listeners.input();
    ok('目录: 搜索框非空时显示自定义清除按钮', elements.searchClearBtn.hidden === false);
    elements.search.listeners.keydown({ key: 'Escape', preventDefault() {}, stopPropagation() { escapeStopped = true; } });
    ok('目录: Escape 清空搜索阻止冒泡并隐藏清除按钮', escapeStopped === true && elements.search.value === '' && elements.searchClearBtn.hidden === true);

    elements.search.value = '不存在的词';
    elements.search.listeners.input();
    listeners.message({ data: { type: 'cursor', line: -1 } });
    elements.chapters.scrollTop = 120;
    click({ action: 'locate' });
    ok('目录: 光标在第一章前点定位不误清搜索框并滚回顶部', elements.search.value === '不存在的词' && elements.chapters.scrollTop === 0);
    elements.search.value = '';
    elements.search.listeners.input();

    const volRow2 = elements.chapters.children[0];
    volRow2.style.position = 'sticky';
    Object.defineProperty(volRow2, 'offsetTop', { configurable: true, get: () => 80 });
    volRow2.offsetHeight = 30;
    listeners.message({ data: { type: 'cursor', line: 1 } });
    elements.chapters.scrollTop = 100;
    listeners.message({ data: { type: 'cursor', line: 0 } });
    ok('目录: 吸顶卷标题向上滚动使用 pad=4 贴顶避免双头叠留', elements.chapters.scrollTop === 76);

    listeners.message({ data: { type: 'update', hasDocument: true, canCheck: true, silenced: true, wsCount: -1 } });
    ok('检查: 静音态卡片携带 paused 与 clickable 类名', elements.rowWs.className.includes('paused') && elements.rowWs.className.includes('clickable'));
    listeners.message({ data: { type: 'update', silenced: false, pending: true, failed: false, wsCount: -1 } });
    ok('检查: 扫描中卡片携带 pending 类名', elements.rowWs.className.includes('pending'));
    listeners.message({ data: { type: 'update', pending: false, canCheck: false } });
    ok('检查: 排除语言卡片携带 inactive 类名且不可点击', elements.rowWs.className.includes('inactive') && !elements.rowWs.className.includes('clickable'));
    listeners.message({ data: { type: 'update', canCheck: true, hasDocument: true, wsCount: 2, midCount: 0, shortCount: 0, quoteCount: 0, shortEnabled: false } });
    ok('检查: 分项关闭卡片携带 inactive 类名', elements.rowShort.className.includes('inactive'));
    elements.rowWs.dataset.jumpNext = 'nextProblem';
    const postsBeforeCardClick = api.posts.length;
    document.body.listeners.click({ target: { closest(sel) { return sel === 'button' ? null : sel === '.check' ? elements.rowWs : null; } } });
    ok('检查: 点击问题卡片本体触发对应下一处跳转命令', api.posts.slice(postsBeforeCardClick).some((p) => p.command === 'run' && p.name === 'nextProblem'));

    elements.cool18Input.value = '123456';
    click({ cool18Deep: 'true' });
    listeners.message({ data: { type: 'task', running: true, text: '1/3 抓取中' } });
    click({ host: 'pixivCancel' });
    ok('任务: 点击取消按钮立即暂禁防止连点', elements.cancelBtn.disabled === true);
    listeners.message({ data: { type: 'task', running: false, text: 'cool18 抓取已取消' } });
    ok('任务: 取消提示状态点标为 warn 琥珀色', elements.taskDot.className === 'dot warn');
    listeners.message({ data: { type: 'task', running: false, text: 'cool18 抓取完成：3 帖；缺章提示：第 1 卷缺 2 章' } });
    ok('任务: 缺章提示状态点标为 warn 琥珀色', elements.taskDot.className === 'dot warn');
    listeners.message({ data: { type: 'task', running: false, text: 'cool18 抓取完成：3 帖；其中 1 帖需站内金豆解锁，仅抓到试读部分（详见日志）' } });
    ok('任务: 金豆解锁试读提示状态点与文字标为 warn 琥珀色', elements.taskDot.className === 'dot warn' && elements.taskText.className === 'is-warn');
    listeners.message({ data: { type: 'task', running: false, text: 'cool18 抓取完成：3 帖' } });
    ok('任务: 正常完成状态点为默认松绿色', elements.taskDot.className === 'dot');

    // v0.20.9 主题跟随宿主标签与高对比度样式规则回归
    ok('主题: 高对比度书脊拥有独立可读样式', /body\.vscode-high-contrast:not\(\[data-theme\]\) \.srow \.spine/.test(html) && /body\.vscode-high-contrast-light:not\(\[data-theme\]\) \.srow \.spine/.test(html));
    ok('主题: 高对比度分段器与取消按钮补充对比边框', /body\.vscode-high-contrast-light:not\(\[data-theme\]\) \.segmented/.test(html) && /body\.vscode-high-contrast:not\(\[data-theme\]\) \.cancel/.test(html));
    document.body.className = 'vscode-light';
    click({ action: 'theme' }); // auto -> light
    click({ action: 'theme' }); // light -> dark
    click({ action: 'theme' }); // dark -> auto
    ok('主题: auto 模式标签体现宣纸宿主主题', elements.themeButton.title.includes('跟随 VS Code（宣纸）'));
    document.body.className = 'vscode-high-contrast-light';
    click({ action: 'theme' }); click({ action: 'theme' }); click({ action: 'theme' });
    ok('主题: auto 模式标签体现高对比度浅色宿主主题', elements.themeButton.title.includes('跟随 VS Code（高对比度浅色）'));
    document.body.className = 'vscode-high-contrast';
    click({ action: 'theme' }); click({ action: 'theme' }); click({ action: 'theme' });
    ok('主题: auto 模式标签体现高对比度深色宿主主题', elements.themeButton.title.includes('跟随 VS Code（高对比度深色）'));
    document.body.className = 'vscode-dark';
    click({ action: 'theme' }); click({ action: 'theme' }); click({ action: 'theme' });
    ok('主题: auto 模式标签体现夜墨宿主主题', elements.themeButton.title.includes('跟随 VS Code（夜墨）'));

    // v0.20.10 主题精修、保存状态、待续传微徽标与锁态按钮回归
    ok('主题: 新增 --zhu-ring、--card-hi 与 caret-color 朱砂细节', html.includes('--zhu-ring:') && html.includes('--card-hi:') && html.includes('caret-color:var(--zhu)'));
    ok('主题: 高对比度补全 .check.clickable:hover 与 .sbadge 轮廓保护', /body\.vscode-high-contrast-light:not\(\[data-theme\]\) \.check\.clickable:hover/.test(html) && /body\.vscode-high-contrast:not\(\[data-theme\]\) \.sbadge/.test(html));
    let themeLockedState = false;
    elements.themeButton.classList = { toggle(cls, force) { if (cls === 'locked') themeLockedState = !!force; }, add() {}, remove() {} };
    click({ action: 'theme' }); // auto -> light
    ok('主题: 手动锁定浅/深色时 #themeButton 附加 locked 类', themeLockedState === true);
    click({ action: 'theme' }); click({ action: 'theme' }); // light -> dark -> auto
    ok('主题: 切回跟随 VS Code 时移除 locked 类', themeLockedState === false);
    listeners.message({ data: { type: 'update', hasDocument: true, dirty: false, fileName: 'saved.txt', chapters: [] } });
    ok('文件栏: 已保存状态附加 saved 类名', elements.fileStatus.className === 'file-status saved' && elements.fileStatus.textContent === '已保存');
    elements.series.children.length = 0;
    listeners.message({ data: { type: 'scrapeState', state: {
      busy: false, taskText: '', cool18Out: 'x', cool18Proxy: '', pixivOut: 'y',
      pixivProxy: '', series: [{ id: '999', title: '未完系列', author: '作者', count: '3/10' }], novelCount: 0, cookieSet: true,
    } } });
    const row999 = elements.series.children[0];
    const meta999 = row999 && row999.children[1] && row999.children[1].children[1];
    ok('抓取: 未抓完系列显示待续传微徽标且不破坏行结构', row999 && row999.children.length === 3 && meta999 && meta999.children.some((c) => c.className === 'sbadge' && c.textContent === '待续传'));

    // v0.20.12 主题精修、状态条降级、搜索激活态与跨来源预览提示回归
    ok('主题: CSS 包含中窄侧栏过渡断点、状态条降级与首卷顶框消除', html.includes('@media (max-width:400px)') && html.includes('.status-line.is-ok') && /ch\.vol:first-child\{[^}]*border-top-color:transparent/.test(html));
    ok('主题: 高对比度补全 .search.active 与 .status-line.is-warn 轮廓保护', /body\.vscode-high-contrast:not\(\[data-theme\]\) \.search\.active/.test(html) && /body\.vscode-high-contrast-light:not\(\[data-theme\]\) \.status-line\.is-warn/.test(html));
    ok('抓取: Cookie 已设置时 #cookieStatusLine 附加 is-ok 类名', elements.cookieStatusLine.className === 'status-line card is-ok');
    listeners.message({ data: { type: 'scrapeState', state: {
      busy: false, taskText: '', cool18Out: 'x', cool18Proxy: '', pixivOut: 'y',
      pixivProxy: '', series: [], novelCount: 0, cookieSet: false,
    } } });
    ok('抓取: Cookie 未设置时 #cookieStatusLine 切换为 is-warn 类名', elements.cookieStatusLine.className === 'status-line card is-warn');
    elements.search.value = '第一章';
    elements.search.listeners.input();
    ok('目录: 搜索词非空时 #searchBox 附加 active 类名', elements.searchBox.className === 'search active');
    elements.search.value = '';
    elements.search.listeners.input();
    ok('目录: 搜索词清空后 #searchBox 移除 active 类名', elements.searchBox.className === 'search');
    listeners.message({ data: { type: 'scrapePreview', kind: 'pixiv', text: '识别到：单篇 1', state: 'match' } });
    ok('预览: state=match 附加 has-match 类名', elements.pixivPreview.className === 'preview has-match');
    listeners.message({ data: { type: 'scrapePreview', kind: 'cool18', text: '检测到 Pixiv 链接，请切换到「Pixiv 小说」来源', state: 'warn' } });
    ok('预览: state=warn 附加 is-warn 类名', elements.cool18Preview.className === 'preview is-warn');

    // v0.20.13 主题精修、任务文字语义着墨、受限系列微徽标与高对比度守护回归
    ok('主题: 包含 --chrome-hi、--input-shadow、--vol-grad 与 .taskbar-sep 精修细节',
      html.includes('--chrome-hi:') && html.includes('--input-shadow:') && html.includes('--vol-grad:') && html.includes('class="taskbar-sep"'));
    ok('主题: 高对比度补全 .sbadge.restricted、.section-title .count、.ch .ln 与 #taskText 语义守护',
      /body\.vscode-high-contrast:not\(\[data-theme\]\) \.sbadge\.restricted/.test(html) &&
      /body\.vscode-high-contrast-light:not\(\[data-theme\]\) \.section-title \.count:not\(:empty\)/.test(html) &&
      /body\.vscode-high-contrast:not\(\[data-theme\]\) \.ch \.ln/.test(html) &&
      /body\.vscode-high-contrast-light:not\(\[data-theme\]\) #taskText\.is-error/.test(html));
    listeners.message({ data: { type: 'task', running: false, text: 'cool18 抓取失败：超时' } });
    ok('任务栏: 失败时 #taskText 附加 is-error 类名', elements.taskText.className === 'is-error');
    listeners.message({ data: { type: 'task', running: false, text: 'cool18 抓取已取消' } });
    ok('任务栏: 取消时 #taskText 附加 is-warn 类名', elements.taskText.className === 'is-warn');
    listeners.message({ data: { type: 'task', running: false, text: '就绪' } });
    ok('任务栏: 就绪时 #taskText 清空语义状态类', elements.taskText.className === '');
    elements.series.children.length = 0;
    listeners.message({ data: { type: 'scrapeState', state: {
      busy: false, taskText: '', cool18Out: 'x', cool18Proxy: '', pixivOut: 'y',
      pixivProxy: '', series: [{ id: '777', title: '受限系列', author: '作者', count: '1/4', restrictedOnly: true, restrictedCount: 3 }], novelCount: 0, cookieSet: true,
    } } });
    const row777 = elements.series.children[0];
    const meta777 = row777 && row777.children[1] && row777.children[1].children[1];
    ok('抓取: restrictedOnly 系列渲染温和「含受限」徽标而非「待续传」',
      meta777 && meta777.children.some((c) => c.className === 'sbadge restricted' && c.textContent === '含受限' && c.title.includes('3 话')));
    elements.series.children.length = 0;
    listeners.message({ data: { type: 'scrapeState', state: {
      busy: false, taskText: '', cool18Out: 'x', cool18Proxy: '', pixivOut: 'y',
      pixivProxy: '', series: [{ id: '778', title: '混排系列', author: '作者', count: '2/4', r18HiddenOnly: true, r18HiddenCount: 2 }], novelCount: 0, cookieSet: false,
    } } });
    const row778 = elements.series.children[0];
    const meta778 = row778 && row778.children[1] && row778.children[1].children[1];
    ok('抓取: r18HiddenOnly 无 Cookie 时渲染温和「含 R-18」徽标并附 Cookie 提示',
      meta778 && meta778.children.some((c) => c.className === 'sbadge restricted' && c.textContent === '含 R-18' && c.title.includes('Cookie')));
    elements.series.children.length = 0;
    listeners.message({ data: { type: 'scrapeState', state: {
      busy: false, taskText: '', cool18Out: 'x', cool18Proxy: '', pixivOut: 'y',
      pixivProxy: '', series: [{ id: '779', title: '混排系列2', author: '作者', count: '2/4', r18HiddenOnly: true, r18HiddenCount: 2 }], novelCount: 0, cookieSet: true,
    } } });
    const row779 = elements.series.children[0];
    const meta779 = row779 && row779.children[1] && row779.children[1].children[1];
    ok('抓取: r18HiddenOnly 已配置 Cookie 时渲染琥珀「可补 R-18」徽标提示续传补齐',
      meta779 && meta779.children.some((c) => c.className === 'sbadge' && c.textContent === '可补 R-18' && c.title.includes('续传')));
    elements.series.children.length = 0;
    listeners.message({ data: { type: 'scrapeState', state: {
      busy: false, taskText: '', cool18Out: 'x', cool18Proxy: '', pixivOut: 'y',
      pixivProxy: '', series: [{ id: '780', title: '登录限定系列', author: '作者', count: '4/5', loginOnlyOnly: true, loginOnlyCount: 1 }], novelCount: 0, cookieSet: false,
    } } });
    const row780 = elements.series.children[0];
    const meta780 = row780 && row780.children[1] && row780.children[1].children[1];
    ok('抓取: loginOnlyOnly 无 Cookie 时渲染温和「需登录」徽标',
      meta780 && meta780.children.some((c) => c.className === 'sbadge restricted' && c.textContent === '需登录' && c.title.includes('1 话')));
    elements.series.children.length = 0;
    listeners.message({ data: { type: 'scrapeState', state: {
      busy: false, taskText: '', cool18Out: 'x', cool18Proxy: '', pixivOut: 'y',
      pixivProxy: '', series: [{ id: '781', title: '登录限定系列2', author: '作者', count: '4/5', loginOnlyOnly: true, loginOnlyCount: 1 }], novelCount: 0, cookieSet: true,
    } } });
    const row781 = elements.series.children[0];
    const meta781 = row781 && row781.children[1] && row781.children[1].children[1];
    ok('抓取: loginOnlyOnly 已配置 Cookie 时渲染琥珀「可补登录章」徽标',
      meta781 && meta781.children.some((c) => c.className === 'sbadge' && c.textContent === '可补登录章' && c.title.includes('续传')));
    listeners.message({ data: { type: 'task', running: false, text: 'cool18 抓取完成：1 帖；其中 1 帖需站内金豆解锁，当前未获取到公开正文（详见日志）' } });
    ok('抓取: cool18 金豆全锁定提示渲染为琥珀警示态',
      elements.taskDot.className === 'dot warn' && elements.taskText.className === 'is-warn');

    // v0.20.27 切换文稿时自动清空上一文稿的目录搜索词，同文稿刷新保留搜索词
    listeners.message({ data: { type: 'update', fileName: 'bookA.txt', docKey: 'file:///bookA.txt', hasDocument: true, canCheck: true, chapters: [
      { line: 0, title: '第一章 甲', kind: 'chapter', num: 1 },
      { line: 10, title: '第二章 乙', kind: 'chapter', num: 2 },
    ] } });
    elements.search.value = '第二章';
    elements.search.listeners.input();
    listeners.message({ data: { type: 'update', fileName: 'bookA.txt', docKey: 'file:///bookA.txt', hasDocument: true, canCheck: true, dirty: true, chapters: [
      { line: 0, title: '第一章 甲', kind: 'chapter', num: 1 },
      { line: 10, title: '第二章 乙', kind: 'chapter', num: 2 },
    ] } });
    ok('目录: 同文稿编辑刷新保留当前目录搜索词', elements.search.value === '第二章');
    listeners.message({ data: { type: 'update', fileName: 'bookB.txt', docKey: 'file:///bookB.txt', hasDocument: true, canCheck: true, chapters: [
      { line: 0, title: '第一章 丙', kind: 'chapter', num: 1 },
    ] } });
    ok('目录: 切换不同文稿自动清空上一文稿目录搜索词并完整展示新目录', elements.search.value === '' && elements.chapters.children.length === 1 && elements.chapters.children[0].dataset.line === 0);

    // v0.20.28 UI 视觉层级与交互增强回归
    ok('UI: 包含页眉朱墨印章、核心工具徽章、校对副说明、系列进度条与强制重抓折叠徽标',
      html.includes('class="brand-seal"') && html.includes('class="tool-ico"') && html.includes('tool-core') &&
      html.includes('class="check-sub"') && html.includes('srow-bar') && html.includes('id="forceGrabBadge"'));
    ok('UI: 高对比度守护覆盖新组件 .brand-seal / .tool-ico / .docbar / .composer / .srow-bar / .opt-badge',
      /body\.vscode-high-contrast:not\(\[data-theme\]\) \.brand-seal/.test(html) &&
      /body\.vscode-high-contrast-light:not\(\[data-theme\]\) \.tool-ico/.test(html) &&
      /body\.vscode-high-contrast:not\(\[data-theme\]\) \.srow-bar/.test(html) &&
      /body\.vscode-high-contrast-light:not\(\[data-theme\]\) \.opt-badge/.test(html));

    listeners.message({ data: { type: 'update', fileName: 'bookB.txt', docKey: 'file:///bookB.txt', hasDocument: true, canCheck: true, silenced: false, pending: false, failed: false, shortEnabled: true, quoteEnabled: true, wsCount: 2, midCount: 3, shortCount: 0, quoteCount: 1, chapters: [
      { line: 0, title: '第一章 起', kind: 'chapter', num: 1 },
      { line: 10, title: '第二章 承', kind: 'chapter', num: 2 },
    ] } });
    ok('校对卡: 空白卡副说明细化展示行首与正文空格数量', elements.subWs.textContent === '行首 2 · 空格 3' && elements.subShort.textContent === '无异常' && elements.subQuote.textContent === '点击定位');
    ok('校对卡: 可点击问题卡片声明无障碍 button 角色与 tabindex=0', elements.rowWs.attributes.role === 'button' && elements.rowWs.attributes.tabindex === '0' && !elements.rowShort.attributes.role);
    const postsBeforeKeyJump = api.posts.length;
    elements.rowWs.dataset.jumpNext = 'nextProblem';
    let enterPrevented = false;
    document.body.listeners.keydown({ key: 'Enter', target: elements.rowWs, preventDefault() { enterPrevented = true; } });
    ok('校对卡: 键盘回车触发问题卡片对应下一处跳转', enterPrevented && api.posts.slice(postsBeforeKeyJump).some((p) => p.command === 'run' && p.name === 'nextProblem'));

    listeners.message({ data: { type: 'update', pending: true, wsCount: -1 } });
    ok('校对卡: 扫描进行中卡片不可点击，避免触发误导跳转', elements.rowWs.dataset.jumpEnabled === '' && !elements.rowWs.className.includes('clickable'));
    listeners.message({ data: { type: 'update', pending: false, wsCount: 0, midCount: 0, shortCount: 0, quoteCount: 0 } });

    elements.search.value = '第二章';
    elements.search.listeners.input();
    ok('目录: 搜索过滤态在计数徽章展示 命中/总章数 并附加 filtered 样式', elements.chCount.textContent === '1/2 章' && elements.chCount.className.includes('filtered'));
    elements.search.value = '';
    elements.search.listeners.input();
    ok('目录: 清空过滤恢复默认章数徽章', elements.chCount.textContent === '2 章' && elements.chCount.className === 'count');

    // 抓取输入清空按钮与 Ctrl+Enter 快捷抓取
    elements.pixivInput.value = '123456';
    elements.pixivInput.listeners.input.call(elements.pixivInput);
    ok('抓取: 输入框非空时显示清空按钮', elements.pixivClearBtn.hidden === false);
    click({ action: 'clearPixivInput' });
    ok('抓取: 点击清空按钮清空输入并隐藏清空按钮', elements.pixivInput.value === '' && elements.pixivClearBtn.hidden === true);
    elements.cool18Input.value = '14660905';
    const postsBeforeCtrlEnter = api.posts.length;
    elements.cool18Input.listeners.keydown.call(elements.cool18Input, { ctrlKey: true, key: 'Enter', preventDefault() {} });
    ok('抓取: cool18 输入框支持 Ctrl+Enter 快捷触发爬全本', api.posts.slice(postsBeforeCtrlEnter).some((p) => p.command === 'cool18Grab' && p.deep === true && p.text === '14660905'));
    listeners.message({ data: { type: 'task', running: true, text: '正在连接…' } });
    listeners.message({ data: { type: 'task', running: false, text: '就绪' } });

    // 强制重抓勾选同步显示折叠提示徽标，任务完成后自动隐藏
    elements.forceGrab.checked = true;
    elements.forceGrab.listeners.change();
    ok('抓取选项: 勾选强制重抓后在折叠摘要显示提醒徽标', elements.forceGrabBadge.hidden === false);
    listeners.message({ data: { type: 'task', running: true, text: '抓取中' } });
    listeners.message({ data: { type: 'task', running: false, text: '完成' } });
    ok('抓取选项: 任务结束后自动取消强制重抓并隐藏徽标', elements.forceGrab.checked === false && elements.forceGrabBadge.hidden === true);

    // 已抓系列 ≥ 6 条显示筛选框、支持过滤与未完系列进度条
    const manySeries = Array.from({ length: 6 }, (_, i) => ({
      id: String(1000 + i),
      title: i === 0 ? '星海纪元' : '系列作品' + i,
      author: i === 0 ? '林深' : '作者' + i,
      count: i === 0 ? '4/10' : '5',
    }));
    elements.series.children.length = 0;
    listeners.message({ data: { type: 'scrapeState', state: {
      busy: false, taskText: '', cool18Out: 'x', cool18Proxy: '', pixivOut: 'y',
      pixivProxy: '', series: manySeries, novelCount: 0, cookieSet: true,
    } } });
    const firstSeriesMain = elements.series.children[0] && elements.series.children[0].children[1];
    ok('系列列表: 达 6 条自动显示筛选框且未完系列附带微型进度条',
      elements.seriesSearchBox.hidden === false &&
      firstSeriesMain && firstSeriesMain.children.some((c) => c.className === 'srow-bar'));
    elements.seriesSearch.value = '星海';
    elements.seriesSearch.listeners.input();
    ok('系列列表: 即时筛选过滤命中并更新 命中/总数 徽章',
      elements.series.children.length === 1 && elements.seriesCount.textContent === '1/6' && elements.seriesCount.className.includes('filtered'));
    click({ action: 'clearSeriesSearch' });
    ok('系列列表: 清空筛选恢复全部 6 条系列', elements.series.children.length === 6 && elements.seriesCount.textContent === '6');

    // pixivUpdate 短时间内双击防连发
    const postsBeforeUpd = api.posts.length;
    click({ run: 'pixivUpdate' });
    click({ run: 'pixivUpdate' });
    const updPosts = api.posts.slice(postsBeforeUpd).filter((p) => p.command === 'run' && p.name === 'pixivUpdate');
    ok('抓取: pixivUpdate 600ms 内双击仅派发一次命令', updPosts.length === 1);

    // v0.20.29 UI 视觉层级与交互回归：文稿元数据、校对汇总徽章、扫描禁用箭头、阅读进度轨、页眉忙碌点、代理胶囊、预览防过期回包、cool18 多行 Ctrl+Enter 自动批量
    ok('UI: 包含文稿元数据、校对汇总、目录阅读进度轨、页眉忙碌点与代理模式胶囊结构及高对比度保护',
      html.includes('id="docMeta"') && html.includes('id="checkSummary"') &&
      html.includes('id="tocProgressFill"') && html.includes('id="scrapeTabDot"') &&
      html.includes('id="pixivProxyBadge"') && html.includes('id="cool18ProxyBadge"') &&
      /body\.vscode-high-contrast:not\(\[data-theme\]\) \.check-summary/.test(html) &&
      /body\.vscode-high-contrast-light:not\(\[data-theme\]\) \.proxy-badge/.test(html));

    listeners.message({ data: { type: 'update', fileName: 'hero.txt', docKey: 'file:///hero.txt', lineCount: 1200, charCount: 45600, hasDocument: true, canCheck: true, silenced: false, pending: false, failed: false, shortEnabled: true, quoteEnabled: true, wsCount: 0, midCount: 0, shortCount: 0, quoteCount: 0, chapters: [
      { line: 0, title: '第一章 始', kind: 'chapter', num: 1 },
      { line: 500, title: '第二章 续', kind: 'chapter', num: 2 },
    ] } });
    listeners.message({ data: { type: 'cursor', line: 520 } });
    ok('文稿栏与进度轨: 展示行数、字数、当前章位并更新目录阅读进度轨',
      elements.docMeta.textContent.includes('1,200 行') && elements.docMeta.textContent.includes('4.56 万字') &&
      elements.docMeta.textContent.includes('第 2/2 章') && elements.tocProgress.hidden === false && elements.tocProgressFill.style.width === '100%');
    ok('校对汇总: 全部无异常时展示松绿「全部通过 ✓」胶囊',
      elements.checkSummary.hidden === false && elements.checkSummary.textContent === '全部通过 ✓' && elements.checkSummary.className.includes('is-ok'));

    listeners.message({ data: { type: 'update', pending: true, wsCount: -1 } });
    ok('校对区: 后台扫描进行中同步禁用卡片跳转箭头并显示「扫描中…」汇总',
      wsArrowBtn.disabled === true && elements.checkSummary.textContent === '扫描中…');
    listeners.message({ data: { type: 'update', pending: false, wsCount: 1, midCount: 2, shortCount: 0, quoteCount: 1 } });
    ok('校对汇总: 有问题时展示朱砂「共 N 处待查」胶囊',
      elements.checkSummary.textContent === '共 4 处待查' && elements.checkSummary.className.includes('is-warn'));

    // scrapePreview 过期 reqId 在清空输入后被丢弃，不覆盖默认提示
    elements.pixivInput.value = '123456';
    elements.pixivInput.listeners.input.call(elements.pixivInput);
    click({ action: 'clearPixivInput' });
    listeners.message({ data: { type: 'scrapePreview', kind: 'pixiv', text: '识别到：单篇 1', state: 'match', reqId: 1 } });
    ok('预览防竞态: 清空输入后到达的旧 reqId 预览被静默丢弃', elements.pixivPreview.textContent === '支持小说、系列和作者链接' && elements.pixivPreview.className === 'preview');

    // cool18 多行输入按 Ctrl+Enter 自动走按列表批量 (deep: false)
    elements.cool18Input.value = '14661204\n14661205';
    const postsBeforeMultiCtrl = api.posts.length;
    elements.cool18Input.listeners.keydown.call(elements.cool18Input, { ctrlKey: true, key: 'Enter', preventDefault() {} });
    ok('抓取: cool18 多行输入 Ctrl+Enter 自动按列表批量抓取',
      api.posts.slice(postsBeforeMultiCtrl).some((p) => p.command === 'cool18Grab' && p.deep === false));
    listeners.message({ data: { type: 'task', running: true, text: '正在抓取…' } });
    ok('任务态: 运行中亮起页眉抓取微光点与任务栏忙碌态',
      elements.scrapeTabDot.hidden === false && elements.taskbar.className.includes('is-busy'));
    listeners.message({ data: { type: 'task', running: false, text: '就绪' } });
    ok('任务态: 空闲时隐藏页眉忙碌点并恢复任务栏常态',
      elements.scrapeTabDot.hidden === true && elements.taskbar.className === 'taskbar');
    listeners.message({ data: { type: 'scrapeState', state: {
      busy: false, taskText: '', cool18Out: 'x', cool18Proxy: 'http://127.0.0.1:7897', pixivOut: 'y',
      pixivProxy: '直连', series: [], novelCount: 0, cookieSet: true,
    } } });
    ok('抓取状态条: 正确展示代理/直连微胶囊',
      elements.cool18ProxyBadge.textContent === '代理' && elements.pixivProxyBadge.textContent === '直连' &&
      elements.pixivProxyBadge.className.includes('is-direct'));
  } catch (e) {
    ok('冒烟: 脚本执行异常 ' + (e && e.message), false);
  }
})();

// 3b) 跨会话恢复 searchDocKey：上次打开 bookA 留下的搜索词在重开面板切到 bookB 时自动清空
(function () {
  const elements = {};
  const listeners = {};
  function makeEl(id) {
    let _innerHTML = '';
    return {
      id, textContent: '', value: '', hidden: false, className: '',
      get innerHTML() { return _innerHTML; },
      set innerHTML(v) { _innerHTML = String(v || ''); if (_innerHTML === '') this.children.length = 0; },
      dataset: {}, style: {}, attributes: {}, children: [],
      clientHeight: 100, scrollTop: 0, offsetTop: 0, offsetHeight: 30,
      classList: { toggle() {}, add() {}, remove() {} },
      addEventListener(type, fn) { this.listeners = this.listeners || {}; this.listeners[type] = fn; },
      setAttribute(name, value) { this.attributes[name] = value; },
      removeAttribute(name) { delete this.attributes[name]; },
      hasAttribute(name) { return name in this.attributes; },
      appendChild(child) {
        if (child && child.id === 'frag' && Array.isArray(child.children)) {
          for (const item of child.children) this.appendChild(item);
        } else if (child) this.children.push(child);
      },
      querySelectorAll() { return []; },
      querySelector() { return null; },
    };
  }
  const document = {
    body: makeEl('body'),
    getElementById(id) { return elements[id] || (elements[id] = makeEl(id)); },
    createElement(t) { return makeEl(t); },
    createDocumentFragment() { return makeEl('frag'); },
    querySelectorAll() { return []; },
    querySelector() { return null; },
  };
  const window = { addEventListener(t, fn) { listeners[t] = fn; } };
  let savedState = { search: '旧文稿关键词', searchDocKey: 'file:///bookA.txt' };
  const api = { posts: [], getState() { return savedState; }, setState(s) { savedState = s; }, postMessage(d) { this.posts.push(d); } };
  const fn = new Function('document', 'window', 'acquireVsCodeApi', 'navigator', webviewScript);
  fn(document, window, () => api, { language: 'zh-CN' });
  listeners.message({ data: { type: 'update', fileName: 'bookB.txt', docKey: 'file:///bookB.txt', hasDocument: true, canCheck: true, chapters: [{ line: 0, title: '第一章 新书', kind: 'chapter', num: 1 }] } });
  ok('目录: 跨面板会话切到不同文稿自动清理上次残留搜索词', elements.search.value === '' && savedState.search === '' && savedState.searchDocKey === 'file:///bookB.txt');
})();

// 4) 一致性: 脚本里引用的每个命令都必须在协议白名单里
const src = webviewScript;
const used = new Set();
// 按钮命令来自 HTML 的 data-* 属性，也必须检查，避免按钮被主机静默拒绝。
for (const m of html.matchAll(/data-run="([^"]+)"/g)) {
  used.add('run:' + m[1]);
}
for (const m of html.matchAll(/data-host="([^"]+)"/g)) {
  used.add(m[1]);
}
for (const m of src.matchAll(/run\('([^']+)'\)/g)) {
  used.add('run:' + m[1]);
}
for (const m of src.matchAll(/post\(\{[^}]*?command:\s*'([^']+)'/g)) {
  used.add(m[1]);
}
for (const c of used) {
  if (c === 'run') { continue; } // 命令白名单的通用信封，不属于自定义消息
  if (c.startsWith('run:')) {
    ok('一致性: run(\'' + c.slice(4) + '\') 在 RUNNABLE 白名单', MSG.RUNNABLE.includes(c.slice(4)));
  } else {
    ok('一致性: post command \'' + c + '\' 在 HOST_COMMANDS', MSG.HOST_COMMANDS.includes(c));
  }
}

console.log('\n===== 面板测试：通过 ' + pass + '，失败 ' + fail + ' =====');
if (fail) {
  process.exit(1);
}
