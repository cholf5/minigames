import type { GameFactory } from '../../core/GameModule';
import { JigsawGame } from './JigsawGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new JigsawGame();
