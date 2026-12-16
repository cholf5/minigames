/**
 * 字母重组（anagram）的纯规则引擎。
 *
 * 引擎里没有 DOM / 平台依赖：词库、难度、选词、打乱、逐字输入判定、回合推进、
 * 提示、计分、倒计时与最佳成绩清洗都可以直接在 Node 中单元测试。
 * UI 层只负责渲染、播放音效与把平台暂停/恢复转发给引擎。
 */

export const WORD_CATEGORY_IDS = ['nature', 'food', 'object', 'place', 'feeling'] as const;
export type WordCategory = (typeof WORD_CATEGORY_IDS)[number];

export interface WordEntry {
  /** 全大写英文单词，只含 A–Z。 */
  word: string;
  /** 中文释义，作为谜面展示。 */
  meaning: string;
  category: WordCategory;
}

export const WORD_CATEGORY_LABELS: Readonly<Record<WordCategory, string>> = {
  nature: '自然',
  food: '食物',
  object: '器物',
  place: '地点',
  feeling: '心境',
};

/**
 * 原创词库：单词长度 4–12，每个词都带中文释义与类别。
 * 全部是常见、友善的日常词汇，避免专有名称与敏感内容。
 */
export const WORDS: readonly WordEntry[] = [
  // ---------- 自然 ----------
  { word: 'RIVER', meaning: '河流', category: 'nature' },
  { word: 'STORM', meaning: '风暴', category: 'nature' },
  { word: 'CLOUD', meaning: '云朵', category: 'nature' },
  { word: 'BEACH', meaning: '海滩', category: 'nature' },
  { word: 'CORAL', meaning: '珊瑚', category: 'nature' },
  { word: 'FROST', meaning: '霜', category: 'nature' },
  { word: 'BLOOM', meaning: '花开', category: 'nature' },
  { word: 'GROVE', meaning: '小树林', category: 'nature' },
  { word: 'SUNSET', meaning: '日落', category: 'nature' },
  { word: 'BREEZE', meaning: '微风', category: 'nature' },
  { word: 'MEADOW', meaning: '草地', category: 'nature' },
  { word: 'FOREST', meaning: '森林', category: 'nature' },
  { word: 'VALLEY', meaning: '山谷', category: 'nature' },
  { word: 'DESERT', meaning: '沙漠', category: 'nature' },
  { word: 'ISLAND', meaning: '岛屿', category: 'nature' },
  { word: 'SPRING', meaning: '春天', category: 'nature' },
  { word: 'CACTUS', meaning: '仙人掌', category: 'nature' },
  { word: 'POND', meaning: '池塘', category: 'nature' },
  { word: 'HILL', meaning: '小山', category: 'nature' },
  { word: 'DUNE', meaning: '沙丘', category: 'nature' },
  { word: 'MOSS', meaning: '苔藓', category: 'nature' },
  { word: 'LEAF', meaning: '叶子', category: 'nature' },
  { word: 'RAIN', meaning: '雨', category: 'nature' },
  { word: 'SNOW', meaning: '雪', category: 'nature' },
  { word: 'WAVE', meaning: '浪花', category: 'nature' },
  { word: 'GLACIER', meaning: '冰川', category: 'nature' },
  { word: 'THUNDER', meaning: '雷声', category: 'nature' },
  { word: 'RAINBOW', meaning: '彩虹', category: 'nature' },
  { word: 'BLOSSOM', meaning: '花朵', category: 'nature' },
  { word: 'ORCHARD', meaning: '果园', category: 'nature' },
  { word: 'PRAIRIE', meaning: '草原', category: 'nature' },
  { word: 'VOLCANO', meaning: '火山', category: 'nature' },
  { word: 'CANYON', meaning: '峡谷', category: 'nature' },
  { word: 'SEASIDE', meaning: '海滨', category: 'nature' },
  { word: 'LANDSCAPE', meaning: '风景', category: 'nature' },
  { word: 'MOUNTAIN', meaning: '高山', category: 'nature' },
  { word: 'EVERGREEN', meaning: '常青树', category: 'nature' },
  { word: 'BLIZZARD', meaning: '暴雪', category: 'nature' },
  { word: 'SNOWFLAKE', meaning: '雪花', category: 'nature' },
  { word: 'SUNFLOWER', meaning: '向日葵', category: 'nature' },
  { word: 'WATERFALL', meaning: '瀑布', category: 'nature' },
  { word: 'MOONLIGHT', meaning: '月光', category: 'nature' },
  { word: 'RIVERSIDE', meaning: '河畔', category: 'nature' },
  { word: 'PENINSULA', meaning: '半岛', category: 'nature' },
  { word: 'HURRICANE', meaning: '飓风', category: 'nature' },
  { word: 'THUNDERSTORM', meaning: '雷暴', category: 'nature' },
  { word: 'WILDERNESS', meaning: '荒野', category: 'nature' },
  { word: 'ATMOSPHERE', meaning: '大气', category: 'nature' },
  { word: 'HEMISPHERE', meaning: '半球', category: 'nature' },
  { word: 'BIODIVERSITY', meaning: '生物多样性', category: 'nature' },
  { word: 'ARCHIPELAGO', meaning: '群岛', category: 'nature' },
  { word: 'TEMPERATURE', meaning: '温度', category: 'nature' },

  // ---------- 食物 ----------
  { word: 'BREAD', meaning: '面包', category: 'food' },
  { word: 'HONEY', meaning: '蜂蜜', category: 'food' },
  { word: 'TOAST', meaning: '吐司', category: 'food' },
  { word: 'SUGAR', meaning: '糖', category: 'food' },
  { word: 'CREAM', meaning: '奶油', category: 'food' },
  { word: 'JUICE', meaning: '果汁', category: 'food' },
  { word: 'BACON', meaning: '培根', category: 'food' },
  { word: 'SALAD', meaning: '沙拉', category: 'food' },
  { word: 'NOODLE', meaning: '面条', category: 'food' },
  { word: 'MUFFIN', meaning: '松饼', category: 'food' },
  { word: 'BUTTER', meaning: '黄油', category: 'food' },
  { word: 'CHEESE', meaning: '奶酪', category: 'food' },
  { word: 'TOMATO', meaning: '番茄', category: 'food' },
  { word: 'WALNUT', meaning: '核桃', category: 'food' },
  { word: 'GARLIC', meaning: '大蒜', category: 'food' },
  { word: 'GINGER', meaning: '姜', category: 'food' },
  { word: 'BANANA', meaning: '香蕉', category: 'food' },
  { word: 'CHERRY', meaning: '樱桃', category: 'food' },
  { word: 'ORANGE', meaning: '橙子', category: 'food' },
  { word: 'PEPPER', meaning: '胡椒', category: 'food' },
  { word: 'BERRY', meaning: '浆果', category: 'food' },
  { word: 'GRAPE', meaning: '葡萄', category: 'food' },
  { word: 'LEMON', meaning: '柠檬', category: 'food' },
  { word: 'MANGO', meaning: '芒果', category: 'food' },
  { word: 'OLIVE', meaning: '橄榄', category: 'food' },
  { word: 'MELON', meaning: '甜瓜', category: 'food' },
  { word: 'WHEAT', meaning: '小麦', category: 'food' },
  { word: 'SOUP', meaning: '汤', category: 'food' },
  { word: 'RICE', meaning: '米饭', category: 'food' },
  { word: 'CORN', meaning: '玉米', category: 'food' },
  { word: 'MINT', meaning: '薄荷', category: 'food' },
  { word: 'PLUM', meaning: '李子', category: 'food' },
  { word: 'PEAR', meaning: '梨', category: 'food' },
  { word: 'KIWI', meaning: '猕猴桃', category: 'food' },
  { word: 'LIME', meaning: '青柠', category: 'food' },
  { word: 'NOODLES', meaning: '面条（复数）', category: 'food' },
  { word: 'BISCUIT', meaning: '饼干', category: 'food' },
  { word: 'PANCAKE', meaning: '煎饼', category: 'food' },
  { word: 'CUPCAKE', meaning: '纸杯蛋糕', category: 'food' },
  { word: 'LEMONADE', meaning: '柠檬水', category: 'food' },
  { word: 'SANDWICH', meaning: '三明治', category: 'food' },
  { word: 'DUMPLING', meaning: '饺子', category: 'food' },
  { word: 'PORRIDGE', meaning: '粥', category: 'food' },
  { word: 'CHOCOLATE', meaning: '巧克力', category: 'food' },
  { word: 'SPAGHETTI', meaning: '意大利面', category: 'food' },
  { word: 'BROCCOLI', meaning: '西兰花', category: 'food' },
  { word: 'CUCUMBER', meaning: '黄瓜', category: 'food' },
  { word: 'ZUCCHINI', meaning: '西葫芦', category: 'food' },
  { word: 'CINNAMON', meaning: '肉桂', category: 'food' },
  { word: 'PINEAPPLE', meaning: '菠萝', category: 'food' },
  { word: 'BLUEBERRY', meaning: '蓝莓', category: 'food' },
  { word: 'RASPBERRY', meaning: '树莓', category: 'food' },
  { word: 'ASPARAGUS', meaning: '芦笋', category: 'food' },
  { word: 'VANILLA', meaning: '香草', category: 'food' },
  { word: 'COCONUT', meaning: '椰子', category: 'food' },
  { word: 'AVOCADO', meaning: '牛油果', category: 'food' },
  { word: 'PUMPKIN', meaning: '南瓜', category: 'food' },
  { word: 'OATMEAL', meaning: '燕麦粥', category: 'food' },
  { word: 'STRAWBERRY', meaning: '草莓', category: 'food' },
  { word: 'GRAPEFRUIT', meaning: '葡萄柚', category: 'food' },
  { word: 'CHEESECAKE', meaning: '芝士蛋糕', category: 'food' },
  { word: 'MARSHMALLOW', meaning: '棉花糖', category: 'food' },
  { word: 'POMEGRANATE', meaning: '石榴', category: 'food' },
  { word: 'VEGETARIAN', meaning: '素食者', category: 'food' },
  { word: 'MAYONNAISE', meaning: '蛋黄酱', category: 'food' },
  { word: 'WATERMELON', meaning: '西瓜', category: 'food' },
  { word: 'INGREDIENT', meaning: '食材', category: 'food' },

  // ---------- 器物 ----------
  { word: 'DESK', meaning: '书桌', category: 'object' },
  { word: 'LAMP', meaning: '台灯', category: 'object' },
  { word: 'KETTLE', meaning: '水壶', category: 'object' },
  { word: 'PENCIL', meaning: '铅笔', category: 'object' },
  { word: 'WALLET', meaning: '钱包', category: 'object' },
  { word: 'BUCKET', meaning: '水桶', category: 'object' },
  { word: 'HAMMER', meaning: '锤子', category: 'object' },
  { word: 'MARBLE', meaning: '弹珠', category: 'object' },
  { word: 'ANCHOR', meaning: '船锚', category: 'object' },
  { word: 'POCKET', meaning: '口袋', category: 'object' },
  { word: 'RIBBON', meaning: '丝带', category: 'object' },
  { word: 'LADDER', meaning: '梯子', category: 'object' },
  { word: 'CANDLE', meaning: '蜡烛', category: 'object' },
  { word: 'GUITAR', meaning: '吉他', category: 'object' },
  { word: 'PIANO', meaning: '钢琴', category: 'object' },
  { word: 'BRUSH', meaning: '刷子', category: 'object' },
  { word: 'SPOON', meaning: '勺子', category: 'object' },
  { word: 'CLOCK', meaning: '时钟', category: 'object' },
  { word: 'CHAIR', meaning: '椅子', category: 'object' },
  { word: 'TOWEL', meaning: '毛巾', category: 'object' },
  { word: 'SCARF', meaning: '围巾', category: 'object' },
  { word: 'PLANT', meaning: '盆栽', category: 'object' },
  { word: 'CAMERA', meaning: '相机', category: 'object' },
  { word: 'BUTTON', meaning: '纽扣', category: 'object' },
  { word: 'BASKET', meaning: '篮子', category: 'object' },
  { word: 'MIRROR', meaning: '镜子', category: 'object' },
  { word: 'PILLOW', meaning: '枕头', category: 'object' },
  { word: 'DRAWER', meaning: '抽屉', category: 'object' },
  { word: 'ZIPPER', meaning: '拉链', category: 'object' },
  { word: 'TICKET', meaning: '车票', category: 'object' },
  { word: 'LANTERN', meaning: '灯笼', category: 'object' },
  { word: 'BLANKET', meaning: '毯子', category: 'object' },
  { word: 'CABINET', meaning: '橱柜', category: 'object' },
  { word: 'LUGGAGE', meaning: '行李', category: 'object' },
  { word: 'SCISSORS', meaning: '剪刀', category: 'object' },
  { word: 'UMBRELLA', meaning: '雨伞', category: 'object' },
  { word: 'NOTEBOOK', meaning: '笔记本', category: 'object' },
  { word: 'KEYBOARD', meaning: '键盘', category: 'object' },
  { word: 'SUITCASE', meaning: '行李箱', category: 'object' },
  { word: 'BACKPACK', meaning: '背包', category: 'object' },
  { word: 'COMPASS', meaning: '指南针', category: 'object' },
  { word: 'HARMONICA', meaning: '口琴', category: 'object' },
  { word: 'SAXOPHONE', meaning: '萨克斯', category: 'object' },
  { word: 'TELESCOPE', meaning: '望远镜', category: 'object' },
  { word: 'PROJECTOR', meaning: '投影仪', category: 'object' },
  { word: 'PARACHUTE', meaning: '降落伞', category: 'object' },
  { word: 'GENERATOR', meaning: '发电机', category: 'object' },
  { word: 'TRUMPET', meaning: '小号', category: 'object' },
  { word: 'STAPLER', meaning: '订书机', category: 'object' },
  { word: 'ENVELOPE', meaning: '信封', category: 'object' },
  { word: 'CALENDAR', meaning: '日历', category: 'object' },
  { word: 'MAGAZINE', meaning: '杂志', category: 'object' },
  { word: 'NEWSPAPER', meaning: '报纸', category: 'object' },
  { word: 'SKATEBOARD', meaning: '滑板', category: 'object' },
  { word: 'WRISTWATCH', meaning: '腕表', category: 'object' },
  { word: 'HEADPHONES', meaning: '耳机', category: 'object' },
  { word: 'SMARTPHONE', meaning: '智能手机', category: 'object' },
  { word: 'MICROSCOPE', meaning: '显微镜', category: 'object' },
  { word: 'HELICOPTER', meaning: '直升机', category: 'object' },
  { word: 'MOTORCYCLE', meaning: '摩托车', category: 'object' },
  { word: 'REFRIGERATOR', meaning: '冰箱', category: 'object' },
  { word: 'THERMOMETER', meaning: '温度计', category: 'object' },
  { word: 'TYPEWRITER', meaning: '打字机', category: 'object' },
  { word: 'CALCULATOR', meaning: '计算器', category: 'object' },
  { word: 'PHOTOGRAPH', meaning: '照片', category: 'object' },
  { word: 'INSTRUMENT', meaning: '乐器', category: 'object' },

  // ---------- 地点 ----------
  { word: 'TOWER', meaning: '高塔', category: 'place' },
  { word: 'PIER', meaning: '码头', category: 'place' },
  { word: 'PLAZA', meaning: '广场', category: 'place' },
  { word: 'CABIN', meaning: '木屋', category: 'place' },
  { word: 'HOME', meaning: '家', category: 'place' },
  { word: 'FARM', meaning: '农场', category: 'place' },
  { word: 'CAVE', meaning: '洞穴', category: 'place' },
  { word: 'DOCK', meaning: '船坞', category: 'place' },
  { word: 'HOTEL', meaning: '旅馆', category: 'place' },
  { word: 'STAGE', meaning: '舞台', category: 'place' },
  { word: 'COURT', meaning: '球场', category: 'place' },
  { word: 'TRAIL', meaning: '小径', category: 'place' },
  { word: 'BOOTH', meaning: '摊位', category: 'place' },
  { word: 'CAMP', meaning: '营地', category: 'place' },
  { word: 'MILL', meaning: '磨坊', category: 'place' },
  { word: 'PORT', meaning: '港口', category: 'place' },
  { word: 'SHOP', meaning: '商店', category: 'place' },
  { word: 'PARK', meaning: '公园', category: 'place' },
  { word: 'MARKET', meaning: '市场', category: 'place' },
  { word: 'GARAGE', meaning: '车库', category: 'place' },
  { word: 'MUSEUM', meaning: '博物馆', category: 'place' },
  { word: 'CASTLE', meaning: '城堡', category: 'place' },
  { word: 'BRIDGE', meaning: '桥', category: 'place' },
  { word: 'TUNNEL', meaning: '隧道', category: 'place' },
  { word: 'CINEMA', meaning: '电影院', category: 'place' },
  { word: 'BAKERY', meaning: '面包店', category: 'place' },
  { word: 'CHAPEL', meaning: '小教堂', category: 'place' },
  { word: 'KIOSK', meaning: '报刊亭', category: 'place' },
  { word: 'ALLEY', meaning: '小巷', category: 'place' },
  { word: 'LIBRARY', meaning: '图书馆', category: 'place' },
  { word: 'STADIUM', meaning: '体育场', category: 'place' },
  { word: 'THEATER', meaning: '剧院', category: 'place' },
  { word: 'KITCHEN', meaning: '厨房', category: 'place' },
  { word: 'BALCONY', meaning: '阳台', category: 'place' },
  { word: 'COTTAGE', meaning: '小屋', category: 'place' },
  { word: 'VILLAGE', meaning: '村庄', category: 'place' },
  { word: 'ACADEMY', meaning: '学院', category: 'place' },
  { word: 'GALLERY', meaning: '画廊', category: 'place' },
  { word: 'FACTORY', meaning: '工厂', category: 'place' },
  { word: 'AIRPORT', meaning: '机场', category: 'place' },
  { word: 'STATION', meaning: '车站', category: 'place' },
  { word: 'BOULEVARD', meaning: '林荫大道', category: 'place' },
  { word: 'COURTYARD', meaning: '庭院', category: 'place' },
  { word: 'WORKSHOP', meaning: '工作室', category: 'place' },
  { word: 'TERRACE', meaning: '露台', category: 'place' },
  { word: 'BUNGALOW', meaning: '平房', category: 'place' },
  { word: 'TOWNHOUSE', meaning: '联排别墅', category: 'place' },
  { word: 'CATHEDRAL', meaning: '大教堂', category: 'place' },
  { word: 'RESTAURANT', meaning: '餐厅', category: 'place' },
  { word: 'UNIVERSITY', meaning: '大学', category: 'place' },
  { word: 'PLAYGROUND', meaning: '游乐场', category: 'place' },
  { word: 'MARKETPLACE', meaning: '集市', category: 'place' },
  { word: 'OBSERVATORY', meaning: '天文台', category: 'place' },
  { word: 'PLANETARIUM', meaning: '天文馆', category: 'place' },
  { word: 'LABORATORY', meaning: '实验室', category: 'place' },
  { word: 'GREENHOUSE', meaning: '温室', category: 'place' },
  { word: 'LIGHTHOUSE', meaning: '灯塔', category: 'place' },
  { word: 'SKYSCRAPER', meaning: '摩天楼', category: 'place' },
  { word: 'WATERFRONT', meaning: '滨水区', category: 'place' },
  { word: 'AMPHITHEATER', meaning: '圆形剧场', category: 'place' },
  { word: 'HEADQUARTERS', meaning: '总部', category: 'place' },
  { word: 'NEIGHBORHOOD', meaning: '街区', category: 'place' },
  { word: 'METROPOLIS', meaning: '大都市', category: 'place' },

  // ---------- 心境 ----------
  { word: 'DREAM', meaning: '梦', category: 'feeling' },
  { word: 'BRAVE', meaning: '勇敢', category: 'feeling' },
  { word: 'QUIET', meaning: '安静', category: 'feeling' },
  { word: 'SHINE', meaning: '闪耀', category: 'feeling' },
  { word: 'HAPPY', meaning: '快乐', category: 'feeling' },
  { word: 'SPARK', meaning: '火花', category: 'feeling' },
  { word: 'MAGIC', meaning: '魔法', category: 'feeling' },
  { word: 'LUCKY', meaning: '幸运', category: 'feeling' },
  { word: 'PEACE', meaning: '和平', category: 'feeling' },
  { word: 'JOLLY', meaning: '快活', category: 'feeling' },
  { word: 'CALM', meaning: '平静', category: 'feeling' },
  { word: 'WARM', meaning: '温暖', category: 'feeling' },
  { word: 'GLOW', meaning: '微光', category: 'feeling' },
  { word: 'HOPE', meaning: '希望', category: 'feeling' },
  { word: 'LOVE', meaning: '爱', category: 'feeling' },
  { word: 'ZEAL', meaning: '热忱', category: 'feeling' },
  { word: 'GENTLE', meaning: '温柔', category: 'feeling' },
  { word: 'WONDER', meaning: '惊奇', category: 'feeling' },
  { word: 'SMILE', meaning: '微笑', category: 'feeling' },
  { word: 'LAUGH', meaning: '大笑', category: 'feeling' },
  { word: 'PROUD', meaning: '骄傲', category: 'feeling' },
  { word: 'TRUST', meaning: '信任', category: 'feeling' },
  { word: 'GRACE', meaning: '优雅', category: 'feeling' },
  { word: 'HONOR', meaning: '荣誉', category: 'feeling' },
  { word: 'COURAGE', meaning: '勇气', category: 'feeling' },
  { word: 'HARMONY', meaning: '和谐', category: 'feeling' },
  { word: 'JOURNEY', meaning: '旅程', category: 'feeling' },
  { word: 'MYSTERY', meaning: '谜团', category: 'feeling' },
  { word: 'WHISPER', meaning: '低语', category: 'feeling' },
  { word: 'BALANCE', meaning: '平衡', category: 'feeling' },
  { word: 'CURIOUS', meaning: '好奇', category: 'feeling' },
  { word: 'LAUGHTER', meaning: '笑声', category: 'feeling' },
  { word: 'KINDNESS', meaning: '善意', category: 'feeling' },
  { word: 'SERENITY', meaning: '宁静', category: 'feeling' },
  { word: 'GRATITUDE', meaning: '感恩', category: 'feeling' },
  { word: 'CURIOSITY', meaning: '好奇心', category: 'feeling' },
  { word: 'HAPPINESS', meaning: '幸福', category: 'feeling' },
  { word: 'STARLIGHT', meaning: '星光', category: 'feeling' },
  { word: 'TREASURE', meaning: '宝藏', category: 'feeling' },
  { word: 'ADVENTURE', meaning: '冒险', category: 'feeling' },
  { word: 'DISCOVERY', meaning: '发现', category: 'feeling' },
  { word: 'IMAGINE', meaning: '想象', category: 'feeling' },
  { word: 'BELIEVE', meaning: '相信', category: 'feeling' },
  { word: 'FREEDOM', meaning: '自由', category: 'feeling' },
  { word: 'PASSION', meaning: '热情', category: 'feeling' },
  { word: 'PATIENCE', meaning: '耐心', category: 'feeling' },
  { word: 'FRIENDSHIP', meaning: '友谊', category: 'feeling' },
  { word: 'GENEROSITY', meaning: '慷慨', category: 'feeling' },
  { word: 'CONFIDENCE', meaning: '自信', category: 'feeling' },
  { word: 'IMAGINATION', meaning: '想象力', category: 'feeling' },
  { word: 'CELEBRATION', meaning: '庆祝', category: 'feeling' },
  { word: 'INSPIRATION', meaning: '灵感', category: 'feeling' },
  { word: 'EXPLORATION', meaning: '探索', category: 'feeling' },
  { word: 'PERSEVERANCE', meaning: '毅力', category: 'feeling' },
  { word: 'TRANQUILITY', meaning: '安宁', category: 'feeling' },
];

