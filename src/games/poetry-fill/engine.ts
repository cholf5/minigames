/**
 * 诗词填空（poetry-fill）纯规则引擎。
 *
 * 只负责公版古诗名句题库、抽题与选项洗牌、逐题作答状态、每题计时与总计时、
 * 计分与连击、排除提示、结算与持久化数据清洗。
 * 不触碰 DOM、存储与音频；随机源可注入，方便在 Node 中做确定性测试。
 */

/* ------------------------------------------------------------------ *
 * 题库
 * ------------------------------------------------------------------ */

export type PoemMode = 'line' | 'word';

export interface PoemQuestion {
  readonly id: string;
  /** 朝代，如「唐」「宋」。 */
  readonly dynasty: string;
  readonly poet: string;
  readonly title: string;
  /** 完整诗句（含标点）。 */
  readonly verse: string;
  /** 被挖空的片段，必须原样出现在 `verse` 中且只出现一次。 */
  readonly answer: string;
  /** `line`：挖掉整句；`word`：只挖句中字词。 */
  readonly mode: PoemMode;
}

type RawPoem = readonly [
  dynasty: string,
  poet: string,
  title: string,
  verse: string,
  answer: string,
];

const PUNCTUATION_RE = /[，。？！；：、,.!?;:]/;
const CLAUSE_SPLIT_RE = /[，。？！；：、]/;

export const BLANK_CHAR = '＿';

function splitClauses(verse: string): string[] {
  return verse
    .split(CLAUSE_SPLIT_RE)
    .map((clause) => clause.trim())
    .filter((clause) => clause.length > 0);
}

function modeFor(verse: string, answer: string): PoemMode {
  return splitClauses(verse).includes(answer) ? 'line' : 'word';
}

/**
 * 题库：唐诗名句为主，辅以宋诗宋词与少量元明清公版名篇。
 * 全部作者均已逝世逾七十年，诗句属于公有领域。
 */
