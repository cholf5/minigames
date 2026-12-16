import { afterEach, describe, expect, it } from 'vitest';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  GameInputError,
  applyGamePlan,
  planGame,
  parseGameArgs,
  validateGameOptions,
} from './new-game.mjs';
import { createCoverSvg } from './lib/new-game/cover.mjs';

const CATEGORIES = `export type CategoryId = 'arcade' | 'puzzle' | 'action' | 'casual';

export const CATEGORIES = [
  { id: 'arcade', name: 'Arcade', label: '街机' },
  { id: 'puzzle', name: 'Puzzle', label: '益智' },
  { id: 'action', name: 'Action', label: '动作' },
  { id: 'casual', name: 'Casual', label: '休闲' },
];
`;

const SHARED_FILES = {
  'src/games/registry.ts': '// registry is auto-discovered; new:game must not touch this file\n',
  'src/games/metadata.test.ts':
    '// metadata tests are generic; new:game must not touch this file\n',
  'src/styles/index.css': '.shared { color: #fff; }\n',
};

const roots = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function makeRoot() {
  const root = mkdtempSync(join(tmpdir(), 'mini-games-new-game-'));
  roots.push(root);
  mkdirSync(join(root, 'src/games'), { recursive: true });
  writeFileSync(join(root, 'src/games/categories.ts'), CATEGORIES);
  for (const [path, content] of Object.entries(SHARED_FILES)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

function expectInputError(action) {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(GameInputError);
    return error.errors.join('\n');
  }
  throw new Error('expected GameInputError');
}

function assertSharedFilesUntouched(root) {
  for (const [path, content] of Object.entries(SHARED_FILES)) {
    expect(readFileSync(join(root, path), 'utf8')).toBe(content);
  }
}

describe('createCoverSvg', () => {
  it('is deterministic and varies by id', () => {
    const first = createCoverSvg({ id: 'star-catcher' });
    const second = createCoverSvg({ id: 'star-catcher' });
    const other = createCoverSvg({ id: 'pixel-runner' });
    expect(first).toBe(second);
    expect(first).not.toBe(other);
    expect(first).toContain('viewBox="0 0 640 360"');
    expect(first).toContain('STAR CATCHER');
    expect(first.replace(/xmlns="[^"]*"/g, '')).not.toMatch(/https?:\/\//);
  });
});

describe('parseGameArgs', () => {
  it('parses positional id and options', () => {
    const parsed = parseGameArgs([
      'star-catcher',
      '--name',
      '星之追逐',
      '--type=canvas',
      '--category',
      'action,casual',
      '--description',
      '一个用于测试参数解析的足够长的描述。',
    ]);
    expect(parsed.id).toBe('star-catcher');
    expect(parsed.name).toBe('星之追逐');
    expect(parsed.type).toBe('canvas');
    expect(parsed.categories).toEqual(['action', 'casual']);
    expect(parsed.description).toContain('参数解析');
  });

  it('supports --help and repeated --category', () => {
    expect(parseGameArgs(['--help']).help).toBe(true);
    const parsed = parseGameArgs(['x', '--category', 'puzzle', '--category=arcade,casual']);
    expect(parsed.categories).toEqual(['puzzle', 'arcade', 'casual']);
  });

  it('rejects unknown options and missing values', () => {
    expect(expectInputError(() => parseGameArgs(['x', '--wat']))).toContain('未知参数');
    expect(expectInputError(() => parseGameArgs(['x', '--name']))).toContain('缺少取值');
    expect(expectInputError(() => parseGameArgs(['a', 'b']))).toContain('只能指定一个');
  });
});

describe('validateGameOptions', () => {
  const validCategories = ['arcade', 'puzzle', 'action', 'casual'];

  it('fills defaults that satisfy the metadata rules', () => {
    const options = validateGameOptions(
      { id: 'star-catcher', type: 'react', categories: null, name: null, description: null },
      { existingIds: new Set(), validCategories },
    );
    expect(options.name).toBe('Star Catcher');
    expect(options.description.length).toBeGreaterThanOrEqual(10);
    expect(options.categories).toEqual(['casual']);
    expect(options.type).toBe('react');
  });

  it('uses type-specific default categories and dedupes input', () => {
    const canvas = validateGameOptions(
      { id: 'pixel-runner', type: 'canvas', categories: null, name: null, description: null },
      { existingIds: new Set(), validCategories },
    );
    expect(canvas.categories).toEqual(['arcade']);

    const deduped = validateGameOptions(
      {
        id: 'pixel-runner',
        type: 'react',
        categories: ['puzzle', 'puzzle', 'casual'],
        name: null,
        description: null,
      },
      { existingIds: new Set(), validCategories },
    );
    expect(deduped.categories).toEqual(['puzzle', 'casual']);
    expect(deduped.warnings.join('\n')).toContain('去重');
  });

  it('reports invalid input in one pass', () => {
    const errors = expectInputError(() =>
      validateGameOptions(
        {
          id: 'Bad_ID',
          type: 'webgl',
          categories: ['nope'],
          name: '',
          description: '太短',
        },
        { existingIds: new Set(), validCategories },
      ),
    );
    expect(errors).toContain('不合法');
    expect(errors).toContain('--type');
    expect(errors).toContain('分类 "nope" 无效');
    expect(errors).toContain('--description');

    expect(
      expectInputError(() =>
        validateGameOptions(
          { id: 'alpha', type: 'react', categories: null, name: null, description: null },
          { existingIds: new Set(['alpha']), validCategories },
        ),
      ),
    ).toContain('已存在于 src/games/');
    expect(
      expectInputError(() =>
        validateGameOptions(
          { id: 'registry', type: 'react', categories: null, name: null, description: null },
          { existingIds: new Set(), validCategories },
        ),
      ),
    ).toContain('保留名称');
  });
});

describe('planGame', () => {
  it.each(['react', 'canvas', 'phaser'])('plans the %s template files', (type) => {
    const root = makeRoot();
    const plan = planGame({
      root,
      argv: ['star-catcher', '--type', type, '--name', '星之追逐', '--category', 'action,casual'],
    });
    const fileNames = Object.keys(plan.files).sort();
    expect(fileNames).toContain('metadata.ts');
    expect(fileNames).toContain('index.ts');
    expect(fileNames).toContain('cover.svg');
    expect(fileNames).toContain('engine.ts');
    expect(fileNames).toContain('engine.test.ts');
    expect(fileNames).toContain('styles.css');
    expect(fileNames).toContain('StarCatcherGame.ts');
    if (type === 'react') expect(fileNames).toContain('StarCatcherApp.tsx');
    if (type === 'phaser') expect(fileNames).toContain('StarCatcherScene.ts');

    const metadata = plan.files['metadata.ts'];
    expect(metadata).toContain("id: 'star-catcher'");
    expect(metadata).toContain("name: '星之追逐'");
    expect(metadata).toContain("category: ['action', 'casual']");
    expect(metadata).toContain("import cover from './cover.svg'");

    const engine = plan.files['engine.ts'];
    expect(engine).not.toContain('document');
    expect(engine).not.toContain('window');
    expect(engine).not.toContain('sound.play');
    expect(engine).not.toContain('achievements.');

    const game = plan.files['StarCatcherGame.ts'];
    expect(game).toContain('implements GameModule');
    expect(game).toContain('pause(): void');
    expect(game).toContain('resume(): void');
    expect(game).toContain('unmount(): void');
    if (type === 'phaser') {
      expect(game).toContain('createPhaserGame');
      expect(game).toContain('destroyPhaserGame');
      expect(game).toContain('noAudio: true');
      expect(game).toContain('Phaser.Scale.RESIZE');
      expect(game).toContain('parent: host');
    }
    if (type === 'react') {
      expect(plan.files['StarCatcherApp.tsx']).toContain('PauseController');
    }

    const cover = plan.files['cover.svg'];
    expect(cover).toContain('viewBox="0 0 640 360"');
    const withoutXmlns = cover.replace(/xmlns="[^"]*"/g, '');
    expect(withoutXmlns).not.toMatch(/https?:\/\//);
    expect(cover).toContain('STAR CATCHER');

    // The plan is self-contained: only the game folder is written.
    expect(plan.targetDir).toBe(join(root, 'src/games/star-catcher'));
    expect(plan.registry).toBeUndefined();
    expect(plan.metadataTest).toBeUndefined();
  });

  it('handles ids that start with a digit', () => {
    const root = makeRoot();
    const plan = planGame({ root, argv: ['2048-spin'] });
    expect(Object.keys(plan.files)).toContain('Game2048SpinGame.ts');
  });

  it('works before registry / metadata test exist (auto-discovery only)', () => {
    const root = makeRoot();
    rmSync(join(root, 'src/games/registry.ts'), { force: true });
    rmSync(join(root, 'src/games/metadata.test.ts'), { force: true });
    const plan = planGame({ root, argv: ['star-catcher'] });
    expect(Object.keys(plan.files)).toContain('index.ts');
  });

  it('rejects an existing directory and leaves no partial output', () => {
    const root = makeRoot();
    mkdirSync(join(root, 'src/games/star-catcher'), { recursive: true });
    expectInputError(() => planGame({ root, argv: ['star-catcher'] }));
    assertSharedFilesUntouched(root);
  });
});

describe('applyGamePlan', () => {
  it('writes the game folder without touching shared files', () => {
    const root = makeRoot();
    const plan = planGame({ root, argv: ['star-catcher', '--type', 'canvas'] });
    applyGamePlan(plan);

    expect(existsSync(join(root, 'src/games/star-catcher/metadata.ts'))).toBe(true);
    expect(existsSync(join(root, 'src/games/star-catcher/cover.svg'))).toBe(true);
    expect(existsSync(join(root, 'src/games/star-catcher/StarCatcherGame.ts'))).toBe(true);
    assertSharedFilesUntouched(root);
    const leftovers = readdirSync(join(root, 'src/games')).filter((name) =>
      name.startsWith('.star-catcher.staging'),
    );
    expect(leftovers).toEqual([]);
  });

  it('rejects applying twice', () => {
    const root = makeRoot();
    const plan = planGame({ root, argv: ['star-catcher'] });
    applyGamePlan(plan);
    expectInputError(() => planGame({ root, argv: ['star-catcher'] }));
  });

  it('rolls back the game folder when a write fails', () => {
    const root = makeRoot();
    const plan = planGame({ root, argv: ['star-catcher'] });
    let calls = 0;
    expect(() =>
      applyGamePlan(plan, {
        writeFile: (path, content) => {
          calls += 1;
          if (calls === 2) throw new Error('simulated write failure');
          writeFileSync(path, content);
        },
      }),
    ).toThrow('simulated write failure');
    expect(calls).toBe(2);
    expect(existsSync(join(root, 'src/games/star-catcher'))).toBe(false);
    assertSharedFilesUntouched(root);
    const leftovers = readdirSync(join(root, 'src/games')).filter((name) =>
      name.startsWith('.star-catcher.staging'),
    );
    expect(leftovers).toEqual([]);
  });
});
