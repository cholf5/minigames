import type { SoundCueId } from '../core';
import type { GameStatus } from './2048/engine';

/**
 * Pure mappings from game events to global sound cues.
 * Game modules call `sound.play(cue)` with the result; keeping the decision rules here
 * makes them unit-testable without DOM, Phaser or the sound engine.
 */

export function snakeGameOverCue(won: boolean): SoundCueId {
  return won ? 'win' : 'lose';
}

/** Invalid moves return null so they stay silent; only merges that score make a sound. */
export function game2048MoveCue(
  outcome: { status: GameStatus; gained: number } | null,
): SoundCueId | null {
  if (!outcome) return null;
  if (outcome.status === 'won') return 'win';
  if (outcome.status === 'lost') return 'lose';
  return outcome.gained > 0 ? 'score' : null;
}

export function memoryMatchPairCue(won: boolean): SoundCueId {
  return won ? 'win' : 'match';
}
