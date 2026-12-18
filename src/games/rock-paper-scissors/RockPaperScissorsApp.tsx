import { useCallback, useEffect, useRef, useState } from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import { EyeIcon, HandIcon } from './HandIcon';
import type { PauseController } from './RockPaperScissorsGame';
import {
  DIFFICULTY_LIST,
  MOVES,
  MOVE_LABELS,
  RpsEngine,
  applyMatchResult,
  formatWinRate,
  sanitizeSettings,
  sanitizeStats,
  type Difficulty,
  type MatchSummary,
  type Move,
  type Phase,
  type RoundRecord,
  type RpsSettings,
  type RpsStats,
} from './engine';

const store = storage.game('rock-paper-scissors');
const SETTINGS_KEY = 'settings';
const STATS_KEY = 'stats';

/** 揭晓动画结束后进入下一回合 / 弹出结算遮罩的停留时间。 */
const REVEAL_MS = 1300;
/** 倒计时进入最后 3 秒后每秒响一次提示音。 */
const TICK_WARNING_MS = 3000;
const TIMER_PAINT_MS = 50;

const KEY_TO_MOVE: Record<string, Move> = {
  '1': 'rock',
  a: 'rock',
  '2': 'scissors',
  s: 'scissors',
  '3': 'paper',
  d: 'paper',
};

function loadSettings(): RpsSettings {
  return sanitizeSettings(store.get<unknown>(SETTINGS_KEY, null));
}

function loadStats(): RpsStats {
  return sanitizeStats(store.get<unknown>(STATS_KEY, null));
}

function bannerTitle(record: RoundRecord): string {
  if (record.outcome === 'win') return '赢！';
  if (record.timedOut) return '超时';
  if (record.outcome === 'lose') return '惜败';
  return '平局';
}

function bannerSub(record: RoundRecord): string {
  if (record.outcome === 'win') return `+${record.points} 分`;
  if (record.timedOut) return '判负';
  if (record.outcome === 'lose') return `被${MOVE_LABELS[record.aiMove]}克制`;
  return '重赛本回合';
}

function resultSubtitle(summary: MatchSummary): string {
  if (summary.winner === 'player') {
    if (summary.streakAfter >= 3) return `${summary.streakAfter} 连胜到手，对手已经被你拿捏了！`;
    if (summary.streakAfter === 2) return '两连胜！节奏正好，继续冲！';
    if (summary.difficulty === 'master') return '大师的预判被你看穿了，漂亮！';
    if (summary.difficulty === 'veteran') return '老练的对手没能摸透你，干得漂亮！';
    return '旗开得胜，三回合先声夺人！';
  }
  if (summary.difficulty === 'novice') return '只差一点，再来一局找回场子！';
  if (summary.difficulty === 'veteran') return '对手摸透了你的习惯，换个节奏试试。';
  return '大师预判了你的预判，多点变化打破它。';
}

function bubbleStateClass(
  side: 'player' | 'ai',
  choosing: boolean,
  record: RoundRecord | null,
): string {
  if (choosing || !record) return '';
  if (record.outcome === 'draw') return ' is-even';
  const sideWon =
    (record.outcome === 'win' && side === 'player') || (record.outcome === 'lose' && side === 'ai');
  return sideWon ? ' is-winner' : ' is-loser';
}

