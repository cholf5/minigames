import type { GameFactory } from '../../core/GameModule';
import { PipeConnectGame } from './PipeConnectGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new PipeConnectGame();
