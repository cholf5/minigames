import type { GameFactory } from '../../core/GameModule';
import { TowerDefenseGame } from './TowerDefenseGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new TowerDefenseGame();
