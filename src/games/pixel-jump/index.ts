import type { GameFactory } from '../../core/GameModule';
import { PixelJumpGame } from './PixelJumpGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new PixelJumpGame();
