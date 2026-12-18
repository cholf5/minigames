import type { GameFactory } from '../../core/GameModule';
import { CornholeGame } from './CornholeGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new CornholeGame();
