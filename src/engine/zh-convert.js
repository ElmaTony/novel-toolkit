'use strict';

// 繁→简 转换引擎（v4: 确定性纯繁字形表 + Intl.Segmenter 分词与句法语境判定）
//
// 设计原则:
//   1. 彻底移除静态词库硬匹配（不再因“一坏/打坏/拉坏/捏坏/沈思远/茵藉”等造成误伤）
//   2. 严格区分「纯繁字形」与「简繁共用分化字」:
//      - CHARS 仅包含确定性纯繁/异体/CJK兼容区/日文新字体映射
//      - 著/乾/瞭/祇/徵/於/藉/覆/沈/麽/甦/昇/麴 等 13 个分化字移出单字表，由语境层精准判定
//   3. 支持双档位:
//      - smart  (语境智能): 纯繁字形 + 全文/行级基调感知 + 分词与句法槽位判定（默认）
//      - strict (严格纯繁): 仅转换确定性纯繁字形，简繁共用分化字一律保留
//
// API:
//   MODES                                 → { SMART: 'smart', STRICT: 'strict' }
//   t2s(text, options?)                   → string
//   t2sDetail(text, options?)             → { output, changes }
//   convertLines(lines, options?)         → { lines, summary }
//   createChangeSummary()                 → 汇总器 { totalChanges, strictChanges, contextualChanges, changedLines, real, protected, protectedTotal }

const { CHARS } = require('./zh-convert-data');

const MODES = Object.freeze({
  SMART: 'smart',
  STRICT: 'strict',
});

// ── 第 1 阶段: 确定性纯繁字形表 ──
const T2S = new Map();
for (const pair of CHARS) {
  if (typeof pair !== 'string' || pair.length !== 2) {
    throw new Error('zh-convert 字对长度错误: ' + JSON.stringify(pair));
  }
  const t = pair[0];
  const s = pair[1];
  if (t === s || t.codePointAt(0) < 0x2E80 || s.codePointAt(0) < 0x2E80) {
    continue;
  }
  T2S.set(t, s);
}

const PAIRS = [...CHARS];

// ── 分词器（Node / Electron 原生 ICU Intl.Segmenter，零外部依赖）──
const SEGMENTER = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('zh', { granularity: 'word' })
  : null;

// ── 简繁共用分化字集合 ──
const AMBIGUOUS_SET = new Set(['著', '乾', '瞭', '祇', '徵', '於', '藉', '覆', '沈', '麽', '甦', '昇', '麴']);
const RAW_AMBIGUOUS_SET = new Set([...AMBIGUOUS_SET, '\uF972', '\uFA5F', '\uFAB7', '徴']);
const AMBIGUOUS_TRIGGER_RE = /[著乾瞭祇徵徴於藉覆沈麽甦昇麴鍊錬畫畵哩]|甚[麼麽]|彷彿|傢俱/;

// ── 全文/单行繁简基调感知 ──
const SIMP_ONLY_SET = new Set([
  ...'体国学说这发对没会过还们个时间长开关见无爱东车马门书动进着么为现经头实样种点话气给几问让觉听师从来欢',
]);
const TRAD_HINT_RE = /(?:甚麼|甚麽|瞭解|明瞭|瞭如指掌|瞭若指掌|回覆|答覆|反覆|重覆|憑藉|藉口|藉由|藉助|祇是|祇有|祇能)/g;

function countContextSignals(text) {
  let tradCount = 0;
  let simpCount = 0;
  if (!text) return { tradCount, simpCount };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (T2S.has(ch)) tradCount++;
    else if (SIMP_ONLY_SET.has(ch)) simpCount++;
  }
  const hints = text.match(TRAD_HINT_RE);
  if (hints) tradCount += hints.length;
  return { tradCount, simpCount };
}

function analyzeLinesContext(lines) {
  let tradCount = 0;
  let simpCount = 0;
  for (const line of lines) {
    const c = countContextSignals(line);
    tradCount += c.tradCount;
    simpCount += c.simpCount;
  }
  return { tradCount, simpCount };
}

function computeTone(lineText, docCtx) {
  const { tradCount: lineTrad, simpCount: lineSimp } = countContextSignals(lineText);
  const isPureSimplified =
    (!!docCtx && docCtx.tradCount === 0 && docCtx.simpCount >= 2) ||
    (lineTrad === 0 && lineSimp >= 2 && (!docCtx || docCtx.tradCount < docCtx.simpCount * 0.05));
  const hasStrongTrad =
    lineTrad > 0 ||
    (!!docCtx && docCtx.tradCount > 0 && docCtx.tradCount >= docCtx.simpCount * 0.2) ||
    (lineSimp === 0 && (!docCtx || docCtx.simpCount === 0 || docCtx.tradCount > 0));
  return { isPureSimplified, hasStrongTrad, lineTrad, lineSimp };
}

// ── 工具集与高频槽位字符表 ──
const CJK_RE = /[\u3400-\u9FFF]/;
const isCjk = (ch) => !!ch && CJK_RE.test(ch);

function buildTokenMap(text) {
  const tokenAt = new Array(text.length);
  if (!SEGMENTER) {
    for (let i = 0; i < text.length; i++) tokenAt[i] = { text: text[i], start: i, end: i + 1 };
    return tokenAt;
  }
  for (const seg of SEGMENTER.segment(text)) {
    const entry = { text: seg.segment, start: seg.index, end: seg.index + seg.segment.length };
    for (let k = entry.start; k < entry.end; k++) {
      tokenAt[k] = entry;
    }
  }
  return tokenAt;
}

// ② 瞭
const LIAO_AFTER_MING_OK = new Set([...'的了著地吗呢吧啊呀于在，。！？；：、”’」）…⋯!? ']);

