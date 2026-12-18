import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import {
  CATEGORY_IDS,
  DIE_COUNT,
  LOWER_CATEGORY_IDS,
  MAX_ROLLS,
  MAX_TURNS,
  RATINGS,
  UPPER_BONUS,
  UPPER_BONUS_THRESHOLD,
  UPPER_CATEGORY_IDS,
  canRoll,
  canSelectCategory,
  canToggleHold,
  createGame,
  filledCount,
  getCategory,
  getTotals,
  hasRolled,
  isFiveKindBonusUnlocked,
  previewScorecard,
  ratingForScore,
  rollDice,
  selectCategory,
  toggleHold,
  type CategoryDef,
  type CategoryId,
  type CategoryPreview,
  type DieValue,
  type GameState,
  type RatingDef,
  type RatingId,
  type ScoreTotals,
} from './engine';
import {
  recordCompletedGame,
  sanitizeSettings,
  sanitizeStats,
  type DiceRoyaleSettings,
  type DiceRoyaleStats,
} from './persistence';
import './styles.css';

const store = storage.game('dice-royale');
const STATS_KEY = 'stats';
const SETTINGS_KEY = 'settings';

const ROLL_ANIM_MS = 420;
const ROLL_FACE_INTERVAL_MS = 65;
const ALL_UNROLLED: readonly boolean[] = [false, false, false, false, false];
const CONFETTI_COLORS = ['#f5c451', '#a78bfa', '#fb7185', '#34d399', '#38bdf8', '#f97316'];

const PIP_LAYOUT: Readonly<Record<DieValue, readonly (readonly [number, number])[]>> = {
  1: [[30, 30]],
  2: [
    [19, 19],
    [41, 41],
  ],
  3: [
    [19, 19],
    [30, 30],
    [41, 41],
  ],
  4: [
    [19, 19],
    [41, 19],
    [19, 41],
    [41, 41],
  ],
  5: [
    [19, 19],
    [41, 19],
    [30, 30],
    [19, 41],
    [41, 41],
  ],
  6: [
    [19, 17],
    [41, 17],
    [19, 30],
    [41, 30],
    [19, 43],
    [41, 43],
  ],
};

type NoticeTone = 'info' | 'good' | 'warn';

interface Notice {
  text: string;
  tone: NoticeTone;
}

interface FinishedResult {
  score: number;
  rating: RatingDef;
  isNewRecord: boolean;
  totals: ScoreTotals;
}

function loadStats(): DiceRoyaleStats {
  return sanitizeStats(store.get<unknown>(STATS_KEY, null));
}

function loadSettings(): DiceRoyaleSettings {
  return sanitizeSettings(store.get<unknown>(SETTINGS_KEY, null));
}

function ratingLabel(id: RatingId | null): string {
  if (!id) return '—';
  return RATINGS.find((rating) => rating.id === id)?.label ?? '—';
}

function randomFace(): DieValue {
  return ((Math.floor(Math.random() * 6) % 6) + 1) as DieValue;
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handleChange = () => setReduced(media.matches);
    media.addEventListener('change', handleChange);
    return () => media.removeEventListener('change', handleChange);
  }, []);
  return reduced;
}

/* ------------------------------------------------------------------ */
/* Inline SVG icons                                                    */
/* ------------------------------------------------------------------ */

function CrownIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M3.5 8.5 7.6 12 12 5l4.4 7 4.1-3.5-1.7 9.5H5.2L3.5 8.5Z"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="4.2" r="1.4" fill="currentColor" />
      <circle cx="3.6" cy="7.6" r="1.2" fill="currentColor" />
      <circle cx="20.4" cy="7.6" r="1.2" fill="currentColor" />
    </svg>
  );
}

function LockIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="5" y="10.5" width="14" height="10" rx="2.6" fill="currentColor" />
      <path
        d="M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function DiceIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" rx="4.5" fill="currentColor" opacity="0.16" />
      <rect x="3" y="3" width="18" height="18" rx="4.5" stroke="currentColor" strokeWidth="1.7" />
      <circle cx="8.2" cy="8.2" r="1.5" fill="currentColor" />
      <circle cx="15.8" cy="15.8" r="1.5" fill="currentColor" />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" />
    </svg>
  );
}

function RefreshIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M19.8 4.5v4.2h-4.2"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function BookIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M4.5 5.5c2.8-.7 5.2-.4 7.5 1 2.3-1.4 4.7-1.7 7.5-1v12.6c-2.8-.7-5.2-.4-7.5 1-2.3-1.4-4.7-1.7-7.5-1V5.5Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <path d="M12 6.5v12.6" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

function CloseIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M6 6l12 12M18 6 6 18"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function Confetti() {
  return (
    <div className="dr-confetti" aria-hidden="true">
      {Array.from({ length: 24 }, (_, index) => (
        <span
          key={index}
          className="dr-confetti-piece"
          style={
            {
              left: `${(index * 37 + 5) % 100}%`,
              animationDelay: `${(index % 8) * 85}ms`,
              animationDuration: `${950 + (index % 5) * 150}ms`,
              background: CONFETTI_COLORS[index % CONFETTI_COLORS.length],
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Dice & scorecard rows                                               */
/* ------------------------------------------------------------------ */

interface DieProps {
  index: number;
  value: DieValue | null;
  held: boolean;
  rolling: boolean;
  disabled: boolean;
  onToggle: (index: number) => void;
}

function Die({ index, value, held, rolling, disabled, onToggle }: DieProps) {
  const className = [
    'dr-die',
    held ? 'is-held' : '',
    rolling ? 'is-rolling' : '',
    value === null ? 'is-empty' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const label =
    value === null
      ? `第 ${index + 1} 颗骰子，尚未摇骰`
      : `第 ${index + 1} 颗骰子，点数 ${value}${held ? '，已锁定' : '，未锁定'}`;
  return (
    <button
      type="button"
      className={className}
      aria-label={label}
      aria-pressed={value === null ? undefined : held}
      disabled={disabled}
      data-die-index={index}
      data-value={value ?? ''}
      onClick={() => onToggle(index)}
    >
      <span className="dr-die-face" aria-hidden="true">
        {value === null ? (
          <span className="dr-die-empty">?</span>
        ) : (
          <svg className="dr-die-svg" viewBox="0 0 60 60">
            {PIP_LAYOUT[value].map(([cx, cy], pipIndex) => (
              <circle key={pipIndex} cx={cx} cy={cy} r="5.5" className="dr-pip" />
            ))}
          </svg>
        )}
      </span>
      <span className="dr-die-key" aria-hidden="true">
        {index + 1}
      </span>
      {held && (
        <span className="dr-die-lock" aria-hidden="true">
          <LockIcon className="dr-die-lock-icon" />锁
        </span>
      )}
    </button>
  );
}

interface ScoreRowProps {
  category: CategoryDef;
  recorded: number | null;
  preview: CategoryPreview | null;
  selectable: boolean;
  best: boolean;
  fresh: boolean;
  onSelect: (id: CategoryId) => void;
  registerRef: (id: CategoryId, element: HTMLButtonElement | null) => void;
}

function ScoreRow({
  category,
  recorded,
  preview,
  selectable,
  best,
  fresh,
  onSelect,
  registerRef,
}: ScoreRowProps) {
  const used = recorded !== null;
  const className = [
    'dr-row',
    used ? 'is-used' : '',
    selectable ? 'is-selectable' : '',
    best ? 'is-best' : '',
    fresh ? 'is-fresh' : '',
    preview && preview.total === 0 && selectable ? 'is-zero' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const ariaLabel = used
    ? `${category.label}，已得 ${recorded} 分`
    : selectable && preview
      ? `${category.label}，若选择可得 ${preview.total} 分${preview.bonus > 0 ? `（含五同奖励 ${preview.bonus} 分）` : ''}`
      : `${category.label}，尚未记分`;
  return (
    <button
      type="button"
      ref={(element) => registerRef(category.id, element)}
      className={className}
      disabled={!selectable}
      onClick={() => onSelect(category.id)}
      aria-label={ariaLabel}
      data-category={category.id}
      data-recorded={used ? recorded : ''}
      data-preview={selectable && preview ? preview.total : ''}
    >
      <span className="dr-row-label">
        {best && (
          <span className="dr-row-crown" aria-hidden="true">
            <CrownIcon />
          </span>
        )}
        <span className="dr-row-name">{category.label}</span>
        <span className="dr-row-hint">{category.hint}</span>
      </span>
      <span className="dr-row-value">
        {used ? (
          <span className="dr-row-recorded">
            {recorded}
            <small>分</small>
          </span>
        ) : selectable && preview ? (
          <>
            {preview.bonus > 0 && <span className="dr-row-bonus">+{preview.bonus}</span>}
            <span className="dr-row-preview">{preview.total}</span>
          </>
        ) : (
          <span className="dr-row-dash">—</span>
        )}
      </span>
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Main component                                                      */
/* ------------------------------------------------------------------ */

export function DiceRoyaleApp() {
  const [game, setGame] = useState<GameState>(() => createGame());
  const gameRef = useRef(game);
  const [stats, setStats] = useState<DiceRoyaleStats>(loadStats);
  const statsRef = useRef(stats);
  const [settings, setSettings] = useState<DiceRoyaleSettings>(loadSettings);
  const settingsRef = useRef(settings);

  const [rolling, setRolling] = useState(false);
  const rollingRef = useRef(false);
  const [rollMask, setRollMask] = useState<readonly boolean[]>(ALL_UNROLLED);
  const [rollFaces, setRollFaces] = useState<readonly DieValue[]>([1, 1, 1, 1, 1]);
  const rollIntervalRef = useRef<number | null>(null);
  const rollTimeoutRef = useRef<number | null>(null);

  const [freshCategory, setFreshCategory] = useState<CategoryId | null>(null);
  const [notice, setNotice] = useState<Notice>({
    text: '点击「摇骰」掷出 5 颗骰子，开始第 1 轮。',
    tone: 'info',
  });
  const [rulesOpen, setRulesOpen] = useState(false);
  const [confirmNewOpen, setConfirmNewOpen] = useState(false);
  const [result, setResult] = useState<FinishedResult | null>(null);
  const [resultOpen, setResultOpen] = useState(false);

  const timersRef = useRef<Set<number>>(new Set());
  const buttonRefs = useRef<Partial<Record<CategoryId, HTMLButtonElement | null>>>({});
  const prefersReducedMotion = usePrefersReducedMotion();
  const reducedMotionRef = useRef(prefersReducedMotion);

  useEffect(() => {
    reducedMotionRef.current = prefersReducedMotion;
  }, [prefersReducedMotion]);

  const schedule = useCallback((callback: () => void, delay: number) => {
    const timer = window.setTimeout(() => {
      timersRef.current.delete(timer);
      callback();
    }, delay);
    timersRef.current.add(timer);
  }, []);

  const clearScheduled = useCallback(() => {
    for (const timer of timersRef.current) window.clearTimeout(timer);
    timersRef.current.clear();
  }, []);

  const cancelRollAnimation = useCallback(() => {
    if (rollIntervalRef.current !== null) {
      window.clearInterval(rollIntervalRef.current);
      rollIntervalRef.current = null;
    }
    if (rollTimeoutRef.current !== null) {
      window.clearTimeout(rollTimeoutRef.current);
      rollTimeoutRef.current = null;
    }
    rollingRef.current = false;
    setRolling(false);
    setRollMask(ALL_UNROLLED);
  }, []);

  // Release every timer and interval when the game unmounts (game switch / exit).
  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers) window.clearTimeout(timer);
      timers.clear();
      if (rollIntervalRef.current !== null) {
        window.clearInterval(rollIntervalRef.current);
        rollIntervalRef.current = null;
      }
      if (rollTimeoutRef.current !== null) {
        window.clearTimeout(rollTimeoutRef.current);
        rollTimeoutRef.current = null;
      }
    };
  }, []);

  const totals = useMemo(() => getTotals(game), [game]);
  const previews = useMemo(() => previewScorecard(game), [game]);
  const hasRolledNow = hasRolled(game);
  const selectable = !rolling && game.phase === 'playing' && hasRolledNow;
  const canRollNow = !rolling && canRoll(game);

  const bestTotal = useMemo(() => {
    if (!selectable || !settings.suggestBest) return 0;
    let best = 0;
    for (const id of CATEGORY_IDS) {
      if (game.scorecard[id] === null) best = Math.max(best, previews[id].total);
    }
    return best;
  }, [game.scorecard, previews, selectable, settings.suggestBest]);

  const performRoll = useCallback(() => {
    if (rollingRef.current) return;
    const current = gameRef.current;
    if (!canRoll(current)) {
      sound.play('error');
      setNotice({
        text:
          current.phase === 'finished'
            ? '本局已结束，点「再来一局」重新挑战。'
            : '本回合 3 次摇骰机会已用完，请选择一个计分格。',
        tone: 'warn',
      });
      return;
    }
    const firstRoll = current.rollsLeft === MAX_ROLLS;
    const next = rollDice(current, Math.random);
    const finalFaces = next.dice;
    const rolledMask = next.dice.map((_, index) => firstRoll || current.held[index] !== true);
    gameRef.current = next;
    setGame(next);
    setFreshCategory(null);
    setResultOpen(false);
    sound.play('bounce');

    const rollNumber = MAX_ROLLS - next.rollsLeft;
    const heldCount = next.held.filter(Boolean).length;
    if (next.rollsLeft === 0) {
      setNotice({
        text: `第 ${rollNumber} 次摇骰完成 · 请选择一个计分格记分。`,
        tone: 'info',
      });
    } else if (firstRoll) {
      setNotice({
        text: '点击骰子可锁定想保留的点数，再点「重摇」换掉未锁定的骰子。',
        tone: 'info',
      });
    } else if (heldCount > 0) {
      setNotice({
        text: `保留 ${heldCount} 颗已锁定骰子 · 还可重摇 ${next.rollsLeft} 次。`,
        tone: 'info',
      });
    } else {
      setNotice({
        text: `已重摇全部骰子 · 还可重摇 ${next.rollsLeft} 次。`,
        tone: 'info',
      });
    }

    if (reducedMotionRef.current) {
      setRollFaces(finalFaces);
      return;
    }

    rollingRef.current = true;
    setRolling(true);
    setRollMask(rolledMask);
    setRollFaces(finalFaces.map((face, index) => (rolledMask[index] ? randomFace() : face)));
    if (rollIntervalRef.current !== null) window.clearInterval(rollIntervalRef.current);
    rollIntervalRef.current = window.setInterval(() => {
      setRollFaces((previous) =>
        previous.map((face, index) => (rolledMask[index] ? randomFace() : face)),
      );
    }, ROLL_FACE_INTERVAL_MS);
    if (rollTimeoutRef.current !== null) window.clearTimeout(rollTimeoutRef.current);
    rollTimeoutRef.current = window.setTimeout(() => {
      if (rollIntervalRef.current !== null) {
        window.clearInterval(rollIntervalRef.current);
        rollIntervalRef.current = null;
      }
      rollTimeoutRef.current = null;
      rollingRef.current = false;
      setRolling(false);
      setRollMask(ALL_UNROLLED);
      setRollFaces(finalFaces);
    }, ROLL_ANIM_MS);
  }, []);

  const toggleDie = useCallback((index: number) => {
    if (rollingRef.current) return;
    const current = gameRef.current;
    if (current.phase !== 'playing') return;
    if (!hasRolled(current)) {
      sound.play('error');
      setNotice({ text: '先摇骰，再锁定想保留的骰子。', tone: 'warn' });
      return;
    }
    if (!canToggleHold(current, index)) {
      if (current.rollsLeft === 0) {
        sound.play('error');
        setNotice({ text: '本回合已摇完 3 次，请直接选择计分格。', tone: 'warn' });
      }
      return;
    }
    const next = toggleHold(current, index);
    gameRef.current = next;
    setGame(next);
    const isHeld = next.held[index] === true;
    const heldCount = next.held.filter(Boolean).length;
    sound.play(isHeld ? 'move' : 'click');
    setNotice({
      text: isHeld
        ? `已锁定第 ${index + 1} 颗骰子（共 ${heldCount} 颗），重摇时保留。`
        : heldCount > 0
          ? `已解锁第 ${index + 1} 颗骰子（仍锁定 ${heldCount} 颗）。`
          : '已解锁全部骰子。',
      tone: 'info',
    });
  }, []);

  const chooseCategory = useCallback(
    (category: CategoryId) => {
      if (rollingRef.current) return;
      const current = gameRef.current;
      if (current.phase !== 'playing') return;
      if (!hasRolled(current)) {
        sound.play('error');
        setNotice({ text: '请先摇骰，再选择计分格。', tone: 'warn' });
        return;
      }
      const outcome = selectCategory(current, category);
      if (!outcome) {
        sound.play('error');
        setNotice({ text: '这个计分格已经用过，请换一个未使用的格子。', tone: 'warn' });
        return;
      }
      gameRef.current = outcome.state;
      setGame(outcome.state);
      setFreshCategory(category);
      const def = getCategory(category);
      const parts = [`${def.label} +${outcome.base} 分`];
      if (outcome.bonus > 0) parts.push(`五同奖励 +${outcome.bonus}`);
      if (outcome.upperBonusUnlocked) parts.push(`上区奖励 +${UPPER_BONUS} 已达成`);

      if (outcome.finished) {
        const rating = ratingForScore(outcome.totals.grandTotal);
        const previousStats = statsRef.current;
        const isNewRecord = outcome.totals.grandTotal > previousStats.highScore;
        const nextStats = recordCompletedGame(previousStats, outcome.totals.grandTotal, rating.id);
        statsRef.current = nextStats;
        setStats(nextStats);
        store.set(STATS_KEY, nextStats);
        setResult({
          score: outcome.totals.grandTotal,
          rating,
          isNewRecord,
          totals: outcome.totals,
        });
        setResultOpen(true);
        sound.play(outcome.base > 0 || outcome.bonus > 0 ? 'score' : 'tick');
        schedule(
          () => sound.play(rating.id === 'king' || rating.id === 'master' ? 'win' : 'clear'),
          280,
        );
        setNotice({
          text: `第 13 轮结束 · 总分 ${outcome.totals.grandTotal} 分 · 评级：${rating.label}`,
          tone: 'good',
        });
        return;
      }

      sound.play(outcome.base > 0 ? 'score' : 'tick');
      if (outcome.bonus > 0 || outcome.upperBonusUnlocked) {
        schedule(() => sound.play('powerup'), 150);
      }
      setNotice({
        text: `${parts.join(' · ')} · 进入第 ${outcome.state.turn} 轮。`,
        tone: outcome.base > 0 || outcome.bonus > 0 ? 'good' : 'info',
      });
    },
    [schedule],
  );

  const startNewGame = useCallback(() => {
    cancelRollAnimation();
    clearScheduled();
    const next = createGame();
    gameRef.current = next;
    setGame(next);
    setFreshCategory(null);
    setResult(null);
    setResultOpen(false);
    setConfirmNewOpen(false);
    setRollFaces([1, 1, 1, 1, 1]);
    setNotice({ text: '新的一局开始 · 点击「摇骰」掷出 5 颗骰子。', tone: 'info' });
    sound.play('click');
  }, [cancelRollAnimation, clearScheduled]);

  const requestNewGame = useCallback(() => {
    const current = gameRef.current;
    if (current.phase === 'playing' && filledCount(current.scorecard) > 0) {
      sound.play('click');
      setConfirmNewOpen(true);
      return;
    }
    startNewGame();
  }, [startNewGame]);

  const toggleRules = useCallback(() => {
    sound.play('click');
    setRulesOpen((open) => !open);
  }, []);

  const toggleSuggestBest = useCallback(() => {
    const next = { ...settingsRef.current, suggestBest: !settingsRef.current.suggestBest };
    settingsRef.current = next;
    setSettings(next);
    store.set(SETTINGS_KEY, next);
    sound.play('click');
  }, []);

  // Keyboard shortcuts: 1–5 lock dice, Space/R roll, arrows move between score cells, H rules.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase() ?? '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }
      const key = event.key;
      if (key === 'Escape') {
        if (rulesOpen) {
          setRulesOpen(false);
          sound.play('click');
          event.preventDefault();
        } else if (confirmNewOpen) {
          setConfirmNewOpen(false);
          sound.play('click');
          event.preventDefault();
        } else if (resultOpen) {
          setResultOpen(false);
          sound.play('click');
          event.preventDefault();
        }
        return;
      }
      if (rulesOpen || confirmNewOpen || resultOpen) return;

      if (key >= '1' && key <= '5') {
        event.preventDefault();
        toggleDie(Number(key) - 1);
        return;
      }
      if (key === 'r' || key === 'R') {
        event.preventDefault();
        performRoll();
        return;
      }
      if (key === 'h' || key === 'H' || key === '?') {
        event.preventDefault();
        sound.play('click');
        setRulesOpen(true);
        return;
      }
      if (key === ' ' || key === 'Spacebar') {
        event.preventDefault();
        performRoll();
        return;
      }
      if (key.startsWith('Arrow')) {
        const current = gameRef.current;
        if (current.phase !== 'playing' || rollingRef.current || !hasRolled(current)) return;
        const enabled = CATEGORY_IDS.filter((id) => canSelectCategory(current, id));
        if (enabled.length === 0) return;
        const active = document.activeElement as HTMLElement | null;
        let focusedId: CategoryId | null = null;
        for (const id of enabled) {
          if (active === buttonRefs.current[id]) {
            focusedId = id;
            break;
          }
        }
        const forward = key === 'ArrowDown' || key === 'ArrowRight';
        let nextIndex: number;
        if (focusedId === null) {
          nextIndex = forward ? 0 : enabled.length - 1;
        } else {
          const position = enabled.indexOf(focusedId);
          nextIndex = forward
            ? (position + 1) % enabled.length
            : (position - 1 + enabled.length) % enabled.length;
        }
        event.preventDefault();
        sound.play('tick');
        buttonRefs.current[enabled[nextIndex]!]?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [rulesOpen, confirmNewOpen, resultOpen, toggleDie, performRoll]);

  const registerRowRef = useCallback((id: CategoryId, element: HTMLButtonElement | null) => {
    buttonRefs.current[id] = element;
  }, []);

  const renderRow = (category: CategoryDef) => {
    const recorded = game.scorecard[category.id];
    const isUnused = recorded === null;
    const rowSelectable = selectable && isUnused;
    const preview = rowSelectable ? previews[category.id] : null;
    const best =
      rowSelectable &&
      settings.suggestBest &&
      bestTotal > 0 &&
      previews[category.id].total === bestTotal;
    return (
      <ScoreRow
        key={category.id}
        category={category}
        recorded={recorded}
        preview={preview}
        selectable={rowSelectable}
        best={best}
        fresh={freshCategory === category.id}
        onSelect={chooseCategory}
        registerRef={registerRowRef}
      />
    );
  };

  const upperCategories = UPPER_CATEGORY_IDS.map((id) => getCategory(id));
  const lowerCategories = LOWER_CATEGORY_IDS.map((id) => getCategory(id));
  const fiveKindUnlocked = isFiveKindBonusUnlocked(game.scorecard);
  const gameFinished = game.phase === 'finished';
  const diceDisabled = rolling || game.phase !== 'playing' || !hasRolledNow || game.rollsLeft === 0;
  const rollButtonMain =
    game.rollsLeft === 0 ? '请选择计分格' : game.rollsLeft === MAX_ROLLS ? '摇骰' : '重摇';
  const rollButtonSub = game.rollsLeft === 0 ? '3 次机会已用完' : `剩余 ${game.rollsLeft} 次`;
  const showConfetti = result
    ? result.rating.id === 'master' || result.rating.id === 'king'
    : false;

  return (
    <div className="dr-root" data-phase={game.phase} data-rolling={rolling ? 'true' : 'false'}>
      <header className="dr-topbar">
        <div className="dr-brand">
          <span className="dr-logo" aria-hidden="true">
            <CrownIcon className="dr-logo-crown" />
          </span>
          <div className="dr-brand-text">
            <h1 className="dr-title">骰子王</h1>
            <span className="dr-subtitle">DICE ROYALE</span>
          </div>
        </div>
        <div className="dr-records" aria-label="历史战绩">
          <span className="dr-record">
            <span>最高</span>
            <b data-testid="dr-high">{stats.highScore}</b>
          </span>
          <span className="dr-record">
            <span>最佳</span>
            <b data-testid="dr-rating">{ratingLabel(stats.bestRating)}</b>
          </span>
          <span className="dr-record">
            <span>局数</span>
            <b data-testid="dr-games">{stats.gamesPlayed}</b>
          </span>
        </div>
        <div className="dr-actions">
          <button
            type="button"
            className="dr-icon-btn"
            onClick={requestNewGame}
            title="开始新局"
            data-testid="dr-new"
          >
            <RefreshIcon className="dr-icon-btn-icon" />
            <span>新局</span>
          </button>
          <button
            type="button"
            className="dr-icon-btn"
            onClick={toggleRules}
            aria-expanded={rulesOpen}
            aria-controls="dr-rules-panel"
            title="规则说明 (H)"
            data-testid="dr-rules-toggle"
          >
            <BookIcon className="dr-icon-btn-icon" />
            <span>规则</span>
          </button>
        </div>
      </header>

      <div className="dr-body">
        <section className="dr-table" aria-label="骰子桌">
          <div className="dr-table-head">
            <span className="dr-round-badge">
              第 <b data-testid="dr-turn">{gameFinished ? MAX_TURNS : game.turn}</b> / {MAX_TURNS}{' '}
              轮
            </span>
            <span className="dr-rolls" aria-label={`本回合剩余摇骰机会 ${game.rollsLeft} 次`}>
              <span className="dr-roll-dots" aria-hidden="true">
                {[0, 1, 2].map((dot) => (
                  <span
                    key={dot}
                    className={`dr-roll-dot${dot < game.rollsLeft ? ' is-on' : ''}`}
                  />
                ))}
              </span>
              <span className="dr-rolls-text" data-testid="dr-rolls-left">
                剩余 {game.rollsLeft} 次
              </span>
            </span>
          </div>

          <div className="dr-dice-row" role="group" aria-label="五颗骰子">
            {Array.from({ length: DIE_COUNT }, (_, index) => {
              const face = game.dice[index] ?? 1;
              const isRolling = rolling && rollMask[index] === true;
              const shown: DieValue | null = isRolling
                ? (rollFaces[index] ?? face)
                : hasRolledNow || gameFinished
                  ? face
                  : null;
              const held =
                game.held[index] === true && game.rollsLeft > 0 && game.phase === 'playing';
              return (
                <Die
                  key={index}
                  index={index}
                  value={shown}
                  held={held}
                  rolling={isRolling}
                  disabled={diceDisabled}
                  onToggle={toggleDie}
                />
              );
            })}
          </div>

          <p
            className={`dr-notice dr-notice--${notice.tone}`}
            role="status"
            aria-live="polite"
            data-testid="dr-notice"
          >
            {notice.text}
          </p>

          <div className="dr-controls">
            {gameFinished ? (
              <>
                <button
                  type="button"
                  className="dr-btn dr-btn--primary dr-roll-btn"
                  onClick={startNewGame}
                  data-testid="dr-again"
                >
                  <RefreshIcon className="dr-btn-icon" />
                  <span className="dr-roll-main">再来一局</span>
                </button>
                {result && (
                  <button
                    type="button"
                    className="dr-btn"
                    onClick={() => {
                      sound.play('click');
                      setResultOpen(true);
                    }}
                  >
                    查看结算
                  </button>
                )}
              </>
            ) : (
              <button
                type="button"
                className={`dr-btn dr-btn--primary dr-roll-btn${canRollNow ? ' is-ready' : ''}`}
                onClick={performRoll}
                disabled={!canRollNow}
                data-testid="dr-roll"
                aria-label={`${rollButtonMain}，${rollButtonSub}`}
              >
                <DiceIcon className="dr-btn-icon" />
                <span className="dr-roll-main">{rollButtonMain}</span>
                <span className="dr-roll-sub">{rollButtonSub}</span>
              </button>
            )}
          </div>
        </section>

        <section className="dr-board" aria-label="计分表">
          <div className="dr-summary">
            <div className="dr-summary-item dr-summary-total">
              <span className="dr-summary-label">当前总分</span>
              <strong className="dr-summary-value" data-testid="dr-total">
                {totals.grandTotal}
              </strong>
            </div>
            <div className="dr-summary-item dr-summary-upper">
              <div className="dr-summary-line">
                <span className="dr-summary-label">上区奖励</span>
                <b data-testid="dr-upper-bonus">
                  {totals.upperBonusReached
                    ? `已达成 +${totals.upperBonus}`
                    : `${totals.upperSubtotal} / ${UPPER_BONUS_THRESHOLD}`}
                </b>
              </div>
              <div
                className="dr-progress"
                role="progressbar"
                aria-label="上区奖励进度"
                aria-valuemin={0}
                aria-valuemax={UPPER_BONUS_THRESHOLD}
                aria-valuenow={Math.min(totals.upperSubtotal, UPPER_BONUS_THRESHOLD)}
              >
                <span
                  className="dr-progress-fill"
                  style={{ width: `${Math.round(totals.upperBonusProgress * 100)}%` }}
                />
              </div>
            </div>
            <div className="dr-summary-item dr-summary-bonus">
              <span className="dr-summary-label">五同奖励</span>
              <b data-testid="dr-five-bonus">
                {game.bonusFiveKinds > 0
                  ? `×${game.bonusFiveKinds} · +${game.bonusFiveKinds * 100}`
                  : fiveKindUnlocked
                    ? '已开启 +100'
                    : '—'}
              </b>
            </div>
          </div>

          <div className="dr-cols">
            <div className="dr-group dr-group--upper">
              <div className="dr-group-head">
                <span className="dr-group-title">上区</span>
                <small>
                  小计 {totals.upperSubtotal} · {UPPER_BONUS_THRESHOLD} 分奖 +{UPPER_BONUS}
                </small>
              </div>
              <div className="dr-rows">{upperCategories.map(renderRow)}</div>
            </div>
            <div className="dr-group dr-group--lower">
              <div className="dr-group-head">
                <span className="dr-group-title">下区</span>
                <small>
                  小计 {totals.lowerSubtotal}
                  {fiveKindUnlocked ? ' · 五同奖励已开启' : ''}
                </small>
              </div>
              <div className="dr-rows">{lowerCategories.map(renderRow)}</div>
            </div>
          </div>
        </section>
      </div>

      {rulesOpen && (
        <div className="dr-overlay" role="presentation">
          <div
            id="dr-rules-panel"
            className="dr-dialog dr-rules"
            role="dialog"
            aria-modal="true"
            aria-labelledby="dr-rules-title"
          >
            <div className="dr-dialog-head">
              <h2 id="dr-rules-title">规则说明</h2>
              <button
                type="button"
                className="dr-close-btn"
                onClick={() => {
                  sound.play('click');
                  setRulesOpen(false);
                }}
                aria-label="关闭规则说明"
                autoFocus
              >
                <CloseIcon className="dr-close-icon" />
              </button>
            </div>
            <div className="dr-rules-body">
              <section>
                <h3>目标</h3>
                <p>
                  共 13 轮。每轮掷 5 颗六面骰，把结果填入一个尚未使用的计分格；13
                  个格子各用一次，全部填满后按总分评定新手 / 好手 / 高手 / 骰王。
                </p>
              </section>
              <section>
                <h3>每轮流程</h3>
                <ul>
                  <li>
                    点击「摇骰」掷出全部 5 颗骰子；每轮共有 3 次机会（首次摇骰 + 最多 2 次重摇）。
                  </li>
                  <li>点击骰子锁定或解锁，重摇只会替换未锁定的骰子；已锁定的骰子保持点数不变。</li>
                  <li>
                    摇满 3 次后必须选择计分格；任意一次摇骰后也可以提前选择。不满足条件的格子记 0
                    分，但仍会占用该格。
                  </li>
                </ul>
              </section>
              <section>
                <h3>计分格</h3>
                <div className="dr-rules-grid">
                  <div>
                    <h4>上区（只计对应点数）</h4>
                    <ul>
                      <li>一点 ～ 六点：所有该点数骰子之和。</li>
                      <li>
                        上区 6 格合计达到 {UPPER_BONUS_THRESHOLD} 分，额外奖励 +{UPPER_BONUS} 分。
                      </li>
                    </ul>
                  </div>
                  <div>
                    <h4>下区</h4>
                    <ul>
                      <li>三条：至少 3 颗同点，计全部点数之和。</li>
                      <li>四条：至少 4 颗同点，计全部点数之和。</li>
                      <li>葫芦：严格的 3 颗同点 + 2 颗同点，25 分（五同不算葫芦）。</li>
                      <li>小顺：任意 4 颗连续点数（1-4、2-5 或 3-6），30 分。</li>
                      <li>大顺：5 颗连续点数（1-5 或 2-6），40 分。</li>
                      <li>五同：5 颗同点，50 分。</li>
                      <li>任意：全部骰子点数之和。</li>
                    </ul>
                  </div>
                </div>
              </section>
              <section>
                <h3>五同奖励</h3>
                <p>
                  五同格记满 50 分后，之后每个回合只要最终骰面为五同，无论选择哪一个计分格，都额外
                  +100 分（可累计）。五同格本身第一次记 50 分时不触发该奖励。
                </p>
              </section>
              <section>
                <h3>评级</h3>
                <p>
                  {RATINGS.map((rating, index) => {
                    const next = RATINGS[index + 1];
                    const range = next
                      ? `${rating.minScore}–${next.minScore - 1} 分`
                      : `${rating.minScore} 分及以上`;
                    return `${rating.label}（${range}）`;
                  }).join(' · ')}
                </p>
              </section>
              <section>
                <h3>操作方式</h3>
                <ul>
                  <li>点击 / 触摸骰子锁定或解锁；点击「摇骰」摇骰或重摇；点击计分格记分。</li>
                  <li>键盘：1–5 锁定 / 解锁对应骰子，空格或 R 摇骰 / 重摇。</li>
                  <li>
                    键盘：方向键在可用计分格之间移动焦点，Enter 确认记分，H 打开规则，Esc 关闭弹窗。
                  </li>
                </ul>
              </section>
              <div className="dr-setting-row">
                <div>
                  <strong>最佳格提示</strong>
                  <span>在计分表中用皇冠标记当前可得分最高的格子，仅作参考。</span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.suggestBest}
                  aria-label="最佳格提示"
                  className={`dr-switch${settings.suggestBest ? ' is-on' : ''}`}
                  onClick={toggleSuggestBest}
                  data-testid="dr-suggest-toggle"
                >
                  <span className="dr-switch-thumb" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {confirmNewOpen && (
        <div className="dr-overlay" role="presentation">
          <div
            className="dr-dialog dr-confirm"
            role="dialog"
            aria-modal="true"
            aria-labelledby="dr-confirm-title"
          >
            <h2 id="dr-confirm-title">重新开始？</h2>
            <p>
              当前对局已记录 {filledCount(game.scorecard)}{' '}
              格，重新开始会放弃本局进度（已保存的最高分与局数不受影响）。
            </p>
            <div className="dr-dialog-actions">
              <button
                type="button"
                className="dr-btn dr-btn--primary"
                onClick={() => {
                  sound.play('click');
                  setConfirmNewOpen(false);
                }}
                autoFocus
                data-testid="dr-confirm-cancel"
              >
                继续本局
              </button>
              <button
                type="button"
                className="dr-btn dr-btn--danger"
                onClick={startNewGame}
                data-testid="dr-confirm-new"
              >
                放弃并重开
              </button>
            </div>
          </div>
        </div>
      )}

      {resultOpen && result && (
        <div className="dr-overlay dr-overlay--result" role="presentation">
          {showConfetti && <Confetti />}
          <div
            className={`dr-dialog dr-result dr-result--${result.rating.id}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="dr-result-title"
            data-testid="dr-result"
          >
            <div className="dr-result-crowns" aria-hidden="true">
              {Array.from({ length: result.rating.crowns }, (_, index) => (
                <CrownIcon key={index} className="dr-result-crown" />
              ))}
            </div>
            <p className="dr-result-kicker">13 轮完成 · 本局结算</p>
            <h2 id="dr-result-title" className="dr-result-rating" data-testid="dr-result-rating">
              {result.rating.label}
            </h2>
            {result.isNewRecord && (
              <span className="dr-record-badge" data-testid="dr-new-record">
                新纪录！
              </span>
            )}
            <div className="dr-result-score">
              <strong data-testid="dr-result-score">{result.score}</strong>
              <span>总分</span>
            </div>
            <p className="dr-result-blurb">{result.rating.blurb}</p>
            <dl className="dr-result-breakdown">
              <div>
                <dt>上区小计</dt>
                <dd>{result.totals.upperSubtotal}</dd>
              </div>
              <div>
                <dt>上区奖励</dt>
                <dd>{result.totals.upperBonus > 0 ? `+${result.totals.upperBonus}` : '未达成'}</dd>
              </div>
              <div>
                <dt>下区小计</dt>
                <dd>{result.totals.lowerSubtotal}</dd>
              </div>
              <div>
                <dt>五同奖励</dt>
                <dd>{result.totals.fiveKindBonus > 0 ? `+${result.totals.fiveKindBonus}` : '—'}</dd>
              </div>
            </dl>
            <div className="dr-dialog-actions">
              <button
                type="button"
                className="dr-btn dr-btn--primary"
                onClick={startNewGame}
                autoFocus
                data-testid="dr-result-again"
              >
                <RefreshIcon className="dr-btn-icon" />
                再来一局
              </button>
              <button
                type="button"
                className="dr-btn"
                onClick={() => {
                  sound.play('click');
                  setResultOpen(false);
                }}
                data-testid="dr-result-close"
              >
                查看计分表
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