const RAW_BANK: readonly RawPoem[] = [
  // ---------- 李白 ----------
  ['唐', '李白', '静夜思', '床前明月光，疑是地上霜。', '疑是地上霜'],
  ['唐', '李白', '静夜思', '举头望明月，低头思故乡。', '低头思故乡'],
  ['唐', '李白', '望庐山瀑布', '日照香炉生紫烟，遥看瀑布挂前川。', '遥看瀑布挂前川'],
  ['唐', '李白', '望庐山瀑布', '飞流直下三千尺，疑是银河落九天。', '疑是银河落九天'],
  ['唐', '李白', '早发白帝城', '朝辞白帝彩云间，千里江陵一日还。', '千里江陵一日还'],
  ['唐', '李白', '早发白帝城', '两岸猿声啼不住，轻舟已过万重山。', '轻舟已过万重山'],
  ['唐', '李白', '赠汪伦', '李白乘舟将欲行，忽闻岸上踏歌声。', '忽闻岸上踏歌声'],
  ['唐', '李白', '赠汪伦', '桃花潭水深千尺，不及汪伦送我情。', '不及汪伦送我情'],
  ['唐', '李白', '黄鹤楼送孟浩然之广陵', '故人西辞黄鹤楼，烟花三月下扬州。', '烟花三月下扬州'],
  ['唐', '李白', '黄鹤楼送孟浩然之广陵', '孤帆远影碧空尽，唯见长江天际流。', '唯见长江天际流'],
  ['唐', '李白', '行路难', '长风破浪会有时，直挂云帆济沧海。', '直挂云帆济沧海'],
  ['唐', '李白', '将进酒', '天生我材必有用，千金散尽还复来。', '还复来'],
  ['唐', '李白', '独坐敬亭山', '相看两不厌，只有敬亭山。', '只有敬亭山'],
  ['唐', '李白', '夜宿山寺', '危楼高百尺，手可摘星辰。', '摘星辰'],
  ['唐', '李白', '秋浦歌', '白发三千丈，缘愁似个长。', '三千丈'],
  ['唐', '李白', '春夜洛城闻笛', '此夜曲中闻折柳，何人不起故园情。', '何人不起故园情'],
  ['唐', '李白', '客中行', '但使主人能醉客，不知何处是他乡。', '何处是他乡'],
  ['唐', '李白', '闻王昌龄左迁龙标遥有此寄', '我寄愁心与明月，随君直到夜郎西。', '随君直到夜郎西'],
  ['唐', '李白', '望天门山', '天门中断楚江开，碧水东流至此回。', '楚江开'],
  ['唐', '李白', '望天门山', '两岸青山相对出，孤帆一片日边来。', '孤帆一片日边来'],

  // ---------- 杜甫 ----------
  ['唐', '杜甫', '绝句', '两个黄鹂鸣翠柳，一行白鹭上青天。', '一行白鹭上青天'],
  ['唐', '杜甫', '绝句', '窗含西岭千秋雪，门泊东吴万里船。', '门泊东吴万里船'],
  ['唐', '杜甫', '春夜喜雨', '好雨知时节，当春乃发生。', '知时节'],
  ['唐', '杜甫', '春夜喜雨', '随风潜入夜，润物细无声。', '细无声'],
  ['唐', '杜甫', '望岳', '会当凌绝顶，一览众山小。', '一览众山小'],
  ['唐', '杜甫', '登高', '无边落木萧萧下，不尽长江滚滚来。', '不尽长江滚滚来'],
  ['唐', '杜甫', '江畔独步寻花', '留连戏蝶时时舞，自在娇莺恰恰啼。', '恰恰啼'],
  ['唐', '杜甫', '闻官军收河南河北', '白日放歌须纵酒，青春作伴好还乡。', '青春作伴好还乡'],
  ['唐', '杜甫', '赠花卿', '此曲只应天上有，人间能得几回闻。', '几回闻'],
  ['唐', '杜甫', '春望', '感时花溅泪，恨别鸟惊心。', '鸟惊心'],
  ['唐', '杜甫', '春望', '烽火连三月，家书抵万金。', '抵万金'],
  ['唐', '杜甫', '月夜忆舍弟', '露从今夜白，月是故乡明。', '月是故乡明'],
  ['唐', '杜甫', '蜀相', '出师未捷身先死，长使英雄泪满襟。', '长使英雄泪满襟'],
  ['唐', '杜甫', '八阵图', '功盖三分国，名成八阵图。', '八阵图'],

  // ---------- 王维 ----------
  ['唐', '王维', '九月九日忆山东兄弟', '独在异乡为异客，每逢佳节倍思亲。', '倍思亲'],
  ['唐', '王维', '九月九日忆山东兄弟', '遥知兄弟登高处，遍插茱萸少一人。', '少一人'],
  ['唐', '王维', '相思', '红豆生南国，春来发几枝。', '发几枝'],
  ['唐', '王维', '相思', '愿君多采撷，此物最相思。', '最相思'],
  ['唐', '王维', '鹿柴', '空山不见人，但闻人语响。', '人语响'],
  ['唐', '王维', '山居秋暝', '空山新雨后，天气晚来秋。', '晚来秋'],
  ['唐', '王维', '山居秋暝', '明月松间照，清泉石上流。', '石上流'],
  ['唐', '王维', '使至塞上', '大漠孤烟直，长河落日圆。', '长河落日圆'],
  ['唐', '王维', '送元二使安西', '渭城朝雨浥轻尘，客舍青青柳色新。', '柳色新'],
  ['唐', '王维', '送元二使安西', '劝君更尽一杯酒，西出阳关无故人。', '无故人'],

  // ---------- 王昌龄 ----------
  ['唐', '王昌龄', '出塞', '秦时明月汉时关，万里长征人未还。', '万里长征人未还'],
  ['唐', '王昌龄', '出塞', '但使龙城飞将在，不教胡马度阴山。', '不教胡马度阴山'],
  ['唐', '王昌龄', '芙蓉楼送辛渐', '洛阳亲友如相问，一片冰心在玉壶。', '在玉壶'],

  // ---------- 王之涣 ----------
  ['唐', '王之涣', '登鹳雀楼', '白日依山尽，黄河入海流。', '入海流'],
  ['唐', '王之涣', '登鹳雀楼', '欲穷千里目，更上一层楼。', '更上一层楼'],
  ['唐', '王之涣', '凉州词', '黄河远上白云间，一片孤城万仞山。', '一片孤城万仞山'],
  ['唐', '王之涣', '凉州词', '羌笛何须怨杨柳，春风不度玉门关。', '春风不度玉门关'],

  // ---------- 孟浩然 ----------
  ['唐', '孟浩然', '春晓', '春眠不觉晓，处处闻啼鸟。', '闻啼鸟'],
  ['唐', '孟浩然', '春晓', '夜来风雨声，花落知多少。', '知多少'],
  ['唐', '孟浩然', '过故人庄', '绿树村边合，青山郭外斜。', '郭外斜'],
  ['唐', '孟浩然', '宿建德江', '野旷天低树，江清月近人。', '月近人'],

  // ---------- 张继 ----------
  ['唐', '张继', '枫桥夜泊', '月落乌啼霜满天，江枫渔火对愁眠。', '江枫渔火对愁眠'],
  ['唐', '张继', '枫桥夜泊', '姑苏城外寒山寺，夜半钟声到客船。', '夜半钟声到客船'],

  // ---------- 李商隐 ----------
  ['唐', '李商隐', '登乐游原', '夕阳无限好，只是近黄昏。', '近黄昏'],
  ['唐', '李商隐', '无题', '春蚕到死丝方尽，蜡炬成灰泪始干。', '泪始干'],
  ['唐', '李商隐', '无题', '身无彩凤双飞翼，心有灵犀一点通。', '一点通'],
  ['唐', '李商隐', '夜雨寄北', '何当共剪西窗烛，却话巴山夜雨时。', '却话巴山夜雨时'],
  ['唐', '李商隐', '锦瑟', '此情可待成追忆，只是当时已惘然。', '已惘然'],

  // ---------- 杜牧 ----------
  ['唐', '杜牧', '山行', '远上寒山石径斜，白云生处有人家。', '有人家'],
  ['唐', '杜牧', '山行', '停车坐爱枫林晚，霜叶红于二月花。', '霜叶红于二月花'],
  ['唐', '杜牧', '清明', '清明时节雨纷纷，路上行人欲断魂。', '欲断魂'],
  ['唐', '杜牧', '清明', '借问酒家何处有，牧童遥指杏花村。', '杏花村'],
  ['唐', '杜牧', '江南春', '千里莺啼绿映红，水村山郭酒旗风。', '酒旗风'],
  ['唐', '杜牧', '泊秦淮', '商女不知亡国恨，隔江犹唱后庭花。', '隔江犹唱后庭花'],

  // ---------- 刘禹锡 ----------
  ['唐', '刘禹锡', '望洞庭', '湖光秋月两相和，潭面无风镜未磨。', '镜未磨'],
  ['唐', '刘禹锡', '竹枝词', '东边日出西边雨，道是无晴却有晴。', '却有晴'],
  ['唐', '刘禹锡', '乌衣巷', '旧时王谢堂前燕，飞入寻常百姓家。', '百姓家'],
  ['唐', '刘禹锡', '浪淘沙', '九曲黄河万里沙，浪淘风簸自天涯。', '浪淘风簸自天涯'],

  // ---------- 白居易 ----------
  ['唐', '白居易', '赋得古原草送别', '野火烧不尽，春风吹又生。', '吹又生'],
  ['唐', '白居易', '忆江南', '日出江花红胜火，春来江水绿如蓝。', '绿如蓝'],
  ['唐', '白居易', '大林寺桃花', '人间四月芳菲尽，山寺桃花始盛开。', '始盛开'],
  ['唐', '白居易', '暮江吟', '一道残阳铺水中，半江瑟瑟半江红。', '半江红'],
  ['唐', '白居易', '钱塘湖春行', '几处早莺争暖树，谁家新燕啄春泥。', '谁家新燕啄春泥'],

  // ---------- 贺知章 ----------
  ['唐', '贺知章', '咏柳', '碧玉妆成一树高，万条垂下绿丝绦。', '绿丝绦'],
  ['唐', '贺知章', '回乡偶书', '少小离家老大回，乡音无改鬓毛衰。', '鬓毛衰'],
  ['唐', '贺知章', '回乡偶书', '儿童相见不相识，笑问客从何处来。', '何处来'],

  // ---------- 其他唐代名篇 ----------
  ['唐', '张志和', '渔歌子', '西塞山前白鹭飞，桃花流水鳜鱼肥。', '鳜鱼肥'],
  ['唐', '张若虚', '春江花月夜', '春江潮水连海平，海上明月共潮生。', '共潮生'],
  ['唐', '陈子昂', '登幽州台歌', '前不见古人，后不见来者。', '后不见来者'],
  ['唐', '李绅', '悯农', '春种一粒粟，秋收万颗子。', '一粒粟'],
  ['唐', '李绅', '悯农', '谁知盘中餐，粒粒皆辛苦。', '皆辛苦'],
  ['唐', '李贺', '马诗', '大漠沙如雪，燕山月似钩。', '月似钩'],
  ['唐', '韩愈', '早春呈水部张十八员外', '天街小雨润如酥，草色遥看近却无。', '近却无'],
  ['唐', '柳宗元', '江雪', '千山鸟飞绝，万径人踪灭。', '人踪灭'],
  ['唐', '柳宗元', '江雪', '孤舟蓑笠翁，独钓寒江雪。', '寒江雪'],
  ['唐', '韦应物', '滁州西涧', '春潮带雨晚来急，野渡无人舟自横。', '舟自横'],
  ['唐', '卢纶', '塞下曲', '月黑雁飞高，单于夜遁逃。', '夜遁逃'],
  ['唐', '高适', '别董大', '莫愁前路无知己，天下谁人不识君。', '天下谁人不识君'],
  ['唐', '岑参', '白雪歌送武判官归京', '忽如一夜春风来，千树万树梨花开。', '梨花开'],
  ['唐', '常建', '题破山寺后禅院', '曲径通幽处，禅房花木深。', '通幽处'],
  ['唐', '骆宾王', '咏鹅', '白毛浮绿水，红掌拨清波。', '拨清波'],
  ['唐', '王翰', '凉州词', '葡萄美酒夜光杯，欲饮琵琶马上催。', '夜光杯'],
  ['唐', '王翰', '凉州词', '醉卧沙场君莫笑，古来征战几人回。', '几人回'],
  ['唐', '王湾', '次北固山下', '海日生残夜，江春入旧年。', '入旧年'],
  ['唐', '刘长卿', '逢雪宿芙蓉山主人', '柴门闻犬吠，风雪夜归人。', '夜归人'],
  ['唐', '张九龄', '望月怀远', '海上生明月，天涯共此时。', '共此时'],
  ['唐', '王建', '十五夜望月', '今夜月明人尽望，不知秋思落谁家。', '落谁家'],
  ['唐', '孟郊', '游子吟', '慈母手中线，游子身上衣。', '身上衣'],
  ['唐', '孟郊', '游子吟', '谁言寸草心，报得三春晖。', '三春晖'],
  ['唐', '贾岛', '寻隐者不遇', '只在此山中，云深不知处。', '不知处'],
  ['唐', '贾岛', '题李凝幽居', '鸟宿池边树，僧敲月下门。', '月下门'],

  // ---------- 宋代 ----------
  ['宋', '苏轼', '题西林壁', '横看成岭侧成峰，远近高低各不同。', '各不同'],
  ['宋', '苏轼', '题西林壁', '不识庐山真面目，只缘身在此山中。', '真面目'],
  ['宋', '苏轼', '饮湖上初晴后雨', '欲把西湖比西子，淡妆浓抹总相宜。', '总相宜'],
  ['宋', '苏轼', '水调歌头', '人有悲欢离合，月有阴晴圆缺。', '阴晴圆缺'],
  ['宋', '苏轼', '水调歌头', '但愿人长久，千里共婵娟。', '共婵娟'],
  ['宋', '苏轼', '惠崇春江晚景', '竹外桃花三两枝，春江水暖鸭先知。', '鸭先知'],
  ['宋', '苏轼', '赠刘景文', '一年好景君须记，最是橙黄橘绿时。', '最是橙黄橘绿时'],
  ['宋', '王安石', '泊船瓜洲', '春风又绿江南岸，明月何时照我还。', '照我还'],
  ['宋', '王安石', '梅花', '遥知不是雪，为有暗香来。', '暗香来'],
  ['宋', '陆游', '游山西村', '山重水复疑无路，柳暗花明又一村。', '柳暗花明又一村'],
  ['宋', '陆游', '示儿', '王师北定中原日，家祭无忘告乃翁。', '告乃翁'],
  ['宋', '陆游', '冬夜读书示子聿', '纸上得来终觉浅，绝知此事要躬行。', '要躬行'],
  ['宋', '叶绍翁', '游园不值', '春色满园关不住，一枝红杏出墙来。', '一枝红杏出墙来'],
  ['宋', '朱熹', '春日', '等闲识得东风面，万紫千红总是春。', '总是春'],
  ['宋', '朱熹', '观书有感', '问渠那得清如许，为有源头活水来。', '活水来'],
  ['宋', '杨万里', '小池', '小荷才露尖尖角，早有蜻蜓立上头。', '尖尖角'],
  ['宋', '杨万里', '晓出净慈寺送林子方', '接天莲叶无穷碧，映日荷花别样红。', '无穷碧'],
  ['宋', '杨万里', '宿新市徐公店', '儿童急走追黄蝶，飞入菜花无处寻。', '无处寻'],
  ['宋', '辛弃疾', '西江月·夜行黄沙道中', '稻花香里说丰年，听取蛙声一片。', '蛙声一片'],
  ['宋', '辛弃疾', '青玉案·元夕', '众里寻他千百度，蓦然回首，那人却在，灯火阑珊处。', '灯火阑珊'],
  ['宋', '李清照', '夏日绝句', '生当作人杰，死亦为鬼雄。', '为鬼雄'],
  ['宋', '李清照', '如梦令', '知否，知否，应是绿肥红瘦。', '绿肥红瘦'],
  ['宋', '李清照', '如梦令', '争渡，争渡，惊起一滩鸥鹭。', '一滩鸥鹭'],
  ['宋', '文天祥', '过零丁洋', '人生自古谁无死，留取丹心照汗青。', '照汗青'],
  ['宋', '范仲淹', '江上渔者', '江上往来人，但爱鲈鱼美。', '但爱鲈鱼美'],
  ['宋', '欧阳修', '生查子·元夕', '月上柳梢头，人约黄昏后。', '黄昏后'],
  ['宋', '欧阳修', '画眉鸟', '始知锁向金笼听，不及林间自在啼。', '自在啼'],
  ['宋', '秦观', '鹊桥仙', '两情若是久长时，又岂在朝朝暮暮。', '朝朝暮暮'],
  ['宋', '晏殊', '浣溪沙', '无可奈何花落去，似曾相识燕归来。', '燕归来'],
  ['宋', '林升', '题临安邸', '山外青山楼外楼，西湖歌舞几时休。', '几时休'],
  ['宋', '林升', '题临安邸', '暖风熏得游人醉，直把杭州作汴州。', '作汴州'],
  ['宋', '柳永', '雨霖铃', '多情自古伤离别，更那堪冷落清秋节。', '冷落清秋节'],
  ['宋', '晏几道', '临江仙', '落花人独立，微雨燕双飞。', '燕双飞'],
  ['宋', '范成大', '四时田园杂兴', '童孙未解供耕织，也傍桑阴学种瓜。', '学种瓜'],

  // ---------- 元明清与五代 ----------
  ['明', '于谦', '石灰吟', '粉骨碎身浑不怕，要留清白在人间。', '要留清白在人间'],
  ['明', '唐寅', '画鸡', '平生不敢轻言语，一叫千门万户开。', '一叫千门万户开'],
  ['清', '郑燮', '竹石', '千磨万击还坚劲，任尔东西南北风。', '任尔东西南北风'],
  ['清', '龚自珍', '己亥杂诗', '落红不是无情物，化作春泥更护花。', '化作春泥更护花'],
  ['清', '高鼎', '村居', '儿童散学归来早，忙趁东风放纸鸢。', '放纸鸢'],
  ['清', '袁枚', '所见', '意欲捕鸣蝉，忽然闭口立。', '闭口立'],
  ['元', '王冕', '墨梅', '不要人夸好颜色，只留清气满乾坤。', '只留清气满乾坤'],
  ['五代', '李煜', '虞美人', '问君能有几多愁，恰似一江春水向东流。', '一江春水'],
];

