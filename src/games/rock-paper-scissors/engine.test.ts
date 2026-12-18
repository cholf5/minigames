import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  AI_WEIGHTS,
  COUNTER,
  DEFAULT_SETTINGS,
  DIFFICULTIES,
  DIFFICULTY_LIST,
  MATCH_WIN_BASE,
  MAX_STAT_VALUE,
  MEMORY_LIMIT,
  MOVES,
  MOVE_LABELS,
  PEEK_PER_MATCH,
  ROUNDS_TO_WIN,
  ROUND_TIME_MS,
  ROUND_WIN_BASE,
  RpsEngine,
  applyMatchResult,
  beats,
  counterOf,
  decideAiMove,
  emptyDifficultyStats,
  emptyStats,
  formatWinRate,
  isDifficulty,
  isMove,
  judge,
  matchBonusPoints,
  predictPlayerMove,
  randomMove,
  randomUnit,
  roundWinPoints,
  sanitizeDifficultyStats,
  sanitizeSettings,
  sanitizeStats,
  winRate,
  type AiMemory,
  type Difficulty,
  type MatchSummary,
  type Move,
  type RpsStats,
} from './engine';

const constRng = (value: number) => () => value;

function memoryOf(playerMoves: Move[], aiMoves: Move[]): AiMemory {
  return { playerMoves, aiMoves };
}

function playToMatchWin(engine: RpsEngine, playerMove: Move, now = 0, streakBefore = 0): void {
  engine.startMatch(now, streakBefore);
  let clock = now;
  for (let i = 0; i < 20; i += 1) {
    const record = engine.choose(playerMove, clock);
    if (!record) throw new Error('choose failed');
    clock += 100;
    if (record.matchOver) return;
    if (!engine.nextRound(clock)) throw new Error('nextRound failed');
    clock += 100;
  }
  throw new Error('match never ended');
}

function summaryOf(overrides: Partial<MatchSummary> = {}): MatchSummary {
  return {
    difficulty: 'novice',
    winner: 'player',
    rounds: 3,
    roundWins: 3,
    roundLosses: 0,
    draws: 0,
    roundPoints: 450,
    bonus: 300,
    score: 750,
    streakBefore: 0,
    streakAfter: 1,
    bestCombo: 3,
    peeksUsed: 0,
    timedOuts: 0,
    ...overrides,
  };
}

describe('rules', () => {
  it('judges every pair of moves consistently', () => {
    expect(judge('rock', 'rock')).toBe('draw');
    expect(judge('rock', 'scissors')).toBe('win');
    expect(judge('rock', 'paper')).toBe('lose');
    expect(judge('scissors', 'paper')).toBe('win');
    expect(judge('scissors', 'rock')).toBe('lose');
    expect(judge('paper', 'rock')).toBe('win');
    expect(judge('paper', 'scissors')).toBe('lose');

    for (const a of MOVES) {
      for (const b of MOVES) {
        const forward = judge(a, b);
        const backward = judge(b, a);
        if (a === b) {
          expect(forward).toBe('draw');
          expect(backward).toBe('draw');
        } else {
          expect(forward).not.toBe('draw');
          expect(backward).not.toBe('draw');
          expect(forward).not.toBe(backward);
          expect(beats(a, b)).toBe(forward === 'win');
          expect(beats(b, a)).toBe(backward === 'win');
        }
      }
    }
  });

  it('defines the counter cycle paper > rock > scissors > paper', () => {
    expect(counterOf('rock')).toBe('paper');
    expect(counterOf('paper')).toBe('scissors');
    expect(counterOf('scissors')).toBe('rock');
    expect(COUNTER.rock).toBe('paper');
    for (const move of MOVES) {
      expect(beats(counterOf(move), move)).toBe(true);
      expect(judge(counterOf(move), move)).toBe('win');
      expect(counterOf(move)).not.toBe(move);
    }
  });

  it('exposes labels, move guards and difficulty metadata', () => {
    expect(MOVES).toEqual(['rock', 'scissors', 'paper']);
    expect(new Set(MOVES).size).toBe(3);
    for (const move of MOVES) expect(MOVE_LABELS[move].length).toBeGreaterThan(0);

    expect(isMove('rock')).toBe(true);
    expect(isMove('paper')).toBe(true);
    expect(isMove('scissors')).toBe(true);
    expect(isMove('Rock')).toBe(false);
    expect(isMove(null)).toBe(false);
    expect(isMove('')).toBe(false);
    expect(isMove(1)).toBe(false);

    expect(DIFFICULTY_LIST.map((item) => item.id)).toEqual([...DIFFICULTIES]);
    expect(DIFFICULTIES).toEqual(['novice', 'veteran', 'master']);
    expect(new Set(DIFFICULTIES).size).toBe(3);
    for (const item of DIFFICULTY_LIST) {
      expect(item.label.length).toBeGreaterThan(0);
      expect(item.tagline.length).toBeGreaterThan(0);
      expect(item.hint.length).toBeGreaterThan(0);
    }
    for (const id of DIFFICULTIES) expect(isDifficulty(id)).toBe(true);
    expect(isDifficulty('Novice')).toBe(false);
    expect(isDifficulty(null)).toBe(false);
    expect(isDifficulty(2)).toBe(false);
  });

  it('scores round wins with a capped combo bonus', () => {
    expect(roundWinPoints(1)).toBe(ROUND_WIN_BASE);
    expect(roundWinPoints(2)).toBe(150);
    expect(roundWinPoints(3)).toBe(200);
    expect(roundWinPoints(4)).toBe(250);
    expect(roundWinPoints(5)).toBe(250);
    expect(roundWinPoints(99)).toBe(250);
    // Defensive clamps for invalid input.
    expect(roundWinPoints(0)).toBe(100);
    expect(roundWinPoints(-3)).toBe(100);
    expect(roundWinPoints(Number.NaN)).toBe(100);
    expect(roundWinPoints(2.9)).toBe(150);
  });

  it('scores match wins with a capped cross-match streak bonus', () => {
    expect(matchBonusPoints(1)).toBe(MATCH_WIN_BASE);
    expect(matchBonusPoints(2)).toBe(400);
    expect(matchBonusPoints(3)).toBe(500);
    expect(matchBonusPoints(4)).toBe(600);
    expect(matchBonusPoints(10)).toBe(600);
    expect(matchBonusPoints(0)).toBe(300);
    expect(matchBonusPoints(Number.NaN)).toBe(300);
  });

  it('clamps random source output and never throws', () => {
    expect(randomUnit(() => 0.25)).toBe(0.25);
    expect(randomUnit(() => -1)).toBe(0);
    expect(randomUnit(() => 1)).toBeLessThan(1);
    expect(randomUnit(() => 7)).toBeLessThan(1);
    expect(randomUnit(() => 7)).toBeGreaterThan(0.99);
    expect(randomUnit(() => Number.NaN)).toBe(0);
    expect(randomUnit(() => Number.POSITIVE_INFINITY)).toBe(0);
    expect(
      randomUnit(() => {
        throw new Error('boom');
      }),
    ).toBe(0);

    expect(randomMove(constRng(0))).toBe('rock');
    expect(randomMove(constRng(0.34))).toBe('scissors');
    expect(randomMove(constRng(0.99))).toBe('paper');
    expect(randomMove(constRng(Number.NaN))).toBe('rock');
    for (const move of MOVES) expect(isMove(move)).toBe(true);
  });
});

