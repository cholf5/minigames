import type { GameFactory } from '../../core/GameModule';
import { TankBattleGame } from './TankBattleGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new TankBattleGame();
