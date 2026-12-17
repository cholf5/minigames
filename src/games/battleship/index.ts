import type { GameFactory } from '../../core/GameModule';
import { BattleshipGame } from './BattleshipGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new BattleshipGame();
