import type { Difficulty3, GameEvent } from '../core';

/**
 * Pure mappings from game state transitions to achievement milestone events.
 * Game modules call `achievements.reportGameEvent` with the result; keeping the
 * transition rules here makes them unit-testable without DOM or Phaser.
 */

export type MinesweeperDifficulty = 'beginner' | 'intermediate' | 'expert';
export type SudokuDifficulty = Difficulty3 | 'expert';
export type GomokuOutcome = 'win' | 'loss' | 'draw';
export type TableTennisWinner = 'player' | 'ai';
export type ConnectFourMode = 'ai' | 'pvp';

export function snakeScoreEvent(score: number): GameEvent {
  return { gameId: 'snake', type: 'score', score };
}

export function minesweeperGameWonEvent(difficulty: MinesweeperDifficulty): GameEvent {
  return { gameId: 'minesweeper', type: 'game-won', difficulty };
}

/** Reports the number of rows cleared since the previous observed total, or null if none. */
export function tetrisLinesClearedEvent(previousLines: number, lines: number): GameEvent | null {
  const count = lines - previousLines;
  if (!Number.isFinite(count) || count <= 0) return null;
  return { gameId: 'tetris', type: 'lines-cleared', count };
}

/** Reports the highest merged tile when a move creates a tile of at least 2048. */
export function tile2048ReachedEvent(mergedValues: readonly number[]): GameEvent | null {
  let highest = 0;
  for (const value of mergedValues) {
    if (Number.isFinite(value) && value > highest) highest = value;
  }
  if (highest < 2048) return null;
  return { gameId: '2048', type: 'tile-reached', value: highest };
}

export function brickBreakerGameWonEvent(): GameEvent {
  return { gameId: 'brick-breaker', type: 'game-won' };
}

/** Only a human win in AI mode reports a match event; losses and draws do not. */
export function gomokuAiMatchWonEvent(
  result: GomokuOutcome,
  difficulty: Difficulty3,
): GameEvent | null {
  if (result !== 'win') return null;
  return { gameId: 'gomoku', type: 'match-won', opponent: 'ai', difficulty };
}

export function memoryMatchCompletedEvent(difficulty: Difficulty3): GameEvent {
  return { gameId: 'memory-match', type: 'completed', difficulty };
}

export function sudokuCompletedEvent(difficulty: SudokuDifficulty): GameEvent {
  return { gameId: 'sudoku', type: 'completed', difficulty };
}

/** Only the player winning the match reports a match event. */
export function tableTennisMatchWonEvent(
  winner: TableTennisWinner,
  difficulty: Difficulty3,
): GameEvent | null {
  if (winner !== 'player') return null;
  return { gameId: 'table-tennis', type: 'match-won', difficulty };
}

export function spaceShooterWaveReachedEvent(wave: number): GameEvent {
  return { gameId: 'space-shooter', type: 'wave-reached', wave };
}

export function linkMatchCompletedEvent(difficulty: Difficulty3): GameEvent {
  return { gameId: 'link-match', type: 'completed', difficulty };
}

/** Reports a cleared Sokoban level together with its optimal step count. */
export function sokobanLevelCompletedEvent(levelId: string, steps: number, par: number): GameEvent {
  return { gameId: 'sokoban', type: 'level-completed', levelId, steps, par };
}

export function whackAMoleRoundFinishedEvent(score: number, difficulty: Difficulty3): GameEvent {
  return { gameId: 'whack-a-mole', type: 'round-finished', score, difficulty };
}

/** Only a human win against the computer reports a match event. */
export function connectFourMatchWonEvent(
  mode: ConnectFourMode,
  humanWon: boolean,
  difficulty: Difficulty3,
): GameEvent | null {
  if (mode !== 'ai' || !humanWon) return null;
  return { gameId: 'connect-four', type: 'match-won', opponent: 'ai', difficulty };
}

export function neonDodgeWaveReachedEvent(wave: number): GameEvent {
  return { gameId: 'neon-dodge', type: 'wave-reached', wave };
}

/** Reports a completed Klondike deal for either draw mode. */
export function klondikeGameWonEvent(drawMode: 1 | 3): GameEvent {
  return { gameId: 'klondike', type: 'game-won', drawMode };
}

/** Reports a solved Nonogram together with its board size (width = height). */
export function nonogramPuzzleCompletedEvent(puzzleId: string, size: number): GameEvent {
  return { gameId: 'nonogram', type: 'puzzle-completed', puzzleId, size };
}

export function towerDefenseGameWonEvent(): GameEvent {
  return { gameId: 'tower-defense', type: 'game-won' };
}

/** Reports the metres travelled in a finished Endless Runner run. */
export function endlessRunnerDistanceReachedEvent(distance: number): GameEvent {
  return { gameId: 'endless-runner', type: 'distance-reached', distance };
}
