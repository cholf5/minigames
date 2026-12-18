import type { GameFactory } from '../../core/GameModule';
import { StackingTowerGame } from './StackingTowerGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new StackingTowerGame();
