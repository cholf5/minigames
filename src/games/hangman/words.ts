/**
 * 猜词救援（hangman）的原创词库与基础类型。
 *
 * 纯数据模块：没有 DOM / 平台依赖，可以直接在 Node 中测试。
 * 词库按 5 个类别 × 3 档难度分组，每档 7 个常用英文单词，合计 105 个，
 * 每个单词都附中文释义，作为游戏里的线索提示。
 */

export const WORD_CATEGORY_IDS = ['nature', 'animal', 'food', 'daily', 'journey'] as const;
export type WordCategoryId = (typeof WORD_CATEGORY_IDS)[number];

export const DIFFICULTY_IDS = ['easy', 'normal', 'hard'] as const;
export type DifficultyId = (typeof DIFFICULTY_IDS)[number];

export interface WordEntry {
  /** 全大写英文单词，只含 A–Z。 */
  readonly word: string;
  /** 中文释义提示。 */
  readonly meaning: string;
  readonly category: WordCategoryId;
  readonly difficulty: DifficultyId;
}

export const WORD_CATEGORIES: Readonly<Record<WordCategoryId, string>> = {
  nature: '自然',
  animal: '动物',
  food: '美食',
  daily: '日常',
  journey: '旅途',
};

/**
 * 原创词库（105 词）：
 * - 轻松：4–5 个字母
 * - 标准：6–7 个字母
 * - 挑战：8–10 个字母
 * 全部是常见、友善的日常词汇，避免专有名称与敏感内容。
 */
