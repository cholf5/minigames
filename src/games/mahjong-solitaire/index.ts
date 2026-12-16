import type { GameFactory } from '../../core/GameModule';
import { MahjongSolitaireGame } from './MahjongSolitaireGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new MahjongSolitaireGame();
