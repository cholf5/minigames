import type { GameFactory } from '../../core/GameModule';
import { LinkMatchGame } from './LinkMatchGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new LinkMatchGame();
