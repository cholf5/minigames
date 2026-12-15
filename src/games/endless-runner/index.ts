import type { GameFactory } from '../../core/GameModule';
import { EndlessRunnerGame } from './EndlessRunnerGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new EndlessRunnerGame();
