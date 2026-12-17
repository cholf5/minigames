import type { PieceId, Placement } from './engine';

export interface LevelDefinition {
  id: string;
  /** 中文关卡名（剪影主题）。 */
  name: string;
  /** 一句话描述，用于关卡选择与过关文案。 */
  hint: string;
  /** 1 = 入门，2 = 进阶，3 = 挑战。 */
  difficulty: 1 | 2 | 3;
  /** 参考解：7 块拼块的合法摆放，同时定义目标剪影（取并集）。 */
  reference: Record<PieceId, Placement>;
}

const p = (rot: 0 | 1 | 2 | 3, x: number, y: number, flip = false): Placement => ({
  rot,
  flip,
  x,
  y,
});

/** 棋盘为 12×11 格：上半区 y 0..7 放目标剪影，底部 y 8..10 是拼块托盘。 */
export const LEVELS: readonly LevelDefinition[] = [
  {
    id: 'square',
    name: '方胜',
    hint: '把七块拼回一只端端正正的正方形。',
    difficulty: 1,
    reference: {
      L1: p(2, 4, 4),
      L2: p(1, 6, 2),
      M: p(0, 4, 2),
      S1: p(0, 6, 2),
      S2: p(3, 5, 3),
      SQ: p(0, 5, 2),
      P: p(1, 4, 3),
    },
  },
  {
    id: 'fish',
    name: '小鱼',
    hint: '摆出一条向左摆尾、圆圆胖胖的小鱼。',
    difficulty: 1,
    reference: {
      L1: p(1, 5, 2),
      L2: p(3, 7, 2),
      M: p(0, 5, 2),
      S1: p(1, 4, 2),
      S2: p(2, 4, 4),
      SQ: p(0, 3, 3),
      P: p(0, 4, 5),
    },
  },
  {
    id: 'house',
    name: '小屋',
    hint: '尖屋顶配一间平顶侧房的小屋。',
    difficulty: 1,
    reference: {
      L1: p(0, 5, 4),
      L2: p(2, 3, 4),
      M: p(2, 7, 4),
      S1: p(3, 3, 4),
      S2: p(2, 4, 2),
      SQ: p(0, 3, 3),
      P: p(0, 4, 3),
    },
  },
  {
    id: 'sailboat',
    name: '帆船',
    hint: '扬起三角帆，船身稳稳浮在水面上。',
    difficulty: 2,
    reference: {
      L1: p(1, 5, 1),
      L2: p(0, 5, 5),
      M: p(3, 5, 3),
      S1: p(1, 4, 3),
      S2: p(2, 4, 5),
      SQ: p(0, 3, 4),
      P: p(0, 4, 6),
    },
  },
  {
    id: 'rocket',
    name: '火箭',
    hint: '尖尖的箭头、窄窄的箭身和张开的两片尾翼。',
    difficulty: 2,
    reference: {
      L1: p(2, 4, 1),
      L2: p(2, 3, 5),
      M: p(0, 5, 3),
      S1: p(1, 6, 3),
      S2: p(2, 6, 5),
      SQ: p(0, 5, 4),
      P: p(0, 6, 6),
    },
  },
  {
    id: 'mountain',
    name: '大三角',
    hint: '把七块收成一座尖尖的大山。',
    difficulty: 2,
    reference: {
      L1: p(2, 2, 4),
      L2: p(2, 6, 4),
      M: p(2, 4, 2),
      S1: p(3, 6, 2),
      S2: p(0, 5, 5),
      SQ: p(0, 6, 3),
      P: p(0, 4, 4),
    },
  },
  {
    id: 'parallelogram',
    name: '斜帆',
    hint: '斜着立起的一面平行四边形风帆。',
    difficulty: 3,
    reference: {
      L1: p(0, 6, 2),
      L2: p(2, 2, 4),
      M: p(2, 4, 2),
      S1: p(3, 6, 2),
      S2: p(0, 5, 5),
      SQ: p(0, 6, 3),
      P: p(0, 4, 4),
    },
  },
  {
    id: 'brick',
    name: '斜砖',
    hint: '一块斜放的长方形砖板。',
    difficulty: 3,
    reference: {
      L1: p(1, 3, 1),
      L2: p(3, 5, 1),
      M: p(2, 5, 3),
      S1: p(3, 7, 3),
      S2: p(0, 6, 6),
      SQ: p(0, 7, 4),
      P: p(0, 5, 5),
    },
  },
  {
    id: 'slope',
    name: '山坡',
    hint: '左侧陡直、右侧缓缓倾斜的山坡。',
    difficulty: 3,
    reference: {
      L1: p(3, 3, 2),
      L2: p(2, 3, 4),
      M: p(1, 3, 2),
      S1: p(3, 5, 2),
      S2: p(2, 6, 4),
      SQ: p(0, 5, 3),
      P: p(0, 6, 5),
    },
  },
];

export const LEVEL_BY_ID: ReadonlyMap<string, LevelDefinition> = new Map(
  LEVELS.map((level) => [level.id, level]),
);
