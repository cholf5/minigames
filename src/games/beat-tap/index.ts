import type { GameFactory } from '../../core/GameModule';
import { BeatTapGame } from './BeatTapGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new BeatTapGame();