export const POETRY_BANK: readonly PoemQuestion[] = RAW_BANK.map((entry, index) => {
  const [dynasty, poet, title, verse, answer] = entry;
  return {
    id: `poem-${String(index + 1).padStart(3, '0')}`,
    dynasty,
    poet,
    title,
    verse,
    answer,
    mode: modeFor(verse, answer),
  };
});

/* ------------------------------------------------------------------ *
 * 题库校验与题面
 * ------------------------------------------------------------------ */

/** 返回答案在诗句中的唯一下标；找不到、重复或含标点时返回 -1。 */
export function findAnswerIndex(poem: Pick<PoemQuestion, 'verse' | 'answer'>): number {
  const { verse, answer } = poem;
  if (!answer || answer.trim().length === 0 || PUNCTUATION_RE.test(answer)) return -1;
  const first = verse.indexOf(answer);
  if (first < 0) return -1;
  if (verse.indexOf(answer, first + answer.length) >= 0) return -1;
  return first;
}

export function isValidPoem(poem: PoemQuestion): boolean {
  return (
    poem.id.trim().length > 0 &&
    poem.dynasty.trim().length > 0 &&
    poem.poet.trim().length > 0 &&
    poem.title.trim().length > 0 &&
    poem.verse.trim().length > 0 &&
    findAnswerIndex(poem) >= 0
  );
}

