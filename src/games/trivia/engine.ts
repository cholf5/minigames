/**
 * 知识问答（trivia）纯规则引擎。
 *
 * 只负责原创题库、抽题与选项洗牌、逐题作答状态、每题计时与总计时、
 * 计分与连击、50/50 求助、结算与持久化数据清洗。
 * 不触碰 DOM、存储与音频；随机源可注入，方便在 Node 中做确定性测试。
 */

/* ------------------------------------------------------------------ *
 * 题库
 * ------------------------------------------------------------------ */

export const CATEGORY_IDS = [
  'science',
  'history',
  'geography',
  'culture',
  'tech',
  'nature',
] as const;

export type TriviaCategory = (typeof CATEGORY_IDS)[number];

export const CATEGORY_LABELS: Readonly<Record<TriviaCategory, string>> = {
  science: '科学',
  history: '历史',
  geography: '地理',
  culture: '文化',
  tech: '科技',
  nature: '自然',
};

export type CategoryFilter = 'mixed' | TriviaCategory;

export const CATEGORY_FILTERS: readonly { id: CategoryFilter; label: string; blurb: string }[] = [
  { id: 'mixed', label: '混合', blurb: '六类题目随机' },
  { id: 'science', label: '科学', blurb: '物理化学与人体' },
  { id: 'history', label: '历史', blurb: '中外历史常识' },
  { id: 'geography', label: '地理', blurb: '山河湖海与城市' },
  { id: 'culture', label: '文化', blurb: '节日艺术与音乐' },
  { id: 'tech', label: '科技', blurb: '电脑网络与发明' },
  { id: 'nature', label: '自然', blurb: '动植物与天气' },
];

export const DEFAULT_CATEGORY: CategoryFilter = 'mixed';

export function isTriviaCategory(value: unknown): value is TriviaCategory {
  return typeof value === 'string' && (CATEGORY_IDS as readonly string[]).includes(value);
}

export function isCategoryFilter(value: unknown): value is CategoryFilter {
  return value === 'mixed' || isTriviaCategory(value);
}

export function getCategoryLabel(category: CategoryFilter): string {
  if (category === 'mixed') return '混合';
  return CATEGORY_LABELS[category];
}

export interface TriviaQuestion {
  readonly id: string;
  readonly category: TriviaCategory;
  readonly prompt: string;
  /** 恰好四个选项，原文顺序；展示时会洗牌。 */
  readonly options: readonly string[];
  /** 正确选项在 `options` 中的下标（0–3）。 */
  readonly answer: number;
  /** 作答后展示的简短解释。 */
  readonly explanation: string;
}

/**
 * 原创题库：150 道通用常识题，覆盖科学、历史、地理、文化、科技、自然六类。
 *
 * 每类 25 题、每题 4 选 1，内容取自主流教材与公开常识，
 * 有意避开争议话题、敏感内容与需要时效信息（如“当前纪录”）的表述。
 */
