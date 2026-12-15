import type { GameFactory } from '../../core/GameModule';
import { TableTennisGame } from './TableTennisGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new TableTennisGame();
