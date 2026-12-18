import type { GameFactory } from '../../core/GameModule';
import { WingsGame } from './WingsGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new WingsGame();