// ③ 祇
const QI_DEITY_PREV = new Set([...'神地山川水天灵古诸众百群仙魔妖鬼星龙皇社祭上下']);
const QI_PROPER_NEXT = new Set([...'园树林桓']);
const QI_ADV_NEXT = new Set([...'是有能可好得要须求愿怕怪恨见闻觉知管顾道说剩留存限凭因为当消争图占差欠缺算用看听想望等够让不']);

// ④ 藉
const JIE_KEEP_PREV = new Set([...'慰狼枕蕴酝凌茵顾蹂藉']);
const JIE_TO_JIE_NEXT = new Set([...'口助由以此机故词端手重力势风光明名题这那其']);

// ⑤ 覆
const FU_PHRASES = new Set([
  '回覆', '答覆', '反覆', '重覆', '批覆', '函覆', '电覆',
  '示覆', '核覆', '申覆', '禀覆', '见覆', '拜覆', '钧覆',
]);

// ⑥ 甦 / 昇 / 麴
const SHENG_NEXT = new Set([...'华降迁级温空天腾平起']);
const SHENG_VERB_PREV = new Set([...'上提攀晋飞回']);
const SHENG_PREV_BOUNDED = new Set([...'东高直冉']);
const SHENG_AFTER_PREV_OK = new Set([...'的了着著过地得吗呢吧啊呀么，。！？；：、”’」）…⋯!? ']);
const QU_PREV = new Set([...'酒红神大小麦米']);
const QU_NEXT = new Set([...'霉蘖酒']);

// ⑦ 徵
const ZHI_MUSIC_PREV = new Set([...'角变流宫商']);
const ZHI_MUSIC_NEXT = new Set([...'羽音调弦声']);
const ZHENG_PREV = new Set([...'特象表病症预瑞吉凶奇明旁足信无有应出远亲课捐免开追强']);
const ZHENG_NEXT = new Set([...'兆象候兵募召收用集聘求询讨伐战税粮发调选引信婚友稿得服']);

// ⑧ 乾
const QIAN_NEXT = new Set([...'坤隆嘉道元阳天罡卦象爻宅造旦州县陵帝皇王后妃朝国宗门派教宫殿清盛世闼连']);
const QIAN_PREV_CHECK = new Set([...'大康北南后']);
const GAN_NEXT = new Set([...'净燥涸旱裂渴涩瘪扁巴枯脆杯粮果货菜肉鱼贝丝片粉面冰尸柴草花叶洗呕咳笑哭嚎瞪急着等坐看站靠吃拿领股红白酪爹娘妈爸亲瘦爽躁饭湿拌煸煎烧炒锅电癣物硬掉布性泥土沙砂枝皮痕斑']);
const GAN_ZHU_PREFIX = ['乾著急', '乾著眼', '乾著等'];
const GAN_PREFIX_KIN = ['乾儿子', '乾女儿', '乾妹妹', '乾姐姐', '乾哥哥', '乾弟弟', '乾断食', '乾地上', '乾地面', '乾衣服', '乾毛巾', '乾衣机', '乾衣区', '乾衣房', '乾衣间', '乾衣物', '乾衣休息', '乾披肩', '乾外套'];
const GAN_PREV_FOOD = new Set([...'饼肉豆鱼果菜笋梅虾茶木']);
const GAN_PREV2_FOOD = new Set(['豆腐', '葡萄', '萝卜', '红薯', '地瓜', '芒果', '桂圆', '龙眼', '荔枝', '香菇', '蘑菇', '番薯', '山芋', '紫薯']);
const GAN_FOUR_WORDS = new Set(['外强中乾', '乳臭未乾', '口乾舌燥', '唇乾口燥', '精血枯乾', '天乾物燥', '外乾内湿', '一乾二净', '唇焦舌乾', '口焦舌乾', '油尽灯乾', '泪尽血乾', '乾乾净净', '乾乾脆脆', '乾乾巴巴', '乾乾瘪瘪', '乾乾涩涩']);
const GAN_VERB_PREV = new Set([...'喝吃吸擦拭抹拧晒晾烤烘吹沥抽榨哭流烧煮熬风阴冻弄搞耗甩脱舔蹭揩涮焙炙']);
const GAN_STRONG_VERB_PREV = new Set([...'榨抽吸擦拭抹拧晒晾烤烘吹沥烧煮熬风阴冻舔蹭揩涮焙炙']);
const GAN_VERB_NEXT = new Set([...'了掉净透完光干着著过的得地机之后，。！？；：、”’」）…⋯!? 眼泪水汗酒茶血衣服头发身体']);
const GAN_DEGREE_PREV = new Set([...'很太挺真好极蛮略稍颇微超']);
const GAN_DRINK_AFTER_LE = new Set([...'这那一几半两满杯碗瓶壶口掉净光吧']);
const GAN_STATE_PREV2 = new Set(['还没', '已经', '尚未', '不曾', '快要', '快点', '早点', '就能', '都能', '才能', '不能', '有些', '有点', '略微', '稍微', '过于', '非常', '十分', '特别', '极其', '相当', '依然', '仍然', '早已', '早就']);
const GAN_STATE_PREV1 = new Set([...'没未不半全变发快难易口舌唇嗓服衣泪汗血水墨漆泥土地路鞋袜被巾布纸皮脸手喉咙井河池塘泉']);
const GAN_STATE_NEXT = new Set([...'了透呢吗吧啊的，。！？；：、”’」）…⋯!? ']);