describe('AI prediction', () => {
  it('never predicts without history or on novice', () => {
    expect(predictPlayerMove(memoryOf([], []), 'novice')).toBeNull();
    expect(predictPlayerMove(memoryOf([], []), 'veteran')).toBeNull();
    expect(predictPlayerMove(memoryOf([], []), 'master')).toBeNull();
    expect(predictPlayerMove(memoryOf(['rock'], ['paper']), 'novice')).toBeNull();
    // Mismatched parallel arrays are treated as empty.
    expect(predictPlayerMove(memoryOf(['rock'], []), 'master')).toBeNull();
  });

  it('uses frequency: a player who repeats paper is predicted to play paper', () => {
    const memory = memoryOf(['paper', 'paper', 'paper'], ['paper', 'paper', 'paper']);
    expect(predictPlayerMove(memory, 'veteran')).toBe('paper');
    expect(predictPlayerMove(memory, 'master')).toBe('paper');
  });

  it('uses last-move transitions over raw frequency', () => {
    // rock → paper was seen once, and the last move is rock: expect paper next.
    const memory = memoryOf(['rock', 'paper', 'rock'], ['rock', 'rock', 'rock']);
    expect(predictPlayerMove(memory, 'veteran')).toBe('paper');
    expect(predictPlayerMove(memory, 'master')).toBe('paper');
  });

  it('predicts win-stay: a player on a winning streak keeps the same move', () => {
    const memory = memoryOf(['scissors', 'scissors'], ['paper', 'paper']);
    expect(judge('scissors', 'paper')).toBe('win');
    expect(predictPlayerMove(memory, 'veteran')).toBe('scissors');
    expect(predictPlayerMove(memory, 'master')).toBe('scissors');
  });

  it('predicts loss-tilt: after losing, the player switches to beat the AI last move', () => {
    // Player lost with scissors against rock → expected to switch to paper.
    const memory = memoryOf(['scissors'], ['rock']);
    expect(predictPlayerMove(memory, 'veteran')).toBe('paper');
    expect(predictPlayerMove(memory, 'master')).toBe('paper');
    // The AI then answers with the counter of paper.
    expect(decideAiMove('veteran', memory, constRng(0))).toBe('scissors');
    expect(decideAiMove('master', memory, constRng(0))).toBe('scissors');
  });

  it('master weighs multi-loss tilt more than veteran', () => {
    // Three straight losses: rock→paper→rock all lost against paper→scissors→paper.
    const memory = memoryOf(['rock', 'paper', 'rock'], ['paper', 'scissors', 'paper']);
    // Veteran sticks with frequency + transition (paper).
    expect(predictPlayerMove(memory, 'veteran')).toBe('paper');
    // Master adds extra loss tilt toward scissors (beats the last AI move paper).
    expect(predictPlayerMove(memory, 'master')).toBe('scissors');
    expect(decideAiMove('veteran', memory, constRng(0))).toBe('scissors');
    expect(decideAiMove('master', memory, constRng(0))).toBe('rock');
  });

  it('master shifts after a draw to counter the AI last move; veteran does not', () => {
    // Two draws: rock vs rock and paper vs paper. Last pair: rock vs rock.
    const memory = memoryOf(['paper', 'rock'], ['paper', 'rock']);
    expect(predictPlayerMove(memory, 'veteran')).toBe('rock');
    expect(predictPlayerMove(memory, 'master')).toBe('paper');
    expect(decideAiMove('veteran', memory, constRng(0))).toBe('paper');
    expect(decideAiMove('master', memory, constRng(0))).toBe('scissors');
  });

  it('is deterministic and never mutates the memory it reads', () => {
    const memory = memoryOf(
      ['rock', 'paper', 'scissors', 'paper'],
      ['rock', 'rock', 'paper', 'rock'],
    );
    const snapshot = JSON.stringify(memory);
    const first = predictPlayerMove(memory, 'master');
    for (let i = 0; i < 20; i += 1) expect(predictPlayerMove(memory, 'master')).toBe(first);
    expect(JSON.stringify(memory)).toBe(snapshot);
  });

  it('mixes prediction with uniform randomness by difficulty profile', () => {
    // Memory: player lost with rock vs paper → expected to switch to scissors, so AI answers rock.
    const memory = memoryOf(['rock'], ['paper']);
    expect(predictPlayerMove(memory, 'veteran')).toBe('scissors');

    // Veteran predicts with probability 0.65: 0.1 predicts (rock), 0.7 randomizes (paper).
    expect(decideAiMove('veteran', memory, constRng(0.1))).toBe('rock');
    expect(decideAiMove('veteran', memory, constRng(0.7))).toBe('paper');
    // At the exact threshold the AI falls back to random.
    expect(decideAiMove('veteran', memory, constRng(AI_WEIGHTS.veteran.predictProbability))).toBe(
      randomMove(constRng(AI_WEIGHTS.veteran.predictProbability)),
    );

    // Master predicts with probability 0.78: 0.7 predicts (rock), 0.9 randomizes (paper).
    expect(decideAiMove('master', memory, constRng(0.7))).toBe('rock');
    expect(decideAiMove('master', memory, constRng(0.9))).toBe('paper');
  });

  it('novice is uniform random and ignores history', () => {
    const memory = memoryOf(['rock', 'rock', 'rock', 'rock'], ['rock', 'rock', 'rock', 'rock']);
    expect(decideAiMove('novice', memory, constRng(0))).toBe('rock');
    expect(decideAiMove('novice', memory, constRng(0.4))).toBe('scissors');
    expect(decideAiMove('novice', memory, constRng(0.9))).toBe('paper');

    const rng = mulberry32(1234);
    const counts: Record<Move, number> = { rock: 0, scissors: 0, paper: 0 };
    const samples = 3000;
    for (let i = 0; i < samples; i += 1) counts[decideAiMove('novice', memory, rng)] += 1;
    for (const move of MOVES) {
      expect(counts[move]).toBeGreaterThan(samples / 3 - 100);
      expect(counts[move]).toBeLessThan(samples / 3 + 100);
    }
  });

  it('falls back to a random valid move when history is empty', () => {
    const empty = memoryOf([], []);
    for (const difficulty of DIFFICULTIES) {
      for (const roll of [0, 0.2, 0.5, 0.99]) {
        expect(isMove(decideAiMove(difficulty, empty, constRng(roll)))).toBe(true);
      }
    }
  });

  it('reproduces identical decisions for identical seeds', () => {
    const run = () => {
      const rng = mulberry32(2026);
      const moves: Move[] = [];
      const memory: { playerMoves: Move[]; aiMoves: Move[] } = { playerMoves: [], aiMoves: [] };
      for (let i = 0; i < 60; i += 1) {
        const ai = decideAiMove('master', memory, rng);
        const player = randomMove(mulberry32(i + 7));
        moves.push(ai);
        memory.playerMoves.push(player);
        memory.aiMoves.push(ai);
      }
      return moves;
    };
    expect(run()).toEqual(run());
  });

  it('statistical: veteran and master punish a player who always plays rock', () => {
    const rounds = 600;
    const measure = (difficulty: Difficulty) => {
      const rng = mulberry32(77);
      const memory: { playerMoves: Move[]; aiMoves: Move[] } = { playerMoves: [], aiMoves: [] };
      let wins = 0;
      let losses = 0;
      for (let i = 0; i < rounds; i += 1) {
        const ai = decideAiMove(difficulty, memory, rng);
        const outcome = judge('rock', ai);
        if (outcome === 'lose') wins += 1;
        else if (outcome === 'win') losses += 1;
        memory.playerMoves.push('rock');
        memory.aiMoves.push(ai);
      }
      return { wins, losses };
    };

    const novice = measure('novice');
    const veteran = measure('veteran');
    const master = measure('master');

    // Novice stays near chance against a constant move.
    expect(novice.wins / rounds).toBeGreaterThan(0.25);
    expect(novice.wins / rounds).toBeLessThan(0.42);

    // Veteran and master reliably counter the constant move.
    expect(veteran.wins / rounds).toBeGreaterThan(0.65);
    expect(veteran.losses / rounds).toBeLessThan(0.15);
    expect(master.wins / rounds).toBeGreaterThan(0.72);
    expect(master.losses / rounds).toBeLessThan(0.12);
    expect(master.wins).toBeGreaterThanOrEqual(veteran.wins);
  });

  it('statistical: a uniformly random player still has a real chance against master', () => {
    const rounds = 3000;
    const rng = mulberry32(4242);
    const playerRng = mulberry32(999);
    const memory: { playerMoves: Move[]; aiMoves: Move[] } = { playerMoves: [], aiMoves: [] };
    let playerWins = 0;
    let playerLosses = 0;
    let draws = 0;
    for (let i = 0; i < rounds; i += 1) {
      const ai = decideAiMove('master', memory, rng);
      const player = randomMove(playerRng);
      const outcome = judge(player, ai);
      if (outcome === 'win') playerWins += 1;
      else if (outcome === 'lose') playerLosses += 1;
      else draws += 1;
      memory.playerMoves.push(player);
      memory.aiMoves.push(ai);
    }
    expect(playerWins + playerLosses + draws).toBe(rounds);
    // Random play is not exploitable for long: master lands near the 1/3 baseline.
    expect(playerWins / rounds).toBeGreaterThan(0.24);
    expect(playerWins / rounds).toBeLessThan(0.42);
    expect(playerLosses / rounds).toBeGreaterThan(0.24);
    expect(playerLosses / rounds).toBeLessThan(0.42);
  });
});

