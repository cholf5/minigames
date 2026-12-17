import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  BOARD_SIZE,
  BattleshipEngine,
  DEFAULT_DIFFICULTY,
  DEFAULT_PREFS,
  DIFFICULTIES,
  DIFFICULTY_IDS,
  EASY_TRACK_CHANCE,
  FLEET,
  FLEET_SIZE,
  MAX_SHIP_SIZE,
  PLACEMENT_ERROR_TEXT,
  TOTAL_SHIP_CELLS,
  checkShipPlacement,
  chooseAiShot,
  coordLabel,
  createEmptyShots,
  createPlacement,
  evaluateGame,
  flipOrientation,
  getDifficulty,
  getShipSpec,
  getStatsFor,
  inBounds,
  isDifficultyId,
  isOrientation,
  isShipSunk,
  randomFleet,
  resolveShot,
  sanitizeDifficulty,
  sanitizeDifficultyStats,
  sanitizePrefs,
  sanitizeStats,
  shipCells,
  validateFleet,
  type Coord,
  type Orientation,
  type PlacementRequest,
  type ShipPlacement,
  type ShotMark,
  type ShotsGrid,
} from './engine';

/** 一套合法且已知坐标的舰队，用于确定性规则测试。 */
const VALID_FLEET: readonly PlacementRequest[] = [
  { shipId: 'battleship', row: 0, col: 0, orientation: 'h' }, // (0,0)-(0,3)
  { shipId: 'cruiser', row: 2, col: 0, orientation: 'h' }, // (2,0)-(2,2)
  { shipId: 'destroyer', row: 4, col: 5, orientation: 'v' }, // (4,5)-(6,5)
  { shipId: 'submarine', row: 7, col: 0, orientation: 'h' }, // (7,0)-(7,1)
  { shipId: 'torpedo', row: 6, col: 7, orientation: 'v' }, // (6,7)-(7,7)
];

function buildFleet(requests: readonly PlacementRequest[] = VALID_FLEET): ShipPlacement[] {
  return requests.map((request) => {
    const spec = getShipSpec(request.shipId);
    if (!spec) throw new Error(`missing spec ${request.shipId}`);
    return createPlacement(spec, request.row, request.col, request.orientation);
  });
}

function placeAll(engine: BattleshipEngine, requests: readonly PlacementRequest[] = VALID_FLEET) {
  for (const request of requests) expect(engine.placeShip(request).ok).toBe(true);
}

function shotIndex(row: number, col: number): number {
  return row * BOARD_SIZE + col;
}

function withMarks(marks: Record<string, ShotMark>): ShotMark[] {
  const shots = createEmptyShots();
  for (const [key, mark] of Object.entries(marks)) {
    const [row, col] = key.split(',').map(Number) as [number, number];
    shots[shotIndex(row, col)] = mark;
  }
  return shots;
}

describe('fleet definition', () => {
  it('defines five ships totalling 14 cells with the largest at 4', () => {
    expect(FLEET_SIZE).toBe(5);
    expect(FLEET.map((spec) => spec.size)).toEqual([4, 3, 3, 2, 2]);
    expect(TOTAL_SHIP_CELLS).toBe(14);
    expect(MAX_SHIP_SIZE).toBe(4);
    expect(new Set(FLEET.map((spec) => spec.id)).size).toBe(FLEET.length);
    for (const spec of FLEET) {
      expect(spec.name.trim().length).toBeGreaterThan(0);
      expect(spec.id).toMatch(/^[a-z]+$/);
      expect(getShipSpec(spec.id)).toBe(spec);
    }
    expect(getShipSpec('carrier')).toBeUndefined();
  });

  it('has Chinese labels and hints for each difficulty', () => {
    expect(DIFFICULTY_IDS).toEqual(['easy', 'normal', 'hard']);
    expect(DIFFICULTIES.map((def) => def.id)).toEqual([...DIFFICULTY_IDS]);
    expect(DEFAULT_DIFFICULTY).toBe('normal');
    for (const def of DIFFICULTIES) {
      expect(def.label.trim().length).toBeGreaterThan(0);
      expect(def.blurb.trim().length).toBeGreaterThan(0);
      expect(def.hint.trim().length).toBeGreaterThan(0);
      expect(getDifficulty(def.id)).toBe(def);
    }
    expect(() => getDifficulty('nightmare' as never)).toThrow();
    expect(isDifficultyId('hard')).toBe(true);
    expect(isDifficultyId('HARD')).toBe(false);
    expect(isDifficultyId(null)).toBe(false);
    expect(isDifficultyId(2)).toBe(false);
    expect(sanitizeDifficulty('easy')).toBe('easy');
    expect(sanitizeDifficulty('bogus')).toBe(DEFAULT_DIFFICULTY);
    expect(sanitizeDifficulty(undefined)).toBe(DEFAULT_DIFFICULTY);
  });
});

describe('coordinates and geometry', () => {
  it('labels cells like a nautical chart', () => {
    expect(coordLabel({ row: 0, col: 0 })).toBe('A1');
    expect(coordLabel({ row: 7, col: 7 })).toBe('H8');
    expect(coordLabel({ row: 2, col: 3 })).toBe('D3');
  });

  it('checks bounds strictly', () => {
    expect(inBounds(0, 0)).toBe(true);
    expect(inBounds(7, 7)).toBe(true);
    expect(inBounds(-1, 0)).toBe(false);
    expect(inBounds(0, 8)).toBe(false);
    expect(inBounds(8, 0)).toBe(false);
    expect(inBounds(1.5, 2)).toBe(false);
    expect(inBounds(Number.NaN, 0)).toBe(false);
  });

  it('lays ships horizontally or vertically only', () => {
    expect(shipCells(1, 2, 3, 'h')).toEqual([
      { row: 1, col: 2 },
      { row: 1, col: 3 },
      { row: 1, col: 4 },
    ]);
    expect(shipCells(1, 2, 2, 'v')).toEqual([
      { row: 1, col: 2 },
      { row: 2, col: 2 },
    ]);
    expect(shipCells(1, 2, 3, 'diagonal' as Orientation)).toEqual([]);
    expect(shipCells(1, 2, 0, 'h')).toEqual([]);
  });

  it('flips orientation and validates it at runtime', () => {
    expect(flipOrientation('h')).toBe('v');
    expect(flipOrientation('v')).toBe('h');
    expect(isOrientation('h')).toBe(true);
    expect(isOrientation('v')).toBe(true);
    expect(isOrientation('diagonal')).toBe(false);
    expect(isOrientation(undefined)).toBe(false);
  });
});

