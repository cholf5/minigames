import type { GameFactory } from '../../core/GameModule';
import { SokobanGame } from './SokobanGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new SokobanGame();