describe('RpsEngine match flow', () => {
  it('initialises a match from idle state', () => {
    const engine = new RpsEngine({ difficulty: 'novice', rng: constRng(0) });
    expect(engine.phase).toBe('idle');
    expect(engine.round).toBe(0);
    expect(engine.choose('paper', 0)).toBeNull();
    expect(engine.peek(0)).toBeNull();
    expect(engine.nextRound(0)).toBe(false);
    expect(engine.timeout(0)).toBeNull();

    engine.startMatch(1000, 2);
    expect(engine.phase).toBe('choosing');
    expect(engine.round).toBe(1);
    expect(engine.difficulty).toBe('novice');
    expect(engine.roundsToWin).toBe(ROUNDS_TO_WIN);
    expect(engine.roundDurationMs).toBe(ROUND_TIME_MS);
    expect(engine.playerRoundWins).toBe(0);
    expect(engine.aiRoundWins).toBe(0);
    expect(engine.roundPointTotal).toBe(0);
    expect(engine.matchScore).toBe(0);
    expect(engine.combo).toBe(0);
    expect(engine.peekAvailable).toBe(true);
    expect(engine.peekUsed).toBe(false);
    expect(engine.peekedThisRound).toBe(false);
    expect(engine.revealedAiMove).toBeNull();
    expect(engine.winStreak).toBe(2);
    expect(engine.matchStreakBefore).toBe(2);
    expect(engine.history).toEqual([]);
    expect(engine.lastRound).toBeNull();
    expect(engine.matchSummary).toBeNull();
    expect(engine.remainingMs(1000)).toBe(ROUND_TIME_MS);
    expect(engine.remainingMs(5000)).toBe(4000);
    expect(engine.remainingMs(9999)).toBe(0);
  });

  it('resolves rounds, accumulates combo points and finishes a match win', () => {
    const engine = new RpsEngine({ rng: constRng(0) }); // novice AI always plays rock
    engine.startMatch(0);

    const first = engine.choose('paper', 100);
    expect(first).not.toBeNull();
    expect(first).toMatchObject({
      round: 1,
      playerMove: 'paper',
      aiMove: 'rock',
      outcome: 'win',
      timedOut: false,
      peeked: false,
      points: 100,
      combo: 1,
      playerWins: 1,
      aiWins: 0,
      roundPoints: 100,
      matchOver: false,
    });
    expect(engine.phase).toBe('reveal');
    expect(engine.remainingMs(100)).toBe(0);
    expect(engine.revealedAiMove).toBeNull();
    expect(engine.lastRound).toBe(first);
    expect(engine.matchScore).toBe(100);
    // No new round may be chosen while the reveal is pending, and resolving twice is ignored.
    expect(engine.choose('paper', 200)).toBeNull();
    expect(engine.nextRound(1000)).toBe(true);
    expect(engine.round).toBe(2);
    expect(engine.phase).toBe('choosing');
    expect(engine.remainingMs(1000)).toBe(ROUND_TIME_MS);

    const second = engine.choose('paper', 1500);
    expect(second).toMatchObject({
      round: 2,
      points: 150,
      combo: 2,
      playerWins: 2,
      roundPoints: 250,
    });
    expect(engine.nextRound(2000)).toBe(true);

    const third = engine.choose('paper', 2500);
    expect(third).toMatchObject({
      round: 3,
      points: 200,
      combo: 3,
      playerWins: 3,
      aiWins: 0,
      roundPoints: 450,
      matchOver: true,
    });
    expect(engine.phase).toBe('match-over');
    expect(engine.matchBonus).toBe(300);
    expect(engine.matchScore).toBe(750);
    expect(engine.winStreak).toBe(1);
    expect(engine.history).toHaveLength(3);
    expect(engine.matchSummary).toEqual({
      difficulty: 'novice',
      winner: 'player',
      rounds: 3,
      roundWins: 3,
      roundLosses: 0,
      draws: 0,
      roundPoints: 450,
      bonus: 300,
      score: 750,
      streakBefore: 0,
      streakAfter: 1,
      bestCombo: 3,
      peeksUsed: 0,
      timedOuts: 0,
    });
    // Finished matches reject every action.
    expect(engine.choose('paper', 3000)).toBeNull();
    expect(engine.timeout(9000)).toBeNull();
    expect(engine.nextRound(3000)).toBe(false);
    expect(engine.peek(3000)).toBeNull();
  });

  it('adds an escalating capped streak bonus on consecutive match wins', () => {
    const engine = new RpsEngine({ rng: constRng(0) });
    playToMatchWin(engine, 'paper', 0, 0);
    expect(engine.matchSummary?.streakAfter).toBe(1);
    expect(engine.matchSummary?.bonus).toBe(300);

    playToMatchWin(engine, 'paper', 10_000, engine.matchSummary!.streakAfter);
    expect(engine.matchSummary).toMatchObject({
      streakBefore: 1,
      streakAfter: 2,
      bonus: 400,
      score: 850,
    });

    playToMatchWin(engine, 'paper', 20_000, 2);
    expect(engine.matchSummary).toMatchObject({
      streakBefore: 2,
      streakAfter: 3,
      bonus: 500,
      score: 950,
    });

    playToMatchWin(engine, 'paper', 30_000, 3);
    expect(engine.matchSummary).toMatchObject({
      streakBefore: 3,
      streakAfter: 4,
      bonus: 600,
      score: 1050,
    });

    playToMatchWin(engine, 'paper', 40_000, 9);
    expect(engine.matchSummary).toMatchObject({
      streakBefore: 9,
      streakAfter: 10,
      bonus: 600,
      score: 1050,
    });
  });

  it('ends a match on three losses, drops the streak and keeps only round points', () => {
    const engine = new RpsEngine({ rng: constRng(0) });
    engine.startMatch(0, 3);
    expect(engine.winStreak).toBe(3);

    // One win first, then three straight losses.
    expect(engine.choose('paper', 10)).toMatchObject({
      outcome: 'win',
      points: 100,
      playerWins: 1,
    });
    expect(engine.nextRound(100)).toBe(true);
    expect(engine.choose('scissors', 110)).toMatchObject({
      outcome: 'lose',
      points: 0,
      combo: 0,
      aiWins: 1,
      roundPoints: 100,
      matchOver: false,
    });
    expect(engine.nextRound(200)).toBe(true);
    expect(engine.choose('scissors', 210)).toMatchObject({
      outcome: 'lose',
      aiWins: 2,
      matchOver: false,
    });
    expect(engine.nextRound(300)).toBe(true);
    const final = engine.choose('scissors', 310);
    expect(final).toMatchObject({ outcome: 'lose', aiWins: 3, matchOver: true, roundPoints: 100 });

    expect(engine.phase).toBe('match-over');
    expect(engine.winStreak).toBe(0);
    expect(engine.matchBonus).toBe(0);
    expect(engine.matchScore).toBe(100);
    expect(engine.matchSummary).toEqual({
      difficulty: 'novice',
      winner: 'ai',
      rounds: 4,
      roundWins: 1,
      roundLosses: 3,
      draws: 0,
      roundPoints: 100,
      bonus: 0,
      score: 100,
      streakBefore: 3,
      streakAfter: 0,
      bestCombo: 1,
      peeksUsed: 0,
      timedOuts: 0,
    });
  });

  it('keeps combo through draws and resets it after a loss', () => {
    const engine = new RpsEngine({ rng: constRng(0) }); // AI always rock
    engine.startMatch(0);
    const moves: Move[] = ['paper', 'scissors', 'paper', 'rock', 'paper'];
    const records = [];
    for (let i = 0; i < moves.length; i += 1) {
      const record = engine.choose(moves[i], i * 100);
      if (!record) throw new Error('expected record');
      records.push(record);
      if (!record.matchOver) expect(engine.nextRound(i * 100 + 50)).toBe(true);
    }
    expect(records.map((record) => record.outcome)).toEqual(['win', 'lose', 'win', 'draw', 'win']);
    expect(records.map((record) => record.points)).toEqual([100, 0, 100, 0, 150]);
    expect(records.map((record) => record.combo)).toEqual([1, 0, 1, 1, 2]);
    expect(records.map((record) => record.playerWins)).toEqual([1, 1, 2, 2, 3]);
    expect(records.map((record) => record.aiWins)).toEqual([0, 1, 1, 1, 1]);
    expect(records[3]).toMatchObject({ outcome: 'draw', roundPoints: 200, matchOver: false });
    expect(records[4]).toMatchObject({ matchOver: true, roundPoints: 350 });
    expect(engine.matchSummary).toMatchObject({
      winner: 'player',
      rounds: 5,
      roundWins: 3,
      roundLosses: 1,
      draws: 1,
      roundPoints: 350,
      bonus: 300,
      score: 650,
      bestCombo: 2,
    });
  });

  it('caps the combo bonus in long matches', () => {
    const engine = new RpsEngine({ rng: constRng(0), roundsToWin: 6 });
    engine.startMatch(0);
    const points: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const record = engine.choose('paper', i * 100);
      if (!record) throw new Error('expected record');
      points.push(record.points);
      if (i < 5) expect(engine.nextRound(i * 100 + 50)).toBe(true);
      else expect(record.matchOver).toBe(true);
    }
    expect(points).toEqual([100, 150, 200, 250, 250, 250]);
    expect(engine.matchSummary).toMatchObject({
      rounds: 6,
      roundWins: 6,
      roundPoints: 1200,
      bonus: 300,
      score: 1500,
      bestCombo: 6,
    });
  });

  it('supports a single-round match and clamps engine options', () => {
    const quick = new RpsEngine({ rng: constRng(0), roundsToWin: 1 });
    quick.startMatch(0);
    const record = quick.choose('paper', 0);
    expect(record?.matchOver).toBe(true);
    expect(quick.phase).toBe('match-over');
    expect(quick.matchSummary?.rounds).toBe(1);

    expect(new RpsEngine({ roundsToWin: 0 }).roundsToWin).toBe(1);
    expect(new RpsEngine({ roundsToWin: 99 }).roundsToWin).toBe(9);
    expect(new RpsEngine({ roundsToWin: Number.NaN }).roundsToWin).toBe(ROUNDS_TO_WIN);
    expect(new RpsEngine({ roundDurationMs: 10 }).roundDurationMs).toBe(100);
    expect(new RpsEngine({ roundDurationMs: 10_000_000 }).roundDurationMs).toBe(60000);
    expect(new RpsEngine({ roundDurationMs: Number.NaN }).roundDurationMs).toBe(ROUND_TIME_MS);
    expect(new RpsEngine({ difficulty: 'bogus' as Difficulty }).difficulty).toBe('novice');
    expect(new RpsEngine({ rng: 'nope' as unknown as () => number }).phase).toBe('idle');
  });

  it('rejects invalid moves and non-expired timeouts', () => {
    const engine = new RpsEngine({ rng: constRng(0) });
    engine.startMatch(0);
    expect(engine.choose('lizard' as unknown as Move, 100)).toBeNull();
    expect(engine.choose(null as unknown as Move, 100)).toBeNull();
    expect(engine.timeout(0)).toBeNull();
    expect(engine.timeout(7999)).toBeNull();
    expect(engine.phase).toBe('choosing');
    expect(engine.timeout(8000)).not.toBeNull();
  });
});

