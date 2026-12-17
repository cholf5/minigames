import type { GameFactory } from '../../core/GameModule';
import { SkyscrapersGame } from './SkyscrapersGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new SkyscrapersGame();