// ---------- 难度 ----------

export const DIFFICULTY_IDS = ['easy', 'normal', 'hard'] as const;
export type DifficultyId = (typeof DIFFICULTY_IDS)[number];

export interface DifficultyDef {
  id: DifficultyId;
  label: string;
  /** 词长下限（含）。 */
  minLength: number;
  /** 词长上限（含）。 */
  maxLength: number;
  /** 一轮的总倒计时（秒）。 */
  seconds: number;
  /** 一轮可用的提示次数。 */
  hints: number;
  blurb: string;
}

export const DIFFICULTIES: readonly DifficultyDef[] = [
  {
    id: 'easy',
    label: '轻松',
    minLength: 4,
    maxLength: 6,
    seconds: 100,
    hints: 3,
    blurb: '短词热身',
  },
  {
    id: 'normal',
    label: '标准',
    minLength: 7,
    maxLength: 9,
    seconds: 130,
    hints: 2,
    blurb: '经典长度',
  },
  {
    id: 'hard',
    label: '挑战',
    minLength: 10,
    maxLength: 12,
    seconds: 160,
    hints: 1,
    blurb: '长词硬仗',
  },
];

const DIFFICULTY_BY_ID: ReadonlyMap<DifficultyId, DifficultyDef> = new Map(
  DIFFICULTIES.map((difficulty) => [difficulty.id, difficulty]),
);

