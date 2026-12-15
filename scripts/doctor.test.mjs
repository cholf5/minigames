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

function writeRegistry(ids, { staticImport = false } = {}) {
  const imports = ids
    .map((id) => `import { metadata as ${camel(id)}Metadata } from './${id}/metadata';`)
    .join('\n');
  const entries = ids
    .map(
      (id) => `  {
    metadata: ${camel(id)}Metadata,
    load: () => import('./${id}').then((module) => module.createGame),
  },`,
    )
    .join('\n');
  const staticLine = staticImport
    ? "\nimport { createGame as staticCreateGame } from './good-game';\nvoid staticCreateGame;"
    : '';
  write(
    'src/games/registry.ts',
    `import { GameRegistry } from '../core/GameRegistry';
${imports}
${staticLine}
export const gameRegistry = new GameRegistry([
${entries}
]);
`,
  );
}

function writeMetadataTest(ids) {
  const imports = ids
    .map((id) => `import { metadata as ${camel(id)}Metadata } from './${id}/metadata';`)
    .join('\n');
  const list = ids.map((id) => `      '${id}',`).join('\n');
  const has = ids.map((id) => `    expect(gameRegistry.has('${id}')).toBe(true);`).join('\n');
  const get = ids
    .map((id) => `    expect(gameRegistry.get('${id}')).toBe(${camel(id)}Metadata);`)
    .join('\n');
  write(
    'src/games/metadata.test.ts',
    `import { describe, expect, it } from 'vitest';
import { gameRegistry } from './registry';
${imports}

describe('games', () => {
  it('registers ids', () => {
    expect(games.map((game) => game.id)).toEqual([
${list}
    ]);
${has}
  });

  it('keeps metadata identity', () => {
${get}
  });
});
`,
  );
}

function camel(id) {
  const pascal = id
    .split('-')
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join('');
  return pascal[0].toLowerCase() + pascal.slice(1);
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
  writeRegistry(['good-game']);
  writeMetadataTest(['good-game']);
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
  it('passes a clean fixture', () => {
    const root = makeRoot();
    setupValid(root);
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
    writeRegistry(['good-game']);
    writeMetadataTest(['good-game']);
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

  it('reports missing files, unregistered dirs and static imports', () => {
    const root = makeRoot();
    setupValid(root);
    mkdirSync(join(root, 'src/games/orphan'), { recursive: true });
    write('src/games/orphan/metadata.ts', `export const metadata = { id: 'orphan' };\n`);
    writeRegistry(['good-game'], { staticImport: true });

    const report = runDoctor({ root });
    const text = messages(report);
    expect(text).toContain('缺少必要文件');
    expect(text).toContain('未注册');
    expect(text).toContain('不得静态 import');
    expect(text).toContain('orphan');
  });

  it('reports metadata.test drift', () => {
    const root = makeRoot();
    setupValid(root);
    writeMetadataTest(['good-game', 'ghost-game']);
    const report = runDoctor({ root });
    expect(messages(report)).toContain('未注册的 id');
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
    writeRegistry(['good-game', 'phaser-game']);
    writeMetadataTest(['good-game', 'phaser-game']);

    const report = runDoctor({ root });
    expect(report.errors).toBe(0);
  });
});
