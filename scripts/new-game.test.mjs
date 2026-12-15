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

const REGISTRY = `import { GameRegistry } from '../core/GameRegistry';
import { metadata as alphaMetadata } from './alpha/metadata';

/**
 * Built-in game catalogue.
 */
export const gameRegistry = new GameRegistry([
  {
    metadata: alphaMetadata,
    load: () => import('./alpha').then((module) => module.createGame),
  },
]);
`;

const METADATA_TEST = `import { describe, expect, it } from 'vitest';
import { metadata as alphaMetadata } from './alpha/metadata';
import { gameRegistry } from './registry';

describe('built-in game metadata', () => {
  const games = gameRegistry.getAll();

  it('registers the built-in games', () => {
    expect(games.map((game) => game.id)).toEqual([
      'alpha',
    ]);
    expect(gameRegistry.has('alpha')).toBe(true);
  });

  it('matches the metadata exported by each game entry', () => {
    expect(gameRegistry.get('alpha')).toBe(alphaMetadata);
  });
});
`;

const roots = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function makeRoot() {
  const root = mkdtempSync(join(tmpdir(), 'mini-games-new-game-'));
  roots.push(root);
  mkdirSync(join(root, 'src/games'), { recursive: true });
  writeFileSync(join(root, 'src/games/categories.ts'), CATEGORIES);
  writeFileSync(join(root, 'src/games/registry.ts'), REGISTRY);
  writeFileSync(join(root, 'src/games/metadata.test.ts'), METADATA_TEST);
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
    ).toContain('已存在');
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

    expect(plan.registry.text).toContain(
      "import { metadata as starCatcherMetadata } from './star-catcher/metadata';",
    );
    expect(plan.registry.text).toContain(
      "load: () => import('./star-catcher').then((module) => module.createGame),",
    );
    expect(plan.registry.text).not.toContain("from './star-catcher';");

    expect(plan.metadataTest.text).toContain("'star-catcher',");
    expect(plan.metadataTest.text).toContain(
      "expect(gameRegistry.has('star-catcher')).toBe(true);",
    );
    expect(plan.metadataTest.text).toContain(
      "expect(gameRegistry.get('star-catcher')).toBe(starCatcherMetadata);",
    );
    expect(plan.metadataTest.text).not.toContain('toBe(true);  });');
  });

  it('handles ids that start with a digit', () => {
    const root = makeRoot();
    const plan = planGame({ root, argv: ['2048-spin'] });
    expect(plan.registry.text).toContain('game2048SpinMetadata');
    expect(Object.keys(plan.files)).toContain('Game2048SpinGame.ts');
  });

  it('rejects an existing directory and leaves no partial output', () => {
    const root = makeRoot();
    mkdirSync(join(root, 'src/games/star-catcher'), { recursive: true });
    expectInputError(() => planGame({ root, argv: ['star-catcher'] }));
    expect(readFileSync(join(root, 'src/games/registry.ts'), 'utf8')).toBe(REGISTRY);
  });

  it('rejects malformed metadata.test anchors before writing', () => {
    const root = makeRoot();
    writeFileSync(join(root, 'src/games/metadata.test.ts'), 'export const nothing = true;\n');
    expectInputError(() => planGame({ root, argv: ['star-catcher'] }));
    expect(existsSync(join(root, 'src/games/star-catcher'))).toBe(false);
    expect(readFileSync(join(root, 'src/games/registry.ts'), 'utf8')).toBe(REGISTRY);
  });
});

describe('applyGamePlan', () => {
  it('writes the game and updates registry + metadata.test', () => {
    const root = makeRoot();
    const plan = planGame({ root, argv: ['star-catcher', '--type', 'canvas'] });
    applyGamePlan(plan);

    expect(existsSync(join(root, 'src/games/star-catcher/metadata.ts'))).toBe(true);
    expect(existsSync(join(root, 'src/games/star-catcher/cover.svg'))).toBe(true);
    expect(existsSync(join(root, 'src/games/star-catcher/StarCatcherGame.ts'))).toBe(true);
    expect(readFileSync(join(root, 'src/games/registry.ts'), 'utf8')).toContain(
      "import('./star-catcher')",
    );
    expect(readFileSync(join(root, 'src/games/metadata.test.ts'), 'utf8')).toContain(
      "'star-catcher',",
    );
    const leftovers = readFileSync(join(root, 'src/games/registry.ts'), 'utf8');
    expect(leftovers).not.toContain('.staging');
  });

  it('rejects applying twice', () => {
    const root = makeRoot();
    const plan = planGame({ root, argv: ['star-catcher'] });
    applyGamePlan(plan);
    expectInputError(() => planGame({ root, argv: ['star-catcher'] }));
  });

  it('rolls back registry, metadata.test and the game folder when a write fails', () => {
    const root = makeRoot();
    const plan = planGame({ root, argv: ['star-catcher'] });
    let calls = 0;
    expect(() =>
      applyGamePlan(plan, {
        writeText: (path, content) => {
          calls += 1;
          if (calls === 2) throw new Error('simulated write failure');
          writeFileSync(path, content);
        },
      }),
    ).toThrow('simulated write failure');
    expect(calls).toBe(2);
    expect(readFileSync(join(root, 'src/games/registry.ts'), 'utf8')).toBe(REGISTRY);
    expect(readFileSync(join(root, 'src/games/metadata.test.ts'), 'utf8')).toBe(METADATA_TEST);
    expect(existsSync(join(root, 'src/games/star-catcher'))).toBe(false);
    const leftovers = readdirSync(join(root, 'src/games')).filter((name) =>
      name.startsWith('.star-catcher.staging'),
    );
    expect(leftovers).toEqual([]);
  });
});
