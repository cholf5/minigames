import type { GameFactory } from '../../core/GameModule';
import { SlitherlinkGame } from './SlitherlinkGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new SlitherlinkGame();
