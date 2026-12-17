import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  BOARD_SIZE,
  DIFFICULTY_IDS,
  FLEET_SIZE,
  TOTAL_SHIP_CELLS,
  chooseAiShot,
  createEmptyShots,
  randomFleet,
  resolveShot,
  type DifficultyId,
  type ShotMark,
} from './engine';

/**
 * 让 AI 在一套随机舰队上完整打一局：
 * 每一步都走 chooseAiShot → resolveShot，记录用掉的炮弹数与是否有重复落点。
 */
function simulateAiGame(difficulty: DifficultyId, seed: number) {
  const rng = mulberry32(seed);
  const fleet = randomFleet(rng);
  let shots: readonly ShotMark[] = createEmptyShots();
  const fired = new Set<string>();
  let turns = 0;
  let hits = 0;
  let repeats = 0;
  while (turns < BOARD_SIZE * BOARD_SIZE) {
    const pick = chooseAiShot({ shots, difficulty, rng });
    if (!pick) break;
    const key = `${pick.row},${pick.col}`;
    if (fired.has(key)) repeats += 1;
    fired.add(key);
    const { outcome, shots: next } = resolveShot(fleet, shots, pick.row, pick.col);
    if (outcome.kind === 'invalid') {
      repeats += 1;
      break;
    }
    turns += 1;
    if (outcome.kind === 'hit' || outcome.kind === 'sunk') hits += 1;
    shots = next;
    if (outcome.gameOver) break;
  }
  return {
    turns,
    hits,
    repeats,
    destroyed: turns <= BOARD_SIZE * BOARD_SIZE && fired.size === turns,
  };
}

describe('AI full-game simulation', () => {
  it('always sinks the whole fleet without ever repeating a shot, for every difficulty', () => {
    for (const difficulty of DIFFICULTY_IDS) {
      for (let seed = 1; seed <= 25; seed += 1) {
        const result = simulateAiGame(difficulty, seed);
        expect(result.repeats).toBe(0);
        expect(result.hits).toBe(TOTAL_SHIP_CELLS);
        // 必须击沉全部五艘船，且不超过 64 炮
        expect(result.turns).toBeGreaterThanOrEqual(TOTAL_SHIP_CELLS);
        expect(result.turns).toBeLessThanOrEqual(BOARD_SIZE * BOARD_SIZE);
        expect(result.destroyed).toBe(true);
      }
    }
  });

  it('keeps all fired cells distinct until the board is fully resolved', () => {
    for (const difficulty of DIFFICULTY_IDS) {
      const rng = mulberry32(99);
      const fleet = randomFleet(mulberry32(123));
      let shots: readonly ShotMark[] = createEmptyShots();
      const seen = new Set<number>();
      let guard = 0;
      while (guard < 64) {
        guard += 1;
        const pick = chooseAiShot({ shots, difficulty, rng });
        if (!pick) break;
        const index = pick.row * BOARD_SIZE + pick.col;
        expect(seen.has(index)).toBe(false);
        seen.add(index);
        const { outcome, shots: next } = resolveShot(fleet, shots, pick.row, pick.col);
        expect(outcome.kind).not.toBe('invalid');
        shots = next;
        if (outcome.gameOver) break;
      }
      expect(seen.size).toBeLessThanOrEqual(BOARD_SIZE * BOARD_SIZE);
    }
  });

  it('uses strictly fewer average shots as difficulty rises', () => {
    const seeds = Array.from({ length: 40 }, (_, index) => index + 1);
    const average = (difficulty: DifficultyId) => {
      const total = seeds.reduce((sum, seed) => sum + simulateAiGame(difficulty, seed).turns, 0);
      return total / seeds.length;
    };
    const easy = average('easy');
    const normal = average('normal');
    const hard = average('hard');
    // 三档行为明显不同：困难 ≤ 普通 < 简单
    expect(hard).toBeLessThan(normal);
    expect(normal).toBeLessThan(easy);
    // 困难 AI 应在 8×8 棋盘上稳定高效
    expect(hard).toBeLessThan(40);
  });

  it('normal and hard rebound to the neighbourhood right after the first hit', () => {
    // 用同一个随机种子比较：第一发命中后，普通 / 困难的下一发必在命中点相邻格
    const fleet = randomFleet(mulberry32(5));
    for (const difficulty of ['normal', 'hard'] as const) {
      const rng = mulberry32(2025);
      let shots: readonly ShotMark[] = createEmptyShots();
      let firstHit: { row: number; col: number } | null = null;
      let checked = false;
      for (let turn = 0; turn < 64; turn += 1) {
        const pick = chooseAiShot({ shots, difficulty, rng });
        expect(pick).not.toBeNull();
        if (firstHit && !checked) {
          const distance = Math.abs(pick!.row - firstHit.row) + Math.abs(pick!.col - firstHit.col);
          expect(distance).toBe(1);
          checked = true;
        }
        const { outcome, shots: next } = resolveShot(fleet, shots, pick!.row, pick!.col);
        if (!firstHit && outcome.kind === 'hit') {
          firstHit = { row: pick!.row, col: pick!.col };
        }
        shots = next;
        if (outcome.gameOver) break;
      }
      expect(firstHit).not.toBeNull();
      expect(checked).toBe(true);
    }
  });

  it('keeps fleet sizes and counts consistent', () => {
    expect(FLEET_SIZE).toBe(5);
    expect(TOTAL_SHIP_CELLS).toBe(14);
  });
});