export const QUESTION_BANK: readonly TriviaQuestion[] = [
  // ---------------- 科学 ----------------
  {
    id: 'sci-01',
    category: 'science',
    prompt: '水的化学式是下列哪一项？',
    options: ['H₂O', 'CO₂', 'O₂', 'NaCl'],
    answer: 0,
    explanation: '一个水分子由两个氢原子和一个氧原子组成，写作 H₂O。',
  },
  {
    id: 'sci-02',
    category: 'science',
    prompt: '植物进行光合作用时，主要吸收空气中的哪种气体？',
    options: ['氧气', '二氧化碳', '氮气', '氢气'],
    answer: 1,
    explanation: '光合作用吸收二氧化碳、释放氧气，同时把光能转化为化学能。',
  },
  {
    id: 'sci-03',
    category: 'science',
    prompt: '地球大气中含量最多的气体是？',
    options: ['氧气', '二氧化碳', '氮气', '氩气'],
    answer: 2,
    explanation: '氮气约占空气体积的 78%，是大气中含量最多的气体。',
  },
  {
    id: 'sci-04',
    category: 'science',
    prompt: '声音在下列哪种介质中传播得最快？',
    options: ['钢铁', '水', '空气', '真空'],
    answer: 0,
    explanation: '声音在固体中传播最快、气体中最慢，真空中则无法传播。',
  },
  {
    id: 'sci-05',
    category: 'science',
    prompt: '在标准大气压下，水的沸点是多少摄氏度？',
    options: ['80 ℃', '90 ℃', '100 ℃', '120 ℃'],
    answer: 2,
    explanation: '标准大气压下水在 100 ℃ 沸腾；气压降低时沸点也会降低。',
  },
  {
    id: 'sci-06',
    category: 'science',
    prompt: '人体面积最大的器官是？',
    options: ['皮肤', '肝脏', '肺', '大脑'],
    answer: 0,
    explanation: '皮肤覆盖全身，是人体面积最大、也是重要的屏障器官。',
  },
  {
    id: 'sci-07',
    category: 'science',
    prompt: '光在真空中的传播速度约为每秒多少？',
    options: ['约 30 万千米', '约 3 万千米', '约 300 万千米', '约 3000 千米'],
    answer: 0,
    explanation: '真空中的光速约为每秒 30 万千米，是宇宙中速度的上限。',
  },
  {
    id: 'sci-08',
    category: 'science',
    prompt: '下列物质中，属于单质的是？',
    options: ['氧气', '水', '二氧化碳', '食盐'],
    answer: 0,
    explanation: '氧气只由一种元素组成，属于单质；其余三个都是化合物。',
  },
  {
    id: 'sci-09',
    category: 'science',
    prompt: '地球上四季变化的主要原因是？',
    options: ['地轴倾斜', '地球公转速度变化', '太阳温度变化', '月球引力的影响'],
    answer: 0,
    explanation: '地轴相对公转轨道面倾斜，使各地获得的太阳辐射随季节变化。',
  },
  {
    id: 'sci-10',
    category: 'science',
    prompt: '血液中负责运输氧气的细胞是？',
    options: ['红细胞', '白细胞', '血小板', '干细胞'],
    answer: 0,
    explanation: '红细胞中的血红蛋白能结合氧气，把氧气运送到全身。',
  },
  {
    id: 'sci-11',
    category: 'science',
    prompt: '下列材料中，通常不属于导体的是？',
    options: ['橡胶', '铜', '铝', '铁'],
    answer: 0,
    explanation: '橡胶几乎不导电，常用作绝缘材料；铜、铝、铁都是良导体。',
  },
  {
    id: 'sci-12',
    category: 'science',
    prompt: '元素周期表中排在第一位的元素是？',
    options: ['氢', '氦', '锂', '碳'],
    answer: 0,
    explanation: '氢的原子序数为 1，是元素周期表中最轻的元素。',
  },
  {
    id: 'sci-13',
    category: 'science',
    prompt: '人体的正常体温大约是多少摄氏度？',
    options: ['35 ℃', '37 ℃', '39 ℃', '41 ℃'],
    answer: 1,
    explanation: '健康成人的体温通常在 36–37 ℃ 左右，会随部位和时段略有波动。',
  },
  {
    id: 'sci-14',
    category: 'science',
    prompt: '冰融化成水的过程在物理学中称为？',
    options: ['熔化', '凝固', '蒸发', '升华'],
    answer: 0,
    explanation: '固态变成液态叫熔化；液态变固态是凝固，固态直接变气态是升华。',
  },
  {
    id: 'sci-15',
    category: 'science',
    prompt: '下列能源中，属于可再生能源的是？',
    options: ['太阳能', '煤炭', '石油', '天然气'],
    answer: 0,
    explanation: '太阳能可以持续获得；煤炭、石油和天然气都是化石能源，储量有限。',
  },
  {
    id: 'sci-16',
    category: 'science',
    prompt: '一个直角等于多少度？',
    options: ['45 度', '60 度', '90 度', '180 度'],
    answer: 2,
    explanation: '两条互相垂直的直线形成直角，角度为 90 度。',
  },
  {
    id: 'sci-17',
    category: 'science',
    prompt: '圆的周长与直径的比值称为什么？',
    options: ['圆周率', '半径', '圆心角', '弧度'],
    answer: 0,
    explanation: '任意圆的周长与直径之比都等于圆周率 π，约为 3.14。',
  },
  {
    id: 'sci-18',
    category: 'science',
    prompt: '下列动物中，属于哺乳动物的是？',
    options: ['鲸', '鲨鱼', '企鹅', '鳄鱼'],
    answer: 0,
    explanation: '鲸用肺呼吸、胎生并哺乳幼崽，虽然生活在水中，却是哺乳动物。',
  },
  {
    id: 'sci-19',
    category: 'science',
    prompt: '铁生锈主要与下列哪组物质有关？',
    options: ['氧气和水', '氮气和阳光', '二氧化碳和沙子', '氢气和泥土'],
    answer: 0,
    explanation: '铁在潮湿空气中与氧气、水共同作用发生氧化，表面逐渐生成铁锈。',
  },
  {
    id: 'sci-20',
    category: 'science',
    prompt: '下列动物中，属于变温（冷血）动物的是？',
    options: ['蛇', '猫', '麻雀', '海豚'],
    answer: 0,
    explanation: '蛇的体温随环境变化，属于变温动物；其余三种都是恒温动物。',
  },
  {
    id: 'sci-21',
    category: 'science',
    prompt: '人体吸入的氧气最终被运送到哪里参与能量释放？',
    options: ['细胞', '胃', '骨骼', '皮肤表面'],
    answer: 0,
    explanation: '氧气经血液运到全身细胞，在细胞内参与呼吸作用并释放能量。',
  },
  {
    id: 'sci-22',
    category: 'science',
    prompt: '下列单位中，用来表示功率的是？',
    options: ['瓦特', '焦耳', '牛顿', '帕斯卡'],
    answer: 0,
    explanation: '瓦特是功率单位；焦耳是能量单位，牛顿是力单位，帕斯卡是压强单位。',
  },
  {
    id: 'sci-23',
    category: 'science',
    prompt: '地球自转一周大约需要多长时间？',
    options: ['24 小时', '12 小时', '30 天', '365 天'],
    answer: 0,
    explanation: '地球自转一周约 24 小时，形成昼夜交替；公转一周约 365 天。',
  },
  {
    id: 'sci-24',
    category: 'science',
    prompt: '下列液体中，通常呈碱性的是？',
    options: ['肥皂水', '食醋', '柠檬汁', '汽水'],
    answer: 0,
    explanation: '肥皂水呈弱碱性；食醋、柠檬汁和汽水都偏酸性。',
  },
  {
    id: 'sci-25',
    category: 'science',
    prompt: '声音不能在下列哪种环境中传播？',
    options: ['真空', '空气', '水', '钢铁'],
    answer: 0,
    explanation: '声音靠介质振动传播，真空中没有介质，因此无法传递声音。',
  },

  // ---------------- 历史 ----------------
  {
    id: 'his-01',
    category: 'history',
    prompt: '中国古代四大发明不包括下列哪一项？',
    options: ['地动仪', '造纸术', '指南针', '火药'],
    answer: 0,
    explanation: '四大发明是造纸术、印刷术、指南针和火药；地动仪是张衡的发明。',
  },
  {
    id: 'his-02',
    category: 'history',
    prompt: '万里长城最早在哪一朝代被大规模连接修筑？',
    options: ['秦朝', '汉朝', '唐朝', '宋朝'],
    answer: 0,
    explanation: '秦始皇统一六国后，把各国旧城墙连接起来，形成万里长城的雏形。',
  },
  {
    id: 'his-03',
    category: 'history',
    prompt: '张骞出使西域后，逐渐形成的商路被称为？',
    options: ['丝绸之路', '茶马古道', '京杭运河', '海上走廊'],
    answer: 0,
    explanation: '这条横贯欧亚的陆上商路以丝绸贸易闻名，后世称为丝绸之路。',
  },
  {
    id: 'his-04',
    category: 'history',
    prompt: '欧洲“文艺复兴”最早兴起于哪个国家？',
    options: ['意大利', '法国', '德国', '英国'],
    answer: 0,
    explanation: '文艺复兴 14 世纪首先在意大利城邦兴起，随后扩展到欧洲各地。',
  },
  {
    id: 'his-05',
    category: 'history',
    prompt: '活字印刷术的发明者是？',
    options: ['毕昇', '蔡伦', '张衡', '沈括'],
    answer: 0,
    explanation: '北宋毕昇发明了泥活字印刷术；蔡伦改进的是造纸术。',
  },
  {
    id: 'his-06',
    category: 'history',
    prompt: '中国历史上第一个统一的中央集权王朝是？',
    options: ['秦朝', '汉朝', '周朝', '唐朝'],
    answer: 0,
    explanation: '公元前 221 年秦灭六国，建立中国历史上第一个统一的中央集权王朝。',
  },
  {
    id: 'his-07',
    category: 'history',
    prompt: '古埃及金字塔最初的主要用途是？',
    options: ['法老陵墓', '粮食仓库', '王宫', '天文台'],
    answer: 0,
    explanation: '金字塔是古埃及法老的陵墓，内部安放石棺与随葬品。',
  },
  {
    id: 'his-08',
    category: 'history',
    prompt: '郑和七下西洋发生在哪个朝代？',
    options: ['明朝', '元朝', '宋朝', '清朝'],
    answer: 0,
    explanation: '明成祖时期，郑和率船队多次远航，最远到达非洲东海岸。',
  },
  {
    id: 'his-09',
    category: 'history',
    prompt: '纪传体史书《史记》的作者是？',
    options: ['司马迁', '班固', '司马光', '屈原'],
    answer: 0,
    explanation: '西汉司马迁撰写《史记》，被誉为“史家之绝唱”。',
  },
  {
    id: 'his-10',
    category: 'history',
    prompt: '哥伦布远航到达美洲发生在哪个世纪？',
    options: ['15 世纪', '13 世纪', '17 世纪', '19 世纪'],
    answer: 0,
    explanation: '1492 年哥伦布率船队横渡大西洋到达美洲，属于 15 世纪。',
  },
  {
    id: 'his-11',
    category: 'history',
    prompt: '罗马数字中的“Ⅹ”表示多少？',
    options: ['10', '5', '50', '100'],
    answer: 0,
    explanation: 'Ⅴ 表示 5，Ⅹ 表示 10，Ⅼ 表示 50，Ⅽ 表示 100。',
  },
  {
    id: 'his-12',
    category: 'history',
    prompt: '古代奥林匹克运动会起源于哪个国家？',
    options: ['希腊', '埃及', '罗马', '波斯'],
    answer: 0,
    explanation: '古代奥运会起源于古希腊的奥林匹亚，最初是祭祀宙斯的竞技活动。',
  },
  {
    id: 'his-13',
    category: 'history',
    prompt: '药物学巨著《本草纲目》的作者是？',
    options: ['李时珍', '华佗', '孙思邈', '张仲景'],
    answer: 0,
    explanation: '明代医药学家李时珍历时多年编成《本草纲目》。',
  },
  {
    id: 'his-14',
    category: 'history',
    prompt: '中国四大名著中，描写梁山好汉故事的是？',
    options: ['《水浒传》', '《西游记》', '《红楼梦》', '《三国演义》'],
    answer: 0,
    explanation: '《水浒传》讲述北宋末年梁山好汉聚义的故事。',
  },
  {
    id: 'his-15',
    category: 'history',
    prompt: '第一次工业革命首先发生在哪个国家？',
    options: ['英国', '法国', '美国', '德国'],
    answer: 0,
    explanation: '18 世纪中后期，蒸汽机与纺织机械的革新首先在英国展开。',
  },
  {
    id: 'his-16',
    category: 'history',
    prompt: '唐朝都城长安是今天的哪座城市？',
    options: ['西安', '洛阳', '北京', '南京'],
    answer: 0,
    explanation: '唐长安城位于今天的陕西西安，是当时世界著名的大都市。',
  },
  {
    id: 'his-17',
    category: 'history',
    prompt: '陆上丝绸之路最早在哪个朝代开辟？',
    options: ['汉朝', '唐朝', '明朝', '宋朝'],
    answer: 0,
    explanation: '汉武帝时期张骞出使西域，逐步开辟了陆上丝绸之路。',
  },
  {
    id: 'his-18',
    category: 'history',
    prompt: '法国大革命爆发于哪一年？',
    options: ['1789 年', '1776 年', '1848 年', '1917 年'],
    answer: 0,
    explanation: '1789 年巴黎民众攻占巴士底狱，法国大革命由此爆发。',
  },
  {
    id: 'his-19',
    category: 'history',
    prompt: '中国科举制度开始于哪个朝代？',
    options: ['隋朝', '汉朝', '唐朝', '宋朝'],
    answer: 0,
    explanation: '隋朝开始以考试选拔官员，科举制度由此逐渐成形。',
  },
  {
    id: 'his-20',
    category: 'history',
    prompt: '美国《独立宣言》发表于哪一年？',
    options: ['1776 年', '1789 年', '1812 年', '1865 年'],
    answer: 0,
    explanation: '1776 年 7 月 4 日，大陆会议通过《独立宣言》。',
  },
  {
    id: 'his-21',
    category: 'history',
    prompt: '大禹治水的传说与哪个朝代关系最密切？',
    options: ['夏朝', '商朝', '周朝', '秦朝'],
    answer: 0,
    explanation: '传说大禹治水有功，后来建立了夏朝，被视为夏的开创者。',
  },
  {
    id: 'his-22',
    category: 'history',
    prompt: '指南针在古代航海中的主要作用是？',
    options: ['辨别方向', '测量水深', '计算航速', '预测天气'],
    answer: 0,
    explanation: '指南针依靠磁性指示南北，帮助船队在看不到陆地时确定方向。',
  },
  {
    id: 'his-23',
    category: 'history',
    prompt: '中国传统“文房四宝”不包括下列哪一项？',
    options: ['铜镜', '笔', '墨', '纸'],
    answer: 0,
    explanation: '文房四宝指笔、墨、纸、砚；铜镜是古代照容的器物。',
  },
  {
    id: 'his-24',
    category: 'history',
    prompt: '著名的金字塔群主要位于哪个国家？',
    options: ['埃及', '希腊', '印度', '墨西哥'],
    answer: 0,
    explanation: '吉萨金字塔群位于埃及，是古埃及文明的代表性建筑。',
  },
  {
    id: 'his-25',
    category: 'history',
    prompt: '改良蒸汽机的瓦特来自哪个国家？',
    options: ['英国', '法国', '意大利', '荷兰'],
    answer: 0,
    explanation: '詹姆斯·瓦特是苏格兰工程师，对蒸汽机做了关键改良。',
  },

  // ---------------- 地理 ----------------
  {
    id: 'geo-01',
    category: 'geography',
    prompt: '世界上海拔最高的山峰是？',
    options: ['珠穆朗玛峰', '乔戈里峰', '富士山', '阿尔卑斯山'],
    answer: 0,
    explanation: '珠穆朗玛峰位于喜马拉雅山脉，海拔 8848.86 米，是世界最高峰。',
  },
  {
    id: 'geo-02',
    category: 'geography',
    prompt: '下列河流中，流经埃及的是？',
    options: ['尼罗河', '长江', '亚马孙河', '多瑙河'],
    answer: 0,
    explanation: '尼罗河自南向北流经埃及，注入地中海，养育了古埃及文明。',
  },
  {
    id: 'geo-03',
    category: 'geography',
    prompt: '中国面积最大的岛屿是？',
    options: ['台湾岛', '海南岛', '崇明岛', '舟山岛'],
    answer: 0,
    explanation: '台湾岛面积约 3.6 万平方千米，是中国面积最大的岛屿。',
  },
  {
    id: 'geo-04',
    category: 'geography',
    prompt: '世界上面积最大的海洋是？',
    options: ['太平洋', '大西洋', '印度洋', '北冰洋'],
    answer: 0,
    explanation: '太平洋面积约占地球海洋总面积的一半，是最大的海洋。',
  },
  {
    id: 'geo-05',
    category: 'geography',
    prompt: '赤道穿过下列哪个国家？',
    options: ['巴西', '埃及', '中国', '俄罗斯'],
    answer: 0,
    explanation: '赤道穿过巴西北部；埃及被北回归线穿过，中国和俄罗斯都在北半球中高纬。',
  },
  {
    id: 'geo-06',
    category: 'geography',
    prompt: '下列城市中，位于南半球的是？',
    options: ['悉尼', '伦敦', '巴黎', '北京'],
    answer: 0,
    explanation: '悉尼位于澳大利亚东南部，处于南半球；其余三座城市都在北半球。',
  },
  {
    id: 'geo-07',
    category: 'geography',
    prompt: '中国的首都是哪座城市？',
    options: ['北京', '上海', '广州', '西安'],
    answer: 0,
    explanation: '北京是中华人民共和国的首都，也是全国的政治与文化中心。',
  },
  {
    id: 'geo-08',
    category: 'geography',
    prompt: '世界上陆地面积最大的国家是？',
    options: ['俄罗斯', '加拿大', '中国', '美国'],
    answer: 0,
    explanation: '俄罗斯横跨欧亚两洲，陆地面积约 1700 万平方千米，居世界第一。',
  },
  {
    id: 'geo-09',
    category: 'geography',
    prompt: '撒哈拉沙漠位于哪个大洲？',
    options: ['非洲', '亚洲', '南美洲', '大洋洲'],
    answer: 0,
    explanation: '撒哈拉沙漠横贯非洲北部，是世界上最大的炎热沙漠。',
  },
  {
    id: 'geo-10',
    category: 'geography',
    prompt: '长江和黄河都发源于哪个高原？',
    options: ['青藏高原', '云贵高原', '内蒙古高原', '黄土高原'],
    answer: 0,
    explanation: '两条大河都发源于青藏高原，那里冰川与湖泊众多。',
  },
  {
    id: 'geo-11',
    category: 'geography',
    prompt: '日本位于哪个大洲？',
    options: ['亚洲', '欧洲', '非洲', '南美洲'],
    answer: 0,
    explanation: '日本是位于亚洲东部、太平洋西岸的岛国。',
  },
  {
    id: 'geo-12',
    category: 'geography',
    prompt: '下列国家中，横跨欧亚两大洲的是？',
    options: ['土耳其', '法国', '埃及', '巴西'],
    answer: 0,
    explanation: '土耳其的国土分处欧洲和亚洲，博斯普鲁斯海峡将两部分隔开。',
  },
  {
    id: 'geo-13',
    category: 'geography',
    prompt: '美国面积最大的州是？',
    options: ['阿拉斯加', '加利福尼亚', '得克萨斯', '佛罗里达'],
    answer: 0,
    explanation: '阿拉斯加面积约 171 万平方千米，是美国面积最大的州。',
  },
  {
    id: 'geo-14',
    category: 'geography',
    prompt: '世界上最深的海沟是？',
    options: ['马里亚纳海沟', '波多黎各海沟', '秘鲁海沟', '日本海沟'],
    answer: 0,
    explanation: '马里亚纳海沟最深处超过 11000 米，是已知海洋的最深处。',
  },
  {
    id: 'geo-15',
    category: 'geography',
    prompt: '中国面积最大的省级行政区是？',
    options: ['新疆', '西藏', '内蒙古', '青海'],
    answer: 0,
    explanation: '新疆维吾尔自治区面积约 166 万平方千米，居全国省级行政区首位。',
  },
  {
    id: 'geo-16',
    category: 'geography',
    prompt: '下列山脉中，常被看作亚洲与欧洲分界线的是？',
    options: ['乌拉尔山脉', '喜马拉雅山脉', '落基山脉', '安第斯山脉'],
    answer: 0,
    explanation: '乌拉尔山脉纵贯俄罗斯，是欧亚两洲的传统地理分界线。',
  },
  {
    id: 'geo-17',
    category: 'geography',
    prompt: '澳大利亚的首都是？',
    options: ['堪培拉', '悉尼', '墨尔本', '布里斯班'],
    answer: 0,
    explanation: '澳大利亚首都是堪培拉；悉尼和墨尔本虽然更出名，却不是首都。',
  },
  {
    id: 'geo-18',
    category: 'geography',
    prompt: '下列国家中，位于非洲的是？',
    options: ['肯尼亚', '巴西', '泰国', '墨西哥'],
    answer: 0,
    explanation: '肯尼亚位于非洲东部，赤道穿过其国土。',
  },
  {
    id: 'geo-19',
    category: 'geography',
    prompt: '世界上最大的炎热沙漠是？',
    options: ['撒哈拉沙漠', '戈壁沙漠', '塔克拉玛干沙漠', '阿拉伯沙漠'],
    answer: 0,
    explanation: '撒哈拉沙漠面积约 900 万平方千米，是最大的炎热沙漠。',
  },
  {
    id: 'geo-20',
    category: 'geography',
    prompt: '苏伊士运河连接的是哪两片海域？',
    options: ['地中海和红海', '地中海和黑海', '红海和阿拉伯海', '大西洋和太平洋'],
    answer: 0,
    explanation: '苏伊士运河穿过埃及地峡，连接地中海与红海，贯通欧亚航线。',
  },
  {
    id: 'geo-21',
    category: 'geography',
    prompt: '中国最长的河流是？',
    options: ['长江', '黄河', '珠江', '黑龙江'],
    answer: 0,
    explanation: '长江全长约 6300 千米，是中国第一长河、世界第三长河。',
  },
  {
    id: 'geo-22',
    category: 'geography',
    prompt: '北极地区表面主要被什么覆盖？',
    options: ['海冰', '森林', '草原', '沙丘'],
    answer: 0,
    explanation: '北极中心是北冰洋，海面常年覆盖着浮冰与海冰。',
  },
  {
    id: 'geo-23',
    category: 'geography',
    prompt: '法国的首都是哪座城市？',
    options: ['巴黎', '罗马', '柏林', '马德里'],
    answer: 0,
    explanation: '巴黎是法国首都；罗马、柏林、马德里分别是意大利、德国、西班牙的首都。',
  },
  {
    id: 'geo-24',
    category: 'geography',
    prompt: '中国现存规模最大的古代防御工程是？',
    options: ['长城', '故宫', '兵马俑', '都江堰'],
    answer: 0,
    explanation: '长城绵延万里，是中国古代规模最大的军事防御工程。',
  },
  {
    id: 'geo-25',
    category: 'geography',
    prompt: '世界上最深的湖泊是？',
    options: ['贝加尔湖', '里海', '苏必利尔湖', '维多利亚湖'],
    answer: 0,
    explanation: '贝加尔湖最深处超过 1600 米，是世界上最深的湖泊。',
  },

  // ---------------- 文化 ----------------
  {
    id: 'cul-01',
    category: 'culture',
    prompt: '中国农历新年通常被称为什么节？',
    options: ['春节', '中秋节', '端午节', '元宵节'],
    answer: 0,
    explanation: '农历正月初一是春节，是中国最重要的传统节日之一。',
  },
  {
    id: 'cul-02',
    category: 'culture',
    prompt: '端午节最具代表性的传统活动是？',
    options: ['赛龙舟', '赏月', '登高', '贴春联'],
    answer: 0,
    explanation: '端午节有赛龙舟、吃粽子等习俗，相传与纪念屈原有关。',
  },
  {
    id: 'cul-03',
    category: 'culture',
    prompt: '中秋节的传统食物是？',
    options: ['月饼', '粽子', '汤圆', '饺子'],
    answer: 0,
    explanation: '中秋赏月吃月饼，象征团圆；粽子属于端午，汤圆常用于元宵。',
  },
  {
    id: 'cul-04',
    category: 'culture',
    prompt: '名画《蒙娜丽莎》的作者是？',
    options: ['达·芬奇', '米开朗基罗', '梵高', '莫奈'],
    answer: 0,
    explanation: '《蒙娜丽莎》是意大利文艺复兴艺术家列奥纳多·达·芬奇的作品。',
  },
  {
    id: 'cul-05',
    category: 'culture',
    prompt: '音乐家贝多芬出生于哪个国家？',
    options: ['德国', '奥地利', '法国', '意大利'],
    answer: 0,
    explanation: '贝多芬出生于德国波恩，后来长期在维也纳生活与创作。',
  },
  {
    id: 'cul-06',
    category: 'culture',
    prompt: '京剧属于中国的哪种艺术形式？',
    options: ['戏曲', '书法', '绘画', '雕塑'],
    answer: 0,
    explanation: '京剧融合唱、念、做、打，是中国传统戏曲的代表剧种之一。',
  },
  {
    id: 'cul-07',
    category: 'culture',
    prompt: '下列乐器中，属于中国传统民族乐器的是？',
    options: ['二胡', '小提琴', '钢琴', '长笛'],
    answer: 0,
    explanation: '二胡是传统的拉弦乐器；小提琴、钢琴、长笛都源自西方。',
  },
  {
    id: 'cul-08',
    category: 'culture',
    prompt: '西方古典音乐中的“交响曲”通常由什么演奏？',
    options: ['管弦乐队', '独奏钢琴', '无伴奏合唱', '爵士四重奏'],
    answer: 0,
    explanation: '交响曲通常由包含弦乐、管乐和打击乐的管弦乐队演奏。',
  },
  {
    id: 'cul-09',
    category: 'culture',
    prompt: '日本传统服饰的名称是？',
    options: ['和服', '韩服', '旗袍', '纱丽'],
    answer: 0,
    explanation: '和服是日本的传统服饰；韩服、旗袍、纱丽分别来自朝鲜半岛、中国和南亚。',
  },
  {
    id: 'cul-10',
    category: 'culture',
    prompt: '下列传统节日中，与赏月习俗关系最密切的是？',
    options: ['中秋节', '端午节', '清明节', '植树节'],
    answer: 0,
    explanation: '中秋之夜月亮最圆，赏月、吃月饼是延续千年的习俗。',
  },
  {
    id: 'cul-11',
    category: 'culture',
    prompt: '中国画中以山川自然景色为主要题材的画种是？',
    options: ['山水画', '肖像画', '静物画', '漫画'],
    answer: 0,
    explanation: '山水画以山、水、云、树等自然景观为题材，是中国画的重要门类。',
  },
  {
    id: 'cul-12',
    category: 'culture',
    prompt: '下列作品中，属于莎士比亚戏剧的是？',
    options: ['《哈姆雷特》', '《战争与和平》', '《悲惨世界》', '《百年孤独》'],
    answer: 0,
    explanation: '《哈姆雷特》是莎士比亚的悲剧代表作，其余三部都是长篇小说。',
  },
  {
    id: 'cul-13',
    category: 'culture',
    prompt: '元宵节是农历的哪一天？',
    options: ['正月十五', '五月初五', '八月十五', '九月初九'],
    answer: 0,
    explanation: '农历正月十五是元宵节，又称上元节；五月初五端午、八月十五中秋。',
  },
  {
    id: 'cul-14',
    category: 'culture',
    prompt: '十二生肖中排在第一位的是？',
    options: ['鼠', '牛', '虎', '龙'],
    answer: 0,
    explanation: '十二生肖依次为鼠、牛、虎、兔、龙、蛇、马、羊、猴、鸡、狗、猪。',
  },
  {
    id: 'cul-15',
    category: 'culture',
    prompt: '弗拉门戈舞起源于哪个国家？',
    options: ['西班牙', '法国', '巴西', '意大利'],
    answer: 0,
    explanation: '弗拉门戈融合歌唱、舞蹈与吉他，起源于西班牙南部的安达卢西亚。',
  },
  {
    id: 'cul-16',
    category: 'culture',
    prompt: '中国传统乐器古筝属于哪一类乐器？',
    options: ['弦乐器', '管乐器', '打击乐器', '键盘乐器'],
    answer: 0,
    explanation: '古筝通过拨动琴弦发声，属于弹拨类弦乐器。',
  },
  {
    id: 'cul-17',
    category: 'culture',
    prompt: '以母语使用人数计算，世界上使用人数最多的语言是？',
    options: ['汉语', '英语', '西班牙语', '印地语'],
    answer: 0,
    explanation: '汉语拥有最多的母语使用者；英语则在使用范围上最广。',
  },
  {
    id: 'cul-18',
    category: 'culture',
    prompt: '动画电影《千与千寻》的导演是？',
    options: ['宫崎骏', '黑泽明', '斯皮尔伯格', '蒂姆·伯顿'],
    answer: 0,
    explanation: '《千与千寻》由日本动画导演宫崎骏执导，曾获奥斯卡最佳动画长片奖。',
  },
  {
    id: 'cul-19',
    category: 'culture',
    prompt: '咖啡树原产于哪个大洲？',
    options: ['非洲', '欧洲', '亚洲', '北美洲'],
    answer: 0,
    explanation: '咖啡树原产于非洲埃塞俄比亚一带，后来才传播到世界各地。',
  },
  {
    id: 'cul-20',
    category: 'culture',
    prompt: '《西游记》中的主角之一、会七十二变的是？',
    options: ['孙悟空', '诸葛亮', '林黛玉', '武松'],
    answer: 0,
    explanation: '孙悟空是《西游记》的核心角色，保护唐僧西天取经。',
  },
  {
    id: 'cul-21',
    category: 'culture',
    prompt: '万圣节前夜是每年的哪一天？',
    options: ['10 月 31 日', '12 月 25 日', '1 月 1 日', '11 月 11 日'],
    answer: 0,
    explanation: '万圣节是 11 月 1 日，10 月 31 日的前夜最热闹，常举行化装活动。',
  },
  {
    id: 'cul-22',
    category: 'culture',
    prompt: '围棋起源于哪个国家？',
    options: ['中国', '日本', '韩国', '印度'],
    answer: 0,
    explanation: '围棋起源于中国，后传入日本、韩国等地，成为东亚共同的棋类文化。',
  },
  {
    id: 'cul-23',
    category: 'culture',
    prompt: '京剧脸谱中，红色通常象征什么性格？',
    options: ['忠勇', '奸诈', '悲伤', '恐惧'],
    answer: 0,
    explanation: '京剧脸谱以色彩示意性格，红脸多代表忠勇，白脸多代表奸诈。',
  },
  {
    id: 'cul-24',
    category: 'culture',
    prompt: '下列舞蹈中，以足尖技巧著称的是？',
    options: ['芭蕾', '街舞', '拉丁舞', '民族舞'],
    answer: 0,
    explanation: '芭蕾舞者常穿足尖鞋表演，足尖技巧是古典芭蕾的标志之一。',
  },
  {
    id: 'cul-25',
    category: 'culture',
    prompt: '名画《向日葵》系列出自哪位画家之手？',
    options: ['梵高', '莫奈', '毕加索', '达利'],
    answer: 0,
    explanation: '荷兰后印象派画家文森特·梵高创作了著名的《向日葵》系列。',
  },

  // ---------------- 科技 ----------------
  {
    id: 'tec-01',
    category: 'tech',
    prompt: '计算机中，1 字节（Byte）等于多少位（bit）？',
    options: ['8 位', '4 位', '16 位', '32 位'],
    answer: 0,
    explanation: '1 字节由 8 个二进制位组成，是计算机存储的基本单位之一。',
  },
  {
    id: 'tec-02',
    category: 'tech',
    prompt: '万维网的英文缩写是？',
    options: ['WWW', 'LAN', 'CPU', 'USB'],
    answer: 0,
    explanation: 'WWW 是 World Wide Web 的缩写；LAN 指局域网，CPU 是处理器。',
  },
  {
    id: 'tec-03',
    category: 'tech',
    prompt: '下列设备中，属于输入设备的是？',
    options: ['键盘', '显示器', '打印机', '音箱'],
    answer: 0,
    explanation: '键盘把字符和指令输入计算机；显示器、打印机和音箱都是输出设备。',
  },
  {
    id: 'tec-04',
    category: 'tech',
    prompt: '智能手机中常用的卫星定位系统缩写是？',
    options: ['GPS', 'PDF', 'CPU', 'RAM'],
    answer: 0,
    explanation: 'GPS 是全球定位系统的缩写，手机借助卫星信号确定位置。',
  },
  {
    id: 'tec-05',
    category: 'tech',
    prompt: '下列编程语言中，以“蟒蛇”命名的是？',
    options: ['Python', 'Java', 'Ruby', 'Swift'],
    answer: 0,
    explanation: 'Python 的名字来自喜剧团体“蒙提·派森”，标志也是一条蛇。',
  },
  {
    id: 'tec-06',
    category: 'tech',
    prompt: '计算机的 CPU 中文通常称作？',
    options: ['中央处理器', '内存', '硬盘', '显卡'],
    answer: 0,
    explanation: 'CPU 即中央处理器，负责执行指令与运算，被比作计算机的大脑。',
  },
  {
    id: 'tec-07',
    category: 'tech',
    prompt: '下列技术中，属于无线局域网技术的是？',
    options: ['Wi-Fi', 'USB', 'HDMI', '以太网'],
    answer: 0,
    explanation: 'Wi-Fi 通过无线电波连接局域网；USB、HDMI 和以太网都需要线缆。',
  },
  {
    id: 'tec-08',
    category: 'tech',
    prompt: '二进制计数只使用哪两个数字？',
    options: ['0 和 1', '1 和 2', '0 和 9', '2 和 3'],
    answer: 0,
    explanation: '二进制以 2 为基数，只用 0 和 1 两个数码表示所有数值。',
  },
  {
    id: 'tec-09',
    category: 'tech',
    prompt: 'Android 操作系统最初由哪家公司主导开发？',
    options: ['谷歌', '苹果', '微软', '亚马逊'],
    answer: 0,
    explanation: 'Android 由安迪·鲁宾团队创建，后被谷歌收购并持续主导开发。',
  },
  {
    id: 'tec-10',
    category: 'tech',
    prompt: '“HTTP”中的第一个字母 H 代表什么？',
    options: ['Hypertext', 'Hardware', 'Host', 'High'],
    answer: 0,
    explanation: 'HTTP 是 HyperText Transfer Protocol 的缩写，即超文本传输协议。',
  },
  {
    id: 'tec-11',
    category: 'tech',
    prompt: '常见的 3D 打印机主要通过什么方式制造物体？',
    options: ['逐层堆积材料', '整体切割金属', '高温注塑成型', '激光雕刻表面'],
    answer: 0,
    explanation: '3D 打印属于增材制造，把材料一层层堆叠成三维实体。',
  },
  {
    id: 'tec-12',
    category: 'tech',
    prompt: '下列设备中，不属于存储设备的是？',
    options: ['显示器', '硬盘', 'U 盘', '光盘'],
    answer: 0,
    explanation: '显示器负责显示画面；硬盘、U 盘和光盘都可以保存数据。',
  },
  {
    id: 'tec-13',
    category: 'tech',
    prompt: '“人工智能”的英文缩写是？',
    options: ['AI', 'AR', 'VR', 'IoT'],
    answer: 0,
    explanation:
      'AI 是 Artificial Intelligence 的缩写；AR、VR、IoT 分别指增强现实、虚拟现实和物联网。',
  },
  {
    id: 'tec-14',
    category: 'tech',
    prompt: '电动汽车常用的储能装置是？',
    options: ['锂电池', '汽油箱', '蒸汽锅炉', '飞轮'],
    answer: 0,
    explanation: '锂电池能量密度较高、可反复充放电，是电动汽车的主流储能方案。',
  },
  {
    id: 'tec-15',
    category: 'tech',
    prompt: '下列网络接入方式中，通常速度最快的是？',
    options: ['光纤', '拨号上网', '2G 移动网络', '蓝牙'],
    answer: 0,
    explanation: '光纤以光信号传输，带宽和速度都远高于拨号、早期移动网络与蓝牙。',
  },
  {
    id: 'tec-16',
    category: 'tech',
    prompt: '二维码中的黑白方块主要用来表示什么？',
    options: ['数据', '图片', '声音', '视频'],
    answer: 0,
    explanation: '二维码把文本、网址等数据编码成黑白图形，扫描后还原为信息。',
  },
  {
    id: 'tec-17',
    category: 'tech',
    prompt: '计算机病毒通常通过什么途径传播？',
    options: ['网络和文件', '空气', '阳光', '声音'],
    answer: 0,
    explanation: '计算机病毒是恶意程序，借助网络下载、邮件附件和移动存储等传播。',
  },
  {
    id: 'tec-18',
    category: 'tech',
    prompt: '下列哪项是云计算的典型特点？',
    options: [
      '按需使用网络上的计算资源',
      '必须在本机安装全部软件',
      '只能在单机环境运行',
      '完全不需要网络',
    ],
    answer: 0,
    explanation: '云计算把计算和存储放在远程数据中心，用户按需通过网络使用。',
  },
  {
    id: 'tec-19',
    category: 'tech',
    prompt: '“蓝牙”技术主要用于什么？',
    options: ['短距离无线通信', '长距离卫星通信', '有线电力传输', '图像扫描'],
    answer: 0,
    explanation: '蓝牙适合耳机、音箱、手环等设备之间的短距离低功耗无线连接。',
  },
  {
    id: 'tec-20',
    category: 'tech',
    prompt: '衡量屏幕分辨率的常用单位是？',
    options: ['像素', '瓦特', '赫兹', '安培'],
    answer: 0,
    explanation: '分辨率用像素数量表示，如 1920×1080；瓦特、赫兹、安培是其他物理量的单位。',
  },
  {
    id: 'tec-21',
    category: 'tech',
    prompt: '机器人中的“传感器”主要起什么作用？',
    options: ['感知环境', '储存食物', '提供燃料', '装饰外观'],
    answer: 0,
    explanation: '传感器把光线、距离、温度等环境信息转换为电信号，供机器人判断。',
  },
  {
    id: 'tec-22',
    category: 'tech',
    prompt: '互联网中用来定位网站的字符串通常称为？',
    options: ['网址', '密码', '邮政编码', '校验码'],
    answer: 0,
    explanation: '网址（域名或 URL）指向网络上的具体资源，浏览器据此访问网站。',
  },
  {
    id: 'tec-23',
    category: 'tech',
    prompt: '目前商业核电站主要利用哪种核反应释放能量？',
    options: ['核裂变', '核聚变', '化学反应', '燃烧煤炭'],
    answer: 0,
    explanation: '核电站利用重原子核裂变释放的热量产生蒸汽，推动汽轮机发电。',
  },
  {
    id: 'tec-24',
    category: 'tech',
    prompt: '电脑键盘上的“Enter”键通常表示？',
    options: ['确认', '删除', '复制', '撤销'],
    answer: 0,
    explanation: 'Enter 键用于确认输入或换行；删除、复制、撤销另有专用快捷键。',
  },
  {
    id: 'tec-25',
    category: 'tech',
    prompt: '下列操作系统中，属于开源软件的是？',
    options: ['Linux', 'Windows', 'macOS', 'iOS'],
    answer: 0,
    explanation: 'Linux 内核及多数发行版开源可自由修改；Windows、macOS、iOS 都是闭源商业系统。',
  },

  // ---------------- 自然 ----------------
  {
    id: 'nat-01',
    category: 'nature',
    prompt: '大熊猫的主要食物是？',
    options: ['竹子', '鱼', '昆虫', '坚果'],
    answer: 0,
    explanation: '大熊猫的食谱以竹子为主，也会少量取食其他植物。',
  },
  {
    id: 'nat-02',
    category: 'nature',
    prompt: '蜜蜂主要通过什么方式向同伴传递蜜源位置？',
    options: ['舞蹈', '叫声', '颜色变化', '触碰'],
    answer: 0,
    explanation: '蜜蜂用“摇摆舞”等舞蹈动作，把蜜源的方向和距离告诉同伴。',
  },
  {
    id: 'nat-03',
    category: 'nature',
    prompt: '下列动物中，有冬眠习性的通常是？',
    options: ['熊', '老虎', '长颈鹿', '企鹅'],
    answer: 0,
    explanation: '部分熊类会在冬季进入洞穴降低代谢，度过食物匮乏的寒冷季节。',
  },
  {
    id: 'nat-04',
    category: 'nature',
    prompt: '树木的年轮通常一年增加几圈？',
    options: ['1 圈', '2 圈', '4 圈', '12 圈'],
    answer: 0,
    explanation: '温带树木每个生长季形成一圈木质部，因此年轮通常一年一圈。',
  },
  {
    id: 'nat-05',
    category: 'nature',
    prompt: '下列鸟类中，不会飞的是？',
    options: ['企鹅', '麻雀', '老鹰', '燕子'],
    answer: 0,
    explanation: '企鹅的翅膀演化成鳍状肢，适合游泳而不适合飞行。',
  },
  {
    id: 'nat-06',
    category: 'nature',
    prompt: '蝴蝶的一生通常经历几个主要发育阶段？',
    options: ['4 个', '2 个', '3 个', '5 个'],
    answer: 0,
    explanation: '蝴蝶经历卵、幼虫、蛹、成虫四个阶段，属于完全变态发育。',
  },
  {
    id: 'nat-07',
    category: 'nature',
    prompt: '仙人掌身上的刺其实是它退化的？',
    options: ['叶子', '花', '根', '果实'],
    answer: 0,
    explanation: '为减少水分蒸发，仙人掌的叶子退化成刺，光合作用主要由绿色茎完成。',
  },
  {
    id: 'nat-08',
    category: 'nature',
    prompt: '下列动物中，生活在海洋中的是？',
    options: ['海豚', '骆驼', '松鼠', '野兔'],
    answer: 0,
    explanation: '海豚是生活在海洋中的哺乳动物，用肺呼吸、靠回声定位捕食。',
  },
  {
    id: 'nat-09',
    category: 'nature',
    prompt: '植物的根主要吸收什么？',
    options: ['水和无机盐', '阳光', '氧气', '二氧化碳'],
    answer: 0,
    explanation: '根从土壤中吸收水分和溶解的无机盐，并通过导管运往茎和叶。',
  },
  {
    id: 'nat-10',
    category: 'nature',
    prompt: '下列自然现象中，与地球磁场关系最直接的是？',
    options: ['极光', '彩虹', '海市蜃楼', '霜'],
    answer: 0,
    explanation: '太阳带电粒子沿地球磁力线运动，在高纬度高层大气中激发极光。',
  },
  {
    id: 'nat-11',
    category: 'nature',
    prompt: '青蛙的幼体通常被称为什么？',
    options: ['蝌蚪', '幼虫', '幼蛙', '鱼苗'],
    answer: 0,
    explanation: '青蛙的卵孵化成蝌蚪，蝌蚪用鳃呼吸，经过变态发育才成为成蛙。',
  },
  {
    id: 'nat-12',
    category: 'nature',
    prompt: '下列动物中，属于群居昆虫的是？',
    options: ['蚂蚁', '蜘蛛', '蜗牛', '蚯蚓'],
    answer: 0,
    explanation: '蚂蚁有明确分工，组成庞大的群体共同生活；蜘蛛、蜗牛、蚯蚓多独居。',
  },
  {
    id: 'nat-13',
    category: 'nature',
    prompt: '许多树叶在秋天变黄或变红，主要原因是？',
    options: ['叶绿素减少', '被昆虫咬伤', '缺少二氧化碳', '树皮脱落'],
    answer: 0,
    explanation: '气温下降后叶绿素分解，原本被掩盖的类胡萝卜素等色素显现出来。',
  },
  {
    id: 'nat-14',
    category: 'nature',
    prompt: '晴好天气里常见的、像棉花团一样的云是？',
    options: ['积云', '雨层云', '雷雨云', '层云'],
    answer: 0,
    explanation: '积云底部平坦、顶部蓬松，常见于晴朗天气，因此又叫晴天云。',
  },
  {
    id: 'nat-15',
    category: 'nature',
    prompt: '世界上体型最大的哺乳动物是？',
    options: ['蓝鲸', '大象', '长颈鹿', '河马'],
    answer: 0,
    explanation: '蓝鲸体长可达 30 米、体重超过 100 吨，是已知最大的动物。',
  },
  {
    id: 'nat-16',
    category: 'nature',
    prompt: '下列动物中，用育儿袋哺育幼崽的是？',
    options: ['袋鼠', '斑马', '狮子', '猴子'],
    answer: 0,
    explanation: '袋鼠是有袋类动物，早产的幼崽爬进育儿袋继续发育。',
  },
  {
    id: 'nat-17',
    category: 'nature',
    prompt: '海水潮汐现象主要由什么引起？',
    options: ['月球和太阳的引力', '地球自转的速度变化', '海底火山', '季风'],
    answer: 0,
    explanation: '月球与太阳的引力使海水周期性涨落，形成潮汐。',
  },
  {
    id: 'nat-18',
    category: 'nature',
    prompt: '下列生物中，属于真菌的是？',
    options: ['蘑菇', '苔藓', '蕨类', '海藻'],
    answer: 0,
    explanation: '蘑菇是真菌，靠菌丝吸收养分；苔藓、蕨类与海藻都不是真菌。',
  },
  {
    id: 'nat-19',
    category: 'nature',
    prompt: '骆驼的驼峰主要储存什么？',
    options: ['脂肪', '水', '盐', '糖'],
    answer: 0,
    explanation: '驼峰储存的是脂肪，可在食物匮乏时分解供能，并产生少量水分。',
  },
  {
    id: 'nat-20',
    category: 'nature',
    prompt: '雪花通常呈现哪种对称性？',
    options: ['六重对称', '四重对称', '三重对称', '完全无对称'],
    answer: 0,
    explanation: '冰晶沿六方晶格生长，因此雪花多呈现六角或六重对称的花纹。',
  },
  {
    id: 'nat-21',
    category: 'nature',
    prompt: '下列动物中，能利用回声定位的是？',
    options: ['蝙蝠', '兔子', '马', '羊'],
    answer: 0,
    explanation: '蝙蝠发出超声波并接收回声，据此判断障碍物和猎物的位置。',
  },
  {
    id: 'nat-22',
    category: 'nature',
    prompt: '绿色植物吸收二氧化碳、释放氧气的过程称为？',
    options: ['光合作用', '呼吸作用', '蒸腾作用', '分解作用'],
    answer: 0,
    explanation: '光合作用利用光能把二氧化碳和水合成有机物，同时释放氧气。',
  },
  {
    id: 'nat-23',
    category: 'nature',
    prompt: '北半球一年中白昼最长的季节是？',
    options: ['夏季', '春季', '秋季', '冬季'],
    answer: 0,
    explanation: '北半球夏至前后太阳高度最高、白昼最长，因此夏季白昼时间最长。',
  },
  {
    id: 'nat-24',
    category: 'nature',
    prompt: '海洋深处常见的环境特点是？',
    options: ['黑暗且高压', '明亮且高温', '干燥且低温', '充满阳光'],
    answer: 0,
    explanation: '阳光难以穿透深水，深海光线微弱，且水压随深度显著增大。',
  },
  {
    id: 'nat-25',
    category: 'nature',
    prompt: '下列动物中，属于卵生哺乳动物的是？',
    options: ['鸭嘴兽', '狗', '猫', '鲸'],
    answer: 0,
    explanation: '鸭嘴兽是少数卵生哺乳动物之一，靠乳汁哺育幼崽。',
  },
];