// ⑨ 於
const YU_KEEP_NEXT = new Set([...'菟乎戏邑陵潜']);
const YU_STRONG_PREP_PREV = new Set([...'对关至属由源始终处基鉴趋归沉陷囚蒙']);
const YU_STRONG_TITLE_RE = /^(?:氏|先生|小姐|夫人|大人|公子|姑娘|掌柜|大夫|教授|博士|院长|局长|主任|将军|尚书|侍郎)/;
const YU_SINGLE_HONORIFIC_RE = /^[公家府老总师兄姐叔伯姨爷奶]/;
const YU_NOT_HONORIFIC_WORD_RE = /^(?:公会|公司|公主|公园|公开|公共|公平|公正|公告|公布|公众|公民|公室|公务|公爵|公认|公里|公斤|公分|公式|公理|公然|公认|公私|家庭|家族|家人|家乡|家具|家园|家主|家务|家伙|家长|家中|家门|府上|府中|府内|府邸|老师|老人|老板|老实|老家|老头|老婆|老爷|老鼠|老虎|老大|老早|老是|老旧|老去|老年|总部|总结|总裁|总理|总是|总计|总体|总算|总之|总管|师父|师傅|师兄|师姐|师弟|师妹|师徒|师门|师尊|师长|兄弟|姐妹|叔叔|伯父|阿姨|爷爷|奶奶)/;
const YU_PREP_PREV = new Set([
  ...'在对关属由至处出源始终等大小高低多少优劣异便利善擅勇敢乐急忙困死生立位基鉴忠耻苦止流归趋合适见闻载溶亡败重轻强弱先后早晚长短难易安甘免溺偏勤疏习限严志专惯羞懒怯公诸著称了然留存居坐座行止发源受制取决求助无济莫过不亚无异有别投身置身致力献身立足着眼归功归咎受惠臣服屈服服务隶属受聘就读毕业受命出生来自周游流连沉迷沉浸正嵌失睡卧贴漫用较胜落藏隐浮挂印刻记露映照洒注渗涌踏登抵达临逊惧畏愧悔迷醉痴耽熟通晓遭逢值仅独尤只将请须应可宜勿特曾已亦并乃遂复又再均皆俱悉似囚陷堕埋葬封锁缚绑蒙当惊近同表布刊起建创卒耿溢迫碍惑喜怒哀悲沦坠绘写录现显传定设订约施泊停驻栖寓委',
]);
const YU_PREP_PREV2 = new Set([
  '集中', '专注', '覆盖', '笼罩', '弥漫', '遍布', '散布', '散落', '凝聚', '汇聚', '聚集',
  '漂浮', '悬浮', '穿梭', '徘徊', '游荡', '矗立', '屹立', '伫立', '盘踞', '盘旋', '依附',
  '寄托', '扎根', '深埋', '隐藏', '潜伏', '纠缠', '执着', '执迷', '沉溺', '耽溺', '流露',
  '热衷', '陶醉', '醉心', '置身', '投身', '立足', '致力', '献身', '归功', '归咎', '受惠',
  '受制', '取决', '求助', '臣服', '屈服', '隶属', '受聘', '就读', '毕业', '周游', '流连',
  '阻绝', '隔绝', '断绝', '绝迹',
]);
const YU_PREP_NEXT = new Set([
  ...'此斯今心事理法情公私人己我你他她它世无乱万百千各某何其那这年月日春秋冬夏京江海山天下中内前',
]);
const YU_FIXED_AFTER_RE = /^(?:死地|绝境|险境|不顾|度外|脑后|无形|未然|怀|衷|一体|一身|一堂|一隅|一炉)/;
const YU_CLAUSE_START_PREV = new Set([...'，、；：（）()「」『』“”《》—–… ']);
const YU_CLAUSE_PLACE_TIME_RE = /^(?:本|该|昨|明|次|翌|当|同|内|外|上|下|左|右|东|西|南|北|剑|刀|墙|地|天|空|城|镇|村|殿|堂|室|房|厅|门|窗|街|路|桥|广|院|阁|楼|台|亭|塔|林|谷|峰|崖|洞|池|湖|河|溪|岸|岛|港|驿|馆|店|市|营|军|阵|朝|宫|凯旋|月底|年底|日暮|黎明|黄昏|深夜|清晨|午后|傍晚)/;
const YU_SHI_COMMON = new Set([...'无界上人间代道俗']);

// ⑩ 著
const ZHU_KEEP_PREV = new Set([...'名原专编译论遗拙巨新近旧显昭卓土久素夙超']);
const ZHE_LUN_VERB_PREV2 = new Set(['讨论', '议论', '争论', '谈论', '评论', '辩论', '商论', '叙论', '细论', '申论']);
const ZHE_HE_VERB_PREV2 = new Set(['迎合', '配合', '结合', '吻合', '贴合', '闭合', '复合', '撮合', '附合', '融合', '契合', '聚合', '组合', '混合', '咬合', '缝合', '愈合', '弥合', '拼合', '汇合', '综合', '整合', '重合', '符合', '适合', '切合', '凑合', '拢合', '开合', '绞合', '捏合', '揉合', '联合']);
const ZHE_DA_NEXT = new Set([...'胆肚嗓眼步手嘴舌口']);
const ZHE_ZHI_NEXT = new Set([...'刀剑枪戟笔鞭扇杖弓盾手杯盏棋子']);
const ZHU_AFTER_NEXT = new Set([...'作述者名称录书文史言说论定']);
const ACTION_VERBS_BEFORE_ZHU = new Set([
  ...'看读拿抱捧翻握举带背夹指盯写抄听念托提拎摸撕藏留放摆塞垫枕压盖披穿戴骑坐站躺走跑跳笑哭喊叫骂问道想望盼等找寻追赶拉扯推拽搂亲吻吃喝咬吞含吐吹吸点烧照映闪露怀持活死睡醒开亮暗关锁敞掩忙急闲守护陪伴跟顺沿朝向对为因凭借趁连随挨靠贴顶冒迎跪趴蹲歪斜侧仰低垂闭睁眯瞪瞥瞄瞧瞅红白青黑冷热痛酸麻痒空满硬软松紧慢快稳悬飘浮游飞流淌滴落摇晃摆动静默忍憋瞒哄骗逼催拦挡记挂牵领引扶搀撑支试学帮接息吟咽闹视认察观测审验辨判说讲谈聊唱诉抵按扣抓捏抚敲碰触捂端扛挽揽拥倚伏伸探递甩挥踩踢踏揉搓拍划擦',
]);
const ZHE_RIGHT_CLOSER = new Set([...'）)]】》']);
const ZHE_SPOKEN_VERB_BEFORE = new Set([...'用犯管说合数够摸睡找猜碰见买借点烧冻凉吓累饿憋']);
const ZHE_ZHUO_WORDS = new Set([
  '著急', '著手', '著落', '著迷', '著魔', '著想', '著重', '著眼',
  '著实', '著凉', '著火', '著陆', '著色', '著墨', '著笔', '著装',
  '衣著', '穿著', '附著', '沉著', '胶著',
]);
const ZHE_OBJ_NEXT = new Set([...'我你他她它这那哪了呢吧吗啊呀的得地起下出进回开来去过']);

