'use strict';

// cool18 核心流程测试: 注入 fake fetchPage, 离线验证排序/去重/命名/落盘
const fs = require('fs');
const path = require('path');
const { makeTemp } = require('./temp');
const { Cool18Core } = require('../src/engine/cool18/core');

let pass = 0;
let fail = 0;
const ok = (name, cond) => {
  if (cond) { pass++; } else { fail++; console.log('FAIL: ' + name); }
};

const BBS = 'https://www.cool18.com/bbs4/index.php?app=forum&act=threadview&tid=';
const page = (title, body, links) => {
  const linkHtml = links
    .map((l) => '<a href="' + BBS + l.tid + '">' + l.text + '</a>')
    .join('');
  return '<html><h1 class="main-title">' + title + '</h1>' +
    '<div class="content-section" id="content-section"><pre>' + body + linkHtml + '</pre></div></html>';
};

(async () => {
  console.log('== cool18 core（fake fetchPage）');

  // 1) 混合编号: 无编号帖按"父帖位置+链接序号"的分数键排序, 不再堆到末尾
  {
    const tmp = makeTemp('c18-frac-');
    const pages = {
      1: page('【书】(1-2) 作者：x', '　　第一章 内容。', [
        { tid: 2, text: '【书】作者的话' },
        { tid: 3, text: '【书】第二章 终' },
      ]),
      2: page('【书】作者的话', '　　番外说明。', []),
      3: page('【书】第二章 终', '　　第二章内容。', []),
    };
    const core = new Cool18Core({
      outputRoot: tmp,
      fetchPage: async (url) => pages[url.match(/tid=(\d+)/)[1]],
      delayMs: 0,
      log: () => {},
    });
    const r = await core.scrape([BBS + 1], { deep: true });
    ok('分数键: 抓到 3 帖', r.count === 3);
    const sortedChaps = r.files.map((f) => f.match(/^(\d+)/)[1]);
    ok('分数键: 文件按排序位置编号 001-003', sortedChaps.join(',') === '001,002,003');
    ok('分数键: 无 1e9 末尾堆积', r.files.every((f) => !/^999/.test(f)));
    // 合并成品顺序 = 第一章 → 作者的话 → 第二章 终
    const merged = fs.readFileSync(path.join(r.outDir, fs.readdirSync(r.outDir).find((n) => n.startsWith('【书】【1-'))), 'utf8');
    const i1 = merged.indexOf('第一章 内容。');
    const i2 = merged.indexOf('番外说明。');
    const i3 = merged.indexOf('第二章内容。');
    ok('合并: 三段正文齐全', i1 >= 0 && i2 >= 0 && i3 >= 0);
    ok('合并: 顺序正确（话→终 在内容之后）', i2 > i1 && i3 > i1);
  }

  // 2) 同章号去重: 保留正文更长的一份
  {
    const tmp = makeTemp('c18-dup-');
    const pages = {
      10: page('【书2】第四章', '　　短的版本。', [{ tid: 11, text: '【书2】第四章（完）' }]),
      11: page('【书2】第四章（完）', '　　长很多很多很完整的版本，包含全部情节。', []),
    };
    const core = new Cool18Core({
      outputRoot: tmp,
      fetchPage: async (url) => pages[url.match(/tid=(\d+)/)[1]],
      delayMs: 0,
      log: () => {},
    });
    const r = await core.scrape([BBS + 10], { deep: true });
    ok('去重: 同章号转贴只留一份', r.count === 1);
    const f = path.join(r.outDir, r.files[0]);
    const content = fs.readFileSync(f, 'utf8');
    ok('去重: 保留正文更长的一份', content.includes('长很多很多'));
  }

  // 2.5) 分部章: （5上）（5下）同章号不同部 —— 都保留, 按上→下排序（v0.12.0 互删 bug 回归）
  {
    const tmp = makeTemp('c18-part-');
    const pages = {
      30: page('【书3】(1-2) 作者：y', '　　第一章 上部内容，交代背景。', [{ tid: 31, text: '（5下）' }]),
      31: page('（5下）', '　　第五章下部内容，结局。', []),
    };
    // 再造一个 (5上) 帖: 由 31 的链接指过去
    pages[31] = page('（5下）', '　　第五章下部内容，结局。', [{ tid: 32, text: '（5上）' }]);
    pages[32] = page('（5上）', '　　第五章上部内容，开端。', []);
    const core = new Cool18Core({
      outputRoot: tmp,
      fetchPage: async (url) => pages[url.match(/tid=(\d+)/)[1]],
      delayMs: 0,
      log: () => {},
    });
    const r = await core.scrape([BBS + 30], { deep: true });
    ok('分部: （5上）（5下）两帖都保留（不互删）', r.count === 3);
    const mergedName = fs.readdirSync(r.outDir).find((n) => n.startsWith('书3') && n.endsWith('.txt'));
    const merged = fs.readFileSync(path.join(r.outDir, mergedName), 'utf8');
    const iUp = merged.indexOf('第五章上部内容');
    const iDown = merged.indexOf('第五章下部内容');
    ok('分部: 上部在下部之前（部序参与排序）', iUp >= 0 && iDown >= 0 && iUp < iDown);
  }

  // 3) 成品命名: 完结书
  {
    const tmp = makeTemp('c18-name-');
    const pages = {
      20: page('【书名】(1-2完) 作者：测试者', '　　正文。', []),
    };
    const core = new Cool18Core({ outputRoot: tmp, fetchPage: async () => pages[20], delayMs: 0, log: () => {} });
    const r = await core.scrape([BBS + 20], { deep: false });
    ok('命名: 完结书格式', r.files[0] === '001_【书名】(1-2完)_作者：测试者.txt');
  }

  // 4) 跟帖续更树（achildlist）：自动拉取同作者/同书名大体积续更，过滤评论与点赞通知，并支持从子帖反查主帖
  {
    const tmp = makeTemp('c18-childtree-');
    const wrapPage = (title, body, { rootid = 100, uid = '555', author = '作者甲' } = {}) =>
      '<html><h1 class="main-title">' + title + '</h1>' +
      '<span class="sender">送交者: <a href="#">' + author + '</a> 于 2026-12-20 12:00</span>' +
      '<div class="content-section" id="content-section"><pre>' + body + '</pre></div>' +
      '<ul class="post-items thread-list"></ul>' +
      '<input type="hidden" name="rootid" value="' + rootid + '" />' +
      '<script>const threadInfo = {"tid":' + rootid + ',"uid":"' + uid + '"};</script></html>';
    const childData = [
      { tid: '101', uptid: '100', uid: '555', username: '作者甲', size: '9000', subject: '【连载书】（2.1-2.10）作者：甲' },
      { tid: '102', uptid: '100', uid: '666', username: '搬运工', size: '5000', subject: '【连载书】（2.11-2.15）完' },
      { tid: '103', uptid: '100', uid: '777', username: '读者A', size: '0', subject: '读者A 给 作者甲 点“赞”支持3银元奖励！！' },
      { tid: '104', uptid: '100', uid: '888', username: '读者B', size: '120', subject: '写得太好了期待后续' },
      { tid: '105', uptid: '100', uid: '999', username: '读者C', size: '2500', subject: '无关话题的长评论帖' },
    ];
    const requestedUrls = [];
    const mockPages = {
      100: wrapPage('【连载书】（1.1-1.10）作者：甲', '　　第一卷正文。\n贴主:作者甲于2026_12_20 12:05:00编辑'),
      101: wrapPage('【连载书】（2.1-2.10）作者：甲', '　　第二卷上半正文。'),
      102: wrapPage('【连载书】（2.11-2.15）完', '　　第二卷下半完结正文。', { rootid: 100, uid: '666', author: '搬运工' }),
    };
    const core = new Cool18Core({
      outputRoot: tmp,
      fetchPage: async (url) => {
        requestedUrls.push(url);
        if (url.includes('act=achildlist&tid=100')) return JSON.stringify(childData);
        const tm = url.match(/tid=(\d+)/);
        return mockPages[tm[1]];
      },
      delayMs: 0,
      log: () => {},
    });
    const r = await core.scrape([BBS + 100], { deep: true });
    ok('跟帖树: 主帖+2个续更子帖均抓到（共 3 帖）', r.count === 3);
    ok('跟帖树: 仅请求一次 achildlist 接口', requestedUrls.filter((u) => u.includes('achildlist')).length === 1);
    const f1 = fs.readFileSync(path.join(r.outDir, r.files[0]), 'utf8');
    ok('跟帖树: 贴主编辑尾注已被清理', !f1.includes('贴主:作者甲'));
    ok('跟帖树: 1.1-1.10 排在 2.1-2.10 和 2.11-2.15 之前', r.files[0].includes('1.1-1.10') && r.files[1].includes('2.1-2.10') && r.files[2].includes('2.11-2.15'));

    // 从中间子帖 102 出发，自动通过 rootid=100 反查主帖并拉取全树
    const tmp2 = makeTemp('c18-childroot-');
    const core2 = new Cool18Core({
      outputRoot: tmp2,
      fetchPage: async (url) => {
        if (url.includes('act=achildlist&tid=100')) return JSON.stringify(childData);
        const tm = url.match(/tid=(\d+)/);
        return mockPages[tm[1]];
      },
      delayMs: 0,
      log: () => {},
    });
    const r2 = await core2.scrape([BBS + 102], { deep: true });
    ok('跟帖树: 从子帖出发反查主帖仍抓齐 3 帖', r2.count === 3);

    // 从非楼主且标题不含书名的子帖出发反查主帖时，应复用缓存跟帖树按主帖信息重筛出全部楼主续更（不重打 achildlist）
    const tmp3 = makeTemp('c18-child-recheck-');
    let treeHits = 0;
    const childData2 = [
      { tid: '201', uptid: '200', uid: '555', username: '楼主', size: '8000', subject: '第三章 续更' },
      { tid: '202', uptid: '200', uid: '666', username: '热心读者', size: '2000', subject: '番外补充说明' },
    ];
    const pages2 = {
      200: wrapPage('【主帖书名】（1-2）作者：楼主', '　　主帖一二章正文。', { rootid: 200, uid: '555', author: '楼主' }),
      201: wrapPage('第三章 续更', '　　第三章正文。', { rootid: 200, uid: '555', author: '楼主' }),
      202: wrapPage('番外补充说明', '　　热心读者发的无关书名短帖。', { rootid: 200, uid: '666', author: '热心读者' }),
    };
    const core3 = new Cool18Core({
      outputRoot: tmp3,
      fetchPage: async (url) => {
        if (url.includes('act=achildlist&tid=200')) { treeHits++; return JSON.stringify(childData2); }
        const tm = url.match(/tid=(\d+)/);
        return pages2[tm[1]];
      },
      delayMs: 0,
      log: () => {},
    });
    const r3 = await core3.scrape([BBS + 202], { deep: true });
    ok('跟帖树: 从非楼主子帖反查主帖后复用缓存重筛出楼主续更', r3.count === 3 && treeHits === 1);

    // 跟帖树主帖标示大区间但含多条续更链接时，不掩盖中间缺章
    const tmp4 = makeTemp('c18-child-gap-');
    const gapChild = [
      { tid: '301', uptid: '300', uid: '555', username: '楼主', size: '8000', subject: '【缺章书】第2章' },
      { tid: '302', uptid: '300', uid: '555', username: '楼主', size: '8000', subject: '【缺章书】第4章' },
    ];
    const gapPages = {
      300: wrapPage('【缺章书】（1-4）作者：楼主', '　　第一章正文。', { rootid: 300, uid: '555', author: '楼主' }),
      301: wrapPage('【缺章书】第2章', '　　第二章正文。', { rootid: 300, uid: '555', author: '楼主' }),
      302: wrapPage('【缺章书】第4章', '　　第四章正文。', { rootid: 300, uid: '555', author: '楼主' }),
    };
    const core4 = new Cool18Core({
      outputRoot: tmp4,
      fetchPage: async (url) => {
        if (url.includes('act=achildlist&tid=300')) return JSON.stringify(gapChild);
        const tm = url.match(/tid=(\d+)/);
        return gapPages[tm[1]];
      },
      delayMs: 0,
      log: () => {},
    });
    const r4 = await core4.scrape([BBS + 300], { deep: true });
    ok('跟帖树: 主帖总区间不掩盖跟帖续更缺章（缺第 3 章）', r4.missing.join('|').includes('3'));

    // 实测样式多章主帖（标题 56-95章，正文实含 第56~61章）+ 跟帖 62-66/67-71/72-95 → 0 误报缺章
    const tmp5 = makeTemp('c18-child-multibody-');
    const mbChild = [
      { tid: '401', uptid: '400', uid: '555', username: '楼主', size: '12000', subject: '【测试长篇】62-66' },
      { tid: '402', uptid: '400', uid: '555', username: '楼主', size: '12000', subject: '【测试长篇】67-71' },
      { tid: '403', uptid: '400', uid: '555', username: '楼主', size: '12000', subject: '【测试长篇】72-95' },
    ];
    const mbBody = [56, 57, 58, 59, 60, 61].map((n) => '第' + n + '章 标题' + n + '\n　　正文内容。').join('\n\n');
    const mbPages = {
      400: wrapPage('【测试长篇】56-95章 作者：甲', mbBody, { rootid: 400, uid: '555', author: '楼主' }),
      401: wrapPage('【测试长篇】62-66', '　　62-66正文。', { rootid: 400, uid: '555', author: '楼主' }),
      402: wrapPage('【测试长篇】67-71', '　　67-71正文。', { rootid: 400, uid: '555', author: '楼主' }),
      403: wrapPage('【测试长篇】72-95', '　　72-95正文。', { rootid: 400, uid: '555', author: '楼主' }),
    };
    const core5 = new Cool18Core({
      outputRoot: tmp5,
      fetchPage: async (url) => {
        if (url.includes('act=achildlist&tid=400')) return JSON.stringify(mbChild);
        const tm = url.match(/tid=(\d+)/);
        return mbPages[tm[1]];
      },
      delayMs: 0,
      log: () => {},
    });
    const r5 = await core5.scrape([BBS + 400], { deep: true });
    ok('跟帖树: 多章主帖正文含 56-61 章配 62-95 跟帖不误报缺章', r5.count === 4 && r5.missing.length === 0);

    // 跨板块帖内链接跟随（bbs4 -> bbs6）
    const tmp6 = makeTemp('c18-crossboard-');
    const fetchedCross = [];
    const core6 = new Cool18Core({
      outputRoot: tmp6,
      fetchPage: async (url) => {
        fetchedCross.push(url);
        if (url.includes('/bbs4/') && url.includes('tid=500')) {
          return '<html><h1 class="main-title">【跨板书】第1章</h1><div id="content-section"><pre>　　第一章。<a href="https://www.cool18.com/bbs6/index.php?app=forum&act=threadview&tid=600">第2章</a></pre></div></html>';
        }
        return '<html><h1 class="main-title">【跨板书】第2章</h1><div id="content-section"><pre>　　第二章跨板正文。</pre></div></html>';
      },
      delayMs: 0,
      log: () => {},
    });
    const r6 = await core6.scrape([BBS + 500], { deep: true });
    ok('跨板块: bbs4 帖内链向 bbs6 可跟随抓取且保留板块路径', r6.count === 2 && fetchedCross.some((u) => u.includes('/bbs6/') && u.includes('tid=600')));
  }
})().then(() => {
  console.log('\n===== cool18 core：通过 ' + pass + '，失败 ' + fail + ' =====');
  if (fail) { process.exit(1); }
}).catch((e) => {
  console.log('测试异常: ' + (e && e.stack || e));
  process.exit(1);
});
