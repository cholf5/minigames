import type { GameFactory } from '../../core/GameModule';
import { TangramGame } from './TangramGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new TangramGame();