/* ------------------------------------------------------------------ *
 * 回合准备：抽题与选项洗牌
 * ------------------------------------------------------------------ */

export const QUESTIONS_PER_ROUND = 10;
export const QUESTION_TIME_MS = 15_000;
export const BASE_POINTS = 100;
export const MAX_SPEED_BONUS = 60;
export const LIFELINE_LIMIT = 2;
export const OPTION_LABELS = ['A', 'B', 'C', 'D'] as const;

function clampUnit(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 0.9999999999) return 0.9999999999;
  return value;
}

function randomIndex(rng: () => number, length: number): number {
  if (length <= 0) return 0;
  return Math.floor(clampUnit(rng()) * length);
}

/** Fisher–Yates 洗牌，返回新数组，不修改输入。 */
export function shuffle<T>(items: readonly T[], rng: () => number = Math.random): T[] {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swap = randomIndex(rng, index + 1);
    const current = result[index]!;
    result[index] = result[swap]!;
    result[swap] = current;
  }
  return result;
}

export interface RoundQuestion {
  readonly question: TriviaQuestion;
  /** 展示顺序：第 i 个展示项来自原题 `order[i]` 号选项。 */
  readonly order: readonly number[];
  /** 洗牌后的选项文本（展示顺序）。 */
  readonly options: readonly string[];
  /** 正确选项在展示顺序中的下标。 */
  readonly answerIndex: number;
}