describe('RpsEngine timer, pause and peek', () => {
  it('treats a timeout as a round loss without recording AI memory', () => {
    const engine = new RpsEngine({ rng: constRng(0) });
    engine.startMatch(0);
    const record = engine.timeout(8000);
    expect(record).toMatchObject({
      round: 1,
      playerMove: null,
      aiMove: 'rock',
      outcome: 'lose',
      timedOut: true,
      peeked: false,
      points: 0,
      combo: 0,
      playerWins: 0,
      aiWins: 1,
      matchOver: false,
    });
    expect(engine.phase).toBe('reveal');
    expect(engine.aiMemory).toEqual({ playerMoves: [], aiMoves: [] });
    expect(engine.timeout(9000)).toBeNull();
    expect(engine.nextRound(9000)).toBe(true);
    expect(engine.remainingMs(9000)).toBe(ROUND_TIME_MS);

    // Wins after the timeout increment the timeout counter once the match ends.
    engine.choose('paper', 9100);
    engine.nextRound(9200);
    engine.choose('paper', 9300);
    expect(engine.nextRound(9400)).toBe(true);
    expect(engine.choose('paper', 9500)?.matchOver).toBe(true);
    expect(engine.matchSummary).toMatchObject({ timedOuts: 1, roundLosses: 1, roundWins: 3 });
  });

  it('turns a late choose into a timeout instead of a win', () => {
    const engine = new RpsEngine({ rng: constRng(0) });
    engine.startMatch(0);
    const late = engine.choose('paper', 8000);
    expect(late).toMatchObject({ outcome: 'lose', timedOut: true, playerMove: null, aiWins: 1 });
    expect(engine.phase).toBe('reveal');
    expect(engine.aiMemory.playerMoves).toEqual([]);

    engine.nextRound(9000);
    // One millisecond before the deadline still counts as a normal move.
    const justInTime = engine.choose('paper', 16_999);
    expect(justInTime).toMatchObject({ outcome: 'win', timedOut: false, points: 100 });
    expect(justInTime?.timedOut).toBe(false);
  });

  it('ends a match on three timeouts', () => {
    const engine = new RpsEngine({ rng: constRng(0), roundsToWin: 2 });
    engine.startMatch(0);
    expect(engine.timeout(8000)?.matchOver).toBe(false);
    engine.nextRound(8100);
    const last = engine.timeout(16_200);
    expect(last?.matchOver).toBe(true);
    expect(engine.matchSummary).toMatchObject({
      winner: 'ai',
      rounds: 2,
      roundLosses: 2,
      timedOuts: 2,
      score: 0,
      streakAfter: 0,
      draws: 0,
    });
  });

  it('freezes the countdown and blocks input while paused, then resumes from the frozen time', () => {
    const engine = new RpsEngine({ rng: constRng(0) });
    engine.startMatch(0);
    expect(engine.remainingMs(3000)).toBe(5000);

    engine.pause(3000);
    expect(engine.isPaused).toBe(true);
    expect(engine.remainingMs(3000)).toBe(5000);
    expect(engine.remainingMs(60_000)).toBe(5000);
    expect(engine.choose('paper', 4000)).toBeNull();
    expect(engine.peek(4000)).toBeNull();
    expect(engine.timeout(60_000)).toBeNull();
    expect(engine.nextRound(4000)).toBe(false);
    engine.pause(5000); // idempotent
    expect(engine.remainingMs(60_000)).toBe(5000);

    engine.resume(7000); // paused for 4000 ms → deadline moves from 8000 to 12000
    expect(engine.isPaused).toBe(false);
    expect(engine.remainingMs(7000)).toBe(5000);
    expect(engine.remainingMs(11_999)).toBe(1);
    expect(engine.remainingMs(12_000)).toBe(0);
    expect(engine.timeout(11_999)).toBeNull();

    const record = engine.choose('paper', 12_000);
    expect(record).toMatchObject({ timedOut: true, outcome: 'lose' });
  });

  it('accumulates several pause durations and ignores resume without pause', () => {
    const engine = new RpsEngine({ rng: constRng(0) });
    engine.resume(0);
    engine.startMatch(0);
    engine.pause(1000);
    engine.resume(2000); // +1000 ms
    expect(engine.remainingMs(2000)).toBe(7000);
    engine.pause(2500);
    engine.resume(4000); // +1500 ms → deadline 10 500
    expect(engine.remainingMs(4000)).toBe(6500);
    expect(engine.remainingMs(10_500)).toBe(0);
    expect(engine.choose('paper', 10_500)).toMatchObject({ timedOut: true });
  });

  it('freezes reveal progress while paused and restarts the round clock on nextRound', () => {
    const engine = new RpsEngine({ rng: constRng(0) });
    engine.startMatch(0);
    engine.choose('paper', 100);
    expect(engine.phase).toBe('reveal');
    engine.pause(200);
    expect(engine.isPaused).toBe(true);
    expect(engine.nextRound(300)).toBe(false);
    engine.resume(600);
    expect(engine.isPaused).toBe(false);
    expect(engine.nextRound(700)).toBe(true);
    expect(engine.phase).toBe('choosing');
    expect(engine.remainingMs(700)).toBe(ROUND_TIME_MS);
    expect(engine.remainingMs(2700)).toBe(ROUND_TIME_MS - 2000);
  });

  it('resets pause state when a brand new match starts', () => {
    const engine = new RpsEngine({ rng: constRng(0) });
    engine.startMatch(0);
    engine.pause(1000);
    expect(engine.isPaused).toBe(true);
    engine.startMatch(5000);
    expect(engine.isPaused).toBe(false);
    expect(engine.remainingMs(5000)).toBe(ROUND_TIME_MS);
  });

  it('hides time when the reveal has already resolved', () => {
    const engine = new RpsEngine({ rng: constRng(0) });
    engine.startMatch(0);
    engine.choose('paper', 100);
    expect(engine.remainingMs(100)).toBe(0);
    expect(engine.remainingMs(500)).toBe(0);
  });

  it('peeks at the committed AI move once per match without changing the outcome', () => {
    const rng = constRng(0.4); // novice AI plays scissors
    const engine = new RpsEngine({ rng });
    const control = new RpsEngine({ rng });
    engine.startMatch(0);
    control.startMatch(0);

    expect(engine.revealedAiMove).toBeNull();
    expect(engine.peek(100)).toBe('scissors');
    expect(engine.peekAvailable).toBe(false);
    expect(engine.peekUsed).toBe(true);
    expect(engine.peekedThisRound).toBe(true);
    expect(engine.revealedAiMove).toBe('scissors');
    // A second peek in the same match is refused.
    expect(engine.peek(200)).toBeNull();
    expect(engine.revealedAiMove).toBe('scissors');
    // The peek did not alter the AI decision or the round timer.
    expect(engine.remainingMs(1000)).toBe(control.remainingMs(1000));

    const peekedRecord = engine.choose('rock', 1000); // rock beats scissors
    const controlRecord = control.choose('rock', 1000);
    expect(peekedRecord).toMatchObject({
      peeked: true,
      outcome: 'win',
      aiMove: 'scissors',
      points: 100,
      combo: 1,
    });
    expect(controlRecord).toMatchObject({ peeked: false, outcome: 'win', aiMove: 'scissors' });
    expect(engine.phase).toBe('reveal');
    expect(engine.revealedAiMove).toBeNull();
    expect(engine.peek(1100)).toBeNull();

    // The peek stays spent for the rest of the match, across rounds.
    expect(engine.nextRound(2000)).toBe(true);
    expect(engine.peekAvailable).toBe(false);
    expect(engine.peekUsed).toBe(true);
    expect(engine.peekedThisRound).toBe(false);
    expect(engine.revealedAiMove).toBeNull();
    expect(engine.peek(2100)).toBeNull();

    // ...and is refreshed by the next match.
    engine.choose('rock', 2200);
    engine.nextRound(2300);
    engine.choose('rock', 2400);
    expect(engine.phase).toBe('match-over');
    expect(engine.matchSummary?.peeksUsed).toBe(PEEK_PER_MATCH);
    expect(engine.peek(2500)).toBeNull();
    engine.startMatch(3000);
    expect(engine.peekAvailable).toBe(true);
    expect(engine.peekUsed).toBe(false);
    expect(engine.peek(3100)).toBe('scissors');
  });

  it('refuses to peek when paused or on the deadline edge', () => {
    const engine = new RpsEngine({ rng: constRng(0) });
    engine.startMatch(0);
    engine.pause(100);
    expect(engine.peek(200)).toBeNull();
    engine.resume(300); // paused 200 ms → deadline moves to 8200
    expect(engine.peek(8200)).toBeNull(); // remaining time is 0
    expect(engine.peekUsed).toBe(false);
    expect(engine.peekAvailable).toBe(true);
    expect(engine.peek(8199)).toBe('rock');
  });

  it('keeps the peeked flag on a timed-out round that consumed the peek', () => {
    const engine = new RpsEngine({ rng: constRng(0) });
    engine.startMatch(0);
    expect(engine.peek(100)).toBe('rock');
    const record = engine.timeout(8000);
    expect(record).toMatchObject({ peeked: true, timedOut: true, outcome: 'lose' });
    engine.nextRound(8100);
    expect(engine.peekAvailable).toBe(false);
    expect(engine.peekUsed).toBe(true);
  });
});

