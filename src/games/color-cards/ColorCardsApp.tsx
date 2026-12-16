import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import {
  AI,
  COLORS,
  COLOR_HEX,
  COLOR_LABELS,
  DIFFICULTIES,
  HUMAN,
  cardLabel,
  chooseAiMove,
  createGame,
  drawCard,
  isPlayableCard,
  passAfterDraw,
  playCard,
  recordResult,
  sanitizeSettings,
  sanitizeStats,
  topCard,
  type ActionFailure,
  type Card,
  type CardColor,
  type ColorCardsSettings,
  type ColorCardsStats,
  type Difficulty,
  type GameState,
  type Player,
  type PlayOutcome,
} from './engine';

const store = storage.game('color-cards');
const SETTINGS_KEY = 'settings';
const STATS_KEY = 'stats';

const AI_THINK_MIN_MS = 560;
const AI_THINK_EXTRA_MS = 320;

interface Notice {
  text: string;
  tone: 'info' | 'warn' | 'good';
}

function loadSettings(): ColorCardsSettings {
  return sanitizeSettings(store.get<unknown>(SETTINGS_KEY, null));
}

function loadStats(): ColorCardsStats {
  return sanitizeStats(store.get<unknown>(STATS_KEY, null));
}

function failureText(reason: ActionFailure | null): string {
  switch (reason) {
    case 'not-your-turn':
      return '还没轮到你，稍等电脑行动。';
    case 'invalid-card':
      return '这张牌需要与当前颜色、数字或功能相同。';
    case 'must-play-drawn':
      return '本回合已抽牌，只能打出抽到的牌，或结束回合。';
    case 'need-color':
      return '请先选择一种新颜色。';
    case 'cannot-draw':
      return '本回合已经抽过牌了。';
    case 'no-draw':
      return '只有抽牌之后才能结束回合。';
    case 'game-over':
      return '本局已经结束，点「再来一局」继续。';
    case 'card-not-found':
      return '没有找到这张牌。';
    default:
      return '这一步现在不能执行。';
  }
}

function describePlay(outcome: PlayOutcome, actor: Player): string {
  const who = actor === HUMAN ? '你' : '电脑';
  const label = outcome.card ? cardLabel(outcome.card) : '一张牌';
  if (outcome.winner !== null) {
    return outcome.winner === HUMAN
      ? `你打出「${label}」，手牌清空，获胜！`
      : `电脑打出「${label}」，你输掉了本局。`;
  }
  const victim = actor === HUMAN ? '电脑' : '你';
  let text = `${who}打出「${label}」`;
  if (outcome.chosenColor) text += `，指定${COLOR_LABELS[outcome.chosenColor]}色`;
  if (outcome.card?.kind === 'reverse') text += '，反转生效（两人对局等同跳过）';
  if (outcome.opponentDraw > 0) {
    text += `，${victim}抽 ${outcome.opponentDraw} 张并被跳过`;
  } else if (outcome.skipped && outcome.card?.kind !== 'reverse') {
    text += `，${victim}被跳过`;
  }
  if (outcome.extraTurn) text += actor === HUMAN ? '，你继续出牌。' : '，电脑继续出牌。';
  else text += actor === HUMAN ? '，轮到电脑。' : '，轮到你。';
  return text;
}

function CornerGlyph({ card }: { card: Card }) {
  switch (card.kind) {
    case 'number':
      return <>{card.value ?? 0}</>;
    case 'skip':
      return <>⊘</>;
    case 'reverse':
      return <>⇄</>;
    case 'draw2':
      return <>+2</>;
    case 'wild':
      return <>★</>;
    case 'wild4':
      return <>+4</>;
  }
}

