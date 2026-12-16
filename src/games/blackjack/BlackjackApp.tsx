import { useCallback, useEffect, useRef, useState } from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import {
  CHIP_VALUES,
  MIN_BET,
  STARTING_BALANCE,
  SUIT_SYMBOLS,
  addBet,
  applySettlement,
  canDeal,
  canDouble,
  canHit,
  cardLabel,
  clearBet,
  createGame,
  deal,
  dealerStep,
  double,
  formatChips,
  handValue,
  handValueLabel,
  hit,
  isBlackjack,
  isRedSuit,
  nextRound,
  rankLabel,
  resetBankroll,
  sanitizeProfile,
  stand,
  withBalance,
  type ActionFailure,
  type BlackjackProfile,
  type Card,
  type GameState,
  type HandResult,
  type Settlement,
} from './engine';

const store = storage.game('blackjack');
const PROFILE_KEY = 'profile';
const DEALER_STEP_MS = 520;

interface Notice {
  text: string;
  tone: 'info' | 'good' | 'warn';
}

const HISTORY_LABELS: Record<HandResult, string> = {
  blackjack: 'Blackjack',
  win: '胜',
  push: '和',
  loss: '负',
};

function loadProfile(): BlackjackProfile {
  return sanitizeProfile(store.get<unknown>(PROFILE_KEY, null));
}

function failureText(reason: ActionFailure | null): string {
  switch (reason) {
    case 'wrong-phase':
      return '当前阶段不能执行这个操作。';
    case 'invalid-amount':
      return '下注金额无效。';
    case 'insufficient-chips':
      return '筹码不够，先换个面额或清空下注。';
    case 'bet-too-small':
      return `至少下注 ${MIN_BET} 筹码。`;
    case 'no-bet':
      return '先点筹码下注，再发牌。';
    case 'cannot-hit':
      return '当前不能再要牌。';
    case 'cannot-double':
      return '只有首两张牌、且余额足够时才能加倍。';
    case 'shoe-empty':
      return '牌靴空了，请重新开始一局。';
    case 'not-broke':
      return '余额还够继续下注，暂时不用重置。';
    default:
      return '这一步现在不能执行。';
  }
}

interface ResultCopy {
  kicker: string;
  title: string;
  detail: string;
}

function resultCopy(settlement: Settlement): ResultCopy {
  const detail = `你 ${settlement.playerTotal} · 庄家 ${settlement.dealerTotal}`;
  if (settlement.result === 'blackjack') {
    return { kicker: 'BLACKJACK', title: 'Blackjack！3:2 赔付', detail };
  }
  if (settlement.result === 'push') {
    return {
      kicker: 'PUSH',
      title: settlement.playerBlackjack ? '双方 Blackjack，平局' : '平局，退回注码',
      detail,
    };
  }
  if (settlement.result === 'win') {
    return settlement.dealerBust
      ? { kicker: 'DEALER BUST', title: '庄家爆牌，你赢了', detail }
      : { kicker: 'YOU WIN', title: '你赢了', detail };
  }
  if (settlement.playerBust) {
    return { kicker: 'BUST', title: '爆牌了', detail };
  }
  if (settlement.dealerBlackjack) {
    return { kicker: 'DEALER BLACKJACK', title: '庄家 Blackjack', detail };
  }
  return { kicker: 'DEALER WINS', title: '庄家赢', detail };
}

function resultTone(settlement: Settlement): string {
  if (settlement.result === 'blackjack') return 'blackjack';
  if (settlement.result === 'win') return 'win';
  if (settlement.result === 'push') return 'push';
  return 'loss';
}

