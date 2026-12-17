import type { GameFactory } from '../../core/GameModule';
import { KakuroGame } from './KakuroGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new KakuroGame();
