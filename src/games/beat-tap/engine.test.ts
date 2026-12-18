import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../test/helpers';
import {
  BASE_TRAVEL_MS,
  BeatEngine,
  BREAK_BAR_CHANCE,
  CHORD_CHANCE,
  COMBO_BONUS_PER_TIER,
  COMBO_BONUS_STEP,
  COUNTDOWN_MS,
  COUNTDOWN_STEP_MS,
  DEFAULT_SETTINGS,
  DEFAULT_SPEED,
  DEFAULT_TRACK_ID,
  DENSITY_CAPS,
  DIFFICULTY_LABELS,
  DIFFICULTY_ORDER,
  EMPTY_TRACK_RECORD,
  GOOD_ACCURACY_WEIGHT,
  GOOD_POINTS,
  GOOD_WINDOW_MS,
  GRADE_RANK,
  GRADE_THRESHOLDS,
  LANE_COUNT,
  MAX_ADVANCE_MS,
  MAX_COMBO_BONUS,
  MAX_LANE_REPEAT,
  MIN_LEAD_IN_MS,
  OFFSET_LIMIT_MS,
  OFFSET_STEP_MS,
  PERFECT_POINTS,
  PERFECT_WINDOW_MS,
  RECORDS_KEY,
  SETTINGS_KEY,
  SPEED_OPTIONS,
  TAIL_PAD_MS,
  TRACK_SPECS,
  accuracyPercent,
  beatPhase,
  beatPulse,
  comboBonus,
  createEmptyRecordBook,
  createRng,
  generateChart,
  getTrackSpec,
  gradeForAccuracy,
  isDifficulty,
  isGrade,
  isTrackId,
  judgeTiming,
  mergeRunRecord,
  normalizeSpeed,
  noteFallProgress,
  noteFallY,
  sanitizeOffset,
  sanitizeRecordBook,
  sanitizeSettings,
  sanitizeTrackRecord,
  travelMsForSpeed,
  type BeatEvent,
  type Chart,
  type Note,
  type RunResult,
} from './engine';

function startPlaying(engine: BeatEngine): BeatEvent[] {
  engine.startRun();
  return enterPlaying(engine);
}

/** Advances through the countdown (if any) until the engine is playing. */
function enterPlaying(engine: BeatEngine): BeatEvent[] {
  const events: BeatEvent[] = [];
  let guard = 0;
  while (engine.phase === 'countdown' && guard < 50) {
    events.push(...engine.advance(COUNTDOWN_STEP_MS));
    guard += 1;
  }
  return events;
}

/** Advances the song clock while playing until `timeMs` is reached (steps ≤ 100 ms). */
function advanceTo(engine: BeatEngine, timeMs: number): BeatEvent[] {
  const events: BeatEvent[] = [];
  let guard = 0;
  while (engine.phase === 'playing' && engine.nowMs < timeMs - 1e-6 && guard < 20000) {
    const step = Math.min(100, timeMs - engine.nowMs);
    events.push(...engine.advance(step));
    guard += 1;
  }
  return events;
}

function makeChart(notes: Array<{ lane: number; hitAt: number }>, durationMs = 5000): Chart {
  const sorted: Note[] = [...notes]
    .sort((a, b) => (a.hitAt !== b.hitAt ? a.hitAt - b.hitAt : a.lane - b.lane))
    .map((note, index) => ({ id: index + 1, lane: note.lane, hitAt: note.hitAt }));
  return {
    trackId: DEFAULT_TRACK_ID,
    difficulty: 'easy',
    bpm: 120,
    bars: 4,
    beatMs: 500,
    stepMs: 125,
    barMs: 2000,
    leadInMs: 2800,
    durationMs,
    notes: sorted,
  };
}

function makeResult(overrides: Partial<RunResult> = {}): RunResult {
  return {
    trackId: DEFAULT_TRACK_ID,
    difficulty: 'easy',
    score: 1000,
    accuracy: 96,
    grade: 'S',
    maxCombo: 20,
    perfect: 18,
    good: 2,
    miss: 0,
    totalNotes: 20,
    fullCombo: true,
    durationMs: 60000,
    ...overrides,
  };
}