describe('placement validation', () => {
  const empty: ShipPlacement[] = [];

  it('accepts a valid horizontal or vertical placement', () => {
    const horizontal = checkShipPlacement(empty, {
      shipId: 'battleship',
      row: 0,
      col: 0,
      orientation: 'h',
    });
    expect(horizontal).toEqual({
      ok: true,
      cells: [
        { row: 0, col: 0 },
        { row: 0, col: 1 },
        { row: 0, col: 2 },
        { row: 0, col: 3 },
      ],
    });
    const vertical = checkShipPlacement(empty, {
      shipId: 'torpedo',
      row: 6,
      col: 7,
      orientation: 'v',
    });
    expect(vertical.ok).toBe(true);
  });

  it('rejects diagonal, out-of-bounds, non-integer and unknown-ship requests', () => {
    expect(
      checkShipPlacement(empty, { shipId: 'cruiser', row: 0, col: 0, orientation: 'd' as never }),
    ).toEqual({ ok: false, reason: 'invalid-orientation' });
    // 起点在界内，但 4 格船尾越界
    expect(
      checkShipPlacement(empty, { shipId: 'battleship', row: 0, col: 6, orientation: 'h' }),
    ).toEqual({ ok: false, reason: 'out-of-bounds' });
    expect(
      checkShipPlacement(empty, { shipId: 'battleship', row: 6, col: 0, orientation: 'v' }),
    ).toEqual({ ok: false, reason: 'out-of-bounds' });
    expect(
      checkShipPlacement(empty, { shipId: 'cruiser', row: -1, col: 0, orientation: 'h' }),
    ).toEqual({ ok: false, reason: 'out-of-bounds' });
    expect(
      checkShipPlacement(empty, { shipId: 'cruiser', row: 0.5, col: 0, orientation: 'h' }),
    ).toEqual({ ok: false, reason: 'out-of-bounds' });
    expect(
      checkShipPlacement(empty, { shipId: 'carrier', row: 0, col: 0, orientation: 'h' }),
    ).toEqual({ ok: false, reason: 'unknown-ship' });
  });

  it('rejects overlap with any already placed ship (including 1-cell touching)', () => {
    const fleet = buildFleet();
    const overlap = checkShipPlacement(fleet, {
      shipId: 'submarine',
      row: 0,
      col: 3,
      orientation: 'v',
    });
    expect(overlap).toEqual({ ok: false, reason: 'overlap' });
    // 紧挨着但不重叠是允许的
    const adjacent = checkShipPlacement(fleet, {
      shipId: 'submarine',
      row: 1,
      col: 0,
      orientation: 'h',
    });
    expect(adjacent.ok).toBe(true);
  });

  it('ignores the ship being moved when checking overlap', () => {
    const fleet = buildFleet();
    const moved = checkShipPlacement(
      fleet,
      { shipId: 'cruiser', row: 2, col: 1, orientation: 'h' },
      'cruiser',
    );
    expect(moved.ok).toBe(true);
    const blocked = checkShipPlacement(fleet, {
      shipId: 'cruiser',
      row: 2,
      col: 1,
      orientation: 'h',
    });
    expect(blocked).toEqual({ ok: false, reason: 'overlap' });
  });

  it('validates a complete fleet', () => {
    expect(validateFleet(VALID_FLEET)).toEqual({ ok: true });
    expect(validateFleet(buildFleet())).toEqual({ ok: true });
    expect(validateFleet(VALID_FLEET.slice(0, 4))).toEqual({ ok: false, reason: 'missing-ship' });
    expect(validateFleet([...VALID_FLEET, VALID_FLEET[0]!])).toEqual({
      ok: false,
      reason: 'fleet-size',
    });
    expect(validateFleet([...VALID_FLEET.slice(0, 4), VALID_FLEET[0]!])).toEqual({
      ok: false,
      reason: 'duplicate-ship',
    });
    expect(
      validateFleet([
        ...VALID_FLEET.slice(0, 4),
        { shipId: 'ufo', row: 7, col: 4, orientation: 'h' },
      ]),
    ).toEqual({ ok: false, reason: 'unknown-ship' });
    // 把潜艇放在巡洋舰上 → 重叠
    expect(
      validateFleet([
        ...VALID_FLEET.slice(0, 4),
        { shipId: 'torpedo', row: 2, col: 1, orientation: 'v' },
      ]),
    ).toEqual({ ok: false, reason: 'overlap' });
    // 超出边界
    expect(
      validateFleet([
        ...VALID_FLEET.slice(0, 4),
        { shipId: 'torpedo', row: 7, col: 7, orientation: 'v' },
      ]),
    ).toEqual({ ok: false, reason: 'out-of-bounds' });
    // 斜放
    expect(
      validateFleet([
        ...VALID_FLEET.slice(0, 4),
        { shipId: 'torpedo', row: 6, col: 7, orientation: 'diag' as never },
      ]),
    ).toEqual({ ok: false, reason: 'invalid-orientation' });
    // 每一条错误都有中文提示
    for (const reason of Object.keys(PLACEMENT_ERROR_TEXT)) {
      expect(
        PLACEMENT_ERROR_TEXT[reason as keyof typeof PLACEMENT_ERROR_TEXT].length,
      ).toBeGreaterThan(0);
    }
  });
});

