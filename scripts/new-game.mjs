/**
 * `pnpm new:game <id>` — scaffolds a self-contained game folder.
 *
 * The game catalogue is auto-discovered (`import.meta.glob` in src/games/registry.ts),
 * so creating the folder is all it takes: this script never edits shared files such as
 * registry.ts, metadata.test.ts, styles or sound cue mappings. Pure Node ESM, no extra
 * dependencies.
 */
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  GAME_ID_PATTERN,
  GAME_TYPES,
  RESERVED_GAME_IDS,
  listGameDirectories,
  readCategoryIds,
} from './lib/project.mjs';
import { buildGameFiles } from './lib/new-game/templates.mjs';
import { createCoverSvg } from './lib/new-game/cover.mjs';

const SCRIPT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const TYPE_CATEGORY_DEFAULTS = {
  react: ['casual'],
  canvas: ['arcade'],
  phaser: ['arcade'],
};

export class GameInputError extends Error {
  constructor(errors) {
    super(errors.join('\n'));
    this.name = 'GameInputError';
    this.errors = errors;
  }
}

export function defaultName(id) {
  return id
    .split('-')
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(' ');
}

export function defaultDescription(name) {
  return (
    '「' +
    name +
    '」是 new:game 生成的示例游戏：在 20 秒内用方向键或触屏收集尽可能多的星星。' +
    '替换 engine.ts 与游戏层即可开始开发自己的玩法。'
  );
}

export function parseGameArgs(argv) {
  const result = {
    help: false,
    id: '',
    name: null,
    description: null,
    type: 'react',
    categories: null,
    warnings: [],
  };
  const positionals = [];
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--help' || argument === '-h') {
      result.help = true;
      continue;
    }
    if (argument.startsWith('--')) {
      const equals = argument.indexOf('=');
      const key = equals === -1 ? argument.slice(2) : argument.slice(2, equals);
      const inlineValue = equals === -1 ? null : argument.slice(equals + 1);
      const takeValue = () => {
        if (inlineValue !== null) return inlineValue;
        index += 1;
        const value = argv[index];
        if (value === undefined || value.startsWith('--')) {
          throw new GameInputError([`参数 --${key} 缺少取值`]);
        }
        return value;
      };
      if (key === 'name') result.name = takeValue();
      else if (key === 'description') result.description = takeValue();
      else if (key === 'type') result.type = takeValue();
      else if (key === 'category' || key === 'categories') {
        const value = takeValue();
        result.categories = (result.categories ?? []).concat(
          value
            .split(',')
            .map((item) => item.trim())
            .filter(Boolean),
        );
      } else {
        throw new GameInputError([`未知参数 --${key}，可用 --help 查看用法`]);
      }
      continue;
    }
    positionals.push(argument);
  }

  if (positionals.length > 1) {
    throw new GameInputError([`只能指定一个游戏 id，收到：${positionals.join(', ')}`]);
  }
  result.id = positionals[0] ?? '';
  result.warnings = [];
  return result;
}

/**
 * Validates CLI input against the repository and fills sensible defaults.
 * Throws GameInputError with every problem found, so callers can show them at once.
 */
export function validateGameOptions(options, { existingIds, validCategories }) {
  const errors = [];
  const warnings = [];
  const id = String(options.id ?? '').trim();
  if (!id) errors.push('缺少游戏 id，用法：pnpm new:game <id>');
  else if (!GAME_ID_PATTERN.test(id)) {
    errors.push(`游戏 id "${id}" 不合法：只允许小写字母、数字和单个连字符（例如 star-catcher）`);
  } else if (RESERVED_GAME_IDS.has(id)) {
    errors.push(`"${id}" 是保留名称，不能用作游戏 id`);
  } else if (existingIds.has(id)) {
    errors.push(`游戏 id "${id}" 已存在于 src/games/`);
  }

  const type = options.type ?? 'react';
  if (!GAME_TYPES.includes(type)) {
    errors.push(`--type 只能是 ${GAME_TYPES.join(' / ')}，收到 "${type}"`);
  }

  const name = (options.name ?? '').trim() || defaultName(id);
  if (!name) errors.push('--name 不能为空');

  let description = (options.description ?? '').trim();
  if (description && description.length < 10) {
    errors.push('--description 至少需要 10 个字符（metadata 测试要求）');
  }
  if (!description) description = defaultDescription(name);

  const rawCategories =
    options.categories && options.categories.length > 0
      ? options.categories
      : (TYPE_CATEGORY_DEFAULTS[type] ?? ['casual']);
  const categories = [];
  for (const category of rawCategories) {
    if (!validCategories.includes(category)) {
      errors.push(`分类 "${category}" 无效，可选：${validCategories.join(', ')}`);
      continue;
    }
    if (!categories.includes(category)) categories.push(category);
  }
  if (categories.length === 0 && errors.length === 0) {
    errors.push('至少需要一个有效分类');
  }
  if (options.categories && options.categories.length > categories.length) {
    warnings.push('重复的分类已自动去重');
  }

  if (errors.length > 0) throw new GameInputError(errors);
  return { id, name, description, type, categories, warnings };
}

