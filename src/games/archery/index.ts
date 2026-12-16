import type { GameFactory } from '../../core/GameModule';
import { ArcheryGame } from './ArcheryGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new ArcheryGame();
