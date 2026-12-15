/**
 * Static game health checks used by `pnpm run doctor`.
 *
 * Everything is parsed as text: the doctor must run with plain Node (no TS build step)
 * and report precise file/line locations. Rules intentionally mirror AGENTS.md.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import {
  GAME_ID_PATTERN,
  lineAt,
  parseCategoryIds,
  parseExpectedIds,
  parseRegistry,
  readProjectText,
} from './project.mjs';

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx']);
const TEST_SUFFIXES = ['.test.ts', '.test.tsx', '.test.js', '.test.jsx'];
const AUDIO_FILE_RE = /["'`][^"'`\n]*\.(?:mp3|wav|ogg|m4a|aac|flac|opus)["'`]/i;
const EXTERNAL_URL_RE = /https?:\/\/[^\s"'`<>)]+/g;
const REMOTE_FONT_RE = /fonts\.(?:googleapis|gstatic)\.com|[?&]family=/i;
const CDN_RE = /cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|cdn\.skypack\.dev/i;

/** Replaces comments with spaces while preserving newlines and string contents. */
export function stripComments(source) {
  let output = '';
  let state = 'code';
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1];
    if (state === 'code') {
      if (char === '/' && next === '/') {
        output += '  ';
        index += 1;
        state = 'line';
      } else if (char === '/' && next === '*') {
        output += '  ';
        index += 1;
        state = 'block';
      } else {
        output += char;
        if (char === "'") state = 'single';
        else if (char === '"') state = 'double';
        else if (char === '`') state = 'template';
      }
      continue;
    }
    if (state === 'line') {
      output += char === '\n' ? '\n' : ' ';
      if (char === '\n') state = 'code';
      continue;
    }
    if (state === 'block') {
      if (char === '*' && next === '/') {
        output += '  ';
        index += 1;
        state = 'code';
      } else {
        output += char === '\n' ? '\n' : ' ';
      }
      continue;
    }
    // Inside a string: keep it intact so URL / asset literals stay detectable.
    output += char;
    if (char === '\\') {
      if (next !== undefined) {
        output += next;
        index += 1;
      }
      continue;
    }
    if (state === 'single' && char === "'") state = 'code';
    else if (state === 'double' && char === '"') state = 'code';
    else if (state === 'template' && char === '`') state = 'code';
  }
  return output;
}

/** Removes XML comments and xmlns declarations, keeping line numbers intact. */
export function stripSvgNoise(source) {
  return source
    .replace(/<!--[\s\S]*?-->/g, (match) => match.replace(/[^\n]/g, ' '))
    .replace(/xmlns(?::[\w-]+)?\s*=\s*"[^"]*"/g, (match) => ' '.repeat(match.length));
}

function walkFiles(directory, predicate) {
  if (!existsSync(directory)) return [];
  const result = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) result.push(...walkFiles(path, predicate));
    else if (entry.isFile() && predicate(path)) result.push(path);
  }
  return result;
}

function gameSourceFiles(gameDir) {
  return walkFiles(gameDir, (path) => SOURCE_EXTENSIONS.has(path.slice(path.lastIndexOf('.'))));
}

function isTestFile(path) {
  return TEST_SUFFIXES.some((suffix) => path.endsWith(suffix));
}

function matchEntries(source, regex) {
  const flags = regex.flags.includes('g') ? regex.flags : `${regex.flags}g`;
  const fresh = new RegExp(regex.source, flags);
  const entries = [];
  for (const match of source.matchAll(fresh)) {
    entries.push({ index: match.index ?? 0, text: match[0] });
  }
  return entries;
}

function error(message, file, line) {
  return { status: 'error', message, file, line };
}

function warn(message, file, line) {
  return { status: 'warn', message, file, line };
}

