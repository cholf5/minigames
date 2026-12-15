import type { GameFactory } from '../../core/GameModule';
import { SpaceShooterGame } from './SpaceShooterGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new SpaceShooterGame();
