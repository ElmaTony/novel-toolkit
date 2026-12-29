'use strict';

// 多站多样本端到端抓取与校排测试套件（纯离线 fixtures + 模拟网络层）
// 覆盖 cool18 与 Pixiv 各类真实站点形态：抓取 → 合并 → 空白/短行/引号扫描 → 章节识别与缺章检查 → 繁简转换

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { EventEmitter } = require('events');
const { makeTemp } = require('./temp');

const c18Parse = require('../src/engine/cool18/parse');
const { Cool18Core, buildMergedName } = require('../src/engine/cool18/core');
const { PixivCore } = require('../src/engine/pixiv/index');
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
  }

  completed = true;
  console.log('\n===== 多站样本测试：通过 ' + pass + '，失败 0 =====');
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