describe('beat-tap timing helpers', () => {
  it('classifies timing errors into perfect / good / miss with inclusive boundaries', () => {
    expect(PERFECT_WINDOW_MS).toBe(55);
    expect(GOOD_WINDOW_MS).toBe(125);
    expect(judgeTiming(0)).toBe('perfect');
    expect(judgeTiming(-55)).toBe('perfect');
    expect(judgeTiming(55)).toBe('perfect');
    expect(judgeTiming(55.01)).toBe('good');
    expect(judgeTiming(-56)).toBe('good');
    expect(judgeTiming(125)).toBe('good');
    expect(judgeTiming(-125)).toBe('good');
    expect(judgeTiming(125.01)).toBe('miss');
    expect(judgeTiming(-126)).toBe('miss');
    expect(judgeTiming(Number.NaN)).toBe('miss');
    expect(judgeTiming(Number.POSITIVE_INFINITY)).toBe('miss');
  });

  it('computes combo bonuses at every 10 combo and caps at +100', () => {
    expect(COMBO_BONUS_STEP).toBe(10);
    expect(COMBO_BONUS_PER_TIER).toBe(10);
    expect(MAX_COMBO_BONUS).toBe(100);
    expect(comboBonus(0)).toBe(0);
    expect(comboBonus(9)).toBe(0);
    expect(comboBonus(10)).toBe(10);
    expect(comboBonus(19)).toBe(10);
    expect(comboBonus(20)).toBe(20);
    expect(comboBonus(99)).toBe(90);
    expect(comboBonus(100)).toBe(100);
    expect(comboBonus(250)).toBe(100);
    expect(comboBonus(-5)).toBe(0);
    expect(comboBonus(Number.NaN)).toBe(0);
    expect(comboBonus(15.9)).toBe(10);
  });

  it('computes weighted accuracy and handles empty / invalid input', () => {
    expect(GOOD_ACCURACY_WEIGHT).toBe(0.6);
    expect(accuracyPercent(0, 0, 0)).toBe(100);
    expect(accuracyPercent(10, 0, 0)).toBe(100);
    expect(accuracyPercent(0, 10, 0)).toBe(60);
    expect(accuracyPercent(5, 5, 0)).toBe(80);
    expect(accuracyPercent(8, 1, 1)).toBeCloseTo(86, 5);
    expect(accuracyPercent(0, 0, 10)).toBe(0);
    expect(accuracyPercent(-3, Number.NaN, 2)).toBe(0);
  });

  it('maps accuracy to S / A / B / C grades at the documented thresholds', () => {
    expect(GRADE_THRESHOLDS).toEqual({ S: 95, A: 88, B: 75 });
    expect(gradeForAccuracy(100)).toBe('S');
    expect(gradeForAccuracy(95)).toBe('S');
    expect(gradeForAccuracy(94.99)).toBe('A');
    expect(gradeForAccuracy(88)).toBe('A');
    expect(gradeForAccuracy(87.99)).toBe('B');
    expect(gradeForAccuracy(75)).toBe('B');
    expect(gradeForAccuracy(74.99)).toBe('C');
    expect(gradeForAccuracy(0)).toBe('C');
    expect(gradeForAccuracy(Number.NaN)).toBe('C');
    expect(GRADE_RANK.S).toBeGreaterThan(GRADE_RANK.A);
    expect(GRADE_RANK.A).toBeGreaterThan(GRADE_RANK.B);
    expect(GRADE_RANK.B).toBeGreaterThan(GRADE_RANK.C);
  });

  it('normalizes speeds and offsets safely', () => {
    expect(SPEED_OPTIONS).toEqual([0.8, 1, 1.25, 1.5]);
    expect(DEFAULT_SPEED).toBe(1);
    expect(normalizeSpeed(1)).toBe(1);
    expect(normalizeSpeed(1.1)).toBe(1);
    expect(normalizeSpeed(1.3)).toBe(1.25);
    // Out-of-range or invalid values fall back to the default 1×.
    expect(normalizeSpeed(9)).toBe(1);
    expect(normalizeSpeed(-4)).toBe(1);
    expect(normalizeSpeed(0.79)).toBe(1);
    expect(normalizeSpeed('fast')).toBe(1);
    expect(normalizeSpeed(Number.NaN)).toBe(1);

    expect(OFFSET_LIMIT_MS).toBe(120);
    expect(OFFSET_STEP_MS).toBe(10);
    expect(sanitizeOffset(0)).toBe(0);
    expect(sanitizeOffset(24)).toBe(20);
    expect(sanitizeOffset(26)).toBe(30);
    expect(sanitizeOffset(500)).toBe(120);
    expect(sanitizeOffset(-500)).toBe(-120);
    expect(sanitizeOffset(-24)).toBe(-20);
    expect(sanitizeOffset('x')).toBe(0);
    expect(sanitizeOffset(Number.POSITIVE_INFINITY)).toBe(0);
    expect(Object.is(sanitizeOffset(-1), 0)).toBe(true);
  });

  it('derives fall progress and vertical positions from time and speed', () => {
    expect(travelMsForSpeed(1)).toBe(BASE_TRAVEL_MS);
    expect(travelMsForSpeed(1.5)).toBeCloseTo(BASE_TRAVEL_MS / 1.5, 6);
    expect(travelMsForSpeed(0.8)).toBeCloseTo(BASE_TRAVEL_MS / 0.8, 6);
    // Unsupported speeds fall back to 1×.
    expect(travelMsForSpeed(2)).toBe(BASE_TRAVEL_MS);
    expect(travelMsForSpeed(Number.NaN)).toBe(BASE_TRAVEL_MS);

    const travel = 2000;
    const hitAt = 5000;
    expect(noteFallProgress(hitAt, hitAt - travel, travel)).toBe(0);
    expect(noteFallProgress(hitAt, hitAt - travel / 2, travel)).toBe(0.5);
    expect(noteFallProgress(hitAt, hitAt, travel)).toBe(1);
    expect(noteFallProgress(hitAt, hitAt + 500, travel)).toBe(1.25);
    expect(noteFallProgress(hitAt, hitAt - travel - 500, travel)).toBe(-0.25);
    expect(noteFallProgress(Number.NaN, 0, travel)).toBe(0);
    expect(noteFallProgress(hitAt, hitAt, 0)).toBe(1);

    expect(noteFallY(5000, 4000, 2000, 20, 420)).toBe(220);
    expect(noteFallY(5000, 5000, 2000, 20, 420)).toBe(420);
    expect(noteFallY(5000, 3000, 2000, 20, 420)).toBe(20);
  });

  it('produces a beat phase and decaying pulse that repeat every beat', () => {
    const bpm = 120;
    expect(beatPhase(0, bpm)).toBe(0);
    expect(beatPhase(250, bpm)).toBe(0.5);
    expect(beatPhase(500, bpm)).toBe(0);
    expect(beatPhase(750, bpm)).toBe(0.5);
    expect(beatPhase(-250, bpm)).toBe(0.5);
    expect(beatPhase(100, 0)).toBe(0);
    expect(beatPhase(Number.NaN, 120)).toBe(0);
    expect(beatPulse(0, bpm)).toBe(1);
    expect(beatPulse(500, bpm)).toBe(1);
    expect(beatPulse(250, bpm)).toBeCloseTo(0.125, 6);
    expect(beatPulse(499, bpm)).toBeGreaterThan(0);
    expect(beatPulse(499, bpm)).toBeLessThan(beatPulse(400, bpm));
  });

  it('creates reproducible seeded random sources', () => {
    const a = createRng(42);
    const b = createRng(42);
    const c = createRng(43);
    const seqA = Array.from({ length: 8 }, () => a());
    const seqB = Array.from({ length: 8 }, () => b());
    const seqC = Array.from({ length: 8 }, () => c());
    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);
    for (const value of seqA) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
    const fallback = createRng(Number.NaN);
    expect(fallback()).toBeGreaterThanOrEqual(0);
    expect(fallback()).toBeLessThan(1);
  });
});

