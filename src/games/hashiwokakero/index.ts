import type { GameFactory } from '../../core/GameModule';
import { HashiwokakeroGame } from './HashiwokakeroGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new HashiwokakeroGame();