// ⑪ 沈
const SHEN_FIXED_WORDS = [
  '破釜沈舟', '折戟沈沙', '折戟沈河', '死气沈沈', '黑沈沈', '暗沈沈',
  '阴沈沈', '阴阴沈沈', '乌沈沈', '墨沈沈', '昏沈沈', '沈甸甸',
  '沈不住气', '沈住气', '沈得住气', '意志消沈', '石沈大海', '沈鱼落雁',
  '落雁沈鱼', '载浮载沈', '载沈载浮', '雁杳鱼沈', '鱼沈雁杳',
];
const SHEN_TAIL_PREV = new Set([...'深低昏阴消浮下击']);
const SHEN_NAME_CALL_PREV2 = new Set([...'与和同对向叫喊找见姓']);
const SHEN_TAIL_NEXT_OK = new Set([...'的了着著过地得吗呢吧啊不下来去入起透度感，。！？；：、”’」）…⋯!? ']);
const SHEN_AFTER_WORD_OK = new Set([
  ...'的了着著过地得吗呢吧啊呀么不下来去出入起开住到在从于於向往把被让给和与及或而但却又也还都只就才正已曾很太更最再良片许半一多之里中寡无万整深透彻，。！？；：、”’」）…⋯!? ',
]);
const SHEN_FIXED_3 = ['沈没成本', '沈积岩', '沈砂池', '沈淀物', '沈淀剂', '沈滞性'];
const SHEN_HEAD_STRICT_TRAD = new Set([...'闷沦淀积滞郁疴']);
const SHEN_HEAD_CERTAIN_NEXT = new Set([...'溺湎痼痛浸寂吟没船降陷落浊']);
const SHEN_TITLE_FOLLOW_RE = /^(?:小姐|公子|先生|大人|姑娘|夫人|师兄|师姐|师父|长老|将军)/;
const SHEN_PERSON_ACTION_AFTER = new Set([...'说道笑看望问点头转身皱眉']);
const SHEN_HEAD_AMBIG_NEXT = new Set([...'默思静重醉']);
const SHEN_STATE_AFTER_RE = /^(?:[着著]|不语|寡言|不醒|下来|片刻|良久|许久|半晌|已久|多时|一阵|一会儿|之中|了(?:很|许|良|半|一|片|下|几|多|好))/;
const SHEN_STATE_BEFORE_RE = /(?:陷入|保持|打破|(?:抱|怀|带|顶|忍|透|泛|藏)[着著]|露出|浮现|感到|觉得|充满|一片|一阵|一番|几分|十分|非常|极为|颇为|格外|有些|略显|显得|变得|愈发|越发|渐渐|久久|长久|短暂|面色|神色|脸色|心情|心头|气氛|空气|声音|嗓音|语气|语调|脚步|眼皮|脑袋|呼吸|胸口|房间里|屋里|室内|低头|闭目|而|却|且|更|愈|越|又|仍|亦|颇|甚|极|微|略|稍)[了的地]*$/;

// ⑫ 鍊 / 畫 一繁多简与高频异形分流
const LIAN_CHAIN_PREV = new Set([...'项锁铁拉手脚金银铜钢珠颈腕腰表怀狗锚铰掉上脱断栓拴绑捆宝魔魂灵胸细粗长短星应物业块态据因利价外内超']);
const LIAN_CHAIN_NEXT = new Set([...'条子坠环扣锁锤球衣甲索桥车接断崩碎缠绕缚']);
const HUA_PLAN_PREV = new Set([...'计筹企规策']);
const HUA_DRAW_NEXT = new Set([...'面家作廊师卷像册页展板笔风皮舫栋梁眉饼符']);

