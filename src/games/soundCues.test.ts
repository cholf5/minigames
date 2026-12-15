import { describe, expect, it } from 'vitest';
import { game2048MoveCue, memoryMatchPairCue, snakeGameOverCue } from './soundCues';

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
});