export function createRoundQuestion(
  question: TriviaQuestion,
  rng: () => number = Math.random,
): RoundQuestion {
  const order = shuffle(
    question.options.map((_, index) => index),
    rng,
  );
  const options = order.map((originalIndex) => question.options[originalIndex]!);
  const answerIndex = order.indexOf(question.answer);
  return { question, order, options, answerIndex };
}

export interface BuildRoundOptions {
  category?: CategoryFilter;
  count?: number;
  bank?: readonly TriviaQuestion[];
  rng?: () => number;
}

/** 按类别从题库中抽出不重复的题目，并为每题洗牌选项。 */
export function buildRound(options: BuildRoundOptions = {}): RoundQuestion[] {
  const bank = options.bank ?? QUESTION_BANK;
  const category = options.category ?? DEFAULT_CATEGORY;
  const rng = options.rng ?? Math.random;
  const count = Math.max(0, Math.floor(options.count ?? QUESTIONS_PER_ROUND));
  const pool = category === 'mixed' ? bank : bank.filter((item) => item.category === category);
  const picked = shuffle(pool, rng).slice(0, Math.min(count, pool.length));
  return picked.map((question) => createRoundQuestion(question, rng));
}

/* ------------------------------------------------------------------ *
 * 计分
 * ------------------------------------------------------------------ */