// ── 12 类分化字判定 ──
function decideAmbiguous(ch, i, s1, raw, tone, getTokenAt) {
  const n = s1.length;
  const prev = i > 0 ? s1[i - 1] : '';
  const next = i + 1 < n ? s1[i + 1] : '';
  const resolveTokenAt = () => (typeof getTokenAt === 'function' ? getTokenAt() : getTokenAt);

  switch (ch) {
    case '麽': {
      if (prev && '什甚怎那这多干要'.includes(prev)) return '么';
      return '麽';
    }
    case '瞭': {
      if (next === '解' || next === '然') return '了';
      if (s1.startsWith('瞭如指掌', i) || s1.startsWith('瞭若指掌', i)) return '了';
      if (next === '如' && s1[i + 2] === '指') return '了';
      if (prev === '明' && (i + 1 === n || LIAO_AFTER_MING_OK.has(next))) return '了';
      return '瞭';
    }
    case '祇': {
      if (QI_DEITY_PREV.has(prev)) return '祇';
      if (i >= 2 && s1.slice(i - 2, i + 1) === '阿僧祇') return '祇';
      if (QI_PROPER_NEXT.has(next)) return '祇';
      if (QI_ADV_NEXT.has(next)) return '只';
      return '祇';
    }
    case '藉': {
      if (JIE_KEEP_PREV.has(prev) || next === '藉') return '藉';
      if (prev === '凭' || JIE_TO_JIE_NEXT.has(next) || raw[i + 1] === '著' || s1[i + 1] === '着') return '借';
      return '藉';
    }
    case '覆': {
      if (tone.isPureSimplified) return '覆';
      if (
        (i >= 2 && i + 2 <= n && s1.slice(i - 2, i + 2) === '反反覆覆') ||
        (i >= 3 && s1.slice(i - 3, i + 1) === '反反覆覆')
      ) {
        return '复';
      }
      const pair = prev + '覆';
      if (FU_PHRASES.has(pair)) {
        const tok = resolveTokenAt()[i];
        if (!tok || tok.text.length <= 2 || tok.text.includes(pair)) return '复';
      }
      return '覆';
    }
    case '甦': {
      if (prev === '复' || next === '醒' || next === '生') return '苏';
      return '甦';
    }
    case '昇': {
      if (tone.isPureSimplified) return '昇';
      if (SHENG_NEXT.has(next)) return '升';
      if (SHENG_VERB_PREV.has(prev)) return '升';
      if (SHENG_PREV_BOUNDED.has(prev) && (i + 1 === n || SHENG_AFTER_PREV_OK.has(next))) return '升';
      return '昇';
    }
    case '麴': {
      if (QU_PREV.has(prev) || QU_NEXT.has(next)) return '曲';
      return '麴';
    }
    case '徵': {
      if (i >= 3 && i + 2 <= n && s1.slice(i - 3, i + 2) === '宫商角徵羽') return '徵';
      if (ZHI_MUSIC_PREV.has(prev) || ZHI_MUSIC_NEXT.has(next)) return '徵';
      if (prev === '魏' || prev === '文') return '徵';
      if (ZHENG_PREV.has(prev)) return '征';
      if (ZHENG_NEXT.has(next)) {
        // “徵发”既可是“征发”，也可能是人名“谢徵+发现”：若 next === '发' 且后接 '现/生/展/起/言' 视为人名后接动词
        if (next === '发' && s1[i + 2] && '现生展起言'.includes(s1[i + 2])) return '徵';
        return '征';
      }
      return '徵';
    }
    case '乾': {
      const s4 = s1.slice(i, i + 4);
      const s4b = i >= 1 ? s1.slice(i - 1, i + 3) : '';
      if (
        s4 === '乾乾净净' || s4 === '乾乾脆脆' || s4 === '乾乾巴巴' || s4 === '乾乾瘪瘪' || s4 === '乾乾涩涩' ||
        s4b === '乾乾净净' || s4b === '乾乾脆脆' || s4b === '乾乾巴巴' || s4b === '乾乾瘪瘪' || s4b === '乾乾涩涩' ||
        s1.startsWith('乾乾的', i) || (i >= 1 && s1.startsWith('乾乾的', i - 1))
      ) {
        return '干';
      }
      if (
        (i >= 2 && s1.slice(i - 2, i + 2) === '终日乾乾') ||
        (i >= 3 && s1.slice(i - 3, i + 1) === '终日乾乾') ||
        (i >= 1 && s1.startsWith('朝乾夕惕', i - 1)) ||
        s1.startsWith('乾乾翼翼', i) ||
        (i >= 1 && s1.startsWith('乾乾翼翼', i - 1))
      ) {
        return '乾';
      }
      if (QIAN_NEXT.has(next)) {
        const isAfterNotEmpress = next === '后' && (raw[i + 1] === '後' || GAN_VERB_PREV.has(prev) || GAN_STATE_PREV1.has(prev));
        if (!isAfterNotEmpress) return '乾';
      }
      if (QIAN_PREV_CHECK.has(prev) && !GAN_NEXT.has(next)) return '乾';
      for (const kw of GAN_ZHU_PREFIX) {
        if (s1.startsWith(kw, i)) return '干';
      }
      if (next === '著' && !QIAN_PREV_CHECK.has(prev) && !ZHU_AFTER_NEXT.has(s1[i + 2] || '')) return '干';
      if (prev === '又' && next === '又') return '干';
      if (GAN_NEXT.has(next)) return '干';
      if ((next === '冷' || next === '热' || next === '闷') && !QIAN_PREV_CHECK.has(prev)) return '干';
      if (next === '呕' || next === '瞪' || (next === '瘪' && prev === '乾')) return '干';
      for (const kw of GAN_PREFIX_KIN) {
        if (s1.startsWith(kw, i)) return '干';
      }
      if (GAN_PREV_FOOD.has(prev)) return '干';
      if (i >= 2 && GAN_PREV2_FOOD.has(s1.slice(i - 2, i))) return '干';
      if ((prev === '不' || prev === '相' || prev === '无' || prev === '何') && next === '系') return '干';
      if (i >= 2 && s1.slice(i - 2, i) === '不相') return '干';
      for (let off = 0; off < 4; off++) {
        const start = i - off;
        if (start >= 0 && start + 4 <= n && GAN_FOUR_WORDS.has(s1.slice(start, start + 4))) {
          return '干';
        }
      }
      if (!tone.isPureSimplified) {
        if (GAN_VERB_PREV.has(prev) && (i + 1 === n || GAN_VERB_NEXT.has(next))) return '干';
        if (tone.hasStrongTrad && GAN_STRONG_VERB_PREV.has(prev)) return '干';
        if (tone.hasStrongTrad && !QIAN_PREV_CHECK.has(prev) && ((next === '得' && !'到以罪势'.includes(s1[i + 2] || '')) || (next === '而' && i + 2 < n && isCjk(s1[i + 2])))) return '干';
        if (next === '了' && !QIAN_PREV_CHECK.has(prev) && (
          GAN_DRINK_AFTER_LE.has(s1[i + 2] || '') ||
          (tone.hasStrongTrad && (!prev || !isCjk(prev) || '又都全快刚就'.includes(prev)) && (i + 2 >= n || '，。！？；：、”’」）…⋯!? '.includes(s1[i + 2])))
        )) return '干';
        const prev2 = i >= 2 ? s1.slice(i - 2, i) : '';
        if ((GAN_STATE_PREV2.has(prev2) || GAN_STATE_PREV1.has(prev) || (tone.hasStrongTrad && GAN_DEGREE_PREV.has(prev))) && (i + 1 === n || GAN_STATE_NEXT.has(next))) {
          return '干';
        }
      }
      return '乾';
    }
    case '於': {
      if (tone.isPureSimplified) return '於';
      if (i >= 1 && s1.slice(i - 1, i + 2) === '樊於期') return '於';
      if (YU_KEEP_NEXT.has(next) || prev === '姓') return '於';
      const afterYu = s1.slice(i + 1);
      if (!YU_STRONG_PREP_PREV.has(prev)) {
        if (YU_STRONG_TITLE_RE.test(afterYu)) return '於';
        if (YU_SINGLE_HONORIFIC_RE.test(afterYu) && !YU_PREP_PREV.has(prev) && !YU_NOT_HONORIFIC_WORD_RE.test(afterYu) && !(afterYu.startsWith('公') && (s1[i + 2] === '於' || s1[i + 2] === '于'))) {
          return '於';
        }
      }
      if (tone.hasStrongTrad) {
        if (next === '是') return '于';
        if (YU_FIXED_AFTER_RE.test(afterYu)) return '于';
        if (YU_PREP_PREV.has(prev) || (i >= 2 && YU_PREP_PREV2.has(s1.slice(i - 2, i)))) return '于';
        if ((!prev || YU_CLAUSE_START_PREV.has(prev)) && YU_CLAUSE_PLACE_TIME_RE.test(afterYu)) return '于';
        if (YU_PREP_NEXT.has(next)) {
          if (next === '世') {
            const after = s1[i + 2];
            if (after && isCjk(after) && !YU_SHI_COMMON.has(after)) return '於';
          }
          return '于';
        }
      }
      return '於';
    }
    case '著': {
      // 1. 保留槽优先
      if (ZHU_KEEP_PREV.has(prev) && !(prev === '论' && i >= 2 && ZHE_LUN_VERB_PREV2.has(s1.slice(i - 2, i)))) return '著';
      if (prev === '合' && !(i >= 2 && ZHE_HE_VERB_PREV2.has(s1.slice(i - 2, i)))) return '著';
      if (prev === '大') {
        if (ZHE_DA_NEXT.has(next)) return '着';
        return '著';
      }
      if (prev === '执') {
        if (ZHE_ZHI_NEXT.has(next)) return '着';
        if (s1[i + 1] === '长' && ZHE_ZHI_NEXT.has(s1[i + 2])) return '着';
        return '著';
      }
      if ((next === '《' || next === '〈') && (!prev || !'看读翻写抄念捧拿抱指盯见听放摆藏带夹留托提举背握掀借买揣捂压踩枕靠贴摸攥拎塞垫递抢夺收扔丢对望瞧照按跟顺沿凭护守撕烧'.includes(prev))) return '著';
      if (ZHU_AFTER_NEXT.has(next) && !ACTION_VERBS_BEFORE_ZHU.has(prev)) {
        const isActionZuo =
          next === '作' &&
          s1[i + 2] &&
          '战答画诗证弊乱怪祟废罢死恶孽秀揖陪梗用为'.includes(s1[i + 2]) &&
          (!prev || !'本一部篇卷其所之的各'.includes(prev));
        const isSpokenShuo =
          next === '说' &&
          ((s1[i + 2] && '：:，,「“了道着著给对向'.includes(s1[i + 2])) || !prev || !'立所其之言论'.includes(prev));
        if (!isActionZuo && !isSpokenShuo) return '著';
      }
      if (ZHE_RIGHT_CLOSER.has(next) && !ACTION_VERBS_BEFORE_ZHU.has(prev)) return '著';
      if (i + 1 === n && !ACTION_VERBS_BEFORE_ZHU.has(prev)) {
        if (
          prev === ' ' ||
          prev === '　' ||
          s1.includes('《') ||
          s1.includes('〈') ||
          (!tone.hasStrongTrad && !(i >= 2 && '还正都在只直仍尚又也别休莫没未'.includes(s1[i - 2])))
        ) {
          return '著';
        }
      }
      // 2. 转换槽
      if ((prev === '不' || prev === '得') && i >= 2 && ZHE_SPOKEN_VERB_BEFORE.has(s1[i - 2])) return '着';
      if (ZHE_ZHUO_WORDS.has(prev + '著') || ZHE_ZHUO_WORDS.has('著' + next)) return '着';
      if (ACTION_VERBS_BEFORE_ZHU.has(prev) && (ZHE_OBJ_NEXT.has(next) || i + 1 === n || '，。！？；：、”’」） '.includes(next))) return '着';
      if (!tone.isPureSimplified && tone.hasStrongTrad && isCjk(prev)) return '着';
      return '著';
    }
    case '沈': {
      for (const fw of SHEN_FIXED_WORDS) {
        const len = fw.length;
        for (let start = Math.max(0, i - len + 1); start <= i && start + len <= n; start++) {
          if (s1.slice(start, start + len) === fw) return '沉';
        }
      }
      if (tone.isPureSimplified || !tone.hasStrongTrad) return '沈';
      // 词尾槽
      if (SHEN_TAIL_PREV.has(prev)) {
        const prev2 = i >= 2 ? s1[i - 2] : '';
        if (!SHEN_NAME_CALL_PREV2.has(prev2) && (i + 1 === n || SHEN_TAIL_NEXT_OK.has(next))) {
          return '沉';
        }
      }
      // 词首槽
      let inFixed3 = false;
      for (const f3 of SHEN_FIXED_3) {
        if (s1.startsWith(f3, i)) { inFixed3 = true; break; }
      }
      if (inFixed3) return '沉';
      if (T2S.has(raw[i + 1]) && SHEN_HEAD_STRICT_TRAD.has(next)) return '沉';
      if (SHEN_HEAD_CERTAIN_NEXT.has(next) && !SHEN_TITLE_FOLLOW_RE.test(s1.slice(i + 2))) return '沉';

      const afterWord = i + 2 < n ? s1[i + 2] : '';
      const tokAfter = afterWord ? resolveTokenAt()[i + 2] : null;
      const isMultiCharNextWord = !!(
        tokAfter &&
        tokAfter.start === i + 2 &&
        tokAfter.text.length >= 2 &&
        !SHEN_TITLE_FOLLOW_RE.test(tokAfter.text)
      );
      if (afterWord && !SHEN_AFTER_WORD_OK.has(afterWord) && !isMultiCharNextWord) {
        // 三字人名/称谓强拦截（如 沈思远 / 沈静姝 / 沈小姐）
        return '沈';
      }
      if (SHEN_HEAD_STRICT_TRAD.has(next)) return '沉';
      if ((next === '睡' || next === '迷') && !SHEN_PERSON_ACTION_AFTER.has(afterWord)) return '沉';
      if (SHEN_HEAD_AMBIG_NEXT.has(next)) {
        if (
          SHEN_STATE_AFTER_RE.test(s1.slice(i + 2)) ||
          SHEN_STATE_BEFORE_RE.test(s1.slice(Math.max(0, i - 6), i)) ||
          (next === '思' && isMultiCharNextWord && !SHEN_PERSON_ACTION_AFTER.has(afterWord)) ||
          (next === '默' && (i + 2 === n || '，。！？；：、”’」）…⋯!? 地'.includes(afterWord) || (afterWord === '的' && !SHEN_PERSON_ACTION_AFTER.has(s1[i + 3] || ''))) && (!prev || !'叫喊找问和与同对给是'.includes(prev)))
        ) {
          return '沉';
        }
      }
      return '沈';
    }
    default:
      return ch;
  }
}

