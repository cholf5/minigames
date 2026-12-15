import { describe, expect, it } from 'vitest';
import { Achievements, matchedAchievementIds } from '../core';
import { Storage } from '../core/Storage';
import { MemoryStorage } from '../test/helpers';
import {
  brickBreakerGameWonEvent,
  connectFourMatchWonEvent,
  endlessRunnerDistanceReachedEvent,
  gomokuAiMatchWonEvent,
  klondikeGameWonEvent,
  linkMatchCompletedEvent,
  memoryMatchCompletedEvent,
  minesweeperGameWonEvent,
  neonDodgeWaveReachedEvent,
  nonogramPuzzleCompletedEvent,
  snakeScoreEvent,
  sokobanLevelCompletedEvent,
  spaceShooterWaveReachedEvent,
  sudokuCompletedEvent,
  tableTennisMatchWonEvent,
  tetrisLinesClearedEvent,
  tile2048ReachedEvent,
  towerDefenseGameWonEvent,
  whackAMoleRoundFinishedEvent,
} from './milestoneEvents';

describe('game milestone event mapping', () => {
  it('snake reports score changes and matches at 30', () => {
    expect(matchedAchievementIds(snakeScoreEvent(10))).toEqual([]);
    expect(matchedAchievementIds(snakeScoreEvent(30))).toEqual(['snake-score-30']);
    expect(matchedAchievementIds(snakeScoreEvent(50))).toEqual(['snake-score-30']);
  });

  it('minesweeper matches expert wins only', () => {
    expect(matchedAchievementIds(minesweeperGameWonEvent('beginner'))).toEqual([]);
    expect(matchedAchievementIds(minesweeperGameWonEvent('intermediate'))).toEqual([]);
    expect(matchedAchievementIds(minesweeperGameWonEvent('expert'))).toEqual([
      'minesweeper-expert',
    ]);
  });

  it('tetris reports the lines cleared in a single lock', () => {
    expect(tetrisLinesClearedEvent(4, 4)).toBeNull();
    expect(tetrisLinesClearedEvent(4, 3)).toBeNull();
    expect(tetrisLinesClearedEvent(0, 1)).toEqual({
      gameId: 'tetris',
      type: 'lines-cleared',
      count: 1,
    });
    const four = tetrisLinesClearedEvent(2, 6);
    expect(four).toEqual({ gameId: 'tetris', type: 'lines-cleared', count: 4 });
    expect(four && matchedAchievementIds(four)).toEqual(['tetris-four-lines']);
  });

  it('2048 reports the highest merged tile once it reaches 2048', () => {
    expect(tile2048ReachedEvent([])).toBeNull();
    expect(tile2048ReachedEvent([2, 1024, 512])).toBeNull();
    expect(tile2048ReachedEvent([2048])).toEqual({
      gameId: '2048',
      type: 'tile-reached',
      value: 2048,
    });
    expect(tile2048ReachedEvent([1024, 4096, 2048])).toEqual({
      gameId: '2048',
      type: 'tile-reached',
      value: 4096,
    });
    const reached = tile2048ReachedEvent([2048]);
    expect(reached && matchedAchievementIds(reached)).toEqual(['2048-tile-2048']);
  });

  it('brick-breaker matches clearing all levels', () => {
    expect(matchedAchievementIds(brickBreakerGameWonEvent())).toEqual(['brick-breaker-clear']);
  });

  it('gomoku reports only human wins against AI and matches hard AI wins', () => {
    expect(gomokuAiMatchWonEvent('loss', 'hard')).toBeNull();
    expect(gomokuAiMatchWonEvent('draw', 'hard')).toBeNull();
    const normalWin = gomokuAiMatchWonEvent('win', 'normal');
    expect(normalWin).toEqual({
      gameId: 'gomoku',
      type: 'match-won',
      opponent: 'ai',
      difficulty: 'normal',
    });
    expect(normalWin && matchedAchievementIds(normalWin)).toEqual([]);
    const hardWin = gomokuAiMatchWonEvent('win', 'hard');
    expect(hardWin).toEqual({
      gameId: 'gomoku',
      type: 'match-won',
      opponent: 'ai',
      difficulty: 'hard',
    });
    expect(hardWin && matchedAchievementIds(hardWin)).toEqual(['gomoku-hard-ai']);
  });

  it('memory-match matches completing hard difficulty', () => {
    expect(matchedAchievementIds(memoryMatchCompletedEvent('normal'))).toEqual([]);
    expect(matchedAchievementIds(memoryMatchCompletedEvent('hard'))).toEqual(['memory-match-hard']);
  });

  it('sudoku matches completing expert difficulty', () => {
    expect(matchedAchievementIds(sudokuCompletedEvent('hard'))).toEqual([]);
    expect(matchedAchievementIds(sudokuCompletedEvent('expert'))).toEqual(['sudoku-expert']);
  });

  it('table-tennis reports only player wins and matches hard wins', () => {
    expect(tableTennisMatchWonEvent('ai', 'hard')).toBeNull();
    const normalWin = tableTennisMatchWonEvent('player', 'normal');
    expect(normalWin).toEqual({
      gameId: 'table-tennis',
      type: 'match-won',
      difficulty: 'normal',
    });
    expect(normalWin && matchedAchievementIds(normalWin)).toEqual([]);
    const hardWin = tableTennisMatchWonEvent('player', 'hard');
    expect(hardWin).toEqual({ gameId: 'table-tennis', type: 'match-won', difficulty: 'hard' });
    expect(hardWin && matchedAchievementIds(hardWin)).toEqual(['table-tennis-hard-win']);
  });

  it('space-shooter matches reaching wave 5 with the actual wave number', () => {
    expect(spaceShooterWaveReachedEvent(4)).toEqual({
      gameId: 'space-shooter',
      type: 'wave-reached',
      wave: 4,
    });
    expect(matchedAchievementIds(spaceShooterWaveReachedEvent(4))).toEqual([]);
    expect(matchedAchievementIds(spaceShooterWaveReachedEvent(5))).toEqual([
      'space-shooter-wave-5',
    ]);
    expect(matchedAchievementIds(spaceShooterWaveReachedEvent(6))).toEqual([
      'space-shooter-wave-5',
    ]);
  });

  it('link-match matches completing hard difficulty', () => {
    expect(matchedAchievementIds(linkMatchCompletedEvent('easy'))).toEqual([]);
    expect(matchedAchievementIds(linkMatchCompletedEvent('hard'))).toEqual(['link-match-hard']);
  });

  it('sokoban matches clearing a level within the optimal step count', () => {
    expect(matchedAchievementIds(sokobanLevelCompletedEvent('level-1', 3, 2))).toEqual([]);
    expect(matchedAchievementIds(sokobanLevelCompletedEvent('level-1', 2, 2))).toEqual([
      'sokoban-par-clear',
    ]);
    expect(matchedAchievementIds(sokobanLevelCompletedEvent('level-5', 10, 14))).toEqual([
      'sokoban-par-clear',
    ]);
  });

  it('whack-a-mole matches a round score of at least 400', () => {
    expect(matchedAchievementIds(whackAMoleRoundFinishedEvent(399, 'easy'))).toEqual([]);
    expect(matchedAchievementIds(whackAMoleRoundFinishedEvent(400, 'normal'))).toEqual([
      'whack-a-mole-score-400',
    ]);
    expect(matchedAchievementIds(whackAMoleRoundFinishedEvent(1230, 'hard'))).toEqual([
      'whack-a-mole-score-400',
    ]);
  });

  it('connect-four reports only human AI wins and matches hard AI wins', () => {
    expect(connectFourMatchWonEvent('ai', false, 'hard')).toBeNull();
    expect(connectFourMatchWonEvent('pvp', true, 'hard')).toBeNull();
    const normalWin = connectFourMatchWonEvent('ai', true, 'normal');
    expect(normalWin).toEqual({
      gameId: 'connect-four',
      type: 'match-won',
      opponent: 'ai',
      difficulty: 'normal',
    });
    expect(normalWin && matchedAchievementIds(normalWin)).toEqual([]);
    const hardWin = connectFourMatchWonEvent('ai', true, 'hard');
    expect(hardWin).toEqual({
      gameId: 'connect-four',
      type: 'match-won',
      opponent: 'ai',
      difficulty: 'hard',
    });
    expect(hardWin && matchedAchievementIds(hardWin)).toEqual(['connect-four-hard-ai']);
  });

  it('neon-dodge matches reaching wave 3 with the actual wave number', () => {
    expect(matchedAchievementIds(neonDodgeWaveReachedEvent(2))).toEqual([]);
    expect(matchedAchievementIds(neonDodgeWaveReachedEvent(3))).toEqual(['neon-dodge-wave-3']);
    expect(matchedAchievementIds(neonDodgeWaveReachedEvent(4))).toEqual(['neon-dodge-wave-3']);
  });

  it('klondike matches wins in both draw modes', () => {
    expect(klondikeGameWonEvent(1)).toEqual({
      gameId: 'klondike',
      type: 'game-won',
      drawMode: 1,
    });
    expect(matchedAchievementIds(klondikeGameWonEvent(1))).toEqual(['klondike-win']);
    expect(matchedAchievementIds(klondikeGameWonEvent(3))).toEqual(['klondike-win']);
  });

  it('nonogram matches only 15x15 puzzles', () => {
    expect(nonogramPuzzleCompletedEvent('smile', 5)).toEqual({
      gameId: 'nonogram',
      type: 'puzzle-completed',
      puzzleId: 'smile',
      size: 5,
    });
    expect(matchedAchievementIds(nonogramPuzzleCompletedEvent('mushroom', 10))).toEqual([]);
    expect(matchedAchievementIds(nonogramPuzzleCompletedEvent('tree', 15))).toEqual([
      'nonogram-15x15',
    ]);
    expect(matchedAchievementIds(nonogramPuzzleCompletedEvent('castle', 15))).toEqual([
      'nonogram-15x15',
    ]);
  });

  it('tower-defense matches clearing every wave', () => {
    expect(matchedAchievementIds(towerDefenseGameWonEvent())).toEqual(['tower-defense-victory']);
  });

  it('endless-runner matches a single run of at least 300 metres', () => {
    expect(endlessRunnerDistanceReachedEvent(299)).toEqual({
      gameId: 'endless-runner',
      type: 'distance-reached',
      distance: 299,
    });
    expect(matchedAchievementIds(endlessRunnerDistanceReachedEvent(0))).toEqual([]);
    expect(matchedAchievementIds(endlessRunnerDistanceReachedEvent(299))).toEqual([]);
    expect(matchedAchievementIds(endlessRunnerDistanceReachedEvent(300))).toEqual([
      'endless-runner-300m',
    ]);
    expect(matchedAchievementIds(endlessRunnerDistanceReachedEvent(870))).toEqual([
      'endless-runner-300m',
    ]);
  });

  it('unlocks all 19 game achievements through a real Achievements instance', () => {
    const catalog = [
      'snake',
      'minesweeper',
      'tetris',
      '2048',
      'brick-breaker',
      'gomoku',
      'memory-match',
      'sudoku',
      'table-tennis',
      'space-shooter',
      'link-match',
      'sokoban',
      'whack-a-mole',
      'connect-four',
      'neon-dodge',
      'klondike',
      'nonogram',
      'tower-defense',
      'endless-runner',
    ].map((id) => ({ id, category: ['arcade'] }));
    const achievements = new Achievements({
      storage: new Storage(new MemoryStorage()),
      favorites: { list: () => [], subscribe: () => () => {} },
      catalog: () => catalog,
      categoryIds: ['arcade'],
      now: () => 1000,
    });

    const events = [
      snakeScoreEvent(30),
      minesweeperGameWonEvent('expert'),
      tetrisLinesClearedEvent(0, 4)!,
      tile2048ReachedEvent([2048])!,
      brickBreakerGameWonEvent(),
      gomokuAiMatchWonEvent('win', 'hard')!,
      memoryMatchCompletedEvent('hard'),
      sudokuCompletedEvent('expert'),
      tableTennisMatchWonEvent('player', 'hard')!,
      spaceShooterWaveReachedEvent(5),
      linkMatchCompletedEvent('hard'),
      sokobanLevelCompletedEvent('level-1', 2, 2),
      whackAMoleRoundFinishedEvent(400, 'hard'),
      connectFourMatchWonEvent('ai', true, 'hard')!,
      neonDodgeWaveReachedEvent(3),
      klondikeGameWonEvent(3),
      nonogramPuzzleCompletedEvent('tree', 15),
      towerDefenseGameWonEvent(),
      endlessRunnerDistanceReachedEvent(300),
    ];
    const unlocked: string[] = [];
    for (const event of events) {
      for (const achievement of achievements.reportGameEvent(event)) unlocked.push(achievement.id);
    }
    expect(unlocked).toEqual([
      'snake-score-30',
      'minesweeper-expert',
      'tetris-four-lines',
      '2048-tile-2048',
      'brick-breaker-clear',
      'gomoku-hard-ai',
      'memory-match-hard',
      'sudoku-expert',
      'table-tennis-hard-win',
      'space-shooter-wave-5',
      'link-match-hard',
      'sokoban-par-clear',
      'whack-a-mole-score-400',
      'connect-four-hard-ai',
      'neon-dodge-wave-3',
      'klondike-win',
      'nonogram-15x15',
      'tower-defense-victory',
      'endless-runner-300m',
    ]);
    // Re-reporting is deduplicated and unlocks nothing further.
    for (const event of events) {
      expect(achievements.reportGameEvent(event)).toEqual([]);
    }
  });
});
