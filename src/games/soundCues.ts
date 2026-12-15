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

export type MinesweeperOutcomeStatus = 'ready' | 'playing' | 'won' | 'lost';

/**
 * One reveal/chord action produces at most one flood-expansion click;
 * hitting a mine plays the impact then the failure sting, winning plays the win fanfare.
 */
export function minesweeperRevealCues(
  outcome: { status: MinesweeperOutcomeStatus } | null,
): SoundCueId[] {
  if (!outcome) return [];
  if (outcome.status === 'lost') return ['hit', 'lose'];
  if (outcome.status === 'won') return ['win'];
  return ['click'];
}

export function minesweeperFlagCue(changed: boolean): SoundCueId | null {
  return changed ? 'tick' : null;
}

export interface TetrisOutcome {
  linesCleared: number;
  leveledUp: boolean;
  gameOver: boolean;
}

/**
 * Maps one engine step's outcome to cues: 1–3 line clears are a `clear`, a 4-line Tetris
 * gets the more prominent `match`, leveling up adds `wave`, and game over plays `lose`.
 */
export function tetrisOutcomeCues(outcome: TetrisOutcome): SoundCueId[] {
  const cues: SoundCueId[] = [];
  if (outcome.linesCleared >= 4) cues.push('match');
  else if (outcome.linesCleared > 0) cues.push('clear');
  if (outcome.gameOver) cues.push('lose');
  else if (outcome.leveledUp) cues.push('wave');
  return cues;
}

export interface BrickBreakerFrameOutcome {
  paddleHit: boolean;
  hits: readonly { destroyed: boolean }[];
  lostBall: boolean;
  levelCleared: boolean;
  won: boolean;
  gameOver: boolean;
}

/**
 * Picks at most one kind of feedback per physics frame so a paddle bounce, brick hit and
 * score never stack into a noisy chord. Losing the final life still plays `hit` + `lose`.
 */
export function brickBreakerFrameCues(result: BrickBreakerFrameOutcome): SoundCueId[] {
  if (result.won) return ['win'];
  if (result.gameOver) return ['hit', 'lose'];
  if (result.lostBall) return ['hit'];
  if (result.levelCleared) return ['clear'];
  if (result.hits.length > 0) {
    return [result.hits.some((hit) => hit.destroyed) ? 'score' : 'hit'];
  }
  if (result.paddleHit) return ['bounce'];
  return [];
}

/** Successful stone placements tick; match-ending moves play win/lose (draw is neutral). */
export function gomokuPlaceCue<T extends string | number>(
  outcome: { status: 'playing' | 'won' | 'draw'; winner: T | null },
  mode: 'ai' | 'pvp',
  humanColor: T,
): SoundCueId {
  if (outcome.status === 'playing') return 'tick';
  if (outcome.status === 'draw') return 'click';
  if (mode === 'pvp') return 'win';
  return outcome.winner === humanColor ? 'win' : 'lose';
}

export type SudokuDigitOutcome = 'ignored' | 'note' | 'value' | 'won';

/** Ignored inputs stay silent; conflicting values sound an error instead of a tick. */
export function sudokuDigitCue(outcome: SudokuDigitOutcome, conflict = false): SoundCueId | null {
  switch (outcome) {
    case 'ignored':
      return null;
    case 'won':
      return 'win';
    case 'note':
      return 'tick';
    case 'value':
      return conflict ? 'error' : 'tick';
  }
}

export interface TableTennisCueEvent {
  type: string;
  score?: { player: number; ai: number };
  winner?: 'player' | 'ai';
}

/**
 * Maps engine events from one update to cues. The match-winning point skips the `score`
 * cue so only the win/lose sting plays for the final rally.
 */
export function tableTennisEventCues(
  events: readonly TableTennisCueEvent[],
  winningScore: number,
): SoundCueId[] {
  const cues: SoundCueId[] = [];
  for (const event of events) {
    if (event.type === 'paddle-hit') {
      cues.push('bounce');
    } else if (event.type === 'serve-launch') {
      cues.push('tick');
    } else if (event.type === 'score') {
      const finalPoint = event.score
        ? event.score.player >= winningScore || event.score.ai >= winningScore
        : false;
      if (!finalPoint) cues.push('score');
    } else if (event.type === 'game-over') {
      cues.push(event.winner === 'player' ? 'win' : 'lose');
    }
  }
  return cues;
}

