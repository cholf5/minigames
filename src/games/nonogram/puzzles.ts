import type { Puzzle, PuzzleSource } from './engine';
import { createPuzzle } from './engine';

/**
 * Ten original pixel-art puzzles, ordered from starter to challenge.
 * Every puzzle is verified in `engine.test.ts` to have exactly one solution and to fit
 * the 5×5 / 10×10 / 15×15 size tiers used by the level selector.
 */
export const NONOGRAM_SOURCES: readonly PuzzleSource[] = [
  {
    id: 'heart',
    name: '暖心',
    tier: 'starter',
    palette: { R: '#fb7185' },
    rows: ['.RR..', 'RRRR.', 'RRRRR', '.RRR.', '..R..'],
  },
  {
    id: 'smile',
    name: '笑脸',
    tier: 'starter',
    palette: { Y: '#fbbf24' },
    rows: ['.YYY.', 'Y.Y.Y', 'YYYYY', 'Y...Y', '.YYY.'],
  },
  {
    id: 'mushroom',
    name: '蘑菇',
    tier: 'normal',
    palette: { R: '#f87171', S: '#fde68a' },
    rows: [
      '..RRRRRR..',
      '.RRRRRRRR.',
      'RRRRRRRRRR',
      'RR.RRRR.RR',
      'RRRRRRRRRR',
      '..SSSSSS..',
      '...SSSS...',
      '...SSSS...',
      '..SSSSSS..',
      '..SSSSSS..',
    ],
  },
  {
    id: 'rocket',
    name: '火箭',
    tier: 'normal',
    palette: { B: '#93c5fd', F: '#fb923c' },
    rows: [
      '....BB....',
      '....BB....',
      '...BBBB...',
      '...BBBB...',
      '..BBBBBB..',
      '..F.BB.F..',
      '..F.BB.F..',
      '..FFFFFF..',
      '.F..BB..F.',
      '.F..BB..F.',
    ],
  },
  {
    id: 'penguin',
    name: '小企鹅',
    tier: 'normal',
    palette: { P: '#67e8f9' },
    rows: [
      '...PPPP...',
      '..PPPPPP..',
      '.PP.PP.PP.',
      '.PP.PP.PP.',
      '..PPPPPP..',
      '..PPPPPP..',
      '.PPPPPPPP.',
      '..PPPPPP..',
      '.P.PP.PP.P',
      '..P....P..',
    ],
  },
  {
    id: 'cactus',
    name: '仙人掌',
    tier: 'hard',
    palette: { C: '#4ade80' },
    rows: [
      '....CC....',
      '..C.CC.C..',
      '..C.CC.C..',
      '.CCCCCCC..',
      '....CC....',
      '.CC.CC.CC.',
      '.CC.CC.CC.',
      '.CCCCCCC..',
      '....CC....',
      '....CC....',
    ],
  },
  {
    id: 'ghost',
    name: '小幽灵',
    tier: 'hard',
    palette: { G: '#c4b5fd' },
    rows: [
      '..GGGG....',
      '.GGGGGG...',
      'GGGGGGGG..',
      'GG.GG.GG..',
      'GG.GG.GG..',
      'GGGGGGGG..',
      'GGGGGGGG..',
      'GGGGGGGG..',
      'GG.GG.GG..',
      'G..G..G...',
    ],
  },
  {
    id: 'lighthouse',
    name: '灯塔',
    tier: 'challenge',
    palette: { W: '#e2e8f0', R: '#fb7185' },
    rows: [
      '......WWW......',
      '.....WWWWW.....',
      '....RR.W.RR....',
      '....RR.W.RR....',
      '...WWWWWWWWW...',
      '...WWW...WWW...',
      '..RRRRRRRRRRR..',
      '..RRRRRRRRRRR..',
      '..WWW.WWW.WWW..',
      '..WWWWWWWWWWW..',
      '.RRRRRRRRRRRRR.',
      '..WWWWWWWWWWW..',
      '...RRRRRRRRR...',
      '..WWWWWWWWWWW..',
      '.RRRRRRRRRRRRR.',
    ],
  },
  {
    id: 'castle',
    name: '城堡',
    tier: 'challenge',
    palette: { S: '#fbbf24', R: '#f87171' },
    rows: [
      '.....R.....R...',
      '....SS.....SS..',
      '....SS.....SS..',
      '...SSSS...SSSS.',
      '..SSSSSSSSSSSS.',
      '..SSSSSSSSSSSS.',
      '..SS.SS.SS.SS..',
      '..SS.SS.SS.SS..',
      '..SSSSSSSSSSSS.',
      '..SS.SS.SS.SS..',
      '..S.S.S..S.S.S.',
      '..S.S.S..S.S.S.',
      '..SSSSSSSSSSSS.',
      '..S.S.S..S.S.S.',
      '..SSSSSSSSSSSS.',
    ],
  },
  {
    id: 'tree',
    name: '森林之树',
    tier: 'challenge',
    palette: { G: '#34d399', T: '#b45309' },
    rows: [
      '.......G.......',
      '......GGG......',
      '.....GGGGG.....',
      '....GGGGGGG....',
      '...GGGGGGGGG...',
      '..GGGGGGGGGGG..',
      '.GGGGGGGGGGGGG.',
      'GGGGGGGGGGGGGGG',
      '.....T.T.......',
      '....TTTTT......',
      '...TTTTTTT.....',
      '....TTTTT......',
      '.....TTT.......',
      '.....TTT.......',
      '.....TTT.......',
    ],
  },
];

/** Parsed puzzles in level order. Importing this validates every definition. */
export const NONOGRAM_PUZZLES: readonly Puzzle[] = NONOGRAM_SOURCES.map((source) =>
  createPuzzle(source),
);

export const NONOGRAM_PUZZLE_IDS: readonly string[] = NONOGRAM_PUZZLES.map((puzzle) => puzzle.id);

export function puzzleIndexById(id: string | null): number {
  if (id === null) return 0;
  const index = NONOGRAM_PUZZLES.findIndex((puzzle) => puzzle.id === id);
  return index >= 0 ? index : 0;
}
