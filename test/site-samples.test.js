'use strict';

// 多站多样本端到端抓取与校排测试套件（纯离线 fixtures + 模拟网络层）
// 覆盖 cool18 与 Pixiv 各类真实站点形态：抓取 → 合并 → 空白/短行/引号扫描 → 章节识别与缺章检查 → 繁简转换

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { EventEmitter } = require('events');
const { makeTemp } = require('./temp');

const c18Parse = require('../src/engine/cool18/parse');
const { Cool18Core, buildMergedName, findGaps } = require('../src/engine/cool18/core');
const { PixivCore } = require('../src/engine/pixiv/index');
const { parseInput: pixivParseInput } = require('../src/engine/pixiv/parseInput');
const { Fetcher: PixivFetcher, extractCookie } = require('../src/engine/pixiv/fetcher');
const { requestHttpBuffer } = require('../src/engine/http');
const transforms = require('../src/engine/transforms');
const chapters = require('../src/engine/chapters');
const zh = require('../src/engine/zh-convert');

const FIXTURES = path.join(__dirname, 'fixtures');
const readFixture = (name) => fs.readFileSync(path.join(FIXTURES, name), 'utf8');

let pass = 0;
let completed = false;
const eq = (actual, expected, label) => {
  assert.deepStrictEqual(actual, expected, label);
  pass++;
};

process.on('beforeExit', () => {
  if (!completed && !process.exitCode) {
    console.error('FATAL: site-samples.test.js 未执行完毕即提前退出（存在未决 Promise）');
    process.exit(1);
  }
});