export function RockPaperScissorsApp({ controller }: { controller: PauseController }) {
  const [stats, setStats] = useState<RpsStats>(loadStats);
  const statsRef = useRef(stats);
  const [engine] = useState<RpsEngine>(() => {
    const initialSettings = loadSettings();
    const initialStats = loadStats();
    const instance = new RpsEngine({ difficulty: initialSettings.difficulty });
    instance.startMatch(Date.now(), initialStats[initialSettings.difficulty].currentStreak);
    return instance;
  });
  const [, setTick] = useState(0);
  const [clock, setClock] = useState(() => Date.now());
  const [paused, setPaused] = useState(() => controller.isPaused());
  const [overlayVisible, setOverlayVisible] = useState(false);

  const refresh = useCallback(() => {
    setTick((value) => value + 1);
  }, []);

  const resolveRecord = useCallback(
    (record: RoundRecord) => {
      if (record.timedOut) sound.play('error');
      else if (record.outcome === 'win') sound.play('score');
      else if (record.outcome === 'lose') sound.play('hit');
      else sound.play('bounce');

      if (record.matchOver) {
        const summary = engine.matchSummary;
        if (summary) {
          const nextForDifficulty = applyMatchResult(statsRef.current[summary.difficulty], summary);
          const nextStats: RpsStats = {
            ...statsRef.current,
            [summary.difficulty]: nextForDifficulty,
          };
          statsRef.current = nextStats;
          setStats(nextStats);
          store.set(STATS_KEY, nextStats);
        }
      }
      setClock(Date.now());
      refresh();
    },
    [engine, refresh],
  );

  const playMove = useCallback(
    (move: Move) => {
      const now = Date.now();
      const record = engine.choose(move, now);
      if (record) resolveRecord(record);
    },
    [engine, resolveRecord],
  );

  const handlePeek = useCallback(() => {
    const now = Date.now();
    const revealed = engine.peek(now);
    if (revealed === null) return;
    sound.play('powerup');
    setClock(now);
    refresh();
  }, [engine, refresh]);

  const handleAgain = useCallback(() => {
    const now = Date.now();
    const streak = statsRef.current[engine.difficulty].currentStreak;
    engine.startMatch(now, streak);
    setOverlayVisible(false);
    setClock(now);
    refresh();
    sound.play('click');
  }, [engine, refresh]);

  const changeDifficulty = useCallback(
    (difficulty: Difficulty) => {
      if (engine.difficulty === difficulty) return;
      const now = Date.now();
      sound.play('click');
      const nextSettings: RpsSettings = { difficulty };
      store.set(SETTINGS_KEY, nextSettings);
      engine.setDifficulty(difficulty, now, statsRef.current[difficulty].currentStreak);
      setOverlayVisible(false);
      setClock(now);
      refresh();
    },
    [engine, refresh],
  );

  const dismissOverlay = useCallback(() => {
    sound.play('click');
    setOverlayVisible(false);
  }, []);

  // 平台暂停 / 继续：冻结回合计时与输入，并同步给界面。
  useEffect(() => {
    const apply = (next: boolean) => {
      const now = Date.now();
      if (next) engine.pause(now);
      else engine.resume(now);
      setPaused(next);
      setClock(now);
      setTick((value) => value + 1);
    };
    const unsubscribe = controller.subscribe(apply);
    if (controller.isPaused()) apply(true);
    return unsubscribe;
  }, [controller, engine]);

  const phase: Phase = engine.phase;

  // 揭晓停留计时：暂停时冻结，继续后重新计时；下一回合 / 结算遮罩只推进一次。
  useEffect(() => {
    if (paused) return undefined;
    if (phase === 'reveal') {
      const timer = window.setTimeout(() => {
        const now = Date.now();
        if (engine.nextRound(now)) {
          setClock(now);
          refresh();
        }
      }, REVEAL_MS);
      return () => window.clearTimeout(timer);
    }
    if (phase === 'match-over' && !overlayVisible) {
      const timer = window.setTimeout(() => {
        const summary = engine.matchSummary;
        if (summary) sound.play(summary.winner === 'player' ? 'win' : 'lose');
        setOverlayVisible(true);
      }, REVEAL_MS);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [phase, paused, overlayVisible, engine, refresh]);

  // 选拳阶段的倒计时循环：推进时间条、最后 3 秒提示音、归零自动超时判负。
  useEffect(() => {
    if (paused || phase !== 'choosing') return undefined;
    let raf = 0;
    let lastPaint = 0;
    let lastSecond = -1;
    const step = () => {
      const now = Date.now();
      const remaining = engine.remainingMs(now);
      if (remaining <= 0) {
        const record = engine.timeout(now);
        if (record) resolveRecord(record);
        return;
      }
      if (now - lastPaint >= TIMER_PAINT_MS) {
        lastPaint = now;
        setClock(now);
      }
      const second = Math.ceil(remaining / 1000);
      if (remaining <= TICK_WARNING_MS && second !== lastSecond) {
        lastSecond = second;
        sound.play('tick');
      }
      raf = window.requestAnimationFrame(step);
    };
    raf = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(raf);
  }, [paused, phase, engine, resolveRecord]);

  // 键盘：1/2/3 或 A/S/D 出拳，P 看穿，结算后 R 再来一局。
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
      // 平台暂停时引擎处于冻结状态，忽略一切游戏按键（含结算后的 R）。
      if (engine.isPaused) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      const key = event.key.toLowerCase();
      const move = KEY_TO_MOVE[key];
      if (move) {
        event.preventDefault();
        playMove(move);
        return;
      }
      if (key === 'p') {
        event.preventDefault();
        handlePeek();
        return;
      }
      if (key === 'r' && engine.phase === 'match-over') {
        event.preventDefault();
        handleAgain();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [engine, playMove, handlePeek, handleAgain]);

  const difficulty = engine.difficulty;
  const diffInfo = DIFFICULTY_LIST.find((item) => item.id === difficulty) ?? DIFFICULTY_LIST[0];
  const difficultyStats = stats[difficulty];
  const choosing = phase === 'choosing';
  const lastRound = engine.lastRound;
  const summary = engine.matchSummary;
  const round = engine.round;
  const playerWins = engine.playerRoundWins;
  const aiWins = engine.aiRoundWins;
  const combo = engine.combo;
  const peekUsed = engine.peekUsed;
  const peeked = choosing && engine.peekedThisRound;
  const revealedPeek = engine.revealedAiMove;
  const peekAvailable = engine.peekAvailable;

  const remaining = choosing ? engine.remainingMs(clock) : 0;
  const timerFraction = choosing ? Math.min(1, Math.max(0, remaining / engine.roundDurationMs)) : 0;
  const secondsLeft = choosing ? Math.max(0, Math.ceil(remaining / 1000)) : 0;
  const urgent = choosing && remaining <= TICK_WARNING_MS;

  const aiHand: Move | null = choosing ? revealedPeek : (lastRound?.aiMove ?? null);
  const playerHand: Move | null = choosing ? null : (lastRound?.playerMove ?? null);
  const revealOutcome = choosing ? null : (lastRound?.outcome ?? null);
  const showOverlay = overlayVisible && phase === 'match-over' && summary !== null;

  const pips = Array.from({ length: engine.roundsToWin }, (_, index) => index);
  const recentRounds = engine.history.slice(-5);
  const peekLabel =
    peeked && revealedPeek
      ? `已看穿：AI 出${MOVE_LABELS[revealedPeek]}`
      : peekUsed
        ? '本场看穿已用'
        : '看穿对手 · 每场 1 次';

  const liveText = choosing
    ? `第 ${round} 回合，请出拳`
    : lastRound
      ? `第 ${lastRound.round} 回合：${
          lastRound.timedOut ? '超时未出拳' : `你出${MOVE_LABELS[lastRound.playerMove ?? 'rock']}`
        }，对手出${MOVE_LABELS[lastRound.aiMove]}，${
          lastRound.outcome === 'win'
            ? `你赢了，加 ${lastRound.points} 分`
            : lastRound.outcome === 'lose'
              ? '你输了'
              : '平局重赛'
        }${
          lastRound.matchOver && summary
            ? `。${summary.winner === 'player' ? '你赢下了本场对决' : '对手赢下了本场对决'}`
            : ''
        }`
      : '';

  const winningMove: Move =
    summary?.winner === 'player'
      ? (lastRound?.playerMove ?? 'rock')
      : (lastRound?.aiMove ?? 'rock');

  const arenaClass = [
    'rps-arena',
    choosing ? 'is-choosing' : 'is-revealed',
    revealOutcome ? `is-${revealOutcome}` : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={`rps-root${paused ? ' is-paused' : ''}`}
      data-testid="rock-paper-scissors-root"
      data-phase={phase}
      data-difficulty={difficulty}
      data-paused={paused ? 'true' : 'false'}
    >
      <div className="rps-shell">
        <header className="rps-top">
          <div className="rps-brand">
            <span className="rps-logo" aria-hidden="true">
              <HandIcon move="rock" />
            </span>
            <div className="rps-brand-text">
              <h1 className="rps-title">猜拳对决</h1>
              <span className="rps-sub">ROCK · PAPER · SCISSORS</span>
            </div>
          </div>
          <div className="rps-seg" role="group" aria-label="对手难度">
            {DIFFICULTY_LIST.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`rps-seg-btn${difficulty === item.id ? ' is-active' : ''}`}
                data-testid={`difficulty-${item.id}`}
                aria-pressed={difficulty === item.id}
                title={item.hint}
                onClick={() => changeDifficulty(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </header>

        <section className="rps-score" aria-label="比分与战绩">
          <div className="rps-score-main">
            <div className="rps-side rps-side-player">
              <span className="rps-side-name">你</span>
              <span className="rps-pips" data-testid="player-pips" aria-hidden="true">
                {pips.map((index) => (
                  <i key={index} className={index < playerWins ? 'is-on' : ''} />
                ))}
              </span>
              <b className="rps-side-num" data-testid="player-round-wins">
                {playerWins}
              </b>
            </div>
            <div className="rps-vs">
              <span className="rps-vs-round" data-testid="round-label">
                {phase === 'match-over' ? '本场结束' : `第 ${round} 回合`}
              </span>
              <span className="rps-vs-text">VS</span>
              <span className="rps-vs-goal">先胜 {engine.roundsToWin} 回合</span>
            </div>
            <div className="rps-side rps-side-ai">
              <b className="rps-side-num" data-testid="ai-round-wins">
                {aiWins}
              </b>
              <span className="rps-pips" data-testid="ai-pips" aria-hidden="true">
                {pips.map((index) => (
                  <i key={index} className={index < aiWins ? 'is-on' : ''} />
                ))}
              </span>
              <span className="rps-side-name">AI</span>
            </div>
          </div>

          <div
            className={`rps-timer${urgent ? ' is-urgent' : ''}${choosing ? '' : ' is-idle'}`}
            data-testid="round-timer"
          >
            <div className="rps-timer-track" aria-hidden="true">
              <i style={{ transform: `scaleX(${timerFraction})` }} />
            </div>
            <span className="rps-timer-num">
              {choosing ? `${secondsLeft}s` : phase === 'reveal' ? '揭晓' : '结束'}
            </span>
          </div>

          <div className="rps-meta">
            <span className="rps-chipstat">
              本场 <b data-testid="match-score">{engine.matchScore}</b> 分
            </span>
            <span className={`rps-chipstat${combo >= 2 ? ' is-hot' : ''}`}>
              连击 <b data-testid="combo">×{combo}</b>
            </span>
            <span
              className={`rps-chipstat${engine.winStreak >= 2 ? ' is-hot' : ''}`}
              title="当前连胜场次（落败清零）"
            >
              连胜 <b data-testid="win-streak">{engine.winStreak}</b>
            </span>
            <span className="rps-chipstat" title="当前难度的最高连胜纪录">
              最高连胜 <b data-testid="best-streak">{difficultyStats.bestStreak}</b>
            </span>
            <span className="rps-chipstat" title="当前难度的历史胜率">
              胜率 <b data-testid="win-rate">{formatWinRate(difficultyStats)}</b>
            </span>
            <span className="rps-chipstat">
              <b data-testid="match-count">{difficultyStats.matches}</b> 场
            </span>
          </div>
        </section>

        <section
          className={arenaClass}
          data-testid="arena"
          data-outcome={revealOutcome ?? 'none'}
          aria-label="拳台"
        >
          <div className="rps-slot rps-slot-ai">
            <span className="rps-slot-tag" title={diffInfo.hint}>
              AI · {diffInfo.label}
              <span className="rps-slot-tagline"> · {diffInfo.tagline}</span>
            </span>
            <div
              className={`rps-bubble${aiHand ? ` rps-move-${aiHand}` : ''}${bubbleStateClass(
                'ai',
                choosing,
                lastRound,
              )}`}
              data-testid="ai-hand"
              data-move={aiHand ?? 'hidden'}
            >
              {aiHand ? (
                <HandIcon move={aiHand} />
              ) : (
                <span className="rps-question" aria-hidden="true">
                  ?
                </span>
              )}
            </div>
          </div>

          <div className="rps-center">
            {choosing ? (
              <>
                <span className="rps-center-round">第 {round} 回合</span>
                <span key={`vs-${round}`} className="rps-center-vs">
                  VS
                </span>
                <span className={`rps-center-note${peeked ? ' is-peek' : ''}`}>
                  {peeked ? '看穿了' : '选择出拳'}
                </span>
              </>
            ) : lastRound ? (
              <div
                key={`${lastRound.round}-${lastRound.outcome}`}
                className={`rps-banner rps-banner-${lastRound.outcome}`}
                data-testid="round-banner"
                data-outcome={lastRound.outcome}
              >
                <strong className="rps-banner-title">{bannerTitle(lastRound)}</strong>
                <span className="rps-banner-sub">{bannerSub(lastRound)}</span>
              </div>
            ) : null}
          </div>

          <div className="rps-slot rps-slot-player">
            <span className="rps-slot-tag">你</span>
            <div
              className={`rps-bubble${playerHand ? ` rps-move-${playerHand}` : ''}${
                !choosing && lastRound?.timedOut ? ' is-timeout' : ''
              }${bubbleStateClass('player', choosing, lastRound)}`}
              data-testid="player-hand"
              data-move={choosing ? 'hidden' : (playerHand ?? 'timeout')}
            >
              {choosing ? (
                <span className="rps-question" aria-hidden="true">
                  ?
                </span>
              ) : playerHand ? (
                <HandIcon move={playerHand} />
              ) : (
                <span className="rps-timeout-mark" aria-hidden="true">
                  超时
                </span>
              )}
            </div>
          </div>
        </section>

        <div className="rps-history" data-testid="history" aria-label="本场回合记录">
          {recentRounds.length === 0 ? (
            <span className="rps-history-empty">尚未出拳 · 用石头、剪刀、布赢下 3 回合</span>
          ) : (
            recentRounds.map((record) => (
              <span
                key={record.round}
                className={`rps-chip rps-chip-${record.outcome}`}
                data-testid={`history-${record.round}`}
                data-outcome={record.outcome}
                title={`第 ${record.round} 回合：${
                  record.timedOut ? '超时' : MOVE_LABELS[record.playerMove ?? 'rock']
                } 对 ${MOVE_LABELS[record.aiMove]}，${
                  record.outcome === 'win' ? '胜' : record.outcome === 'lose' ? '负' : '平'
                }${record.points > 0 ? ` +${record.points}` : ''}`}
              >
                <span
                  className="rps-chip-mini"
                  data-move={record.playerMove ?? 'timeout'}
                  aria-hidden="true"
                >
                  {record.playerMove ? <HandIcon move={record.playerMove} /> : <em>超</em>}
                </span>
                <span className="rps-chip-vs" aria-hidden="true">
                  ·
                </span>
                <span className="rps-chip-mini" data-move={record.aiMove} aria-hidden="true">
                  <HandIcon move={record.aiMove} />
                </span>
                <b className="rps-chip-out">
                  {record.outcome === 'win' ? '胜' : record.outcome === 'lose' ? '负' : '平'}
                </b>
              </span>
            ))
          )}
        </div>

        {phase === 'match-over' ? (
          <div className="rps-again-row">
            <button
              type="button"
              className="rps-again-btn"
              data-testid="again-inline"
              onClick={handleAgain}
            >
              再来一局 <kbd>R</kbd>
            </button>
            <span className="rps-hint">继续挑战 {diffInfo.label}对手</span>
          </div>
        ) : (
          <>
            <div className="rps-controls" role="group" aria-label="选择出拳">
              {MOVES.map((move, index) => (
                <button
                  key={move}
                  type="button"
                  className={`rps-move rps-move-${move}`}
                  data-testid={`move-${move}`}
                  data-move={move}
                  disabled={!choosing || paused}
                  aria-label={`出${MOVE_LABELS[move]}（快捷键 ${index + 1} 或 ${String(
                    ['A', 'S', 'D'][index],
                  )}）`}
                  onClick={() => playMove(move)}
                >
                  <span className="rps-move-badge" aria-hidden="true">
                    <HandIcon move={move} />
                  </span>
                  <span className="rps-move-label">{MOVE_LABELS[move]}</span>
                  <kbd className="rps-move-key" aria-hidden="true">
                    {index + 1}
                  </kbd>
                </button>
              ))}
            </div>

            <div className="rps-tools">
              <button
                type="button"
                className={`rps-peek${peeked ? ' is-active' : ''}`}
                data-testid="peek"
                disabled={!peekAvailable || paused}
                aria-pressed={peeked}
                onClick={handlePeek}
              >
                <EyeIcon />
                <span>{peekLabel}</span>
                <kbd className="rps-peek-key" aria-hidden="true">
                  P
                </kbd>
              </button>
              <span className="rps-hint">1/2/3 或 A/S/D 出拳</span>
            </div>
          </>
        )}
      </div>

      {showOverlay && summary && (
        <div
          className="rps-overlay"
          data-testid="result-overlay"
          data-result={summary.winner}
          role="dialog"
          aria-modal="true"
          aria-label="对决结果"
        >
          <div className={`rps-result rps-result-${summary.winner}`}>
            <div
              className={`rps-result-emblem rps-move-${winningMove}`}
              data-move={winningMove}
              aria-hidden="true"
            >
              <span className="rps-result-ring" />
              <span className="rps-result-hand">
                <HandIcon move={winningMove} />
              </span>
              <span className="rps-result-medal">{summary.winner === 'player' ? '胜' : '负'}</span>
            </div>
            <h2 className="rps-result-title" data-testid="result-title">
              {summary.winner === 'player' ? '你赢下了对决！' : '对手赢下了对决'}
            </h2>
            <p className="rps-result-sub">{resultSubtitle(summary)}</p>

            <div className="rps-result-stats" data-testid="result-stats">
              <div className="rps-result-stat">
                <span>回合数</span>
                <b data-testid="result-rounds">{summary.rounds}</b>
              </div>
              <div className="rps-result-stat">
                <span>你 : 对手</span>
                <b data-testid="result-scoreline">
                  {summary.roundWins} : {summary.roundLosses}
                </b>
              </div>
              <div className="rps-result-stat">
                <span>本场得分</span>
                <b data-testid="result-points">{summary.score}</b>
              </div>
              <div className="rps-result-stat">
                <span>当前连胜</span>
                <b data-testid="result-streak">{summary.streakAfter}</b>
              </div>
              <div className="rps-result-stat">
                <span>最高连胜</span>
                <b data-testid="result-best-streak">{difficultyStats.bestStreak}</b>
              </div>
              <div className="rps-result-stat">
                <span>{diffInfo.label}胜率</span>
                <b data-testid="result-win-rate">{formatWinRate(difficultyStats)}</b>
              </div>
            </div>

            <p className="rps-result-extra" data-testid="result-extra">
              {summary.bonus > 0
                ? `含连胜奖励 +${summary.bonus}`
                : `回合得分 ${summary.roundPoints}`}
              {summary.draws > 0 ? ` · 平局 ${summary.draws} 回合` : ''}
              {summary.peeksUsed > 0 ? ' · 看穿 ×1' : ''}
              {summary.timedOuts > 0 ? ` · 超时 ${summary.timedOuts} 次` : ''}
            </p>

            <div className="rps-result-actions">
              <button
                type="button"
                className="rps-result-primary"
                data-testid="result-again"
                autoFocus
                onClick={handleAgain}
              >
                再来一局
              </button>
              <button
                type="button"
                className="rps-result-secondary"
                data-testid="result-view"
                onClick={dismissOverlay}
              >
                查看拳台
              </button>
            </div>
          </div>
        </div>
      )}

      <p className="rps-sr" role="status" aria-live="polite">
        {liveText}
      </p>
    </div>
  );
}