export interface LinkMatchOutcome {
  kind: 'first' | 'deselect' | 'invalid' | 'match' | 'noop';
  won?: boolean;
}

/** First pick selects, deselect clicks, invalid pairs error, matches chime (win on last pair). */
export function linkMatchSelectCue(outcome: LinkMatchOutcome): SoundCueId | null {
  switch (outcome.kind) {
    case 'first':
      return 'select';
    case 'deselect':
      return 'click';
    case 'invalid':
      return 'error';
    case 'match':
      return outcome.won ? 'win' : 'match';
    case 'noop':
      return null;
  }
}

export type SokobanMoveOutcomeLike =
  | { kind: 'move' }
  | { kind: 'push'; placed: boolean; won: boolean }
  | { kind: 'blocked'; reason: 'wall' | 'box' }
  | { kind: 'ignored' };

/**
 * Walking is a soft `move`, pushing a crate a `hit`, completing the board `win` and a
 * blocked attempt an `error`; ignored inputs (e.g. after winning) stay silent.
 */
export function sokobanMoveCue(outcome: SokobanMoveOutcomeLike): SoundCueId | null {
  switch (outcome.kind) {
    case 'move':
      return 'move';
    case 'push':
      return outcome.won ? 'win' : 'hit';
    case 'blocked':
      return 'error';
    case 'ignored':
      return null;
  }
}

export type SokobanControlAction = 'undo' | 'reset' | 'level-select' | 'switch-level' | 'next';

/** Undo, reset and level switching share the restrained click cue. */
export function sokobanControlCue(action: SokobanControlAction): SoundCueId {
  switch (action) {
    case 'undo':
    case 'reset':
    case 'level-select':
    case 'switch-level':
    case 'next':
      return 'click';
  }
}

export type WhackHitKind = 'normal' | 'golden';

/**
 * Normal hits use the soft `hit` cue and only switch to `score` when the combo
 * multiplier tier rises, so rapid tapping stays restrained. Golden moles always sparkle.
 */
export function whackHitCue(kind: WhackHitKind, multiplierUp: boolean): SoundCueId {
  if (kind === 'golden') return 'powerup';
  return multiplierUp ? 'score' : 'hit';
}

/** Hitting a bomb is an unmistakable error buzz; escaping moles stay silent. */
export function whackBombCue(): SoundCueId {
  return 'error';
}

export type WhackRoundPhase = 'start' | 'tick' | 'go';

/** Round flow: start button selects, 3-2-1 ticks, and the go signal ticks forward. */
export function whackRoundCue(phase: WhackRoundPhase): SoundCueId {
  switch (phase) {
    case 'start':
      return 'select';
    case 'tick':
    case 'go':
      return 'tick';
  }
}

/** A positive score earns the win fanfare; a scoreless round closes with the lose sting. */
export function whackResultCue(score: number): SoundCueId {
  return score > 0 ? 'win' : 'lose';
}

export type WhackControlAction = 'restart' | 'difficulty';

export function whackControlCue(action: WhackControlAction): SoundCueId {
  switch (action) {
    case 'restart':
    case 'difficulty':
      return 'click';
  }
}

export interface ConnectFourDropOutcome {
  status: 'playing' | 'won' | 'draw';
  winner: 1 | 2 | null;
}

/**
 * A legal drop is a soft `move`; filling the board is a neutral `click`; a four-in-a-row
 * ends with `win`/`lose` from the human's point of view (local two-player always celebrates).
 * A null outcome means the chosen column was full — an unmistakable `error`.
 */