/**
 * Builds the complete write plan without touching disk.
 * A game is just its folder: no registry entry or test edit is planned.
 */
export function planGame({ root = SCRIPT_ROOT, argv }) {
  const parsed = parseGameArgs(argv);
  if (parsed.help) return { help: true };
  const existingIds = new Set(listGameDirectories(root));
  const validCategories = readCategoryIds(root);

  const options = validateGameOptions(parsed, { existingIds, validCategories });
  const targetDir = join(root, 'src/games', options.id);
  if (existsSync(targetDir)) {
    throw new GameInputError([`目录 src/games/${options.id} 已存在，拒绝覆盖`]);
  }

  const files = buildGameFiles(options);
  files['cover.svg'] = createCoverSvg({ id: options.id, name: options.name });

  return {
    help: false,
    ...options,
    root,
    targetDir,
    files,
  };
}

/**
 * Writes the planned files. The game folder is staged under a dot-prefixed temporary
 * directory first, so a failed write never leaves a partial game behind and shared files
 * are never touched.
 */
export function applyGamePlan(plan, hooks = {}) {
  const writeFile = hooks.writeFile ?? writeFileSync;
  const staging = join(
    dirname(plan.targetDir),
    `.${basename(plan.targetDir)}.staging-${process.pid}-${Date.now()}`,
  );

  try {
    mkdirSync(staging, { recursive: true });
    for (const [relativePath, content] of Object.entries(plan.files)) {
      const target = join(staging, relativePath);
      mkdirSync(dirname(target), { recursive: true });
      writeFile(target, content);
    }
    renameSync(staging, plan.targetDir);
  } catch (error) {
    try {
      rmSync(staging, { recursive: true, force: true });
    } catch {
      // Best effort cleanup; the original error is more useful.
    }
    throw error;
  }
}

export function helpText() {
  return `用法：pnpm new:game <id> [选项]

创建一个可直接运行的游戏脚手架。生成目录即自动被发现，无需修改注册表或测试。

参数：
  <id>                     游戏 id（必填），小写字母 / 数字 / 连字符，如 star-catcher
  --name <名称>            显示名称，默认由 id 生成
  --description <描述>     游戏描述（至少 10 个字符）
  --type <react|canvas|phaser>
                           模板类型，默认 react
  --category <id1,id2>     分类，逗号分隔（arcade / puzzle / action / strategy / casual / classic）
  --help, -h               显示帮助

示例：
  pnpm new:game star-catcher --name "星之追逐" --category action,casual
  pnpm new:game pixel-runner --type canvas --name "像素快跑"
  pnpm new:game sky-dash --type phaser --category arcade
`;
}

export function successText(plan) {
  const lines = [
    `已生成 src/games/${plan.id}/（${plan.type} 模板，${Object.keys(plan.files).length} 个文件）`,
    '自动发现已生效：pnpm dev / build 会立即收录该游戏，无需修改 registry.ts 或 metadata.test.ts。',
    '',
    '下一步：',
    `1. 编辑 src/games/${plan.id}/engine.ts 实现你的规则，并补充 engine.test.ts。`,
    `2. 音效在 UI / 游戏层使用 import { sound } from '../../core'; sound.play('<cueId>')。`,
    '   16 个全局 cue 可直接使用；需要本地映射时把它放在本游戏目录内。',
    '3. 专属成就里程碑可选；默认不改共享成就定义，平台成就会按注册表自动计算。',
    `4. 数据用 storage.game('${plan.id}') 读写，不要直接访问 localStorage。`,
    '5. CSS、音效映射、游戏内资源与局部辅助模块都放在本游戏目录内。',
    '6. 运行 pnpm test / pnpm lint / pnpm typecheck / pnpm build / pnpm run doctor。',
    '7. README / ROADMAP 的登记由独立的文档任务统一处理（并行开发时不要改共享文件）。',
  ];
  if (plan.warnings.length > 0) {
    lines.push('', ...plan.warnings.map((warning) => `提示：${warning}`));
  }
  return lines.join('\n');
}

export function runCli(argv = process.argv.slice(2)) {
  let plan;
  try {
    plan = planGame({ root: SCRIPT_ROOT, argv });
  } catch (error) {
    if (error instanceof GameInputError) {
      for (const message of error.errors) console.error(`错误：${message}`);
      return 1;
    }
    console.error(`错误：${error.message}`);
    return 1;
  }
  if (plan.help) {
    console.log(helpText());
    return 0;
  }
  try {
    applyGamePlan(plan);
  } catch (error) {
    console.error(`错误：写入失败，已回滚：${error.message}`);
    return 1;
  }
  console.log(successText(plan));
  return 0;
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  process.exitCode = runCli();
}
