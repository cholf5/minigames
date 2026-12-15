import type { GameFactory } from '../../core/GameModule';
import { KlondikeGame } from './KlondikeGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new KlondikeGame();