/** 连击倍率：1 连为 1 倍，之后每多连一次 +0.25，最高 2 倍。 */
export function comboMultiplier(combo: number): number {
  const safe = Number.isFinite(combo) ? Math.max(1, Math.floor(combo)) : 1;
  return 1 + Math.min(4, safe - 1) * 0.25;
}

/** 答对一题的得分：基础分 + 按剩余时间计算的速度奖励，再乘以连击倍率。 */
export function scoreAnswer(timeLeftMs: number, combo: number): number {
  const left = Number.isFinite(timeLeftMs)
    ? Math.max(0, Math.min(QUESTION_TIME_MS, timeLeftMs))
    : 0;
  const speedBonus = Math.round((MAX_SPEED_BONUS * left) / QUESTION_TIME_MS);
  return Math.round((BASE_POINTS + speedBonus) * comboMultiplier(combo));
}

/* ------------------------------------------------------------------ *
 * 回合状态机
 * ------------------------------------------------------------------ */

export type EngineStatus = 'ready' | 'playing' | 'feedback' | 'finished';
export type AnswerKind = 'correct' | 'wrong' | 'timeout';

export interface AnswerRecord {
  readonly questionId: string;
  readonly category: TriviaCategory;
  readonly prompt: string;
  /** 玩家选择的展示下标；超时为 null。 */
  readonly selectedIndex: number | null;
  readonly correctIndex: number;
  readonly selectedAnswer: string | null;
  readonly correctAnswer: string;
  readonly kind: AnswerKind;
  readonly points: number;
  /** 本题结束后的连击数（答错或超时为 0）。 */
  readonly combo: number;
  readonly timeLeftMs: number;
  readonly timeSpentMs: number;
}