export const DEFAULT_DIFFICULTY: DifficultyId = 'normal';

export function isDifficultyId(value: unknown): value is DifficultyId {
  return typeof value === 'string' && DIFFICULTY_BY_ID.has(value as DifficultyId);
}

export function getDifficulty(id: DifficultyId): DifficultyDef {
  const difficulty = DIFFICULTY_BY_ID.get(id);
  if (!difficulty) throw new Error(`Unknown difficulty: ${id}`);
  return difficulty;
}

/** 一轮要完成的题数。 */
export const RUN_SIZE = 8;
/** 每次提示立刻扣掉的分数。 */
export const HINT_PENALTY = 15;
/** 拼对一个词额外奖励的时间（毫秒），不会超过本轮总时长。 */
export const SOLVE_TIME_BONUS_MS = 4000;

const POOLS: ReadonlyMap<DifficultyId, readonly WordEntry[]> = new Map(
  DIFFICULTIES.map((difficulty) => [
    difficulty.id,
    WORDS.filter(
      (entry) =>
        entry.word.length >= difficulty.minLength && entry.word.length <= difficulty.maxLength,
    ),
  ]),
);

/** 按难度筛选后的只读词库。 */
export function poolForDifficulty(id: DifficultyId): readonly WordEntry[] {
  return POOLS.get(id) ?? [];
}

