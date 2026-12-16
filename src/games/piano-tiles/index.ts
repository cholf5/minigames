import type { GameFactory } from '../../core/GameModule';
import { PianoTilesGame } from './PianoTilesGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new PianoTilesGame();