function parseQuotedString(source, start) {
  const quote = source[start];
  if (quote !== "'" && quote !== '"' && quote !== '`') return null;
  let value = '';
  for (let index = start + 1; index < source.length; index += 1) {
    const char = source[index];
    if (char === '\\') {
      const next = source[index + 1];
      if (next === 'n') value += '\n';
      else if (next === 't') value += '\t';
      else value += next ?? '';
      index += 1;
    } else if (char === quote) {
      return { value, end: index + 1 };
    } else {
      value += char;
    }
  }
  return null;
}

function findProperty(source, name) {
  const regex = new RegExp(`(?:^|[^\\w$])${name}\\s*:\\s*`, 'g');
  const match = regex.exec(source);
  if (!match) return null;
  let index = match.index + match[0].length;
  while (index < source.length && /\s/.test(source[index])) index += 1;
  return index;
}

function readPropertyString(source, name) {
  const index = findProperty(source, name);
  if (index === null) return null;
  return parseQuotedString(source, index);
}

function findMatchingBracket(source, openIndex) {
  let depth = 0;
  for (let index = openIndex; index < source.length; index += 1) {
    const char = source[index];
    if (char === "'" || char === '"' || char === '`') {
      const string = parseQuotedString(source, index);
      if (!string) return -1;
      index = string.end - 1;
      continue;
    }
    if (char === '[') depth += 1;
    else if (char === ']') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function readPropertyArray(source, name) {
  const index = findProperty(source, name);
  if (index === null) return null;
  const open = source.indexOf('[', index);
  if (open === -1) return null;
  const close = findMatchingBracket(source, open);
  if (close === -1) return null;
  const body = source.slice(open + 1, close);
  return [...body.matchAll(/'([^']*)'|"([^"]*)"|`([^`]*)`/g)].map(
    (match) => match[1] ?? match[2] ?? match[3],
  );
}

/** Extracts the metadata fields the doctor validates. */
export function parseMetadata(source) {
  const id = readPropertyString(source, 'id');
  const name = readPropertyString(source, 'name');
  const description = readPropertyString(source, 'description');
  const categories = readPropertyArray(source, 'category');
  const controls = readPropertyArray(source, 'controls');
  const hasThumbnail = findProperty(source, 'thumbnail') !== null;
  const importsCover = /import\s+cover\s+from\s+['"]\.\/cover\.svg['"]/.test(source);
  return {
    id: id?.value ?? null,
    name: name?.value ?? null,
    description: description?.value ?? null,
    categories,
    controls,
    hasThumbnail,
    importsCover,
  };
}

function sourceRulesForFile({ file, displayPath, source }) {
  const entries = [];
  const clean = stripComments(source);

  for (const match of matchEntries(clean, EXTERNAL_URL_RE)) {
    const suffix = REMOTE_FONT_RE.test(match.text)
      ? '（远程字体）'
      : CDN_RE.test(match.text)
        ? '（CDN）'
        : '';
    entries.push(
      error(`发现外部 URL${suffix}：${match.text}`, displayPath, lineAt(source, match.index)),
    );
  }

  for (const match of matchEntries(clean, /\blocalStorage\b/g)) {
    entries.push(
      error(
        '不要直接读取 localStorage，请使用 core 的 storage.game(...)',
        displayPath,
        lineAt(source, match.index),
      ),
    );
  }

  for (const match of matchEntries(clean, /new\s+(?:window\.)?(?:webkit)?AudioContext\b/g)) {
    entries.push(
      error(
        '不要自行创建 AudioContext，请使用 core 的 sound.play(...)',
        displayPath,
        lineAt(source, match.index),
      ),
    );
  }

  for (const match of matchEntries(clean, AUDIO_FILE_RE)) {
    entries.push(
      error(
        `不要引用外部音频文件：${match.text}（音效由 procedural sound 模块生成）`,
        displayPath,
        lineAt(source, match.index),
      ),
    );
  }
  for (const match of matchEntries(clean, /\bnew\s+Audio\s*\(/g)) {
    entries.push(
      error(
        '不要使用 Audio 元素播放音频，请使用 core 的 sound.play(...)',
        displayPath,
        lineAt(source, match.index),
      ),
    );
  }

  if (/^engine\.(?:ts|js)$/.test(file)) {
    for (const pattern of [
      { regex: /\bsound\.play\s*\(/g, label: 'sound.play' },
      { regex: /\bachievements\./g, label: 'achievements.*' },
      { regex: /\bdocument\b/g, label: 'document' },
      { regex: /\bwindow\b/g, label: 'window' },
    ]) {
      for (const match of matchEntries(clean, pattern.regex)) {
        entries.push(
          error(
            `纯引擎文件不得使用 ${pattern.label}，请移到 UI / Game 层`,
            displayPath,
            lineAt(source, match.index),
          ),
        );
      }
    }
  }

  return entries;
}

function checkCover({ displayPath, source }) {
  const entries = [];
  const viewBox = /viewBox\s*=\s*["']\s*(-?[\d.]+)\s+(-?[\d.]+)\s+([\d.]+)\s+([\d.]+)\s*["']/.exec(
    source,
  );
  if (!viewBox) {
    entries.push(error('cover.svg 缺少有效的 viewBox', displayPath));
  } else {
    const width = Number(viewBox[3]);
    const height = Number(viewBox[4]);
    if (!(width > 0) || !(height > 0)) {
      entries.push(error(`cover.svg viewBox 尺寸无效：${width}×${height}`, displayPath));
    } else if (width < 240 || height < 140) {
      entries.push(warn(`cover.svg viewBox 偏小：${width}×${height}`, displayPath));
    }
  }
  const clean = stripSvgNoise(source);
  for (const match of matchEntries(clean, EXTERNAL_URL_RE)) {
    entries.push(
      error(`cover.svg 引用了外部资源：${match.text}`, displayPath, lineAt(source, match.index)),
    );
  }
  return entries;
}

function checkGame({ root, id }) {
  const displayDir = `src/games/${id}`;
  const gameDir = join(root, displayDir);
  const checks = [];

  if (!existsSync(gameDir) || !statSync(gameDir).isDirectory()) {
    checks.push({
      label: '必要文件',
      entries: [error(`目录 ${displayDir} 不存在`, displayDir)],
    });
    return checks;
  }

  const fileNames = readdirSync(gameDir);
  const missing = ['metadata.ts', 'index.ts', 'cover.svg'].filter(
    (name) => !fileNames.includes(name),
  );
  const tests = fileNames.filter((name) => isTestFile(name));
  const fileEntries = missing.map((name) => error(`缺少必要文件 ${name}`, `${displayDir}/${name}`));
  if (tests.length === 0)
    fileEntries.push(error('至少需要一个测试文件（如 engine.test.ts）', displayDir));
  checks.push({ label: '必要文件', entries: fileEntries });

  const metadataPath = join(gameDir, 'metadata.ts');
  const metadataEntries = [];
  if (existsSync(metadataPath)) {
    const source = readFileSync(metadataPath, 'utf8');
    const metadata = parseMetadata(source);
    const displayPath = `${displayDir}/metadata.ts`;
    const validCategories = validCategoriesFor(root);
    if (metadata.id === null) metadataEntries.push(error('metadata 缺少 id 字段', displayPath));
    else {
      if (!GAME_ID_PATTERN.test(metadata.id)) {
        metadataEntries.push(error(`metadata id "${metadata.id}" 不合法`, displayPath));
      }
      if (metadata.id !== id) {
        metadataEntries.push(
          error(`metadata id "${metadata.id}" 与目录名 "${id}" 不一致`, displayPath),
        );
      }
    }
    if (!metadata.name || metadata.name.trim().length === 0) {
      metadataEntries.push(error('name 不能为空', displayPath));
    }
    if (!metadata.description || metadata.description.trim().length < 10) {
      metadataEntries.push(error('description 至少需要 10 个字符', displayPath));
    }
    if (!metadata.categories || metadata.categories.length === 0) {
      metadataEntries.push(error('category 至少需要一个分类', displayPath));
    } else {
      const seen = new Set();
      for (const category of metadata.categories) {
        if (!validCategories.includes(category)) {
          metadataEntries.push(error(`分类 "${category}" 不在 categories.ts 中`, displayPath));
        }
        if (seen.has(category)) metadataEntries.push(error(`分类 "${category}" 重复`, displayPath));
        seen.add(category);
      }
    }
    if (!metadata.controls || metadata.controls.length === 0) {
      metadataEntries.push(error('controls 不能为空', displayPath));
    } else if (metadata.controls.some((control) => control.trim().length === 0)) {
      metadataEntries.push(error('controls 中存在空项', displayPath));
    }
    if (!metadata.hasThumbnail)
      metadataEntries.push(error('metadata 缺少 thumbnail 字段', displayPath));
    if (!metadata.importsCover) {
      metadataEntries.push(
        error('metadata.ts 应通过 import cover from "./cover.svg" 引入封面', displayPath),
      );
    }
  } else {
    metadataEntries.push(error('缺少 metadata.ts', `${displayDir}/metadata.ts`));
  }
  checks.push({ label: '元数据', entries: metadataEntries });

  const coverPath = join(gameDir, 'cover.svg');
  checks.push({
    label: '封面',
    entries: existsSync(coverPath)
      ? checkCover({
          displayPath: `${displayDir}/cover.svg`,
          source: readFileSync(coverPath, 'utf8'),
        })
      : [error('缺少 cover.svg', `${displayDir}/cover.svg`)],
  });

  const ruleEntries = [];
  let importsPhaser = false;
  let usesLifecycleHelper = false;
  const sourceTexts = [];
  for (const file of gameSourceFiles(gameDir)) {
    const source = readFileSync(file, 'utf8');
    const displayPath = relative(root, file).replaceAll('\\', '/');
    sourceTexts.push(source);
    ruleEntries.push(
      ...sourceRulesForFile({ file: file.split(/[\\/]/).pop(), displayPath, source }),
    );
    if (/(?:from\s+['"]phaser['"]|import\(\s*['"]phaser['"]\s*\))/.test(source)) {
      importsPhaser = true;
    }
    if (/createPhaserGame/.test(source)) usesLifecycleHelper = true;
  }
  if (importsPhaser) {
    const config = sourceTexts.join('\n');
    if (!usesLifecycleHelper) {
      ruleEntries.push(
        error(
          'Phaser 游戏必须通过 ../phaserLifecycle 的 createPhaserGame / destroyPhaserGame 创建与销毁',
          displayDir,
        ),
      );
    }
    if (!/noAudio\s*:\s*true/.test(config)) {
      ruleEntries.push(error('Phaser 配置必须包含 audio: { noAudio: true }', displayDir));
    }
    if (!/Phaser\.Scale\.RESIZE/.test(config)) {
      ruleEntries.push(error('Phaser 配置必须使用 Phaser.Scale.RESIZE', displayDir));
    }
    if (!/\bparent\s*:/.test(config)) {
      ruleEntries.push(error('Phaser 配置必须把 parent 指向游戏容器', displayDir));
    }
  }
  checks.push({ label: '源码规则', entries: ruleEntries });

  return checks;
}

let cachedCategoryState = null;
function validCategoriesFor(root) {
  if (cachedCategoryState && cachedCategoryState.root === root) {
    return cachedCategoryState.categories;
  }
  const categories = parseCategoryIds(readProjectText(root, 'src/games/categories.ts'));
  cachedCategoryState = { root, categories };
  return categories;
}

function checkRegistry({ root, gameDirs }) {
  const entries = [];
  const displayPath = 'src/games/registry.ts';
  let source;
  let registry;
  try {
    source = readProjectText(root, displayPath);
    registry = parseRegistry(source);
  } catch (errorValue) {
    return [error(`无法读取 registry.ts：${errorValue.message}`, displayPath)];
  }

  const importIds = registry.imports.map((item) => item.id);
  const registeredIds = registry.entries.map((item) => item.id);
  const importSet = new Set(importIds);
  const entrySet = new Set(registeredIds);

  if (importSet.size !== importIds.length) {
    entries.push(error('registry.ts 存在重复的 metadata import', displayPath));
  }
  if (entrySet.size !== registeredIds.length) {
    entries.push(error('registry.ts 存在重复的注册项', displayPath));
  }
  for (const id of [...importSet, ...entrySet]) {
    if (!GAME_ID_PATTERN.test(id)) {
      entries.push(error(`注册表 id "${id}" 不合法`, displayPath));
    }
  }

  for (const dynamicImport of registry.entries) {
    if (!importSet.has(dynamicImport.id)) {
      entries.push(
        error(
          `注册项 "${dynamicImport.id}" 缺少对应 metadata import`,
          displayPath,
          lineAt(source, dynamicImport.index),
        ),
      );
    }
  }
  for (const metadataImport of registry.imports) {
    const entry = registry.entries.find((item) => item.id === metadataImport.id);
    if (!entry) {
      entries.push(
        error(
          `metadata import "${metadataImport.id}" 没有对应注册项`,
          displayPath,
          lineAt(source, metadataImport.index),
        ),
      );
    } else if (entry.variable !== metadataImport.variable) {
      entries.push(
        error(
          `注册项变量 ${entry.variable} 与 import 变量 ${metadataImport.variable} 不一致`,
          displayPath,
        ),
      );
    }
  }

  for (const gameDir of gameDirs) {
    if (!entrySet.has(gameDir)) {
      entries.push(error(`目录 src/games/${gameDir} 未注册`, displayPath));
    }
  }
  for (const id of entrySet) {
    if (!gameDirs.includes(id)) {
      entries.push(error(`注册项 "${id}" 没有对应目录`, displayPath));
    }
  }

  for (const staticImport of registry.staticGameImports) {
    entries.push(
      error(
        `registry.ts 不得静态 import 游戏实现（应为动态 import）：./${staticImport.id}`,
        displayPath,
        staticImport.line,
      ),
    );
  }

  const loadCount = (source.match(/\bload\s*:/g) ?? []).length;
  if (loadCount !== registry.entries.length) {
    entries.push(error('registry.ts 存在未使用动态 import 的 load 项', displayPath));
  }

  return entries;
}

function checkMetadataTest({ root, registeredIds }) {
  const entries = [];
  let expected;
  try {
    expected = parseExpectedIds(readProjectText(root, 'src/games/metadata.test.ts'));
  } catch (errorValue) {
    return [
      error(`无法读取 metadata.test.ts：${errorValue.message}`, 'src/games/metadata.test.ts'),
    ];
  }
  if (!expected) {
    return [warn('未找到预期的游戏 id 列表，跳过一致性检查', 'src/games/metadata.test.ts')];
  }
  const missing = registeredIds.filter((id) => !expected.includes(id));
  const extra = expected.filter((id) => !registeredIds.includes(id));
  if (missing.length > 0) {
    entries.push(
      error(`metadata.test.ts 缺少游戏 id：${missing.join(', ')}`, 'src/games/metadata.test.ts'),
    );
  }
  if (extra.length > 0) {
    entries.push(
      error(`metadata.test.ts 包含未注册的 id：${extra.join(', ')}`, 'src/games/metadata.test.ts'),
    );
  }
  return entries;
}

function checkPhaserScope({ root, gameDirs, registeredIds }) {
  const entries = [];
  const gameDirectories = new Set(gameDirs);
  const files = walkFiles(join(root, 'src'), (path) =>
    SOURCE_EXTENSIONS.has(path.slice(path.lastIndexOf('.'))),
  );
  for (const file of files) {
    const relativePath = relative(root, file).replaceAll('\\', '/');
    if (relativePath === 'src/games/phaserLifecycle.ts') continue;
    const segments = relativePath.split('/');
    if (segments[0] === 'src' && segments[1] === 'games' && segments.length > 3) {
      const gameId = segments[2];
      if (gameDirectories.has(gameId) && registeredIds.includes(gameId)) continue;
    }
    const source = readFileSync(file, 'utf8');
    const clean = stripComments(source);
    for (const match of matchEntries(
      clean,
      /from\s+['"]phaser['"]|import\(\s*['"]phaser['"]\s*\)/g,
    )) {
      entries.push(
        error(
          'Phaser 只能出现在已注册的游戏目录或 phaserLifecycle 中',
          relativePath,
          lineAt(source, match.index),
        ),
      );
    }
  }
  return entries;
}

/**
 * Runs every check and returns a structured report.
 * `games` contains one group per directory; `global` covers registry / test / phaser scope.
 */
export function runDoctor({ root }) {
  const gamesRoot = join(root, 'src/games');
  const gameDirs = existsSync(gamesRoot)
    ? readdirSync(gamesRoot, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
        .map((entry) => entry.name)
        .sort()
    : [];
  let registry;
  try {
    registry = parseRegistry(readProjectText(root, 'src/games/registry.ts'));
  } catch {
    registry = { imports: [], entries: [], staticGameImports: [] };
  }
  const registeredIds = registry.entries.map((item) => item.id);

  const global = [
    { label: '注册表与目录', entries: checkRegistry({ root, gameDirs }) },
    { label: 'metadata.test.ts', entries: checkMetadataTest({ root, registeredIds }) },
    { label: 'Phaser 使用范围', entries: checkPhaserScope({ root, gameDirs, registeredIds }) },
  ];

  const games = gameDirs.map((id) => ({
    id,
    checks: checkGame({ root, id }),
  }));

  let errors = 0;
  let warnings = 0;
  for (const group of [...global, ...games.flatMap((game) => game.checks)]) {
    for (const entry of group.entries) {
      if (entry.status === 'error') errors += 1;
      else if (entry.status === 'warn') warnings += 1;
    }
  }
  return { root, games, global, errors, warnings, gameCount: gameDirs.length };
}

export function formatReport(report) {
  const lines = ['Mini Games doctor', '='.repeat(18)];

  for (const group of report.global) {
    const problems = group.entries;
    if (problems.length === 0) {
      lines.push(`[${group.label}]`);
      lines.push('  ✓ 通过');
      continue;
    }
    lines.push(`[${group.label}]`);
    for (const entry of problems) {
      lines.push(formatEntry(entry));
    }
  }

  for (const game of report.games) {
    lines.push('');
    lines.push(`[${game.id}]`);
    for (const check of game.checks) {
      if (check.entries.length === 0) {
        lines.push(`  ✓ ${check.label}`);
      } else {
        for (const entry of check.entries) {
          lines.push(formatEntry(entry, check.label));
        }
      }
    }
  }

  lines.push('');
  lines.push(
    `汇总：${report.gameCount} 款游戏，${report.errors} 个错误，${report.warnings} 个警告`,
  );
  if (report.errors === 0) lines.push('体检通过。');
  else lines.push('体检未通过，请先修复错误。');
  return lines.join('\n');
}

function formatEntry(entry, label) {
  const icon = entry.status === 'error' ? '✗' : entry.status === 'warn' ? '⚠' : '✓';
  const location = entry.file ? ` ${entry.file}${entry.line ? `:${entry.line}` : ''}` : '';
  const prefix = label ? `  ${icon} ${label}：` : `  ${icon} `;
  return `${prefix}${entry.message}${location}`;
}