function CardCenter({ card }: { card: Card }) {
  switch (card.kind) {
    case 'number':
      return <span className="cc-card-value">{card.value ?? 0}</span>;
    case 'skip':
      return (
        <svg className="cc-card-glyph" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
          <circle cx="24" cy="24" r="15" fill="none" stroke="currentColor" strokeWidth="4.5" />
          <line
            x1="13.5"
            y1="34.5"
            x2="34.5"
            y2="13.5"
            stroke="currentColor"
            strokeWidth="4.5"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'reverse':
      return (
        <svg className="cc-card-glyph" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
          <path
            d="M11 19h20a7 7 0 0 1 0 14H20"
            fill="none"
            stroke="currentColor"
            strokeWidth="4.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M19 12l-8 7 8 7z" fill="currentColor" />
          <path d="M29 26l8 7-8 7z" fill="currentColor" />
        </svg>
      );
    case 'draw2':
      return (
        <span className="cc-card-action">
          <span className="cc-card-plus">+2</span>
          <span className="cc-mini-stack" aria-hidden="true">
            <i />
            <i />
          </span>
        </span>
      );
    case 'wild':
      return <span className="cc-wild-wheel" aria-hidden="true" />;
    case 'wild4':
      return (
        <span className="cc-wild4">
          <span className="cc-wild-wheel" aria-hidden="true" />
          <span className="cc-wild4-label">+4</span>
        </span>
      );
  }
}

function CardFace({ card }: { card: Card }) {
  const tone =
    card.color !== null
      ? `cc-tone-${card.color}`
      : card.kind === 'wild4'
        ? 'cc-tone-wild4'
        : 'cc-tone-wild';
  return (
    <span className={`cc-card ${tone} cc-card--${card.kind}`}>
      <span className="cc-card-corner cc-card-corner--tl">
        <CornerGlyph card={card} />
      </span>
      <CardCenter card={card} />
      <span className="cc-card-corner cc-card-corner--br">
        <CornerGlyph card={card} />
      </span>
    </span>
  );
}

function CardBack({ mini = false }: { mini?: boolean }) {
  return (
    <span className={`cc-card-back${mini ? ' cc-card-back--mini' : ''}`} aria-hidden="true">
      <span className="cc-back-mark" />
    </span>
  );
}

function turnTextFor(game: GameState, thinking: boolean): string {
  if (game.status === 'finished') return game.winner === HUMAN ? '你获胜' : '电脑获胜';
  if (game.current === HUMAN) return game.drawUsed ? '请出牌或结束回合' : '轮到你出牌';
  return thinking ? '电脑思考中…' : '电脑回合';
}

export function ColorCardsApp() {
  const [game, setGame] = useState<GameState>(() => createGame());
  const [difficulty, setDifficulty] = useState<Difficulty>(() => loadSettings().difficulty);
  const [stats, setStats] = useState<ColorCardsStats>(loadStats);
  const [notice, setNotice] = useState<Notice>({
    text: '你先出牌：点击手牌，或点击牌堆抽牌。',
    tone: 'info',
  });
  const [colorPicker, setColorPicker] = useState<{ cardId: string } | null>(null);
  const statsRef = useRef(stats);
  const recordedRef = useRef(false);

  // Persist the result exactly once per finished game and play the outcome cue.
  useEffect(() => {
    if (game.status !== 'finished' || recordedRef.current) return;
    recordedRef.current = true;
    const humanWon = game.winner === HUMAN;
    const next = recordResult(statsRef.current, humanWon ? 'win' : 'loss');
    statsRef.current = next;
    setStats(next);
    store.set(STATS_KEY, next);
    sound.play(humanWon ? 'win' : 'lose');
  }, [game.status, game.winner]);

  const startNewGame = useCallback(() => {
    sound.play('click');
    recordedRef.current = false;
    setColorPicker(null);
    setGame(createGame());
    setNotice({ text: '新的一局开始，你先出牌。', tone: 'info' });
  }, []);

  const changeDifficulty = useCallback((next: Difficulty) => {
    const info = DIFFICULTIES.find((entry) => entry.id === next);
    sound.play('select');
    setDifficulty(next);
    store.set(SETTINGS_KEY, { difficulty: next });
    setNotice({
      text: `难度已切换为「${info?.label ?? next}」，电脑下一步起采用新策略。`,
      tone: 'info',
    });
  }, []);

  const applyPlay = useCallback((result: ReturnType<typeof playCard>, actor: Player) => {
    const { state, outcome } = result;
    if (!outcome.ok) {
      sound.play('error');
      setNotice({ text: failureText(outcome.reason), tone: 'warn' });
      return;
    }
    setGame(state);
    setColorPicker(null);
    setNotice({
      text: describePlay(outcome, actor),
      tone: outcome.winner === null ? 'info' : outcome.winner === HUMAN ? 'good' : 'warn',
    });
    if (state.status === 'finished') return;
    if (outcome.opponentDraw > 0) sound.play('hit');
    else if (outcome.card && outcome.card.kind !== 'number') sound.play('match');
    else sound.play('flip');
  }, []);

  const handleCardClick = useCallback(
    (card: Card) => {
      if (game.status !== 'playing') return;
      if (game.current !== HUMAN) {
        sound.play('error');
        setNotice({ text: '还没轮到你，稍等电脑行动。', tone: 'warn' });
        return;
      }
      if (game.drawUsed && card.id !== game.drawnCardId) {
        sound.play('error');
        setNotice({
          text: '本回合已抽牌，只能打出抽到的牌，或结束回合。',
          tone: 'warn',
        });
        return;
      }
      if (!isPlayableCard(game, card)) {
        sound.play('error');
        setNotice({
          text: `「${cardLabel(card)}」现在不能出：需要${COLOR_LABELS[game.activeColor]}色、相同数字或相同功能。`,
          tone: 'warn',
        });
        return;
      }
      if (card.color === null) {
        sound.play('select');
        setColorPicker({ cardId: card.id });
        return;
      }
      applyPlay(playCard(game, HUMAN, card.id), HUMAN);
    },
    [applyPlay, game],
  );

  const handleDraw = useCallback(() => {
    if (game.status !== 'playing') return;
    if (game.current !== HUMAN) {
      sound.play('error');
      setNotice({ text: '还没轮到你，稍等电脑行动。', tone: 'warn' });
      return;
    }
    if (game.drawUsed) {
      sound.play('error');
      setNotice({ text: '本回合已经抽过牌了，可以出牌或结束回合。', tone: 'warn' });
      return;
    }
    const result = drawCard(game, HUMAN);
    if (!result.outcome.ok) {
      sound.play('error');
      setNotice({ text: failureText(result.outcome.reason), tone: 'warn' });
      return;
    }
    sound.play('move');
    setGame(result.state);
    setColorPicker(null);
    const card = result.outcome.card;
    if (!card) {
      setNotice({ text: '牌堆和弃牌堆都空了，本回合直接跳过。', tone: 'warn' });
    } else if (result.outcome.playable) {
      setNotice({
        text: `你抽到「${cardLabel(card)}」，可以立即打出，也可以结束回合。`,
        tone: 'good',
      });
    } else {
      setNotice({ text: `你抽到「${cardLabel(card)}」，无法打出，回合结束。`, tone: 'info' });
    }
  }, [game]);

  const handlePass = useCallback(() => {
    const result = passAfterDraw(game, HUMAN);
    if (!result.outcome.ok) {
      sound.play('error');
      setNotice({ text: failureText(result.outcome.reason), tone: 'warn' });
      return;
    }
    sound.play('click');
    setGame(result.state);
    setNotice({ text: '你结束了本回合。', tone: 'info' });
  }, [game]);

  const chooseColor = useCallback(
    (color: CardColor) => {
      if (!colorPicker) return;
      sound.play('click');
      applyPlay(playCard(game, HUMAN, colorPicker.cardId, color), HUMAN);
    },
    [applyPlay, colorPicker, game],
  );

  const cancelColor = useCallback(() => {
    sound.play('click');
    setColorPicker(null);
  }, []);

  // AI turn: think, play a legal card, otherwise draw once; pass when the draw cannot help.
  useEffect(() => {
    if (game.status !== 'playing' || game.current !== AI) {
      return;
    }
    const delay = AI_THINK_MIN_MS + Math.floor(Math.random() * AI_THINK_EXTRA_MS);
    const timer = window.setTimeout(() => {
      const move = chooseAiMove(game, difficulty);
      if (move) {
        applyPlay(playCard(game, AI, move.cardId, move.chosenColor ?? undefined), AI);
        return;
      }
      if (game.drawUsed) {
        const passed = passAfterDraw(game, AI);
        if (passed.outcome.ok) setGame(passed.state);
        sound.play('click');
        setNotice({ text: '电脑没有可出的牌，选择结束回合。', tone: 'info' });
        return;
      }
      const result = drawCard(game, AI);
      if (!result.outcome.ok) return;
      setGame(result.state);
      sound.play('move');
      if (result.outcome.card && result.outcome.playable) {
        setNotice({ text: '电脑抽了一张牌，正在考虑…', tone: 'info' });
      } else {
        setNotice({ text: '电脑抽牌后无法打出，轮到你。', tone: 'info' });
      }
    }, delay);
    return () => window.clearTimeout(timer);
  }, [applyPlay, difficulty, game]);

  // Keyboard shortcuts: D draws, R restarts, Escape closes the colour picker.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      if (colorPicker) {
        if (event.key === 'Escape') {
          event.preventDefault();
          sound.play('click');
          setColorPicker(null);
        }
        return;
      }
      if (event.key === 'd' || event.key === 'D') {
        event.preventDefault();
        handleDraw();
      } else if (event.key === 'r' || event.key === 'R') {
        event.preventDefault();
        startNewGame();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [colorPicker, handleDraw, startNewGame]);

  const top = topCard(game);
  const hand = game.hands[HUMAN];
  const aiCount = game.hands[AI].length;
  const aiBacks = Math.min(aiCount, 10);
  const canAct = game.status === 'playing' && game.current === HUMAN;
  const canDrawNow = canAct && !game.drawUsed;
  const thinking = game.status === 'playing' && game.current === AI;
  const pendingCard = colorPicker
    ? (hand.find((card) => card.id === colorPicker.cardId) ?? null)
    : null;
  const turnText = turnTextFor(game, thinking);

  return (
    <div className="cc-root" data-testid="color-cards-root">
      <header className="cc-topbar">
        <div className="cc-brand">
          <span className="cc-logo" aria-hidden="true" />
          <div className="cc-brand-text">
            <h1 className="cc-title">色彩牌对战</h1>
            <span className="cc-subtitle">COLOR CARDS</span>
          </div>
        </div>

        <div className="cc-actions">
          <button
            type="button"
            className="cc-icon-btn"
            onClick={startNewGame}
            aria-label="重新开始"
            title="重新开始（R）"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path
                d="M20 11a8 8 0 1 0-2.6 6.9M20 5v6h-6"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>

        <div className="cc-difficulty" role="group" aria-label="电脑难度">
          {DIFFICULTIES.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className={`cc-diff-btn${difficulty === entry.id ? ' is-active' : ''}`}
              aria-pressed={difficulty === entry.id}
              title={entry.hint}
              data-difficulty={entry.id}
              onClick={() => changeDifficulty(entry.id)}
            >
              {entry.label}
            </button>
          ))}
        </div>

        <div
          className="cc-record"
          data-testid="record"
          aria-label={`战绩：胜 ${stats.wins} 场，负 ${stats.losses} 场`}
        >
          <span className="cc-record-item">
            <i className="cc-record-dot is-win" aria-hidden="true" />胜 <b>{stats.wins}</b>
          </span>
          <span className="cc-record-item">
            <i className="cc-record-dot is-loss" aria-hidden="true" />负 <b>{stats.losses}</b>
          </span>
        </div>
      </header>

      <section className="cc-table">
        <div className="cc-opponent" data-testid="ai-area">
          <div className="cc-opponent-head">
            <span className="cc-avatar" aria-hidden="true">
              AI
            </span>
            <span className="cc-opponent-name">电脑</span>
            <span className={`cc-thinking${thinking ? ' is-on' : ''}`}>
              <i aria-hidden="true" />
              {thinking ? '思考中…' : '等待中'}
            </span>
            <span className="cc-chip">{aiCount} 张</span>
          </div>
          <div
            className="cc-opponent-hand"
            aria-label={`电脑有 ${aiCount} 张手牌`}
            data-testid="ai-hand"
          >
            {Array.from({ length: aiBacks }, (_, index) => {
              const offset = index - (aiBacks - 1) / 2;
              return (
                <span
                  key={index}
                  className="cc-ai-card"
                  style={{
                    zIndex: index,
                    transform: `rotate(${offset * 3.2}deg) translateY(${Math.abs(offset) * 1.3}px)`,
                  }}
                >
                  <CardBack mini />
                </span>
              );
            })}
            {aiCount > 0 && <span className="cc-ai-count">×{aiCount}</span>}
          </div>
        </div>

        <div className="cc-center">
          <div className="cc-piles">
            <button
              type="button"
              className={`cc-draw-btn${canDrawNow ? ' is-ready' : ''}`}
              onClick={handleDraw}
              disabled={!canDrawNow}
              aria-label={`牌堆，剩 ${game.deck.length} 张，点击抽牌`}
              data-testid="draw-pile"
            >
              <CardBack />
              <span className="cc-deck-count" data-testid="deck-count">
                {game.deck.length}
              </span>
              <span className="cc-draw-label">摸牌</span>
            </button>

            <div
              className="cc-discard-wrap"
              style={{ '--cc-active': COLOR_HEX[game.activeColor] } as CSSProperties}
            >
              <div
                key={top.id}
                className="cc-discard-card"
                data-testid="discard-top"
                data-card-id={top.id}
                data-card-kind={top.kind}
              >
                <CardFace card={top} />
              </div>
              <span
                className="cc-active-pip"
                style={{ background: COLOR_HEX[game.activeColor] }}
                data-testid="active-color"
                data-color={game.activeColor}
                title={`当前颜色：${COLOR_LABELS[game.activeColor]}色`}
              />
            </div>
          </div>

          <div
            className={`cc-turn${canAct ? ' is-player' : ''}${thinking ? ' is-thinking' : ''}`}
            data-testid="turn-status"
            data-current={game.current}
          >
            <i className="cc-turn-dot" aria-hidden="true" />
            <span>{turnText}</span>
            <span className="cc-turn-color">
              <i style={{ background: COLOR_HEX[game.activeColor] }} aria-hidden="true" />
              {COLOR_LABELS[game.activeColor]}色
            </span>
          </div>

          <p
            className={`cc-notice cc-notice--${notice.tone}`}
            role="status"
            aria-live="polite"
            data-testid="notice"
          >
            {notice.text}
          </p>

          {canAct && game.drawUsed && (
            <div className="cc-draw-actions" data-testid="draw-actions">
              <span>抽到的牌已加入手牌</span>
              <button type="button" className="cc-btn cc-btn--ghost" onClick={handlePass}>
                结束回合
              </button>
            </div>
          )}
        </div>

        <div className="cc-player">
          <div className="cc-player-head">
            <span className="cc-player-label">你的手牌</span>
            <span className="cc-chip" data-testid="hand-count">
              {hand.length} 张
            </span>
            <span className="cc-active-note">
              <i style={{ background: COLOR_HEX[game.activeColor] }} aria-hidden="true" />
              当前 {COLOR_LABELS[game.activeColor]}色
            </span>
          </div>
          <div className="cc-hand-scroll" data-testid="player-hand">
            <div className="cc-hand">
              {hand.map((card) => {
                let playable = canAct && isPlayableCard(game, card);
                if (game.drawUsed) playable = playable && card.id === game.drawnCardId;
                const isDrawn = game.drawUsed && card.id === game.drawnCardId;
                return (
                  <button
                    key={card.id}
                    type="button"
                    className={`cc-card-slot${playable ? ' is-playable' : ''}${
                      isDrawn ? ' is-drawn' : ''
                    }`}
                    onClick={() => handleCardClick(card)}
                    data-card-id={card.id}
                    data-card-kind={card.kind}
                    data-playable={playable}
                    aria-label={`${cardLabel(card)}${playable ? '，可以打出' : '，暂时不能打出'}`}
                  >
                    <CardFace card={card} />
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {colorPicker && (
        <div
          className="cc-overlay"
          role="presentation"
          onClick={cancelColor}
          data-testid="color-overlay"
        >
          <div
            className="cc-dialog cc-color-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="cc-color-title"
            onClick={(event) => event.stopPropagation()}
            data-testid="color-dialog"
          >
            <h2 id="cc-color-title">选择新颜色</h2>
            <p className="cc-color-hint">
              {pendingCard
                ? `你打出了「${cardLabel(pendingCard)}」，接下来需要匹配所选颜色`
                : '选择接下来需要匹配的颜色'}
            </p>
            <div className="cc-color-grid">
              {COLORS.map((color, index) => (
                <button
                  key={color}
                  type="button"
                  className={`cc-color-choice cc-color-choice--${color}`}
                  onClick={() => chooseColor(color)}
                  autoFocus={index === 0}
                  data-color={color}
                  aria-label={`选择${COLOR_LABELS[color]}色`}
                >
                  <span className="cc-color-swatch" aria-hidden="true" />
                  <span>{COLOR_LABELS[color]}色</span>
                </button>
              ))}
            </div>
            <button type="button" className="cc-text-btn" onClick={cancelColor}>
              取消
            </button>
          </div>
        </div>
      )}

      {game.status === 'finished' && (
        <div
          className="cc-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cc-result-title"
          data-testid="result-overlay"
        >
          <div className={`cc-dialog cc-result${game.winner === HUMAN ? ' is-win' : ' is-loss'}`}>
            <span className="cc-result-kicker">{game.winner === HUMAN ? 'VICTORY' : 'DEFEAT'}</span>
            <h2 id="cc-result-title">{game.winner === HUMAN ? '你赢了！' : '电脑获胜'}</h2>
            <p className="cc-result-copy">
              {game.winner === HUMAN
                ? '最后一张牌漂亮收尾，整桌色彩归你。'
                : '手牌被对手先出完了，换个策略再来一局。'}
            </p>
            <div className="cc-result-stats" data-testid="result-stats">
              <span>
                <b>{stats.wins}</b> 胜
              </span>
              <span>
                <b>{stats.losses}</b> 负
              </span>
              <span>
                <b>{game.turn}</b> 步
              </span>
            </div>
            <button
              type="button"
              className="cc-btn cc-btn--primary"
              onClick={startNewGame}
              autoFocus
            >
              再来一局
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