describe('beat-tap catalogue and charts', () => {
  it('defines four original tracks across all difficulties', () => {
    expect(TRACK_SPECS).toHaveLength(4);
    expect(DIFFICULTY_ORDER).toEqual(['easy', 'normal', 'hard', 'master']);
    expect(TRACK_SPECS.map((track) => track.difficulty)).toEqual(DIFFICULTY_ORDER);
    expect(new Set(TRACK_SPECS.map((track) => track.id)).size).toBe(4);
    expect(new Set(TRACK_SPECS.map((track) => track.seed)).size).toBe(4);
    expect(DEFAULT_TRACK_ID).toBe(TRACK_SPECS[0]!.id);
    for (const track of TRACK_SPECS) {
      expect(track.title.length).toBeGreaterThan(0);
      expect(track.subtitle.length).toBeGreaterThan(0);
      expect(track.bpm).toBeGreaterThan(60);
      expect(track.bpm).toBeLessThan(220);
      expect(track.bars).toBeGreaterThan(8);
      expect(isDifficulty(track.difficulty)).toBe(true);
      expect(isTrackId(track.id)).toBe(true);
      expect(getTrackSpec(track.id)).toBe(track);
      expect(DIFFICULTY_LABELS[track.difficulty].length).toBeGreaterThan(0);
    }
    expect(isTrackId('unknown')).toBe(false);
    expect(isTrackId(null)).toBe(false);
    expect(getTrackSpec('unknown')).toBeUndefined();
    expect(isGrade('S')).toBe(true);
    expect(isGrade('D')).toBe(false);
    expect(isDifficulty('insane')).toBe(false);
  });

  it('generates deterministic charts for a seed and injectable RNG', () => {
    for (const spec of TRACK_SPECS) {
      const first = generateChart(spec);
      const second = generateChart(spec);
      expect(second).toEqual(first);

      const injectedA = generateChart(spec, mulberry32(1234));
      const injectedB = generateChart(spec, mulberry32(1234));
      const injectedC = generateChart(spec, mulberry32(9999));
      expect(injectedA).toEqual(injectedB);
      expect(injectedA.notes).not.toEqual(injectedC.notes);
    }
  });

  it('keeps chart lengths between 45 and 90 seconds with lead-in and tail padding', () => {
    for (const spec of TRACK_SPECS) {
      const chart = generateChart(spec);
      expect(chart.trackId).toBe(spec.id);
      expect(chart.difficulty).toBe(spec.difficulty);
      expect(chart.durationMs).toBeGreaterThanOrEqual(45000);
      expect(chart.durationMs).toBeLessThanOrEqual(90000);
      expect(chart.leadInMs).toBeGreaterThanOrEqual(MIN_LEAD_IN_MS);

      const notes = chart.notes;
      expect(notes.length).toBeGreaterThan(40);
      const first = notes[0]!;
      const last = notes[notes.length - 1]!;
      expect(first.hitAt).toBe(Math.round(chart.leadInMs));
      expect(first.hitAt).toBeGreaterThanOrEqual(MIN_LEAD_IN_MS);
      expect(chart.durationMs - last.hitAt).toBeGreaterThanOrEqual(TAIL_PAD_MS);

      // Sorted by hitAt then lane, with sequential unique ids.
      for (let index = 0; index < notes.length; index += 1) {
        const note = notes[index]!;
        expect(note.id).toBe(index + 1);
        expect(Number.isInteger(note.lane)).toBe(true);
        expect(note.lane).toBeGreaterThanOrEqual(0);
        expect(note.lane).toBeLessThan(LANE_COUNT);
        if (index > 0) {
          const prev = notes[index - 1]!;
          expect(note.hitAt).toBeGreaterThanOrEqual(prev.hitAt);
          if (note.hitAt === prev.hitAt) expect(note.lane).toBeGreaterThan(prev.lane);
        }
      }
    }
  });

  it('never duplicates a lane at the same timestamp and only uses two-note chords', () => {
    for (const spec of TRACK_SPECS) {
      const chart = generateChart(spec);
      const seen = new Set<string>();
      const perTime = new Map<number, number[]>();
      for (const note of chart.notes) {
        const key = `${note.hitAt}:${note.lane}`;
        expect(seen.has(key)).toBe(false);
        seen.add(key);
        const lanes = perTime.get(note.hitAt) ?? [];
        lanes.push(note.lane);
        perTime.set(note.hitAt, lanes);
      }
      let chords = 0;
      for (const [hitAt, lanes] of perTime) {
        expect(lanes.length).toBeGreaterThanOrEqual(1);
        expect(lanes.length).toBeLessThanOrEqual(2);
        if (lanes.length === 2) {
          chords += 1;
          expect(lanes[0]).not.toBe(lanes[1]);
          // Chords only land on the 8th-note grid (even 16th steps).
          const step = (hitAt - Math.round(chart.leadInMs)) / chart.stepMs;
          expect(Math.round(step) % 2).toBe(0);
        }
      }
      if (spec.difficulty !== 'easy') expect(chords).toBeGreaterThan(0);
    }
  });

  it('respects per-bar density caps, average NPS caps and difficulty ordering', () => {
    const averages: Record<string, number> = {};
    for (const spec of TRACK_SPECS) {
      const chart = generateChart(spec);
      const cap = DENSITY_CAPS[spec.difficulty];
      const barNotes = new Map<number, number>();
      const startMs = Math.round(chart.leadInMs);
      for (const note of chart.notes) {
        // hitAt is rounded to whole ms; +1 ms absorbs the rounding error at bar starts.
        const bar = Math.floor((note.hitAt - startMs + 1) / chart.barMs);
        expect(bar).toBeGreaterThanOrEqual(0);
        expect(bar).toBeLessThan(chart.bars);
        barNotes.set(bar, (barNotes.get(bar) ?? 0) + 1);
      }
      for (const count of barNotes.values()) {
        expect(count).toBeLessThanOrEqual(cap.maxNotesPerBar);
      }
      const spanSeconds = (chart.bars * chart.barMs) / 1000;
      const nps = chart.notes.length / spanSeconds;
      averages[spec.difficulty] = nps;
      expect(nps).toBeLessThanOrEqual(cap.maxAverageNps);
      expect(nps).toBeGreaterThan(cap.maxAverageNps * 0.4);
    }
    expect(averages.easy!).toBeLessThan(averages.normal!);
    expect(averages.normal!).toBeLessThan(averages.hard!);
    expect(averages.hard!).toBeLessThan(averages.master!);
    expect(CHORD_CHANCE.easy).toBeLessThan(CHORD_CHANCE.master);
    expect(BREAK_BAR_CHANCE.easy).toBeGreaterThanOrEqual(BREAK_BAR_CHANCE.master);
  });

  it('keeps first/last bars gentle, avoids fast same-lane doubles and uses every lane', () => {
    for (const spec of TRACK_SPECS) {
      const chart = generateChart(spec);
      const startMs = Math.round(chart.leadInMs);
      const barOf = (hitAt: number): number => Math.floor((hitAt - startMs + 1) / chart.barMs);
      const firstBarNotes = chart.notes.filter((note) => barOf(note.hitAt) === 0);
      const lastBarNotes = chart.notes.filter((note) => barOf(note.hitAt) === chart.bars - 1);
      expect(new Set(firstBarNotes.map((note) => note.hitAt)).size).toBe(firstBarNotes.length);
      expect(new Set(lastBarNotes.map((note) => note.hitAt)).size).toBe(lastBarNotes.length);
      expect(firstBarNotes.length).toBeLessThanOrEqual(8);
      expect(lastBarNotes.length).toBeLessThanOrEqual(8);

      const lanesUsed = new Set(chart.notes.map((note) => note.lane));
      expect(lanesUsed.size).toBe(LANE_COUNT);

      // Group notes by timestamp (chords share a timestamp) and check lane overlap
      // between consecutive timestamps.
      const groups = new Map<number, number[]>();
      for (const note of chart.notes) {
        const lanes = groups.get(note.hitAt) ?? [];
        lanes.push(note.lane);
        groups.set(note.hitAt, lanes);
      }
      const timestamps = [...groups.keys()].sort((a, b) => a - b);
      const maxRepeat = MAX_LANE_REPEAT[spec.difficulty];
      for (let index = 0; index < timestamps.length; index += 1) {
        const lanes = groups.get(timestamps[index]!)!;
        expect(new Set(lanes).size).toBe(lanes.length);
        if (index > 0) {
          const prev = groups.get(timestamps[index - 1]!)!;
          const overlap = lanes.filter((lane) => prev.includes(lane));
          if (maxRepeat <= 1) {
            expect(overlap).toHaveLength(0);
          } else {
            // Hard / master may repeat a single lane once, never after a chord.
            expect(overlap.length).toBeLessThanOrEqual(prev.length === 1 ? 1 : 0);
          }
        }
        if (index > 1) {
          const prev = groups.get(timestamps[index - 1]!)!;
          const prevPrev = groups.get(timestamps[index - 2]!)!;
          for (const lane of lanes) {
            expect(prev.includes(lane) && prevPrev.includes(lane)).toBe(false);
          }
        }
      }
    }
  });

  it('is resilient to a pathological random source', () => {
    const spec = TRACK_SPECS[2]!;
    const alwaysZero = generateChart(spec, () => 0);
    const alwaysOne = generateChart(spec, () => 1);
    const alwaysNaN = generateChart(spec, () => Number.NaN);
    for (const chart of [alwaysZero, alwaysOne, alwaysNaN]) {
      expect(chart.notes.length).toBeGreaterThan(20);
      expect(chart.durationMs).toBe(generateChart(spec).durationMs);
      const keys = new Set(chart.notes.map((note) => `${note.hitAt}:${note.lane}`));
      expect(keys.size).toBe(chart.notes.length);
    }
  });
});