describe('randomFleet', () => {
  it('is deterministic for a given seeded random source', () => {
    const a = randomFleet(mulberry32(1234));
    const b = randomFleet(mulberry32(1234));
    expect(a).toEqual(b);
    const c = randomFleet(mulberry32(98765));
    expect(c).not.toEqual(a);
  });

  it('always produces a complete, legal fleet across many seeds', () => {
    for (let seed = 0; seed < 150; seed += 1) {
      const fleet = randomFleet(mulberry32(seed));
      expect(fleet).toHaveLength(FLEET_SIZE);
      expect(validateFleet(fleet)).toEqual({ ok: true });
      expect(fleet.map((ship) => ship.shipId)).toEqual(FLEET.map((spec) => spec.id));
      for (const ship of fleet) {
        expect(ship.cells).toHaveLength(ship.size);
        expect(ship.cells.every((cell) => inBounds(cell.row, cell.col))).toBe(true);
      }
      // 没有任何两个格子重合
      const keys = new Set(
        fleet.flatMap((ship) => ship.cells.map((cell) => `${cell.row},${cell.col}`)),
      );
      expect(keys.size).toBe(TOTAL_SHIP_CELLS);
    }
  });

  it('returns an empty fleet when the board is too small', () => {
    expect(randomFleet(mulberry32(1), 3)).toEqual([]);
  });
});

describe('resolveShot', () => {
  const fleet = buildFleet();

  it('reports a miss on open water and marks the cell', () => {
    const shots = createEmptyShots();
    const { outcome, shots: next } = resolveShot(fleet, shots, 1, 1);
    expect(outcome).toEqual({ kind: 'miss', row: 1, col: 1, sunk: false, gameOver: false });
    expect(next[shotIndex(1, 1)]).toBe('miss');
    // 纯函数：原数组不被修改
    expect(shots[shotIndex(1, 1)]).toBe('none');
  });

  it('rejects out-of-bounds and already-fired cells without changing the board', () => {
    const shots = withMarks({ '1,1': 'miss', '0,0': 'hit' });
    const out = resolveShot(fleet, shots, 9, 0);
    expect(out.outcome.kind).toBe('invalid');
    expect(out.shots).toBe(shots);
    const again = resolveShot(fleet, shots, 1, 1);
    expect(again.outcome.kind).toBe('invalid');
    expect(again.shots).toBe(shots);
    const onHit = resolveShot(fleet, shots, 0, 0);
    expect(onHit.outcome.kind).toBe('invalid');
    expect(onHit.shots).toBe(shots);
  });

  it('reports a hit without revealing the whole ship, then a sunk with all cells', () => {
    const first = resolveShot(fleet, createEmptyShots(), 2, 0);
    expect(first.outcome.kind).toBe('hit');
    expect(first.outcome.shipId).toBe('cruiser');
    expect(first.outcome.shipName).toBe('巡洋舰');
    expect(first.outcome.sunk).toBe(false);
    expect(first.outcome.gameOver).toBe(false);
    expect(first.outcome.shipCells).toBeUndefined();
    expect(first.shots[shotIndex(2, 0)]).toBe('hit');

    const second = resolveShot(fleet, first.shots, 2, 1);
    expect(second.outcome.kind).toBe('hit');
    expect(second.shots[shotIndex(2, 1)]).toBe('hit');

    const third = resolveShot(fleet, second.shots, 2, 2);
    expect(third.outcome.kind).toBe('sunk');
    expect(third.outcome.sunk).toBe(true);
    expect(third.outcome.gameOver).toBe(false);
    expect(third.outcome.shipName).toBe('巡洋舰');
    expect(third.outcome.shipCells).toEqual([
      { row: 2, col: 0 },
      { row: 2, col: 1 },
      { row: 2, col: 2 },
    ]);
    for (const cell of third.outcome.shipCells ?? []) {
      expect(third.shots[shotIndex(cell.row, cell.col)]).toBe('sunk');
    }
    expect(isShipSunk(fleet[1]!, third.shots)).toBe(true);
    expect(isShipSunk(fleet[0]!, third.shots)).toBe(false);
  });

  it('flags gameOver only when the very last ship cell is sunk', () => {
    let shots: ShotsGrid = createEmptyShots();
    let last = resolveShot(fleet, shots, 0, 0);
    const order: Coord[] = [];
    for (const ship of fleet) {
      for (const cell of ship.cells) order.push(cell);
    }
    // 按顺序打完全部 14 格，只有最后一炮 gameOver
    for (let index = 0; index < order.length; index += 1) {
      const cell = order[index]!;
      last = resolveShot(fleet, shots, cell.row, cell.col);
      shots = last.shots;
      expect(last.outcome.gameOver).toBe(index === order.length - 1);
    }
    expect(last.outcome.kind).toBe('sunk');
    expect(last.outcome.shipId).toBe('torpedo');
    expect(last.outcome.shipName).toBe('鱼雷艇');
    const shipKeys = new Set(order.map((cell) => shotIndex(cell.row, cell.col)));
    for (const [index, mark] of shots.entries()) {
      expect(mark).toBe(shipKeys.has(index) ? 'sunk' : 'none');
    }
  });
});

