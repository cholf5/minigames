import type { GameFactory } from '../../core/GameModule';
import { AimTrainerGame } from './AimTrainerGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new AimTrainerGame();