function clampIndex(value: number, length: number): number {
  if (!Number.isFinite(value)) return 0;
  const index = Math.floor(value);
  if (index < 0) return 0;
  if (index >= length) return length - 1;
  return index;
}

function shuffleInPlace<T>(items: T[], rng: () => number): void {
  for (let index = items.length - 1; index > 0; index -= 1) {
    const swapIndex = clampIndex(rng() * (index + 1), index + 1);
    const current = items[index]!;
    items[index] = items[swapIndex]!;
    items[swapIndex] = current;
  }
}

/**
 * 从难度词库中抽出 `count` 个互不重复的词（默认整轮 8 题）。
 * `rng` 返回 [0, 1)，可注入确定性随机源；注入相同种子会得到同样的题目顺序。
 */
export function pickWords(
  difficulty: DifficultyId,
  rng: () => number = Math.random,
  count: number = RUN_SIZE,
): WordEntry[] {
  const pool = [...poolForDifficulty(difficulty)];
  if (pool.length === 0) throw new Error(`No words available for difficulty: ${difficulty}`);
  if (count <= 0) return [];
  shuffleInPlace(pool, rng);
  return pool.slice(0, Math.min(count, pool.length));
}

/**
 * 打乱一个单词的字母。
 *
 * 只要能排出不同的顺序，返回值一定不等于原词：先做随机洗牌，多次仍等于原词时
 * 退回到「整体左移一位」的确定性变换（字母不完全相同时必然产生不同排列）。
 * 单词只有一个字母或全部字母相同时只能原样返回。
 */