describe('chooseAiShot strategies', () => {
  const scripted = (values: readonly number[]): (() => number) => {
    let index = 0;
    return () => {
      const value = values[index];
      index += 1;
      return value ?? 0;
    };
  };

  it('never repeats a fired cell and returns null on a full board', () => {
    const full: ShotMark[] = Array.from({ length: BOARD_SIZE * BOARD_SIZE }, () => 'miss');
    for (const difficulty of DIFFICULTY_IDS) {
      expect(chooseAiShot({ shots: full, difficulty, rng: mulberry32(1) })).toBeNull();
    }
    // 只剩一个未知格时，无论难度都必须选它
    const almost = [...full];
    almost[shotIndex(5, 6)] = 'none';
    for (const difficulty of DIFFICULTY_IDS) {
      expect(chooseAiShot({ shots: almost, difficulty, rng: mulberry32(99) })).toEqual({
        row: 5,
        col: 6,
      });
    }
  });

  it('never returns a cell that was already miss / hit / sunk (randomized states)', () => {
    for (const difficulty of DIFFICULTY_IDS) {
      const rng = mulberry32(4242);
      for (let trial = 0; trial < 30; trial += 1) {
        const shots: ShotMark[] = [];
        for (let index = 0; index < BOARD_SIZE * BOARD_SIZE; index += 1) {
          const roll = rng();
          shots.push(roll < 0.3 ? 'miss' : roll < 0.42 ? 'hit' : roll < 0.5 ? 'sunk' : 'none');
        }
        const pick = chooseAiShot({ shots, difficulty, rng });
        if (shots.every((mark) => mark !== 'none')) {
          expect(pick).toBeNull();
        } else {
          expect(pick).not.toBeNull();
          expect(shots[shotIndex(pick!.row, pick!.col)]).toBe('none');
          expect(inBounds(pick!.row, pick!.col)).toBe(true);
        }
      }
    }
  });

  it('easy: mostly random, occasionally tracks a hit neighbour', () => {
    const hitOnly = withMarks({ '3,3': 'hit' });
    // 第一次 roll >= 0.3 → 不追踪，整盘随机选格
    const randomPick = chooseAiShot({
      shots: hitOnly,
      difficulty: 'easy',
      rng: scripted([0.9, 0]),
    });
    expect(randomPick).toEqual({ row: 0, col: 0 });
    // 第一次 roll < 0.3 → 追踪命中点相邻格
    const trackPick = chooseAiShot({ shots: hitOnly, difficulty: 'easy', rng: scripted([0.1, 0]) });
    expect([
      { row: 2, col: 3 },
      { row: 4, col: 3 },
      { row: 3, col: 2 },
      { row: 3, col: 4 },
    ]).toContainEqual(trackPick);
    expect(Math.abs(trackPick!.row - 3) + Math.abs(trackPick!.col - 3)).toBe(1);
    // 追踪概率确实小于一半
    expect(EASY_TRACK_CHANCE).toBeGreaterThan(0);
    expect(EASY_TRACK_CHANCE).toBeLessThan(0.5);
    // 没有任何命中时只做随机
    const plain = chooseAiShot({
      shots: createEmptyShots(),
      difficulty: 'easy',
      rng: scripted([0]),
    });
    expect(plain).toEqual({ row: 0, col: 0 });
  });

  it('normal: always targets unknown neighbours of an unresolved hit', () => {
    const hitOnly = withMarks({ '3,3': 'hit' });
    for (const roll of [0, 0.2, 0.5, 0.99]) {
      const pick = chooseAiShot({ shots: hitOnly, difficulty: 'normal', rng: scripted([roll]) });
      expect(pick).not.toBeNull();
      expect(Math.abs(pick!.row - 3) + Math.abs(pick!.col - 3)).toBe(1);
      expect(pick).toEqual(
        chooseAiShot({ shots: hitOnly, difficulty: 'normal', rng: scripted([roll]) }),
      );
    }
    // 第一候选按行优先：rng=0 → (2,3)
    expect(chooseAiShot({ shots: hitOnly, difficulty: 'normal', rng: scripted([0]) })).toEqual({
      row: 2,
      col: 3,
    });
    // 命中点相邻格都已打过 → 回到随机
    const boxed = withMarks({
      '3,3': 'hit',
      '2,3': 'miss',
      '4,3': 'miss',
      '3,2': 'miss',
      '3,4': 'miss',
    });
    const fallback = chooseAiShot({ shots: boxed, difficulty: 'normal', rng: scripted([0]) });
    expect(fallback).toEqual({ row: 0, col: 0 });
  });

  it('hard: extends a contiguous run of hits at both ends instead of perpendicular neighbours', () => {
    const run = withMarks({ '3,2': 'hit', '3,3': 'hit' });
    // 候选只剩两端 (3,1) 与 (3,4)，按顺序取
    expect(chooseAiShot({ shots: run, difficulty: 'hard', rng: scripted([0]) })).toEqual({
      row: 3,
      col: 1,
    });
    expect(chooseAiShot({ shots: run, difficulty: 'hard', rng: scripted([0.99]) })).toEqual({
      row: 3,
      col: 4,
    });
    // 普通 AI 在同一局面下只取「命中点相邻格」，rng=0 会选到垂直方向的 (2,2)（与困难不同）
    expect(chooseAiShot({ shots: run, difficulty: 'normal', rng: scripted([0]) })).toEqual({
      row: 2,
      col: 2,
    });
    // 竖直方向的连续命中同样生效
    const vertical = withMarks({ '1,4': 'hit', '2,4': 'hit' });
    expect(chooseAiShot({ shots: vertical, difficulty: 'hard', rng: scripted([0]) })).toEqual({
      row: 0,
      col: 4,
    });
    expect(chooseAiShot({ shots: vertical, difficulty: 'hard', rng: scripted([0.99]) })).toEqual({
      row: 3,
      col: 4,
    });
  });

  it('hard: fills the single gap between two hits on the same line', () => {
    const gap = withMarks({ '3,2': 'hit', '3,4': 'hit' });
    for (const roll of [0, 0.5, 0.99]) {
      expect(chooseAiShot({ shots: gap, difficulty: 'hard', rng: scripted([roll]) })).toEqual({
        row: 3,
        col: 3,
      });
    }
    const verticalGap = withMarks({ '1,6': 'hit', '3,6': 'hit' });
    expect(chooseAiShot({ shots: verticalGap, difficulty: 'hard', rng: scripted([0]) })).toEqual({
      row: 2,
      col: 6,
    });
  });

  it('hard: falls back to perpendicular neighbours when a run is blocked, and ignores sunk cells', () => {
    const blocked = withMarks({
      '3,0': 'hit',
      '3,1': 'hit',
      '3,2': 'miss',
      '2,0': 'miss',
      '4,0': 'miss',
      '2,1': 'miss',
      '4,1': 'miss',
    });
    // 连续命中段两端都堵死 → 只剩垂直邻格，但也都打过了 → 进入奇偶搜索
    const pick = chooseAiShot({ shots: blocked, difficulty: 'hard', rng: scripted([0]) });
    expect(pick).not.toBeNull();
    expect((pick!.row + pick!.col) % 2).toBe(0);
    expect(blocked[shotIndex(pick!.row, pick!.col)]).toBe('none');

    // 已沉没的格子（'sunk'）不会吸引火力
    const sunk = withMarks({ '0,0': 'sunk', '0,1': 'sunk' });
    const hunt = chooseAiShot({ shots: sunk, difficulty: 'hard', rng: scripted([0]) });
    expect(hunt).toEqual({ row: 0, col: 2 });
  });

  it('hard: hunts on even parity cells and only falls back to odd cells when they run out', () => {
    const evenShot = chooseAiShot({
      shots: createEmptyShots(),
      difficulty: 'hard',
      rng: scripted([0]),
    });
    expect(evenShot).toEqual({ row: 0, col: 0 });
    const last = chooseAiShot({
      shots: createEmptyShots(),
      difficulty: 'hard',
      rng: scripted([0.999]),
    });
    expect(last).toEqual({ row: 7, col: 7 }); // 7 + 7 = 14 为偶数
    // 遍历奇偶搜索阶段选到的格子，全部满足 (row + col) 为偶数
    const rng = mulberry32(31);
    for (let trial = 0; trial < 20; trial += 1) {
      const shots: ShotMark[] = [];
      for (let index = 0; index < BOARD_SIZE * BOARD_SIZE; index += 1) {
        shots.push(rng() < 0.4 ? 'miss' : 'none');
      }
      // 只允许偶数格未知，模拟奇偶搜索
      for (let row = 0; row < BOARD_SIZE; row += 1) {
        for (let col = 0; col < BOARD_SIZE; col += 1) {
          if ((row + col) % 2 === 1) shots[shotIndex(row, col)] = 'miss';
        }
      }
      const pick = chooseAiShot({ shots, difficulty: 'hard', rng });
      if (pick) expect((pick.row + pick.col) % 2).toBe(0);
    }
    // 偶数格全都打过 → 退回到奇数格（剩余未知格）
    const oddOnly = createEmptyShots().map((_, index) => {
      const row = Math.floor(index / BOARD_SIZE);
      const col = index % BOARD_SIZE;
      return (row + col) % 2 === 0 ? ('miss' as const) : ('none' as const);
    });
    const fallback = chooseAiShot({ shots: oddOnly, difficulty: 'hard', rng: scripted([0]) });
    expect(fallback).toEqual({ row: 0, col: 1 });
  });

  it('hard: with a single unresolved hit, targets one of its four neighbours', () => {
    const hitOnly = withMarks({ '4,4': 'hit' });
    for (const roll of [0, 0.25, 0.5, 0.75, 0.99]) {
      const pick = chooseAiShot({ shots: hitOnly, difficulty: 'hard', rng: scripted([roll]) });
      expect(pick).not.toBeNull();
      expect(Math.abs(pick!.row - 4) + Math.abs(pick!.col - 4)).toBe(1);
    }
  });

  it('is deterministic for identical seeds and clearly separates the three difficulties', () => {
    const hitOnly = withMarks({ '3,3': 'hit' });
    for (const difficulty of DIFFICULTY_IDS) {
      const first = chooseAiShot({ shots: hitOnly, difficulty, rng: mulberry32(555) });
      const second = chooseAiShot({ shots: hitOnly, difficulty, rng: mulberry32(555) });
      expect(second).toEqual(first);
    }
    // 无命中时：困难只考虑 32 个奇偶格，普通在 64 格里随机
    const hardSet = new Set<string>();
    const normalSet = new Set<string>();
    for (let seed = 0; seed < 120; seed += 1) {
      const hard = chooseAiShot({
        shots: createEmptyShots(),
        difficulty: 'hard',
        rng: mulberry32(seed),
      })!;
      const normal = chooseAiShot({
        shots: createEmptyShots(),
        difficulty: 'normal',
        rng: mulberry32(seed),
      })!;
      hardSet.add(`${hard.row},${hard.col}`);
      normalSet.add(`${normal.row},${normal.col}`);
      expect((hard.row + hard.col) % 2).toBe(0);
    }
    expect(
      [...hardSet].every((key) => {
        const [row, col] = key.split(',').map(Number) as [number, number];
        return (row + col) % 2 === 0;
      }),
    ).toBe(true);
    // 普通能选到奇数奇偶格；困难永远不会
    expect(
      [...normalSet].some((key) => {
        const [row, col] = key.split(',').map(Number) as [number, number];
        return (row + col) % 2 === 1;
      }),
    ).toBe(true);
    expect(
      [...hardSet].some((key) => {
        const [row, col] = key.split(',').map(Number) as [number, number];
        return (row + col) % 2 === 1;
      }),
    ).toBe(false);
  });
});