export interface VerseParts {
  readonly before: string;
  readonly answer: string;
  readonly after: string;
}

/** 把完整诗句拆成「空位前 / 答案 / 空位后」三段，方便 UI 高亮。 */
export function splitVerse(poem: Pick<PoemQuestion, 'verse' | 'answer'>): VerseParts {
  const index = findAnswerIndex(poem);
  if (index < 0) return { before: poem.verse, answer: '', after: '' };
  return {
    before: poem.verse.slice(0, index),
    answer: poem.answer,
    after: poem.verse.slice(index + poem.answer.length),
  };
}

/** 题面：把答案替换成等长的全角下划线。 */
export function blankVerse(poem: Pick<PoemQuestion, 'verse' | 'answer'>): string {
  const parts = splitVerse(poem);
  if (!parts.answer) return poem.verse;
  return `${parts.before}${BLANK_CHAR.repeat(parts.answer.length)}${parts.after}`;
}

/* ------------------------------------------------------------------ *
 * 选项池与洗牌
 * ------------------------------------------------------------------ */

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

/**
 * 干扰项补充词库：都是公版诗词里常见的意象短语，
 * 只在同长度候选不足时启用，保证每个空位都有四个同长度的选项。
 */
export const EXTRA_FRAGMENTS: readonly string[] = [
  '明月夜',
  '春风里',
  '白云间',
  '青山外',
  '绿水边',
  '故人来',
  '夜未央',
  '花满楼',
  '雨初歇',
  '雪初晴',
  '雁南飞',
  '柳如烟',
  '月如钩',
  '风满袖',
  '水东流',
  '人未归',
  '山有色',
  '水无声',
  '云深处',
  '天际归',
  '春风化雨',
  '明月清风',
  '山高水长',
  '落花流水',
  '云淡风轻',
  '海阔天空',
  '诗情画意',
  '青灯古卷',
  '烟波浩渺',
  '清风明月',
  '高山流水',
  '桃花流水',
  '杏花春雨',
  '小桥流水',
  '暗香浮动',
  '孤舟远影',
  '层林尽染',
  '一帘幽梦',
  '清风拂山岗',
  '明月照大江',
  '青山依旧在',
  '一江春水绿',
  '万里送行舟',
];

