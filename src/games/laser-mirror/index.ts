import type { GameFactory } from '../../core/GameModule';
import { LaserMirrorGame } from './LaserMirrorGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new LaserMirrorGame();