async function main() {
  const root = makeTemp('site-samples-');
  const subdir = (name) => {
    const p = path.join(root, name);
    fs.mkdirSync(p, { recursive: true });
    return p;
  };

  console.log('== 1. cool18 多形态测试样本（fixtures 端到端）');

  // 样本 1: 半角空格缩进硬折行 + 字间空格作者标签 + 贴主编辑尾注 + 楼主设置限制回复提示 + 单帖无脏空格头
  {
    const removed = [];
    const html = readFixture('c18-ascii-wrap.html');
    const core = new Cool18Core({
      outputRoot: subdir('c18-ascii'),
      delayMs: 0,
      fetchPage: async () => html,
      log: (m) => { if (m.includes('[清理广告行]')) removed.push(m); },
    });
    const r = await core.scrape([c18Parse.BBS4 + '800031'], { deep: true });
    eq(r.count, 1, 'cool18 半角硬折行样本抓取 1 帖');
    eq(removed.length, 2, 'cool18 半角硬折行样本清理贴主编辑与楼主设置提示共 2 行');
    const saved = fs.readFileSync(path.join(r.outDir, r.files[0]), 'utf8').replace(/^\ufeff/, '');
    const lines = saved.split(/\r?\n/);
    const scanBodyAndHead = transforms.scanLines(lines.slice(1));
    eq([scanBodyAndHead.mid.length, scanBodyAndHead.short.length, scanBodyAndHead.quote.length], [0, 0, 0], 'cool18 单帖 threadHead 与正文 0 正文空格、0 短行、0 引号断行');
    eq(lines[1].includes('作者/送交: 搬运小号　　时间:'), true, 'cool18 threadHead 使用全角间隔不触发汉字间半角空格警告');
    eq(saved.includes('“今夜风急，大家还是早些回房歇息吧。”'), true, 'cool18 半角缩进硬折行准确合并对话');
    eq(saved.includes('------') && saved.includes('第三十一章 夜雨初歇'), true, 'cool18 保留分隔线与独立章节标题');
    eq(buildMergedName([{ key: c18Parse.chapterKey('【青岚纪事】（31） 作 者：林海清风[原创]', 800031), t: { title: '【青岚纪事】（31） 作 者：林海清风[原创]', author: '搬运小号' } }]), '青岚纪事【31-31】作者：林海清风.txt', 'cool18 正确提取带空格「作 者：」署名');
  }

  // 样本 2: 金豆付费墙试读帖 + 引导广告行清理
  {
    const html = readFixture('c18-paywall.html');
    const core = new Cool18Core({
      outputRoot: subdir('c18-paywall'),
      delayMs: 0,
      fetchPage: async () => html,
      log: () => {},
    });
    const r = await core.scrape([c18Parse.BBS4 + '800015'], { deep: true });
    eq(r.paywalled.length, 1, 'cool18 精准识别金豆解锁试读帖');
    const saved = fs.readFileSync(path.join(r.outDir, r.files[0]), 'utf8').replace(/^\ufeff/, '');
    eq(saved.includes('金豆'), false, 'cool18 清理金豆解锁提示与获取金豆引导行');
    eq(saved.includes('石壁两侧刻着模糊的星图'), true, 'cool18 保留试读正文内容');
    const pwScan = transforms.scanLines(saved.split(/\r?\n/));
    eq([pwScan.mid.length, pwScan.short.length, pwScan.quote.length], [0, 0, 0], 'cool18 单帖整文件（含标题与 threadHead）0 脏空格、0 短行、0 引号问题');
  }

  // 样本 3: 多卷小数点（1.1-1.3 / 2.1-2.2完结）+ 跟帖树续更与噪声过滤 + 汉字大章套阿拉伯细章自动分卷
  {
    const p1 = readFixture('c18-multivol-p1.html');
    const p2 = readFixture('c18-multivol-p2.html');
    const tree = readFixture('c18-childtree.json');
    const pages = { '810001': p1, '810002': p2 };
    const core = new Cool18Core({
      outputRoot: subdir('c18-multivol'),
      delayMs: 0,
      fetchPage: async (u) => {
        if (u.includes('act=achildlist')) return tree;
        return pages[u.match(c18Parse.TID_PARAM_RE)[1]];
      },
      log: () => {},
    });
    const r = await core.scrape([c18Parse.BBS4 + '810001'], { deep: true });
    eq(r.count, 2, 'cool18 跟帖树仅收续更子帖，精准过滤点赞/红包/小黄人/提问/异书共 5 条噪声');
    eq(r.missing, [], 'cool18 多卷小数点主帖+续更无误报缺章');
    const mergedName = fs.readdirSync(r.outDir).find((f) => !/^\d{3,}_/.test(f));
    eq(mergedName, '星海漫游记【完】作者：观星者.txt', 'cool18 完结多卷合集命名准确');
    const mergedLines = fs.readFileSync(path.join(r.outDir, mergedName), 'utf8').replace(/^\ufeff/, '').split(/\r?\n/);
    const chEntries = chapters.chapterEntries(mergedLines);
    const gaps = chapters.chapterGaps(mergedLines);
    eq(chEntries.filter((e) => e.kind === 'volume').length, 2, 'chapters 自动将汉字大章（第一章：/第二章：）套阿拉伯细章升级为 2 个分卷节点');
    eq([gaps.totalChapters, gaps.totalMissing, gaps.totalDuplicates, gaps.totalOutOfOrder], [5, 0, 0, 0], 'cool18 大章套细章合并稿 0 缺章、0 重复、0 乱序');
  }

  // 样本 4: 两级跨书串链拦截 + HTML 实体作者名 + 单引号多属性 href
  {
    const rootHtml = readFixture('c18-crossbook.html');
    const fetched = [];
    const pages = {
      '820001': rootHtml,
      '820002': '<html><h1 class="main-title">【听风集】（3-4完结）作者：青衫 &amp; 墨客</h1><pre>　　第三回 山雨欲来风满楼。</pre></html>',
      '820088': '<html><h1 class="main-title">【无关推荐新作】（1-20）</h1><pre>　　不应被合并。<a href="https://www.cool18.com/bbs4/index.php?app=forum&act=threadview&tid=820089">续</a></pre></html>',
      '820089': '<html><h1 class="main-title">【无关推荐新作】（21-30）</h1><pre>　　不应被扩散。</pre></html>',
      '820099': '<html><h1 class="main-title">【沧海旧梦】（完）</h1><pre>　　不应被请求。</pre></html>',
    };
    const core = new Cool18Core({
      outputRoot: subdir('c18-crossbook'),
      delayMs: 0,
      fetchPage: async (u) => {
        const tid = u.match(c18Parse.TID_PARAM_RE)[1];
        fetched.push(tid);
        return pages[tid];
      },
      log: () => {},
    });
    const r = await core.scrape([c18Parse.BBS4 + '820001'], { deep: true });
    eq(r.count, 2, 'cool18 跨书两级拦截后只保留本书 2 帖');
    eq([fetched.includes('820099'), fetched.includes('820089')], [false, false], 'cool18 提前拦截旧文裸链并阻断推荐异书扩散');
  }

  // 样本 5: 站内搜索多板块/去热帖/去外站管理链/自动翻页合并去重
  {
    const p1Html = readFixture('c18-search.html');
    const p2Html = '<ul class="thread-list"><li><a href="https://www.cool18.com/bbs4/index.php?app=forum&act=threadview&tid=830001"><b>【清风剑影】（1-10）作者：松风</b></a></li>' +
      '<li><a href="https://www.cool18.com/bbs4/index.php?app=forum&act=threadview&tid=830010"><b>【清风剑影】（11-20）作者：松风</b></a> - <font>松风</font><i> 12/29/26 </i></li></ul>';
    const core = new Cool18Core({
      outputRoot: subdir('c18-search'),
      delayMs: 0,
      fetchPage: async (u) => (u.includes('&p=2') ? p2Html : p1Html),
      log: () => {},
    });
    const results = await core.search('清风剑影', { firstOnly: true, maxPages: 2 });
    eq(results.map((x) => x.tid), [830001, 830002, 830003, 830010], 'cool18 搜索排除页头热帖、外站与管理链，自动翻第 2 页并去重');
    eq(results[1].board, 'bbs6', 'cool18 搜索保留非默认 bbs6 板块路径');
  }

  // 样本 6: Big5 繁体编码样本 + 续写第一卷 41 + 活动前缀带点号标题
  {
    const big5Body = Buffer.from([0xB3, 0x6F, 0xBB, 0xA1, 0xB7, 0x7C, 0xAD, 0xCC, 0xB9, 0xEF, 0xAE, 0xC9, 0xA8, 0xD3, 0xB5, 0x6F, 0xB6, 0x7D, 0xB0, 0xDD, 0xC3, 0x44]);
    const big5Indent = Buffer.from([0xA1, 0x40, 0xA1, 0x40]);
    const big5Html = Buffer.concat([Buffer.from('<html><head><meta charset="big5"></head><body><h1 class="main-title">'), big5Body, Buffer.from('</h1><pre>'), big5Indent, big5Body, Buffer.from('</pre></body></html>')]);
    const decoded = c18Parse.decodePage(big5Html);
    const thread = c18Parse.extractThread(decoded);
    eq([thread.title, thread.body], ['這說會們對時來發開問題', '　　這說會們對時來發開問題'], 'cool18 Big5 繁体整页准确解码提取');
    eq(c18Parse.chapterKey('【身为魔王的我派妻子们征服异世界】（续写第一卷 41） 作者：auth', 14658221), [1, 41, 0, 14658221, 41], 'cool18 （续写第一卷 41）不被续写作者规则误吞，提取卷1章41');
    eq(c18Parse.extractBookCore('. ***辞旧迎新***测试短篇（6完）'), '测试短篇', 'cool18 extractBookCore 剥除前导点号星标与单字完括号');
  }

  // 样本 6.1: &nbsp; 半角硬折行 + U+FFFC 残留清理 + [方括号书名] + 泛指锚文本跨书拦截 + 无「第」字高位汉字章
  {
    const html = readFixture('c18-nbsp-wrap.html');
    const fetched = [];
    const core = new Cool18Core({
      outputRoot: subdir('c18-nbsp-wrap'),
      delayMs: 0,
      fetchPage: async (u) => {
        const tid = u.match(c18Parse.TID_PARAM_RE)[1];
        fetched.push(tid);
        return tid === '840001' ? html : '<html><h1 class="main-title">【沧海旧梦】（完）</h1><pre>不应请求</pre></html>';
      },
      log: () => {},
    });
    const r = await core.scrape([c18Parse.BBS4 + '840001'], { deep: true });
    eq(r.count, 1, 'cool18 &nbsp;硬折行样本抓取 1 帖并提前拦截泛指锚文本跨书链接');
    eq(fetched, ['840001'], 'cool18 「旧文《沧海旧梦》：<a ...>点击这里</a>」零多余请求提前拦截');
    eq(c18Parse.extractExplicitBookTitle('[青冥归途] (109-111) 作者：林溪'), '青冥归途', 'cool18 extractExplicitBookTitle 兼容行首中文方括号书名');
    const saved = fs.readFileSync(path.join(r.outDir, r.files[0]), 'utf8').replace(/^\ufeff/, '');
    eq(saved.includes('\uFFFC'), false, 'cool18 bodyToText 清除 U+FFFC 富文本图片占位残留');
    const bodyLines = saved.split(/\r?\n/).slice(4);
    const sc = transforms.scanLines(bodyLines);
    eq([sc.mid.length, sc.short.length, sc.quote.length], [0, 0, 0], 'cool18 &nbsp;硬折行合并与 U+FFFC 清理后 0 脏空格、0 短行、0 引号断行');
    const ents = chapters.chapterEntries(bodyLines);
    eq(ents.map((e) => e.title), ['第一百零九章 雨夜问路', '第一百一十章 石桥微光', '一百一十一章 通缉'], 'chapters 识别无「第」字高位汉字章「一百一十一章 通缉」且 3 章连续');
    eq(chapters.chapterGaps(bodyLines).totalMissing, 0, 'chapters 对含无「第」字高位汉字章文档 0 缺章');
  }

  // 样本 6.2: (卷二30）汉字+阿拉伯连写 + 分部完结防误判 + 删帖页 noRetry 快速失败 + 书名内数字隔离 + 英文双词作者 + 非作者提示词 + 超长区间
  {
    const rootHtml = readFixture('c18-multivol-partend.html');
    const fetchCounts = new Map();
    const pages = {
      '850001': rootHtml,
      '850002': '<html><h1 class="main-title">【星河远征】(卷二30）作者：星尘</h1><span class="sender">送交者: <a>星尘</a> 于 2026-12-30 12:00</span><div id="content-section"><pre>　　第二卷第三十章 正文。</pre></div></html>',
      '850003': '<html><body><div class="alert">指定的主题不存在或已被删除</div></body></html>',
    };
    const core = new Cool18Core({
      outputRoot: subdir('c18-partend'),
      delayMs: 0,
      fetchPage: async (u) => {
        const tid = u.match(c18Parse.TID_PARAM_RE)[1];
        fetchCounts.set(tid, (fetchCounts.get(tid) || 0) + 1);
        return pages[tid];
      },
      log: () => {},
    });
    const r = await core.scrape([c18Parse.BBS4 + '850001'], { deep: true });
    eq([r.count, r.failed.length, fetchCounts.get('850003')], [2, 1, 1], 'cool18 删帖提示页标为 noRetry 仅请求 1 次不重排队白等');
    eq(r.failed[0].error.includes('不存在或已被删除'), true, 'cool18 删帖提示页返回精准错误提示');
    eq(c18Parse.chapterKey('【星河远征】(卷二30）作者：星尘', 850002), [2, 30, 0, 850002, 30], 'cool18 chapterKey 拆分汉字卷号与紧贴阿拉伯章号 (卷二30）');
    eq(c18Parse.chapterKey('【1999-2000往事】（下）', 1), [0, 0, 3, 1, 0], 'cool18 chapterKey 隔离【书名】内年份区间不误当章号');
    eq(c18Parse.chapterKey('【重生(1)记忆】完结', 2), [1e9, 0, 0, 2, 0], 'cool18 chapterKey 隔离【书名】内括号数字不误当第1章');
    const mergedName = fs.readdirSync(r.outDir).find((f) => !/^\d{3,}_/.test(f));
    eq(mergedName.includes('【完】'), false, 'cool18 (107 第1 部完) 分部完结不误判整书【完】');
    const mergedTxt = fs.readFileSync(path.join(r.outDir, mergedName), 'utf8');
    eq(mergedTxt.includes('  ('), false, 'cool18 合并分隔头不含冗余双空格');
    eq(buildMergedName([{ key: c18Parse.chapterKey('【青云传】（5）本章无绿[原创]', 3), t: { title: '【青云传】（5）本章无绿[原创]', author: '搬运丙' } }]), '青云传【5-5】作者：搬运丙.txt', 'cool18 buildMergedName 不将「本章无绿」内容提示误作作者名');
    eq(buildMergedName([{ key: c18Parse.chapterKey('. 【苍穹游记】(1-8) Orusis Archives', 4), t: { title: '. 【苍穹游记】(1-8) Orusis Archives', author: 'UP' } }]), '苍穹游记【1-8】作者：Orusis_Archives.txt', 'cool18 buildMergedName 提取双词英文裸尾作者');
    eq(buildMergedName([{ key: c18Parse.chapterKey('山间小屋 短篇 原创 作者：清风[原创]', 5), t: { title: '山间小屋 短篇 原创 作者：清风[原创]', author: 'UP' } }]), '山间小屋【1-1】作者：清风.txt', 'cool18 buildMergedName 清理无括号标题尾部裸短篇原创标签');
    eq(findGaps([{ key: [0, 1, 0, 1, 2100], cover: { vol: 0, a: 1, b: 2100 } }]), [], 'cool18 findGaps 支持 2100 章超长网文不误报范围异常');
  }

  // 样本 6.3: _PageData JSON 搜索结果页回退 + GB18030 解码 + 从子帖反查主帖 + 前传/大结局上下/番外全树排序
  {
    const pdHtml = readFixture('c18-pagedata-search.html');
    const pdRes = c18Parse.parseSearchResults(pdHtml);
    eq(pdRes.map((x) => [x.tid, !!x.isBold, x.author]), [[860001, true, '青禾'], [860002, false, '青禾']], 'cool18 parseSearchResults 兼容空 ul 的 _PageData JSON 回退并去重');

    const gbkBytes = Buffer.from([0xB2, 0xE2, 0xCA, 0xD4, 0xD0, 0xA1, 0xCB, 0xB5]); // 测试小说 (GB18030)
    const gbkHtml = Buffer.concat([Buffer.from('<html><head><meta charset="gbk"></head><body><h1 class="main-title">'), gbkBytes, Buffer.from('</h1><pre>'), gbkBytes, Buffer.from('</pre></body></html>')]);
    eq(c18Parse.extractThread(c18Parse.decodePage(gbkHtml)).title, '测试小说', 'cool18 GBK/GB18030 页面准确解码');

    const endTree = readFixture('c18-ending-tree.json');
    const wrapEnd = (title, body, rootid = 870001) =>
      '<html><h1 class="main-title">' + title + '</h1><span class="sender">送交者: <a href="#">青松</a> 于 2026-12-30 14:00</span>' +
      '<div id="content-section"><pre>' + body + '</pre></div><ul class="thread-list"></ul><input type="hidden" name="rootid" value="' + rootid + '"/>' +
      '<script>const threadInfo={"uid":"707"};</script></html>';
    const endPages = {
      '870001': wrapEnd('【寒山剑录】（1-2）作者：青松', '　　第一章 初入寒山。\n　　第二章 剑鸣谷。'),
      '870002': wrapEnd('【寒山剑录】（3-4）作者：青松', '　　第三章 风雪夜。\n　　第四章 决战前夕。'),
      '870003': wrapEnd('【寒山剑录】（前传1）作者：青松', '　　前传 少年往事。'),
      '870004': wrapEnd('【寒山剑录】（大结局 下）作者：青松', '　　大结局下篇 归隐。'),
      '870005': wrapEnd('【寒山剑录】（大结局 上）作者：青松', '　　大结局上篇 破阵。'),
      '870006': wrapEnd('【寒山剑录】（番外：雪夜煮茶）作者：青松', '　　番外 炉火暖茶。'),
    };
    const coreEnd = new Cool18Core({
      outputRoot: subdir('c18-end-tree'),
      delayMs: 0,
      fetchPage: async (u) => (u.includes('achildlist') ? endTree : endPages[u.match(c18Parse.TID_PARAM_RE)[1]]),
      log: () => {},
    });
    // 故意从跟帖树中段子帖 870004（大结局 下）出发，验证反查主帖并全树精准排序
    const rEnd = await coreEnd.scrape([c18Parse.BBS4 + '870004'], { deep: true });
    eq(rEnd.count, 6, 'cool18 从大结局子帖反查主帖拉全树并过滤红包通知，共收 6 帖');
    eq(rEnd.files.map((f) => f.replace(/^\d+_【寒山剑录】/, '')), [
      '（前传1）作者：青松.txt',
      '（1-2）作者：青松.txt',
      '（3-4）作者：青松.txt',
      '（大结局_上）作者：青松.txt',
      '（大结局_下）作者：青松.txt',
      '（番外：雪夜煮茶）作者：青松.txt',
    ], 'cool18 虚拟卷排序严格遵循 前传 → 正文(1-4) → 大结局上 → 大结局下 → 番外');
    const endMerged = fs.readdirSync(rEnd.outDir).find((f) => !/^\d{3,}_/.test(f));
    eq(endMerged, '寒山剑录【完】作者：青松.txt', 'cool18 含大结局下完结判定与合并命名准确');
  }

  // 样本 6.4: PHP nl2br <br>\n 全角缩进硬折行合并 + 裸 URL 抓取与跨书裸链拦截 + 金豆全锁定占位 + 借楼跨书回溯阻断 + _PageData 含 ]; 字符串 + 合作署名 + 合并分隔头零空格误报
  {
    const brnlHtml = readFixture('c18-brnl-hardwrap.html');
    const tBr = c18Parse.extractThread(brnlHtml, { cleanAds: true });
    const brLines = tBr.body.split(/\r?\n/);
    const brScan = transforms.scanLines(brLines);
    eq([brScan.short.length, brScan.quote.length, brScan.mid.length], [0, 0, 0], 'cool18 <br>\\n 硬折行帖合并后 0 短行、0 引号断行、0 脏空格');
    eq(tBr.body.includes('万一山谷里起大风，恐怕连落脚的地方都找不到。」'), true, 'cool18 <br>\\n 跨折行对话精准无缝合并');
    eq(tBr.body.includes('贴主:青松客'), false, 'cool18 <br>\\n 帖尾编辑记录正常清理');

    // 裸 URL 抓取（含跨书旧文裸链提前拦截 + 本书续章裸链 + 全锁定金豆帖占位）+ 合作署名 + 合并分隔头零误报
    const bareHtml = readFixture('c18-bareurl-locked.html');
    const bareFetched = [];
    const barePages = {
      '880001': bareHtml,
      '880002': '<html><h1 class="main-title">【墨海奇闻】（3-4完）作:多人翻:译者甲</h1><span class="sender">送交者: <a>搬运丁</a> 于 2027-01-01 09:30</span><div id="content-section"><pre>第三章 远航<br><br>风帆升起，船队驶出雾港。</pre></div></html>',
      '880003': '<html><h1 class="main-title">【墨海奇闻】（5 番外）作:多人翻:译者甲</h1><span class="sender">送交者: <a>搬运丁</a> 于 2027-01-01 10:00</span><div id="content-section"><pre><h3>↓↓↓搬运丁设置本帖为：赠送总价1金豆礼物后刷新页面解锁全部精彩内容！↓↓↓<br><br>》》查看如何免费获得酷18金豆《《 或 点击此处联系社区资深用户转让金豆 </h3></pre></div></html>',
      '880099': '<html><h1 class="main-title">【沧海旧事】（完）</h1><div id="content-section"><pre>不应抓取的旧文</pre></div></html>',
    };
    const coreBare = new Cool18Core({
      outputRoot: subdir('c18-bareurl'),
      delayMs: 0,
      fetchPage: async (u) => {
        const tid = u.match(c18Parse.TID_PARAM_RE)[1];
        bareFetched.push(tid);
        return barePages[tid];
      },
      log: () => {},
    });
    const rBare = await coreBare.scrape([c18Parse.BBS4 + '880001'], { deep: true });
    eq([rBare.count, bareFetched.includes('880099')], [3, false], 'cool18 正文纯文本裸 URL 自动提取续章并提前拦截旧文跨书裸链');
    eq([rBare.paywalled.length, !!rBare.paywalled[0].locked], [1, true], 'cool18 全锁定金豆帖精准标记 locked=true');
    const bareMergedName = fs.readdirSync(rBare.outDir).find((f) => !/^\d{3,}_/.test(f));
    eq(bareMergedName, '墨海奇闻【完】作者：多人.txt', 'cool18 合作署名「作:多人翻:译者甲」精准提取为「多人」不混入单字翻');
    const bareMergedTxt = fs.readFileSync(path.join(rBare.outDir, bareMergedName), 'utf8').replace(/^\ufeff/, '');
    eq(bareMergedTxt.includes('（本帖需站内赠送金豆解锁，当前未获取到公开正文）'), true, 'cool18 全锁定金豆帖写入明确占位说明，不产出 0 字空壳');
    const headerScan = transforms.scanLines(['==================== 【寻秦记原稿】第5-7卷 作者：黄易/OPUS ［未完结］ (2026-12-31 12:00) ====================']);
    eq(headerScan.mid.length, 0, 'transforms.scanLines 豁免 cool18 合并分隔头，消除汉字间空格假警报');

    // 借楼回复独立小说（种子带明确书名）反查无关主帖时自动阻断跨书主帖扩散
    const hijackPages = {
      '885001': '<html><h1 class="main-title">《云山剑谱》第28卷 孤峰试剑</h1><span class="sender">送交者: <a>剑客</a> 于 2027-01-01 08:00</span><div id="content-section"><pre>　　第二十八卷正文。</pre></div><ul class="thread-list"></ul><input type="hidden" name="rootid" value="885000"/></html>',
      '885000': '<html><h1 class="main-title">【都市甜宠记】（6）作者：甜心</h1><span class="sender">送交者: <a>甜心</a> 于 2027-01-01 07:00</span><div id="content-section"><pre>　　完全无关的主帖正文。</pre></div><ul class="thread-list"></ul><input type="hidden" name="rootid" value="885000"/></html>',
    };
    const coreHijack = new Cool18Core({
      outputRoot: subdir('c18-hijack'),
      delayMs: 0,
      fetchPage: async (u) => {
        if (u.includes('achildlist')) return '[]';
        return hijackPages[u.match(c18Parse.TID_PARAM_RE)[1]];
      },
      log: () => {},
    });
    const rHijack = await coreHijack.scrape([c18Parse.BBS4 + '885001'], { deep: true });
    eq([rHijack.count, path.basename(rHijack.outDir).includes('云山剑谱')], [1, true], 'cool18 借楼独立小说反查到无关主帖时主动拦截，不污染输出目录与书名');

    // window._PageData 含字符串内嵌 ]; 仍完整解析 + 括号（17 完結最終章）编号提取
    const trickyPd = c18Parse.parseSearchResults(readFixture('c18-pagedata-tricky.html'));
    eq(trickyPd.map((x) => [x.tid, x.title]), [
      [890001, '【夜航船】测试含截断字符];（1-5）'],
      [890002, '【夜航船】（6-10完）'],
    ], 'cool18 parseSearchResults 括号状态机完整解析含 ]; 的 window._PageData');
    eq(c18Parse.chapterKey('【女儿的男友 同人改编】（17 完結最終章） 作者：东方七宿（ian0911）', 14483011), [0, 17, 0, 14483011, 17], 'cool18 chapterKey 识别（17 完結最終章）编号');
  }

  // 样本 6.5: cool18 多卷重编合集命名（【1.1-2.8】）+ 带副标题括号番外排序 + 同作者借楼新书防旧主帖跟帖树污染 + 标签属性裸链/半角括号/零宽字符清理 + 全角完结/完紧贴署名 + 跨卷小数点 findGaps
  {
    const mvHtml = readFixture('c18-multivol-restart.html');
    const mvTree = readFixture('c18-multivol-restart-tree.json');
    const wrapMv = (title, body) =>
      '<html><h1 class="main-title">' + title + '</h1><span class="sender">送交者: <a href="#">行云</a> 于 2027-01-01 10:30</span><div id="content-section"><pre>' + body + '</pre></div><ul class="thread-list"></ul><input type="hidden" name="rootid" value="900001"/><script>const threadInfo={"uid":"901"};</script></html>';
    const mvPages = {
      '900001': mvHtml,
      '900002': wrapMv('【山海行记】第一卷（11-15）作者：行云', '　　第一卷 第十一章 远行。'),
      '900003': wrapMv('【山海行记】第一卷（番外）作者：行云', '　　第一卷番外 茶馆旧话。'),
      '900004': wrapMv('【山海行记】第二卷（1-8）作者：行云', '　　第二卷 第一章 风起。'),
      '900005': wrapMv('【山海行记】（番外：冬夜煮酒）作者：行云', '　　番外 冬夜围炉煮酒。'),
    };
    const coreMv = new Cool18Core({
      outputRoot: subdir('c18-mv-restart'),
      delayMs: 0,
      fetchPage: async (u) => (u.includes('achildlist') ? mvTree : mvPages[u.match(c18Parse.TID_PARAM_RE)[1]]),
      log: () => {},
    });
    const rMv = await coreMv.scrape([c18Parse.BBS4 + '900001'], { deep: true });
    eq([rMv.count, rMv.missing.length], [5, 0], 'cool18 多卷重编连载过滤无(^-^)茶点礼物通知并收齐 5 帖、0 缺章');
    eq(rMv.files.map((f) => f.replace(/^\d+_【山海行记】/, '')), [
      '第一卷（1-10）作者：行云.txt',
      '第一卷（11-15）作者：行云.txt',
      '第一卷（番外）作者：行云.txt',
      '第二卷（1-8）作者：行云.txt',
      '（番外：冬夜煮酒）作者：行云.txt',
    ], 'cool18 从主帖出发爬全树时，带副标题括号番外（番外：冬夜煮酒）稳排第二卷正文之后');
    const mvMerged = fs.readdirSync(rMv.outDir).find((f) => !/^\d{3,}_/.test(f));
    eq(mvMerged, '山海行记【1.1-2.8】作者：行云.txt', 'cool18 多卷重编非完结合集命名为【1.1-2.8】不漏标第二卷');
    eq(buildMergedName([{ key: c18Parse.chapterKey('. 【星夜游记】１-１１０完 作者:星河', 1), t: { title: '. 【星夜游记】１-１１０完 作者:星河', author: 'UP' } }]), '星夜游记【完】作者：星河.txt', 'cool18 buildMergedName 折叠全角数字识别１-１１０完为【完】');
    eq(buildMergedName([{ key: c18Parse.chapterKey('. 【云间小筑】1-16完作:松烟', 2), t: { title: '. 【云间小筑】1-16完作:松烟', author: 'UP' } }]), '云间小筑【完】作者：松烟.txt', 'cool18 buildMergedName 识别 1-16完作: 紧贴署名为【完】');
    eq(findGaps([
      { key: [1, 1, 0, 1, 9], cover: { vol: 1, a: 1, b: 9 } },
      { key: [1, 10, 0, 2, 5], cover: { vol: 1, a: 10, b: 5 } },
    ]), [], 'cool18 findGaps 兼容跨卷小数点区间（a=10, b=5）不漏计第 10 章');

    // 同作者借楼发布新书：暂缓主帖跟帖树，拦截异书主帖后绝不拉取旧书 achildlist，零污染
    const borrowHtml = readFixture('c18-borrow-root-same-author.html');
    const borrowTree = readFixture('c18-borrow-tree.json');
    const borrowRequested = [];
    const borrowPages = {
      '910001': borrowHtml,
      '910000': '<html><h1 class="main-title">【旧城往事】（1-5）作者：剑客甲</h1><span class="sender">送交者: <a href="#">剑客甲</a> 于 2027-01-01 08:00</span><div id="content-section"><pre>　　旧书正文。</pre></div><ul class="thread-list"></ul><input type="hidden" name="rootid" value="910000"/><script>const threadInfo={"uid":"910"};</script></html>',
      '910002': '<html><h1 class="main-title">第6章 旧城雨夜</h1><div id="content-section"><pre>　　旧书第六章。</pre></div></html>',
    };
    const coreBorrow = new Cool18Core({
      outputRoot: subdir('c18-borrow-same-author'),
      delayMs: 0,
      fetchPage: async (u) => {
        borrowRequested.push(u);
        if (u.includes('achildlist')) return borrowTree;
        return borrowPages[u.match(c18Parse.TID_PARAM_RE)[1]];
      },
      log: () => {},
    });
    const rBorrow = await coreBorrow.scrape([c18Parse.BBS4 + '910001'], { deep: true });
    eq([rBorrow.count, borrowRequested.some((u) => u.includes('achildlist')), borrowRequested.some((u) => u.includes('910002'))], [1, false, false], 'cool18 同作者借楼新书拦截异书主帖且绝不拉取旧主帖跟帖树，防止无括号旧书子帖混入');

    // 主帖已删（404）时，暂缓的跟帖树自动兜底回补抢救同书续章
    const deadRootTree = JSON.stringify([
      { tid: '915001', uid: '915', username: '作者Z', subject: '【残月录】（2）作者：作者Z', size: 2200 },
      { tid: '915002', uid: '915', username: '作者Z', subject: '【残月录】（3）作者：作者Z', size: 2400 },
    ]);
    const coreDeadRoot = new Cool18Core({
      outputRoot: subdir('c18-dead-root'),
      delayMs: 0,
      fetchPage: async (u) => {
        if (u.includes('achildlist')) return deadRootTree;
        const tid = u.match(c18Parse.TID_PARAM_RE)[1];
        if (tid === '915000') {
          const e = new Error('HTTP 404');
          e.noRetry = true;
          throw e;
        }
        if (tid === '915001') return '<html><h1 class="main-title">【残月录】（2）作者：作者Z</h1><span class="sender">送交者: <a>作者Z</a></span><div id="content-section"><pre>　　第二章。</pre></div><ul class="thread-list"></ul><input type="hidden" name="rootid" value="915000"/><script>const threadInfo={"uid":"915"};</script></html>';
        return '<html><h1 class="main-title">【残月录】（3）作者：作者Z</h1><span class="sender">送交者: <a>作者Z</a></span><div id="content-section"><pre>　　第三章。</pre></div></html>';
      },
      log: () => {},
    });
    const rDead = await coreDeadRoot.scrape([c18Parse.BBS4 + '915001'], { deep: true });
    eq([rDead.count, rDead.failed.length], [2, 1], 'cool18 主帖 404 不可访问时兜底回补拉取跟帖树，成功抢救同书续章');

    // 标签属性内 URL 排除 + 半角括号包裹裸链不吃右括号 + 纯零宽字符行归一化为空行
    const zwHtml = readFixture('c18-bareurl-tags-zwsp.html');
    const zwThread = c18Parse.extractThread(zwHtml, { cleanAds: true });
    eq(zwThread.links.map((l) => [l.tid, l.text]), [[920002, 'https://www.cool18.com/bbs4/index.php?app=forum&act=threadview&tid=920002']], 'cool18 忽略 <img> 属性内 URL，且半角括号裸链不吞右括号');
    eq(zwThread.body.includes('\u200B'), false, 'cool18 bodyToText 清理独立零宽字符行');
    const zwScan = transforms.scanLines(zwThread.body.split(/\r?\n/));
    eq(zwScan.short.length, 0, 'cool18 零宽字符清理后 0 标点短行误报');
  }

  // 样本 6.6: 跨卷小数点合集主帖（1.1-3.38）防误报第2卷缺失 + 无 <pre> 表单评论截断 + 借楼反查无括号异书主帖拦截
  {
    const spanPages = {
      '920001': readFixture('c18-crossvol-span.html'),
      '920002': readFixture('c18-crossvol-v3-p1.html'),
      '920003': readFixture('c18-crossvol-v3-p2.html'),
    };
    const coreSpan = new Cool18Core({
      outputRoot: subdir('c18-crossvol-span'),
      delayMs: 0,
      fetchPage: async (u) => spanPages[u.match(c18Parse.TID_PARAM_RE)[1]],
      log: () => {},
    });
    const rSpan = await coreSpan.scrape([c18Parse.BBS4 + '920001'], { deep: true });
    eq([rSpan.count, rSpan.missing], [3, []], 'cool18 跨卷小数点合集主帖（1.1-3.38）覆盖中间卷，不误报第 2 卷整卷缺失');
    const spanMerged = fs.readdirSync(rSpan.outDir).find((f) => !/^\d{3,}_/.test(f));
    eq(spanMerged, '青云仙途【1.1-3.38】作者：林墨.txt', 'cool18 跨卷合集与第三卷子帖合并命名准确');
    eq(findGaps([
      { key: [1, 1, 0, 1, 30], cover: { vol: 1, a: 1, b: 30 }, t: { title: '【某书】1.1-1.30' } },
      { key: [3, 1, 0, 2, 10], cover: { vol: 3, a: 1, b: 10 }, t: { title: '【某书】3.1-3.10' } },
    ]), ['第 2 卷整卷缺失'], 'cool18 真缺中间卷（1.1-1.30 跳 3.1-3.10）仍准确报告第 2 卷整卷缺失');

    // 无 <pre> 帖子回退 content-section 时，精准截断评论区、回复表单和底部 thread-list
    const noPreThread = c18Parse.extractThread(readFixture('c18-nopre-form.html'), { cleanAds: true });
    eq(noPreThread.body.includes('槐花香') && noPreThread.body.includes('老茶馆'), true, 'cool18 无 <pre> 帖子准确提取正文段落');
    eq(noPreThread.body.includes('快速回复') || noPreThread.body.includes('表单文字') || noPreThread.body.includes('底部无关推荐帖'), false, 'cool18 无 <pre> 回退截断评论区、回复表单与底部跟帖列表');
    eq(noPreThread.links.length, 0, 'cool18 无 <pre> 回退不把底部无关推荐列表误收为正文链接');

    // 借楼回复帖带明确括号书名【红楼一梦】，反查主帖为无括号异书「老王的都市日常」时拦截且不覆写 rootBook
    const borrowUnbReq = [];
    const borrowUnbPages = {
      '930002': readFixture('c18-borrow-unbracketed-seed.html'),
      '930001': readFixture('c18-borrow-unbracketed-root.html'),
    };
    const coreUnb = new Cool18Core({
      outputRoot: subdir('c18-borrow-unbracketed'),
      delayMs: 0,
      fetchPage: async (u) => {
        borrowUnbReq.push(u);
        if (u.includes('achildlist')) return '[]';
        return borrowUnbPages[u.match(c18Parse.TID_PARAM_RE)[1]];
      },
      log: () => {},
    });
    const rUnb = await coreUnb.scrape([c18Parse.BBS4 + '930002'], { deep: true });
    eq([rUnb.count, borrowUnbReq.some((u) => u.includes('achildlist'))], [1, false], 'cool18 借楼带括号新书反查到无括号异书主帖时准确拦截并阻断跟帖树扩散');

    // 对比：同书无括号主帖（种子【风起云涌】（5）→ 主帖 风起云涌（1-4））正常通过合并
    const sameUnbPages = {
      '931002': '<html><h1 class="main-title">【风起云涌】（5）作者：清风</h1><div id="content-section"><pre>　　第五章。</pre></div><input type="hidden" name="rootid" value="931001"/></html>',
      '931001': '<html><h1 class="main-title">风起云涌（1-4）作者：清风</h1><div id="content-section"><pre>　　第一章。</pre></div><input type="hidden" name="rootid" value="931001"/></html>',
    };
    const coreSameUnb = new Cool18Core({
      outputRoot: subdir('c18-same-unbracketed'),
      delayMs: 0,
      fetchPage: async (u) => sameUnbPages[u.match(c18Parse.TID_PARAM_RE)[1]],
      log: () => {},
    });
    const rSameUnb = await coreSameUnb.scrape([c18Parse.BBS4 + '931002'], { deep: true });
    eq(rSameUnb.count, 2, 'cool18 同书无括号主帖反查正常放行并完整合并');
  }

  // 样本 6.7: cool18 <h3>元信息紧贴金豆全锁定帖防劈碎 + 不间断空格\u00a0折叠 + --分隔线 + 句内单句号章头 + 前导零小数点区间归一化
  {
    const h3Html = readFixture('c18-paywall-h3-meta.html');
    const coreH3 = new Cool18Core({
      outputRoot: subdir('c18-paywall-h3'),
      delayMs: 0,
      fetchPage: async () => h3Html,
      log: () => {},
    });
    const rH3 = await coreH3.scrape([c18Parse.BBS4 + '940001'], { deep: true });
    eq([rH3.paywalled.length, !!rH3.paywalled[0].locked], [1, true], 'cool18 <h3>紧贴作者元信息的全锁定金豆帖精准标记 locked=true');
    const h3Saved = fs.readFileSync(path.join(rH3.outDir, rH3.files[0]), 'utf8').replace(/^\ufeff/, '');
    eq(h3Saved.includes('↓') || h3Saved.includes('》') || h3Saved.includes('查看如何免费获得'), false, 'cool18 PAYWALL_AD_INLINE_RE 彻底剥除横幅且不劈碎残留孤立 ↓ / 》');
    eq(h3Saved.includes('（本帖需站内赠送金豆解锁，当前未获取到公开正文）'), true, 'cool18 仅余作者元信息的全锁定金豆帖追加明确占位说明');

    // 紧连无 <br> 的双横幅同样一次剥净
    const tightBanner = c18Parse.extractThread(
      '<html><h1 class="main-title">【测试】</h1><pre>作者：甲 ↓↓↓甲设置本帖为：赠送总价1金豆礼物后刷新页面解锁全部精彩内容！↓↓↓》》查看如何免费获得酷18金豆《《</pre></html>',
      { cleanAds: true }
    );
    eq(tightBanner.body, '作者：甲', 'cool18 紧连无换行双金豆横幅精准分离并清空无字符碎片残留');

    // 不间断空格 \u00a0 章节头 + -- 短分隔线 + 句内单句号章头 + 前导零小数点区间
    const nbspHtml = readFixture('c18-nbsp-period-chap.html');
    const coreNbsp = new Cool18Core({
      outputRoot: subdir('c18-nbsp-period'),
      delayMs: 0,
      fetchPage: async () => nbspHtml,
      log: () => {},
    });
    const rNbsp = await coreNbsp.scrape([c18Parse.BBS4 + '940002'], { deep: true });
    eq(rNbsp.count, 1, 'cool18 不间断空格与句内句号章头样本抓取 1 帖');
    const nbspSaved = fs.readFileSync(path.join(rNbsp.outDir, rNbsp.files[0]), 'utf8').replace(/^\ufeff/, '');
    eq(nbspSaved.includes('\u00a0'), false, 'cool18 bodyToText 折叠行中残留 UTF-8 不间断空格为普通单空格');
    const nbspBodyLines = nbspSaved.split(/\r?\n/).slice(4);
    const nbspScan = transforms.scanLines(nbspBodyLines);
    eq([nbspScan.mid.length, nbspScan.short.length, nbspScan.quote.length], [0, 0, 0], 'cool18 折叠 \\u00a0 与豁免 -- 分隔线后 0 脏空格、0 短行、0 引号误报');
    const nbspEnts = chapters.chapterEntries(nbspBodyLines);
    const nbspGaps = chapters.chapterGaps(nbspBodyLines);
    eq(nbspEnts.map((e) => e.title), [
      '第193章 雨夜归舟',
      '第194章 调整房间。林峰：又来了一个吗',
      '第195章 是吗？是吗。是…',
    ], 'chapters 准确识别含句内单个句号的独立标准章节标题');
    eq([nbspGaps.totalChapters, nbspGaps.totalMissing, nbspGaps.totalDuplicates, nbspGaps.totalOutOfOrder], [3, 0, 0, 0], 'cool18 句内句号章头连续 3 章 0 缺章 0 重复 0 乱序');
    eq(buildMergedName([{ key: c18Parse.chapterKey('【青冥录】０１.０－０２.２２ 作者：林轩', 940002), t: { title: '【青冥录】０１.０－０２.２２ 作者：林轩', author: '搬运甲' } }]), '青冥录【1.0-2.22】作者：林轩.txt', 'cool18 buildMergedName 归一化小数点区间前导零 01.0-02.22 -> 1.0-2.22');
  }

  // 样本 6.8: cool18 【书名】【1-15集完结】双括号区间、1-50完紧贴裸作者、无括号（20 完结最终章）、分册完结+半本未完、BE结局/IF篇跟帖筛选、同行多裸 ID
  {
    const brHtml = readFixture('c18-bracket-range-and-ends.html');
    const beTree = readFixture('c18-be-ending-tree.json');
    const pages = {
      '950001': brHtml,
      '950002': '<html><h1 class="main-title">BE结局 下</h1><span class="sender">送交者: <a>搬运戊</a> 于 2027-01-02 18:10</span><div id="content-section"><pre>　　尾声 落幕。</pre></div><input type="hidden" name="rootid" value="950001"/></html>',
      '950003': '<html><h1 class="main-title">IF篇 镜中归途</h1><span class="sender">送交者: <a>搬运戊</a> 于 2027-01-02 18:20</span><div id="content-section"><pre>　　番外 镜花水月。</pre></div><input type="hidden" name="rootid" value="950001"/></html>',
    };
    const coreBr = new Cool18Core({
      outputRoot: subdir('c18-bracket-ends'),
      delayMs: 0,
      fetchPage: async (u) => (u.includes('achildlist') ? beTree : pages[u.match(c18Parse.TID_PARAM_RE)[1]]),
      log: () => {},
    });
    const rBr = await coreBr.scrape([c18Parse.BBS4 + '950001'], { deep: true });
    eq(rBr.count, 3, 'cool18 跟帖树精准筛出 BE结局 下 与 IF篇 续更并过滤短评论');
    const mergedName = fs.readdirSync(rBr.outDir).find((f) => !/^\d{3,}_/.test(f));
    eq(mergedName, '风起云台【完】作者：云台客.txt', 'cool18 【书名】【1-15集完结】不误将范围括号当书名且正确判定完结');
    eq(c18Parse.extractExplicitBookTitle('【风起云台】【1-15集完结】作者：云台客'), '风起云台', 'cool18 extractExplicitBookTitle 跳过【1-15集完结】提取真书名');
    eq(c18Parse.extractExplicitBookTitle('【1984】作者：乔治'), '1984', 'cool18 extractExplicitBookTitle 仍保护纯数字真书名【1984】');
    eq(c18Parse.chapterKey('【风起云台】【1-15集完结】作者：云台客', 950001), [0, 1, 0, 950001, 15], 'cool18 chapterKey 从【1-15集完结】提取 1-15 区间');
    eq(buildMergedName([{ key: c18Parse.chapterKey('. 【寒夜行】1-50完pointkick[原创]', 11), t: { title: '. 【寒夜行】1-50完pointkick[原创]', author: 'UP' } }]), '寒夜行【完】作者：pointkick.txt', 'cool18 buildMergedName 识别 1-50完 紧贴裸作者为【完】');
    eq(buildMergedName([{ key: c18Parse.chapterKey('山谷往事（20 完结最终章）作者：HadesVoid', 12), t: { title: '山谷往事（20 完结最终章）作者：HadesVoid', author: 'UP' } }]), '山谷往事【完】作者：HadesVoid.txt', 'cool18 buildMergedName 清理无括号标题尾部（20 完结最终章）不留脏尾');
    eq(buildMergedName([{ key: c18Parse.chapterKey('雪原纪行（第一册完结第二册半本）作者 落雪', 13), t: { title: '雪原纪行（第一册完结第二册半本）作者 落雪', author: 'UP' } }]).includes('【完】'), false, 'cool18 分册完结+半本不误判全书【完】');
    eq(c18Parse.parseEntries('14661204 14661205, 14661206、14661204').length, 3, 'cool18 parseEntries 支持同行空格/逗号/顿号分隔多裸帖子 ID 并去重');
    eq(c18Parse.parseEntries('错误码 14661204 连接超时'), [], 'cool18 parseEntries 仍拒绝夹杂文字的普通含数字文本');
  }

  console.log('== 2. Pixiv 多形态测试样本（fixtures 端到端）');
  const pxData = JSON.parse(readFixture('pixiv-samples.json'));

  const bindFake = (core, dataset, opts = {}) => {
    const requested = [];
    const fake = {
      cookie: opts.cookie || '',
      calls: requested,
      async getJson(url) {
        requested.push(url);
        let m;
        if ((m = url.match(/\/ajax\/novel\/series\/(\d+)$/))) {
          return dataset.meta;
        }
        if ((m = url.match(/\/ajax\/novel\/series_content\/(\d+)/))) {
          const list = dataset.contents.map((c) => {
            if (!opts.loggedIn && (c.id === '920023' || c.id === '920024')) {
              return { id: c.id, title: null, textLength: null, series: c.series };
            }
            if (opts.loggedIn && (c.id === '920023' || c.id === '920024')) {
              const nov = dataset.novels[c.id];
              return { id: c.id, title: nov.title, textLength: 20, series: c.series };
            }
            return c;
          });
          return { page: { seriesContents: list } };
        }
        if ((m = url.match(/\/ajax\/novel\/(\d+)$/))) {
          const nov = dataset.novels[m[1]];
          if (!nov) throw new Error('not found: ' + m[1]);
          return nov;
        }
        throw new Error('unmocked: ' + url);
      },
    };
    core.fetcher = fake;
    core.api.f = fake;
    return fake;
  };

  // 样本 7: 繁体多部富标记系列端到端（重复首行消重 + 富标记还原 + 篇尾落款过滤 + 繁转简零漏转零误伤）
  {
    const core = new PixivCore({ outputRoot: subdir('px-rich-tw'), saveUrlNote: true, saveMeta: true, log: () => {} });
    bindFake(core, pxData.series_rich_tw);
    const res = await core.downloadSeries('91001');
    eq([res.saved, res.failures.length], [5, 0], 'Pixiv 繁中富标记系列 5 章全部下载成功');
    const merged = fs.readFileSync(res.mergedFile, 'utf8');
    eq(merged.startsWith('《沙羅雙樹 - 前夜》\r\n'), true, 'Pixiv 书名已带《不叠写双书名号');
    eq(merged.includes('[i:') || merged.includes('[uploadedimage:') || merged.includes('[[rb:') || merged.includes('[emphasismark:') || merged.includes('[[jumpuri:'), false, 'Pixiv 全部富标记（长跨行斜体/内嵌图/注音/傍点/外链）完整还原无残留');
    eq(merged.includes('［内嵌插图］https://i.pximg.net/img-original/img/77701_p1.png\r\n［内嵌插图］https://i.pximg.net/img-master/img/77702_master.jpg\r\n《秘錄》'), true, 'Pixiv 连续内嵌图精确匹配复合键并自动分行');
    const mergedLines = merged.split(/\r?\n/);
    const chEntries = chapters.chapterEntries(mergedLines);
    const gaps = chapters.chapterGaps(mergedLines);
    eq([chEntries.length, gaps.totalDuplicates, gaps.totalOutOfOrder], [5, 0, 0], 'Pixiv 多部无空格/〈〉/副标题前缀/双行拆头/英文副标题全面消重，且过滤篇尾落款，0 重复 0 乱序');

    // 整本执行繁转简并检查零漏转、零误伤
    const conv = zh.convertLines(mergedLines);
    const outText = conv.lines.join('\n');
    for (const mustConvert of ['落座于最前排', '提琴而沉重', '相当于被囚于高塔', '趋近于零', '等同于孤岛', '舔干后', '干布上', '震惊于钟楼']) {
      eq(outText.includes(mustConvert), true, 'Pixiv 繁中样本语境繁转简命中: ' + mustConvert);
    }
    for (const mustProtect of ['大乾后宫', '樊於期', '於先生', '著名的神祇', '覆盖', '手掌覆在', '沈思远', '林乾']) {
      eq(outText.includes(mustProtect), true, 'Pixiv 繁中样本专名与合法简体保护: ' + mustProtect);
    }
  }

  // 样本 8: 全年龄 + R-18 + 好P友受限混排系列（无 Cookie 预跳过 → 补 Cookie 续传补齐）+ 单元前缀/第六卷 1.1/行内 Tab 接缝
  {
    const dirMixed = subdir('px-mixed');
    const coreGuest = new PixivCore({ outputRoot: dirMixed, cookie: '', saveUrlNote: false, log: () => {} });
    const fakeGuest = bindFake(coreGuest, pxData.series_mixed_access, { loggedIn: false, cookie: '' });
    const rGuest = await coreGuest.downloadSeries('92002');
    eq([rGuest.saved, rGuest.failures.length], [3, 3], 'Pixiv 无 Cookie 混排系列抓完 3 公开章并精准跳过 2 个 R-18 与 1 个好P友受限章');
    eq(fakeGuest.calls.some((u) => u.endsWith('/920023') || u.endsWith('/920024') || u.endsWith('/920025')), false, 'Pixiv 无 Cookie 预跳过 R-18 与受限章，零多余请求');

    const guestMerged = fs.readFileSync(rGuest.mergedFile, 'utf8');
    eq(guestMerged.includes('第2话 《诺瓦兰特》'), false, 'Pixiv 《书名》（单元一 第一章:...）不重复套娃第2话');
    eq(guestMerged.includes('本章为 R-18 章节') && guestMerged.includes('好P友限定'), true, 'Pixiv 合并稿精准区分 R-18 与好P友受限占位说明');

    const guestLines = guestMerged.split(/\r?\n/);
    const ents = chapters.chapterEntries(guestLines);
    const vol11 = ents.find((e) => e.title.includes('第六卷 1.1'));
    eq(!!(vol11 && vol11.kind === 'chapter'), true, 'chapters 将「第六卷 1.1 是，委员」识别为章节而非吸顶卷头');
    const unitCh = ents.find((e) => e.title.includes('单元一 第一章'));
    eq(!!(unitCh && chapters.chapterNumber(unitCh.title) === 1), true, 'chapters 识别「《诺瓦兰特》（单元一 第一章:强劲之力）」为第 1 章');
    eq(transforms.scanLines(['《诺瓦兰特》（单元一 第一章:强劲之力）']).mid, [], 'scanLines 豁免单元一与第一章之间合法分隔空格');

    // 行内句末标点 + Tab 接缝拆分
    const tabLine = '\t“一杯热茶。”她把杯子放到木桌上。\t窗外细雨正缓缓落下。';
    eq(transforms.splitInlineBreaks(tabLine), ['\t“一杯热茶。”她把杯子放到木桌上。', '窗外细雨正缓缓落下。'], 'transforms.splitInlineBreaks 拆分句末标点后的行内 Tab 段落接缝');
    eq(transforms.splitInlineBreaks('名称\t数值'), ['名称\t数值'], 'transforms.splitInlineBreaks 不误拆无句末标点的普通 Tab 对齐行');

    // 配置 Cookie 后续传补齐 2 个 R-18 章节
    const coreAuth = new PixivCore({ outputRoot: dirMixed, cookie: 'PHPSESSID=valid_session_123456', saveUrlNote: false, log: () => {} });
    bindFake(coreAuth, pxData.series_mixed_access, { loggedIn: true, cookie: 'PHPSESSID=valid_session_123456' });
    const rAuth = await coreAuth.downloadSeries('92002');
    eq([rAuth.saved, rAuth.skipped, rAuth.failures.length], [2, 3, 1], 'Pixiv 补配 Cookie 后续传补齐 2 个 R-18 章节，保留 1 个好P友受限章');
    const authMerged = fs.readFileSync(rAuth.mergedFile, 'utf8');
    eq(authMerged.includes('登录后可见的 R-18 章节完整正文。') && authMerged.includes('登录后可见的第二段 R-18 正文。'), true, 'Pixiv 补齐 R-18 后同步重写合并稿');
  }

  // 样本 9: 日轻多形态系列（207話 / 39字长【番外編】 / 书名带句号加短序号 / ◾︎ 装饰分隔符 / 登录限定章节无Cookie→补Cookie续传与 checkUpdates）
  {
    const dirJp = subdir('px-jp-special');
    const makeJpBind = (core, opts = {}) => {
      const requested = [];
      const ds = pxData.series_jp_special;
      const fake = {
        cookie: opts.cookie || '',
        calls: requested,
        async getJson(url) {
          requested.push(url);
          let m;
          if ((m = url.match(/\/ajax\/novel\/series\/(\d+)$/))) return ds.meta;
          if ((m = url.match(/\/ajax\/novel\/series_content\/(\d+)/))) return { page: { seriesContents: ds.contents } };
          if ((m = url.match(/\/ajax\/novel\/(\d+)$/))) {
            const nov = Object.assign({}, ds.novels[m[1]]);
            if (!opts.loggedIn && nov.isLoginOnly) nov.content = '';
            return nov;
          }
          throw new Error('unmocked: ' + url);
        },
      };
      core.fetcher = fake;
      core.api.f = fake;
      return fake;
    };
    const coreJpGuest = new PixivCore({ outputRoot: dirJp, cookie: '', saveUrlNote: false, log: () => {} });
    makeJpBind(coreJpGuest, { loggedIn: false, cookie: '' });
    const rJpGuest = await coreJpGuest.downloadSeries('93003');
    eq([rJpGuest.saved, rJpGuest.failures.length, !!rJpGuest.failures[0].loginOnly], [4, 1, true], 'Pixiv 无 Cookie 精准标记非 R-18 登录限定章节 loginOnly=true');
    const jpMerged = fs.readFileSync(rJpGuest.mergedFile, 'utf8').replace(/^\ufeff/, '');
    eq(jpMerged.includes('本章为登录限定章节，请设置有效 Cookie 后重跑补齐') && !jpMerged.includes('本章下载失败'), true, 'Pixiv 合并稿对登录限定章输出精准提示，不误报下载失败');
    eq(jpMerged.includes('第5话 207話'), false, 'Pixiv 无「第」字「207話」不重复拼接第5话');
    const jpBodyLines = jpMerged.split(/\r?\n/).slice(2);
    const jpScan = transforms.scanLines(jpBodyLines);
    eq(jpScan.short.length, 0, 'transforms.scanLines 豁免日轻装饰分隔符 ◾︎，0 标点短行误报');
    const jpEnts = chapters.chapterEntries(jpBodyLines);
    eq(jpEnts.length, 5, 'chapters 全部识别 5 章（含句号+短序号 …。2 / …。10・完、39 字长【番外編】及无「第」字 207話）');

    // 无 Cookie 下 checkUpdates 不重复空扫仅余登录限定章的系列
    const fakeGuestUpd = makeJpBind(coreJpGuest, { loggedIn: false, cookie: '' });
    const updGuest = await coreJpGuest.checkUpdates();
    eq([updGuest.updates.length, fakeGuestUpd.calls.some((u) => u.includes('/series_content/'))], [0, false], 'Pixiv checkUpdates 在无 Cookie 且仅余登录限定章时不反复重扫');

    // 配置 Cookie 后 checkUpdates 自动检出并补齐登录限定章
    const coreJpAuth = new PixivCore({ outputRoot: dirJp, cookie: 'PHPSESSID=valid_session_999999', saveUrlNote: false, log: () => {} });
    makeJpBind(coreJpAuth, { loggedIn: true, cookie: 'PHPSESSID=valid_session_999999' });
    const updAuth = await coreJpAuth.checkUpdates();
    eq([updAuth.updates.length, updAuth.updates[0].saved], [1, 1], 'Pixiv 配置 Cookie 后 checkUpdates 自动补齐登录限定章');
    eq(fs.readFileSync(rJpGuest.mergedFile, 'utf8').includes('ログイン後に閲覧できる会員限定エピソード本文'), true, 'Pixiv 补齐登录限定章后同步更新合并稿');
  }

  // 样本 10: 中文多维首行消重（系列书名+卷头 / 短章号第二章 / 末尾句号）+ jumpuri 容错/去重 + 空 [b:]/[i:] + 顶行 [newpage] + 於/乾繁转简零漏转零误伤
  {
    const dirCn = subdir('px-cn-dedupe');
    const cnLogs = [];
    const coreCn = new PixivCore({ outputRoot: dirCn, saveUrlNote: false, log: (m) => cnLogs.push(m) });
    bindFake(coreCn, pxData.series_cn_dedupe_and_marks);
    const rCn = await coreCn.downloadSeries('94004');
    eq([rCn.saved, rCn.failures.length], [4, 0], 'Pixiv 中文多维消重与容错标记系列 4 章全通');
    eq(cnLogs.some((l) => l.includes('未识别标记')), false, 'Pixiv 含多余 ] 的 jumpuri 与空 [b:]/[i:] 零未知标记残留');
    const cnMerged = fs.readFileSync(rCn.mergedFile, 'utf8').replace(/^\ufeff/, '');
    eq(cnMerged.includes('[[jumpuri:') || cnMerged.includes('[b:') || cnMerged.includes('[i:'), false, 'Pixiv 合并稿零标记源码泄露');
    eq(cnMerged.includes('快速導航連結：https://example.com/hub（https://example.com/hub）'), false, 'Pixiv jumpuri 标签尾已含同 URL 时不重复双写 URL');
    eq(cnMerged.includes('《山海經・裂界裏錄》—— 異界獸譜（https://www.pixiv.net/novel/series/15094178）'), true, 'Pixiv 容错还原带多余 ] 的 jumpuri 链接');
    const cnBodyLines = cnMerged.split(/\r?\n/).slice(2);
    const cnEnts = chapters.chapterEntries(cnBodyLines);
    const cnGaps = chapters.chapterGaps(cnBodyLines);
    eq(cnEnts.filter((e) => e.kind === 'volume').length, 1, 'Pixiv 正文首行系列名+次行重复卷头精准消重，仅保留 1 个卷头');
    eq([cnGaps.totalDuplicates, cnGaps.totalOutOfOrder, cnGaps.totalMissing], [0, 0, 0], 'Pixiv 短章号「第二章」与末尾句号标题全部消重，0 重复 0 乱序 0 缺章');
    eq((cnMerged.match(/关于本系列免费阅读的说明/g) || []).length, 1, 'Pixiv 正文首行末尾多句号标题精准消重');

    const convCn = zh.convertLines(cnBodyLines);
    const cnSimp = convCn.lines.join('\n');
    for (const mustHit of ['至于公会', '对于公司', '关于家庭', '对于老师', '干而稳', '干得像碎石', '干披肩', '干衣区', '快点干', '都能干']) {
      eq(cnSimp.includes(mustHit), true, 'zh-convert 精准修复於/乾语境漏转: ' + mustHit);
    }
    for (const mustKeep of ['大乾得到了', '於先生', '神祇雕像', '覆盖着薄霜']) {
      eq(cnSimp.includes(mustKeep), true, 'zh-convert 严格保护专名与合法简体: ' + mustKeep);
    }
  }

  // 样本 11: Pixiv 作者主页全量抓取 + 失败系列防散落 + /n/ /u/ 短链解析
  {
    eq(pixivParseInput('https://www.pixiv.net/n/123456\nhttps://www.pixiv.net/u/789012'), [
      { type: 'novel', id: '123456' },
      { type: 'user', id: '789012' },
    ], 'Pixiv parseInput 准确解析 /n/ 与 /u/ 官方短链');
    const dirUser = subdir('px-user-works');
    const coreUser = new PixivCore({ outputRoot: dirUser, saveUrlNote: false, log: () => {} });
    const fakeUser = {
      cookie: '',
      async getJson(url) {
        if (url.endsWith('/ajax/user/880')) return { userId: '880', name: '全量作者' };
        if (url.endsWith('/ajax/user/880/profile/all')) {
          return {
            novelSeries: [{ id: '8801' }, { id: '8802' }],
            novels: { '88011': null, '88021': null, '88099': null },
          };
        }
        if (url.endsWith('/ajax/novel/series/8801')) return { id: '8801', title: '正常系列', userId: '880', userName: '全量作者', publishedContentCount: 1 };
        if (url.includes('/ajax/novel/series_content/8801')) return { page: { seriesContents: [{ id: '88011', title: '第一章 始', series: { contentOrder: 1, viewableType: 3 } }] } };
        if (url.endsWith('/ajax/novel/series/8802')) throw new Error('模拟系列接口临时超时');
        if (url.endsWith('/ajax/novel/88011')) return { id: '88011', title: '第一章 始', userId: '880', userName: '全量作者', content: '系列正文。', tags: { tags: [] } };
        if (url.endsWith('/ajax/novel/88021')) return { id: '88021', title: '失败系列章节', userId: '880', userName: '全量作者', content: '不应散落正文。', seriesNavData: { seriesId: '8802', title: '失败系列', order: 1 }, tags: { tags: [] } };
        if (url.endsWith('/ajax/novel/88099')) return { id: '88099', title: '独立散篇', userId: '880', userName: '全量作者', content: '独立散篇正文。', tags: { tags: [] } };
        throw new Error('unmocked: ' + url);
      },
    };
    coreUser.fetcher = fakeUser;
    coreUser.api.f = fakeUser;
    const uRes = await coreUser.downloadUser('880');
    eq([uRes.series, uRes.novels, uRes.saved, uRes.failures.length], [1, 1, 2, 1], 'Pixiv downloadUser 抓齐正常系列与独立散篇，隔离失败系列章节不散落根目录');
    eq(fs.readdirSync(uRes.dir).some((f) => f.includes('失败系列章节')), false, 'Pixiv 失败系列章节未散落到作者根目录');
  }

  // 样本 12: Pixiv 全角 ＞ 富标记 + 空格插图/跳转标记 + 缩进重复首行贴左消重 + 最终回/终幕/闲话/前書き/後書き/Vol.2 + 多页短页防提前截断 + 新繁简实测语料
  {
    const dirFw = subdir('px-fw-marks');
    const fwLogs = [];
    const coreFw = new PixivCore({ outputRoot: dirFw, saveUrlNote: false, log: (m) => fwLogs.push(m) });
    bindFake(coreFw, pxData.series_fullwidth_marks_and_indent);
    const rFw = await coreFw.downloadSeries('95005');
    eq([rFw.saved, rFw.failures.length], [6, 0], 'Pixiv 全角标记与多语种特殊章节系列 6 章全通');
    eq(fwLogs.some((l) => l.includes('未识别标记')), false, 'Pixiv 全角 ＞ 标记与冒号后空格标记零未知残留');
    const fwMerged = fs.readFileSync(rFw.mergedFile, 'utf8').replace(/^\ufeff/, '');
    eq(fwMerged.includes('第1话 前書き') || fwMerged.includes('第2话 Vol.2') || fwMerged.includes('第3话 闲话') || fwMerged.includes('第4话 终幕') || fwMerged.includes('第5话 最终回') || fwMerged.includes('第6话 後書き'), false, 'Pixiv 前書き/Vol.2/闲话/终幕/最终回/後書き 均不重复套娃第N话');
    eq(fwMerged.includes('星穹の下で約束を交わす。資料頁（https://example.com/star）［插图］https://www.pixiv.net/artworks/654321（P2）\r\n次段落。'), true, 'Pixiv 全角 ＞ 与冒号后空格标记准确还原且插图后自动分行');
    eq(fwMerged.includes('[→第2页]'), true, 'Pixiv [jump: 2] 冒号后带空格准确还原');
    eq(fwMerged.includes('　　前書き') || fwMerged.includes('　　Vol.2 苍穹之塔'), false, 'Pixiv 正文首行带全角缩进的重复标题消重并自动贴左');

    const fwLines = fwMerged.split(/\r?\n/).slice(2);
    const fwEnts = chapters.chapterEntries(fwLines);
    eq(fwEnts.length, 6, 'chapters.js 与 Pixiv 同步识别 前書き/Vol.2/闲话/终幕/最终回/後書き 全部 6 章');
    const fwConv = zh.convertLines(fwLines);
    const fwSimp = fwConv.lines.join('\n');
    for (const hit of ['发表于星港', '缘起于古道', '耿耿于怀', '置我于死地', '仅只于传闻', '综合着', '喉咙好干…', '又干了……', '干干的', '干性体质', '干着嗓子', '抱着沉重的心情', '他沉默的把披风', '听完沉默了很久']) {
      eq(fwSimp.includes(hit), true, 'zh-convert 实网繁体语料精准转换: ' + hit);
    }
    for (const keep of ['两人合著《史论》', '沈默说沈思远', '於先生', '离开大乾', '一片狼藉', '翻云覆雨', '神祇石像']) {
      eq(fwSimp.includes(keep), true, 'zh-convert 实网繁体语料严格保护专名与合法简体: ' + keep);
    }

    // Pixiv seriesAll 服务端单页因隐藏章不足 30 条但未满 publishedContentCount 且 minOrder > 1 时继续翻页，不提前截断
    const pagedCore = new PixivCore({ outputRoot: subdir('px-paged-gap'), saveUrlNote: false, log: () => {} });
    const pageCalls = [];
    const fakePaged = {
      cookie: '',
      async getJson(url) {
        pageCalls.push(url);
        if (url.endsWith('/ajax/novel/series/96006')) {
          return { id: '96006', title: '翻页防截断系列', userId: '506', userName: '作者戊', publishedContentCount: 32 };
        }
        if (url.includes('/ajax/novel/series_content/96006')) {
          if (!url.includes('last_order=')) {
            // 第 1 页只返回 28 条（order 5..32），模拟服务端跳过 2 条不可见项导致短页
            const arr = [];
            for (let o = 32; o >= 5; o--) {
              arr.push({ id: String(960000 + o), title: '第' + o + '章', series: { contentOrder: o, viewableType: 3 } });
            }
            return { page: { seriesContents: arr } };
          }
          if (url.includes('last_order=5')) {
            const arr = [];
            for (let o = 4; o >= 1; o--) {
              arr.push({ id: String(960000 + o), title: '第' + o + '章', series: { contentOrder: o, viewableType: 3 } });
            }
            return { page: { seriesContents: arr } };
          }
          return { page: { seriesContents: [] } };
        }
        throw new Error('unmocked: ' + url);
      },
    };
    pagedCore.fetcher = fakePaged;
    pagedCore.api.f = fakePaged;
    const allPaged = await pagedCore.api.seriesAll('96006');
    eq([allPaged.chapters.length, allPaged.chapters[0].order, allPaged.chapters[allPaged.chapters.length - 1].order], [32, 1, 32], 'Pixiv api.seriesAll 在单页不足 30 条但 minOrder>1 且未满章数时继续翻页拿齐全部 32 章');
  }

  // 样本 13: Pixiv 日轻大章+小话双层消重与分卷升格 + プロローグに正文防误判 + U+200B/⸻/✿零短行 + 裸章号取带副标题首行 + 了/――完落款过滤 + 空注音/单边jumpuri/空格双图/[newpage]空格 + 繁中纯书名消重与论著/讨论著/抵著/集中於/覆盖於 + 滞后 publishedContentCount 翻页防御 + 第一部第12章号转汉字
  {
    const dirJp2 = subdir('px-jp-superchap');
    const jp2Logs = [];
    const coreJp2 = new PixivCore({ outputRoot: dirJp2, rubyKeep: true, saveUrlNote: false, log: (m) => jp2Logs.push(m) });
    bindFake(coreJp2, pxData.series_jp_superchap_and_closing);
    const rJp2 = await coreJp2.downloadSeries('97007');
    eq([rJp2.saved, rJp2.failures.length], [3, 0], 'Pixiv 日轻大章套细话与完结落款系列 3 章全通');
    eq(jp2Logs.some((l) => l.includes('未识别标记')), false, 'Pixiv 空注音/单边 jumpuri/双插图/带空格 newpage 零未知标记残留');
    const jp2Merged = fs.readFileSync(rJp2.mergedFile, 'utf8').replace(/^\ufeff/, '');
    eq(jp2Merged.includes('星辰（）') || jp2Merged.includes('[[jumpuri:') || jp2Merged.includes('\u200b'), false, 'Pixiv 空注音不输出空括号、单边 jumpuri 干净还原、零宽行清空');
    eq(jp2Merged.includes('［插图］https://www.pixiv.net/artworks/111\r\n［插图］https://www.pixiv.net/artworks/222\r\n'), true, 'Pixiv 空格分隔双插图自动分行');
    eq(jp2Merged.includes('第三話　決着の朝') && !jp2Merged.includes('第三話\r\n\r\n第三話　決着の朝'), true, 'Pixiv 网页标题裸章号「第三話」保留更完整的正文首行「第三話　決着の朝」不双写');
    const jp2Body = jp2Merged.split(/\r?\n/).slice(2);
    const jp2Scan = transforms.scanLines(jp2Body);
    eq(jp2Scan.short.length, 0, 'transforms.scanLines 对纯零宽行/⸻/✿ 0 标点短行误报');
    eq(transforms.isShortPunctLine('\u200b　', 2), false, 'transforms.isShortPunctLine 直接豁免纯零宽不可见字符行');
    const jp2Ents = chapters.chapterEntries(jp2Body);
    const jp2Gaps = chapters.chapterGaps(jp2Body);
    eq(jp2Ents.map((e) => [e.kind, e.title]), [
      ['volume', '第一章　特例措置'],
      ['chapter', '第一話　山道の社務所'],
      ['volume', '第一章　特例措置'],
      ['chapter', '第二話　会談と実務'],
      ['chapter', '第三話　決着の朝'],
    ], 'chapters 大章套细话自动升格大章为 volume、不误判「プロローグに…」、过滤「【... 了】」与「――完」落款');
    eq([jp2Gaps.totalMissing, jp2Gaps.totalDuplicates, jp2Gaps.totalOutOfOrder, jp2Gaps.warnings.length], [0, 0, 0, 0], 'chapters 同名重复大章抬头不拆组，0 缺章 0 重复 0 乱序 0 告警');

    // 繁中系列：网页标题等于纯系列名消重 + 讨论著/抵著书角/集中於/覆盖於零漏转 + 论著/合著/覆盖保护
    const dirTw2 = subdir('px-tw-dedupe');
    const coreTw2 = new PixivCore({ outputRoot: dirTw2, saveUrlNote: false, log: () => {} });
    bindFake(coreTw2, pxData.series_tw_title_dedupe_and_zh);
    const rTw2 = await coreTw2.downloadSeries('98008');
    eq([rTw2.saved, rTw2.failures.length], [2, 0], 'Pixiv 繁中纯书名消重系列 2 章全通');
    const tw2Merged = fs.readFileSync(rTw2.mergedFile, 'utf8').replace(/^\ufeff/, '');
    eq(tw2Merged.includes('第1话 星月旅途'), false, 'Pixiv 网页标题等于纯系列名且正文首行带标准章号时不套娃第1话');
    const tw2Body = tw2Merged.split(/\r?\n/).slice(2);
    const tw2Gaps = chapters.chapterGaps(tw2Body);
    eq([tw2Gaps.totalChapters, tw2Gaps.totalDuplicates, tw2Gaps.totalMissing], [2, 0, 0], 'Pixiv 纯书名消重后 2 章连续 0 重复');
    const tw2Simp = zh.convertLines(tw2Body).lines.join('\n');
    for (const hit of ['讨论着今天的测验', '抵着书角', '集中于右手', '覆盖于地面上', '议论着远方的遗迹']) {
      eq(tw2Simp.includes(hit), true, 'zh-convert 精准修复讨论著/抵著书角/集中於/覆盖於: ' + hit);
    }
    for (const keep of ['让地面覆盖一层水', '几本论著', '两人合著《史论》']) {
      eq(tw2Simp.includes(keep), true, 'zh-convert 严格保护覆盖/论著/合著: ' + keep);
    }

    // Pixiv api.seriesAll 在 publishedContentCount 滞后偏小且单页 < 30 条但 minOrder > 1 时仍继续翻页防截断
    const lagCore = new PixivCore({ outputRoot: subdir('px-lag-count'), saveUrlNote: false, log: () => {} });
    const fakeLag = {
      cookie: '',
      async getJson(url) {
        if (url.endsWith('/ajax/novel/series/99009')) {
          return { id: '99009', title: '计数滞后系列', userId: '509', userName: '作者己', publishedContentCount: 28 };
        }
        if (url.includes('/ajax/novel/series_content/99009')) {
          if (!url.includes('last_order=')) {
            return { page: { seriesContents: Array.from({ length: 28 }, (_, i) => ({ id: String(990032 - i), title: '第' + (32 - i) + '章', series: { contentOrder: 32 - i, viewableType: 3 } })) } };
          }
          if (url.includes('last_order=5')) {
            return { page: { seriesContents: [4, 3, 2, 1].map((o) => ({ id: String(990000 + o), title: '第' + o + '章', series: { contentOrder: o, viewableType: 3 } })) } };
          }
          return { page: { seriesContents: [] } };
        }
        throw new Error('unmocked: ' + url);
      },
    };
    lagCore.fetcher = fakeLag;
    lagCore.api.f = fakeLag;
    const lagRes = await lagCore.api.seriesAll('99009');
    eq([lagRes.chapters.length, lagRes.meta.publishedContentCount], [32, 32], 'Pixiv api.seriesAll 即使 publishedContentCount 滞后偏小且单页不足 30 条，只要 minOrder > 1 仍继续翻齐全部 32 章');

    // chapters.unifyChapterNumbers 同步支持第X部前缀
    eq(chapters.unifyChapterNumbers([
      '第一部 第12章 启程',
      '第1部 第12章 启程',
      '第一部《命运女神》第3章 归途',
    ]).lines, [
      '第一部 第十二章 启程',
      '第一部 第十二章 启程',
      '第一部《命运女神》第三章 归途',
    ], 'chapters.unifyChapterNumbers 同步支持第X部与第X部《卷名》后的阿拉伯章号统一');
    // parseInput 排除半角右括号
    eq(pixivParseInput('(https://www.pixiv.net/novel/555666) (https://example.com/novel/777888)'), [
      { type: 'novel', id: '555666' },
    ], 'Pixiv parseInput 括号包裹链接准确过滤外站且提取合法作品 ID');
  }

  // 样本 10: Pixiv 无括号裸前缀+空格+章号（如「鏽蝕勇者與最後的鐵匠　第 1 話」「學園篇　第二話」）不叠拼第N话 + 繁简语境进一步收敛
  {
    const core = new PixivCore({ outputRoot: subdir('px-tw-bare-prefix'), intervalMs: 200, log: () => {} });
    bindFake(core, pxData.series_tw_bare_prefix_and_zh);
    const r = await core.downloadSeries('99010');
    eq([r.saved, r.failures.length], [3, 0], 'Pixiv 裸前缀繁体系列 3 章全部下载成功');
    const merged = fs.readFileSync(r.mergedFile, 'utf8').replace(/^\ufeff/, '');
    eq(merged.includes('第1话 鏽蝕勇者'), false, 'Pixiv 裸书名前缀+全角空格+第1話不再重复拼接第1话');
    eq(merged.includes('第2话 學園篇'), false, 'Pixiv 裸篇名前缀+全角空格+第二話不再重复拼接第2话');
    const lines = merged.split(/\r?\n/);
    const ents = chapters.chapterEntries(lines);
    const gaps = chapters.chapterGaps(lines);
    const sc = transforms.scanLines(lines);
    eq(ents.map((e) => e.title), [
      '鏽蝕勇者與最後的鐵匠　第 1 話　別把我熔了',
      '學園篇　第二話　入學考試',
      '鏽蝕勇者與最後的鐵匠　第 3 話　煤渣街',
    ], 'chapters 准确识别裸书名/篇名前缀+空格+第N話全部 3 章');
    eq([gaps.totalChapters, gaps.totalMissing, gaps.totalDuplicates, gaps.totalOutOfOrder], [3, 0, 0, 0], 'Pixiv 裸前缀系列 0 缺章、0 重复、0 乱序');
    eq([sc.mid.length, sc.short.length, sc.quote.length], [0, 0, 0], 'Pixiv 裸前缀系列正文空格/短行/引号扫描全零误报');
    const conv = zh.convertLines(lines, { mode: zh.MODES.SMART }).lines.join('\n');
    eq(
      conv.includes('干泥块') && conv.includes('蹭干') && conv.includes('又干又苦') &&
      conv.includes('定于本月底') && conv.includes('，于凯旋广场') && conv.includes('，于剑锷内侧') &&
      conv.includes('借力翻身') && conv.includes('借这次机会'),
      true,
      'zh-convert 精准转换实测繁体漏转语境（乾泥/蹭乾/又乾又苦/定於/，於凯旋广场/，於剑锷/藉力/藉这次）'
    );
    eq(
      conv.includes('於先生说') && conv.includes('著名的跳级生') &&
      conv.includes('包覆了整座工坊') && conv.includes('覆盆子果酱') && conv.includes('覆满深红厚锈'),
      true,
      'zh-convert 严格保护姓氏「於先生」、著名与包覆/覆盆子/覆满零误伤'
    );
  }

  // 样本 11: Pixiv 占位无题（無題/Untitled）正文首行章号消重 + 裸前缀网页标题搭配正文双层「大章+细话」消重
  {
    const core = new PixivCore({ outputRoot: subdir('px-jp-untitled'), intervalMs: 200, log: () => {} });
    bindFake(core, pxData.series_jp_untitled_and_bare_duel);
    const r = await core.downloadSeries('99011');
    eq([r.saved, r.failures.length], [4, 0], 'Pixiv 日文無題与裸前缀双层头系列 4 章全部下载成功');
    const merged = fs.readFileSync(r.mergedFile, 'utf8').replace(/^\ufeff/, '');
    eq(merged.includes('リプレイ小説'), false, 'Pixiv 裸前缀网页标题遇正文双层「第一章+第一話」时保留正文双层结构，不叠写三层头');
    eq(merged.includes('第3话 無題') || merged.includes('第4话 Untitled'), false, 'Pixiv 网页标题为無題/Untitled且正文首行自带标准章号时直接采用正文首行');
    const lines = merged.split(/\r?\n/);
    const ents = chapters.chapterEntries(lines);
    const gaps = chapters.chapterGaps(lines);
    eq(ents.map((e) => [e.kind, e.title]), [
      ['volume', '第一章『廻る運命』'],
      ['chapter', '第一話「夏の始まり」'],
      ['chapter', '第二話「夏祭り」'],
      ['chapter', '第三話「四人の休日」'],
      ['chapter', '第四話「夕暮れ」'],
    ], 'chapters 将外层大章升格为 volume 且 4 话目录完整无重复');
    eq([gaps.totalChapters, gaps.totalMissing, gaps.totalDuplicates, gaps.totalOutOfOrder], [4, 0, 0, 0], 'Pixiv 無題与裸前缀双层头系列 0 缺章、0 重复、0 乱序');
  }

  // 样本 14: Pixiv 数字前缀网页标题 + Markdown # 标题正文双层消重 + 新繁简语境收敛（阻绝於/有些乾/一乾二净/上昇/提昇与人名张东昇保护）
  {
    const core = new PixivCore({ outputRoot: subdir('px-tw-md-v2'), intervalMs: 200, log: () => {} });
    bindFake(core, pxData.series_tw_md_and_zh_v2);
    const r = await core.downloadSeries('99012');
    eq([r.saved, r.failures.length], [3, 0], 'Pixiv 数字前缀+Markdown标题繁中系列 3 章全部下载成功');
    const merged = fs.readFileSync(r.mergedFile, 'utf8').replace(/^\ufeff/, '');
    eq(merged.includes('### ') || merged.includes('# 《稍後繼續》') || merged.includes('01 常客'), false, 'Pixiv 剥除正文顶部 Markdown # 书名与章头前缀并消重数字前缀网页标题');
    const lines = merged.split(/\r?\n/);
    const ents = chapters.chapterEntries(lines);
    const gaps = chapters.chapterGaps(lines);
    eq(ents.map((e) => e.title), ['第一章　常客', '第二章　順風', '第三章　聽話'], 'chapters 精准识别剥除 Markdown 后的全部 3 章');
    eq([gaps.totalChapters, gaps.totalMissing, gaps.totalDuplicates, gaps.totalOutOfOrder], [3, 0, 0, 0], 'Pixiv Markdown 双层消重系列 0 缺章、0 重复、0 乱序');
    const conv = zh.convertLines(lines, { mode: zh.MODES.SMART }).lines.join('\n');
    eq(
      conv.includes('阻绝于盾外') && conv.includes('嗓子有些干') && conv.includes('一干二净') &&
      conv.includes('气流上升趋势明显') && conv.includes('能力提升许多') && conv.includes('张东昇说他很好'),
      true,
      'zh-convert 精准转换阻绝於/有些乾/一乾二净/上昇/提昇并保护人名张东昇'
    );
  }

  // 样本 15: Pixiv 网页标题富标记清理（[chapter:...]）+ 无空格直连裸前缀（やっくん編01第二章）+ 英文点号/#章头（Chapter.1 / Episode.3 / Chapter #4）
  {
    const core = new PixivCore({ outputRoot: subdir('px-jp-en-bare'), intervalMs: 200, log: () => {} });
    bindFake(core, pxData.series_jp_en_markup_and_bare);
    const r = await core.downloadSeries('99013');
    eq([r.saved, r.failures.length], [7, 0], 'Pixiv 富标记网页标题/无空格直连前缀/英文点号章头系列 7 章全部下载成功');
    const merged = fs.readFileSync(r.mergedFile, 'utf8').replace(/^\ufeff/, '');
    eq(merged.includes('[chapter:'), false, 'Pixiv 自动清理网页标题自带的 [chapter:...] 标记');
    eq(
      merged.includes('第2话 やっくん編') || merged.includes('第4话 Chapter.1') ||
      merged.includes('第6话 Episode.3') || merged.includes('第7话 Chapter #4'),
      false,
      'Pixiv 无空格直连裸前缀与 Chapter.N / Episode.N / Chapter #N 均不再重复套娃第N话'
    );
    const lines = merged.split(/\r?\n/);
    const ents = chapters.chapterEntries(lines);
    const sc = transforms.scanLines(lines);
    eq(ents.map((e) => e.title), [
      'プロローグ　～雲の上へ～1～5',
      'やっくん編01第二章　「大学生活」',
      'やっくん編01第三章　「新しい朝」',
      'Chapter.1 Stray',
      'Chapter.2 Glimmer',
      'Episode.3 Dawn',
      'Chapter #4 Horizon',
    ], 'chapters 完整识别清理后序章、无空格直连裸前缀及英文点号/#章头全部 7 章');
    eq([sc.mid.length, sc.short.length, sc.quote.length], [0, 0, 0], 'Pixiv 多语种新形态系列扫描全零误报');
  }

  // 样本 16: Pixiv 跨行 [emphasismark:...] / [chapter:...] 还原 + 反向卷前缀消重 + 破折号书名前缀識別 + 乾扁繁转简 + 同行多裸作品 ID
  {
    const logs16 = [];
    const core16 = new PixivCore({ outputRoot: subdir('px-multiline-revvol'), intervalMs: 200, saveUrlNote: false, log: (m) => logs16.push(m) });
    bindFake(core16, pxData.series_cn_multiline_marks_and_rev_vol);
    const r16 = await core16.downloadSeries('99014');
    eq([r16.saved, r16.failures.length], [4, 0], 'Pixiv 跨行标记与反向卷前缀系列 4 章全部下载成功');
    eq(logs16.some((l) => l.includes('未识别标记')), false, 'Pixiv 跨行 emphasismark 与跨行 chapter 零未知标记残留');
    const merged16 = fs.readFileSync(r16.mergedFile, 'utf8').replace(/^\ufeff/, '');
    eq(merged16.includes('[emphasismark:') || merged16.includes('[chapter:'), false, 'Pixiv 跨行 emphasismark/chapter 标记干净剥除零源码泄露');
    eq(merged16.includes('作者：中文作者辛\r\n交流群：12345678') && merged16.includes('附錄頁眉\r\n夜班巡邏紀錄'), true, 'Pixiv 跨行标记保留内部换行文本');
    const lines16 = merged16.split(/\r?\n/).slice(2);
    const ents16 = chapters.chapterEntries(lines16);
    const gaps16 = chapters.chapterGaps(lines16);
    eq(ents16.map((e) => e.title), [
      '第四卷 第一章 二班的破绽与线索',
      '第四卷 第二章 暗巷回声',
      '小說-窺視不能的朋友-第三章',
      '小說-窺視不能的朋友-第四章',
    ], 'Pixiv 反向卷前缀精准消重保留完整卷章头，且 chapters 完整识别破折号书名前缀章头');
    eq([gaps16.totalChapters, gaps16.totalMissing, gaps16.totalDuplicates, gaps16.totalOutOfOrder], [4, 0, 0, 0], 'Pixiv 反向卷前缀与破折号前缀系列 0 缺章 0 重复 0 乱序');
    const conv16 = zh.convertLines(lines16, { mode: zh.MODES.SMART }).lines.join('\n');
    eq(
      conv16.includes('干扁的泡面') && conv16.includes('平静而执著') &&
      conv16.includes('沈夜寒抬头') && conv16.includes('覆满霜雾'),
      true,
      'zh-convert 精准转换乾扁并严格保护执著、人名沈夜寒与覆满'
    );
    eq(pixivParseInput('111222 333444, 555666、111222'), [
      { type: 'novel', id: '111222' },
      { type: 'novel', id: '333444' },
      { type: 'novel', id: '555666' },
    ], 'Pixiv parseInput 支持同行空格/逗号/顿号分隔多个裸作品 ID 并去重');
    eq(pixivParseInput('日志编号 111222 异常'), [], 'Pixiv parseInput 仍拒绝含普通文字的同行数字');
  }

  // 样本 17: Pixiv 多语种三层连写、同号前編/後編、序　章、Chapter:PROLOGUE、Chapter1-01 紧贴无「第」字细话、待续章尾落款、超长前缀消重与开篇プロローグ免双写
  {
    const core17 = new PixivCore({ outputRoot: subdir('px-multilayer-parts'), intervalMs: 200, saveUrlNote: false, log: () => {} });
    bindFake(core17, pxData.series_jp_en_multilayer_and_parts);
    const r17 = await core17.downloadSeries('99015');
    eq([r17.saved, r17.failures.length], [10, 0], 'Pixiv 多层结构与前后篇混合系列 10 章全部下载成功');
    const merged17 = fs.readFileSync(r17.mergedFile, 'utf8').replace(/^\ufeff/, '');
    eq(merged17.includes('第1话 序　章') || merged17.includes('第8话 【創作論破】'), false, 'Pixiv 序　章 与 Chapter:PROLOGUE 不重复套娃第N话');
    eq((merged17.match(/第一話【甲の回】不羈の救済者【前編】/g) || []).length, 1, 'Pixiv 开篇プロローグ正文内已含同题章头时免顶部双写');
    eq(merged17.includes('星港幻想物語 長篇同人小說'), false, 'Pixiv 超长书名前缀遇简洁正文首行「第四章 重逢時刻」自动消重取简洁头');
    const lines17 = merged17.split(/\r?\n/).slice(2);
    const ents17 = chapters.chapterEntries(lines17);
    const gaps17 = chapters.chapterGaps(lines17);
    eq(ents17.some((e) => /待續/.test(e.title)), false, 'chapters 过滤无括号「第一話 完 待續....」「第四章 完 待續.......」章尾落款');
    eq(ents17.filter((e) => e.kind === 'volume').map((e) => e.title), ['Chapter1-01', 'Chapter1-02'], 'chapters 将紧贴无「第」字细话（01話..4話）的 Chapter1-01/02 升级为分卷节点');
    eq([gaps17.totalDuplicates, gaps17.totalOutOfOrder, gaps17.totalMissing], [0, 0, 0], 'chapters 三层连写分组、前編/後編同号豁免与大章升格后 0 重复 0 乱序 0 缺章');
    const circledGaps = chapters.chapterGaps([
      '【創作論破】Chapter:PROLOGUE【RE論1】',
      '【創作論破】Chapter:1-(非)日常編①【RE論1】',
      '【創作論破】Chapter:1-(非)日常編②【RE論1】',
      '【創作論破】Chapter:1-(非)日常編🈡【RE論1】',
    ]);
    eq([circledGaps.totalChapters, circledGaps.totalDuplicates, circledGaps.totalMissing], [4, 0, 0], 'chapters 识别带尾括的圆圈/🈡分部号（①/②/🈡）不误报重复章');
  }

  console.log('== 3. 网络层可靠性与通道自愈回归');
  {
    // http.js 在响应流阻塞读取期间收到 AbortSignal 立即销毁流并 reject，且零监听器泄漏
    let resDestroyed = false;
    let reqDestroyed = false;
    const ac = new AbortController();
    const fakeHttp = {
      request: (_opts, cb) => {
        const req = new EventEmitter();
        req.destroy = () => { reqDestroyed = true; };
        req.end = () => {
          const res = new EventEmitter();
          res.statusCode = 200;
          res.headers = {};
          res.destroy = () => { resDestroyed = true; };
          cb(res);
          setImmediate(() => ac.abort());
        };
        return req;
      },
    };
    await assert.rejects(() => requestHttpBuffer('http://example.com/slow', { signal: ac.signal, timeoutMs: 5000, httpModule: fakeHttp }), /已取消/);
    pass++;
    eq([reqDestroyed, resDestroyed], [true, true], 'http.js 读取响应体途中取消立即销毁请求与响应流');

    // pixiv/fetcher.js 代理偶发故障翻直连也失败后，退出前自动恢复代理通道，避免后续章节卡死在不通直连
    const pf = new PixivFetcher({ proxy: 'http://127.0.0.1:7897', maxRetries: 2, intervalMs: 200 });
    pf._pace = async () => {};
    pf._request = async () => { throw new Error('模拟临时断网'); };
    const origSetTimeout = global.setTimeout;
    const origClearTimeout = global.clearTimeout;
    // 快速跳过退避等待
    const fastPf = new PixivFetcher({ proxy: 'http://127.0.0.1:7897', maxRetries: 2, intervalMs: 200 });
    fastPf._pace = async () => {};
    const modesSeen = [];
    fastPf._request = async () => { modesSeen.push(fastPf._useProxy); throw new Error('ECONNRESET'); };
    global.setTimeout = (fn) => origSetTimeout(fn, 1);
    try {
      await assert.rejects(() => fastPf.getJson('https://www.pixiv.net/ajax/novel/1'), /网络失败/);
      pass++;
    } finally {
      global.setTimeout = origSetTimeout;
      global.clearTimeout = origClearTimeout;
    }
    eq(modesSeen, [true, true, false], 'Pixiv Fetcher 首轮保持代理重试，次轮尝试直连兜底');
    eq(fastPf._useProxy, true, 'Pixiv Fetcher 直连也失败退出后自动恢复代理通道，不锁死直连');
    eq(extractCookie('"1234567_AbcdEfgh1234567"'), 'PHPSESSID=1234567_AbcdEfgh1234567', 'Pixiv extractCookie 兼容双引号包裹的裸 PHPSESSID');
    eq(extractCookie("'1234567_AbcdEfgh1234567'"), 'PHPSESSID=1234567_AbcdEfgh1234567', 'Pixiv extractCookie 兼容单引号包裹的裸 PHPSESSID');
    eq(extractCookie('1234567_AbcdEfgh1234567;'), 'PHPSESSID=1234567_AbcdEfgh1234567', 'Pixiv extractCookie 兼容尾随分号的裸 PHPSESSID');
    eq(extractCookie('invalid cookie without eq'), '', 'Pixiv extractCookie 拒绝无等号的非法 Cookie 碎片');

    // Pixiv Fetcher 在代理切直连后遭遇 HTTP 200 非 JSON 异常退出时同样自动恢复代理通道并报明确错误
    const pf2 = new PixivFetcher({ proxy: 'http://127.0.0.1:7897', maxRetries: 2, intervalMs: 200 });
    pf2._pace = async () => {};
    let pf2Call = 0;
    pf2._request = async () => {
      pf2Call++;
      if (pf2Call <= 2) throw new Error('ECONNRESET');
      return { status: 200, headers: {}, text: 'plain non-json', json: null };
    };
    const origST2 = global.setTimeout;
    const origCT2 = global.clearTimeout;
    global.setTimeout = (fn) => origST2(fn, 1);
    try {
      await assert.rejects(() => pf2.getJson('https://www.pixiv.net/ajax/novel/2'), /无法解析的非 JSON 响应/);
      pass++;
    } finally {
      global.setTimeout = origST2;
      global.clearTimeout = origCT2;
    }
    eq(pf2._useProxy, true, 'Pixiv Fetcher 直连阶段遇非 JSON 异常退出后仍自动恢复代理通道');

    // http.js 代理 CONNECT 隧道建立后若隧道非 200 或取消销毁期间 socket 抛出 error 不触发未捕获异常
    let sockDestroyed = false;
    const fakeProxyHttp = {
      request: () => {
        const tunnel = new EventEmitter();
        tunnel.destroy = () => {};
        tunnel.end = () => {
          setImmediate(() => {
            const sock = new EventEmitter();
            sock.destroy = () => {
              sockDestroyed = true;
              sock.emit('error', new Error('ECONNRESET'));
            };
            tunnel.emit('connect', { statusCode: 502 }, sock, Buffer.alloc(0));
          });
        };
        return tunnel;
      },
    };
    await assert.rejects(
      () => requestHttpBuffer('https://example.com/test', { proxy: 'http://127.0.0.1:7897', timeoutMs: 5000, httpModule: fakeProxyHttp }),
      /代理 CONNECT 失败: HTTP 502/
    );
    pass++;
    eq(sockDestroyed, true, 'http.js 代理隧道失败销毁时安全吞并 socket 错误零未捕获异常');

    // http.js 代理对 CONNECT 返回普通 HTTP 407 响应（触发 response 而非 connect）时立即拒绝并标 isConfigError，不挂死
    const fake407Http = {
      request: () => {
        const tunnel = new EventEmitter();
        tunnel.destroy = () => {};
        tunnel.end = () => {
          setImmediate(() => {
            tunnel.emit('response', { statusCode: 407, resume() {} });
          });
        };
        return tunnel;
      },
    };
    await assert.rejects(
      () => requestHttpBuffer('https://example.com/test', { proxy: 'http://127.0.0.1:7897', timeoutMs: 5000, httpModule: fake407Http }),
      (err) => /代理 CONNECT 失败: HTTP 407/.test(err.message) && err.isConfigError === true
    );
    pass++;

    // http.js 代理在 CONNECT 建立前连接直接关闭（触发 close）时立即拒绝不挂死
    const fakeCloseHttp = {
      request: () => {
        const tunnel = new EventEmitter();
        tunnel.destroy = () => {};
        tunnel.end = () => { setImmediate(() => tunnel.emit('close')); };
        return tunnel;
      },
    };
    await assert.rejects(
      () => requestHttpBuffer('https://example.com/test', { proxy: 'http://127.0.0.1:7897', timeoutMs: 5000, httpModule: fakeCloseHttp }),
      /代理连接已关闭/
    );
    pass++;

    // Pixiv Fetcher 兼容带 UTF-8 BOM 的 JSON 响应
    const bomPf = new PixivFetcher({ intervalMs: 200 });
    const bomParsed = bomPf._parseBufferResponse(200, { 'content-type': 'application/json' }, Buffer.from('\uFEFF{"error":false,"body":{"id":"1"}}', 'utf8'));
    eq(bomParsed.json && bomParsed.json.body && bomParsed.json.body.id, '1', 'Pixiv Fetcher 剥除 UTF-8 BOM 后正确解析 JSON');

    // http.js 明文 HTTP 走代理返回 407 Proxy Authentication Required 立即 reject 并标记 isConfigError
    const fakePlain407Http = {
      request: (_opts, cb) => {
        const req = new EventEmitter();
        req.destroy = () => {};
        req.end = () => {
          setImmediate(() => {
            cb({ statusCode: 407, headers: {}, resume() {} });
          });
        };
        return req;
      },
    };
    await assert.rejects(
      () => requestHttpBuffer('http://example.com/page', { proxy: 'http://127.0.0.1:7897', timeoutMs: 5000, httpModule: fakePlain407Http }),
      (err) => /代理认证失败: HTTP 407/.test(err.message) && err.isConfigError === true
    );
    pass++;

    // Pixiv Fetcher 透传 isConfigError 且 downloadSeries 在配置错误时第 1 章立即中止不循环遍历剩余章节
    const cfgCore = new PixivCore({ outputRoot: subdir('px-cfg-abort'), proxy: 'http://127.0.0.1:7897', intervalMs: 200, maxRetries: 2, log: () => {} });
    let cfgReqCount = 0;
    cfgCore.fetcher._pace = async () => {};
    cfgCore.fetcher._request = async () => {
      cfgReqCount++;
      const err = new Error('代理 CONNECT 失败: HTTP 407');
      err.isConfigError = true;
      throw err;
    };
    cfgCore.api.seriesAll = async () => ({
      meta: { id: '99100', title: '配置错误测试', userId: '1', userName: 'A', publishedContentCount: 5 },
      chapters: [1, 2, 3, 4, 5].map((o) => ({ id: String(991000 + o), order: o, title: '第' + o + '章' })),
    });
    await assert.rejects(
      () => cfgCore.downloadSeries('99100'),
      (err) => /HTTP 407/.test(err.message) && err.isConfigError === true
    );
    pass++;
    eq(cfgReqCount, 1, 'Pixiv downloadSeries 遇代理配置错误在第 1 章即中止，不循环刷屏请求剩余章节');

    // Pixiv Fetcher 遇 HTTP 408 请求超时自动重试并恢复成功
    const pf408 = new PixivFetcher({ maxRetries: 2, intervalMs: 200 });
    pf408._pace = async () => {};
    let pf408Calls = 0;
    pf408._request = async () => {
      pf408Calls++;
      if (pf408Calls === 1) return { status: 408, headers: {}, text: 'timeout', json: null };
      return { status: 200, headers: {}, text: '{"error":false,"body":{"ok":true}}', json: { error: false, body: { ok: true } } };
    };
    const origST408 = global.setTimeout;
    global.setTimeout = (fn) => origST408(fn, 1);
    let res408;
    try {
      res408 = await pf408.getJson('https://www.pixiv.net/ajax/novel/408');
    } finally {
      global.setTimeout = origST408;
    }
    eq([pf408Calls, res408 && res408.ok], [2, true], 'Pixiv Fetcher 遇 HTTP 408 自动退避重试并成功获取正文');

    // http.js 在底层 socket/request 抢先抛出英文 AbortError 时统一归一化为「已取消」
    const acNative = new AbortController();
    const fakeAbortErrHttp = {
      request: () => {
        const req = new EventEmitter();
        req.destroy = () => {};
        req.end = () => {
          setImmediate(() => {
            const abortErr = new Error('The operation was aborted');
            abortErr.name = 'AbortError';
            abortErr.code = 'ABORT_ERR';
            req.emit('error', abortErr);
          });
        };
        return req;
      },
    };
    await assert.rejects(
      () => requestHttpBuffer('http://example.com/abort', { signal: acNative.signal, timeoutMs: 5000, httpModule: fakeAbortErrHttp }),
      /^Error: 已取消$/
    );
    pass++;

    // Pixiv extractCookie 剥离从 DevTools 复制的前导 Cookie: 头，避免拼出重复 Cookie: Cookie:
    eq(extractCookie('Cookie: foo=bar; baz=1'), 'foo=bar; baz=1', 'Pixiv extractCookie 剥离无 PHPSESSID 整段 Cookie 的前导 Cookie: 头');
    eq(extractCookie('Cookie: PHPSESSID=998877_TokenAbcd123456; other=1'), 'PHPSESSID=998877_TokenAbcd123456', 'Pixiv extractCookie 剥离前导 Cookie: 头并精准提取 PHPSESSID');
  }

  completed = true;
  console.log('\n===== 多站样本测试：通过 ' + pass + '，失败 0 =====');
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
