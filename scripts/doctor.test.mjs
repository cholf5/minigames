import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { formatReport, runDoctor, stripComments, stripSvgNoise } from './lib/doctor.mjs';

const CATEGORIES = `export const CATEGORIES = [
  { id: 'arcade', name: 'Arcade', label: '街机' },
  { id: 'puzzle', name: 'Puzzle', label: '益智' },
  { id: 'action', name: 'Action', label: '动作' },
];
`;

const REGISTRY = `import { GameRegistry } from '../core/GameRegistry';
import { buildDiscoveredEntries } from './discoverGames';

const metadataModules = import.meta.glob('./*/metadata.ts', { eager: true });
const gameLoaders = import.meta.glob('./*/index.ts');

export const gameRegistry = new GameRegistry(
  buildDiscoveredEntries(metadataModules, gameLoaders),
);
`;

const METADATA_TEST = `import { describe, expect, it } from 'vitest';
import { gameRegistry } from './registry';

const metadataModules = import.meta.glob('./*/metadata.ts', { eager: true });

describe('games', () => {
  it('discovers every game folder', () => {
    expect(gameRegistry.getAll().length).toBe(Object.keys(metadataModules).length);
  });
});
`;

const roots = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function makeRoot() {
  const root = mkdtempSync(join(tmpdir(), 'mini-games-doctor-'));
  roots.push(root);
  mkdirSync(join(root, 'src/games'), { recursive: true });
  writeFileSync(join(root, 'src/games/categories.ts'), CATEGORIES);
  return root;
}

function write(relativePath, content) {
  const root = roots[roots.length - 1];
  const full = join(root, relativePath);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content);
}