function settlementNotice(settlement: Settlement): Notice {
  if (settlement.result === 'blackjack') {
    return {
      text: `Blackjack！按 3:2 赔付，赢得 ${formatChips(settlement.net)} 筹码。`,
      tone: 'good',
    };
  }
  if (settlement.result === 'win') {
    return {
      text: settlement.dealerBust
        ? `庄家 ${settlement.dealerTotal} 点爆牌，你赢得 ${formatChips(settlement.net)} 筹码。`
        : `你的 ${settlement.playerTotal} 点胜过庄家，赢得 ${formatChips(settlement.net)} 筹码。`,
      tone: 'good',
    };
  }
  if (settlement.result === 'push') {
    return { text: `双方 ${settlement.playerTotal} 点，平局，注码已退回。`, tone: 'info' };
  }
  if (settlement.playerBust) {
    return {
      text: `你 ${settlement.playerTotal} 点爆牌，本局失去 ${formatChips(settlement.bet)} 筹码。`,
      tone: 'warn',
    };
  }
  if (settlement.dealerBlackjack) {
    return { text: '庄家首两张就是 Blackjack，本局失利。', tone: 'warn' };
  }
  return {
    text: `庄家 ${settlement.dealerTotal} 点，你 ${settlement.playerTotal} 点，本局失利。`,
    tone: 'warn',
  };
}

function playSettlementCue(settlement: Settlement): void {
  if (settlement.result === 'blackjack') sound.play('score');
  else if (settlement.result === 'win') sound.play('win');
  else if (settlement.result === 'push') sound.play('tick');
  else sound.play('lose');
}

function PlayingCard({ card, index }: { card: Card; index: number }) {
  const red = isRedSuit(card.suit);
  return (
    <span
      className={`bj-card ${card.faceUp ? 'is-up' : 'is-down'} ${red ? 'is-red' : 'is-black'}`}
      style={{ zIndex: index }}
      role="img"
      aria-label={card.faceUp ? cardLabel(card) : '庄家暗牌'}
      data-rank={card.faceUp ? card.rank : 'hidden'}
    >
      <span className="bj-card-inner" aria-hidden="true">
        <span className="bj-card-face">
          <span className="bj-card-pinstripe" />
          <span className="bj-corner bj-corner--tl">
            <b>{rankLabel(card.rank)}</b>
            <i>{SUIT_SYMBOLS[card.suit]}</i>
          </span>
          <span className="bj-card-center">
            <span className="bj-card-ring" />
            <span className="bj-card-big-rank">{rankLabel(card.rank)}</span>
            <span className="bj-card-big-suit">{SUIT_SYMBOLS[card.suit]}</span>
            {card.rank >= 11 && <span className="bj-card-crown" />}
            {card.rank === 1 && <span className="bj-card-ace-spark" />}
          </span>
          <span className="bj-corner bj-corner--br">
            <b>{rankLabel(card.rank)}</b>
            <i>{SUIT_SYMBOLS[card.suit]}</i>
          </span>
          <span className="bj-card-sheen" />
        </span>
        <span className="bj-card-back">
          <span className="bj-back-frame">
            <span className="bj-back-mark">21</span>
          </span>
        </span>
      </span>
    </span>
  );
}

