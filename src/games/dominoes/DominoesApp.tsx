import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import { DIFFICULTIES, chooseAction, chooseMove, difficultyLabel, type Difficulty } from './ai';
import {
  applyDraw,
  applyPass,
  applyPlay,
  createGame,
  handPips,
  isDouble,
  legalMoves,
  openEnds,
  tileLabel,
  type GameState,
  type Move,
  type Side,
  type Tile,
} from './engine';
import {
  classifyResult,
  recordResult,
  sanitizeSettings,
  sanitizeStats,
  type DominoesSettings,
  type DominoesStats,
} from './persistence';
import { DominoBack, DominoTile, PipHalf } from './DominoTile';
import './styles.css';

const store = storage.game('dominoes');
const SETTINGS_KEY = 'settings';
const STATS_KEY = 'stats';

/** A visible pause before each computer action, longer on harder levels. */
const AI_DELAY_MS: Record<Difficulty, number> = { easy: 420, normal: 520, hard: 640 };
const INVALID_FLASH_MS = 460;
const CONFETTI_COLORS = ['#2dd4bf', '#fbbf24', '#f472b6', '#a78bfa', '#34d399', '#fb923c'];

function loadSettings(): DominoesSettings {
  return sanitizeSettings(store.get<unknown>(SETTINGS_KEY, null));
}

function loadStats(): DominoesStats {
  return sanitizeStats(store.get<unknown>(STATS_KEY, null));
}

type Tone = 'info' | 'good' | 'error';

interface Notice {
  text: string;
  tone: Tone;
}

interface InvalidFlash {
  target: string;
  token: number;
}

function sideText(side: 'start' | Side): string {
  if (side === 'start') return '开局';
  return side === 'left' ? '接左端' : '接右端';
}

