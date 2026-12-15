import { describe, expect, it } from 'vitest';
import { MemoryStorage } from '../test/helpers';
import { MAX_RECENT_PLAYS, RecentPlays } from './RecentPlays';
import { Storage, STORAGE_PREFIX } from './Storage';

function makeRecent(startTime = 1000) {
  let time = startTime;
  const backend = new MemoryStorage();
  const storage = new Storage(backend);
  const recent = new RecentPlays(storage, () => {
    time += 1000;
    return time;
  });
  return { backend, storage, recent, setTime: (value: number) => (time = value) };
}

describe('RecentPlays', () => {
  it('starts empty', () => {
    const { recent } = makeRecent();
    expect(recent.list()).toEqual([]);
  });

  it('records plays newest first', () => {
    const { recent } = makeRecent();
    recent.record('snake');
    recent.record('tetris');
    const list = recent.list();
    expect(list.map((p) => p.gameId)).toEqual(['tetris', 'snake']);
  });

  it('keeps only one entry per game and moves it to the front', () => {
    const { recent } = makeRecent();
    recent.record('snake');
    recent.record('tetris');
    recent.record('snake');
    const list = recent.list();
    expect(list.map((p) => p.gameId)).toEqual(['snake', 'tetris']);
    expect(list).toHaveLength(2);
    expect(list[0]!.playedAt).toBeGreaterThan(list[1]!.playedAt);
  });

  it('caps the list at 10 entries', () => {
    const { recent } = makeRecent();
    for (let i = 0; i < 14; i += 1) recent.record(`game-${i}`);
    const list = recent.list();
    expect(list).toHaveLength(MAX_RECENT_PLAYS);
    expect(list[0]!.gameId).toBe('game-13');
    expect(list.map((p) => p.gameId)).not.toContain('game-3');
  });

  it('persists across instances and can be cleared', () => {
    const { backend, recent } = makeRecent();
    recent.record('snake');
    const reloaded = new RecentPlays(new Storage(backend));
    expect(reloaded.list().map((p) => p.gameId)).toEqual(['snake']);
    reloaded.clear();
    expect(reloaded.list()).toEqual([]);
    expect(backend.getItem(`${STORAGE_PREFIX}:recent-plays`)).toBeNull();
  });

  it('ignores corrupt or malformed stored data', () => {
    const backend = new MemoryStorage();
    const storage = new Storage(backend);
    backend.setItem(`${STORAGE_PREFIX}:recent-plays`, 'not-json');
    expect(new RecentPlays(storage).list()).toEqual([]);

    backend.setItem(
      `${STORAGE_PREFIX}:recent-plays`,
      JSON.stringify([
        { gameId: 'snake', playedAt: 5 },
        { gameId: 'snake', playedAt: 9 },
        { gameId: 42, playedAt: 10 },
        { playedAt: 3 },
        null,
        { gameId: 'tetris', playedAt: 'soon' },
      ]),
    );
    const list = new RecentPlays(storage).list();
    expect(list).toEqual([{ gameId: 'snake', playedAt: 5 }]);

    backend.setItem(`${STORAGE_PREFIX}:recent-plays`, JSON.stringify({ unexpected: true }));
    expect(new RecentPlays(storage).list()).toEqual([]);
  });
});