export interface AnswerOutcome {
  readonly kind: AnswerKind;
  readonly selectedIndex: number | null;
  readonly correctIndex: number;
  readonly points: number;
  readonly combo: number;
  readonly timeLeftMs: number;
  readonly score: number;
}

export type AnswerResult =
  | AnswerOutcome
  | {
      readonly kind: 'ignored';
      readonly reason: 'not-playing' | 'paused' | 'invalid' | 'eliminated';
    };

export type LifelineResult =
  | {
      readonly kind: 'eliminated';
      readonly removed: readonly number[];
      readonly lifelinesLeft: number;
    }
  | { readonly kind: 'noop'; readonly reason: 'not-playing' | 'paused' | 'used' | 'exhausted' };

export type NextResult = 'next' | 'finished' | 'ignored';

export interface TriviaEngineOptions {
  rng?: () => number;
  category?: CategoryFilter;
  count?: number;
  /** 指定题目（测试 / 复盘用），会按传入顺序使用。 */
  questions?: readonly TriviaQuestion[];
}

export interface TriviaSummary {
  readonly score: number;
  readonly total: number;
  readonly correctCount: number;
  readonly bestCombo: number;
  readonly accuracy: number;
  readonly totalTimeMs: number;
  readonly answers: readonly AnswerRecord[];
}