export const WORD_BANK: readonly WordEntry[] = [
  // ---------- 自然 ----------
  { word: 'RIVER', meaning: '河流', category: 'nature', difficulty: 'easy' },
  { word: 'CLOUD', meaning: '云朵', category: 'nature', difficulty: 'easy' },
  { word: 'STORM', meaning: '风暴', category: 'nature', difficulty: 'easy' },
  { word: 'BEACH', meaning: '海滩', category: 'nature', difficulty: 'easy' },
  { word: 'OCEAN', meaning: '海洋', category: 'nature', difficulty: 'easy' },
  { word: 'PLANT', meaning: '植物', category: 'nature', difficulty: 'easy' },
  { word: 'LAKE', meaning: '湖泊', category: 'nature', difficulty: 'easy' },
  { word: 'FOREST', meaning: '森林', category: 'nature', difficulty: 'normal' },
  { word: 'ISLAND', meaning: '岛屿', category: 'nature', difficulty: 'normal' },
  { word: 'DESERT', meaning: '沙漠', category: 'nature', difficulty: 'normal' },
  { word: 'GLACIER', meaning: '冰川', category: 'nature', difficulty: 'normal' },
  { word: 'RAINBOW', meaning: '彩虹', category: 'nature', difficulty: 'normal' },
  { word: 'CACTUS', meaning: '仙人掌', category: 'nature', difficulty: 'normal' },
  { word: 'MEADOW', meaning: '草地', category: 'nature', difficulty: 'normal' },
  { word: 'MOUNTAIN', meaning: '高山', category: 'nature', difficulty: 'hard' },
  { word: 'SUNFLOWER', meaning: '向日葵', category: 'nature', difficulty: 'hard' },
  { word: 'WATERFALL', meaning: '瀑布', category: 'nature', difficulty: 'hard' },
  { word: 'BLIZZARD', meaning: '暴雪', category: 'nature', difficulty: 'hard' },
  { word: 'HURRICANE', meaning: '飓风', category: 'nature', difficulty: 'hard' },
  { word: 'RAINFOREST', meaning: '热带雨林', category: 'nature', difficulty: 'hard' },
  { word: 'CONTINENT', meaning: '大陆', category: 'nature', difficulty: 'hard' },

  // ---------- 动物 ----------
  { word: 'TIGER', meaning: '老虎', category: 'animal', difficulty: 'easy' },
  { word: 'PANDA', meaning: '熊猫', category: 'animal', difficulty: 'easy' },
  { word: 'BEAR', meaning: '熊', category: 'animal', difficulty: 'easy' },
  { word: 'SHEEP', meaning: '绵羊', category: 'animal', difficulty: 'easy' },
  { word: 'WHALE', meaning: '鲸鱼', category: 'animal', difficulty: 'easy' },
  { word: 'EAGLE', meaning: '老鹰', category: 'animal', difficulty: 'easy' },
  { word: 'MOUSE', meaning: '老鼠', category: 'animal', difficulty: 'easy' },
  { word: 'RABBIT', meaning: '兔子', category: 'animal', difficulty: 'normal' },
  { word: 'MONKEY', meaning: '猴子', category: 'animal', difficulty: 'normal' },
  { word: 'TURTLE', meaning: '乌龟', category: 'animal', difficulty: 'normal' },
  { word: 'PARROT', meaning: '鹦鹉', category: 'animal', difficulty: 'normal' },
  { word: 'PENGUIN', meaning: '企鹅', category: 'animal', difficulty: 'normal' },
  { word: 'DOLPHIN', meaning: '海豚', category: 'animal', difficulty: 'normal' },
  { word: 'GIRAFFE', meaning: '长颈鹿', category: 'animal', difficulty: 'normal' },
  { word: 'ELEPHANT', meaning: '大象', category: 'animal', difficulty: 'hard' },
  { word: 'SQUIRREL', meaning: '松鼠', category: 'animal', difficulty: 'hard' },
  { word: 'KANGAROO', meaning: '袋鼠', category: 'animal', difficulty: 'hard' },
  { word: 'BUTTERFLY', meaning: '蝴蝶', category: 'animal', difficulty: 'hard' },
  { word: 'CROCODILE', meaning: '鳄鱼', category: 'animal', difficulty: 'hard' },
  { word: 'FLAMINGO', meaning: '火烈鸟', category: 'animal', difficulty: 'hard' },
  { word: 'CHAMELEON', meaning: '变色龙', category: 'animal', difficulty: 'hard' },

  // ---------- 美食 ----------
  { word: 'BREAD', meaning: '面包', category: 'food', difficulty: 'easy' },
  { word: 'CAKE', meaning: '蛋糕', category: 'food', difficulty: 'easy' },
  { word: 'HONEY', meaning: '蜂蜜', category: 'food', difficulty: 'easy' },
  { word: 'SUGAR', meaning: '糖', category: 'food', difficulty: 'easy' },
  { word: 'JUICE', meaning: '果汁', category: 'food', difficulty: 'easy' },
  { word: 'MANGO', meaning: '芒果', category: 'food', difficulty: 'easy' },
  { word: 'LEMON', meaning: '柠檬', category: 'food', difficulty: 'easy' },
  { word: 'NOODLE', meaning: '面条', category: 'food', difficulty: 'normal' },
  { word: 'BUTTER', meaning: '黄油', category: 'food', difficulty: 'normal' },
  { word: 'CHEESE', meaning: '奶酪', category: 'food', difficulty: 'normal' },
  { word: 'TOMATO', meaning: '番茄', category: 'food', difficulty: 'normal' },
  { word: 'BANANA', meaning: '香蕉', category: 'food', difficulty: 'normal' },
  { word: 'ORANGE', meaning: '橙子', category: 'food', difficulty: 'normal' },
  { word: 'PANCAKE', meaning: '松饼', category: 'food', difficulty: 'normal' },
  { word: 'CHOCOLATE', meaning: '巧克力', category: 'food', difficulty: 'hard' },
  { word: 'SANDWICH', meaning: '三明治', category: 'food', difficulty: 'hard' },
  { word: 'DUMPLING', meaning: '饺子', category: 'food', difficulty: 'hard' },
  { word: 'PORRIDGE', meaning: '粥', category: 'food', difficulty: 'hard' },
  { word: 'PINEAPPLE', meaning: '菠萝', category: 'food', difficulty: 'hard' },
  { word: 'WATERMELON', meaning: '西瓜', category: 'food', difficulty: 'hard' },
  { word: 'STRAWBERRY', meaning: '草莓', category: 'food', difficulty: 'hard' },

  // ---------- 日常 ----------
  { word: 'CLOCK', meaning: '时钟', category: 'daily', difficulty: 'easy' },
  { word: 'CHAIR', meaning: '椅子', category: 'daily', difficulty: 'easy' },
  { word: 'TABLE', meaning: '桌子', category: 'daily', difficulty: 'easy' },
  { word: 'BRUSH', meaning: '刷子', category: 'daily', difficulty: 'easy' },
  { word: 'TOWEL', meaning: '毛巾', category: 'daily', difficulty: 'easy' },
  { word: 'SPOON', meaning: '勺子', category: 'daily', difficulty: 'easy' },
  { word: 'LIGHT', meaning: '灯光', category: 'daily', difficulty: 'easy' },
  { word: 'PENCIL', meaning: '铅笔', category: 'daily', difficulty: 'normal' },
  { word: 'CAMERA', meaning: '相机', category: 'daily', difficulty: 'normal' },
  { word: 'MIRROR', meaning: '镜子', category: 'daily', difficulty: 'normal' },
  { word: 'PILLOW', meaning: '枕头', category: 'daily', difficulty: 'normal' },
  { word: 'KITCHEN', meaning: '厨房', category: 'daily', difficulty: 'normal' },
  { word: 'BLANKET', meaning: '毯子', category: 'daily', difficulty: 'normal' },
  { word: 'LANTERN', meaning: '灯笼', category: 'daily', difficulty: 'normal' },
  { word: 'UMBRELLA', meaning: '雨伞', category: 'daily', difficulty: 'hard' },
  { word: 'BACKPACK', meaning: '背包', category: 'daily', difficulty: 'hard' },
  { word: 'NOTEBOOK', meaning: '笔记本', category: 'daily', difficulty: 'hard' },
  { word: 'SCISSORS', meaning: '剪刀', category: 'daily', difficulty: 'hard' },
  { word: 'TOOTHBRUSH', meaning: '牙刷', category: 'daily', difficulty: 'hard' },
  { word: 'WARDROBE', meaning: '衣柜', category: 'daily', difficulty: 'hard' },
  { word: 'TELEPHONE', meaning: '电话', category: 'daily', difficulty: 'hard' },

  // ---------- 旅途 ----------
  { word: 'TRAIN', meaning: '火车', category: 'journey', difficulty: 'easy' },
  { word: 'PLANE', meaning: '飞机', category: 'journey', difficulty: 'easy' },
  { word: 'HOTEL', meaning: '旅馆', category: 'journey', difficulty: 'easy' },
  { word: 'TENT', meaning: '帐篷', category: 'journey', difficulty: 'easy' },
  { word: 'BOAT', meaning: '小船', category: 'journey', difficulty: 'easy' },
  { word: 'ROAD', meaning: '道路', category: 'journey', difficulty: 'easy' },
  { word: 'TRUCK', meaning: '卡车', category: 'journey', difficulty: 'easy' },
  { word: 'AIRPORT', meaning: '机场', category: 'journey', difficulty: 'normal' },
  { word: 'LUGGAGE', meaning: '行李', category: 'journey', difficulty: 'normal' },
  { word: 'COMPASS', meaning: '指南针', category: 'journey', difficulty: 'normal' },
  { word: 'HIGHWAY', meaning: '公路', category: 'journey', difficulty: 'normal' },
  { word: 'HARBOR', meaning: '港口', category: 'journey', difficulty: 'normal' },
  { word: 'JOURNEY', meaning: '旅程', category: 'journey', difficulty: 'normal' },
  { word: 'BRIDGE', meaning: '桥', category: 'journey', difficulty: 'normal' },
  { word: 'ADVENTURE', meaning: '冒险', category: 'journey', difficulty: 'hard' },
  { word: 'PASSENGER', meaning: '乘客', category: 'journey', difficulty: 'hard' },
  { word: 'LANDSCAPE', meaning: '风景', category: 'journey', difficulty: 'hard' },
  { word: 'DIRECTION', meaning: '方向', category: 'journey', difficulty: 'hard' },
  { word: 'HELICOPTER', meaning: '直升机', category: 'journey', difficulty: 'hard' },
  { word: 'SUBMARINE', meaning: '潜艇', category: 'journey', difficulty: 'hard' },
  { word: 'EXPEDITION', meaning: '远征', category: 'journey', difficulty: 'hard' },
];
