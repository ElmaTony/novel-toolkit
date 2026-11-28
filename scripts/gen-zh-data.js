'use strict';

// 从 OpenCC 原始数据生成 src/engine/zh-convert-data.js（一次性工具，可重复运行）
//
// 用法: node scripts/gen-zh-data.js [opencc数据目录]   (默认 tmp-opencc/)
// 数据源准备（Apache-2.0, https://github.com/BYVoid/OpenCC）, 缺失时先下载到 tmp-opencc/:
//   TSCharacters.txt  CJK_Compatibility_Ideographs.txt  JPShinjitaiCharacters.txt
//   例如: curl -sL -o tmp-opencc/<文件名> "https://cdn.jsdelivr.net/gh/BYVoid/OpenCC@master/data/dictionary/<文件名>"
//   TSCharacters.txt             繁→简 字符（主表; 多候选取第 1 个; 恒等跳过）
//   CJK_Compatibility_Ideographs U+F900 兼容区→标准字（BIG5/GBK 转码残留）
//   JPShinjitaiCharacters.txt    日文新字体→繁体（pixiv 机翻残留; 组合成 日文→简体）
//
// 本脚本只生成确定性单字表 CHARS（不再生成静态 PHRASES 词库）：
//   - 简繁分化歧义字（著/乾/徵/於/瞭/祇/麽/昇/甦/麴/沈/藉/覆）排除出单字表，交由引擎语境层处理
//   - 现代简体合法正字（捱/薹/吒/袷/榘/濛）排除出单字表，严禁单字强转
//   - 变体组合键若属于 GB2312 简体规范字集则跳过（防止日文新字体同形简体误伤）
//   - 对全部字符对做传递闭包链式收敛，消除二次转换链路残留

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC_DIR = process.argv[2] ? path.resolve(process.argv[2]) : path.join(ROOT, 'tmp-opencc');
const OUT = path.join(ROOT, 'src', 'engine', 'zh-convert-data.js');

// 简繁分化歧义字（交由 zh-convert.js 语境层处理，严禁进入纯繁单字表）
const AMBIGUOUS_SOURCES = new Set([
  '著', '乾', '徵', '徴', '於', '瞭', '祇', '麽', '昇', '甦', '麴', '沈', '藉', '覆',
]);

// 现代简体合法规范正字（无论何种模式均严禁单字强转）
const SIMPLIFIED_ORTHODOX = new Set([
  '捱', '薹', '吒', '袷', '榘', '濛',
]);

// 无效日文国字/生僻异体目标排除
const EXCLUDED_TARGETS = new Set([
  '桝', '槙', '碕',
]);

const EXCLUDED_SOURCES = new Set([...AMBIGUOUS_SOURCES, ...SIMPLIFIED_ORTHODOX]);

// OpenCC 未收或需修正目标字的 100% 纯繁/异体单字（注意 儸→罗 覆盖 OpenCC 默认 儸→㑩）
const SUPPLEMENT_CHARS = [
  '妳你', '牠它', '姪侄', '倐倏', '儸罗', '徚悚', '槪概', '汚污',
  '暱昵', '菓果', '鎗枪', '燄焰', '瑯琅', '揹背', '籐藤', '荳豆',
  '隄堤', '拏拿', '斲斫', '蘗檗', '濬浚', '襃褒', '痺痹', '飜翻',
  '晄晃', '郞郎', '萠萌', '甁瓶', '愼慎', '敍叙', '硏研', '睪睾',
  '簷檐', '㩩罗', '隣邻', '隷隶', '擧举', '澁涩', '鄕乡', '鑛矿',
  '鬭斗', '戯戏', '恵惠', '苧苎', '衹只', '麹曲',
];

function parseDict(file) {
  const p = path.join(SRC_DIR, file);
  if (!fs.existsSync(p)) throw new Error('缺少源字典：' + file + '；未修改现有字表');
  const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/);
  const out = [];
  for (const line of lines) {
    if (!line || line.startsWith('#')) continue;
    const tab = line.indexOf('\t');
    if (tab < 0) continue;
    const key = line.slice(0, tab).trim();
    const firstVal = line.slice(tab + 1).trim().split(' ')[0];
    if (!key || !firstVal) continue;
    out.push([key, firstVal]);
  }
  return out;
}

const isSingleBmp = (ch) => ch.length === 1 && ch.codePointAt(0) >= 0x2E80;

// ── GB2312 简体规范字集（6763 字, 16-87 区）──
function gb2312Chars() {
  const dec = new TextDecoder('gbk');
  const set = new Set();
  for (let q = 16; q <= 87; q++) {
    for (let w = 1; w <= 94; w++) {
      const s = dec.decode(Buffer.from([0xA0 + q, 0xA0 + w]));
      if (s && s.length === 1 && s.codePointAt(0) >= 0x4E00) { set.add(s); }
    }
  }
  return set;
}
const GB2312 = gb2312Chars();

// 先校验全部必需源字典存在，缺一则报错退出且不修改现有字表
const rawChars = parseDict('TSCharacters.txt');
const rawCompat = parseDict('CJK_Compatibility_Ideographs.txt');
const rawJp = parseDict('JPShinjitaiCharacters.txt');

