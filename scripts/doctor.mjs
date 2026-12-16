#!/usr/bin/env node
/**
 * `pnpm run doctor` — static health check for every registered game.
 * Exits non-zero when at least one error is found. Run it locally and in CI.
 */
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatReport, runDoctor } from './lib/doctor.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log(`用法：pnpm run doctor

扫描 src/games/ 下的全部游戏，检查：
  - 目录与必要文件、metadata.id 与目录名一致
  - metadata 规则与分类有效性
  - 注册表通过 import.meta.glob 自动发现、metadata 测试保持通用
  - cover.svg 的 viewBox 与外部引用
  - 外部 URL / 远程字体 / 外部音频 / 直接 localStorage / 自建 AudioContext
  - 纯引擎文件不得访问 DOM、音效或成就
  - Phaser 仅用于遵循 phaserLifecycle 约定的游戏目录

有错误时退出码为 1。`);
  process.exit(0);
}

const report = runDoctor({ root: ROOT });
console.log(formatReport(report));
process.exitCode = report.errors > 0 ? 1 : 0;