export type FragmentPool = ReadonlyMap<number, readonly string[]>;

/** 按字数分组的候选片段池：题库答案 + 诗句分句 + 补充词库。 */
export function buildFragmentPool(bank: readonly PoemQuestion[] = POETRY_BANK): FragmentPool {
  const grouped = new Map<number, Set<string>>();
  const add = (text: string) => {
    const fragment = text.trim();
    if (!fragment || PUNCTUATION_RE.test(fragment) || fragment.includes(BLANK_CHAR)) return;
    const size = Array.from(fragment).length;
    let bucket = grouped.get(size);
    if (!bucket) {
      bucket = new Set<string>();
      grouped.set(size, bucket);
    }
    bucket.add(fragment);
  };
  for (const poem of bank) {
    add(poem.answer);
    for (const clause of splitClauses(poem.verse)) add(clause);
  }
  for (const fragment of EXTRA_FRAGMENTS) add(fragment);
  const pool = new Map<number, readonly string[]>();
  for (const [size, bucket] of grouped) pool.set(size, [...bucket].sort());
  return pool;
}

const DEFAULT_FRAGMENT_POOL = buildFragmentPool();

function pickDistractors(
  answer: string,
  rng: () => number,
  pool: FragmentPool,
  count: number,
): string[] {
  const size = Array.from(answer).length;
  const picked: string[] = [];
  const seen = new Set<string>([answer]);
  const take = (candidates: readonly string[]) => {
    for (const candidate of candidates) {
      if (picked.length >= count) return;
      if (seen.has(candidate)) continue;
      seen.add(candidate);
      picked.push(candidate);
    }
  };
  take((pool.get(size) ?? []).filter((candidate) => candidate !== answer));
  if (picked.length < count) {
    const otherSizes = [...pool.keys()].filter((length) => length !== size).sort((a, b) => a - b);
    const fallback = shuffle(
      otherSizes.flatMap((length) => pool.get(length) ?? []),
      rng,
    );
    take(fallback);
  }
  return picked.slice(0, count);
}

