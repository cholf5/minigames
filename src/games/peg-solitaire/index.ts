import type { GameFactory } from '../../core/GameModule';
import { PegSolitaireGame } from './PegSolitaireGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new PegSolitaireGame();