export function connectFourDropCue(
  outcome: ConnectFourDropOutcome | null,
  mode: 'ai' | 'pvp',
  humanColor: 1 | 2,
): SoundCueId {
  if (outcome === null) return 'error';
  if (outcome.status === 'playing') return 'move';
  if (outcome.status === 'draw') return 'click';
  if (mode === 'pvp') return 'win';
  return outcome.winner === humanColor ? 'win' : 'lose';
}

export type ConnectFourControlAction = 'undo' | 'restart' | 'mode' | 'difficulty' | 'side';

/** Undo, restart and settings switches share the restrained click cue. */
export function connectFourControlCue(action: ConnectFourControlAction): SoundCueId {
  switch (action) {
    case 'undo':
    case 'restart':
    case 'mode':
    case 'difficulty':
    case 'side':
      return 'click';
  }
}

export interface NeonDodgeCueEvent {
  type: string;
  kind?: 'energy' | 'shield';
  reason?: 'pickup' | 'energy';
  stage?: number;
  gameOver?: boolean;
}

/**
 * Neon Dodge feedback, at most a few cues per frame: waves announce with `wave`,
 * damage plays `hit` (plus `lose` on the final life), energy orbs score, shields
 * shimmer, and a shield absorbing a hazard bounces. Grazes stay silent.
 */
export function neonDodgeEventCues(events: readonly NeonDodgeCueEvent[]): SoundCueId[] {
  const cues: SoundCueId[] = [];
  for (const event of events) {
    switch (event.type) {
      case 'stage-up':
        cues.push('wave');
        break;
      case 'hit':
        cues.push('hit');
        if (event.gameOver) cues.push('lose');
        break;
      case 'pickup':
        cues.push(event.kind === 'shield' ? 'powerup' : 'score');
        break;
      case 'shield-start':
        if (event.reason === 'energy') cues.push('powerup');
        break;
      case 'shield-absorb':
        cues.push('bounce');
        break;
      case 'game-over':
        if (!cues.includes('lose')) cues.push('lose');
        break;
      default:
        break;
    }
  }
  return cues;
}

export type NeonDodgeControlAction = 'start' | 'restart';

/** Starting a run and restarting both use the restrained select cue. */
export function neonDodgeControlCue(action: NeonDodgeControlAction): SoundCueId {
  switch (action) {
    case 'start':
    case 'restart':
      return 'select';
  }
}

export type KlondikeCueEvent =
  | { type: 'select' }
  | { type: 'deselect' }
  | { type: 'draw' }
  | { type: 'recycle' }
  | { type: 'move'; flipped: boolean }
  | { type: 'foundation'; won: boolean; completedSuit: boolean }
  | { type: 'invalid' }
  | { type: 'undo' }
  | { type: 'new-game' }
  | { type: 'auto-collect' }
  | { type: 'win' };

/**
 * Klondike stays restrained: drawing and revealing cards flip, selecting is soft, moving
 * a run is a light slide. Sending to a foundation scores (a completed suit matches) and the
 * final card wins. Invalid targets buzz, undo and new deals click, auto-collect ticks.
 */
export function klondikeEventCues(event: KlondikeCueEvent): SoundCueId[] {
  switch (event.type) {
    case 'select':
      return ['select'];
    case 'deselect':
    case 'undo':
    case 'new-game':
      return ['click'];
    case 'draw':
    case 'recycle':
      return ['flip'];
    case 'move':
      return [event.flipped ? 'flip' : 'move'];
    case 'foundation':
      if (event.won) return ['win'];
      return [event.completedSuit ? 'match' : 'score'];
    case 'invalid':
      return ['error'];
    case 'auto-collect':
      return ['tick'];
    case 'win':
      return ['win'];
  }
}

export interface NonogramActionCue {
  kind: 'fill' | 'clear' | 'mark' | 'unmark' | 'hint';
  /** A fill that landed on a blank pixel; only played when error checking is on. */
  mistake?: boolean;
  /** Number of rows/columns that just became complete. */
  completedLines?: number;
  won?: boolean;
}

/**
 * Nonogram feedback stays soft: fills tick, erasing clicks, X marks slide, hints shimmer.
 * A wrong fill buzzes instead of ticking, completed lines add one score chime, and the
 * final pixel plays the win fanfare.
 */
