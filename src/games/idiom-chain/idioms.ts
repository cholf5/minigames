/**
 * 成语接龙词库的拼音索引与只读数据结构。
 *
 * 词条正文存放在 `bank.ts`，这里为每个成语补上首字与尾字的拼音，并建立
 * 「以某字开头」的反查表。拼音刻意不带声调，只作为阅读辅助与同音干扰项
 * 的依据；接龙判定始终按汉字严格相等，不做同音替换。
 */
import { BANK } from './bank';

export interface IdiomEntry {
  /** 四字成语原文。 */
  text: string;
  /** 首字拼音（不带声调）。 */
  firstPinyin: string;
  /** 尾字拼音（不带声调）。 */
  lastPinyin: string;
  /** 一句原创简写。 */
  meaning: string;
}

/**
 * 单字读音表，按词库中出现的首字与尾字收录。
 * 多音字统一取其在词库语境中的读音；个例通过 `PINYIN_OVERRIDES` 修正。
 */
const PINYIN_BY_CHAR: Readonly<Record<string, string>> = {
  一: 'yi',
  万: 'wan',
  丈: 'zhang',
  三: 'san',
  上: 'shang',
  业: 'ye',
  严: 'yan',
  中: 'zhong',
  为: 'wei',
  举: 'ju',
  久: 'jiu',
  义: 'yi',
  之: 'zhi',
  乐: 'le',
  也: 'ye',
  书: 'shu',
  事: 'shi',
  云: 'yun',
  亲: 'qin',
  人: 'ren',
  仁: 'ren',
  今: 'jin',
  代: 'dai',
  传: 'chuan',
  俗: 'su',
  倦: 'juan',
  光: 'guang',
  兔: 'tu',
  入: 'ru',
  公: 'gong',
  关: 'guan',
  写: 'xie',
  冲: 'chong',
  出: 'chu',
  分: 'fen',
  利: 'li',
  别: 'bie',
  到: 'dao',
  前: 'qian',
  力: 'li',
  功: 'gong',
  动: 'dong',
  劲: 'jin',
  势: 'shi',
  勃: 'bo',
  北: 'bei',
  博: 'bo',
  原: 'yuan',
  去: 'qu',
  及: 'ji',
  发: 'fa',
  变: 'bian',
  叙: 'xu',
  可: 'ke',
  叶: 'ye',
  合: 'he',
  吉: 'ji',
  名: 'ming',
  后: 'hou',
  呆: 'dai',
  命: 'ming',
  和: 'he',
  四: 'si',
  因: 'yin',
  地: 'di',
  坏: 'huai',
  坐: 'zuo',
  坠: 'zhui',
  墨: 'mo',
  壮: 'zhuang',
  处: 'chu',
  外: 'wai',
  大: 'da',
  天: 'tian',
  失: 'shi',
  好: 'hao',
  字: 'zi',
  宁: 'ning',
  安: 'an',
  宝: 'bao',
  实: 'shi',
  家: 'jia',
  对: 'dui',
  尖: 'jian',
  就: 'jiu',
  尺: 'chi',
  尾: 'wei',
  局: 'ju',
  山: 'shan',
  岭: 'ling',
  川: 'chuan',
  干: 'gan',
  平: 'ping',
  年: 'nian',
  幸: 'xing',
  底: 'di',
  座: 'zuo',
  开: 'kai',
  异: 'yi',
  弃: 'qi',
  弦: 'xian',
  强: 'qiang',
  归: 'gui',
  彼: 'bi',
  往: 'wang',
  待: 'dai',
  得: 'de',
  德: 'de',
  心: 'xin',
  忡: 'chong',
  忧: 'you',
  快: 'kuai',
  怒: 'nu',
  怡: 'yi',
  息: 'xi',
  惊: 'jing',
  意: 'yi',
  愿: 'yuan',
  戏: 'xi',
  成: 'cheng',
  户: 'hu',
  手: 'shou',
  才: 'cai',
  扬: 'yang',
  拳: 'quan',
  掉: 'diao',
  摆: 'bai',
  摇: 'yao',
  收: 'shou',
  放: 'fang',
  故: 'gu',
  效: 'xiao',
  敌: 'di',
  斗: 'dou',
  断: 'duan',
  新: 'xin',
  方: 'fang',
  施: 'shi',
  无: 'wu',
  日: 'ri',
  昂: 'ang',
  明: 'ming',
  昏: 'hun',
  星: 'xing',
  是: 'shi',
  月: 'yue',
  有: 'you',
  木: 'mu',
  束: 'shu',
  枝: 'zhi',
  根: 'gen',
  格: 'ge',
  次: 'ci',
  死: 'si',
  比: 'bi',
  毫: 'hao',
  民: 'min',
  气: 'qi',
  水: 'shui',
  泣: 'qi',
  流: 'liu',
  测: 'ce',
  海: 'hai',
  涌: 'yong',
  深: 'shen',
  游: 'you',
  溢: 'yi',
  满: 'man',
  漫: 'man',
  火: 'huo',
  灵: 'ling',
  烂: 'lan',
  焚: 'fen',
  煌: 'huang',
  犯: 'fan',
  瓜: 'gua',
  生: 'sheng',
  用: 'yong',
  畏: 'wei',
  疲: 'pi',
  白: 'bai',
  目: 'mu',
  直: 'zhi',
  相: 'xiang',
  省: 'sheng',
  眉: 'mei',
  睹: 'du',
  瞻: 'zhan',
  知: 'zhi',
  矩: 'ju',
  碑: 'bei',
  离: 'li',
  秀: 'xiu',
  移: 'yi',
  稀: 'xi',
  空: 'kong',
  章: 'zhang',
  笋: 'sun',
  笑: 'xiao',
  第: 'di',
  算: 'suan',
  箭: 'jian',
  篑: 'kui',
  精: 'jing',
  紊: 'wen',
  细: 'xi',
  终: 'zhong',
  网: 'wang',
  羁: 'ji',
  翻: 'fan',
  老: 'lao',
  脚: 'jiao',
  臂: 'bi',
  至: 'zhi',
  舞: 'wu',
  舟: 'zhou',
  色: 'se',
  节: 'jie',
  茂: 'mao',
  茅: 'mao',
  药: 'yao',
  萃: 'cui',
  落: 'luo',
  蔚: 'wei',
  虎: 'hu',
  虑: 'lv',
  行: 'xing',
  表: 'biao',
  覆: 'fu',
  规: 'gui',
  言: 'yan',
  誓: 'shi',
  论: 'lun',
  话: 'hua',
  语: 'yu',
  说: 'shuo',
  谢: 'xie',
  貌: 'mao',
  赅: 'gai',
  赤: 'chi',
  路: 'lu',
  踢: 'ti',
  踪: 'zong',
  蹈: 'dao',
  轻: 'qing',
  辞: 'ci',
  达: 'da',
  远: 'yuan',
  退: 'tui',
  途: 'tu',
  通: 'tong',
  逢: 'feng',
  道: 'dao',
  遗: 'yi',
  采: 'cai',
  里: 'li',
  重: 'zhong',
  野: 'ye',
  金: 'jin',
  针: 'zhen',
  锦: 'jin',
  镳: 'biao',
  长: 'chang',
  间: 'jian',
  闹: 'nao',
  阁: 'ge',
  队: 'dui',
  际: 'ji',
  雨: 'yu',
  露: 'lu',
  静: 'jing',
  非: 'fei',
  面: 'mian',
  鞭: 'bian',
  音: 'yin',
  顺: 'shun',
  顾: 'gu',
  顿: 'dun',
  风: 'feng',
  飞: 'fei',
  餐: 'can',
  香: 'xiang',
  马: 'ma',
  高: 'gao',
  鸡: 'ji',
  鼓: 'gu',
};

