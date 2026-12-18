import type { GameFactory } from '../../core/GameModule';
import { SymmetryDrawGame } from './SymmetryDrawGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new SymmetryDrawGame();