export function BlackjackApp() {
  const [profile, setProfile] = useState<BlackjackProfile>(loadProfile);
  const [game, setGame] = useState<GameState>(() => {
    const saved = loadProfile();
    return createGame({ bankroll: saved.bankroll, bestBalance: saved.bestBalance });
  });
  const [notice, setNotice] = useState<Notice>({
    text: '选择筹码下注，然后点「发牌」开始。',
    tone: 'info',
  });
  const profileRef = useRef(profile);
  const settledRef = useRef<Settlement | null>(null);

  const commit = useCallback((next: GameState) => {
    setGame(next);
    const updated = next.settlement
      ? applySettlement(profileRef.current, next.settlement, next.bankroll)
      : withBalance(profileRef.current, next.bankroll, next.bestBalance);
    profileRef.current = updated;
    setProfile(updated);
    // Persist settled rounds, refills and clean betting states. A live stake stays in memory
    // only, so refreshing mid-hand restores the previously saved balance instead of losing it.
    if (next.settlement || (next.phase === 'betting' && next.bet === 0)) {
      store.set(PROFILE_KEY, updated);
    }
  }, []);

  // Announce and voice each settlement exactly once; the profile is already committed above.
  useEffect(() => {
    const settlement = game.settlement;
    if (!settlement || settledRef.current === settlement) return;
    settledRef.current = settlement;
    setNotice(settlementNotice(settlement));
    playSettlementCue(settlement);
  }, [game.settlement]);

  const handleBet = useCallback(
    (amount: number) => {
      const result = addBet(game, amount);
      if (!result.ok) {
        sound.play('error');
        setNotice({ text: failureText(result.reason), tone: 'warn' });
        return;
      }
      sound.play('click');
      commit(result.state);
      setNotice({
        text: `押上 ${formatChips(amount)} 筹码，当前下注 ${formatChips(result.state.bet)}。`,
        tone: 'info',
      });
    },
    [commit, game],
  );

  const handleClearBet = useCallback(() => {
    const result = clearBet(game);
    if (!result.ok) {
      sound.play('error');
      setNotice({ text: failureText(result.reason), tone: 'warn' });
      return;
    }
    sound.play('click');
    commit(result.state);
    setNotice({ text: '已取回注码，重新选择筹码下注。', tone: 'info' });
  }, [commit, game]);

  const handleDeal = useCallback(() => {
    const result = deal(game);
    if (!result.ok) {
      sound.play('error');
      setNotice({ text: failureText(result.reason), tone: 'warn' });
      return;
    }
    sound.play('flip');
    commit(result.state);
    if (!result.state.settlement) {
      setNotice({
        text: result.state.shoeReshuffled
          ? '牌靴重新洗牌，发牌完成：要牌、停牌或加倍。'
          : '发牌完成：要牌、停牌或加倍。',
        tone: 'info',
      });
    }
  }, [commit, game]);

  const handleHit = useCallback(() => {
    const result = hit(game);
    if (!result.ok) {
      sound.play('error');
      setNotice({ text: failureText(result.reason), tone: 'warn' });
      return;
    }
    sound.play('select');
    commit(result.state);
    if (!result.state.settlement) {
      setNotice({
        text: `你要了一张牌，当前 ${handValueLabel(result.state.player)}。`,
        tone: 'info',
      });
    }
  }, [commit, game]);

  const handleStand = useCallback(() => {
    const result = stand(game);
    if (!result.ok) {
      sound.play('error');
      setNotice({ text: failureText(result.reason), tone: 'warn' });
      return;
    }
    sound.play('tick');
    commit(result.state);
    setNotice({ text: '你选择停牌，庄家翻开暗牌。', tone: 'info' });
  }, [commit, game]);

  const handleDouble = useCallback(() => {
    const result = double(game);
    if (!result.ok) {
      sound.play('error');
      setNotice({ text: failureText(result.reason), tone: 'warn' });
      return;
    }
    sound.play('select');
    commit(result.state);
    if (!result.state.settlement) {
      setNotice({
        text: `加倍成功，下注 ${formatChips(result.state.bet)}，你拿到一张牌：${handValueLabel(
          result.state.player,
        )}。`,
        tone: 'info',
      });
    }
  }, [commit, game]);

  const handleNextRound = useCallback(() => {
    const result = nextRound(game);
    if (!result.ok) {
      sound.play('error');
      setNotice({ text: failureText(result.reason), tone: 'warn' });
      return;
    }
    sound.play('click');
    commit(result.state);
    setNotice({
      text:
        result.state.bankroll < MIN_BET
          ? '余额不足，点「重置筹码」继续。'
          : '选择筹码下注，开始下一局。',
      tone: result.state.bankroll < MIN_BET ? 'warn' : 'info',
    });
  }, [commit, game]);

  const handleReset = useCallback(() => {
    let base = game;
    if (base.phase === 'settled') {
      const advanced = nextRound(base);
      if (advanced.ok) base = advanced.state;
    }
    const result = resetBankroll(base);
    if (!result.ok) {
      sound.play('error');
      setNotice({ text: failureText(result.reason), tone: 'warn' });
      return;
    }
    sound.play('powerup');
    commit(result.state);
    setNotice({
      text: `筹码已重置为 ${formatChips(STARTING_BALANCE)} 虚拟筹码。`,
      tone: 'good',
    });
  }, [commit, game]);

  // Dealer turn: one visible step every few hundred milliseconds until 17+ or a bust.
  useEffect(() => {
    if (game.phase !== 'dealer') return;
    const timer = window.setTimeout(() => {
      const result = dealerStep(game);
      if (!result.ok) return;
      if (!result.state.settlement) {
        sound.play('flip');
        setNotice({
          text: `庄家补牌：${handValueLabel(result.state.dealer)}。`,
          tone: 'info',
        });
      }
      commit(result.state);
    }, DEALER_STEP_MS);
    return () => window.clearTimeout(timer);
  }, [commit, game]);

  // Keyboard shortcuts: H hit, B (or S) stand, D double, Enter deals / starts the next round.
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
      const key = event.key.toLowerCase();
      const onButton = target instanceof HTMLElement && target.closest('button') !== null;
      if (game.phase === 'betting') {
        if ((key === 'enter' || key === ' ') && !onButton) {
          event.preventDefault();
          handleDeal();
        }
      } else if (game.phase === 'player') {
        if (key === 'h') {
          event.preventDefault();
          handleHit();
        } else if (key === 'b' || key === 's') {
          event.preventDefault();
          handleStand();
        } else if (key === 'd') {
          event.preventDefault();
          handleDouble();
        }
      } else if (game.phase === 'settled') {
        if ((key === 'enter' || key === ' ' || key === 'n') && !onButton) {
          event.preventDefault();
          handleNextRound();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [game.phase, handleDeal, handleDouble, handleHit, handleNextRound, handleStand]);

  const playerTotal = handValue(game.player);
  const dealerTotal = handValue(game.dealer);
  const holeHidden = game.dealer.some((card) => !card.faceUp);
  const dealerUpCard = game.dealer[0] ?? null;
  const dealerShown =
    holeHidden && dealerUpCard ? handValue([dealerUpCard]).total : dealerTotal.total;
  const playerBust = playerTotal.total > 21;
  const dealerBust = dealerTotal.total > 21;
  const natural = isBlackjack(game.player);
  const canDoubleNow = canDouble(game);
  const canHitNow = canHit(game);
  const canRefill =
    game.bankroll < MIN_BET && (game.phase === 'betting' || game.phase === 'settled');
  const bestBalance = Math.max(profile.bestBalance, game.bestBalance);
  const settlement = game.settlement;
  const copy = settlement ? resultCopy(settlement) : null;
  const dealerAria =
    game.dealer.length === 0
      ? '庄家暂无手牌'
      : holeHidden && dealerUpCard
        ? `庄家明牌 ${cardLabel(dealerUpCard)}，暗牌未翻开`
        : `庄家手牌 ${game.dealer.map(cardLabel).join('、')}，${handValueLabel(game.dealer)}`;
  const playerAria =
    game.player.length === 0
      ? '你还没有手牌'
      : `你的手牌 ${game.player.map(cardLabel).join('、')}，${handValueLabel(game.player)}`;
  const winnerText =
    settlement === null
      ? ''
      : settlement.result === 'loss'
        ? `失去 ${formatChips(settlement.bet)}`
        : `收回 ${formatChips(settlement.payout)}`;

  return (
    <div className="bj-root" data-testid="blackjack-root" data-phase={game.phase}>
      <header className="bj-topbar">
        <div className="bj-brand">
          <span className="bj-logo" aria-hidden="true">
            <i>21</i>
          </span>
          <div className="bj-brand-text">
            <h1 className="bj-title">21 点</h1>
            <span className="bj-subtitle">BLACKJACK · 仅虚拟筹码</span>
          </div>
        </div>

        <div className="bj-wallet" aria-label="筹码信息">
          <span className="bj-wallet-item">
            <i>余额</i>
            <b data-testid="balance">{formatChips(game.bankroll)}</b>
          </span>
          <span className="bj-wallet-item">
            <i>下注</i>
            <b data-testid="bet">{formatChips(game.bet)}</b>
          </span>
          <span className="bj-wallet-item bj-wallet-item--best">
            <i>最佳</i>
            <b data-testid="best">{formatChips(bestBalance)}</b>
          </span>
        </div>
      </header>

      <div className="bj-record" data-testid="stats">
        <span>
          局 <b>{profile.rounds}</b>
        </span>
        <span>
          胜 <b>{profile.wins}</b>
        </span>
        <span>
          负 <b>{profile.losses}</b>
        </span>
        <span>
          和 <b>{profile.pushes}</b>
        </span>
        <span>
          21点 <b>{profile.blackjacks}</b>
        </span>
        {profile.history.length > 0 && (
          <span className="bj-history" aria-label="最近战绩" data-testid="history">
            {profile.history.map((result, index) => (
              <i
                key={`${result}-${index}`}
                className={`bj-history-dot is-${result}`}
                title={HISTORY_LABELS[result]}
              />
            ))}
          </span>
        )}
      </div>

      <section className="bj-table" aria-label="21 点牌桌">
        <div className="bj-dealer-zone">
          <div className="bj-zone-head">
            <span className="bj-zone-badge">庄家</span>
            <span
              className={`bj-score${dealerBust ? ' is-bust' : ''}${holeHidden ? ' is-hidden' : ''}`}
              data-testid="dealer-score"
            >
              {game.dealer.length === 0
                ? '—'
                : holeHidden
                  ? `${dealerShown} + ?`
                  : handValueLabel(game.dealer)}
            </span>
            <span className="bj-zone-note">17 点停牌</span>
          </div>
          <div
            className={`bj-hand${game.dealer.length > 4 ? ' is-crowded' : ''}`}
            data-testid="dealer-hand"
            aria-label={dealerAria}
          >
            {game.dealer.map((card, index) => (
              <PlayingCard key={card.id} card={card} index={index} />
            ))}
            {game.dealer.length === 0 && <span className="bj-card-ghost">等待发牌</span>}
          </div>
        </div>

        <div className="bj-middle">
          <div className="bj-shoe" aria-label={`牌靴剩余 ${game.shoe.length} 张`}>
            <span className="bj-shoe-card bj-shoe-card--back" aria-hidden="true" />
            <span className="bj-shoe-card bj-shoe-card--front" aria-hidden="true" />
            <span className="bj-shoe-count" data-testid="shoe-count">
              {game.shoe.length}
            </span>
          </div>

          <div className="bj-center-copy">
            <p
              className={`bj-notice is-${notice.tone}`}
              role="status"
              aria-live="polite"
              data-testid="notice"
            >
              {notice.text}
            </p>
            {settlement && copy && (
              <div
                className={`bj-result is-${resultTone(settlement)}`}
                data-testid="result"
                data-result={settlement.result}
                role="status"
              >
                <span className="bj-result-kicker">{copy.kicker}</span>
                <strong className="bj-result-title">{copy.title}</strong>
                <span className="bj-result-detail">{copy.detail}</span>
                <span
                  className={`bj-result-net${settlement.net < 0 ? ' is-down' : ' is-up'}`}
                  data-testid="result-net"
                >
                  {settlement.net >= 0 ? '+' : '−'}
                  {formatChips(Math.abs(settlement.net))}
                </span>
                <span className="bj-result-payout">{winnerText}</span>
              </div>
            )}
          </div>
        </div>

        <div className="bj-player-zone">
          <div className="bj-zone-head">
            <span className="bj-zone-badge bj-zone-badge--player">你</span>
            {natural && <span className="bj-natural">BLACKJACK</span>}
            <span
              className={`bj-score${playerBust ? ' is-bust' : ''}${playerTotal.soft ? ' is-soft' : ''}`}
              data-testid="player-score"
            >
              {game.player.length === 0 ? '—' : handValueLabel(game.player)}
            </span>
            <span className="bj-zone-note">A = 1 或 11</span>
          </div>
          <div
            className={`bj-hand${game.player.length > 4 ? ' is-crowded' : ''}`}
            data-testid="player-hand"
            aria-label={playerAria}
          >
            {game.player.map((card, index) => (
              <PlayingCard key={card.id} card={card} index={index} />
            ))}
            {game.player.length === 0 && <span className="bj-card-ghost">等待发牌</span>}
          </div>
        </div>
      </section>

      <footer className="bj-controls">
        {game.phase === 'betting' && (
          <div className="bj-bet-panel" data-testid="bet-panel">
            <div className="bj-bet-head">
              <span>
                下注 <b data-testid="bet-panel-bet">{formatChips(game.bet)}</b>
              </span>
              <span className="bj-bet-hint">点击筹码叠加，Enter 发牌</span>
              {canRefill && (
                <button type="button" className="bj-btn bj-btn--tiny" onClick={handleReset}>
                  重置筹码
                </button>
              )}
            </div>
            <div className="bj-chip-row" role="group" aria-label="筹码面额">
              {CHIP_VALUES.map((value) => (
                <button
                  key={value}
                  type="button"
                  className={`bj-chip bj-chip--${value}`}
                  onClick={() => handleBet(value)}
                  disabled={game.bankroll < value}
                  aria-label={`下注 ${value} 筹码`}
                  data-chip={value}
                >
                  <span className="bj-chip-inner">
                    <b>{value}</b>
                  </span>
                </button>
              ))}
            </div>
            <div className="bj-bet-actions">
              <button
                type="button"
                className="bj-btn bj-btn--ghost"
                onClick={handleClearBet}
                disabled={game.bet === 0}
              >
                清空
              </button>
              <button
                type="button"
                className="bj-btn bj-btn--primary"
                onClick={handleDeal}
                disabled={!canDeal(game)}
                data-testid="deal-button"
              >
                发牌 <kbd>Enter</kbd>
              </button>
            </div>
          </div>
        )}

        {game.phase === 'player' && (
          <div className="bj-action-panel" data-testid="action-panel">
            <div className="bj-turn-label">
              轮到你 · {handValueLabel(game.player)}
              {playerTotal.soft && <span>软牌</span>}
            </div>
            <div className="bj-action-row">
              <button
                type="button"
                className="bj-btn bj-btn--primary"
                onClick={handleHit}
                disabled={!canHitNow}
                data-testid="hit-button"
              >
                要牌 <kbd>H</kbd>
              </button>
              <button
                type="button"
                className="bj-btn bj-btn--secondary"
                onClick={handleStand}
                data-testid="stand-button"
              >
                停牌 <kbd>B</kbd>
              </button>
              <button
                type="button"
                className="bj-btn bj-btn--gold"
                onClick={handleDouble}
                disabled={!canDoubleNow}
                title={canDoubleNow ? '加倍并只拿一张牌' : '仅首两张牌且余额足够时可用'}
                data-testid="double-button"
              >
                加倍 <kbd>D</kbd>
              </button>
            </div>
          </div>
        )}

        {game.phase === 'dealer' && (
          <div className="bj-wait" data-testid="dealer-wait">
            <span className="bj-pulse" aria-hidden="true" />
            庄家补牌中…
          </div>
        )}

        {game.phase === 'settled' && (
          <div className="bj-settled-actions" data-testid="settled-actions">
            {canRefill && (
              <button type="button" className="bj-btn bj-btn--ghost" onClick={handleReset}>
                重置筹码
              </button>
            )}
            <button
              type="button"
              className="bj-btn bj-btn--primary"
              onClick={handleNextRound}
              data-testid="next-button"
            >
              下一局 <kbd>Enter</kbd>
            </button>
          </div>
        )}
      </footer>
    </div>
  );
}