export function scrambleWord(raw: string, rng: () => number = Math.random): string {
  const word = raw.trim().toUpperCase();
  const letters = [...word];
  if (letters.length < 2 || new Set(letters).size < 2) return word;

  for (let attempt = 0; attempt < 24; attempt += 1) {
    const candidate = [...letters];
    shuffleInPlace(candidate, rng);
    const shuffled = candidate.join('');
    if (shuffled !== word) return shuffled;
  }

  // 确定性兜底：左移一位（首字母发生变化，必然与原词不同）。
  return `${word.slice(1)}${word.slice(0, 1)}`;
}

/** 把任意输入规整成单个 A–Z 字母；非法输入返回 null。 */
export function normalizeLetter(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim().toUpperCase();
  if (value.length !== 1) return null;
  return value >= 'A' && value <= 'Z' ? value : null;
}

// ---------- 计分 ----------

/** 与词长匹配的「达标用时」（秒），比它更快就有速度加分。 */
export function parSecondsForLength(length: number): number {
  return 2 + Math.max(1, Math.floor(length)) * 1.5;
}

/** 一个单词的基础分。 */
export function basePointsForLength(length: number): number {
  return 40 + Math.max(1, Math.floor(length)) * 8;
}

/**
 * 计算拼对单词的得分：基础分 + 速度加分 + 连击加分（按拼对前的连击数）。
 * 提示扣分由 `useHint` 即时结算，不在这里重复计算。
 */
