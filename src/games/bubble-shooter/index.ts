import type { GameFactory } from '../../core/GameModule';
import { BubbleShooterGame } from './BubbleShooterGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new BubbleShooterGame();
