import type { GameFactory } from '../../core/GameModule';
import { MemoryMatchGame } from './MemoryMatchGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new MemoryMatchGame();
