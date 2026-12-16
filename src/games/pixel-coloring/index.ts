import type { GameFactory } from '../../core/GameModule';
import { PixelColoringGame } from './PixelColoringGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new PixelColoringGame();