export function scoreForWord(length: number, elapsedMs: number, comboBefore: number): number {
  const base = basePointsForLength(length);
  const elapsedSeconds = Math.max(0, elapsedMs) / 1000;
  const speed = Math.max(0, Math.round((parSecondsForLength(length) - elapsedSeconds) * 4));
  const combo = Math.max(0, Math.floor(comboBefore)) * 12;
  return base + speed + combo;
}

// ---------- 回合状态 ----------

export type RunStatus = 'idle' | 'playing' | 'won' | 'lost';

export interface AnagramOptions {
  difficulty?: DifficultyId;
  /** 随机源，返回 [0, 1)；默认 Math.random。 */
  rng?: () => number;
  /** 时钟，返回毫秒时间戳；默认 Date.now，测试可注入假时钟。 */
  now?: () => number;
  /** 直接指定整轮词条（测试用），不传则按难度抽取。 */
  entries?: readonly WordEntry[];
}

export interface TileState {
  index: number;
  letter: string;
  /** 该字母是否已被拼写区使用。 */
  used: boolean;
}

export type TypeOutcome =
  | { kind: 'appended'; letter: string; attempt: string }
  | {
      kind: 'solved';
      word: string;
      points: number;
      score: number;
      combo: number;
      solvedCount: number;
      totalWords: number;
      finished: boolean;
      timeBonusMs: number;
    }
  | { kind: 'wrong'; attempt: string; mistakes: number; combo: number }
  | {
      kind: 'ignored';
      reason: 'invalid' | 'unavailable' | 'full' | 'incomplete' | 'paused' | 'inactive';
    };

export type HintOutcome =
  | {
      kind: 'revealed';
      position: number;
      letter: string;
      hintsLeft: number;
      penalty: number;
      score: number;
    }
  | { kind: 'none'; reason: 'paused' | 'finished' | 'exhausted' | 'complete' };

/**
 * 字母重组的整轮状态机。
 *
 * 规则：
 * - 每轮 8 个单词（`RUN_SIZE`），整轮共用一个倒计时；拼对一词奖励少量时间。
 * - 打乱的字母牌可以点击或直接用键盘输入；拼满自动判定，正确进入下一题。
 * - 拼错立刻清空输入、连击清零，但可以无限重试且不扣时间。
 * - 也能拼过的字母用完后继续按会被忽略（不会出现非法输入）。
 * - 提示按从左到右的顺序揭示一个尚未揭示的字母，并立刻扣分，每轮次数有限。
 * - 倒计时归零即结束；完成后界面按得分、完成题数、最高连击结算。
 */
export class AnagramEngine {
  readonly difficulty: DifficultyDef;
  readonly words: readonly WordEntry[];

  status: RunStatus = 'idle';
  paused = false;
  score = 0;
  combo = 0;
  bestCombo = 0;
  solvedCount = 0;
  mistakes = 0;
  hintsUsed = 0;
  hintsLeft: number;

  private readonly rng: () => number;
  private readonly now: () => number;
  private attemptLetters: string[] = [];
  private revealed = new Set<number>();
  private scrambleLetters: string[] = [];
  private remaining = 0;
  private lastTickAt: number | null = null;
  private wordStartedSpentMs = 0;

  constructor(options: AnagramOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.now = options.now ?? Date.now;
    this.difficulty = getDifficulty(options.difficulty ?? DEFAULT_DIFFICULTY);

    const provided = (options.entries ?? [])
      .filter((entry) => entry.word.trim().length > 0)
      .map<WordEntry>((entry) => ({
        word: entry.word.trim().toUpperCase(),
        meaning: entry.meaning.trim(),
        category: entry.category,
      }));
    this.words = provided.length > 0 ? provided : pickWords(this.difficulty.id, this.rng);
    if (this.words.length === 0) throw new Error('Anagram requires at least one word');

    this.hintsLeft = this.difficulty.hints;
    this.remaining = this.budgetMs;
    this.loadCurrentWord();
  }

