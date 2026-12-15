import { GameRegistry } from '../core/GameRegistry';
import { metadata as game2048Metadata } from './2048/metadata';
import { metadata as brickBreakerMetadata } from './brick-breaker/metadata';
import { metadata as connectFourMetadata } from './connect-four/metadata';
import { metadata as endlessRunnerMetadata } from './endless-runner/metadata';
import { metadata as gomokuMetadata } from './gomoku/metadata';
import { metadata as klondikeMetadata } from './klondike/metadata';
import { metadata as linkMatchMetadata } from './link-match/metadata';
import { metadata as memoryMatchMetadata } from './memory-match/metadata';
import { metadata as minesweeperMetadata } from './minesweeper/metadata';
import { metadata as neonDodgeMetadata } from './neon-dodge/metadata';
import { metadata as nonogramMetadata } from './nonogram/metadata';
import { metadata as snakeMetadata } from './snake/metadata';
import { metadata as sokobanMetadata } from './sokoban/metadata';
import { metadata as spaceShooterMetadata } from './space-shooter/metadata';
import { metadata as sudokuMetadata } from './sudoku/metadata';
import { metadata as tableTennisMetadata } from './table-tennis/metadata';
import { metadata as tetrisMetadata } from './tetris/metadata';
import { metadata as towerDefenseMetadata } from './tower-defense/metadata';
import { metadata as whackAMoleMetadata } from './whack-a-mole/metadata';

/**
 * Built-in game catalogue.
 * Adding a game = create src/games/<id>/ with metadata.ts + index.ts, then add one entry here.
 */
export const gameRegistry = new GameRegistry([
  {
    metadata: snakeMetadata,
    load: () => import('./snake').then((module) => module.createGame),
  },
  {
    metadata: minesweeperMetadata,
    load: () => import('./minesweeper').then((module) => module.createGame),
  },
  {
    metadata: tetrisMetadata,
    load: () => import('./tetris').then((module) => module.createGame),
  },
  {
    metadata: game2048Metadata,
    load: () => import('./2048').then((module) => module.createGame),
  },
  {
    metadata: brickBreakerMetadata,
    load: () => import('./brick-breaker').then((module) => module.createGame),
  },
  {
    metadata: gomokuMetadata,
    load: () => import('./gomoku').then((module) => module.createGame),
  },
  {
    metadata: memoryMatchMetadata,
    load: () => import('./memory-match').then((module) => module.createGame),
  },
  {
    metadata: sudokuMetadata,
    load: () => import('./sudoku').then((module) => module.createGame),
  },
  {
    metadata: tableTennisMetadata,
    load: () => import('./table-tennis').then((module) => module.createGame),
  },
  {
    metadata: spaceShooterMetadata,
    load: () => import('./space-shooter').then((module) => module.createGame),
  },
  {
    metadata: linkMatchMetadata,
    load: () => import('./link-match').then((module) => module.createGame),
  },
  {
    metadata: sokobanMetadata,
    load: () => import('./sokoban').then((module) => module.createGame),
  },
  {
    metadata: whackAMoleMetadata,
    load: () => import('./whack-a-mole').then((module) => module.createGame),
  },
  {
    metadata: connectFourMetadata,
    load: () => import('./connect-four').then((module) => module.createGame),
  },
  {
    metadata: neonDodgeMetadata,
    load: () => import('./neon-dodge').then((module) => module.createGame),
  },
  {
    metadata: klondikeMetadata,
    load: () => import('./klondike').then((module) => module.createGame),
  },
  {
    metadata: nonogramMetadata,
    load: () => import('./nonogram').then((module) => module.createGame),
  },
  {
    metadata: towerDefenseMetadata,
    load: () => import('./tower-defense').then((module) => module.createGame),
  },
  {
    metadata: endlessRunnerMetadata,
    load: () => import('./endless-runner').then((module) => module.createGame),
  },
]);