describe('beat-tap engine state machine and judgment', () => {
  it('starts in idle, counts down 3-2-1, then plays and finishes at song end', () => {
    const engine = new BeatEngine({ trackId: 'neon-pulse' });
    expect(engine.phase).toBe('idle');
    expect(engine.progress).toBe(0);
    expect(engine.tap(0).kind).toBe('ignored');
    expect(engine.advance(500)).toEqual([]);
    expect(engine.pause()).toBe(false);
    expect(engine.resume()).toBe(false);

    expect(engine.startRun()).toBe(true);
    expect(engine.phase).toBe('countdown');
    expect(engine.countdownStep).toBe(3);
    expect(engine.countdownLeftMs).toBe(COUNTDOWN_MS);

    const first = engine.advance(COUNTDOWN_STEP_MS);
    expect(first).toEqual([{ type: 'countdown', step: 2 }]);
    expect(engine.countdownStep).toBe(2);
    expect(engine.phase).toBe('countdown');

    const second = engine.advance(COUNTDOWN_STEP_MS);
    expect(second).toEqual([{ type: 'countdown', step: 1 }]);
    expect(engine.countdownStep).toBe(1);

    const third = engine.advance(COUNTDOWN_STEP_MS);
    expect(third).toEqual([{ type: 'go' }]);
    expect(engine.phase).toBe('playing');
    expect(engine.nowMs).toBe(0);
    expect(engine.countdownStep).toBe(0);
  });

  it('emits every countdown tick crossed by one advance and clamps huge deltas', () => {
    const engine = new BeatEngine();
    engine.startRun();
    expect(engine.advance(700)).toEqual([]);
    expect(engine.countdownLeftMs).toBe(1700);
    // One 1000 ms step crosses both the 1600 ms and 800 ms boundaries.
    expect(engine.advance(1000)).toEqual([
      { type: 'countdown', step: 2 },
      { type: 'countdown', step: 1 },
    ]);
    expect(engine.countdownLeftMs).toBe(700);
    expect(engine.advance(700)).toEqual([{ type: 'go' }]);
    expect(engine.phase).toBe('playing');
    expect(engine.nowMs).toBe(0);
    // Playing advance is clamped to MAX_ADVANCE_MS per call.
    engine.advance(999999);
    expect(engine.nowMs).toBe(MAX_ADVANCE_MS);
    // Invalid deltas are ignored.
    engine.advance(-500);
    engine.advance(Number.NaN);
    expect(engine.nowMs).toBe(MAX_ADVANCE_MS);
  });

  it('freezes the clock and countdown while paused, then resumes exactly', () => {
    const engine = new BeatEngine();
    engine.startRun();
    engine.advance(800);
    expect(engine.countdownLeftMs).toBe(1600);
    expect(engine.pause()).toBe(true);
    expect(engine.phase).toBe('paused');
    expect(engine.countdownStep).toBe(2);
    expect(engine.advance(2000)).toEqual([]);
    expect(engine.countdownLeftMs).toBe(1600);
    expect(engine.pause()).toBe(false);

    expect(engine.resume()).toBe(true);
    expect(engine.phase).toBe('countdown');
    engine.advance(800);
    expect(engine.countdownStep).toBe(1);
    engine.advance(800);
    expect(engine.phase).toBe('playing');

    advanceTo(engine, 500);
    const beforePause = engine.nowMs;
    const pendingBefore = engine.pendingCount;
    expect(engine.pause()).toBe(true);
    expect(engine.phase).toBe('paused');
    expect(engine.advance(1000)).toEqual([]);
    expect(engine.nowMs).toBe(beforePause);
    expect(engine.pendingCount).toBe(pendingBefore);
    expect(engine.tap(0).kind).toBe('ignored');
    expect(engine.resume()).toBe(true);
    expect(engine.phase).toBe('playing');
    expect(engine.nowMs).toBe(beforePause);
    engine.advance(100);
    expect(engine.nowMs).toBe(beforePause + 100);
  });

  it('allows switching tracks only outside an active run and resets cleanly', () => {
    const engine = new BeatEngine();
    expect(engine.setTrack('neon-pulse')).toBe(true);
    expect(engine.track.id).toBe('neon-pulse');
    expect(engine.chart.trackId).toBe('neon-pulse');
    expect(engine.setTrack('does-not-exist')).toBe(false);
    expect(engine.track.id).toBe('neon-pulse');

    engine.startRun();
    expect(engine.setTrack('lava-sprint')).toBe(false);
    expect(engine.track.id).toBe('neon-pulse');
    enterPlaying(engine);
    expect(engine.setTrack('lava-sprint')).toBe(false);
    engine.pause();
    expect(engine.setTrack('lava-sprint')).toBe(false);
    engine.resume();
    engine.startRun();
    expect(engine.phase).toBe('countdown');
    expect(engine.nowMs).toBe(0);
    expect(engine.score).toBe(0);

    // Restarting from paused returns to countdown with fresh stats.
    engine.startRun();
    enterPlaying(engine);
    advanceTo(engine, engine.chart.notes[0]!.hitAt);
    engine.tap(engine.chart.notes[0]!.lane);
    expect(engine.score).toBeGreaterThan(0);
    engine.pause();
    expect(engine.startRun()).toBe(true);
    expect(engine.phase).toBe('countdown');
    expect(engine.score).toBe(0);
    expect(engine.combo).toBe(0);
    expect(engine.pendingCount).toBe(engine.totalNotes);
  });

  it('judges taps inside the Perfect and Good windows and ignores empty / early taps', () => {
    const chart = makeChart([
      { lane: 0, hitAt: 1000 },
      { lane: 1, hitAt: 2000 },
      { lane: 2, hitAt: 3000 },
      { lane: 3, hitAt: 4000 },
    ]);
    const engine = new BeatEngine({ chart });
    startPlaying(engine);

    // Too early: no consume, no penalty.
    advanceTo(engine, 1000 - GOOD_WINDOW_MS - 1);
    const early = engine.tap(0);
    expect(early.kind).toBe('early');
    expect(engine.pendingCount).toBe(4);
    expect(engine.miss).toBe(0);
    expect(engine.combo).toBe(0);

    // Exactly at the early Good boundary: Good.
    advanceTo(engine, 1000 - GOOD_WINDOW_MS);
    const good = engine.tap(0);
    expect(good.kind).toBe('hit');
    if (good.kind !== 'hit') throw new Error('expected hit');
    expect(good.judgment).toBe('good');
    expect(good.deltaMs).toBe(-GOOD_WINDOW_MS);
    expect(good.basePoints).toBe(GOOD_POINTS);
    expect(good.comboBonus).toBe(0);
    expect(good.gained).toBe(GOOD_POINTS);
    expect(good.combo).toBe(1);
    expect(good.accuracy).toBe(60);

    // Empty lane tap after the only note in that lane is consumed: no penalty, combo intact.
    expect(engine.tap(0)).toEqual({ kind: 'empty', lane: 0 });
    expect(engine.combo).toBe(1);
    expect(engine.miss).toBe(0);

    // Perfect boundary on the late side for the second note.
    advanceTo(engine, 2000 + PERFECT_WINDOW_MS);
    const perfect = engine.tap(1);
    expect(perfect.kind).toBe('hit');
    if (perfect.kind !== 'hit') throw new Error('expected hit');
    expect(perfect.judgment).toBe('perfect');
    expect(perfect.deltaMs).toBe(PERFECT_WINDOW_MS);
    expect(perfect.basePoints).toBe(PERFECT_POINTS);
    expect(perfect.gained).toBe(PERFECT_POINTS);
    expect(perfect.combo).toBe(2);
    expect(perfect.accuracy).toBeCloseTo(((1 + 0.6) / 2) * 100, 5);

    // Just past the Perfect window: Good.
    advanceTo(engine, 3000 + PERFECT_WINDOW_MS + 1);
    const near = engine.tap(2);
    expect(near.kind).toBe('hit');
    if (near.kind !== 'hit') throw new Error('expected hit');
    expect(near.judgment).toBe('good');
    expect(near.combo).toBe(3);
    expect(near.score).toBe(50 + 100 + 50);

    // Late Good boundary is still hittable.
    advanceTo(engine, 4000 + GOOD_WINDOW_MS);
    const lateGood = engine.tap(3);
    expect(lateGood.kind).toBe('hit');
    if (lateGood.kind !== 'hit') throw new Error('expected hit');
    expect(lateGood.judgment).toBe('good');
    expect(lateGood.combo).toBe(4);

    // Invalid lanes and not-playing taps are ignored.
    expect(engine.tap(-1).kind).toBe('ignored');
    expect(engine.tap(4).kind).toBe('ignored');
    expect(engine.tap(1.5).kind).toBe('ignored');
    expect(engine.maxCombo).toBe(4);
    expect(engine.miss).toBe(0);
  });

  it('auto-misses notes after the Good window closes and resets the combo', () => {
    const chart = makeChart([
      { lane: 0, hitAt: 1000 },
      { lane: 1, hitAt: 1500 },
    ]);
    const engine = new BeatEngine({ chart });
    startPlaying(engine);
    advanceTo(engine, 1000);
    expect(engine.tap(0).kind).toBe('hit');
    expect(engine.combo).toBe(1);

    // At exactly hitAt + Good window the note is still pending.
    const before = advanceTo(engine, 1500 + GOOD_WINDOW_MS);
    expect(before.filter((event) => event.type === 'miss')).toHaveLength(0);
    expect(engine.pendingCount).toBe(1);

    // One millisecond later it is missed, combo resets, and the event carries the note.
    const events = engine.advance(1);
    const missEvents = events.filter((event) => event.type === 'miss');
    expect(missEvents).toHaveLength(1);
    if (missEvents[0]!.type === 'miss') {
      expect(missEvents[0]!.note.lane).toBe(1);
      expect(missEvents[0]!.note.status).toBe('missed');
    }
    expect(engine.combo).toBe(0);
    expect(engine.miss).toBe(1);
    expect(engine.pendingCount).toBe(0);
    expect(engine.tap(1)).toEqual({ kind: 'empty', lane: 1 });
    expect(engine.maxCombo).toBe(1);
  });

  it('applies the calibration offset to judgment and note positions', () => {
    const chart = makeChart([{ lane: 0, hitAt: 1000 }]);
    const engine = new BeatEngine({ chart, offsetMs: 100 });
    expect(engine.offsetMs).toBe(100);
    startPlaying(engine);

    // Raw clock at hitAt → judge clock is 100 ms early → Good.
    advanceTo(engine, 1000);
    expect(engine.judgeNowMs).toBe(900);
    const early = engine.tap(0);
    expect(early.kind).toBe('hit');
    if (early.kind !== 'hit') throw new Error('expected hit');
    expect(early.judgment).toBe('good');
    expect(early.deltaMs).toBe(-100);

    // A fresh run with +100 ms offset: raw hitAt + 100 is Perfect.
    engine.startRun();
    startPlaying(engine);
    advanceTo(engine, 1100);
    expect(engine.judgeNowMs).toBe(1000);
    const perfect = engine.tap(0);
    expect(perfect.kind).toBe('hit');
    if (perfect.kind !== 'hit') throw new Error('expected hit');
    expect(perfect.judgment).toBe('perfect');
    expect(perfect.deltaMs).toBe(0);

    // Negative offset shifts judgment earlier.
    expect(engine.setOffset(-100)).toBe(-100);
    engine.startRun();
    startPlaying(engine);
    advanceTo(engine, 900);
    expect(engine.judgeNowMs).toBe(1000);
    expect(engine.tap(0).kind).toBe('hit');

    // Clamping and snapping.
    expect(engine.setOffset(999)).toBe(OFFSET_LIMIT_MS);
    expect(engine.setOffset(-999)).toBe(-OFFSET_LIMIT_MS);
    expect(engine.setOffset(24)).toBe(20);
    expect(engine.setOffset(26)).toBe(30);
  });

  it('supports simultaneous chord hits across lanes and picks the nearest note', () => {
    const chart = makeChart([
      { lane: 0, hitAt: 1000 },
      { lane: 2, hitAt: 1000 },
      { lane: 1, hitAt: 1090 },
    ]);
    const engine = new BeatEngine({ chart });
    startPlaying(engine);
    advanceTo(engine, 1000);
    const a = engine.tap(0);
    const b = engine.tap(2);
    expect(a.kind).toBe('hit');
    expect(b.kind).toBe('hit');
    if (a.kind === 'hit' && b.kind === 'hit') {
      expect(a.combo).toBe(1);
      expect(b.combo).toBe(2);
      expect(b.gained).toBe(PERFECT_POINTS);
    }
    expect(engine.pendingCount).toBe(1);
    // Note 3 is 90 ms away: tapping 40 ms after the chord is still a Perfect.
    advanceTo(engine, 1050);
    const c = engine.tap(1);
    expect(c.kind).toBe('hit');
    if (c.kind === 'hit') {
      expect(c.judgment).toBe('perfect');
      expect(c.deltaMs).toBe(-40);
    }
  });

  it('applies combo bonuses from the 10th consecutive hit and caps at +100', () => {
    const chart = makeChart(
      Array.from({ length: 105 }, (_, index) => ({
        lane: index % LANE_COUNT,
        hitAt: 1000 + index * 150,
      })),
      30000,
    );
    const engine = new BeatEngine({ chart });
    startPlaying(engine);
    let expectedScore = 0;
    let lastGained = 0;
    for (let index = 0; index < chart.notes.length; index += 1) {
      const note = chart.notes[index]!;
      advanceTo(engine, note.hitAt);
      const result = engine.tap(note.lane);
      expect(result.kind).toBe('hit');
      if (result.kind !== 'hit') throw new Error('expected hit');
      const combo = index + 1;
      const expectedBonus = Math.min(
        MAX_COMBO_BONUS,
        Math.floor(combo / COMBO_BONUS_STEP) * COMBO_BONUS_PER_TIER,
      );
      expect(result.combo).toBe(combo);
      expect(result.comboBonus).toBe(expectedBonus);
      expect(result.basePoints).toBe(PERFECT_POINTS);
      expect(result.gained).toBe(PERFECT_POINTS + expectedBonus);
      expectedScore += PERFECT_POINTS + expectedBonus;
      expect(result.score).toBe(expectedScore);
      lastGained = result.gained;
      if (combo === 9) expect(result.gained).toBe(100);
      if (combo === 10) expect(result.gained).toBe(110);
      if (combo === 100) expect(result.gained).toBe(200);
      if (combo === 105) expect(result.gained).toBe(200);
    }
    expect(lastGained).toBe(200);
    expect(engine.score).toBe(expectedScore);
    expect(engine.combo).toBe(105);
    expect(engine.maxCombo).toBe(105);
    expect(engine.accuracy).toBe(100);
    expect(engine.grade).toBe('S');
  });

  it('reports progress, time, live accuracy and grade during a run', () => {
    const chart = makeChart(
      [
        { lane: 0, hitAt: 1000 },
        { lane: 1, hitAt: 2000 },
        { lane: 2, hitAt: 3000 },
        { lane: 3, hitAt: 4000 },
      ],
      10000,
    );
    const engine = new BeatEngine({ chart });
    startPlaying(engine);
    expect(engine.progress).toBe(0);
    expect(engine.accuracy).toBe(100);
    expect(engine.grade).toBe('S');
    advanceTo(engine, 2500);
    expect(engine.progress).toBeCloseTo(0.25, 6);
    // Notes at 1000 and 2000 have expired; the 3000 note is still inside Good (now 3100).
    expect(engine.miss).toBe(2);
    expect(engine.accuracy).toBe(0);
    expect(engine.grade).toBe('C');
    advanceTo(engine, 3100);
    const late = engine.tap(2);
    expect(late.kind).toBe('hit');
    if (late.kind === 'hit') expect(late.judgment).toBe('good');
    expect(engine.accuracy).toBeCloseTo((0.6 / 3) * 100, 5);
    expect(engine.grade).toBe('C');
  });

  it('finishes when the song clock reaches the chart end and emits a result', () => {
    const chart = makeChart(
      [
        { lane: 0, hitAt: 1000 },
        { lane: 1, hitAt: 2000 },
      ],
      3000,
    );
    const engine = new BeatEngine({ chart });
    startPlaying(engine);
    advanceTo(engine, 1000);
    engine.tap(0);
    advanceTo(engine, 2000 + 100);
    engine.tap(1); // Good (+100ms is inside Good window)
    const events = advanceTo(engine, 3000);
    const finish = events.find((event) => event.type === 'finish');
    expect(finish).toBeDefined();
    expect(engine.phase).toBe('finished');
    expect(engine.progress).toBe(1);
    expect(engine.nowMs).toBe(3000);
    expect(engine.result).not.toBeNull();
    const result = engine.result!;
    expect(result.trackId).toBe(DEFAULT_TRACK_ID);
    expect(result.score).toBe(150);
    expect(result.perfect).toBe(1);
    expect(result.good).toBe(1);
    expect(result.miss).toBe(0);
    expect(result.maxCombo).toBe(2);
    expect(result.totalNotes).toBe(2);
    expect(result.fullCombo).toBe(true);
    expect(result.accuracy).toBeCloseTo(80, 5);
    expect(result.grade).toBe('B');
    expect(engine.tap(0).kind).toBe('ignored');
    expect(engine.advance(500)).toEqual([]);
  });

  it('marks still-pending notes as missed at the finish boundary (defensive)', () => {
    // With +120 ms offset the judge clock lags behind the raw song clock.
    const chart = makeChart([{ lane: 0, hitAt: 4900 }], 5000);
    const engine = new BeatEngine({ chart, offsetMs: 120 });
    startPlaying(engine);
    const events = advanceTo(engine, 5000);
    expect(events.filter((event) => event.type === 'miss')).toHaveLength(1);
    expect(events[events.length - 1]!.type).toBe('finish');
    const result = engine.result!;
    expect(result.miss).toBe(1);
    expect(result.grade).toBe('C');
    expect(result.fullCombo).toBe(false);
    expect(engine.combo).toBe(0);
  });

  it('returns a defensive late miss when a candidate is already past its window', () => {
    const chart = makeChart([{ lane: 0, hitAt: 1000 }], 5000);
    const engine = new BeatEngine({ chart, offsetMs: 0 });
    startPlaying(engine);
    advanceTo(engine, 1010);
    // Move the judge clock forward so the pending note looks late without advance().
    engine.setOffset(-120);
    const result = engine.tap(0);
    expect(result.kind).toBe('miss');
    if (result.kind === 'miss') {
      expect(result.noteId).toBe(1);
      expect(result.deltaMs).toBe(130);
      expect(result.combo).toBe(0);
    }
    expect(engine.miss).toBe(1);
    expect(engine.pendingCount).toBe(0);
  });

  it('changes travel time with speed while keeping note timing intact', () => {
    const engine = new BeatEngine({ speed: 1 });
    expect(engine.travelMs).toBe(BASE_TRAVEL_MS);
    expect(engine.setSpeed(1.5)).toBe(1.5);
    expect(engine.travelMs).toBeCloseTo(BASE_TRAVEL_MS / 1.5, 6);
    expect(engine.setSpeed(1.3)).toBe(1.25);
    // Out-of-range speeds fall back to the default 1×.
    expect(engine.setSpeed(9)).toBe(1);
    expect(engine.setSpeed(0.1)).toBe(1);
    expect(engine.setSpeed(Number.NaN)).toBe(1);
  });

  it('plays a full generated chart to an S rank with a perfect combo', () => {
    for (const spec of TRACK_SPECS) {
      const engine = new BeatEngine({ trackId: spec.id });
      startPlaying(engine);
      const notes = engine.chart.notes;
      for (const note of notes) {
        advanceTo(engine, note.hitAt);
        const result = engine.tap(note.lane);
        expect(result.kind).toBe('hit');
        if (result.kind === 'hit') expect(result.judgment).toBe('perfect');
      }
      const events = advanceTo(engine, engine.chart.durationMs);
      expect(events.some((event) => event.type === 'finish')).toBe(true);
      expect(engine.phase).toBe('finished');
      const result = engine.result!;
      expect(result.perfect).toBe(notes.length);
      expect(result.good).toBe(0);
      expect(result.miss).toBe(0);
      expect(result.totalNotes).toBe(notes.length);
      expect(result.maxCombo).toBe(notes.length);
      expect(result.accuracy).toBe(100);
      expect(result.grade).toBe('S');
      expect(result.fullCombo).toBe(true);
      expect(result.score).toBeGreaterThan(notes.length * 100);
      let expected = 0;
      for (let index = 1; index <= notes.length; index += 1) {
        expected += 100 + comboBonus(index);
      }
      expect(result.score).toBe(expected);
    }
  });
});