describe('RpsEngine AI integration', () => {
  it('veteran learns within a match and stops losing to a constant rock player', () => {
    const engine = new RpsEngine({ difficulty: 'veteran', rng: constRng(0.1) });
    engine.startMatch(0);
    const aiMoves: Move[] = [];
    const outcomes: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const record = engine.choose('rock', i * 100);
      if (!record) throw new Error('expected record');
      aiMoves.push(record.aiMove);
      outcomes.push(record.outcome);
      if (record.matchOver) break;
      engine.nextRound(i * 100 + 50);
    }
    expect(aiMoves[0]).toBe('rock');
    expect(aiMoves.slice(1).every((move) => move === 'paper')).toBe(true);
    expect(outcomes[0]).toBe('draw');
    expect(outcomes.slice(1).every((outcome) => outcome === 'lose')).toBe(true);
    expect(engine.matchSummary?.winner).toBe('ai');
  });

  it('master reads a constant rock player even faster than veteran', () => {
    const engine = new RpsEngine({ difficulty: 'master', rng: constRng(0.1) });
    engine.startMatch(0);
    const aiMoves: Move[] = [];
    for (let i = 0; i < 6; i += 1) {
      const record = engine.choose('rock', i * 100);
      if (!record) throw new Error('expected record');
      aiMoves.push(record.aiMove);
      if (record.matchOver) break;
      engine.nextRound(i * 100 + 50);
    }
    expect(aiMoves).toEqual(['rock', 'paper', 'paper', 'paper']);
    expect(engine.matchSummary).toMatchObject({ winner: 'ai', rounds: 4 });
  });

  it('reproduces identical matches for identical seeds and player inputs', () => {
    const play = () => {
      const aiRng = mulberry32(31415);
      const playerRng = mulberry32(27182);
      const engine = new RpsEngine({ difficulty: 'master', rng: aiRng });
      engine.startMatch(0, 1);
      const log: string[] = [];
      let now = 0;
      for (let round = 0; round < 40; round += 1) {
        const move = randomMove(playerRng);
        if (round % 7 === 3) {
          const peeked = engine.peek(now + 10);
          log.push(`peek:${peeked ?? '-'}`);
        }
        const record = engine.choose(move, now + 20);
        if (!record) throw new Error('expected record');
        log.push(
          `${record.round}:${record.playerMove}:${record.aiMove}:${record.outcome}:${record.points}:${record.combo}`,
        );
        if (record.matchOver) {
          log.push(JSON.stringify(engine.matchSummary));
          engine.startMatch(now + 1000, engine.matchSummary?.streakAfter ?? 0);
          now += 1000;
        } else {
          engine.nextRound(now + 500);
          now += 500;
        }
      }
      return log;
    };
    const first = play();
    const second = play();
    expect(first).toEqual(second);
    expect(first.length).toBeGreaterThan(40);
  });

  it('remembers player habits across matches, ignores timeouts and caps memory size', () => {
    const engine = new RpsEngine({ rng: constRng(0) });
    engine.startMatch(0);
    engine.choose('paper', 10); // win
    expect(engine.aiMemory).toEqual({ playerMoves: ['paper'], aiMoves: ['rock'] });
    engine.nextRound(20);
    engine.timeout(10_000); // timeout round is not added to memory
    expect(engine.aiMemory).toEqual({ playerMoves: ['paper'], aiMoves: ['rock'] });
    engine.nextRound(10_100);
    engine.choose('scissors', 10_110); // lose
    expect(engine.aiMemory).toEqual({
      playerMoves: ['paper', 'scissors'],
      aiMoves: ['rock', 'rock'],
    });

    // Memory survives into the next match.
    engine.startMatch(20_000, 0);
    expect(engine.aiMemory.playerMoves).toEqual(['paper', 'scissors']);
    engine.choose('paper', 20_010);
    expect(engine.aiMemory.playerMoves).toEqual(['paper', 'scissors', 'paper']);

    // The returned snapshot is a copy.
    const snapshot = engine.aiMemory;
    (snapshot.playerMoves as Move[]).push('rock');
    expect(engine.aiMemory.playerMoves).toHaveLength(3);

    // resetMemory clears habits but leaves the current round intact.
    engine.resetMemory();
    expect(engine.aiMemory).toEqual({ playerMoves: [], aiMoves: [] });
    expect(engine.round).toBe(1);
    expect(engine.playerRoundWins).toBe(1);

    // Fill beyond MEMORY_LIMIT: 22 quick matches × 3 rounds = 66 resolved rounds.
    const long = new RpsEngine({ rng: constRng(0) });
    let clock = 0;
    for (let match = 0; match < 22; match += 1) {
      long.startMatch(clock, 0);
      for (let round = 0; round < 3; round += 1) {
        long.choose('paper', clock);
        clock += 10;
        if (round < 2) long.nextRound(clock);
        clock += 10;
      }
    }
    expect(long.aiMemory.playerMoves).toHaveLength(MEMORY_LIMIT);
    expect(long.aiMemory.aiMoves).toHaveLength(MEMORY_LIMIT);
    expect(long.aiMemory.aiMoves.every((move) => move === 'rock')).toBe(true);
  });

  it('switching difficulty clears AI memory and starts a fresh match', () => {
    const engine = new RpsEngine({ difficulty: 'novice', rng: constRng(0) });
    engine.startMatch(0);
    engine.choose('paper', 10);
    engine.nextRound(20);
    expect(engine.aiMemory.playerMoves).toEqual(['paper']);
    expect(engine.playerRoundWins).toBe(1);

    expect(engine.setDifficulty('master', 5000, 2)).toBe(true);
    expect(engine.difficulty).toBe('master');
    expect(engine.phase).toBe('choosing');
    expect(engine.round).toBe(1);
    expect(engine.playerRoundWins).toBe(0);
    expect(engine.aiRoundWins).toBe(0);
    expect(engine.roundPointTotal).toBe(0);
    expect(engine.matchScore).toBe(0);
    expect(engine.history).toEqual([]);
    expect(engine.matchSummary).toBeNull();
    expect(engine.winStreak).toBe(2);
    expect(engine.matchStreakBefore).toBe(2);
    expect(engine.aiMemory).toEqual({ playerMoves: [], aiMoves: [] });
    expect(engine.peekAvailable).toBe(true);
    expect(engine.remainingMs(5000)).toBe(ROUND_TIME_MS);

    expect(engine.setDifficulty('legend' as Difficulty, 6000, 0)).toBe(false);
    expect(engine.difficulty).toBe('master');
  });
});