// ── 内部行转换核心 ──
function convertLine(line, options = {}, docCtx = null) {
  const mode = options.mode === MODES.STRICT ? MODES.STRICT : MODES.SMART;
  const collect = options.collect !== false;
  if (!line) return { output: line, changes: [] };

  const n = line.length;
  const s1Chars = new Array(n);
  let hasAmbiguous = false;
  for (let i = 0; i < n; i++) {
    const ch = line[i];
    const mapped = T2S.get(ch);
    const c1 = mapped || ch;
    s1Chars[i] = c1;
    if (!hasAmbiguous && AMBIGUOUS_SET.has(c1)) hasAmbiguous = true;
  }
  const s1 = s1Chars.join('');

  // 快速路径: strict 模式（且不含 鍊/畫 一繁多简）, 或 smart 模式且完全不含任何分化字/异形词触发字符
  const hasStrictVariant = mode === MODES.STRICT && /[鍊錬畫畵]/.test(line);
  if ((mode === MODES.STRICT && !hasStrictVariant) || (mode !== MODES.STRICT && !hasAmbiguous && !AMBIGUOUS_TRIGGER_RE.test(line))) {
    const changes = collect ? [] : null;
    if (collect) {
      for (let i = 0; i < n; i++) {
        const rawCh = line[i];
        const outCh = s1Chars[i];
        if (rawCh !== outCh) {
          changes.push({ from: rawCh, to: outCh, kind: 'strict' });
        } else if (AMBIGUOUS_SET.has(outCh)) {
          changes.push({ from: outCh, to: outCh, kind: 'retained' });
        }
      }
    }
    return { output: s1, changes: changes || [] };
  }

  // 第 2 阶段: 语境智能判定与纯繁一繁多简分流（下标 1:1 对齐扫描，绝不重复计数）
  const isStrictMode = mode === MODES.STRICT;
  const tone = isStrictMode ? null : computeTone(line, docCtx);
  let tokenAt = null;
  const getTokenAt = isStrictMode ? null : () => (tokenAt || (tokenAt = buildTokenMap(s1)));
  const changes = collect ? [] : null;
  let out = '';
  let i = 0;
  while (i < n) {
    // 1. 甚麼 / 甚麽 → 什么；彷彿 → 仿佛；傢俱 → 家具（仅语境智能模式）
    if (!isStrictMode) {
      if (line[i] === '甚' && (line[i + 1] === '麼' || line[i + 1] === '麽')) {
        out += '什么';
        if (collect) changes.push({ from: line.slice(i, i + 2), to: '什么', kind: 'contextual' });
        i += 2;
        continue;
      }
      if (line[i] === '彷' && line[i + 1] === '彿') {
        out += '仿佛';
        if (collect) changes.push({ from: '彷彿', to: '仿佛', kind: 'contextual' });
        i += 2;
        continue;
      }
      if (line[i] === '傢' && line[i + 1] === '俱') {
        out += '家具';
        if (collect) changes.push({ from: '傢俱', to: '家具', kind: 'contextual' });
        i += 2;
        continue;
      }
    }
    const rawCh = line[i];
    const c1 = s1Chars[i];
    const prev = i > 0 ? s1[i - 1] : '';
    const next = i + 1 < n ? s1[i + 1] : '';

    // 2. 一繁多简与特殊异形词分流（鍊/錬 与 畫/畵 为 100% 纯繁字，strict 模式亦同步分流避免错字）
    if (rawCh === '鍊' || rawCh === '錬') {
      if (LIAN_CHAIN_PREV.has(prev) || LIAN_CHAIN_NEXT.has(next)) {
        out += '链';
        if (collect) changes.push({ from: rawCh, to: '链', kind: isStrictMode ? 'strict' : 'contextual' });
      } else {
        out += '炼';
        if (collect) changes.push({ from: rawCh, to: '炼', kind: 'strict' });
      }
      i++;
      continue;
    }
    if (rawCh === '畫' || rawCh === '畵') {
      if (HUA_PLAN_PREV.has(prev) && !HUA_DRAW_NEXT.has(next)) {
        out += '划';
        if (collect) changes.push({ from: rawCh, to: '划', kind: isStrictMode ? 'strict' : 'contextual' });
      } else {
        out += '画';
        if (collect) changes.push({ from: rawCh, to: '画', kind: 'strict' });
      }
      i++;
      continue;
    }
    if (!isStrictMode && rawCh === '哩') {
      if (!tone.isPureSimplified && (prev === '英' || prev === '海')) {
        out += '里';
        if (collect) changes.push({ from: '哩', to: '里', kind: 'contextual' });
      } else {
        out += '哩';
      }
      i++;
      continue;
    }

    // 3. 简繁共用分化字（strict 模式一律原样保留，smart 模式按语境分流）
    const keyCh = rawCh === '徴' ? '徵' : c1;
    if (!isStrictMode && ((AMBIGUOUS_SET.has(c1) && RAW_AMBIGUOUS_SET.has(rawCh)) || rawCh === '徴')) {
      const c2 = decideAmbiguous(keyCh, i, s1, line, tone, getTokenAt);
      const finalCh = rawCh === '徴' && c2 === '徵' ? '徴' : c2;
      out += finalCh;
      if (collect) {
        if (rawCh !== finalCh) {
          changes.push({ from: rawCh, to: finalCh, kind: 'contextual' });
        } else {
          changes.push({ from: finalCh, to: finalCh, kind: 'retained' });
        }
      }
      i++;
      continue;
    }
    out += c1;
    if (collect) {
      if (rawCh !== c1) changes.push({ from: rawCh, to: c1, kind: 'strict' });
      else if (AMBIGUOUS_SET.has(c1)) changes.push({ from: c1, to: c1, kind: 'retained' });
    }
    i++;
  }
  return { output: out, changes: changes || [] };
}

