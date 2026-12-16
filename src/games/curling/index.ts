import type { GameFactory } from '../../core/GameModule';
import { CurlingGame } from './CurlingGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new CurlingGame();
