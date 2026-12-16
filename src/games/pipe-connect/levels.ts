/**
 * Built-in Pipe Connect levels.
 *
 * Each level is authored from its solved layout using single-character tiles:
 *
 *   |  vertical straight          -  horizontal straight
 *   └  elbow  up + right          ┌  elbow  right + down
 *   ┐  elbow  down + left         ┘  elbow  left + up
 *   ├  tee    up + right + down   ┬  tee    right + down + left
 *   ┤  tee    down + left + up    ┴  tee    left + up + right
 *   +  cross                      .  empty socket
 *   S  water source               T  drain
 *
 * The source / drain connector directions are declared explicitly (0 = up, 1 = right,
 * 2 = down, 3 = left). Levels are pure data — no DOM, randomness or platform imports.
 */

export interface LevelEndpoint {
  row: number;
  col: number;
  /** Direction the connector points, toward the neighbouring pipe. */
  dir: 0 | 1 | 2 | 3;
}

export interface LevelSource {
  id: string;
  name: string;
  rows: readonly string[];
  source: LevelEndpoint;
  sink: LevelEndpoint;
}

export const LEVEL_SOURCES: readonly LevelSource[] = [
  {
    id: 'first-flow',
    name: '初次通水',
    rows: ['S--┐', '.┌.|', '┌--┘', 'T..|'],
    source: { row: 0, col: 0, dir: 1 },
    sink: { row: 3, col: 0, dir: 0 },
  },
  {
    id: 'round-about',
    name: '回旋水路',
    rows: ['S┐..', '.└-┐', '..┌┘', 'T-┘.'],
    source: { row: 0, col: 0, dir: 1 },
    sink: { row: 3, col: 0, dir: 1 },
  },
  {
    id: 'forked-well',
    name: '分岔深井',
    rows: ['S-┬┐.', '..||.', '...└┐', '....T'],
    source: { row: 0, col: 0, dir: 1 },
    sink: { row: 3, col: 4, dir: 0 },
  },
  {
    id: 'ring-gear',
    name: '环路机关',
    rows: ['S┐...', '.└-┐.', '┌┐.|.', '└┘.└┐', '....T'],
    source: { row: 0, col: 0, dir: 1 },
    sink: { row: 4, col: 4, dir: 0 },
  },
  {
    id: 'crossroads',
    name: '十字路口',
    rows: ['..S┌┐', '..|└┘', '--+--', '..|..', '..T..'],
    source: { row: 0, col: 2, dir: 2 },
    sink: { row: 4, col: 2, dir: 0 },
  },
  {
    id: 'stairway',
    name: '阶梯引水',
    rows: ['S-┐┌┐', '..|└┘', '..└-┐', '....|', '..┌-┘', '..T..'],
    source: { row: 0, col: 0, dir: 1 },
    sink: { row: 5, col: 2, dir: 0 },
  },
  {
    id: 'serpent-hall',
    name: '蛇行长廊',
    rows: ['S--┐..', '...└-┐', '┌┐...|', '└┘..┌┘', '...┌┘.', '...└-T'],
    source: { row: 0, col: 0, dir: 1 },
    sink: { row: 5, col: 5, dir: 3 },
  },
  {
    id: 'switchback',
    name: '折返险道',
    rows: ['S┐....', '.|..┌┐', '.|..└┘', '.└-┐..', '...|..', '...└-┐', '.....T'],
    source: { row: 0, col: 0, dir: 1 },
    sink: { row: 6, col: 5, dir: 0 },
  },
  {
    id: 'labyrinth',
    name: '迷宫回廊',
    rows: ['┌┐.S-┐.', '└┘...|.', '...┬-┘.', '...|...', '.┌-┘...', '.|.....', '.└-T...'],
    source: { row: 0, col: 3, dir: 1 },
    sink: { row: 6, col: 3, dir: 3 },
  },
  {
    id: 'master-grid',
    name: '终极水网',
    rows: ['S--┐...', '...|...', '.┌-┘┌-┐', '.|..|.|', '.└-+┘.|', '┌┐....|', '└┘....T'],
    source: { row: 0, col: 0, dir: 1 },
    sink: { row: 6, col: 6, dir: 0 },
  },
];