describe('BattleshipEngine flow', () => {
  it('starts in the placing phase and blocks firing / moving ships at the wrong time', () => {
    const engine = new BattleshipEngine({ difficulty: 'easy', rng: mulberry32(1) });
    expect(engine.phase).toBe('placing');
    expect(engine.turn).toBe('player');
    expect(engine.winner).toBeNull();
    expect(engine.difficulty).toBe('easy');
    expect(engine.fleetComplete).toBe(false);
    expect(engine.playerFire(0, 0).kind).toBe('invalid');
    expect(engine.aiFire().kind).toBe('invalid');
    expect(engine.startBattle()).toBe(false);
    expect(engine.phase).toBe('placing');
    expect(engine.remainingShips('player')).toBe(0);
    expect(engine.remainingShips('ai')).toBe(0);
  });

  it('lets the player place, move, pick up and clear ships while placing', () => {
    const engine = new BattleshipEngine({ rng: mulberry32(2) });
    expect(engine.placeShip({ shipId: 'battleship', row: 0, col: 0, orientation: 'h' })).toEqual({
      ok: true,
    });
    expect(engine.placedShip('battleship')?.cells).toHaveLength(4);
    expect(engine.shipAt(0, 2)?.shipId).toBe('battleship');
    expect(engine.shipAt(1, 0)).toBeUndefined();
    // 重叠被拒
    const overlap = engine.placeShip({ shipId: 'cruiser', row: 0, col: 2, orientation: 'h' });
    expect(overlap).toEqual({ ok: false, reason: 'overlap' });
    // 不允许放到界外
    expect(engine.placeShip({ shipId: 'cruiser', row: 0, col: 6, orientation: 'h' })).toEqual({
      ok: false,
      reason: 'out-of-bounds',
    });
    // 同一艘船可以原地重新定位（不与自己冲突）
    expect(engine.placeShip({ shipId: 'battleship', row: 3, col: 0, orientation: 'h' })).toEqual({
      ok: true,
    });
    expect(engine.shipAt(0, 0)).toBeUndefined();
    expect(engine.shipAt(3, 3)?.shipId).toBe('battleship');
    // checkPlacement 不修改状态
    expect(engine.checkPlacement({ shipId: 'cruiser', row: 5, col: 5, orientation: 'v' })).toEqual({
      ok: true,
      cells: [
        { row: 5, col: 5 },
        { row: 6, col: 5 },
        { row: 7, col: 5 },
      ],
    });
    expect(engine.shipAt(5, 5)).toBeUndefined();
    expect(engine.removeShip('battleship')).toBe(true);
    expect(engine.removeShip('battleship')).toBe(false);
    expect(engine.placedShip('battleship')).toBeUndefined();
    placeAll(engine);
    expect(engine.fleetComplete).toBe(true);
    engine.clearPlayerFleet();
    expect(engine.playerFleet).toEqual([]);
    expect(engine.fleetComplete).toBe(false);
  });

  it('randomizes a legal player fleet and starts battle with a legal enemy fleet', () => {
    const engine = new BattleshipEngine({ rng: mulberry32(77) });
    const fleet = engine.randomizePlayerFleet();
    expect(fleet).toHaveLength(FLEET_SIZE);
    expect(validateFleet(fleet)).toEqual({ ok: true });
    expect(engine.fleetComplete).toBe(true);
    expect(engine.startBattle()).toBe(true);
    expect(engine.phase).toBe('playing');
    expect(engine.turn).toBe('player');
    expect(engine.aiFleet).toHaveLength(FLEET_SIZE);
    expect(validateFleet(engine.aiFleet)).toEqual({ ok: true });
    expect(engine.remainingShips('ai')).toBe(FLEET_SIZE);
    expect(engine.remainingShips('player')).toBe(FLEET_SIZE);
    expect(engine.round).toBe(0);
    // 开战后布阵操作全部失效
    expect(engine.placeShip({ shipId: 'battleship', row: 0, col: 0, orientation: 'h' }).ok).toBe(
      false,
    );
    expect(engine.removeShip(engine.playerFleet[0]!.shipId)).toBe(false);
    expect(engine.randomizePlayerFleet()).toBe(engine.playerFleet);
    engine.clearPlayerFleet();
    expect(engine.playerFleet).toHaveLength(FLEET_SIZE);
    expect(engine.phase).toBe('playing');
    expect(engine.setDifficulty('hard')).toBe(false);
    expect(engine.difficulty).toBe('normal');
  });

  it('randomize and startBattle are deterministic with a seeded random source', () => {
    const run = () => {
      const engine = new BattleshipEngine({ difficulty: 'hard', rng: mulberry32(2024) });
      engine.randomizePlayerFleet();
      engine.startBattle();
      const first = engine.playerFire(0, 0);
      const reply = first.gameOver ? null : engine.aiFire();
      return { fleet: engine.playerFleet, aiFleet: engine.aiFleet, first, reply };
    };
    expect(run()).toEqual(run());
  });

  it('alternates one shot each per round and rejects out-of-turn or repeated shots', () => {
    const engine = new BattleshipEngine({ difficulty: 'hard', rng: mulberry32(11) });
    placeAll(engine);
    expect(engine.startBattle()).toBe(true);

    // (1,1) 是空海面
    const miss = engine.playerFire(1, 1);
    expect(miss.kind).toBe('miss');
    expect(engine.turn).toBe('ai');
    expect(engine.round).toBe(1);
    expect(engine.playerShotsFired).toBe(1);
    expect(engine.playerHits).toBe(0);
    // 敌方回合玩家不能开炮，也不能连开两炮
    expect(engine.playerFire(1, 2).kind).toBe('invalid');
    expect(engine.round).toBe(1);

    const aiOutcome = engine.aiFire();
    expect(aiOutcome.kind).not.toBe('invalid');
    expect(engine.aiShotsFired).toBe(1);
    expect(engine.aiHits).toBe(aiOutcome.kind === 'hit' || aiOutcome.kind === 'sunk' ? 1 : 0);
    expect(engine.turn).toBe('player');
    expect(engine.aiFire().kind).toBe('invalid');

    // 不能重复打同一格
    expect(engine.playerFire(1, 1).kind).toBe('invalid');
    expect(engine.turn).toBe('player');
    expect(engine.playerShotsFired).toBe(1);
  });

  it('lets the player win by sinking all five enemy ships; AI returns fire between shots', () => {
    const engine = new BattleshipEngine({ difficulty: 'normal', rng: mulberry32(7) });
    placeAll(engine);
    expect(engine.startBattle()).toBe(true);
    const targets = engine.aiFleet.flatMap((ship) => ship.cells);
    expect(targets).toHaveLength(TOTAL_SHIP_CELLS);

    let playerShots = 0;
    let aiShots = 0;
    let last = engine.playerFire(targets[0]!.row, targets[0]!.col);
    for (let index = 0; index < targets.length; index += 1) {
      const target = targets[index]!;
      if (index > 0) last = engine.playerFire(target.row, target.col);
      expect(['hit', 'sunk']).toContain(last.kind);
      playerShots += 1;
      if (last.gameOver) break;
      expect(engine.turn).toBe('ai');
      const reply = engine.aiFire();
      expect(reply.kind).not.toBe('invalid');
      aiShots += 1;
      expect(engine.turn).toBe('player');
    }

    expect(last.gameOver).toBe(true);
    expect(last.kind).toBe('sunk');
    expect(engine.phase).toBe('over');
    expect(engine.winner).toBe('player');
    expect(engine.turn).toBe('player');
    expect(engine.playerShotsFired).toBe(playerShots);
    expect(engine.round).toBe(playerShots);
    expect(engine.playerHits).toBe(TOTAL_SHIP_CELLS);
    expect(engine.aiShotsFired).toBe(aiShots);
    expect(aiShots).toBe(playerShots - 1);
    expect(engine.remainingShips('ai')).toBe(0);
    for (const ship of engine.aiFleet) expect(engine.isShipSunkFor('ai', ship.shipId)).toBe(true);
    // 结算后不能再开炮
    expect(engine.playerFire(7, 7).kind).toBe('invalid');
    expect(engine.aiFire().kind).toBe('invalid');
  });

  it('lets the AI win when it sinks the whole player fleet first', () => {
    const engine = new BattleshipEngine({ difficulty: 'hard', rng: mulberry32(2026) });
    placeAll(engine);
    expect(engine.startBattle()).toBe(true);
    const aiShipCells = new Set(
      engine.aiFleet.flatMap((ship) => ship.cells.map((cell) => `${cell.row},${cell.col}`)),
    );
    const water: Coord[] = [];
    for (let row = 0; row < BOARD_SIZE; row += 1) {
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        if (!aiShipCells.has(`${row},${col}`)) water.push({ row, col });
      }
    }
    let waterIndex = 0;
    let guard = 0;
    while (engine.phase === 'playing' && guard < 120) {
      guard += 1;
      if (engine.turn === 'player') {
        const cell = water[waterIndex]!;
        waterIndex += 1;
        expect(cell).toBeDefined();
        expect(engine.playerFire(cell.row, cell.col).kind).toBe('miss');
      } else {
        expect(engine.aiFire().kind).not.toBe('invalid');
      }
    }
    expect(engine.phase).toBe('over');
    expect(engine.winner).toBe('ai');
    expect(engine.remainingShips('player')).toBe(0);
    expect(engine.remainingShips('ai')).toBe(FLEET_SIZE);
    expect(engine.turn).toBe('ai');
    for (const ship of engine.playerFleet) {
      expect(engine.isShipSunkFor('player', ship.shipId)).toBe(true);
    }
    // 敌方每一炮都打在互不重复的格子上
    const fired = engine.aiShots.filter((mark) => mark !== 'none');
    expect(fired).toHaveLength(engine.aiShotsFired);
    expect(engine.aiShots.filter((mark) => mark === 'none').length).toBe(
      BOARD_SIZE * BOARD_SIZE - engine.aiShotsFired,
    );
    expect(engine.playerHits).toBe(0);
  });

  it('resets to placing, optionally keeping a valid player fleet', () => {
    const engine = new BattleshipEngine({ rng: mulberry32(3) });
    engine.randomizePlayerFleet();
    const fleet = [...engine.playerFleet];
    engine.startBattle();
    engine.playerFire(1, 1);
    engine.aiFire();
    engine.reset(true);
    expect(engine.phase).toBe('placing');
    expect(engine.turn).toBe('player');
    expect(engine.winner).toBeNull();
    expect(engine.aiFleet).toEqual([]);
    expect(engine.round).toBe(0);
    expect(engine.playerShotsFired).toBe(0);
    expect(engine.aiShotsFired).toBe(0);
    expect(engine.playerShots.every((mark) => mark === 'none')).toBe(true);
    expect(engine.aiShots.every((mark) => mark === 'none')).toBe(true);
    expect(engine.playerFleet).toEqual(fleet);
    expect(engine.fleetComplete).toBe(true);

    engine.reset(false);
    expect(engine.playerFleet).toEqual([]);
    expect(engine.fleetComplete).toBe(false);

    // 只有部分布阵时 reset(true) 不会保留残缺舰队
    engine.placeShip({ shipId: 'battleship', row: 0, col: 0, orientation: 'h' });
    engine.reset(true);
    expect(engine.playerFleet).toEqual([]);
  });

  it('sanitizes difficulty from options and allows switching only outside battle', () => {
    const engine = new BattleshipEngine({ difficulty: 'nonsense' as never });
    expect(engine.difficulty).toBe(DEFAULT_DIFFICULTY);
    expect(engine.setDifficulty('hard')).toBe(true);
    expect(engine.difficulty).toBe('hard');
    expect(engine.setDifficulty('hard')).toBe(false);
    expect(engine.setDifficulty('bogus' as never)).toBe(false);
    engine.randomizePlayerFleet();
    engine.startBattle();
    expect(engine.setDifficulty('easy')).toBe(false);
    expect(engine.difficulty).toBe('hard');
    engine.reset(true);
    expect(engine.setDifficulty('easy')).toBe(true);
    expect(engine.difficulty).toBe('easy');
  });
});