/**
 * 一局知识问答的状态机。
 *
 * - `ready` 时尚未开始；`start(now)` 后进入 `playing`。
 * - 每道题有 15 秒作答时间；`answer(...)` 或 `expireIfNeeded(...)` 后进入 `feedback`。
 * - `next(now)` 推进到下一题；最后一题结束后进入 `finished`。
 * - `pause(now)` / `resume(now)` 冻结计时并锁定作答，暂停区间不计入总用时。
 */
export class TriviaEngine {
  readonly category: CategoryFilter;
  readonly questions: readonly RoundQuestion[];
  index = 0;
  score = 0;
  combo = 0;
  bestCombo = 0;
  correctCount = 0;
  lifelinesLeft = LIFELINE_LIMIT;
  lifelineUsedThisQuestion = false;
  status: EngineStatus = 'ready';
  selectedIndex: number | null = null;
  eliminated: number[] = [];
  readonly answers: AnswerRecord[] = [];
  lastOutcome: AnswerOutcome | null = null;

  private readonly rng: () => number;
  private startedAt: number | null = null;
  private endedAt: number | null = null;
  private pausedAt: number | null = null;
  private pausedTotalMs = 0;
  private questionStartOffset = 0;

  constructor(options: TriviaEngineOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.category = options.category ?? DEFAULT_CATEGORY;
    this.questions = options.questions
      ? options.questions.map((question) => createRoundQuestion(question, this.rng))
      : buildRound({ category: this.category, count: options.count, rng: this.rng });
  }

  get total(): number {
    return this.questions.length;
  }

  get paused(): boolean {
    return this.pausedAt !== null;
  }

  get finished(): boolean {
    return this.status === 'finished';
  }

  get current(): RoundQuestion | null {
    return this.questions[this.index] ?? null;
  }

  get remainingQuestions(): number {
    return Math.max(0, this.total - this.index);
  }

  get canUseLifeline(): boolean {
    return (
      this.status === 'playing' &&
      !this.paused &&
      this.lifelinesLeft > 0 &&
      !this.lifelineUsedThisQuestion
    );
  }

  /** 开始一局；重复调用返回 false。 */
  start(now: number): boolean {
    if (this.status !== 'ready') return false;
    this.startedAt = now;
    this.questionStartOffset = 0;
    this.status = this.questions.length > 0 ? 'playing' : 'finished';
    if (this.status === 'finished') this.endedAt = now;
    return true;
  }

  /** 已进行的总时长（不含暂停）。 */
  elapsedMs(now: number): number {
    return this.activeElapsed(now);
  }

  /** 当前题已用时间。 */
  questionElapsedMs(now: number): number {
    if (this.status === 'ready') return 0;
    return Math.max(0, this.activeElapsed(now) - this.questionStartOffset);
  }

  /** 当前题剩余时间（毫秒），不会小于 0。 */
  questionRemainingMs(now: number): number {
    return Math.max(0, QUESTION_TIME_MS - this.questionElapsedMs(now));
  }