  get budgetMs(): number {
    return this.difficulty.seconds * 1000;
  }

  get totalWords(): number {
    return this.words.length;
  }

  /** 当前倒计时剩余毫秒。读取前请先调用 `update()`（或使用带 now 参数的方法）。 */
  get remainingMs(): number {
    return this.remaining;
  }

  /** 本轮已经消耗的时间（毫秒）。 */
  get elapsedMs(): number {
    return Math.max(0, this.budgetMs - this.remaining);
  }

  get currentEntry(): WordEntry {
    return this.words[Math.min(this.solvedCount, this.words.length - 1)]!;
  }

  get currentWord(): string {
    return this.currentEntry.word;
  }

  get currentMeaning(): string {
    return this.currentEntry.meaning;
  }

  get currentCategory(): WordCategory {
    return this.currentEntry.category;
  }

  get currentCategoryLabel(): string {
    return WORD_CATEGORY_LABELS[this.currentEntry.category];
  }

  /** 当前题目打乱后的字母顺序。 */
  get scramble(): readonly string[] {
    return this.scrambleLetters;
  }

  get attempt(): string {
    return this.attemptLetters.join('');
  }

  get typedLetters(): readonly string[] {
    return [...this.attemptLetters];
  }

  get revealedPositions(): readonly number[] {
    return [...this.revealed].sort((left, right) => left - right);
  }

  /** 每个位置的提示字母（未揭示为 null），供 UI 渲染提示行。 */
  get hintMask(): ReadonlyArray<string | null> {
    return [...this.currentWord].map((letter, index) => (this.revealed.has(index) ? letter : null));
  }

  get canHint(): boolean {
    return (
      this.status === 'playing' &&
      !this.paused &&
      this.hintsLeft > 0 &&
      this.revealed.size < this.currentWord.length
    );
  }

  /** 当前题目的字母牌状态：哪些字母已经被拼写区使用。 */
  tileStates(): TileState[] {
    const remainingCounts = new Map<string, number>();
    for (const letter of this.attemptLetters) {
      remainingCounts.set(letter, (remainingCounts.get(letter) ?? 0) + 1);
    }
    return this.scrambleLetters.map((letter, index) => {
      const count = remainingCounts.get(letter) ?? 0;
      if (count > 0) {
        remainingCounts.set(letter, count - 1);
        return { index, letter, used: true };
      }
      return { index, letter, used: false };
    });
  }

  /** 开始计时。只在 `idle` 状态生效。 */
  begin(now: number = this.now()): boolean {
    if (this.status !== 'idle') return false;
    this.status = 'playing';
    this.lastTickAt = now;
    return true;
  }

  /** 推进时钟；倒计时归零时把状态置为 `lost`。返回剩余毫秒。 */
  update(now: number = this.now()): number {
    if (this.status !== 'playing' || this.paused || this.lastTickAt === null) {
      return this.remaining;
    }
    const delta = now - this.lastTickAt;
    this.lastTickAt = now;
    if (delta > 0) this.remaining = Math.max(0, this.remaining - delta);
    if (this.remaining === 0) {
      this.status = 'lost';
      this.paused = false;
    }
    return this.remaining;
  }

  pause(now: number = this.now()): void {
    if (this.status !== 'playing' || this.paused) return;
    this.update(now);
    if (this.status !== 'playing') return;
    this.paused = true;
    this.lastTickAt = null;
  }

  resume(now: number = this.now()): void {
    if (this.status !== 'playing' || !this.paused) return;
    this.paused = false;
    this.lastTickAt = now;
  }

  /**
   * 输入一个字母。拼满当前单词后会立刻判定：
   * 拼对返回 `solved`（必要时已推进到下一题），拼错返回 `wrong` 并清空输入。
   */
  typeLetter(raw: unknown, now: number = this.now()): TypeOutcome {
    this.update(now);
    if (this.paused) return { kind: 'ignored', reason: 'paused' };
    if (this.status !== 'playing') return { kind: 'ignored', reason: 'inactive' };

    const letter = normalizeLetter(raw);
    if (!letter) return { kind: 'ignored', reason: 'invalid' };

    const word = this.currentWord;
    if (this.attemptLetters.length >= word.length) {
      return { kind: 'ignored', reason: 'full' };
    }
    if (this.remainingLetterCount(letter) <= 0) {
      return { kind: 'ignored', reason: 'unavailable' };
    }

    this.attemptLetters.push(letter);
    if (this.attemptLetters.length === word.length) return this.evaluate(now);
    return { kind: 'appended', letter, attempt: this.attempt };
  }

  /** 手动提交（Enter）。拼满时会判定，否则返回 `incomplete`。 */
  submit(now: number = this.now()): TypeOutcome {
    this.update(now);
    if (this.paused) return { kind: 'ignored', reason: 'paused' };
    if (this.status !== 'playing') return { kind: 'ignored', reason: 'inactive' };
    if (this.attemptLetters.length !== this.currentWord.length) {
      return { kind: 'ignored', reason: 'incomplete' };
    }
    return this.evaluate(now);
  }

  /** 删除最后一个已输入的字母，返回被删除的字母。 */
  backspace(now: number = this.now()): string | null {
    this.update(now);
    if (this.status !== 'playing' || this.paused) return null;
    return this.attemptLetters.pop() ?? null;
  }

  /** 清空当前键入的字母，返回清掉的个数。 */
  clearAttempt(now: number = this.now()): number {
    this.update(now);
    if (this.status !== 'playing' || this.paused) return 0;
    const removed = this.attemptLetters.length;
    this.attemptLetters = [];
    return removed;
  }