describe('stats and settings', () => {
  it('starts from clean zeroed stats for every difficulty', () => {
    const stats = emptyStats();
    expect(Object.keys(stats).sort()).toEqual([...DIFFICULTIES].sort());
    for (const difficulty of DIFFICULTIES) {
      expect(stats[difficulty]).toEqual(emptyDifficultyStats());
      expect(winRate(stats[difficulty])).toBe(0);
      expect(formatWinRate(stats[difficulty])).toBe('—');
    }
  });

  it('applies match results immutably and tracks streaks, rates and bests', () => {
    const start = emptyStats().novice;
    const afterFirstWin = applyMatchResult(start, summaryOf());
    expect(start).toEqual(emptyDifficultyStats()); // original untouched
    expect(afterFirstWin).toEqual({
      matches: 1,
      wins: 1,
      losses: 0,
      roundWins: 3,
      roundLosses: 0,
      roundDraws: 0,
      currentStreak: 1,
      bestStreak: 1,
      bestScore: 750,
    });
    expect(winRate(afterFirstWin)).toBe(1);
    expect(formatWinRate(afterFirstWin)).toBe('100%');

    const afterSecondWin = applyMatchResult(
      afterFirstWin,
      summaryOf({ streakBefore: 1, streakAfter: 2, bonus: 400, score: 800, roundPoints: 400 }),
    );
    expect(afterSecondWin).toMatchObject({
      matches: 2,
      wins: 2,
      losses: 0,
      currentStreak: 2,
      bestStreak: 2,
      bestScore: 800,
    });
    expect(afterSecondWin.roundWins).toBe(6);

    const afterLoss = applyMatchResult(
      afterSecondWin,
      summaryOf({
        winner: 'ai',
        rounds: 5,
        roundWins: 1,
        roundLosses: 3,
        draws: 1,
        roundPoints: 120,
        bonus: 0,
        score: 120,
        streakBefore: 2,
        streakAfter: 0,
        bestCombo: 1,
      }),
    );
    expect(afterLoss).toEqual({
      matches: 3,
      wins: 2,
      losses: 1,
      roundWins: 7,
      roundLosses: 3,
      roundDraws: 1,
      currentStreak: 0,
      bestStreak: 2,
      bestScore: 800,
    });
    expect(winRate(afterLoss)).toBeCloseTo(2 / 3, 10);
    expect(formatWinRate(afterLoss)).toBe('67%');

    // A lower-scoring loss keeps the previous best score; a fresh high-scoring loss sets one.
    const afterLowerLoss = applyMatchResult(
      afterLoss,
      summaryOf({
        winner: 'ai',
        rounds: 4,
        roundWins: 1,
        roundLosses: 3,
        draws: 0,
        roundPoints: 100,
        bonus: 0,
        score: 100,
        streakBefore: 0,
        streakAfter: 0,
      }),
    );
    expect(afterLowerLoss.bestScore).toBe(800);
    const lossFromFresh = applyMatchResult(
      emptyDifficultyStats(),
      summaryOf({
        winner: 'ai',
        rounds: 5,
        roundWins: 2,
        roundLosses: 3,
        draws: 0,
        roundPoints: 250,
        bonus: 0,
        score: 400,
        streakBefore: 0,
        streakAfter: 0,
      }),
    );
    expect(lossFromFresh).toMatchObject({
      matches: 1,
      wins: 0,
      losses: 1,
      currentStreak: 0,
      bestStreak: 0,
      bestScore: 400,
      roundWins: 2,
      roundLosses: 3,
    });

    // Streak resets but best streak is preserved, then grow beyond it.
    const rebuilt = applyMatchResult(afterLoss, summaryOf({ streakBefore: 0, streakAfter: 1 }));
    expect(rebuilt.currentStreak).toBe(1);
    expect(rebuilt.bestStreak).toBe(2);
    const rebuiltAgain = applyMatchResult(
      rebuilt,
      summaryOf({ streakBefore: 1, streakAfter: 2, bonus: 400, score: 850 }),
    );
    expect(rebuiltAgain.bestStreak).toBe(2);
    expect(rebuiltAgain.bestScore).toBe(850);
    const streakThree = applyMatchResult(
      rebuiltAgain,
      summaryOf({ streakBefore: 2, streakAfter: 3, bonus: 500, score: 950 }),
    );
    expect(streakThree.bestStreak).toBe(3);
    expect(streakThree.bestScore).toBe(950);
  });

  it('cleans corrupt stats while preserving valid parts', () => {
    expect(sanitizeDifficultyStats(undefined)).toEqual(emptyDifficultyStats());
    expect(sanitizeDifficultyStats(null)).toEqual(emptyDifficultyStats());
    expect(sanitizeDifficultyStats([])).toEqual(emptyDifficultyStats());
    expect(sanitizeDifficultyStats('corrupt')).toEqual(emptyDifficultyStats());
    expect(sanitizeDifficultyStats(42)).toEqual(emptyDifficultyStats());

    expect(
      sanitizeDifficultyStats({
        wins: 2,
        losses: 1,
        matches: 99,
        roundWins: 5.9,
        roundLosses: -3,
        roundDraws: 'x',
        currentStreak: 7,
        bestStreak: 10,
        bestScore: 999.8,
        extra: 'ignored',
      }),
    ).toEqual({
      matches: 3,
      wins: 2,
      losses: 1,
      roundWins: 5,
      roundLosses: 0,
      roundDraws: 0,
      currentStreak: 2,
      bestStreak: 2,
      bestScore: 999,
    });

    // Streaks cannot exist without wins.
    expect(
      sanitizeDifficultyStats({ wins: 0, losses: 0, currentStreak: 3, bestStreak: 5 }),
    ).toMatchObject({ currentStreak: 0, bestStreak: 0 });

    // Non-finite and huge numbers are normalised.
    const huge = sanitizeDifficultyStats({
      wins: Number.POSITIVE_INFINITY,
      losses: Number.NaN,
      roundWins: MAX_STAT_VALUE * 10,
      roundLosses: MAX_STAT_VALUE * 10,
      roundDraws: 1e30,
      bestScore: -Infinity,
    });
    expect(huge).toEqual({
      matches: 0,
      wins: 0,
      losses: 0,
      roundWins: MAX_STAT_VALUE,
      roundLosses: MAX_STAT_VALUE,
      roundDraws: MAX_STAT_VALUE,
      currentStreak: 0,
      bestStreak: 0,
      bestScore: 0,
    });

    const saturated = sanitizeDifficultyStats({ wins: MAX_STAT_VALUE, losses: MAX_STAT_VALUE });
    expect(saturated.wins).toBe(MAX_STAT_VALUE);
    expect(saturated.losses).toBe(0);
    expect(saturated.matches).toBe(MAX_STAT_VALUE);

    // Current streak higher than best streak is repaired upwards.
    expect(
      sanitizeDifficultyStats({ wins: 4, losses: 1, currentStreak: 3, bestStreak: 1 }),
    ).toMatchObject({ currentStreak: 3, bestStreak: 3 });
    // Best streak is capped at total wins.
    expect(
      sanitizeDifficultyStats({ wins: 1, losses: 0, currentStreak: 1, bestStreak: 9 }),
    ).toMatchObject({ currentStreak: 1, bestStreak: 1 });
  });

  it('sanitises whole stat tables per difficulty and round-trips valid data', () => {
    expect(sanitizeStats(null)).toEqual(emptyStats());
    expect(sanitizeStats('nope')).toEqual(emptyStats());
    expect(sanitizeStats([])).toEqual(emptyStats());
    expect(sanitizeStats({})).toEqual(emptyStats());

    const mixed = sanitizeStats({
      novice: {
        wins: 3,
        losses: 1,
        currentStreak: 2,
        bestStreak: 2,
        bestScore: 900,
        roundWins: 10,
        roundLosses: 5,
        roundDraws: 2,
      },
      veteran: 'broken',
      master: { wins: -1, losses: 2 },
    });
    expect(mixed.novice).toEqual({
      matches: 4,
      wins: 3,
      losses: 1,
      roundWins: 10,
      roundLosses: 5,
      roundDraws: 2,
      currentStreak: 2,
      bestStreak: 2,
      bestScore: 900,
    });
    expect(mixed.veteran).toEqual(emptyDifficultyStats());
    expect(mixed.master).toMatchObject({
      matches: 2,
      wins: 0,
      losses: 2,
      currentStreak: 0,
      bestStreak: 0,
    });

    // Round-trip: already-clean stats are unchanged.
    const clean: RpsStats = {
      novice: {
        ...emptyDifficultyStats(),
        matches: 2,
        wins: 1,
        losses: 1,
        roundWins: 4,
        roundLosses: 4,
        currentStreak: 0,
        bestStreak: 1,
        bestScore: 420,
      },
      veteran: {
        ...emptyDifficultyStats(),
        matches: 1,
        wins: 1,
        losses: 0,
        roundWins: 3,
        roundLosses: 1,
        roundDraws: 1,
        currentStreak: 1,
        bestStreak: 1,
        bestScore: 610,
      },
      master: emptyDifficultyStats(),
    };
    expect(sanitizeStats(clean)).toEqual(clean);
    expect(sanitizeStats(JSON.parse(JSON.stringify(clean)))).toEqual(clean);
  });

  it('sanitises settings and falls back to the default difficulty', () => {
    expect(sanitizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings([])).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings('master')).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ difficulty: 'legend' })).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({})).toEqual(DEFAULT_SETTINGS);
    for (const difficulty of DIFFICULTIES) {
      expect(sanitizeSettings({ difficulty })).toEqual({ difficulty });
    }
    const cleaned = sanitizeSettings({ difficulty: 'master' });
    cleaned.difficulty = 'novice';
    expect(DEFAULT_SETTINGS.difficulty).toBe('novice');
  });

  it('cleans stats fed back into applyMatchResult', () => {
    const dirty = {
      wins: 1,
      losses: 0,
      currentStreak: 5,
      bestStreak: 9,
      matches: 0,
    } as unknown as ReturnType<typeof emptyDifficultyStats>;
    const next = applyMatchResult(dirty, summaryOf({ streakBefore: 1, streakAfter: 2 }));
    expect(next).toMatchObject({ matches: 2, wins: 2, losses: 0, currentStreak: 2, bestStreak: 2 });
  });
});