function t2s(text, options = {}) {
  if (!text) return text;
  if (!text.includes('\n') && !text.includes('\r')) {
    return convertLine(text, { ...options, collect: false }, null).output;
  }
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const docCtx = options.mode === MODES.STRICT ? null : analyzeLinesContext(lines);
  return lines.map((l) => convertLine(l, { ...options, collect: false }, docCtx).output).join(eol);
}

function t2sDetail(text, options = {}) {
  if (!text) return { output: text, changes: [] };
  if (!text.includes('\r') && !text.includes('\n')) {
    return convertLine(text, { ...options, collect: true }, null);
  }
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const docCtx = options.mode === MODES.STRICT ? null : analyzeLinesContext(lines);
  const outLines = [];
  const allChanges = [];
  for (const l of lines) {
    const res = convertLine(l, { ...options, collect: true }, docCtx);
    outLines.push(res.output);
    allChanges.push(...res.changes);
  }
  return { output: outLines.join(eol), changes: allChanges };
}

function convertLines(lines, options = {}) {
  const mode = options.mode === MODES.STRICT ? MODES.STRICT : MODES.SMART;
  const docCtx = mode === MODES.STRICT ? null : analyzeLinesContext(lines);
  const summary = createChangeSummary();
  const outLines = new Array(lines.length);
  for (let i = 0; i < lines.length; i++) {
    const res = convertLine(lines[i], { mode, collect: true }, docCtx);
    outLines[i] = res.output;
    summary.add(res.changes, i + 1);
  }
  return { lines: outLines, summary: summary.result() };
}