/** 多音字在个别成语中的读音修正（只记首字或尾字）。 */
const PINYIN_OVERRIDES: Readonly<Record<string, { first?: string; last?: string }>> = {
  重见天日: { first: 'chong' },
  重蹈覆辙: { first: 'chong' },
  重整旗鼓: { first: 'chong' },
};

function pinyinOf(char: string): string {
  const pinyin = PINYIN_BY_CHAR[char];
  if (!pinyin) throw new Error(`Missing pinyin for "${char}"`);
  return pinyin;
}

function buildIdioms(): readonly IdiomEntry[] {
  const seen = new Set<string>();
  return Object.freeze(
    BANK.map(([rawText, rawMeaning]) => {
      const text = rawText.trim();
      const chars = [...text];
      if (chars.length !== 4) throw new Error(`Idiom must be four characters: ${text}`);
      if (seen.has(text)) throw new Error(`Duplicate idiom: ${text}`);
      seen.add(text);
      const override = PINYIN_OVERRIDES[text];
      return Object.freeze({
        text,
        firstPinyin: override?.first ?? pinyinOf(chars[0]!),
        lastPinyin: override?.last ?? pinyinOf(chars[3]!),
        meaning: rawMeaning.trim(),
      });
    }),
  );
}

/** 全部词条，顺序与 `bank.ts` 一致。 */
export const IDIOMS: readonly IdiomEntry[] = buildIdioms();

export const IDIOM_BY_TEXT: ReadonlyMap<string, IdiomEntry> = new Map(
  IDIOMS.map((entry) => [entry.text, entry]),
);

const IDIOMS_BY_FIRST_CHAR: ReadonlyMap<string, readonly IdiomEntry[]> = (() => {
  const index = new Map<string, IdiomEntry[]>();
  for (const entry of IDIOMS) {
    const key = entry.text[0]!;
    const bucket = index.get(key);
    if (bucket) bucket.push(entry);
    else index.set(key, [entry]);
  }
  for (const bucket of index.values()) Object.freeze(bucket);
  return index;
})();

const EMPTY_IDIOMS: readonly IdiomEntry[] = Object.freeze([]);

/** 以某个汉字开头的全部成语。 */
export function idiomsStartingWith(char: string): readonly IdiomEntry[] {
  return IDIOMS_BY_FIRST_CHAR.get(char) ?? EMPTY_IDIOMS;
}

/** 尾字到首字的严格接龙判定。 */
export function isChainable(previous: IdiomEntry, next: IdiomEntry): boolean {
  return previous.text[3] === next.text[0];
}

/**
 * 开局成语：均经过挑选，尾字有多个可接词条，能让一局接出足够长的链。
 * 顺序固定，具体选哪一条由引擎的随机源决定。
 */
export const START_IDIOM_TEXTS: readonly string[] = Object.freeze([
  '一心一意',
  '一鸣惊人',
  '人山人海',
  '高山流水',
  '精益求精',
  '音容笑貌',
  '光彩夺目',
  '川流不息',
  '坐井观天',
  '移山倒海',
]);

export const START_IDIOMS: readonly IdiomEntry[] = Object.freeze(
  START_IDIOM_TEXTS.map((text) => {
    const entry = IDIOM_BY_TEXT.get(text);
    if (!entry) throw new Error(`Start idiom missing from bank: ${text}`);
    return entry;
  }),
);
