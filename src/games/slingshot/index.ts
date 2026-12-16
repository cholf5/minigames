import type { GameFactory } from '../../core/GameModule';
import { SlingshotGame } from './SlingshotGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new SlingshotGame();