describe('stats sanitization and evaluation', () => {
  it('sanitizes corrupted per-difficulty stats into safe defaults', () => {
    expect(sanitizeDifficultyStats(null)).toEqual({
      wins: 0,
      losses: 0,
      currentStreak: 0,
      bestStreak: 0,
      bestRounds: null,
      bestShots: null,
    });
    expect(sanitizeDifficultyStats([])).toMatchObject({ wins: 0, losses: 0 });
    expect(sanitizeDifficultyStats('garbage')).toMatchObject({ wins: 0, losses: 0 });

    expect(
      sanitizeDifficultyStats({
        wins: -3,
        losses: 'many',
        currentStreak: Number.POSITIVE_INFINITY,
        bestStreak: Number.NaN,
        bestRounds: 0,
        bestShots: -1,
      }),
    ).toEqual({
      wins: 0,
      losses: 0,
      currentStreak: 0,
      bestStreak: 0,
      bestRounds: null,
      bestShots: null,
    });

    expect(
      sanitizeDifficultyStats({
        wins: 4,
        losses: 2,
        currentStreak: 9,
        bestStreak: 1,
        bestRounds: 12.9,
        bestShots: 12.1,
      }),
    ).toEqual({
      wins: 4,
      losses: 2,
      currentStreak: 4,
      bestStreak: 4,
      bestRounds: 12,
      bestShots: 12,
    });

    expect(
      sanitizeDifficultyStats({
        wins: 0,
        losses: 3,
        currentStreak: 2,
        bestStreak: 2,
        bestRounds: 5,
      }),
    ).toEqual({
      wins: 0,
      losses: 3,
      currentStreak: 0,
      bestStreak: 0,
      bestRounds: null,
      bestShots: null,
    });

    expect(
      sanitizeDifficultyStats({
        wins: 2,
        losses: -1,
        currentStreak: 1,
        bestStreak: 5,
        bestRounds: 'fast',
        bestShots: null,
      }),
    ).toEqual({
      wins: 2,
      losses: 0,
      currentStreak: 1,
      bestStreak: 2,
      bestRounds: null,
      bestShots: null,
    });
  });

  it('sanitizes the full stats record per difficulty', () => {
    const empty = sanitizeStats(null);
    for (const id of DIFFICULTY_IDS) {
      expect(empty[id]).toEqual({
        wins: 0,
        losses: 0,
        currentStreak: 0,
        bestStreak: 0,
        bestRounds: null,
        bestShots: null,
      });
      expect(getStatsFor(empty, id)).toEqual(empty[id]);
    }
    expect(sanitizeStats('nope')).toEqual(empty);
    expect(sanitizeStats([])).toEqual(empty);

    const mixed = sanitizeStats({
      easy: { wins: 1, losses: 0, currentStreak: 1, bestStreak: 1, bestRounds: 20, bestShots: 20 },
      normal: 'broken',
      hard: { wins: 3, losses: 1, currentStreak: 0, bestStreak: 2, bestRounds: 16, bestShots: 16 },
      extra: { wins: 99 },
    });
    expect(mixed.easy.wins).toBe(1);
    expect(mixed.normal.wins).toBe(0);
    expect(mixed.hard).toMatchObject({ wins: 3, losses: 1, bestRounds: 16, bestShots: 16 });
    expect(Object.keys(mixed).sort()).toEqual(['easy', 'hard', 'normal']);
  });

  it('evaluates wins, records, streaks and losses', () => {
    const empty = sanitizeDifficultyStats(null);
    const firstWin = evaluateGame(empty, { won: true, rounds: 22, shots: 22 });
    expect(firstWin.stats).toEqual({
      wins: 1,
      losses: 0,
      currentStreak: 1,
      bestStreak: 1,
      bestRounds: 22,
      bestShots: 22,
    });
    expect(firstWin).toMatchObject({
      newBestRounds: true,
      newBestShots: true,
      newBestStreak: true,
    });

    const secondWin = evaluateGame(firstWin.stats, { won: true, rounds: 18, shots: 18 });
    expect(secondWin.stats).toMatchObject({
      wins: 2,
      losses: 0,
      currentStreak: 2,
      bestStreak: 2,
      bestRounds: 18,
      bestShots: 18,
    });
    expect(secondWin).toMatchObject({
      newBestRounds: true,
      newBestShots: true,
      newBestStreak: true,
    });

    const worseWin = evaluateGame(secondWin.stats, { won: true, rounds: 25, shots: 25 });
    expect(worseWin.stats).toMatchObject({
      wins: 3,
      currentStreak: 3,
      bestStreak: 3,
      bestRounds: 18,
      bestShots: 18,
    });
    expect(worseWin).toMatchObject({
      newBestRounds: false,
      newBestShots: false,
      newBestStreak: true,
    });

    const loss = evaluateGame(worseWin.stats, { won: false, rounds: 10, shots: 10 });
    expect(loss.stats).toEqual({
      wins: 3,
      losses: 1,
      currentStreak: 0,
      bestStreak: 3,
      bestRounds: 18,
      bestShots: 18,
    });
    expect(loss).toMatchObject({ newBestRounds: false, newBestShots: false, newBestStreak: false });

    // 缺省战绩与非法数字会被兜底
    const fallback = evaluateGame(undefined, { won: true, rounds: Number.NaN, shots: -4 });
    expect(fallback.stats).toMatchObject({ wins: 1, bestRounds: 1, bestShots: 1 });
  });

  it('sanitizes placement preferences', () => {
    expect(sanitizePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(sanitizePrefs([])).toEqual(DEFAULT_PREFS);
    expect(sanitizePrefs({ orientation: 'v' })).toEqual({ orientation: 'v' });
    expect(sanitizePrefs({ orientation: 'h' })).toEqual({ orientation: 'h' });
    expect(sanitizePrefs({ orientation: 'diagonal' })).toEqual(DEFAULT_PREFS);
    expect(sanitizePrefs('v')).toEqual(DEFAULT_PREFS);
    expect(DEFAULT_PREFS).toEqual({ orientation: 'h' });
  });
});