export function nonogramActionCues(action: NonogramActionCue): SoundCueId[] {
  if (action.won) return ['win'];
  if (action.mistake) return ['error'];
  const cues: SoundCueId[] = [];
  switch (action.kind) {
    case 'fill':
      cues.push('tick');
      break;
    case 'clear':
    case 'unmark':
      cues.push('click');
      break;
    case 'mark':
      cues.push('move');
      break;
    case 'hint':
      cues.push('powerup');
      break;
  }
  if ((action.completedLines ?? 0) > 0 && action.kind !== 'hint') cues.push('score');
  return cues;
}

export type NonogramControlAction = 'mode' | 'reset' | 'level' | 'error-toggle' | 'next';

/** Mode/error switches and resets click; changing levels selects. */
export function nonogramControlCue(action: NonogramControlAction): SoundCueId {
  switch (action) {
    case 'level':
    case 'next':
      return 'select';
    case 'mode':
    case 'reset':
    case 'error-toggle':
      return 'click';
  }
}

export type TowerDefenseTowerKind = 'pulse' | 'mortar' | 'frost';

export interface TowerDefenseCueEvent {
  type:
    | 'build'
    | 'upgrade'
    | 'sell'
    | 'denied'
    | 'select'
    | 'speed'
    | 'wave'
    | 'wave-cleared'
    | 'victory'
    | 'shot'
    | 'impact'
    | 'kill'
    | 'leak';
  tower?: TowerDefenseTowerKind;
  /** A leak that emptied the last life closes the run with the lose sting. */
  fatal?: boolean;
}

/**
 * Tower defense stays restrained: building and upgrading select, selling and speed click,
 * shots fire, mortar impacts bounce while other hits thud, kills score, waves announce,
 * leaks buzz (the fatal leak loses), cleared waves chime and the final result is loud.
 */
export function towerDefenseEventCues(event: TowerDefenseCueEvent): SoundCueId[] {
  switch (event.type) {
    case 'build':
    case 'upgrade':
    case 'select':
      return ['select'];
    case 'sell':
    case 'speed':
      return ['click'];
    case 'denied':
      return ['error'];
    case 'wave':
      return ['wave'];
    case 'wave-cleared':
      return ['clear'];
    case 'victory':
      return ['win'];
    case 'shot':
      return ['shoot'];
    case 'impact':
      return [event.tower === 'mortar' ? 'bounce' : 'hit'];
    case 'kill':
      return ['score'];
    case 'leak':
      return [event.fatal ? 'lose' : 'error'];
  }
}

export interface EndlessRunnerCueEvent {
  type: 'jump' | 'slide' | 'land' | 'coin' | 'stage-up' | 'hit' | 'game-over';
  /** Second jump in the air; kept as a lighter tick than the first jump. */
  double?: boolean;
}

/**
 * Endless runner feedback stays restrained: a jump selects, the double jump ticks,
 * sliding swishes, coins chime at most once per frame (a coin line is one sound),
 * a new speed stage announces, and a collision thuds into the lose sting.
 */
export function endlessRunnerEventCues(events: readonly EndlessRunnerCueEvent[]): SoundCueId[] {
  const cues: SoundCueId[] = [];
  let scored = false;
  for (const event of events) {
    switch (event.type) {
      case 'jump':
        cues.push(event.double ? 'tick' : 'select');
        break;
      case 'slide':
        cues.push('move');
        break;
      case 'coin':
        if (!scored) {
          cues.push('score');
          scored = true;
        }
        break;
      case 'stage-up':
        cues.push('wave');
        break;
      case 'hit':
        cues.push('hit');
        break;
      case 'game-over':
        cues.push('lose');
        break;
      case 'land':
        break;
    }
  }
  return cues;
}

export type EndlessRunnerControlAction = 'start' | 'restart';

/** Starting a run and restarting both use the restrained select cue. */
export function endlessRunnerControlCue(action: EndlessRunnerControlAction): SoundCueId {
  switch (action) {
    case 'start':
    case 'restart':
      return 'select';
  }
}
