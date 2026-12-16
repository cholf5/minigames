import type { GameFactory } from '../../core/GameModule';
import { SpiderSolitaireGame } from './SpiderSolitaireGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new SpiderSolitaireGame();