const map = new Map();
let skippedIdentity = 0;
let skippedNonBmp = 0;
let skippedExcluded = 0;

// ── 第 1 层: 繁→简 主表 ──
for (const [t, s] of rawChars) {
  if (!isSingleBmp(t) || !isSingleBmp(s)) { skippedNonBmp++; continue; }
  if (t === s) { skippedIdentity++; continue; }
  if (EXCLUDED_SOURCES.has(t) || EXCLUDED_SOURCES.has(t)) { skippedExcluded++; continue; }
  if (EXCLUDED_TARGETS.has(t)) { skippedExcluded++; continue; }
  if (!map.has(t)) map.set(t, s);
}

// ── 补充单字与覆盖项（覆盖 OpenCC 默认 儸→㑩 等）──
for (const pair of SUPPLEMENT_CHARS) {
  const t = pair[0];
  const s = pair[1];
  if (!isSingleBmp(t) || !isSingleBmp(s) || t === s) continue;
  if (EXCLUDED_SOURCES.has(t)) continue;
  map.set(t, s);
}

const viaMap = (ch) => (map.has(ch) ? map.get(ch) : ch);

// ── 第 2 层: 变体字组合（CJK 兼容区 / 日文新字体）──
const VARIANT_SOURCES = [
  ['CJK_Compatibility_Ideographs.txt', rawCompat],
  ['JPShinjitaiCharacters.txt', rawJp],
];
const variantCounts = {};
let variantAdded = 0;
let variantBlockedBySimplified = 0;
for (const [src, entries] of VARIANT_SOURCES) {
  variantCounts[src] = 0;
  for (const [variant, target] of entries) {
    if (!isSingleBmp(variant) || ![...target].every(isSingleBmp)) continue;
    if (variant === target) continue;
    if (EXCLUDED_SOURCES.has(variant) || EXCLUDED_TARGETS.has(variant)) continue;
    if (map.has(variant)) continue;
    // 键是 GB2312 简体规范字 → 跳过（防简体误伤）
    if (GB2312.has(variant)) { variantBlockedBySimplified++; continue; }
    // 组合: 变体 → 标准繁体 → 简体
    const simplified = [...target].map(viaMap).join('');
    if (variant === simplified) continue;
    if (!isSingleBmp(simplified)) continue;
    if (EXCLUDED_TARGETS.has(simplified)) continue;
    map.set(variant, simplified);
    variantCounts[src]++;
    variantAdded++;
  }
}

// ── 传递闭包链式收敛 ──
// 若 k→v 且 v 仍在 map 中（且不在 EXCLUDED_SOURCES 中），继续收敛到最终简体字
for (const [k, initialV] of map) {
  let v = initialV;
  const seen = new Set([k]);
  while (map.has(v) && !EXCLUDED_SOURCES.has(v) && !seen.has(v)) {
    seen.add(v);
    v = map.get(v);
  }
  if (isSingleBmp(v) && k !== v) {
    map.set(k, v);
  } else {
    map.delete(k);
  }
}

const chars = [];
for (const [k, v] of map) {
  if (!isSingleBmp(k) || !isSingleBmp(v) || k === v) continue;
  if (EXCLUDED_SOURCES.has(k)) continue;
  chars.push(k + v);
}

if (chars.length < 3500) throw new Error('源字典异常或不完整（仅 ' + chars.length + ' 条），拒绝覆盖现有字表');

// ── 输出 ──
const lines = [];
lines.push("'use strict';");
lines.push('');
lines.push('// 繁→简 确定性纯繁单字表 —— 由 scripts/gen-zh-data.js 生成, 请勿手工编辑');
lines.push('// 数据源: OpenCC (https://github.com/BYVoid/OpenCC), Apache-2.0');
lines.push('// 生成时间: ' + new Date().toISOString().slice(0, 10));
lines.push('// 字符 ' + chars.length + ' 对 (纯繁主表 + 补充异体 + 变体组合并链式收敛; 歧义分化字由引擎语境层处理)');
lines.push('');
const jsStr = (s) => "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
lines.push('const CHARS = [');
for (let i = 0; i < chars.length; i += 10) {
  lines.push('  ' + chars.slice(i, i + 10).map((p) => jsStr(p)).join(', ') + ',');
}
lines.push('];');
lines.push('');
lines.push('module.exports = { CHARS };');
lines.push('');

fs.writeFileSync(OUT, lines.join('\n'), 'utf8');

console.log('确定性字符对:', chars.length,
  '(主表跳过恒等 ' + skippedIdentity + ', 非BMP ' + skippedNonBmp + ', 排除歧义/正字 ' + skippedExcluded + ')');
console.log('变体组合新增', variantAdded, ':',
  VARIANT_SOURCES.map(([s]) => s.replace('.txt', '') + ' +' + variantCounts[s]).join(' '),
  '| 简体字保护拦截 ' + variantBlockedBySimplified + ' 条');
console.log('写出:', path.relative(ROOT, OUT));