  /** 当前题剩余时间比例（0–1）。 */
  questionTimeFraction(now: number): number {
    return Math.min(1, this.questionRemainingMs(now) / QUESTION_TIME_MS);
  }

  /** 作答；时间耗尽时按超时处理。 */
  answer(optionIndex: number, now: number): AnswerResult {
    if (this.status !== 'playing') return { kind: 'ignored', reason: 'not-playing' };
    if (this.pausedAt !== null) return { kind: 'ignored', reason: 'paused' };
    const round = this.current;
    if (!round) return { kind: 'ignored', reason: 'not-playing' };
    if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= round.options.length) {
      return { kind: 'ignored', reason: 'invalid' };
    }
    if (this.eliminated.includes(optionIndex)) return { kind: 'ignored', reason: 'eliminated' };
    if (this.questionRemainingMs(now) <= 0) return this.recordAnswer('timeout', null, now);
    const kind: AnswerKind = optionIndex === round.answerIndex ? 'correct' : 'wrong';
    return this.recordAnswer(kind, optionIndex, now);
  }

  /** 检查是否已经超时；超时时记为超时并返回结果，否则返回 null。 */
  expireIfNeeded(now: number): AnswerOutcome | null {
    if (this.status !== 'playing' || this.pausedAt !== null) return null;
    if (this.questionRemainingMs(now) > 0) return null;
    return this.recordAnswer('timeout', null, now);
  }

  /** 反馈阶段进入下一题；最后一题后结束整局。 */
  next(now: number): NextResult {
    if (this.status !== 'feedback' || this.pausedAt !== null) return 'ignored';
    if (this.index + 1 >= this.total) {
      this.status = 'finished';
      this.endedAt = now;
      return 'finished';
    }
    this.index += 1;
    this.status = 'playing';
    this.selectedIndex = null;
    this.eliminated = [];
    this.lifelineUsedThisQuestion = false;
    this.lastOutcome = null;
    this.questionStartOffset = this.activeElapsed(now);
    return 'next';
  }

  /** 使用一次 50/50：移除两个错误选项。 */
  useLifeline(): LifelineResult {
    if (this.status !== 'playing') return { kind: 'noop', reason: 'not-playing' };
    if (this.pausedAt !== null) return { kind: 'noop', reason: 'paused' };
    if (this.lifelinesLeft <= 0) return { kind: 'noop', reason: 'exhausted' };
    if (this.lifelineUsedThisQuestion) return { kind: 'noop', reason: 'used' };
    const round = this.current;
    if (!round) return { kind: 'noop', reason: 'not-playing' };
    const wrong = round.options
      .map((_, index) => index)
      .filter((index) => index !== round.answerIndex);
    const removed = shuffle(wrong, this.rng)
      .slice(0, 2)
      .sort((left, right) => left - right);
    this.eliminated = removed;
    this.lifelinesLeft = Math.max(0, this.lifelinesLeft - 1);
    this.lifelineUsedThisQuestion = true;
    return { kind: 'eliminated', removed, lifelinesLeft: this.lifelinesLeft };
  }

  pause(now: number): boolean {
    if (this.pausedAt !== null || this.status === 'ready' || this.status === 'finished') {
      return false;
    }
    this.pausedAt = now;
    return true;
  }

  resume(now: number): boolean {
    if (this.pausedAt === null) return false;
    this.pausedTotalMs += Math.max(0, now - this.pausedAt);
    this.pausedAt = null;
    return true;
  }

  /** 结算信息；仅在 `finished` 后可用。 */
  summary(): TriviaSummary | null {
    if (this.status !== 'finished') return null;
    // 只累计实际作答时间：暂停与两题之间的反馈等待都不计入。
    const totalTimeMs = this.answers.reduce((sum, answer) => sum + answer.timeSpentMs, 0);
    return {
      score: this.score,
      total: this.total,
      correctCount: this.correctCount,
      bestCombo: this.bestCombo,
      accuracy: this.total > 0 ? this.correctCount / this.total : 0,
      totalTimeMs,
      answers: [...this.answers],
    };
  }

  private activeElapsed(now: number): number {
    if (this.startedAt === null) return 0;
    const end = this.endedAt ?? this.pausedAt ?? now;
    return Math.max(0, Math.floor(end - this.startedAt - this.pausedTotalMs));
  }

  private recordAnswer(kind: AnswerKind, selectedIndex: number | null, now: number): AnswerOutcome {
    const round = this.current;
    if (!round) throw new Error('recordAnswer requires a current question');
    const timeLeftMs = Math.max(0, Math.min(QUESTION_TIME_MS, this.questionRemainingMs(now)));
    const timeSpentMs = QUESTION_TIME_MS - timeLeftMs;

    let points = 0;
    if (kind === 'correct') {
      this.combo += 1;
      this.bestCombo = Math.max(this.bestCombo, this.combo);
      this.correctCount += 1;
      points = scoreAnswer(timeLeftMs, this.combo);
      this.score += points;
    } else {
      this.combo = 0;
    }

    this.selectedIndex = selectedIndex;
    this.status = 'feedback';
    const record: AnswerRecord = {
      questionId: round.question.id,
      category: round.question.category,
      prompt: round.question.prompt,
      selectedIndex,
      correctIndex: round.answerIndex,
      selectedAnswer: selectedIndex === null ? null : (round.options[selectedIndex] ?? null),
      correctAnswer: round.options[round.answerIndex] ?? '',
      kind,
      points,
      combo: this.combo,
      timeLeftMs,
      timeSpentMs,
    };
    this.answers.push(record);

    const outcome: AnswerOutcome = {
      kind,
      selectedIndex,
      correctIndex: round.answerIndex,
      points,
      combo: this.combo,
      timeLeftMs,
      score: this.score,
    };
    this.lastOutcome = outcome;
    return outcome;
  }
}

/* ------------------------------------------------------------------ *
 * 结算 / 称号 / 持久化
 * ------------------------------------------------------------------ */

export interface TriviaRank {
  readonly title: string;
  readonly blurb: string;
}

export function rankFor(correct: number, total: number): TriviaRank {
  const safeTotal = Math.max(1, Math.floor(total));
  const safeCorrect = Math.max(0, Math.min(safeTotal, Math.floor(correct)));
  const ratio = safeCorrect / safeTotal;
  if (safeCorrect >= safeTotal) {
    return { title: '知识大师', blurb: '全部答对，题库已经拦不住你了！' };
  }
  if (ratio >= 0.8) {
    return { title: '博学达人', blurb: '见多识广，再多刷几局就能满分。' };
  }
  if (ratio >= 0.6) {
    return { title: '稳步前进', blurb: '基础扎实，注意别被细节题绊住。' };
  }
  if (ratio >= 0.4) {
    return { title: '初露锋芒', blurb: '已经摸到门道，下一局会更顺。' };
  }
  return { title: '再接再厉', blurb: '别灰心，记住解释里的知识点就是进步。' };
}

export interface TriviaRecord {
  /** 历史最佳单局得分。 */
  bestScore: number;
  /** 历史最高连击。 */
  bestCombo: number;
  /** 已完成局数。 */
  rounds: number;
}

export const EMPTY_RECORD: TriviaRecord = Object.freeze({
  bestScore: 0,
  bestCombo: 0,
  rounds: 0,
});

function toCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.min(9_999_999, Math.floor(value));
}

/** 把任意持久化 JSON 清洗成合法记录，损坏字段回落到 0。 */
export function sanitizeRecord(value: unknown): TriviaRecord {
  if (!value || typeof value !== 'object') return { ...EMPTY_RECORD };
  const record = value as Record<string, unknown>;
  return {
    bestScore: toCount(record.bestScore),
    bestCombo: toCount(record.bestCombo),
    rounds: toCount(record.rounds),
  };
}

export interface RunRecordResult {
  readonly record: TriviaRecord;
  readonly newBestScore: boolean;
  readonly newBestCombo: boolean;
}

/** 一局结束后更新持久化记录。 */
export function applyRunRecord(
  previous: unknown,
  run: { score: number; bestCombo: number },
): RunRecordResult {
  const record = sanitizeRecord(previous);
  const score = toCount(run.score);
  const combo = toCount(run.bestCombo);
  return {
    record: {
      bestScore: Math.max(record.bestScore, score),
      bestCombo: Math.max(record.bestCombo, combo),
      rounds: record.rounds + 1,
    },
    newBestScore: score > record.bestScore,
    newBestCombo: combo > record.bestCombo,
  };
}

/** 毫秒 → m:ss（超过一小时为 h:mm:ss）。 */
export function formatDuration(ms: number): string {
  const safe = typeof ms === 'number' && Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const totalSeconds = Math.floor(safe / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}