/* ------------------------------------------------------------------ *
 * 回合准备
 * ------------------------------------------------------------------ */

export const QUESTIONS_PER_ROUND = 10;
export const QUESTION_TIME_MS = 20_000;
export const BASE_POINTS = 100;
export const MAX_SPEED_BONUS = 60;
export const HINT_LIMIT = 2;
export const OPTION_LABELS = ['A', 'B', 'C', 'D'] as const;

export interface RoundQuestion {
  readonly poem: PoemQuestion;
  readonly prompt: string;
  /** 展示顺序的四个选项。 */
  readonly options: readonly string[];
  /** 正确选项在展示顺序中的下标。 */
  readonly answerIndex: number;
}

export function createRoundQuestion(
  poem: PoemQuestion,
  rng: () => number = Math.random,
): RoundQuestion {
  const distractors = pickDistractors(poem.answer, rng, DEFAULT_FRAGMENT_POOL, 3);
  const options = shuffle([poem.answer, ...distractors], rng);
  return {
    poem,
    prompt: blankVerse(poem),
    options,
    answerIndex: options.indexOf(poem.answer),
  };
}

export interface BuildRoundOptions {
  count?: number;
  bank?: readonly PoemQuestion[];
  rng?: () => number;
  /** 指定题目（测试 / 复盘用），会按传入顺序使用。 */
  poems?: readonly PoemQuestion[];
}

