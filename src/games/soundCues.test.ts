import { describe, expect, it } from 'vitest';
import {
  brickBreakerFrameCues,
  connectFourControlCue,
  connectFourDropCue,
  endlessRunnerControlCue,
  endlessRunnerEventCues,
  game2048MoveCue,
  gomokuPlaceCue,
  klondikeEventCues,
  linkMatchSelectCue,
  memoryMatchPairCue,
  minesweeperFlagCue,
  minesweeperRevealCues,
  neonDodgeControlCue,
  neonDodgeEventCues,
  nonogramActionCues,
  nonogramControlCue,
  snakeGameOverCue,
  sokobanControlCue,
  sokobanMoveCue,
  sudokuDigitCue,
  tableTennisEventCues,
  tetrisOutcomeCues,
  towerDefenseEventCues,
  whackBombCue,
  whackControlCue,
  whackHitCue,
  whackResultCue,
  whackRoundCue,
} from './soundCues';

describe('game sound cue mapping', () => {
  it('snake plays lose on game over and win on a full-board win', () => {
    expect(snakeGameOverCue(false)).toBe('lose');
    expect(snakeGameOverCue(true)).toBe('win');
  });

  it('2048 stays silent on invalid moves and non-merging slides', () => {
    expect(game2048MoveCue(null)).toBeNull();
    expect(game2048MoveCue({ status: 'playing', gained: 0 })).toBeNull();
    expect(game2048MoveCue({ status: 'playing', gained: 4 })).toBe('score');
    expect(game2048MoveCue({ status: 'won', gained: 2048 })).toBe('win');
    expect(game2048MoveCue({ status: 'lost', gained: 4 })).toBe('lose');
  });

  it('memory match maps paired and final-pair cues', () => {
    expect(memoryMatchPairCue(false)).toBe('match');
    expect(memoryMatchPairCue(true)).toBe('win');
  });

  it('minesweeper reveals click once, mines hit + lose and wins fanfare', () => {
    expect(minesweeperRevealCues(null)).toEqual([]);
    expect(minesweeperRevealCues({ status: 'playing' })).toEqual(['click']);
    expect(minesweeperRevealCues({ status: 'won' })).toEqual(['win']);
    expect(minesweeperRevealCues({ status: 'lost' })).toEqual(['hit', 'lose']);
    expect(minesweeperFlagCue(false)).toBeNull();
    expect(minesweeperFlagCue(true)).toBe('tick');
  });

  it('tetris maps line clears, level ups and game over', () => {
    expect(tetrisOutcomeCues({ linesCleared: 0, leveledUp: false, gameOver: false })).toEqual([]);
    expect(tetrisOutcomeCues({ linesCleared: 1, leveledUp: false, gameOver: false })).toEqual([
      'clear',
    ]);
    expect(tetrisOutcomeCues({ linesCleared: 3, leveledUp: false, gameOver: false })).toEqual([
      'clear',
    ]);
    expect(tetrisOutcomeCues({ linesCleared: 4, leveledUp: false, gameOver: false })).toEqual([
      'match',
    ]);
    expect(tetrisOutcomeCues({ linesCleared: 1, leveledUp: true, gameOver: false })).toEqual([
      'clear',
      'wave',
    ]);
    expect(tetrisOutcomeCues({ linesCleared: 0, leveledUp: false, gameOver: true })).toEqual([
      'lose',
    ]);
  });

  it('brick breaker plays one cue per frame except final-life hit + lose', () => {
    const base = {
      paddleHit: false,
      hits: [],
      lostBall: false,
      levelCleared: false,
      won: false,
      gameOver: false,
    };
    expect(
      brickBreakerFrameCues({ ...base, paddleHit: true, hits: [{ destroyed: false }] }),
    ).toEqual(['hit']);
    expect(brickBreakerFrameCues({ ...base, paddleHit: true })).toEqual(['bounce']);
    expect(brickBreakerFrameCues({ ...base, hits: [{ destroyed: false }] })).toEqual(['hit']);
    expect(
      brickBreakerFrameCues({
        ...base,
        paddleHit: true,
        hits: [{ destroyed: false }, { destroyed: true }],
      }),
    ).toEqual(['score']);
    expect(brickBreakerFrameCues({ ...base, lostBall: true })).toEqual(['hit']);
    expect(brickBreakerFrameCues({ ...base, lostBall: true, gameOver: true })).toEqual([
      'hit',
      'lose',
    ]);
    expect(brickBreakerFrameCues({ ...base, levelCleared: true })).toEqual(['clear']);
    expect(brickBreakerFrameCues({ ...base, levelCleared: true, won: true })).toEqual(['win']);
    expect(brickBreakerFrameCues(base)).toEqual([]);
  });

  it('gomoku maps placement, win, loss and draw', () => {
    expect(gomokuPlaceCue({ status: 'playing', winner: null }, 'ai', 'black')).toBe('tick');
    expect(gomokuPlaceCue({ status: 'won', winner: 'black' }, 'ai', 'black')).toBe('win');
    expect(gomokuPlaceCue({ status: 'won', winner: 'white' }, 'ai', 'black')).toBe('lose');
    expect(gomokuPlaceCue({ status: 'won', winner: 'white' }, 'ai', 'white')).toBe('win');
    expect(gomokuPlaceCue({ status: 'won', winner: 'white' }, 'pvp', 'black')).toBe('win');
    expect(gomokuPlaceCue({ status: 'draw', winner: null }, 'ai', 'black')).toBe('click');
  });

  it('sudoku maps digit outcomes and conflict errors', () => {
    expect(sudokuDigitCue('ignored')).toBeNull();
    expect(sudokuDigitCue('value')).toBe('tick');
    expect(sudokuDigitCue('value', true)).toBe('error');
    expect(sudokuDigitCue('note')).toBe('tick');
    expect(sudokuDigitCue('won')).toBe('win');
  });

  it('table tennis maps paddle hits, points, serves and match end', () => {
    expect(tableTennisEventCues([], 7)).toEqual([]);
    expect(tableTennisEventCues([{ type: 'wall-bounce' }], 7)).toEqual([]);
    expect(tableTennisEventCues([{ type: 'paddle-hit' }], 7)).toEqual(['bounce']);
    expect(tableTennisEventCues([{ type: 'serve-launch' }], 7)).toEqual(['tick']);
    expect(tableTennisEventCues([{ type: 'score', score: { player: 3, ai: 2 } }], 7)).toEqual([
      'score',
    ]);
    expect(
      tableTennisEventCues(
        [
          { type: 'score', score: { player: 7, ai: 2 } },
          { type: 'game-over', winner: 'player' },
        ],
        7,
      ),
    ).toEqual(['win']);
    expect(
      tableTennisEventCues(
        [
          { type: 'score', score: { player: 6, ai: 7 } },
          { type: 'game-over', winner: 'ai' },
        ],
        7,
      ),
    ).toEqual(['lose']);
  });

  it('link match maps selection, invalid pairs, matches and wins', () => {
    expect(linkMatchSelectCue({ kind: 'noop' })).toBeNull();
    expect(linkMatchSelectCue({ kind: 'first' })).toBe('select');
    expect(linkMatchSelectCue({ kind: 'deselect' })).toBe('click');
    expect(linkMatchSelectCue({ kind: 'invalid' })).toBe('error');
    expect(linkMatchSelectCue({ kind: 'match', won: false })).toBe('match');
    expect(linkMatchSelectCue({ kind: 'match', won: true })).toBe('win');
  });

  it('sokoban maps walking, pushing, blocking, winning and controls', () => {
    expect(sokobanMoveCue({ kind: 'move' })).toBe('move');
    expect(sokobanMoveCue({ kind: 'push', placed: false, won: false })).toBe('hit');
    expect(sokobanMoveCue({ kind: 'push', placed: true, won: false })).toBe('hit');
    expect(sokobanMoveCue({ kind: 'push', placed: true, won: true })).toBe('win');
    expect(sokobanMoveCue({ kind: 'blocked', reason: 'wall' })).toBe('error');
    expect(sokobanMoveCue({ kind: 'blocked', reason: 'box' })).toBe('error');
    expect(sokobanMoveCue({ kind: 'ignored' })).toBeNull();
    for (const action of ['undo', 'reset', 'level-select', 'switch-level', 'next'] as const) {
      expect(sokobanControlCue(action)).toBe('click');
    }
  });

  it('connect four maps drops, wins, losses, draws, invalid columns and controls', () => {
    expect(connectFourDropCue({ status: 'playing', winner: null }, 'ai', 1)).toBe('move');
    expect(connectFourDropCue({ status: 'won', winner: 1 }, 'ai', 1)).toBe('win');
    expect(connectFourDropCue({ status: 'won', winner: 2 }, 'ai', 1)).toBe('lose');
    expect(connectFourDropCue({ status: 'won', winner: 2 }, 'ai', 2)).toBe('win');
    expect(connectFourDropCue({ status: 'won', winner: 2 }, 'pvp', 1)).toBe('win');
    expect(connectFourDropCue({ status: 'draw', winner: null }, 'ai', 1)).toBe('click');
    expect(connectFourDropCue(null, 'ai', 1)).toBe('error');
    for (const action of ['undo', 'restart', 'mode', 'difficulty', 'side'] as const) {
      expect(connectFourControlCue(action)).toBe('click');
    }
  });

  it('whack-a-mole maps hits, golden, bombs, round flow, results and controls', () => {
    expect(whackHitCue('normal', false)).toBe('hit');
    expect(whackHitCue('normal', true)).toBe('score');
    expect(whackHitCue('golden', false)).toBe('powerup');
    expect(whackHitCue('golden', true)).toBe('powerup');
    expect(whackBombCue()).toBe('error');
    expect(whackRoundCue('start')).toBe('select');
    expect(whackRoundCue('tick')).toBe('tick');
    expect(whackRoundCue('go')).toBe('tick');
    expect(whackResultCue(0)).toBe('lose');
    expect(whackResultCue(10)).toBe('win');
    expect(whackControlCue('restart')).toBe('click');
    expect(whackControlCue('difficulty')).toBe('click');
  });

  it('neon dodge maps waves, damage, pickups, shields, controls and run end', () => {
    expect(neonDodgeEventCues([{ type: 'stage-up', stage: 2 }])).toEqual(['wave']);
    expect(neonDodgeEventCues([{ type: 'hit', gameOver: false }])).toEqual(['hit']);
    expect(neonDodgeEventCues([{ type: 'hit', gameOver: true }, { type: 'game-over' }])).toEqual([
      'hit',
      'lose',
    ]);
    expect(neonDodgeEventCues([{ type: 'pickup', kind: 'energy' }])).toEqual(['score']);
    expect(neonDodgeEventCues([{ type: 'pickup', kind: 'shield' }])).toEqual(['powerup']);
    expect(
      neonDodgeEventCues([
        { type: 'pickup', kind: 'energy' },
        { type: 'shield-start', reason: 'energy' },
      ]),
    ).toEqual(['score', 'powerup']);
    expect(neonDodgeEventCues([{ type: 'shield-start', reason: 'pickup' }])).toEqual([]);
    expect(neonDodgeEventCues([{ type: 'shield-absorb' }])).toEqual(['bounce']);
    expect(neonDodgeEventCues([{ type: 'graze' }])).toEqual([]);
    expect(neonDodgeEventCues([{ type: 'game-over' }])).toEqual(['lose']);
    expect(neonDodgeControlCue('start')).toBe('select');
    expect(neonDodgeControlCue('restart')).toBe('select');
  });

  it('klondike maps selections, flips, foundations, controls and victory', () => {
    expect(klondikeEventCues({ type: 'select' })).toEqual(['select']);
    expect(klondikeEventCues({ type: 'deselect' })).toEqual(['click']);
    expect(klondikeEventCues({ type: 'draw' })).toEqual(['flip']);
    expect(klondikeEventCues({ type: 'recycle' })).toEqual(['flip']);
    expect(klondikeEventCues({ type: 'move', flipped: false })).toEqual(['move']);
    expect(klondikeEventCues({ type: 'move', flipped: true })).toEqual(['flip']);
    expect(klondikeEventCues({ type: 'foundation', won: false, completedSuit: false })).toEqual([
      'score',
    ]);
    expect(klondikeEventCues({ type: 'foundation', won: false, completedSuit: true })).toEqual([
      'match',
    ]);
    expect(klondikeEventCues({ type: 'foundation', won: true, completedSuit: true })).toEqual([
      'win',
    ]);
    expect(klondikeEventCues({ type: 'invalid' })).toEqual(['error']);
    expect(klondikeEventCues({ type: 'undo' })).toEqual(['click']);
    expect(klondikeEventCues({ type: 'new-game' })).toEqual(['click']);
    expect(klondikeEventCues({ type: 'auto-collect' })).toEqual(['tick']);
    expect(klondikeEventCues({ type: 'win' })).toEqual(['win']);
  });

  it('nonogram keeps fills soft, adds one chime per completed line and wins loudly', () => {
    expect(nonogramActionCues({ kind: 'fill' })).toEqual(['tick']);
    expect(nonogramActionCues({ kind: 'fill', mistake: true })).toEqual(['error']);
    expect(nonogramActionCues({ kind: 'fill', completedLines: 2 })).toEqual(['tick', 'score']);
    expect(nonogramActionCues({ kind: 'clear' })).toEqual(['click']);
    expect(nonogramActionCues({ kind: 'mark' })).toEqual(['move']);
    expect(nonogramActionCues({ kind: 'mark', completedLines: 1 })).toEqual(['move', 'score']);
    expect(nonogramActionCues({ kind: 'unmark' })).toEqual(['click']);
    expect(nonogramActionCues({ kind: 'hint' })).toEqual(['powerup']);
    expect(nonogramActionCues({ kind: 'hint', completedLines: 1 })).toEqual(['powerup']);
    expect(nonogramActionCues({ kind: 'fill', won: true })).toEqual(['win']);
    expect(nonogramActionCues({ kind: 'fill', mistake: true, won: true })).toEqual(['win']);
  });

  it('endless runner maps jumps, coins, stages and the fatal collision', () => {
    expect(endlessRunnerEventCues([])).toEqual([]);
    expect(endlessRunnerEventCues([{ type: 'jump' }])).toEqual(['select']);
    expect(endlessRunnerEventCues([{ type: 'jump', double: true }])).toEqual(['tick']);
    expect(endlessRunnerEventCues([{ type: 'slide' }])).toEqual(['move']);
    expect(endlessRunnerEventCues([{ type: 'land' }])).toEqual([]);
    expect(endlessRunnerEventCues([{ type: 'coin' }])).toEqual(['score']);
    expect(endlessRunnerEventCues([{ type: 'coin' }, { type: 'coin' }, { type: 'coin' }])).toEqual([
      'score',
    ]);
    expect(
      endlessRunnerEventCues([
        { type: 'jump' },
        { type: 'coin' },
        { type: 'stage-up' },
        { type: 'hit' },
        { type: 'game-over' },
      ]),
    ).toEqual(['select', 'score', 'wave', 'hit', 'lose']);
    expect(endlessRunnerControlCue('start')).toBe('select');
    expect(endlessRunnerControlCue('restart')).toBe('select');
  });

  it('tower defense maps building, combat and wave feedback', () => {
    expect(towerDefenseEventCues({ type: 'build' })).toEqual(['select']);
    expect(towerDefenseEventCues({ type: 'upgrade' })).toEqual(['select']);
    expect(towerDefenseEventCues({ type: 'sell' })).toEqual(['click']);
    expect(towerDefenseEventCues({ type: 'speed' })).toEqual(['click']);
    expect(towerDefenseEventCues({ type: 'denied' })).toEqual(['error']);
    expect(towerDefenseEventCues({ type: 'wave' })).toEqual(['wave']);
    expect(towerDefenseEventCues({ type: 'wave-cleared' })).toEqual(['clear']);
    expect(towerDefenseEventCues({ type: 'victory' })).toEqual(['win']);
    expect(towerDefenseEventCues({ type: 'shot', tower: 'pulse' })).toEqual(['shoot']);
    expect(towerDefenseEventCues({ type: 'impact', tower: 'pulse' })).toEqual(['hit']);
    expect(towerDefenseEventCues({ type: 'impact', tower: 'mortar' })).toEqual(['bounce']);
    expect(towerDefenseEventCues({ type: 'kill' })).toEqual(['score']);
    expect(towerDefenseEventCues({ type: 'leak', fatal: false })).toEqual(['error']);
    expect(towerDefenseEventCues({ type: 'leak', fatal: true })).toEqual(['lose']);
  });

  it('nonogram controls click and level changes select', () => {
    expect(nonogramControlCue('mode')).toBe('click');
    expect(nonogramControlCue('reset')).toBe('click');
    expect(nonogramControlCue('error-toggle')).toBe('click');
    expect(nonogramControlCue('level')).toBe('select');
    expect(nonogramControlCue('next')).toBe('select');
  });
});