function writeGame(root, id, { metadata = null } = {}) {
  const dir = join(root, 'src/games', id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'metadata.ts'),
    metadata ??
      `import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: '${id}',
  name: '示例游戏',
  description: '这是一个通过体检的示例游戏描述。',
  category: ['puzzle'],
  thumbnail: cover,
  controls: ['方向键移动'],
};
`,
  );
  writeFileSync(
    join(dir, 'index.ts'),
    `import type { GameFactory } from '../../core/GameModule';

export { metadata } from './metadata';

export const createGame: GameFactory = () => ({
  mount() {},
  unmount() {},
});
`,
  );
  writeFileSync(
    join(dir, 'engine.ts'),
    `export const BOARD_SIZE = 5;

export function clamp(value: number): number {
  return Math.min(4, Math.max(0, value));
}
`,
  );
  writeFileSync(
    join(dir, 'engine.test.ts'),
    `import { describe, expect, it } from 'vitest';
import { clamp } from './engine';

describe('${id} engine', () => {
  it('clamps', () => {
    expect(clamp(9)).toBe(4);
  });
});
`,
  );
  writeFileSync(
    join(dir, 'cover.svg'),
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360"><rect width="640" height="360" fill="#111827"/></svg>
`,
  );
}

function writeRegistry({ staticImport = false, hardcoded = false, noGlob = false } = {}) {
  let source = noGlob
    ? `import { GameRegistry } from '../core/GameRegistry';
import { metadata as goodGameMetadata } from './good-game/metadata';

export const gameRegistry = new GameRegistry([
  {
    metadata: goodGameMetadata,
    load: () => import('./good-game').then((module) => module.createGame),
  },
]);
`
    : REGISTRY;
  if (staticImport) {
    source +=
      "\nimport { createGame as staticCreateGame } from './good-game';\nvoid staticCreateGame;\n";
  }
  if (hardcoded) {
    source += "\nconst hardcoded = () => import('./good-game');\nvoid hardcoded;\n";
  }
  write('src/games/registry.ts', source);
}

function writeMetadataTest({ hardcoded = false } = {}) {
  write(
    'src/games/metadata.test.ts',
    hardcoded
      ? `${METADATA_TEST}
describe('bad', () => {
  it('hardcodes ids', () => {
    expect(gameRegistry.has('good-game')).toBe(true);
  });
});
`
      : METADATA_TEST,
  );
}

function allEntries(report) {
  return [...report.global, ...report.games.flatMap((game) => game.checks)].flatMap(
    (group) => group.entries,
  );
}

function messages(report) {
  return allEntries(report)
    .map((entry) => entry.message)
    .join('\n');
}

function setupValid(root) {
  writeGame(root, 'good-game');
  writeRegistry();
  writeMetadataTest();
}

describe('stripComments / stripSvgNoise', () => {
  it('removes comments but keeps URL literals', () => {
    const source = `const url = 'https://example.com/x.js'; // https://comment.example
/* https://block.example */ const key = 'a';`;
    const clean = stripComments(source);
    expect(clean).toContain('https://example.com/x.js');
    expect(clean).not.toContain('https://comment.example');
    expect(clean).not.toContain('https://block.example');
    expect(clean.split('\n').length).toBe(source.split('\n').length);
  });

  it('removes SVG xmlns but keeps other external references', () => {
    const source =
      '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://cdn.example/a.png"/></svg>';
    const clean = stripSvgNoise(source);
    expect(clean).not.toContain('xmlns');
    expect(clean).toContain('https://cdn.example/a.png');
  });
});

describe('runDoctor', () => {
  it('passes a clean fixture with local CSS and global sound cues', () => {
    const root = makeRoot();
    setupValid(root);
    write('src/games/good-game/styles.css', `.board { color: #fff; }\n`);
    write(
      'src/games/good-game/Game.ts',
      `import { sound } from '../../core';
import './styles.css';

export function click(): void {
  sound.play('click');
}
`,
    );
    const report = runDoctor({ root });
    expect(report.errors).toBe(0);
    expect(report.warnings).toBe(0);
    expect(report.gameCount).toBe(1);
    expect(formatReport(report)).toContain('体检通过');
  });

  it('reports metadata, source, cover and engine rule violations', () => {
    const root = makeRoot();
    writeGame(root, 'good-game', {
      metadata: `import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'good-game',
  name: '',
  description: '太短',
  category: ['puzzle', 'puzzle', 'unknown'],
  thumbnail: cover,
  controls: [],
};
`,
    });
    writeRegistry();
    writeMetadataTest();
    write(
      'src/games/good-game/Game.ts',
      `const url = 'https://example.com/lib.js';
const saved = localStorage.getItem('score');
const audio = new AudioContext();
const clip = new Audio('theme.mp3');
export const values = [url, saved, audio, clip];
`,
    );
    write(
      'src/games/good-game/engine.ts',
      `export function run(): void {
  window.alert('x');
  document.title = 'x';
  sound.play('click');
  achievements.reportGameEvent({});
}
`,
    );
    write(
      'src/games/good-game/cover.svg',
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360"><image href="https://cdn.example/a.png"/></svg>\n',
    );

    const report = runDoctor({ root });
    expect(report.errors).toBeGreaterThan(0);
    const text = messages(report);
    expect(text).toContain('外部 URL');
    expect(text).toContain('localStorage');
    expect(text).toContain('AudioContext');
    expect(text).toContain('外部音频');
    expect(text).toContain('纯引擎文件不得使用 window');
    expect(text).toContain('纯引擎文件不得使用 document');
    expect(text).toContain('纯引擎文件不得使用 sound.play');
    expect(text).toContain('纯引擎文件不得使用 achievements');
    expect(text).toContain('description 至少需要 10 个字符');
    expect(text).toContain('分类 "unknown"');
    expect(text).toContain('分类 "puzzle" 重复');
    expect(text).toContain('controls 不能为空');
    expect(text).toContain('cover.svg 引用了外部资源');
    const sourceEntry = allEntries(report).find((entry) => entry.message.includes('外部 URL'));
    expect(sourceEntry.file).toBe('src/games/good-game/Game.ts');
    expect(sourceEntry.line).toBe(1);
    expect(formatReport(report)).toContain('体检未通过');
  });

  it('reports missing files and hardcoded registration', () => {
    const root = makeRoot();
    setupValid(root);
    mkdirSync(join(root, 'src/games/orphan'), { recursive: true });
    write('src/games/orphan/metadata.ts', `export const metadata = { id: 'orphan' };\n`);
    writeRegistry({ staticImport: true });
    writeMetadataTest({ hardcoded: true });

    const report = runDoctor({ root });
    const text = messages(report);
    expect(text).toContain('缺少必要文件');
    expect(allEntries(report).some((entry) => entry.file?.startsWith('src/games/orphan'))).toBe(
      true,
    );
    expect(text).toContain('不应硬编码游戏 "good-game"');
  });

  it('reports a registry that no longer auto-discovers games', () => {
    const root = makeRoot();
    setupValid(root);
    writeRegistry({ noGlob: true });

    const report = runDoctor({ root });
    const text = messages(report);
    expect(text).toContain('自动发现游戏元数据');
    expect(text).toContain('懒加载游戏实现');
    expect(text).toContain('不应硬编码游戏 "good-game"');
  });

  it('reports Phaser scope and convention violations', () => {
    const root = makeRoot();
    setupValid(root);
    write(
      'src/games/good-game/Scene.ts',
      `import Phaser from 'phaser';

export class Scene extends Phaser.Scene {}
`,
    );
    write('src/app/Leak.ts', `import Phaser from 'phaser';\nexport const leak = Phaser;\n`);

    const report = runDoctor({ root });
    const text = messages(report);
    expect(text).toContain('phaserLifecycle');
    expect(text).toContain('noAudio');
    expect(text).toContain('Phaser.Scale.RESIZE');
    expect(text).toContain('parent');
    expect(text).toContain('Phaser 只能出现');
  });

  it('accepts a Phaser game that follows the lifecycle conventions', () => {
    const root = makeRoot();
    writeGame(root, 'good-game');
    writeGame(root, 'phaser-game');
    write(
      'src/games/phaser-game/PhaserGame.ts',
      `import Phaser from 'phaser';
import { createPhaserGame, destroyPhaserGame } from '../phaserLifecycle';

export function create(parent: HTMLElement): void {
  const created = createPhaserGame(document, window, () =>
    new Phaser.Game({
      parent,
      audio: { noAudio: true },
      scale: { mode: Phaser.Scale.RESIZE },
    }),
  );
  destroyPhaserGame(created.game, created.cleanup);
}
`,
    );
    writeRegistry();
    writeMetadataTest();

    const report = runDoctor({ root });
    expect(report.errors).toBe(0);
  });
});