  /** 使用一次提示：揭示从左到右第一个未揭示的位置，并即时扣分。 */
  useHint(now: number = this.now()): HintOutcome {
    this.update(now);
    if (this.paused) return { kind: 'none', reason: 'paused' };
    if (this.status !== 'playing') return { kind: 'none', reason: 'finished' };
    if (this.hintsLeft <= 0) return { kind: 'none', reason: 'exhausted' };

    const word = this.currentWord;
    let position = -1;
    for (let index = 0; index < word.length; index += 1) {
      if (!this.revealed.has(index)) {
        position = index;
        break;
      }
    }
    if (position < 0) return { kind: 'none', reason: 'complete' };

    this.revealed.add(position);
    this.hintsLeft -= 1;
    this.hintsUsed += 1;
    const before = this.score;
    this.score = Math.max(0, this.score - HINT_PENALTY);
    return {
      kind: 'revealed',
      position,
      letter: word[position]!,
      hintsLeft: this.hintsLeft,
      penalty: before - this.score,
      score: this.score,
    };
  }

  private remainingLetterCount(letter: string): number {
    let available = 0;
    for (const char of this.currentWord) if (char === letter) available += 1;
    for (const char of this.attemptLetters) if (char === letter) available -= 1;
    return available;
  }

  private evaluate(now: number): TypeOutcome {
    const word = this.currentWord;
    const attempt = this.attempt;

    if (attempt !== word) {
      this.mistakes += 1;
      this.combo = 0;
      this.attemptLetters = [];
      return { kind: 'wrong', attempt, mistakes: this.mistakes, combo: 0 };
    }

    this.update(now);
    const elapsed = Math.max(0, this.budgetMs - this.remaining - this.wordStartedSpentMs);
    const points = scoreForWord(word.length, elapsed, this.combo);
    this.score += points;
    this.combo += 1;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    this.solvedCount += 1;
    this.attemptLetters = [];

    const finished = this.solvedCount >= this.words.length;
    let timeBonusMs = 0;
    if (finished) {
      this.status = 'won';
      this.lastTickAt = null;
      this.paused = false;
    } else {
      const beforeBonus = this.remaining;
      this.remaining = Math.min(this.budgetMs, this.remaining + SOLVE_TIME_BONUS_MS);
      timeBonusMs = this.remaining - beforeBonus;
      this.loadCurrentWord();
    }

    return {
      kind: 'solved',
      word,
      points,
      score: this.score,
      combo: this.combo,
      solvedCount: this.solvedCount,
      totalWords: this.words.length,
      finished,
      timeBonusMs,
    };
  }

  private loadCurrentWord(): void {
    const entry = this.currentEntry;
    this.scrambleLetters = [...scrambleWord(entry.word, this.rng)];
    this.attemptLetters = [];
    this.revealed = new Set<number>();
    this.wordStartedSpentMs = this.budgetMs - this.remaining;
  }
}

// ---------- 最佳成绩 ----------

export interface AnagramBest {
  /** 历史最高单轮得分。 */
  bestScore: number;
  /** 单轮最多完成题数。 */
  bestSolved: number;
  /** 单轮最高连击。 */
  bestCombo: number;
  /** 完成全部题目时的最快用时（毫秒），没有通关过为 null。 */
  bestClearMs: number | null;
  /** 累计游玩轮数。 */
  runs: number;
}

export const EMPTY_BEST: AnagramBest = Object.freeze({
  bestScore: 0,
  bestSolved: 0,
  bestCombo: 0,
  bestClearMs: null,
  runs: 0,
});

function toCount(value: unknown, max = 9_999_999): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.min(max, Math.floor(value));
}

/** 把任意持久化 JSON 清洗成合法的最佳成绩，损坏字段回落到初始值。 */
export function sanitizeBest(value: unknown): AnagramBest {
  if (!value || typeof value !== 'object') return { ...EMPTY_BEST };
  const record = value as Record<string, unknown>;
  const clearMs =
    typeof record.bestClearMs === 'number' &&
    Number.isFinite(record.bestClearMs) &&
    record.bestClearMs > 0
      ? Math.min(86_400_000, Math.round(record.bestClearMs))
      : null;
  return {
    bestScore: toCount(record.bestScore),
    bestSolved: toCount(record.bestSolved),
    bestCombo: toCount(record.bestCombo),
    bestClearMs: clearMs,
    runs: toCount(record.runs),
  };
}

export interface RunSummary {
  score: number;
  solved: number;
  bestCombo: number;
  durationMs: number;
  /** 是否完成了整轮全部题目。 */
  cleared: boolean;
}

export interface RunOutcome {
  best: AnagramBest;
  /** 本轮得分是否刷新历史最高。 */
  scoreRecord: boolean;
  /** 是否刷新了「最快通关」。 */
  clearRecord: boolean;
}

/** 一轮结束后合并最佳成绩，并报告是否刷新纪录。 */
export function applyRunResult(best: AnagramBest, summary: RunSummary): RunOutcome {
  const score = toCount(summary.score);
  const solved = toCount(summary.solved);
  const combo = toCount(summary.bestCombo);
  const duration =
    Number.isFinite(summary.durationMs) && summary.durationMs > 0
      ? Math.round(summary.durationMs)
      : 0;
  const scoreRecord = score > best.bestScore;
  const clearRecord =
    summary.cleared && duration > 0 && (best.bestClearMs === null || duration < best.bestClearMs);
  return {
    best: {
      bestScore: Math.max(best.bestScore, score),
      bestSolved: Math.max(best.bestSolved, solved),
      bestCombo: Math.max(best.bestCombo, combo),
      bestClearMs: clearRecord ? duration : best.bestClearMs,
      runs: best.runs + 1,
    },
    scoreRecord,
    clearRecord,
  };
}