describe('beat-tap records and settings', () => {
  it('exposes storage keys and defaults', () => {
    expect(RECORDS_KEY).toBe('records');
    expect(SETTINGS_KEY).toBe('settings');
    expect(DEFAULT_SETTINGS).toEqual({ trackId: DEFAULT_TRACK_ID, speed: 1, offsetMs: 0 });
  });

  it('creates empty record books with one zeroed record per track', () => {
    const book = createEmptyRecordBook();
    expect(Object.keys(book).sort()).toEqual(TRACK_SPECS.map((spec) => spec.id).sort());
    for (const spec of TRACK_SPECS) {
      expect(book[spec.id]).toEqual(EMPTY_TRACK_RECORD);
      expect(book[spec.id]).not.toBe(EMPTY_TRACK_RECORD);
    }
  });

  it('sanitizes corrupt, negative, non-finite and unknown record data', () => {
    expect(sanitizeTrackRecord(null)).toEqual(EMPTY_TRACK_RECORD);
    expect(sanitizeTrackRecord('bad')).toEqual(EMPTY_TRACK_RECORD);
    expect(sanitizeTrackRecord([1, 2, 3])).toEqual(EMPTY_TRACK_RECORD);
    expect(sanitizeTrackRecord({})).toEqual(EMPTY_TRACK_RECORD);

    const cleaned = sanitizeTrackRecord({
      bestScore: 12345.9,
      bestGrade: 'A',
      bestAccuracy: 140,
      maxCombo: -8,
      plays: 'many',
      extra: 'ignored',
    });
    expect(cleaned).toEqual({
      bestScore: 12345,
      bestGrade: 'A',
      bestAccuracy: 100,
      maxCombo: 0,
      plays: 0,
    });

    // Invalid grade is derived from accuracy when a result exists.
    expect(
      sanitizeTrackRecord({
        bestScore: 500,
        bestGrade: 'Z',
        bestAccuracy: 91.5,
        maxCombo: 12,
        plays: 2,
      }),
    ).toEqual({ bestScore: 500, bestGrade: 'A', bestAccuracy: 91.5, maxCombo: 12, plays: 2 });
    // Metrics with no valid grade and low accuracy fall back to C.
    expect(sanitizeTrackRecord({ bestScore: 10, bestGrade: 'X', bestAccuracy: 0 }).bestGrade).toBe(
      'C',
    );
    // No meaningful result → no grade even if a grade string is present.
    expect(sanitizeTrackRecord({ bestGrade: 'S' }).bestGrade).toBeNull();
    expect(
      sanitizeTrackRecord({
        bestScore: Number.POSITIVE_INFINITY,
        bestAccuracy: Number.NaN,
        maxCombo: Number.NaN,
        plays: Number.NaN,
      }),
    ).toEqual(EMPTY_TRACK_RECORD);

    const book = sanitizeRecordBook({
      [DEFAULT_TRACK_ID]: {
        bestScore: 900,
        bestGrade: 'B',
        bestAccuracy: 80,
        maxCombo: 15,
        plays: 3,
      },
      'neon-pulse': { bestScore: -50, bestGrade: 'bad', bestAccuracy: 'x' },
      'ghost-track': { bestScore: 99999 },
    });
    expect(Object.keys(book).sort()).toEqual(TRACK_SPECS.map((spec) => spec.id).sort());
    expect(book[DEFAULT_TRACK_ID]).toEqual({
      bestScore: 900,
      bestGrade: 'B',
      bestAccuracy: 80,
      maxCombo: 15,
      plays: 3,
    });
    expect(book['neon-pulse']).toEqual(EMPTY_TRACK_RECORD);
    expect(book['ghost-track']).toBeUndefined();
    expect(sanitizeRecordBook(null)).toEqual(createEmptyRecordBook());
    expect(sanitizeRecordBook([])).toEqual(createEmptyRecordBook());
  });

  it('merges finished runs immutably and reports which records improved', () => {
    const initial = createEmptyRecordBook();
    const first = mergeRunRecord(
      initial,
      makeResult({ score: 5000, accuracy: 96.2, grade: 'S', maxCombo: 42 }),
    );
    expect(first.newBestScore).toBe(true);
    expect(first.newBestGrade).toBe(true);
    expect(first.newBestAccuracy).toBe(true);
    expect(first.newMaxCombo).toBe(true);
    expect(first.record).toEqual({
      bestScore: 5000,
      bestGrade: 'S',
      bestAccuracy: 96.2,
      maxCombo: 42,
      plays: 1,
    });
    expect(first.book[DEFAULT_TRACK_ID]).toEqual(first.record);
    // Input book untouched.
    expect(initial[DEFAULT_TRACK_ID]).toEqual(EMPTY_TRACK_RECORD);

    // A worse run only increments plays.
    const second = mergeRunRecord(
      first.book,
      makeResult({ score: 3000, accuracy: 82, grade: 'B', maxCombo: 20 }),
    );
    expect(second.newBestScore).toBe(false);
    expect(second.newBestGrade).toBe(false);
    expect(second.newBestAccuracy).toBe(false);
    expect(second.newMaxCombo).toBe(false);
    expect(second.record).toEqual({
      bestScore: 5000,
      bestGrade: 'S',
      bestAccuracy: 96.2,
      maxCombo: 42,
      plays: 2,
    });
    expect(first.book[DEFAULT_TRACK_ID]!.plays).toBe(1);

    // Partial improvements update only those fields.
    const third = mergeRunRecord(
      second.book,
      makeResult({ score: 6000, accuracy: 90, grade: 'A', maxCombo: 60 }),
    );
    expect(third.newBestScore).toBe(true);
    expect(third.newBestGrade).toBe(false);
    expect(third.newBestAccuracy).toBe(false);
    expect(third.newMaxCombo).toBe(true);
    expect(third.record).toEqual({
      bestScore: 6000,
      bestGrade: 'S',
      bestAccuracy: 96.2,
      maxCombo: 60,
      plays: 3,
    });

    // Records are tracked per track and unknown tracks are ignored.
    const other = mergeRunRecord(
      third.book,
      makeResult({ trackId: 'neon-pulse', score: 800, accuracy: 70, grade: 'C', maxCombo: 8 }),
    );
    expect(other.record.bestGrade).toBe('C');
    expect(other.newBestGrade).toBe(false);
    expect(other.book['neon-pulse']!.plays).toBe(1);
    expect(other.book[DEFAULT_TRACK_ID]!.plays).toBe(3);

    const ghost = mergeRunRecord(other.book, makeResult({ trackId: 'ghost', score: 9999 }));
    expect(ghost.newBestScore).toBe(false);
    expect(ghost.book).toEqual(other.book);

    // Corrupt stored books are cleaned before merging.
    const repaired = mergeRunRecord('garbage', makeResult());
    expect(repaired.newBestScore).toBe(true);
    expect(Object.keys(repaired.book).sort()).toEqual(TRACK_SPECS.map((spec) => spec.id).sort());
  });

  it('sanitizes stored settings and falls back to defaults', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings('dark')).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({})).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ trackId: 'ghost', speed: 99, offsetMs: 'late' })).toEqual(
      DEFAULT_SETTINGS,
    );
    expect(sanitizeSettings({ trackId: 'lava-sprint', speed: 1.25, offsetMs: 35 })).toEqual({
      trackId: 'lava-sprint',
      speed: 1.25,
      offsetMs: 40,
    });
    expect(sanitizeSettings({ trackId: 'neon-pulse', speed: 0.3, offsetMs: -999 })).toEqual({
      trackId: 'neon-pulse',
      speed: 1,
      offsetMs: -120,
    });
    expect(sanitizeSettings({ trackId: 'neon-pulse', speed: 0.8, offsetMs: 10 })).toEqual({
      trackId: 'neon-pulse',
      speed: 0.8,
      offsetMs: 10,
    });
    expect(
      sanitizeSettings({ trackId: 'supernova-storm', speed: 'fast', offsetMs: Number.NaN }),
    ).toEqual({
      trackId: 'supernova-storm',
      speed: 1,
      offsetMs: 0,
    });
  });
});
