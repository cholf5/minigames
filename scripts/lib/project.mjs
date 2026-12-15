/**
 * Pure helpers that read and rewrite the project's textual anchors:
 * the game registry, the metadata test and the category list.
 * Kept dependency-free so the generator and the doctor can share them in tests.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const GAME_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const GAME_TYPES = ['react', 'canvas', 'phaser'];

/** Folder names under src/games that are not games. */
export const RESERVED_GAME_IDS = new Set(['categories', 'registry']);

export function readProjectText(root, relativePath) {
  return readFileSync(join(root, relativePath), 'utf8');
}

/** Line number (1-based) for an index inside a source string. */
export function lineAt(source, index) {
  if (!Number.isFinite(index) || index < 0) return 1;
  let line = 1;
  for (let i = 0; i < index && i < source.length; i += 1) {
    if (source[i] === '\n') line += 1;
  }
  return line;
}

function categoryIdFromSource(source) {
  const start = source.indexOf('export const CATEGORIES');
  if (start === -1) return [];
  const arrayStart = source.indexOf('[', start);
  const arrayEnd = source.indexOf('];', arrayStart);
  if (arrayStart === -1 || arrayEnd === -1) return [];
  const body = source.slice(arrayStart, arrayEnd);
  return [...body.matchAll(/\bid\s*:\s*['"`]([a-z0-9-]+)['"`]/g)].map((match) => match[1]);
}

/** Valid category ids parsed from src/games/categories.ts. */
export function readCategoryIds(root) {
  const source = readProjectText(root, 'src/games/categories.ts');
  const ids = categoryIdFromSource(source);
  if (ids.length === 0) {
    throw new Error('无法从 src/games/categories.ts 解析分类列表');
  }
  return ids;
}

export function parseCategoryIds(source) {
  return categoryIdFromSource(source);
}

const METADATA_IMPORT_RE =
  /import\s*\{\s*metadata\s+as\s+(\w+)\s*\}\s+from\s+['"]\.\/([^'"]+)\/metadata['"];?/g;
const REGISTRY_ENTRY_RE =
  /metadata\s*:\s*(\w+)\s*,\s*load\s*:\s*\(\)\s*=>\s*import\(\s*['"]\.\/([^'"]+)['"]\s*\)/g;
const STATIC_GAME_IMPORT_RE = /import\s+(?!type\b)([^;]*?)\s+from\s+['"]\.\/([a-z0-9-]+)['"];?/g;

/**
 * Static parse of src/games/registry.ts.
 * Returns metadata imports, dynamic registration entries and any static game import
 * (which would defeat lazy loading).
 */
export function parseRegistry(source) {
  const imports = [...source.matchAll(METADATA_IMPORT_RE)].map((match) => ({
    variable: match[1],
    id: match[2],
    index: match.index ?? 0,
  }));
  const entries = [...source.matchAll(REGISTRY_ENTRY_RE)].map((match) => ({
    variable: match[1],
    id: match[2],
    index: match.index ?? 0,
  }));
  const staticGameImports = [];
  for (const match of source.matchAll(STATIC_GAME_IMPORT_RE)) {
    const id = match[2];
    if (RESERVED_GAME_IDS.has(id)) continue;
    staticGameImports.push({ id, index: match.index ?? 0, line: lineAt(source, match.index ?? 0) });
  }
  return { imports, entries, staticGameImports };
}

/** Kebab-case id to the camelCase import variable used in registry / tests. */
export function metadataVariable(id) {
  const pascal = id
    .split('-')
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join('');
  const prefixed = /^[0-9]/.test(pascal) ? `Game${pascal}` : pascal;
  return `${prefixed[0].toLowerCase()}${prefixed.slice(1)}Metadata`;
}

/** Kebab-case id to a PascalCase class / file prefix (never starts with a digit). */
export function pascalName(id) {
  const pascal = id
    .split('-')
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join('');
  return /^[0-9]/.test(pascal) ? `Game${pascal}` : pascal;
}

function insertImportLine(source, line, imports, id) {
  let insertAt = null;
  for (const item of imports) {
    if (id < item.id) {
      insertAt = item.index;
      break;
    }
  }
  if (insertAt === null) {
    const last = imports[imports.length - 1];
    if (!last) {
      const anchor = source.indexOf('/**');
      if (anchor === -1) throw new Error('注册表缺少 import 插入位置');
      return `${source.slice(0, anchor)}${line}\n${source.slice(anchor)}`;
    }
    const lineEnd = source.indexOf('\n', last.index);
    if (lineEnd === -1) throw new Error('注册表 import 区域格式异常');
    return `${source.slice(0, lineEnd + 1)}${line}\n${source.slice(lineEnd + 1)}`;
  }
  return `${source.slice(0, insertAt)}${line}\n${source.slice(insertAt)}`;
}

/** Adds the metadata import and the lazy registration entry for a new game. */
export function addGameToRegistry(source, { id, variable }) {
  const { imports } = parseRegistry(source);
  if (imports.some((item) => item.id === id)) {
    throw new Error(`注册表已包含游戏 ${id}`);
  }
  const importLine = `import { metadata as ${variable} } from './${id}/metadata';`;
  let next = insertImportLine(source, importLine, imports, id);

  const closeIndex = next.lastIndexOf('\n]);');
  if (closeIndex === -1) {
    throw new Error('无法定位注册表数组结尾（期望 "]);"）');
  }
  const entry = [
    '  {',
    `    metadata: ${variable},`,
    `    load: () => import('./${id}').then((module) => module.createGame),`,
    '  },',
  ].join('\n');
  next = `${next.slice(0, closeIndex)}\n${entry}${next.slice(closeIndex)}`;

  const check = parseRegistry(next);
  if (!check.entries.some((item) => item.id === id)) {
    throw new Error('注册表更新后仍未找到新游戏条目');
  }
  return next;
}

function insertAfterLast(source, pattern, line) {
  const matches = [...source.matchAll(pattern)];
  const last = matches[matches.length - 1];
  if (!last) return null;
  const index = (last.index ?? 0) + last[0].length;
  return `${source.slice(0, index)}${line}\n${source.slice(index)}`;
}

/** Adds imports and assertions for a new game to src/games/metadata.test.ts. */
export function addGameToMetadataTest(source, { id, variable }) {
  const imports = [...source.matchAll(METADATA_IMPORT_RE)].map((match) => ({
    variable: match[1],
    id: match[2],
    index: match.index ?? 0,
  }));
  if (imports.some((item) => item.id === id)) {
    throw new Error(`metadata.test.ts 已包含游戏 ${id}`);
  }

  let next = insertImportLine(
    source,
    `import { metadata as ${variable} } from './${id}/metadata';`,
    imports,
    id,
  );

  const listMarker = 'expect(games.map((game) => game.id)).toEqual([';
  const listStart = next.indexOf(listMarker);
  if (listStart === -1) throw new Error('metadata.test.ts 缺少预期 id 列表');
  const listClose = next.indexOf(']);', listStart + listMarker.length);
  if (listClose === -1) throw new Error('metadata.test.ts 预期 id 列表未闭合');
  const closingLineBreak = next.lastIndexOf('\n', listClose);
  if (closingLineBreak === -1) throw new Error('metadata.test.ts 预期 id 列表格式异常');
  next = `${next.slice(0, closingLineBreak)}\n      '${id}',${next.slice(closingLineBreak)}`;

  const withHas = insertAfterLast(
    next,
    /expect\(gameRegistry\.has\('[^']+'\)\)\.toBe\(true\);\n?/g,
    `    expect(gameRegistry.has('${id}')).toBe(true);`,
  );
  if (!withHas) throw new Error('metadata.test.ts 缺少 gameRegistry.has 断言');
  next = withHas;

  const withGet = insertAfterLast(
    next,
    /expect\(gameRegistry\.get\('[^']+'\)\)\.toBe\(\w+\);\n?/g,
    `    expect(gameRegistry.get('${id}')).toBe(${variable});`,
  );
  if (!withGet) throw new Error('metadata.test.ts 缺少 gameRegistry.get 断言');
  return withGet;
}

/** Expected ids from the first `toEqual([...])` following the registry id mapping. */
export function parseExpectedIds(source) {
  const marker = 'expect(games.map((game) => game.id)).toEqual([';
  const start = source.indexOf(marker);
  if (start === -1) return null;
  const bodyStart = start + marker.length;
  const end = source.indexOf(']);', bodyStart);
  if (end === -1) return null;
  return [...source.slice(bodyStart, end).matchAll(/'([^']+)'|"([^"]+)"/g)].map(
    (match) => match[1] ?? match[2],
  );
}
