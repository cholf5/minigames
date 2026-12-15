import { describe, expect, it } from 'vitest';
import { SnakeEngine, type SnakeEngineOptions } from './engine';

/**
 * Fixed food placement: `spawnFood` picks the first free cell (0,0), away from the
 * starting snake. Without this, random food could spawn directly in front of the snake
 * and make a step grow the body, producing rare non-deterministic test failures.
 */
const fixedRng = () => 0;

function createEngine(options: SnakeEngineOptions = {}): SnakeEngine {
  return new SnakeEngine({ rng: fixedRng, ...options });
}

describe('SnakeEngine', () => {
  it('starts with a length-3 snake moving right and food off the body', () => {
    const engine = createEngine();
    const state = engine.state;
    expect(state.snake).toHaveLength(3);
    expect(state.direction).toBe('right');
    expect(state.status).toBe('running');
    expect(state.score).toBe(0);
    expect(state.food).not.toBeNull();
    const body = new Set(state.snake.map((p) => `${p.x},${p.y}`));
    expect(body.has(`${state.food!.x},${state.food!.y}`)).toBe(false);
  });

  it('advances the head one cell per step', () => {
    const engine = createEngine();
    const head = engine.state.snake[0]!;
    engine.step();
    expect(engine.state.snake[0]).toEqual({ x: head.x + 1, y: head.y });
    expect(engine.state.snake).toHaveLength(3);
  });

  it('rejects 180-degree turns but queues perpendicular turns', () => {
    const engine = createEngine();
    expect(engine.setDirection('left')).toBe(false);
    expect(engine.setDirection('up')).toBe(true);
    engine.step();
    expect(engine.state.direction).toBe('up');
    expect(engine.setDirection('down')).toBe(false);
    expect(engine.setDirection('right')).toBe(true);
  });

  it('grows, scores and respawns food when eating', () => {
    const engine = createEngine();
    const head = engine.state.snake[0]!;
    engine.state.food = { x: head.x + 1, y: head.y };
    const result = engine.step();
    expect(result).toEqual({ ate: true, dead: false });
    expect(engine.state.score).toBe(10);
    expect(engine.state.snake).toHaveLength(4);
    expect(engine.state.food).not.toBeNull();
    const body = new Set(engine.state.snake.map((p) => `${p.x},${p.y}`));
    expect(body.has(`${engine.state.food!.x},${engine.state.food!.y}`)).toBe(false);
  });

  it('ends the game when hitting a wall', () => {
    const engine = createEngine({ cols: 6, rows: 6 });
    engine.state.food = { x: 0, y: 0 };
    let dead = false;
    for (let i = 0; i < 10; i += 1) {
      const result = engine.step();
      if (result.dead) {
        dead = true;
        break;
      }
    }
    expect(dead).toBe(true);
    expect(engine.state.status).toBe('over');
    expect(engine.step()).toEqual({ ate: false, dead: true });
  });

  it('ends the game when hitting its own body', () => {
    const engine = createEngine({ cols: 6, rows: 6 });
    const { state } = engine;
    state.snake = [
      { x: 1, y: 1 },
      { x: 0, y: 1 },
      { x: 0, y: 2 },
      { x: 1, y: 2 },
      { x: 2, y: 2 },
    ];
    state.food = { x: 5, y: 5 };
    expect(engine.setDirection('down')).toBe(true);
    const result = engine.step();
    expect(result.dead).toBe(true);
    expect(engine.state.status).toBe('over');
  });

  it('allows moving into the cell vacated by the tail', () => {
    const engine = createEngine({ cols: 6, rows: 6 });
    const { state } = engine;
    state.snake = [
      { x: 1, y: 1 },
      { x: 0, y: 1 },
      { x: 0, y: 2 },
      { x: 1, y: 2 },
    ];
    state.food = { x: 5, y: 5 };
    expect(engine.setDirection('down')).toBe(true);
    const result = engine.step();
    expect(result.dead).toBe(false);
    expect(engine.state.snake[0]).toEqual({ x: 1, y: 2 });
    expect(engine.state.snake).toHaveLength(4);
  });

  it('wins after filling the whole board', () => {
    const engine = createEngine({ cols: 3, rows: 3, rng: () => 0 });
    const { state } = engine;
    state.food = { x: 2, y: 0 };
    state.snake = [
      { x: 1, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 1 },
      { x: 1, y: 1 },
      { x: 2, y: 1 },
      { x: 2, y: 2 },
      { x: 1, y: 2 },
      { x: 0, y: 2 },
    ];
    const result = engine.step();
    expect(result.dead).toBe(false);
    expect(engine.state.status).toBe('won');
    expect(engine.state.snake).toHaveLength(9);
  });

  it('reset restores the initial state', () => {
    const engine = createEngine();
    engine.setDirection('down');
    engine.step();
    engine.state.score = 50;
    engine.reset();
    expect(engine.state.score).toBe(0);
    expect(engine.state.snake).toHaveLength(3);
    expect(engine.state.direction).toBe('right');
    expect(engine.state.status).toBe('running');
  });
});