// 转换清单聚合器（纯函数, 可单测）:
//   from === to（分化字保留）不计入替换总数, 单独归入 protected
//   真实替换区分 strict（纯繁字形）与 contextual（语境智能判定）
function createChangeSummary() {
  const real = new Map();
  const prot = new Map();
  return {
    add(changes, lineNo) {
      for (const c of changes) {
        if (c.from === c.to) {
          const key = c.from + '\t' + c.to;
          let e = prot.get(key);
          if (!e) { e = { from: c.from, to: c.to, count: 0, lines: [] }; prot.set(key, e); }
          e.count++;
          if (e.lines[e.lines.length - 1] !== lineNo) e.lines.push(lineNo);
        } else {
          const kind = c.kind === 'contextual' ? 'contextual' : 'strict';
          const key = c.from + '\t' + c.to + '\t' + kind;
          let e = real.get(key);
          if (!e) { e = { from: c.from, to: c.to, kind, count: 0, lines: [] }; real.set(key, e); }
          e.count++;
          if (e.lines[e.lines.length - 1] !== lineNo) e.lines.push(lineNo);
        }
      }
    },
    result() {
      const realArr = [...real.values()];
      const protArr = [...prot.values()];
      const lineSet = new Set();
      let strictChanges = 0;
      let contextualChanges = 0;
      for (const e of realArr) {
        if (e.kind === 'contextual') contextualChanges += e.count;
        else strictChanges += e.count;
        for (const n of e.lines) lineSet.add(n);
      }
      return {
        totalChanges: strictChanges + contextualChanges,
        strictChanges,
        contextualChanges,
        changedLines: lineSet.size,
        real: realArr,
        protected: protArr,
        protectedTotal: protArr.reduce((s, e) => s + e.count, 0),
      };
    },
  };
}

module.exports = { MODES, t2s, t2sDetail, convertLines, createChangeSummary, T2S, PAIRS };