/** 从题库中抽出不重复的题目，并为每题洗牌选项。 */
export function buildRound(options: BuildRoundOptions = {}): RoundQuestion[] {
  const rng = options.rng ?? Math.random;
  if (options.poems) return options.poems.map((poem) => createRoundQuestion(poem, rng));
  const bank = (options.bank ?? POETRY_BANK).filter(isValidPoem);
  const count = Math.max(0, Math.floor(options.count ?? QUESTIONS_PER_ROUND));
  const picked = shuffle(bank, rng).slice(0, Math.min(count, bank.length));
  return picked.map((poem) => createRoundQuestion(poem, rng));
}

/* ------------------------------------------------------------------ *
 * 计分
 * ------------------------------------------------------------------ */

/** 连击倍率：1 连为 1 倍，之后每多连一次 +0.2，最高 2 倍。 */
export function comboMultiplier(combo: number): number {
  const safe = Number.isFinite(combo) ? Math.max(1, Math.floor(combo)) : 1;
  return 1 + Math.min(5, safe - 1) * 0.2;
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
  readonly poemId: string;
  readonly dynasty: string;
  readonly poet: string;
  readonly title: string;
  readonly verse: string;
  readonly answer: string;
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

export type HintResult =
  | {
      readonly kind: 'eliminated';
      readonly removed: number;
      readonly hintsLeft: number;
    }
  | { readonly kind: 'noop'; readonly reason: 'not-playing' | 'paused' | 'used' | 'exhausted' };

export type NextResult = 'next' | 'finished' | 'ignored';

export interface PoetryFillEngineOptions {
  rng?: () => number;
  count?: number;
  bank?: readonly PoemQuestion[];
  /** 指定题目（测试 / 复盘用），会按传入顺序使用。 */
  poems?: readonly PoemQuestion[];
}

export interface PoetrySummary {
  readonly score: number;
  readonly total: number;
  readonly correctCount: number;
  readonly bestCombo: number;
  readonly accuracy: number;
  readonly totalTimeMs: number;
  readonly answers: readonly AnswerRecord[];
}

/**
 * 一局诗词填空的状态机。
 *
 * - `ready` 时尚未开始；`start(now)` 后进入 `playing`。
 * - 每道题有 20 秒作答时间；`answer(...)` 或 `expireIfNeeded(...)` 后进入 `feedback`。
 * - `next(now)` 推进到下一题；最后一题结束后进入 `finished`。
 * - `pause(now)` / `resume(now)` 冻结计时并锁定作答，暂停区间不计入用时。
 */
export class PoetryFillEngine {
  readonly questions: readonly RoundQuestion[];
  index = 0;
  score = 0;
  combo = 0;
  bestCombo = 0;
  correctCount = 0;
  hintsLeft = HINT_LIMIT;
  hintUsedThisQuestion = false;
  status: EngineStatus = 'ready';
  selectedIndex: number | null = null;
  eliminated: number | null = null;
  readonly answers: AnswerRecord[] = [];
  lastOutcome: AnswerOutcome | null = null;

  private readonly rng: () => number;
  private startedAt: number | null = null;
  private endedAt: number | null = null;
  private pausedAt: number | null = null;
  private pausedTotalMs = 0;
  private questionStartOffset = 0;

  constructor(options: PoetryFillEngineOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.questions = buildRound({
      bank: options.bank,
      count: options.count,
      poems: options.poems,
      rng: this.rng,
    });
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

  get canUseHint(): boolean {
    return (
      this.status === 'playing' && !this.paused && this.hintsLeft > 0 && !this.hintUsedThisQuestion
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
    if (this.eliminated === optionIndex) return { kind: 'ignored', reason: 'eliminated' };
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
    this.eliminated = null;
    this.hintUsedThisQuestion = false;
    this.lastOutcome = null;
    this.questionStartOffset = this.activeElapsed(now);
    return 'next';
  }

  /** 使用一次提示：随机排除一个错误选项。 */
  useHint(): HintResult {
    if (this.status !== 'playing') return { kind: 'noop', reason: 'not-playing' };
    if (this.pausedAt !== null) return { kind: 'noop', reason: 'paused' };
    if (this.hintsLeft <= 0) return { kind: 'noop', reason: 'exhausted' };
    if (this.hintUsedThisQuestion) return { kind: 'noop', reason: 'used' };
    const round = this.current;
    if (!round) return { kind: 'noop', reason: 'not-playing' };
    const wrong = round.options
      .map((_, index) => index)
      .filter((index) => index !== round.answerIndex);
    const removed = this.eliminated ?? shuffle(wrong, this.rng)[0]!;
    this.eliminated = removed;
    this.hintsLeft = Math.max(0, this.hintsLeft - 1);
    this.hintUsedThisQuestion = true;
    return { kind: 'eliminated', removed, hintsLeft: this.hintsLeft };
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
  summary(): PoetrySummary | null {
    if (this.status !== 'finished') return null;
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
      poemId: round.poem.id,
      dynasty: round.poem.dynasty,
      poet: round.poem.poet,
      title: round.poem.title,
      verse: round.poem.verse,
      answer: round.poem.answer,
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

export interface PoetryRank {
  readonly title: string;
  readonly blurb: string;
}

export function rankFor(correct: number, total: number): PoetryRank {
  const safeTotal = Math.max(1, Math.floor(total));
  const safeCorrect = Math.max(0, Math.min(safeTotal, Math.floor(correct)));
  const ratio = safeCorrect / safeTotal;
  if (safeCorrect >= safeTotal) {
    return { title: '诗仙', blurb: '十题全对，出口成章，这一局可以载入诗册了。' };
  }
  if (ratio >= 0.8) {
    return { title: '诗圣', blurb: '名句烂熟于心，只差一点就是满分。' };
  }
  if (ratio >= 0.6) {
    return { title: '才子', blurb: '腹有诗书，再多读几首就能更上一层楼。' };
  }
  if (ratio >= 0.4) {
    return { title: '书生', blurb: '已经入门，记住错题里的句子会进步很快。' };
  }
  return { title: '蒙童', blurb: '别急，诗句多看几遍，下一局一定更好。' };
}

export interface PoetryRecord {
  /** 历史最佳单局得分。 */
  bestScore: number;
  /** 历史最高连击。 */
  bestCombo: number;
  /** 已完成局数。 */
  rounds: number;
}

export const EMPTY_RECORD: PoetryRecord = Object.freeze({
  bestScore: 0,
  bestCombo: 0,
  rounds: 0,
});

function toCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.min(9_999_999, Math.floor(value));
}

/** 把任意持久化 JSON 清洗成合法记录，损坏字段回落到 0。 */
export function sanitizeRecord(value: unknown): PoetryRecord {
  if (!value || typeof value !== 'object') return { ...EMPTY_RECORD };
  const record = value as Record<string, unknown>;
  return {
    bestScore: toCount(record.bestScore),
    bestCombo: toCount(record.bestCombo),
    rounds: toCount(record.rounds),
  };
}

export interface RunRecordResult {
  readonly record: PoetryRecord;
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