function Confetti() {
  return (
    <div className="dom-confetti" aria-hidden="true">
      {Array.from({ length: 18 }, (_, index) => (
        <span
          key={index}
          className="dom-confetti-piece"
          style={
            {
              left: `${(index * 37 + 7) % 100}%`,
              animationDelay: `${(index % 6) * 80}ms`,
              background: CONFETTI_COLORS[index % CONFETTI_COLORS.length],
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

export function DominoesApp() {
  const [game, setGame] = useState<GameState>(() => createGame());
  const gameRef = useRef(game);
  const [settings, setSettings] = useState<DominoesSettings>(loadSettings);
  const settingsRef = useRef(settings);
  const [stats, setStats] = useState<DominoesStats>(loadStats);
  const statsRef = useRef(stats);
  const [selected, setSelected] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>({ text: '', tone: 'info' });
  const [invalid, setInvalid] = useState<InvalidFlash | null>(null);
  const [overlayDismissed, setOverlayDismissed] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [focusIndex, setFocusIndex] = useState(0);

  const timersRef = useRef<Set<number>>(new Set());
  const aiRequestRef = useRef(0);
  const chainViewportRef = useRef<HTMLDivElement>(null);
  const handRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const { difficulty, hints } = settings;

  const schedule = useCallback((callback: () => void, delay: number) => {
    const timer = window.setTimeout(() => {
      timersRef.current.delete(timer);
      callback();
    }, delay);
    timersRef.current.add(timer);
  }, []);

  // Clear every pending timeout on unmount (game switch / unmount).
  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  useEffect(() => {
    if (!invalid) return;
    const timer = window.setTimeout(() => setInvalid(null), INVALID_FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [invalid]);

  const recordFinished = useCallback((next: GameState) => {
    const result = classifyResult(next, 'player');
    if (!result) return;
    const nextStats = recordResult(statsRef.current, settingsRef.current.difficulty, result);
    statsRef.current = nextStats;
    setStats(nextStats);
    store.set(STATS_KEY, nextStats);
  }, []);

  const commitState = useCallback(
    (next: GameState) => {
      const prev = gameRef.current;
      gameRef.current = next;
      setGame(next);
      if (prev.status === 'playing' && next.status === 'finished') {
        recordFinished(next);
        const cue =
          next.endReason === 'blocked' && next.winner === null
            ? 'tick'
            : next.winner === 'player'
              ? 'win'
              : 'lose';
        schedule(() => sound.play(cue), 260);
      }
    },
    [recordFinished, schedule],
  );

  const flashInvalid = useCallback((target: string, text: string) => {
    setInvalid({ target, token: Date.now() });
    setNotice({ text, tone: 'error' });
    sound.play('error');
  }, []);

  const startFreshRound = useCallback((announce: (next: GameState) => string) => {
    const next = createGame();
    aiRequestRef.current += 1;
    gameRef.current = next;
    setGame(next);
    setSelected(null);
    setInvalid(null);
    setOverlayDismissed(false);
    setFocusIndex(0);
    setNotice({ text: announce(next), tone: 'info' });
    return next;
  }, []);

  const restartGame = useCallback(() => {
    sound.play('click');
    startFreshRound((next) =>
      next.starter === 'player' ? '新的一局开始 · 你先出牌' : '新的一局开始 · 电脑先出牌',
    );
  }, [startFreshRound]);

  const changeDifficulty = useCallback(
    (nextDifficulty: Difficulty) => {
      if (nextDifficulty === settingsRef.current.difficulty) return;
      sound.play('click');
      const nextSettings = { ...settingsRef.current, difficulty: nextDifficulty };
      settingsRef.current = nextSettings;
      setSettings(nextSettings);
      store.set(SETTINGS_KEY, nextSettings);
      startFreshRound(
        (next) =>
          `已切换到${difficultyLabel(nextDifficulty)}难度 · ${next.starter === 'player' ? '你先出牌' : '电脑先出牌'}`,
      );
    },
    [startFreshRound],
  );

  const toggleHints = useCallback(() => {
    const next = { ...settingsRef.current, hints: !settingsRef.current.hints };
    settingsRef.current = next;
    setSettings(next);
    store.set(SETTINGS_KEY, next);
    sound.play('click');
    setNotice({
      text: next.hints ? '已开启可出提示：能接上的手牌会亮起标记' : '已关闭可出提示',
      tone: 'info',
    });
  }, []);

  const playPlayerMove = useCallback(
    (move: Move) => {
      const current = gameRef.current;
      const tile = current.hands.player.find((item) => item.id === move.tileId) ?? null;
      const result = applyPlay(current, 'player', move);
      if (!result.ok) {
        const ends = openEnds(current);
        let text = '这一步不能出牌';
        if (result.error === 'not-your-turn') text = '还没轮到你出牌';
        else if (result.error === 'not-playing') text = '本局已经结束';
        else if (result.error === 'no-match' && tile && ends) {
          if (move.side === 'left') text = `${tileLabel(tile)} 接不上左端（需要 ${ends.left}）`;
          else if (move.side === 'right')
            text = `${tileLabel(tile)} 接不上右端（需要 ${ends.right}）`;
        }
        const target = move.side === 'start' ? 'start' : move.side;
        flashInvalid(target, text);
        return false;
      }
      const placed = result.placed!;
      setSelected(null);
      setInvalid(null);
      sound.play(isDouble(placed.tile) ? 'match' : 'move');
      setNotice({
        text: `你出了 ${tileLabel(placed.tile)} · ${sideText(placed.side)}`,
        tone: 'good',
      });
      commitState(result.state);
      return true;
    },
    [commitState, flashInvalid],
  );

  const handleTileClick = useCallback(
    (tileId: string) => {
      const current = gameRef.current;
      if (current.status !== 'playing') return;
      if (current.current !== 'player') {
        flashInvalid('hand', '电脑正在思考，请稍候…');
        return;
      }
      const tile = current.hands.player.find((item) => item.id === tileId);
      if (!tile) return;
      const tileMoves = legalMoves(current, 'player').filter((move) => move.tileId === tileId);
      if (tileMoves.length === 0) {
        const ends = openEnds(current);
        setSelected(null);
        flashInvalid(
          `tile-${tileId}`,
          ends
            ? `${tileLabel(tile)} 接不上两端（左端 ${ends.left} · 右端 ${ends.right}）`
            : '这张牌暂时不能出',
        );
        return;
      }
      if (selected === tileId) {
        setSelected(null);
        setInvalid(null);
        sound.play('click');
        setNotice({ text: '', tone: 'info' });
        return;
      }
      setSelected(tileId);
      setInvalid(null);
      sound.play('select');
      const sides = tileMoves.map((move) => move.side);
      const guidance = sides.includes('start')
        ? '点击「出牌开局」'
        : sides.length === 2
          ? '可接左端或右端，点击一端出牌'
          : sides[0] === 'left'
            ? '点击左端按钮接牌'
            : '点击右端按钮接牌';
      setNotice({ text: `已选 ${tileLabel(tile)} · ${guidance}`, tone: 'info' });
    },
    [flashInvalid, selected],
  );

  const handleTileDoubleClick = useCallback(
    (tileId: string) => {
      const current = gameRef.current;
      if (current.status !== 'playing' || current.current !== 'player') return;
      const tileMoves = legalMoves(current, 'player').filter((move) => move.tileId === tileId);
      if (tileMoves.length === 0) return;
      if (tileMoves.length === 1) {
        playPlayerMove(tileMoves[0]!);
        return;
      }
      setSelected(tileId);
      setInvalid(null);
      sound.play('select');
      setNotice({ text: '这张牌两端都能接，请点击左端或右端按钮', tone: 'info' });
    },
    [playPlayerMove],
  );

  const playSelectedAuto = useCallback(() => {
    const current = gameRef.current;
    if (current.status !== 'playing' || current.current !== 'player') return;
    if (selected === null) return;
    const tileMoves = legalMoves(current, 'player').filter((move) => move.tileId === selected);
    if (tileMoves.length === 0) {
      flashInvalid(`tile-${selected}`, '这张牌接不上两端');
      return;
    }
    if (tileMoves.length === 1) {
      playPlayerMove(tileMoves[0]!);
      return;
    }
    setNotice({
      text: '这张牌两端都能接：按 L 接左端，按 R 接右端（或点击端点）',
      tone: 'info',
    });
  }, [flashInvalid, playPlayerMove, selected]);

  const handleEndClick = useCallback(
    (side: Side) => {
      const current = gameRef.current;
      if (current.status !== 'playing') return;
      if (current.current !== 'player') {
        flashInvalid(side, '电脑正在思考，请稍候…');
        return;
      }
      if (selected === null) {
        flashInvalid(side, '请先选择一张手牌，再点击要接的一端');
        return;
      }
      playPlayerMove({ tileId: selected, side });
    },
    [flashInvalid, playPlayerMove, selected],
  );

  const handleStartPlay = useCallback(() => {
    const current = gameRef.current;
    if (current.status !== 'playing') return;
    if (current.current !== 'player') {
      flashInvalid('start', '电脑正在思考，请稍候…');
      return;
    }
    if (selected === null) {
      flashInvalid('start', '请先选择一张手牌开局');
      return;
    }
    playPlayerMove({ tileId: selected, side: 'start' });
  }, [flashInvalid, playPlayerMove, selected]);

  const handleDraw = useCallback(() => {
    const current = gameRef.current;
    if (current.status !== 'playing') return;
    if (current.current !== 'player') {
      flashInvalid('action', '电脑正在思考，请稍候…');
      return;
    }
    const result = applyDraw(current, 'player');
    if (!result.ok) {
      const text =
        result.error === 'must-play'
          ? '手中有可出的牌，必须先出牌'
          : result.error === 'boneyard-empty'
            ? '牌堆已空，只能跳过回合'
            : '现在不能摸牌';
      flashInvalid('action', text);
      return;
    }
    const drawn = result.drawn!;
    const after = result.state;
    const playable = legalMoves(after, 'player').some((move) => move.tileId === drawn.id);
    setInvalid(null);
    setSelected(playable ? drawn.id : null);
    sound.play('flip');
    commitState(after);
    setNotice({
      text: playable
        ? `摸到 ${tileLabel(drawn)}，可以出牌！`
        : `摸到 ${tileLabel(drawn)}，仍接不上，继续摸牌`,
      tone: playable ? 'good' : 'info',
    });
  }, [commitState, flashInvalid]);

  const handlePass = useCallback(() => {
    const current = gameRef.current;
    if (current.status !== 'playing') return;
    if (current.current !== 'player') {
      flashInvalid('action', '电脑正在思考，请稍候…');
      return;
    }
    const result = applyPass(current, 'player');
    if (!result.ok) {
      const text =
        result.error === 'must-play'
          ? '手中有可出的牌，不能跳过'
          : result.error === 'must-draw'
            ? '牌堆还有牌，需要先摸牌'
            : '现在不能跳过';
      flashInvalid('action', text);
      return;
    }
    setInvalid(null);
    setSelected(null);
    sound.play('tick');
    commitState(result.state);
    setNotice({
      text:
        result.state.status === 'finished' ? '你也无牌可出 · 封盘比点' : '你选择跳过，轮到电脑出牌',
      tone: 'info',
    });
  }, [commitState, flashInvalid]);

  // AI turn: decide after a short painted delay; the request counter cancels stale work.
  useEffect(() => {
    if (game.status !== 'playing' || game.current !== 'ai') return;
    const requestId = aiRequestRef.current + 1;
    aiRequestRef.current = requestId;
    const timer = window.setTimeout(() => {
      if (aiRequestRef.current !== requestId) return;
      const current = gameRef.current;
      if (current.status !== 'playing' || current.current !== 'ai') return;
      const action = chooseAction(current, 'ai', settingsRef.current.difficulty);
      if (!action) return;
      if (action.type === 'play') {
        const result = applyPlay(current, 'ai', action.move);
        if (!result.ok) return;
        const placed = result.placed!;
        sound.play(isDouble(placed.tile) ? 'match' : 'move');
        setNotice({
          text: `电脑出了 ${tileLabel(placed.tile)} · ${sideText(placed.side)}`,
          tone: 'info',
        });
        commitState(result.state);
      } else if (action.type === 'draw') {
        const result = applyDraw(current, 'ai');
        if (!result.ok) return;
        sound.play('flip');
        setNotice({
          text: `电脑摸了一张牌（牌堆剩 ${result.state.boneyard.length}）`,
          tone: 'info',
        });
        commitState(result.state);
      } else {
        const result = applyPass(current, 'ai');
        if (!result.ok) return;
        sound.play('tick');
        setNotice({
          text:
            result.state.status === 'finished'
              ? '电脑也无牌可出 · 封盘比点'
              : '电脑接不上，跳过回合',
          tone: 'info',
        });
        commitState(result.state);
      }
    }, AI_DELAY_MS[difficulty]);
    return () => {
      window.clearTimeout(timer);
      if (aiRequestRef.current === requestId) aiRequestRef.current += 1;
    };
  }, [game, difficulty, commitState]);

  // Keep the newest chain tile in view: newest on the left scrolls to the start.
  useEffect(() => {
    const viewport = chainViewportRef.current;
    if (!viewport) return;
    const side = game.lastPlaced?.side;
    if (!side || game.chain.length === 0) return;
    const reduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const left = side === 'left' ? 0 : viewport.scrollWidth;
    if (typeof viewport.scrollTo === 'function') {
      viewport.scrollTo({ left, behavior: reduced ? 'auto' : 'smooth' });
    } else {
      viewport.scrollLeft = left;
    }
  }, [game.chain.length, game.lastPlaced]);

  // Global keyboard shortcuts, cleaned up on unmount.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) {
          return;
        }
      }
      const key = event.key;

      if (rulesOpen) {
        if (key === 'Escape') {
          event.preventDefault();
          setRulesOpen(false);
        }
        return;
      }

      if (key === 'ArrowLeft' || key === 'ArrowRight') {
        const hand = gameRef.current.hands.player;
        if (hand.length === 0) return;
        event.preventDefault();
        const safeCurrent = Math.min(focusIndex, hand.length - 1);
        const next =
          key === 'ArrowLeft'
            ? Math.max(0, safeCurrent - 1)
            : Math.min(hand.length - 1, safeCurrent + 1);
        setFocusIndex(next);
        handRefs.current[next]?.focus();
        return;
      }

      const isHandTile = target?.dataset?.handTile === 'true';
      if (key === 'Enter' || key === ' ') {
        if (isHandTile && target) {
          event.preventDefault();
          if (event.repeat) return;
          const tileId = target.dataset.tileId;
          if (!tileId) return;
          if (selected === tileId) playSelectedAuto();
          else handleTileClick(tileId);
          return;
        }
        if (target && (target.tagName === 'BUTTON' || target.tagName === 'A')) return;
        if (key === 'Enter' && !event.repeat) {
          event.preventDefault();
          if (selected !== null) playSelectedAuto();
          else {
            const hand = gameRef.current.hands.player;
            if (hand.length > 0) {
              const index = Math.min(focusIndex, hand.length - 1);
              handRefs.current[index]?.focus();
            }
          }
        }
        return;
      }

      if (key === 'l' || key === 'L') {
        event.preventDefault();
        if (gameRef.current.chain.length === 0) {
          flashInvalid('start', '桌面还是空的，请先选一张手牌开局');
          return;
        }
        if (selected === null) {
          flashInvalid('left', '请先选择一张手牌，再按 L 接左端');
          return;
        }
        playPlayerMove({ tileId: selected, side: 'left' });
        return;
      }
      if (key === 'r' || key === 'R') {
        event.preventDefault();
        if (gameRef.current.chain.length === 0) {
          flashInvalid('start', '桌面还是空的，请先选一张手牌开局');
          return;
        }
        if (selected === null) {
          flashInvalid('right', '请先选择一张手牌，再按 R 接右端');
          return;
        }
        playPlayerMove({ tileId: selected, side: 'right' });
        return;
      }
      if (key === 'm' || key === 'M') {
        event.preventDefault();
        handleDraw();
        return;
      }
      if (key === 'p' || key === 'P') {
        event.preventDefault();
        handlePass();
        return;
      }
      if (key === 'h' || key === 'H') {
        event.preventDefault();
        toggleHints();
        return;
      }
      if (key === 'n' || key === 'N') {
        event.preventDefault();
        restartGame();
        return;
      }
      if (key === 'Escape') {
        event.preventDefault();
        if (rulesOpen) setRulesOpen(false);
        else {
          setSelected(null);
          setNotice({ text: '', tone: 'info' });
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    flashInvalid,
    focusIndex,
    handleDraw,
    handlePass,
    handleTileClick,
    playPlayerMove,
    playSelectedAuto,
    restartGame,
    rulesOpen,
    selected,
    toggleHints,
  ]);

  const playerHand = game.hands.player;
  const playerLegal = useMemo(
    () =>
      game.status === 'playing' && game.current === 'player' ? legalMoves(game, 'player') : [],
    [game],
  );
  const playableIds = useMemo(() => new Set(playerLegal.map((move) => move.tileId)), [playerLegal]);
  const selectedMoves = useMemo(
    () => (selected === null ? [] : playerLegal.filter((move) => move.tileId === selected)),
    [playerLegal, selected],
  );
  const legalSides = useMemo(
    () => new Set(selectedMoves.map((move) => move.side)),
    [selectedMoves],
  );
  const hintMove = useMemo(
    () =>
      hints && game.status === 'playing' && game.current === 'player' && playerLegal.length > 0
        ? chooseMove(game, 'player', 'normal')
        : null,
    [game, hints, playerLegal],
  );

  const ends = openEnds(game);
  const thinking = game.status === 'playing' && game.current === 'ai';
  const canAct = game.status === 'playing' && game.current === 'player';
  const mustDraw = canAct && playerLegal.length === 0 && game.boneyard.length > 0;
  const mustPass = canAct && playerLegal.length === 0 && game.boneyard.length === 0;

  let statusText: string;
  if (game.status === 'finished') {
    if (game.endReason === 'blocked') {
      statusText =
        game.winner === null
          ? '封盘 · 平局'
          : game.winner === 'player'
            ? '封盘比点 · 你获胜'
            : '封盘比点 · 电脑获胜';
    } else {
      statusText = game.winner === 'player' ? '你出完了手牌 · 获胜！' : '电脑出完了手牌';
    }
  } else if (game.current === 'player') {
    statusText =
      playerLegal.length > 0
        ? '轮到你出牌'
        : game.boneyard.length > 0
          ? '轮到你 · 接不上，请摸牌'
          : '轮到你 · 接不上，只能跳过';
  } else {
    statusText = '电脑思考中…';
  }

  const record = stats.byDifficulty[difficulty];
  const result = game.status === 'finished' ? classifyResult(game, 'player') : null;
  const showOverlay = result !== null && !overlayDismissed;
  const playerPips = handPips(playerHand);
  const aiPips = handPips(game.hands.ai);

  let resultTitle = '';
  let resultReason = '';
  let resultDetail = '';
  if (result) {
    resultTitle = result === 'win' ? '你赢了！' : result === 'loss' ? '电脑获胜' : '平局';
    resultReason = game.endReason === 'empty-hand' ? '出完手牌' : '封盘比点';
    if (game.endReason === 'empty-hand') {
      resultDetail = game.winner === 'player' ? '你率先出完了全部手牌' : '电脑率先出完了全部手牌';
    } else {
      resultDetail =
        result === 'draw'
          ? `双方手牌点数相同（各 ${playerPips} 点），握手言和`
          : `${game.winner === 'player' ? '你' : '电脑'}的手牌点数更少，封盘胜出`;
    }
  }

  return (
    <div
      className="dom-root"
      data-testid="dominoes-root"
      data-status={game.status}
      data-current={game.current}
    >
      <div className="dom-shell">
        <div className="dom-panel">
          <div className="dom-head">
            <div className="dom-brand">
              <h1 className="dom-title">多米诺接龙</h1>
              <span className="dom-subtitle">DOMINOES · DOUBLE-SIX</span>
            </div>

            <div
              className="dom-stats"
              data-testid="stats"
              title={`${difficultyLabel(difficulty)}难度战绩（自动保存）· 最佳连胜 ${record.bestStreak}`}
            >
              <span className="dom-stat dom-stat-win">
                胜 <b data-testid="stat-wins">{record.wins}</b>
              </span>
              <span className="dom-stat dom-stat-loss">
                负 <b data-testid="stat-losses">{record.losses}</b>
              </span>
              <span className="dom-stat dom-stat-draw">
                平 <b data-testid="stat-draws">{record.draws}</b>
              </span>
              <span className="dom-stat dom-stat-streak" title="当前连胜">
                连胜 <b data-testid="stat-streak">{record.streak}</b>
              </span>
            </div>

            <div className="dom-controls">
              <div className="dom-seg" role="group" aria-label="电脑难度">
                {DIFFICULTIES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`difficulty-${item.id}`}
                    title={item.hint}
                    aria-pressed={difficulty === item.id}
                    onClick={() => changeDifficulty(item.id)}
                    className={`dom-seg-btn${difficulty === item.id ? ' dom-seg-btn-active' : ''}`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                data-testid="hints-toggle"
                aria-pressed={hints}
                onClick={toggleHints}
                className={`dom-toggle${hints ? ' dom-toggle-on' : ''}`}
                title="高亮当前可以出的手牌与建议出法"
              >
                <span className="dom-toggle-dot" aria-hidden="true" />
                提示
              </button>

              <button
                type="button"
                data-testid="rules-toggle"
                className="dom-btn"
                onClick={() => {
                  sound.play('click');
                  setRulesOpen(true);
                }}
              >
                规则
              </button>

              <button
                type="button"
                data-testid="restart"
                className="dom-btn dom-btn-primary"
                onClick={restartGame}
              >
                新局
              </button>
            </div>
          </div>

          <div className="dom-status-row">
            <span className={`dom-turn-dot dom-turn-${game.current}`} aria-hidden="true" />
            <span className="dom-status" data-testid="status" aria-live="polite">
              {statusText}
            </span>
            {thinking && (
              <span className="dom-thinking" data-testid="thinking" aria-label="电脑思考中">
                <i />
                <i />
                <i />
              </span>
            )}
            {canAct && playerLegal.length > 0 && (
              <span className="dom-chip" data-testid="playable-count">
                可出 {playableIds.size} 张
              </span>
            )}
            {mustDraw && (
              <button
                type="button"
                data-testid="action-draw"
                className={`dom-action-btn${invalid?.target === 'action' ? ' dom-action-invalid' : ''}`}
                onClick={handleDraw}
              >
                摸牌
              </button>
            )}
            {mustPass && (
              <button
                type="button"
                data-testid="action-pass"
                className={`dom-action-btn${invalid?.target === 'action' ? ' dom-action-invalid' : ''}`}
                onClick={handlePass}
              >
                跳过
              </button>
            )}
            <span className="dom-progress">
              已出 {game.moves} 张 · {difficultyLabel(difficulty)}
            </span>
          </div>
        </div>

        <div className="dom-table">
          <div className="dom-ai-row">
            <div className="dom-seat dom-seat-ai">
              <span className="dom-seat-label">
                电脑 · <b data-testid="ai-count">{game.hands.ai.length}</b> 张
              </span>
              <span className="dom-ai-backs" aria-hidden="true">
                {Array.from({ length: Math.min(game.hands.ai.length, 8) }, (_, index) => (
                  <DominoBack key={index} size="mini" className="dom-ai-back" />
                ))}
                {game.hands.ai.length > 8 && (
                  <span className="dom-ai-more">+{game.hands.ai.length - 8}</span>
                )}
              </span>
            </div>
            <div className="dom-boneyard" data-testid="boneyard">
              <span className="dom-boneyard-stack" aria-hidden="true">
                {Array.from({ length: Math.min(game.boneyard.length, 3) }, (_, index) => (
                  <DominoBack
                    key={index}
                    size="mini"
                    className={`dom-boneyard-card dom-boneyard-card-${index}`}
                  />
                ))}
              </span>
              <span className="dom-seat-label">
                牌堆 · <b data-testid="boneyard-count">{game.boneyard.length}</b> 张
              </span>
            </div>
          </div>

          <div className="dom-chain-row">
            {game.chain.length === 0 || !ends ? (
              <div className="dom-chain-empty">
                <button
                  type="button"
                  data-testid="start-play"
                  className={`dom-start-btn${legalSides.has('start') ? ' dom-start-ready' : ''}${
                    invalid?.target === 'start' ? ' dom-start-invalid' : ''
                  }`}
                  onClick={handleStartPlay}
                >
                  {selected
                    ? `打出 ${tileLabel(
                        playerHand.find((tile) => tile.id === selected) ?? {
                          id: selected,
                          a: 0,
                          b: 0,
                        },
                      )} 开局`
                    : '选一张手牌开局'}
                </button>
                <span className="dom-chain-hint">桌面空着 · 任意一张手牌都能开局</span>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  data-testid="end-left"
                  data-pip={ends.left}
                  aria-label={`左端开放点数 ${ends.left}${legalSides.has('left') ? '，可接' : ''}`}
                  aria-disabled={!legalSides.has('left')}
                  className={`dom-end dom-end-left${legalSides.has('left') ? ' dom-end-ready' : ''}${
                    hintMove?.side === 'left' ? ' dom-end-suggested' : ''
                  }${invalid?.target === 'left' ? ' dom-end-invalid' : ''}`}
                  onClick={() => handleEndClick('left')}
                >
                  <span className="dom-end-tag">左端</span>
                  <span className="dom-end-face">
                    <PipHalf value={ends.left} />
                  </span>
                  <span className="dom-end-state">{legalSides.has('left') ? '可接' : '接左'}</span>
                </button>

                <div
                  className="dom-chain-viewport"
                  ref={chainViewportRef}
                  data-testid="chain"
                  aria-label="桌面骨牌链条"
                >
                  <div className="dom-chain-track">
                    {game.chain.map((placed, index) => {
                      const isFirst = index === 0;
                      const isLast = index === game.chain.length - 1;
                      const isNewest = game.lastPlaced?.tile.id === placed.tile.id;
                      return (
                        <span
                          key={placed.tile.id}
                          data-testid={`chain-tile-${placed.tile.id}`}
                          data-by={placed.by}
                          className={`dom-chain-slot${isNewest ? ' dom-chain-newest' : ''}${
                            isNewest && placed.side === 'left' ? ' dom-chain-from-left' : ''
                          }${isNewest && placed.side === 'right' ? ' dom-chain-from-right' : ''}`}
                        >
                          <DominoTile
                            first={placed.left}
                            second={placed.right}
                            orientation="horizontal"
                            size="chain"
                            openFirst={isFirst}
                            openSecond={isLast}
                          />
                        </span>
                      );
                    })}
                  </div>
                </div>

                <button
                  type="button"
                  data-testid="end-right"
                  data-pip={ends.right}
                  aria-label={`右端开放点数 ${ends.right}${legalSides.has('right') ? '，可接' : ''}`}
                  aria-disabled={!legalSides.has('right')}
                  className={`dom-end dom-end-right${legalSides.has('right') ? ' dom-end-ready' : ''}${
                    hintMove?.side === 'right' ? ' dom-end-suggested' : ''
                  }${invalid?.target === 'right' ? ' dom-end-invalid' : ''}`}
                  onClick={() => handleEndClick('right')}
                >
                  <span className="dom-end-tag">右端</span>
                  <span className="dom-end-face">
                    <PipHalf value={ends.right} />
                  </span>
                  <span className="dom-end-state">{legalSides.has('right') ? '可接' : '接右'}</span>
                </button>
              </>
            )}
          </div>

          <div className="dom-hand-area">
            <div className="dom-hand-head">
              <span className="dom-seat-label">
                你的手牌 · <b data-testid="player-count">{playerHand.length}</b> 张 ·{' '}
                <b data-testid="player-pips">{playerPips}</b> 点
              </span>
              {selected !== null && (
                <span className="dom-selected-chip" data-testid="selected-tile">
                  已选{' '}
                  {tileLabel(
                    playerHand.find((tile) => tile.id === selected) ?? {
                      id: selected,
                      a: 0,
                      b: 0,
                    },
                  )}
                </span>
              )}
            </div>
            <div className="dom-hand-viewport" data-testid="hand">
              <div className="dom-hand-track">
                {playerHand.map((tile: Tile, index: number) => {
                  const playable = playableIds.has(tile.id);
                  const isSelected = selected === tile.id;
                  const isHinted = hintMove?.tileId === tile.id;
                  const isInvalid = invalid?.target === `tile-${tile.id}`;
                  const classes = [
                    'dom-hand-tile',
                    isSelected ? 'dom-hand-tile-selected' : '',
                    hints && canAct && playable ? 'dom-hand-tile-playable' : '',
                    hints && canAct && !playable ? 'dom-hand-tile-blocked' : '',
                    isHinted ? 'dom-hand-tile-suggested' : '',
                    isInvalid ? 'dom-hand-tile-invalid' : '',
                    !canAct && game.status === 'playing' ? 'dom-hand-tile-waiting' : '',
                  ]
                    .filter(Boolean)
                    .join(' ');
                  return (
                    <button
                      key={tile.id}
                      ref={(element) => {
                        handRefs.current[index] = element;
                      }}
                      type="button"
                      className={classes}
                      data-testid={`hand-tile-${tile.id}`}
                      data-tile-id={tile.id}
                      data-hand-tile="true"
                      aria-pressed={isSelected}
                      aria-label={`骨牌 ${tile.a} 和 ${tile.b}${playable ? '，可以出' : ''}`}
                      onFocus={() => setFocusIndex(index)}
                      onClick={() => {
                        setFocusIndex(index);
                        handleTileClick(tile.id);
                      }}
                      onDoubleClick={() => handleTileDoubleClick(tile.id)}
                    >
                      <DominoTile
                        first={tile.a}
                        second={tile.b}
                        orientation="vertical"
                        size="hand"
                        readyFirst={isSelected && legalSides.size > 0}
                        readySecond={isSelected && legalSides.size > 0}
                      />
                      {hints && canAct && playable && (
                        <span className="dom-play-dot" aria-hidden="true" />
                      )}
                      {isHinted && canAct && (
                        <span className="dom-suggest-tag" aria-hidden="true">
                          荐
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        <p
          className={`dom-message dom-message-${notice.tone}`}
          data-testid="message"
          aria-live="polite"
        >
          {notice.text ||
            '点选手牌 → 点发光端点接牌 · 双击单接法手牌可直接出牌 · ← → 切换手牌，Enter 选中，L / R 接左右端，M 摸牌，P 跳过，H 提示，N 新局'}
        </p>
      </div>

      {showOverlay && result && (
        <div
          className="dom-overlay"
          data-testid="result-overlay"
          data-result={result}
          role="dialog"
          aria-modal="true"
          aria-label="对局结果"
        >
          {result === 'win' && <Confetti />}
          <div className={`dom-card dom-result dom-result-${result}`}>
            <div className="dom-result-emblem" aria-hidden="true">
              {result === 'draw' ? (
                <span className="dom-emblem-pair">
                  <DominoBack size="mini" />
                  <DominoBack size="mini" />
                </span>
              ) : (
                <span className={`dom-emblem-tile dom-emblem-${result}`}>
                  <DominoTile
                    first={result === 'win' ? 6 : 0}
                    second={result === 'win' ? 6 : 0}
                    orientation="vertical"
                    size="mini"
                  />
                </span>
              )}
            </div>
            <h2 className="dom-result-title" data-testid="result-title">
              {resultTitle}
            </h2>
            <p className="dom-result-reason" data-testid="result-reason">
              {resultReason} · {resultDetail}
            </p>
            <div className="dom-result-scores" data-testid="result-scores">
              <div className={`dom-score-card${result === 'win' ? ' dom-score-winner' : ''}`}>
                <span className="dom-score-label">你</span>
                <span className="dom-score-main" data-testid="result-player-tiles">
                  剩 {playerHand.length} 张
                </span>
                <span className="dom-score-sub" data-testid="result-player-pips">
                  {playerPips} 点
                </span>
              </div>
              <div className={`dom-score-card${result === 'loss' ? ' dom-score-winner' : ''}`}>
                <span className="dom-score-label">电脑</span>
                <span className="dom-score-main" data-testid="result-ai-tiles">
                  剩 {game.hands.ai.length} 张
                </span>
                <span className="dom-score-sub" data-testid="result-ai-pips">
                  {aiPips} 点
                </span>
              </div>
            </div>
            <p className="dom-result-record" data-testid="result-record">
              {difficultyLabel(difficulty)}难度战绩：{record.wins} 胜 {record.losses} 负{' '}
              {record.draws} 平 · 当前连胜 {record.streak} · 共 {record.games} 局
            </p>
            <div className="dom-result-actions">
              <button
                type="button"
                data-testid="result-again"
                className="dom-result-primary"
                onClick={restartGame}
              >
                再来一局
              </button>
              <button
                type="button"
                data-testid="result-view"
                className="dom-result-secondary"
                onClick={() => {
                  sound.play('click');
                  setOverlayDismissed(true);
                }}
              >
                查看桌面
              </button>
            </div>
          </div>
        </div>
      )}

      {rulesOpen && (
        <div
          className="dom-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="规则说明"
          data-testid="rules-overlay"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              sound.play('click');
              setRulesOpen(false);
            }
          }}
        >
          <div className="dom-card dom-rules-card">
            <div className="dom-rules-head">
              <h2 className="dom-rules-title">玩法规则</h2>
              <button
                type="button"
                data-testid="rules-close"
                className="dom-rules-close"
                aria-label="关闭规则"
                onClick={() => {
                  sound.play('click');
                  setRulesOpen(false);
                }}
              >
                ×
              </button>
            </div>
            <ul className="dom-rules-list">
              <li>双六多米诺共 28 张骨牌（0-0 到 6-6），双方各抓 7 张，其余 14 张作为牌堆。</li>
              <li>
                持有最大双牌的一方先出（6-6
                最大）；双方都没有双牌时，由持有最大牌的一方先出。首张牌可从手牌中任选。
              </li>
              <li>
                之后轮流把与桌面链条左端或右端点数相同的骨牌接在那一端，接牌后新的外露点数成为该端的开放端。
              </li>
              <li>
                轮到你时若没有任何可接的牌：牌堆还有牌就点击「摸牌」，摸到能出的牌为止；牌堆空了就点击「跳过」。
              </li>
              <li>先出完所有手牌的一方立即获胜。</li>
              <li>
                若双方都无牌可出且牌堆已空，则「封盘」：比较双方手牌点数总和，点数少者获胜；点数相同为平局。
              </li>
              <li>
                操作：点选手牌再点左 / 右端按钮出牌；只有一种接法时双击手牌可直接出牌。键盘 ← →
                选牌，Enter 选中 / 自动出牌，L / R 接左 / 右端，M 摸牌，P 跳过，H 提示，N 新局，Esc
                取消。
              </li>
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
